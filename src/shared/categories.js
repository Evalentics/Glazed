// Category names and renames (FR-43 to FR-45). Pure logic with no AWS calls, so it can be unit tested.
// Each category has a display name, which admins type and visitors see (it may contain / and |),
// and a folder, made from it automatically, which is used in S3 keys and links.
// State, kept in data/categories.json and changed only through the photos API and the catalogue builder:
//   { names: { "<folder>": "<display name>" },
//     redirects: { "<old folder>": "<new folder>" },     kept forever
//     pending: { from, to, name, merge, by, at } | null }  a rename waiting for the builder

const config = require('./config');

const NAME_MAX = 40;
const FOLDER_MAX = 30;
// Letters of any script (so Hindi and Marathi work), their accents, digits, spaces and these signs.
const NAME_CHARS = /^[\p{L}\p{M}\p{N} /|&\-'(),.\u2013\u2014]+$/u;

// Returns an empty state for a stack that has no names yet.
function emptyState() {
  return { names: {}, redirects: {}, pending: null };
}

// Checks that a state read from S3 has the expected shape. Returns true or false.
function isValidState(s) {
  const obj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  return obj(s) && obj(s.names) && obj(s.redirects) && (s.pending === null || obj(s.pending));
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
  NAME_MAX, emptyState, isValidState, cleanName, toFolder, titleOf, folderFor,
  addRedirect, liveRedirects, planMove, remapCodes,
};
