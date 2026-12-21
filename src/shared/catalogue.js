// Pure logic for the catalogue: what needs processing and what catalogue.json should contain.
// No AWS calls here, so it can be unit tested.

const keys = require('./keys');
const config = require('./config');

// Works out which photos still need images, and which generated files are left over.
// Inputs: originals [{ category, id, key }], and the existing thumb, display and details keys (arrays).
// Returns { toProcess: originals missing a thumb or display image, orphans: generated or details
// files whose original is gone }.
// shareKeys are the link-preview JPEGs (FR-38); a photo without one is processed again.
function planSync(originals, thumbKeys, displayKeys, metaKeys = [], shareKeys = null) {
  const thumbSet = new Set(thumbKeys);
  const displaySet = new Set(displayKeys);
  const shareSet = shareKeys ? new Set(shareKeys) : null;
  const toProcess = originals.filter(
    (o) => !thumbSet.has(keys.thumbKey(o.category, o.id)) || !displaySet.has(keys.displayKey(o.category, o.id))
      || (shareSet && !shareSet.has(keys.shareKey(o.category, o.id)))
  );

  const known = new Set(originals.map((o) => `${o.category}/${o.id}`));
  const hasOriginal = (parsed) => parsed && known.has(`${parsed.category}/${parsed.id}`);
  const orphans = [
    ...thumbKeys.filter((k) => !hasOriginal(keys.parseDerivedKey(k, config.prefixes.thumbs))),
    ...displayKeys.filter((k) => !hasOriginal(keys.parseDerivedKey(k, config.prefixes.display))),
    ...metaKeys.filter((k) => !hasOriginal(keys.parseDerivedKey(k, config.prefixes.meta, 'json'))),
    ...(shareKeys || []).filter((k) => !hasOriginal(keys.parseDerivedKey(k, config.prefixes.share, 'jpg'))),
  ];
  return { toProcess, orphans };
}

// Builds the catalogue object. Inputs: photos [{ category, id, uploadedAt, details? }] that already have
// both images, and the generation time. details holds the optional name, description, price and
// priceNote (FR-34); only filled fields are written. Returns the catalogue. Categories and photos are
// sorted so the same input always gives the same output (FR-23), and categories without photos do not
// appear (FR-6, FR-18).
// names maps folders to display names and redirects maps old folders to new ones (FR-43, FR-45);
// both are optional.
// parentOf maps a subcategory's folder to its parent's link (FR-46); the builder adds the parent
// list itself afterwards.
// priority maps folders to { level, from?, until?, yearly? } (FR-53); the public site sorts by it,
// because whether a period applies depends on the visitor's day.
function buildCatalogue(photos, generatedAt, names = {}, redirects = {}, parentOf = {}, priority = {}) {
  const byCategory = new Map();
  for (const p of photos) {
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category).push(p);
  }

  const categories = [...byCategory.keys()].sort().map((name) => {
    const list = byCategory.get(name).sort(
      (a, b) => a.uploadedAt.localeCompare(b.uploadedAt) || a.id.localeCompare(b.id)
    );
    return {
      name,
      ...(names[name] ? { title: names[name] } : {}),
      ...(parentOf[name] ? { parent: parentOf[name] } : {}),
      ...(priority[name] ? { priority: priority[name] } : {}),
      count: list.length,
      photos: list.map((p) => {
        const entry = {
          id: p.id,
          ...(p.code ? { code: p.code } : {}),
          thumb: keys.thumbKey(name, p.id),
          display: keys.displayKey(name, p.id),
          uploadedAt: p.uploadedAt,
        };
        // Fixed field order, so the same details always give the same file.
        for (const field of ['name', 'description', 'price', 'priceNote', 'soldOut']) {
          if (p.details && p.details[field] !== undefined) entry[field] = p.details[field];
        }
        return entry;
      }),
    };
  });

  // Sorted keys, so the same redirects always give the same file.
  const sortedRedirects = Object.fromEntries(Object.entries(redirects).sort(([a], [b]) => a.localeCompare(b)));
  return { generatedAt, categories, redirects: sortedRedirects };
}

// Compares two catalogues ignoring generatedAt. Returns true when the photos, names and redirects
// are the same, so the Lambda can skip a pointless write and cache invalidation.
function sameContent(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(a.categories) === JSON.stringify(b.categories)
    && JSON.stringify(a.redirects || {}) === JSON.stringify(b.redirects || {})
    && JSON.stringify(a.parents || []) === JSON.stringify(b.parents || []);
}

module.exports = { planSync, buildCatalogue, sameContent };
