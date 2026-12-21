// Category names, renames and parent categories (FR-43 to FR-48). Pure logic with no AWS calls,
// so it can be unit tested. Each category has a display name, which admins type and visitors see
// (it may contain / and |), and a folder, made from it automatically, used in S3 keys and links.
// Categories hold photos. A parent category only groups categories (2 levels, FR-46); it has a
// link but no folder of photos. A subcategory's folder is made from both names (birthday-cakes-kids).
// State, kept in data/categories.json and changed only through the photos API and the catalogue builder:
//   { names: { "<folder>": "<display name>" },          a subcategory's name is its own part ("Kids")
//     parents: { "<parent link>": { name } },
//     parentOf: { "<folder>": "<parent link>" },        categories without an entry are top-level
//     redirects: { "<old link>": "<new link>" },        kept forever
//     pending: { moves: [{ from, to }], after: { names, parents, parentOf }, merge, by, at } | null }
// pending holds folder moves waiting for the catalogue builder and the state to apply once they are done.

const config = require('./config');

const NAME_MAX = 40;
const FOLDER_MAX = 30;
// Letters of any script (so Hindi and Marathi work), their accents, digits, spaces and these signs.
const NAME_CHARS = /^[\p{L}\p{M}\p{N} /|&\-'(),.\u2013\u2014]+$/u;

// Returns an empty state for a stack that has no names yet.
function emptyState() {
  return { names: {}, parents: {}, parentOf: {}, priority: {}, redirects: {}, pending: null };
}

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// Checks that a state read from S3 has the expected shape. Returns true or false.
// parents and parentOf may be missing in files written before subcategories existed, and
// priority in files written before priorities existed (FR-53).
function isValidState(s) {
  return isObj(s) && isObj(s.names) && isObj(s.redirects) && (s.pending === null || isObj(s.pending))
    && (s.parents === undefined || isObj(s.parents)) && (s.parentOf === undefined || isObj(s.parentOf))
    && (s.priority === undefined || isObj(s.priority));
}

// Fills in parts missing from older files and turns an old single rename ({ from, to, name })
// into the current form. Input: a valid state. Returns a new state.
function normalizeState(s) {
  const out = { names: { ...s.names }, parents: { ...(s.parents || {}) }, parentOf: { ...(s.parentOf || {}) }, priority: { ...(s.priority || {}) }, redirects: { ...s.redirects }, pending: s.pending };
  if (out.pending && !out.pending.moves && out.pending.from) {
    const { from, to, name, merge, by, at } = out.pending;
    const names = { ...out.names, [to]: name };
    delete names[from];
    out.pending = { moves: [{ from, to }], after: { names, parents: out.parents, parentOf: out.parentOf }, merge, by, at };
  }
  return out;
}

// Whether a folder is being moved by the waiting rename. Inputs: state and folder.
function isMoving(state, folder) {
  return Boolean(state.pending && (state.pending.moves || []).some((m) => m.from === folder || m.to === folder));
}

// The link of a category (its folder) for a display name. Under a parent, the folder is made from
// both names, so "Kids" under "Birthday Cakes" gets birthday-cakes-kids (FR-46).
// Inputs: name, parent display name or null, current folder, folders in use. Returns the folder.
function folderIn(name, parentName, current, taken) {
  return folderFor(parentName ? `${parentName} ${name}` : name, current, taken);
}

// The full shown name of a category: "Birthday Cakes › Kids" for a subcategory, its name otherwise.
function pathOf(folder, state) {
  const p = state.parentOf && state.parentOf[folder];
  return p && state.parents[p] ? `${state.parents[p].name} \u203a ${titleOf(folder, state)}` : titleOf(folder, state);
}

// Applies a finished waiting rename: the state saved with it, plus a redirect for every moved folder.
// Input: state with pending. Returns a new state with pending cleared.
// pending.links lists extra old-to-new links without files, such as a renamed parent's own link.
function applyPending(state) {
  const { moves, after, links = [] } = state.pending;
  let redirects = { ...state.redirects };
  for (const m of [...moves, ...links]) redirects = addRedirect(redirects, m.from, m.to);
  return { names: after.names, parents: after.parents, parentOf: after.parentOf, priority: after.priority || state.priority || {}, redirects, pending: null };
}

// Copies the parts of a state that a change works on, so the change can be built without touching
// the original. Input: state. Returns { names, parents, parentOf, priority }.
function draft(state) {
  return { names: { ...state.names }, parents: JSON.parse(JSON.stringify(state.parents)), parentOf: { ...state.parentOf }, priority: JSON.parse(JSON.stringify(state.priority || {})) };
}

// Builds the parent list for catalogue.json, from the categories that hold photos.
// Inputs: catalogue categories [{ name, title?, count, photos }] and the state.
// Returns [{ name, title, count, cover, children: [folder] }] sorted by title, children sorted by
// title too (FR-47). Parents whose subcategories hold no photos are left out, like empty categories.
function buildParents(categories, state) {
  const byFolder = new Map(categories.map((c) => [c.name, c]));
  const out = [];
  for (const [link, p] of Object.entries(state.parents || {})) {
    const children = Object.entries(state.parentOf || {})
      .filter(([folder, parent]) => parent === link && byFolder.has(folder))
      .map(([folder]) => byFolder.get(folder))
      .sort((a, b) => titleOf(a.name, state).localeCompare(titleOf(b.name, state)));
    if (children.length === 0) continue;
    out.push({
      name: link,
      title: p.name,
      count: children.reduce((n, c) => n + c.count, 0),
      cover: children[0].photos[0].thumb,
      children: children.map((c) => c.name),
      ...(state.priority && state.priority[link] ? { priority: state.priority[link] } : {}),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

// Tidies and checks a display name. Input: any value. Returns { name } or { error }.
function cleanName(value) {
  if (typeof value !== 'string') return { error: 'Category name must be text' };
  const name = value.replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'Please enter a category name' };
  if (name.length > NAME_MAX) return { error: `Category name is longer than ${NAME_MAX} characters` };
  if (!NAME_CHARS.test(name)) return { error: "Category names may use letters, digits, spaces and / | & - ' ( ) , . only" };
  if ((name.match(/[\p{L}\p{N}]/gu) || []).length < 2) return { error: 'Category name needs at least 2 letters or digits' };
  return { name };
}

// Makes the folder from a display name: lowercase, & as "and", accents removed, every other sign
// becomes one hyphen, cut to 30 characters at a word. Returns the folder, or null when nothing is
// left (for example a name written only in Hindi), in which case a numbered folder is used.
function toFolder(name) {
  // Apostrophes are dropped, not turned into hyphens, so "Mom's" gives "moms".
  let f = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['\u2019]/g, '').replace(/&/g, ' and ');
  f = f.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (f.length > FOLDER_MAX) {
    const cut = f.slice(0, FOLDER_MAX + 1);
    f = cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : f.slice(0, FOLDER_MAX);
    f = f.replace(/-+$/, '');
  }
  return config.categoryPattern.test(f) ? f : null;
}

// The shown name of a folder: the saved display name, or one made from the folder for categories
// that were never named, such as "birthday-cakes" shown as "Birthday cakes".
function titleOf(folder, state) {
  if (state && state.names && state.names[folder]) return state.names[folder];
  const text = folder.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Picks the folder for a display name. Inputs: name, the current folder (when renaming), and every
// folder already in use (categories and redirect sources). Returns the folder.
// A name with no usable letters gets category-N; a category that already has such a folder keeps it.
function folderFor(name, current, taken) {
  const f = toFolder(name);
  if (f) return f;
  if (current && /^category-\d+$/.test(current)) return current;
  let n = 1;
  while (taken.has(`category-${n}`)) n += 1;
  return `category-${n}`;
}

// Records that one folder was renamed to another, keeping old links working forever.
// Chains are shortened (a->b then b->c gives a->c), and a folder that exists again is never redirected.
// Inputs: redirects and the two folders. Returns new redirects.
function addRedirect(redirects, from, to) {
  const out = {};
  for (const [k, v] of Object.entries(redirects)) out[k] = v === from ? to : v;
  out[from] = to;
  delete out[to];
  for (const [k, v] of Object.entries(out)) if (k === v) delete out[k];
  return out;
}

// Drops redirects whose old folder is a real category again (the category wins). Returns new redirects.
function liveRedirects(redirects, folders) {
  const out = {};
  for (const [k, v] of Object.entries(redirects)) if (!folders.has(k)) out[k] = v;
  return out;
}

// Plans the files to move for a rename. Inputs: keys found under each prefix for the old folder
// ({ prefix: [keys] }), the old and new folders. Returns [{ from, to }] key pairs.
function planMove(keysByPrefix, from, to) {
  const moves = [];
  for (const [prefix, list] of Object.entries(keysByPrefix)) {
    for (const key of list) {
      if (key.startsWith(`${prefix}${from}/`)) moves.push({ from: key, to: `${prefix}${to}/${key.slice(prefix.length + from.length + 1)}` });
    }
  }
  return moves;
}

// ---------- Priority (FR-53, FR-54) ----------

const LEVEL_NORMAL = 5;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Whether text is a real calendar date: "2026-12-15" (fixed) or "12-15" (yearly, where 02-29 is
// allowed and counts as 28 February in other years). Inputs: text and whether it is yearly.
function isDate(text, yearly) {
  if (typeof text !== 'string') return false;
  const m = yearly ? /^(\d{2})-(\d{2})$/.exec(text) : /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [month, day] = yearly ? [Number(m[1]), Number(m[2])] : [Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > DAYS_IN_MONTH[month - 1]) return false;
  if (!yearly) {
    const d = new Date(Date.UTC(Number(m[1]), month - 1, day));
    return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  }
  return true;
}

// Checks a priority sent by the admin console (FR-53). Input: { level, from?, until?, yearly? }.
// level 1 is shown first and 5 is normal. A period is optional: fixed dates ("2026-12-15") or, with
// yearly, day and month ("12-15") that repeat every year and may cross New Year ("12-15" to
// "01-05"). Returns { priority } (null for normal, so nothing is stored) or { error }.
function cleanPriority(input) {
  const src = isObj(input) ? input : {};
  const level = src.level;
  if (!Number.isInteger(level) || level < 1 || level > LEVEL_NORMAL) return { error: 'Priority must be a whole number from 1 to 5' };
  if (level === LEVEL_NORMAL) return { priority: null };
  const yearly = src.yearly === true;
  const from = src.from || null;
  const until = src.until || null;
  if (!from && !until) return { priority: { level } };
  if (yearly && (!from || !until)) return { error: 'A yearly period needs both a start and an end day' };
  for (const [label, v] of [['Start', from], ['End', until]]) {
    if (v && !isDate(v, yearly)) return { error: `${label} date is not a real date${yearly ? ' (use month and day, for example 12-15)' : ' (use for example 2026-12-15)'}` };
  }
  if (!yearly && from && until && until < from) return { error: 'The end date is before the start date' };
  return { priority: { level, ...(from ? { from } : {}), ...(until ? { until } : {}), ...(yearly ? { yearly: true } : {}) } };
}

// Moves the code list entries of renamed photos to their new folder (FR-37: codes never change).
// Inputs: code state, old and new folders. Returns a new code state.
function remapCodes(codeState, from, to) {
  const photos = {};
  for (const [key, entry] of Object.entries(codeState.photos)) {
    photos[key.startsWith(`${from}/`) ? `${to}/${key.slice(from.length + 1)}` : key] = entry;
  }
  return { ...codeState, photos };
}

module.exports = {
  NAME_MAX, emptyState, isValidState, normalizeState, isMoving, cleanName, toFolder, titleOf, folderFor,
  folderIn, pathOf, applyPending, draft, buildParents, addRedirect, liveRedirects, planMove, remapCodes,
  cleanPriority, isDate, LEVEL_NORMAL,
};
