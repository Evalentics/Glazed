// Photo and category management for admins: lists photos (FR-16), deletes one (FR-17), saves a
// photo's details and sold-out flag (FR-34, FR-41), and names, renames or merges categories
// (FR-43 to FR-45). The file moves of a rename are done by the catalogue builder.
// S3 is the source of truth, so the list comes from the bucket, not from catalogue.json.

const { S3Client, ListObjectsV2Command, DeleteObjectsCommand, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const keys = require('../../shared/keys');
const { isValidCategory } = require('../../shared/validation');
const details = require('../../shared/details');
const cats = require('../../shared/categories');

const s3 = new S3Client({});
const sqs = new SQSClient({});
const bucket = process.env.BUCKET_NAME;
const queueUrl = process.env.CATALOGUE_QUEUE_URL;

// Message shown while a category's files are being moved (FR-44).
const BUSY = 'This category is being renamed. Please try again in a minute.';

// Reads the category state. A missing file means no names, redirects or renames yet.
async function readCategories() {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: config.categoriesFile }));
    const state = JSON.parse(await res.Body.transformToString());
    if (!cats.isValidState(state)) throw new Error(`${config.categoriesFile} is not valid`);
    return state;
  } catch (err) {
    if (err.name === 'NoSuchKey') return cats.emptyState();
    throw err;
  }
}

// Saves the category state.
function writeCategories(state) {
  return s3.send(new PutObjectCommand({ Bucket: bucket, Key: config.categoriesFile, Body: JSON.stringify(state), ContentType: 'application/json' }));
}

// Whether a category is part of a rename that has not finished. Input: state and folder.
function isBusy(state, category) {
  return Boolean(state.pending && (state.pending.from === category || state.pending.to === category));
}

// Asks the catalogue builder to run, through its usual queue.
function requestRebuild(reason) {
  return sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify({ reason, at: new Date().toISOString() }) }));
}

// Lists the folders that hold photos, using the S3 folder listing instead of every object.
async function categoryFolders() {
  const folders = new Set();
  let token;
  do {
    const res = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: config.prefixes.originals, Delimiter: '/', ContinuationToken: token }));
    for (const p of res.CommonPrefixes || []) {
      const f = p.Prefix.slice(config.prefixes.originals.length, -1);
      if (isValidCategory(f)) folders.add(f);
    }
    token = res.NextContinuationToken;
  } while (token);
  return folders;
}

// Lists every original photo under a prefix. Input: prefix. Returns [{ category, id, ext, key, uploadedAt }].
async function listOriginals(prefix) {
  const photos = [];
  let token;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token })
    );
    for (const o of res.Contents || []) {
      const parsed = keys.parseOriginalKey(o.Key);
      if (parsed) photos.push({ ...parsed, key: o.Key, uploadedAt: o.LastModified.toISOString() });
    }
    token = res.NextContinuationToken;
  } while (token);
  return photos;
}

// GET /photos?category=x. Without a category, all photos are returned. Newest first.
async function listPhotos(event) {
  const category = event.queryStringParameters?.category;
  if (category !== undefined && !isValidCategory(category)) {
    return http.error(400, 'Category must be 2 to 30 lowercase letters, digits or hyphens');
  }
  const prefix = config.prefixes.originals + (category ? `${category}/` : '');
  const photos = (await listOriginals(prefix))
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.id.localeCompare(b.id))
    .map((p) => ({
      id: p.id,
      category: p.category,
      thumbUrl: '/' + keys.thumbKey(p.category, p.id),
      uploadedAt: p.uploadedAt,
    }));
  return http.json(200, { photos });
}

// DELETE /photos with { category, id }. Removes the original and its generated images.
// The bucket is versioned, so a deleted photo can still be restored for 30 days (NFR-14).
async function deletePhoto(event) {
  const { category, id } = http.readJson(event);
  if (!isValidCategory(category) || typeof id !== 'string' || !config.idPattern.test(id)) {
    return http.error(400, 'A valid category and photo id are required');
  }
  // The extension is not sent by the browser, so look the original up by its id.
  const matches = (await listOriginals(`${config.prefixes.originals}${category}/${id}.`)).filter((p) => p.id === id);
  if (matches.length === 0) return http.error(404, 'Photo not found');

  const objects = [
    ...matches.map((p) => ({ Key: p.key })),
    { Key: keys.thumbKey(category, id) },
    { Key: keys.displayKey(category, id) },
    { Key: keys.metaKey(category, id) },
    { Key: keys.shareKey(category, id) },
  ];
  const res = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
  if (res.Errors && res.Errors.length > 0) {
    console.error(`Delete failed for ${category}/${id}:`, JSON.stringify(res.Errors));
    return http.error(500, 'The photo could not be deleted. Please try again.');
  }
  console.log(`Deleted ${category}/${id} for ${auth.callerEmail(event)}`);
  return http.empty(204);
}

// PUT /photos/meta with { category, id, name, description, price, priceNote } (FR-34).
// Saves the details file; the catalogue builder copies it into catalogue.json within about 30 seconds.
// Sending all fields empty removes the details.
async function setDetails(event) {
  const body = http.readJson(event);
  const { category, id } = body;
  if (!isValidCategory(category) || typeof id !== 'string' || !config.idPattern.test(id)) {
    return http.error(400, 'A valid category and photo id are required');
  }
  const { details: values, errors } = details.normalize(body);
  if (errors.length > 0) return http.error(400, errors.join('. '));

  // Details only make sense for a photo that exists.
  const exists = (await listOriginals(`${config.prefixes.originals}${category}/${id}.`)).some((p) => p.id === id);
  if (!exists) return http.error(404, 'Photo not found');

  const Key = keys.metaKey(category, id);
  if (details.isEmpty(values)) {
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key }], Quiet: true } }));
  } else {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: JSON.stringify(values), ContentType: 'application/json' }));
  }
  console.log(`Details of ${category}/${id} saved by ${auth.callerEmail(event)}`);
  return http.json(200, { details: values });
}

// PATCH /photos/meta with { category, id, soldOut }. Changes only the sold-out flag and keeps
// the stored name, description and price (FR-41). The browser's copy of the details comes from
// catalogue.json, which can be ~30 seconds old, so a full PUT from it could undo a recent edit.
async function setSoldOut(event) {
  const { category, id, soldOut } = http.readJson(event);
  if (!isValidCategory(category) || typeof id !== 'string' || !config.idPattern.test(id)) {
    return http.error(400, 'A valid category and photo id are required');
  }
  if (typeof soldOut !== 'boolean') return http.error(400, '"soldOut" must be true or false');
  const exists = (await listOriginals(`${config.prefixes.originals}${category}/${id}.`)).some((p) => p.id === id);
  if (!exists) return http.error(404, 'Photo not found');

  const Key = keys.metaKey(category, id);
  let current = {};
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }));
    current = JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name !== 'NoSuchKey') throw err;
  }
  const { details: values, errors } = details.normalize({ ...current, soldOut });
  if (errors.length > 0) return http.error(400, errors.join('. '));
  if (details.isEmpty(values)) {
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key }], Quiet: true } }));
  } else {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key, Body: JSON.stringify(values), ContentType: 'application/json' }));
  }
  console.log(`${category}/${id} marked ${soldOut ? 'sold out' : 'available'} by ${auth.callerEmail(event)}`);
  return http.json(200, { details: values });
}

// GET /categories/suggest?name=..&current=.. Shows the admin which folder and link a display name
// gives, and whether that folder already holds photos, before anything is saved (FR-43).
// Returns { name, folder, exists, photos } or 400 with the reason the name is not allowed.
async function suggestFolder(event) {
  const q = event.queryStringParameters || {};
  const clean = cats.cleanName(q.name);
  if (clean.error) return http.error(400, clean.error);
  const current = isValidCategory(q.current) ? q.current : null;
  const [state, folders] = await Promise.all([readCategories(), categoryFolders()]);
  const taken = new Set([...folders, ...Object.keys(state.redirects)]);
  const folder = cats.folderFor(clean.name, current, taken);
  const photos = folders.has(folder) ? (await listOriginals(`${config.prefixes.originals}${folder}/`)).length : 0;
  return http.json(200, { name: clean.name, folder, exists: photos > 0, photos, title: photos > 0 ? cats.titleOf(folder, state) : clean.name });
}

// PUT /categories with { folder, name, merge? } (FR-43 to FR-45). Open to all admins.
// Wording only (same folder): saved at once, 200. New folder: the move is queued for the catalogue
// builder, 202. Existing folder: 409 with the photo counts, unless merge is true. One rename at a time.
async function renameCategory(event) {
  const { folder, name, merge } = http.readJson(event);
  if (!isValidCategory(folder)) return http.error(400, 'A valid category is required');
  const clean = cats.cleanName(name);
  if (clean.error) return http.error(400, clean.error);

  const [state, folders] = await Promise.all([readCategories(), categoryFolders()]);
  if (!folders.has(folder)) return http.error(404, 'Category not found');
  if (state.pending) return http.error(409, 'Another category is being renamed. Please try again in a minute.');

  const taken = new Set([...folders, ...Object.keys(state.redirects)]);
  const target = cats.folderFor(clean.name, folder, taken);
  if (target === folder) {
    state.names[folder] = clean.name;
    await writeCategories(state);
    await requestRebuild(`name of ${folder}`);
    console.log(`Category ${folder} named "${clean.name}" by ${auth.callerEmail(event)}`);
    return http.json(200, { status: 'saved', folder, name: clean.name });
  }

  const source = await listOriginals(`${config.prefixes.originals}${folder}/`);
  const existing = folders.has(target) ? await listOriginals(`${config.prefixes.originals}${target}/`) : [];
  if (existing.length > 0) {
    if (merge !== true) {
      return http.json(409, {
        error: `"${cats.titleOf(target, state)}" already exists. Renaming merges ${source.length} photos into it.`,
        merge: { into: target, intoName: cats.titleOf(target, state), photos: source.length, existing: existing.length },
      });
    }
    // Two photos with the same id would overwrite each other. Upload ids are random, so this only
    // happens with files named by hand in the S3 console.
    const ids = new Set(existing.map((p) => p.id));
    const clash = source.filter((p) => ids.has(p.id)).map((p) => p.id);
    if (clash.length > 0) return http.error(409, `These photos exist in both categories and cannot be merged: ${clash.join(', ')}`);
  }

  state.pending = { from: folder, to: target, name: clean.name, merge: existing.length > 0, by: auth.callerEmail(event), at: new Date().toISOString() };
  await writeCategories(state);
  await requestRebuild(`rename ${folder} to ${target}`);
  console.log(`Category ${folder} -> ${target} ("${clean.name}") queued by ${auth.callerEmail(event)}`);
  return http.json(202, { status: 'renaming', from: folder, folder: target, name: clean.name, photos: source.length });
}

// Refuses changes to photos in a category whose files are being moved, so nothing is lost mid-move.
// Input: the category of the request. Returns an error response, or null when the change may go ahead.
async function refuseIfBusy(category) {
  return isBusy(await readCategories(), category) ? http.error(409, BUSY) : null;
}

// Routes the request. Only admins and super admins may use these routes (FR-9).
exports.handler = http.handle(async (event) => {
  if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');
  if (['DELETE /photos', 'PUT /photos/meta', 'PATCH /photos/meta'].includes(event.routeKey)) {
    const busy = await refuseIfBusy(http.readJson(event).category);
    if (busy) return busy;
  }
  switch (event.routeKey) {
    case 'GET /photos': return listPhotos(event);
    case 'DELETE /photos': return deletePhoto(event);
    case 'PUT /photos/meta': return setDetails(event);
    case 'PATCH /photos/meta': return setSoldOut(event);
    case 'GET /categories/suggest': return suggestFolder(event);
    case 'PUT /categories': return renameCategory(event);
    default: return http.error(405, 'Method not allowed');
  }
});
