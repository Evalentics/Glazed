// Helpers for building and reading S3 keys, so the key layout lives in one place.
// Layout: originals/<category>/<id>.<ext>, display/<category>/<id>.webp, thumbs/<category>/<id>.webp.

const config = require('./config');

const allowedExtensions = Object.values(config.photo.contentTypes);

// Reads an original photo key. Input: S3 key string.
// Returns { category, id, ext } or null when the key is not a valid original photo.
function parseOriginalKey(key) {
  if (typeof key !== 'string') return null;
  const match = /^originals\/([^/]+)\/([^/.]+)\.([^/.]+)$/.exec(key);
  if (!match) return null;
  const [, category, id, ext] = match;
  if (!config.categoryPattern.test(category)) return null;
  if (!config.idPattern.test(id)) return null;
  if (!allowedExtensions.includes(ext)) return null;
  return { category, id, ext };
}

// Reads a generated image key (thumb or display). Input: key and the prefix it must start with.
// Returns { category, id } or null when the key does not match the layout.
// The optional third input is the file extension, "webp" for images and "json" for details files.
function parseDerivedKey(key, prefix, ext = 'webp') {
  if (typeof key !== 'string' || !key.startsWith(prefix)) return null;
  const match = new RegExp(`^([^/]+)\\/([^/.]+)\\.${ext}$`).exec(key.slice(prefix.length));
  if (!match) return null;
  const [, category, id] = match;
  if (!config.categoryPattern.test(category) || !config.idPattern.test(id)) return null;
  return { category, id };
}

// Builds the key of the thumbnail for a photo. Input: category and id. Returns the S3 key.
function thumbKey(category, id) {
  return `${config.prefixes.thumbs}${category}/${id}.webp`;
}

// Builds the key of the lightbox image for a photo. Input: category and id. Returns the S3 key.
function displayKey(category, id) {
  return `${config.prefixes.display}${category}/${id}.webp`;
}

// Builds the key of an original upload. Input: category, id and extension. Returns the S3 key.
function originalKey(category, id, ext) {
  return `${config.prefixes.originals}${category}/${id}.${ext}`;
}

// Builds the key of a photo's link-preview JPEG. Input: category and id. Returns the S3 key.
function shareKey(category, id) {
  return `${config.prefixes.share}${category}/${id}.jpg`;
}

// Builds the key of a cake's page. Input: cake code such as RB-0012. Returns the S3 key.
function cakePageKey(code) {
  return `${config.prefixes.cakePages}${code}/index.html`;
}

// Builds the key of a photo's details file. Input: category and id. Returns the S3 key.
function metaKey(category, id) {
  return `${config.prefixes.meta}${category}/${id}.json`;
}

module.exports = { parseOriginalKey, parseDerivedKey, thumbKey, displayKey, originalKey, metaKey, shareKey, cakePageKey };
