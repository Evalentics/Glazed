// Category management for all admins (FR-43 to FR-48): display names, renames, merges, parent
// categories and subcategories. Changes that only touch names are saved at once. Changes that move
// photo folders are written as a waiting rename (moves plus the state to apply afterwards) and
// done by the catalogue builder, which never runs twice at once.
//   GET    /categories                 names, parents, subcategories, waiting rename
//   GET    /categories/suggest         the link a name gives, before saving
//   PUT    /categories                 rename a category, move it under a parent or to the top
//   POST   /categories/nest            turn a category with photos into a parent with one subcategory
//   POST   /parents                    create a parent
//   PUT    /parents                    rename a parent (its subcategories move with it)
//   DELETE /parents                    remove a parent; its subcategories become top-level
//   PUT    /categories/priority        set the priority of a category or parent (FR-53, FR-54)

const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const cats = require('../../shared/categories');
const store = require('../../shared/categorystore');
const { isValidCategory } = require('../../shared/validation');

const s3 = new S3Client({});
const sqs = new SQSClient({});
const bucket = process.env.BUCKET_NAME;
const queueUrl = process.env.CATALOGUE_QUEUE_URL;

const BUSY = 'Another category change is still running. Please try again in a minute.';
// A category exists only while it holds photos (FR-18), so one whose photos were all deleted meanwhile is gone.
const NO_PHOTOS = 'This category has no photos any more (they may have just been deleted), so it cannot be renamed or moved. The list has been refreshed.';

// Asks the catalogue builder to run, through its usual queue.
function requestRebuild(reason) {
  return sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify({ reason, at: new Date().toISOString() }) }));
}

// Lists the photo ids of every category folder from one listing of originals/.
// Returns Map(folder -> Set of ids).
async function photoIds() {
  const ids = new Map();
  let token;
  do {
    const res = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: config.prefixes.originals, ContinuationToken: token }));
    for (const o of res.Contents || []) {
      const parts = o.Key.slice(config.prefixes.originals.length).split('/');
      if (parts.length === 2 && parts[1] && isValidCategory(parts[0])) {
        if (!ids.has(parts[0])) ids.set(parts[0], new Set());
        ids.get(parts[0]).add(parts[1].split('.')[0]);
      }
    }
    token = res.NextContinuationToken;
  } while (token);
  return ids;
}

// Reads everything a change needs: state, photo ids and counts per folder, and every link in use.
async function load() {
  const [state, ids] = await Promise.all([store.read(s3, bucket), photoIds()]);
  const counts = new Map([...ids.entries()].map(([f, set]) => [f, set.size]));
  const taken = new Set([...counts.keys(), ...Object.keys(state.parents), ...Object.keys(state.redirects)]);
  return { state, ids, counts, taken };
}

// Saves a change. Without folder moves it is applied at once (200); with moves it waits for the
// catalogue builder (202). Inputs: state, the draft to apply, moves, extra links to redirect,
// the event (for the log), a short description, and the response body.
async function commit(state, after, moves, links, event, what, body) {
  const by = auth.callerEmail(event);
  if (moves.length === 0) {
    let redirects = { ...state.redirects };
    for (const l of links) redirects = cats.addRedirect(redirects, l.from, l.to);
    await store.write(s3, bucket, { ...after, redirects, pending: null });
    await requestRebuild(what);
    console.log(`${what} by ${by}`);
    return http.json(200, { status: 'saved', ...body });
  }
  await store.write(s3, bucket, { ...state, pending: { moves, after, links, by, at: new Date().toISOString() } });
  await requestRebuild(what);
  console.log(`${what} queued by ${by}`);
  return http.json(202, { status: 'renaming', ...body, photos: moves.reduce((n, m) => n + (m.photos || 0), 0) });
}

// Moves a priority from one folder or link to another in a draft, so renames and moves keep it
// (FR-54). When both have one (a merge), the one shown first wins. Inputs: draft, from, to.
function movePriority(after, from, to) {
  if (from === to || !after.priority[from]) return;
  const a = after.priority[from];
  const b = after.priority[to];
  if (!b || a.level < b.level) after.priority[to] = a;
  delete after.priority[from];
}

// GET /categories. Returns the state the console needs to show and change categories.
async function getCategories() {
  const { state, counts } = await load();
  const categories = [...counts.entries()].map(([folder, photos]) => ({
    folder, name: cats.titleOf(folder, state), parent: state.parentOf[folder] || null, photos,
    priority: state.priority[folder] || null,
  }));
  const parents = Object.entries(state.parents).map(([link, p]) => ({
    link, name: p.name, children: categories.filter((c) => c.parent === link).map((c) => c.folder),
    priority: state.priority[link] || null,
  }));
  return http.json(200, { categories, parents, renaming: state.pending ? state.pending.moves : null });
}

// GET /categories/suggest?name=..&current=..&parent=..&parentName=..&kind=parent
// Shows the link a name gives and whether it is in use, before anything is saved (FR-43, FR-46).
async function suggest(event) {
  const q = event.queryStringParameters || {};
  const clean = cats.cleanName(q.name);
  if (clean.error) return http.error(400, clean.error);
  const { state, counts, taken } = await load();
  if (q.kind === 'parent') {
    const link = cats.folderFor(clean.name, q.current, taken);
    const usedBy = counts.has(link) ? 'category' : state.parents[link] && link !== q.current ? 'parent' : null;
    return http.json(200, { name: clean.name, folder: link, exists: Boolean(usedBy), usedBy });
  }
  const parent = q.parent && state.parents[q.parent] ? q.parent : null;
  const current = isValidCategory(q.current) ? q.current : null;
  // parentName: a parent that does not exist yet, for the zip import's review (FR-50).
  let parentName = parent ? state.parents[parent].name : null;
  if (!parentName && q.parentName) {
    const p = cats.cleanName(q.parentName);
    if (p.error) return http.error(400, p.error);
    parentName = p.name;
  }
  const folder = cats.folderIn(clean.name, parentName, current, taken);
  const photos = counts.get(folder) || 0;
  return http.json(200, {
    name: clean.name, folder, exists: photos > 0, photos,
    title: photos > 0 ? cats.pathOf(folder, state) : clean.name,
    usedBy: state.parents[folder] ? 'parent' : photos > 0 ? 'category' : null,
  });
}

// PUT /categories with { folder, name, parent?, merge? } (FR-44 to FR-46).
// parent: leave it out to keep the current parent, null for top-level, or a parent's link.
async function updateCategory(event) {
  const body = http.readJson(event);
  const { folder, merge } = body;
  if (!isValidCategory(folder)) return http.error(400, 'A valid category is required');
  const clean = cats.cleanName(body.name);
  if (clean.error) return http.error(400, clean.error);
  const { state, ids, counts, taken } = await load();
  if (!counts.has(folder)) return http.error(404, NO_PHOTOS);
  if (state.pending) return http.error(409, BUSY);

  const parent = body.parent === undefined ? state.parentOf[folder] || null : body.parent;
  if (parent !== null && !state.parents[parent]) return http.error(400, 'That parent category does not exist');
  const target = cats.folderIn(clean.name, parent ? state.parents[parent].name : null, folder, taken);
  if (state.parents[target]) return http.error(409, `"${state.parents[target].name}" is a parent category. Please choose another name.`);

  const after = cats.draft(state);
  delete after.names[folder];
  delete after.parentOf[folder];
  after.names[target] = clean.name;
  if (parent) after.parentOf[target] = parent;
  movePriority(after, folder, target);
  const result = { from: folder, folder: target, name: clean.name, parent };
  if (target === folder) return commit(state, after, [], [], event, `Category ${folder} named "${clean.name}"`, result);

  const existing = counts.get(target) || 0;
  if (existing > 0 && merge !== true) {
    return http.json(409, {
      error: `"${cats.pathOf(target, state)}" already exists. Saving merges ${counts.get(folder)} photos into it.`,
      merge: { into: target, intoName: cats.pathOf(target, state), photos: counts.get(folder), existing },
    });
  }
  // Two photos with the same id would overwrite each other. Upload ids are random, so this only
  // happens with files named by hand in the S3 console.
  if (existing > 0) {
    const clash = [...ids.get(folder)].filter((id) => ids.get(target).has(id));
    if (clash.length > 0) return http.error(409, `These photos exist in both categories and cannot be merged: ${clash.join(', ')}`);
  }
  return commit(state, after, [{ from: folder, to: target, photos: counts.get(folder) }], [], event, `Category ${folder} -> ${target}`, result);
}

// POST /categories/nest with { folder, child } (FR-48). Turns a top-level category that holds photos
// into a parent with the same name and link, and moves its photos into a new subcategory.
// Example: "Birthday Cakes" becomes parent "Birthday Cakes" with subcategory "Classic".
async function nest(event) {
  const { folder, child } = http.readJson(event);
  if (!isValidCategory(folder)) return http.error(400, 'A valid category is required');
  const clean = cats.cleanName(child);
  if (clean.error) return http.error(400, clean.error);
  const { state, counts, taken } = await load();
  if (!counts.has(folder)) return http.error(404, NO_PHOTOS);
  if (state.pending) return http.error(409, BUSY);
  if (state.parentOf[folder]) return http.error(409, 'This is already a subcategory. Only 2 levels are allowed.');

  const parentName = cats.titleOf(folder, state);
  const target = cats.folderIn(clean.name, parentName, null, taken);
  if (counts.has(target) || state.parents[target]) return http.error(409, `"${clean.name}" is already in use here. Please choose another name.`);
  const after = cats.draft(state);
  delete after.names[folder];
  after.parents[folder] = { name: parentName };
  after.names[target] = clean.name;
  after.parentOf[target] = folder;
  return commit(state, after, [{ from: folder, to: target, photos: counts.get(folder) }], [], event,
    `Category ${folder} nested as ${target}`, { from: folder, folder: target, parent: folder, name: clean.name });
}

// POST /parents with { name } (FR-46). Creates an empty parent; it shows on the site once one of
// its subcategories holds photos.
async function createParent(event) {
  const clean = cats.cleanName(http.readJson(event).name);
  if (clean.error) return http.error(400, clean.error);
  const { state, taken } = await load();
  if (state.pending) return http.error(409, BUSY);
  const link = cats.folderFor(clean.name, null, taken);
  if (taken.has(link) && !state.redirects[link]) return http.error(409, `"${clean.name}" is already used by another category. To group a category's photos, use "Move into a subcategory".`);
  const after = cats.draft(state);
  after.parents[link] = { name: clean.name };
  return commit(state, after, [], [], event, `Parent ${link} created`, { link, name: clean.name });
}

// PUT /parents with { link, name } (FR-47). Renames a parent. Its link and every subcategory's
// folder are made from the new name, so the subcategories move with it; codes stay the same.
async function renameParent(event) {
  const { link } = http.readJson(event);
  const clean = cats.cleanName(http.readJson(event).name);
  if (clean.error) return http.error(400, clean.error);
  const { state, counts, taken } = await load();
  if (!state.parents[link]) return http.error(404, 'Parent category not found');
  if (state.pending) return http.error(409, BUSY);

  const children = Object.keys(state.parentOf).filter((f) => state.parentOf[f] === link && counts.has(f));
  const own = new Set([link, ...children]);
  const free = new Set([...taken].filter((t) => !own.has(t)));
  const newLink = cats.folderFor(clean.name, link, free);
  if (free.has(newLink) && !state.redirects[newLink]) return http.error(409, `"${clean.name}" is already used by another category.`);

  const after = cats.draft(state);
  delete after.parents[link];
  after.parents[newLink] = { name: clean.name };
  movePriority(after, link, newLink);
  const moves = [];
  for (const f of children) {
    const childName = cats.titleOf(f, state);
    const to = cats.folderIn(childName, clean.name, f, free);
    if (free.has(to) && counts.has(to)) return http.error(409, `The subcategory "${childName}" would clash with the existing category "${cats.pathOf(to, state)}".`);
    delete after.parentOf[f];
    delete after.names[f];
    after.parentOf[to] = newLink;
    after.names[to] = childName;
    movePriority(after, f, to);
    free.add(to);
    if (to !== f) moves.push({ from: f, to, photos: counts.get(f) });
  }
  // Subcategories that no longer hold photos keep pointing at the renamed parent.
  for (const [f, p] of Object.entries(after.parentOf)) if (p === link) after.parentOf[f] = newLink;
  const links = newLink !== link ? [{ from: link, to: newLink }] : [];
  return commit(state, after, moves, links, event, `Parent ${link} -> ${newLink}`, { from: link, link: newLink, name: clean.name });
}

// DELETE /parents with { link } (FR-47). Removes a parent without deleting photos: each subcategory
// becomes a top-level category named "Parent / Child", which keeps its folder and links.
async function deleteParent(event) {
  const { link } = http.readJson(event);
  const { state, counts, taken } = await load();
  if (!state.parents[link]) return http.error(404, 'Parent category not found');
  if (state.pending) return http.error(409, BUSY);
  const after = cats.draft(state);
  const parentName = after.parents[link].name;
  delete after.parents[link];
  delete after.priority[link];
  const moves = [];
  for (const [f, p] of Object.entries(state.parentOf)) {
    if (p !== link) continue;
    delete after.parentOf[f];
    if (!counts.has(f)) continue;
    const name = `${parentName} / ${cats.titleOf(f, state)}`.slice(0, cats.NAME_MAX).trim();
    const to = cats.folderFor(name, f, taken);
    delete after.names[f];
    after.names[to] = name;
    movePriority(after, f, to);
    if (to !== f) moves.push({ from: f, to, photos: counts.get(f) });
  }
  return commit(state, after, moves, [], event, `Parent ${link} removed`, { link });
}

// PUT /categories/priority with { target, level, from?, until?, yearly? } (FR-53, FR-54).
// target is a category's folder or a parent's link. Level 5 (normal) removes the priority.
// Nothing moves, so it is saved at once; refused while photos move, because the waiting change
// would otherwise overwrite it.
async function setPriority(event) {
  const body = http.readJson(event);
  const { target } = body;
  if (typeof target !== 'string' || !target) return http.error(400, 'A category or parent is required');
  const clean = cats.cleanPriority(body);
  if (clean.error) return http.error(400, clean.error);
  const { state, counts } = await load();
  if (!counts.has(target) && !state.parents[target]) return http.error(404, NO_PHOTOS);
  if (state.pending) return http.error(409, BUSY);
  const after = cats.draft(state);
  if (clean.priority) after.priority[target] = clean.priority;
  else delete after.priority[target];
  return commit(state, after, [], [], event, `Priority of ${target} set to ${clean.priority ? JSON.stringify(clean.priority) : 'normal'}`,
    { target, priority: clean.priority });
}

// Routes the request. Every admin may manage categories (FR-44).
exports.handler = http.handle(async (event) => {
  if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');
  switch (event.routeKey) {
    case 'GET /categories': return getCategories();
    case 'GET /categories/suggest': return suggest(event);
    case 'PUT /categories': return updateCategory(event);
    case 'POST /categories/nest': return nest(event);
    case 'POST /parents': return createParent(event);
    case 'PUT /parents': return renameParent(event);
    case 'DELETE /parents': return deleteParent(event);
    case 'PUT /categories/priority': return setPriority(event);
    default: return http.error(404, 'Not found');
  }
});
