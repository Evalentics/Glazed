// Cake codes such as RB-0012 (FR-37). Pure logic with no AWS calls, so it can be unit tested.
// The state is kept in data/codes.json: { next, photos: { "category/id": { code, pageHash } } }.
// Only the catalogue builder changes it, and that function never runs twice at once (FR-23),
// so two photos can never get the same code.

const config = require('./config');

// Formats a code. Inputs: prefix such as "RB" and a number. Returns for example "RB-0012".
function formatCode(prefix, n) {
  return `${prefix}-${String(n).padStart(config.codes.digits, '0')}`;
}

// Pattern of a valid code for a given prefix. Used to check links and searches.
function codePattern(prefix) {
  return new RegExp(`^${prefix}-[0-9]{${config.codes.digits},}$`);
}

// Returns an empty state for a stack that has no codes yet.
function emptyState() {
  return { next: 1, photos: {} };
}

// Gives every photo a code, keeping existing ones. New photos are numbered oldest first.
// Numbers are never reused: "next" only goes up, so an old message never points to another cake.
// Inputs: state, photos [{ category, id, uploadedAt }], prefix.
// Returns { state, changed, removed } where removed lists the codes of photos that no longer exist.
function assignCodes(state, photos, prefix) {
  const out = { next: state.next, photos: { ...state.photos } };
  const keys = new Set(photos.map((p) => `${p.category}/${p.id}`));
  const removed = [];
  for (const [key, entry] of Object.entries(out.photos)) {
    if (!keys.has(key)) {
      removed.push(entry.code);
      delete out.photos[key];
    }
  }
  const fresh = photos
    .filter((p) => !out.photos[`${p.category}/${p.id}`])
    .sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt) || a.id.localeCompare(b.id));
  for (const p of fresh) {
    out.photos[`${p.category}/${p.id}`] = { code: formatCode(prefix, out.next), pageHash: '', uploadedAt: p.uploadedAt };
    out.next += 1;
  }
  // The first upload time is kept here, because moving a photo to a renamed category gives its
  // S3 object a new date (FR-44). Entries made before this was added get it now.
  let backfilled = false;
  for (const p of photos) {
    const entry = out.photos[`${p.category}/${p.id}`];
    if (!entry.uploadedAt) {
      out.photos[`${p.category}/${p.id}`] = { ...entry, uploadedAt: p.uploadedAt };
      backfilled = true;
    }
  }
  return { state: out, changed: removed.length > 0 || fresh.length > 0 || backfilled, removed };
}

// Checks that a state read from S3 has the expected shape. Returns true or false.
function isValidState(s) {
  return Boolean(s && Number.isInteger(s.next) && s.next >= 1 && s.photos && typeof s.photos === 'object' && !Array.isArray(s.photos));
}

module.exports = { formatCode, codePattern, emptyState, assignCodes, isValidState };
