// Rebuilds the photo catalogue. Triggered through SQS whenever a file is added to or removed from originals/
// or meta/. It makes missing thumbnails, display images and share images, removes generated and details
// files whose original is gone, gives every photo a cake code (FR-37), writes one page per cake (FR-38),
// and rewrites catalogue.json with each photo's code, name, description and price. It also keeps the
// home page's search tags, robots.txt and sitemap.xml up to date (FR-55, FR-56); it runs when
// branding.json changes and after every deploy for that.
// It always looks at the whole bucket instead of the event contents, so running it twice gives the same result (FR-23).

const crypto = require('crypto');
const sharp = require('sharp');
const {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
  CopyObjectCommand,
} = require('@aws-sdk/client-s3');
const { CloudFrontClient, CreateInvalidationCommand } = require('@aws-sdk/client-cloudfront');

const config = require('../../shared/config');
const keys = require('../../shared/keys');
const { planSync, buildCatalogue, sameContent } = require('../../shared/catalogue');
const { normalize: normalizeDetails, publicDetails } = require('../../shared/details');
const codes = require('../../shared/codes');
const cakePage = require('../../shared/cakepage');
const cats = require('../../shared/categories');
const seo = require('../../shared/seo');
const brandingRules = require('../../shared/branding');

const s3 = new S3Client({});
const cloudfront = new CloudFrontClient({});
const bucket = process.env.BUCKET_NAME;
const distributionId = process.env.DISTRIBUTION_ID;
const codePrefix = process.env.CODE_PREFIX;
const siteUrl = process.env.SITE_URL;

// How many photos are resized at the same time. Kept low to stay within Lambda memory.
const PARALLEL_PHOTOS = 3;
// How many small files (details, pages) are read or written at the same time.
const PARALLEL_SMALL = 25;
// Generated images never change for a given id, so browsers may cache them for a year.
const IMAGE_CACHE = 'public, max-age=31536000, immutable';

// Lists every object under a prefix. Input: prefix. Returns [{ key, lastModified }].
async function listAll(prefix) {
  const found = [];
  let token;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token })
    );
    for (const o of res.Contents || []) found.push({ key: o.Key, lastModified: o.LastModified });
    token = res.NextContinuationToken;
  } while (token);
  return found;
}

// Runs fn over items, a few at a time. Inputs: array, how many at once, async function.
async function inGroups(items, size, fn) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

// Makes one resized image from an original. Inputs: original bytes, width and "webp" or "jpeg".
// Returns a Buffer. rotate() applies the camera orientation so phone photos are not sideways.
function resize(bytes, width, format) {
  const img = sharp(bytes).rotate().resize({ width, withoutEnlargement: true });
  // JPEG has no transparency, so transparent PNG areas become white instead of black.
  return format === 'jpeg' ? img.flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer() : img.webp({ quality: 78 }).toBuffer();
}

// Creates the thumbnail, display image and share image for one original. Input: { category, id, key }.
// Errors are logged with the object key and rethrown so the caller can skip this photo.
async function processPhoto(photo) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: photo.key }));
    const bytes = await res.Body.transformToByteArray();
    const [thumb, display, share] = await Promise.all([
      resize(bytes, config.images.thumbWidth, 'webp'),
      resize(bytes, config.images.displayWidth, 'webp'),
      resize(bytes, config.images.shareWidth, 'jpeg'),
    ]);
    const put = (key, body, type) =>
      s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type, CacheControl: IMAGE_CACHE }));
    await Promise.all([
      put(keys.thumbKey(photo.category, photo.id), thumb, 'image/webp'),
      put(keys.displayKey(photo.category, photo.id), display, 'image/webp'),
      put(keys.shareKey(photo.category, photo.id), share, 'image/jpeg'),
    ]);
  } catch (err) {
    console.error(`Failed to process ${photo.key}: ${err.message}`);
    throw err;
  }
}

// Deletes objects. Input: array of keys.
async function deleteKeys(list) {
  for (let i = 0; i < list.length; i += 1000) {
    const batch = list.slice(i, i + 1000).map((Key) => ({ Key }));
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch, Quiet: true } }));
  }
}

// Reads a JSON object from the bucket. Input: key. Returns the parsed value, or null when it does not exist.
async function readJson(key) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey') return null;
    throw err;
  }
}

// Reads a text file from the bucket. Input: key. Returns the text, or null when it does not exist.
async function readText(key) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return await res.Body.transformToString();
  } catch (err) {
    if (err.name === 'NoSuchKey') return null;
    throw err;
  }
}

// Reads one photo's details file and checks it again, so a bad file can never break the catalogue.
// Input: S3 key. Returns the public details (private fields such as originalName removed, FR-51),
// or undefined when the file cannot be read or is not valid.
async function readDetails(key) {
  try {
    const { details, errors } = normalizeDetails(await readJson(key));
    if (errors.length > 0) {
      console.warn(`Ignoring invalid details in ${key}: ${errors.join('. ')}`);
      return undefined;
    }
    return publicDetails(details);
  } catch (err) {
    console.error(`Failed to read details ${key}: ${err.message}`);
    return undefined;
  }
}

// Reads the code list. A missing file means no codes yet. A broken file stops the run instead of
// starting the numbers again, which could give an old code to a new cake.
async function readCodes() {
  const state = await readJson(config.codes.file);
  if (state === null) return codes.emptyState();
  if (!codes.isValidState(state)) throw new Error(`${config.codes.file} is not valid; fix or restore it from a previous version`);
  return state;
}

// Reads the category state (names, redirects, waiting rename). A broken file stops the run, so a
// rename is never half-applied from bad data.
async function readCategories() {
  const state = await readJson(config.categoriesFile);
  if (state === null) return cats.emptyState();
  if (!cats.isValidState(state)) throw new Error(`${config.categoriesFile} is not valid; fix or restore it from a previous version`);
  return cats.normalizeState(state);
}

// Every prefix that holds per-photo files, which a rename must move together.
const PHOTO_PREFIXES = () => [config.prefixes.originals, config.prefixes.thumbs, config.prefixes.display, config.prefixes.share, config.prefixes.meta];

// Carries out the waiting rename: every folder move in its list, then the category state saved
// with it (FR-44 to FR-48). Renaming a parent moves all its subcategories in one go.
// Inputs: category state and code state (both changed in place). Returns how many files moved.
async function applyRename(catState, codeState) {
  let files = 0;
  for (const m of catState.pending.moves) files += await moveFolder(m.from, m.to, codeState);
  Object.assign(catState, cats.applyPending(catState));
  // Saved now, so a later failure in this run cannot apply the rename twice.
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: config.codes.file, Body: JSON.stringify(codeState), ContentType: 'application/json' }));
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: config.categoriesFile, Body: JSON.stringify(catState), ContentType: 'application/json' }));
  return files;
}

// Moves every file of one category folder to another (FR-44, FR-45). Copies first and deletes only
// after every copy worked, so a failed run can simply run again: files already copied are copied
// again, nothing is lost. The code list moves with the photos, so codes and cake pages stay the same.
// Inputs: old and new folder, code state (changed in place). Returns how many files were moved.
async function moveFolder(from, to, codeState) {
  const keysByPrefix = {};
  await Promise.all(PHOTO_PREFIXES().map(async (prefix) => {
    keysByPrefix[prefix] = (await listAll(`${prefix}${from}/`)).map((o) => o.key);
  }));
  // Keep each photo's first upload time before its object gets a new date by the copy.
  for (const o of await listAll(`${config.prefixes.originals}${from}/`)) {
    const parsed = keys.parseOriginalKey(o.key);
    const entry = parsed && codeState.photos[`${parsed.category}/${parsed.id}`];
    if (entry && !entry.uploadedAt) entry.uploadedAt = o.lastModified.toISOString();
  }

  const moves = cats.planMove(keysByPrefix, from, to);
  await inGroups(moves, PARALLEL_SMALL, (m) => s3.send(new CopyObjectCommand({
    Bucket: bucket,
    CopySource: encodeURIComponent(`${bucket}/${m.from}`).replace(/%2F/g, '/'),
    Key: m.to,
    MetadataDirective: 'COPY',
  })));
  await deleteKeys(moves.map((m) => m.from));
  Object.assign(codeState, cats.remapCodes(codeState, from, to));
  console.log(`Moved category ${from} -> ${to}: ${moves.length} files`);
  return moves.length;
}

// Reads branding.json, cleaned by the same rules as the editor, for the cake pages and search tags.
// A missing or unreadable file gives the defaults with a neutral name, so pages are still written.
async function readBranding() {
  try {
    const b = await readJson(config.files.branding);
    if (b) return brandingRules.normalize(b).branding;
  } catch (err) {
    console.error(`Failed to read branding: ${err.message}`);
  }
  return { ...brandingRules.defaults(), businessName: 'Cakes' };
}

// Writes a site file only when its content changed. Inputs: key, text and content type.
// Returns true when it was written.
async function writeIfChanged(key, text, type) {
  if ((await readText(key)) === text) return false;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: text, ContentType: type, CacheControl: 'public, max-age=300' }));
  return true;
}

// Keeps the search engine files current (FR-55, FR-56): the tags in the home page, robots.txt
// and sitemap.xml. Inputs: branding and the codes of the cakes on the site. Returns the CloudFront
// paths that changed.
async function syncSeo(branding, cakeCodes) {
  const paths = [];
  const home = await readText(config.files.home);
  if (home !== null) {
    const next = seo.injectHome(home, seo.homeHead(branding, siteUrl));
    if (next === null) console.warn('index.html has no seo markers; its search tags were not written');
    else if (next !== home && await writeIfChanged(config.files.home, next, 'text/html; charset=utf-8')) paths.push('/', '/index.html');
  }
  if (await writeIfChanged(config.files.robots, seo.robots(siteUrl), 'text/plain; charset=utf-8')) paths.push('/robots.txt');
  if (await writeIfChanged(config.files.sitemap, seo.sitemap(siteUrl, cakeCodes), 'application/xml; charset=utf-8')) paths.push('/sitemap.xml');
  return paths;
}

// Writes the page of every ready photo whose content changed, and deletes pages of removed photos.
// Inputs: ready photos (with code and details), code state, removed codes, category state and the
// business name.
// Returns how many pages were written or deleted.
async function syncPages(ready, state, removed, catState, name) {
  let changed = 0;
  await inGroups(ready, PARALLEL_SMALL, async (photo) => {
    const title = cats.pathOf(photo.category, catState);
    const html = cakePage.render({ ...photo, ...(photo.details || {}) }, siteUrl, name, title);
    const hash = crypto.createHash('sha256').update(html).digest('hex').slice(0, 16);
    const entry = state.photos[`${photo.category}/${photo.id}`];
    if (entry.pageHash === hash) return;
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: keys.cakePageKey(photo.code),
      Body: html,
      ContentType: 'text/html; charset=utf-8',
      CacheControl: 'public, max-age=300',
    }));
    entry.pageHash = hash;
    changed += 1;
  });
  if (removed.length > 0) {
    await deleteKeys(removed.map((code) => keys.cakePageKey(code)));
    changed += removed.length;
  }
  return changed;
}

// Main entry point. Input: SQS event (ignored, see the file comment). Returns a short summary.
exports.handler = async () => {
  if (!config.codes.prefixPattern.test(codePrefix || '')) {
    throw new Error('CODE_PREFIX must be 1 to 5 capital letters');
  }
  // A waiting category rename is done first, before the bucket is listed (FR-44). This function
  // never runs twice at once, so nothing else can see the category half-moved.
  const catState = await readCategories();
  const before = await readCodes();
  const moved = catState.pending ? await applyRename(catState, before) : 0;

  const [originalObjects, thumbObjects, displayObjects, metaObjects, shareObjects] = await Promise.all([
    listAll(config.prefixes.originals),
    listAll(config.prefixes.thumbs),
    listAll(config.prefixes.display),
    listAll(config.prefixes.meta),
    listAll(config.prefixes.share),
  ]);

  // Keep only valid photo keys. Anything else under originals/ is logged and ignored.
  const originals = [];
  for (const o of originalObjects) {
    // Keys ending in "/" are empty folder markers made by the S3 console, not photos.
    if (o.key.endsWith('/')) continue;
    const parsed = keys.parseOriginalKey(o.key);
    if (parsed) originals.push({ ...parsed, key: o.key, uploadedAt: o.lastModified.toISOString() });
    else console.warn(`Ignoring unexpected object: ${o.key}`);
  }

  const plan = planSync(
    originals,
    thumbObjects.map((o) => o.key),
    displayObjects.map((o) => o.key),
    metaObjects.map((o) => o.key),
    shareObjects.map((o) => o.key)
  );

  // Resize new photos in small groups. A broken image is skipped so it cannot block the rest.
  const failed = new Set();
  for (let i = 0; i < plan.toProcess.length; i += PARALLEL_PHOTOS) {
    const group = plan.toProcess.slice(i, i + PARALLEL_PHOTOS);
    const results = await Promise.allSettled(group.map(processPhoto));
    results.forEach((r, n) => {
      if (r.status === 'rejected') failed.add(group[n].key);
    });
  }

  await deleteKeys(plan.orphans);

  // Every photo keeps its code, even one that failed to resize this time (FR-37), and its first
  // upload time, which survives a category rename (FR-44).
  const assigned = codes.assignCodes(before, originals, codePrefix);
  const state = assigned.state;
  for (const o of originals) {
    const entry = state.photos[`${o.category}/${o.id}`];
    o.code = entry.code;
    o.uploadedAt = entry.uploadedAt || o.uploadedAt;
  }

  // Only photos with all images go into the catalogue, with their details when they have any.
  const metaSet = new Set(metaObjects.map((o) => o.key));
  const ready = originals.filter((o) => !failed.has(o.key));
  await inGroups(ready, PARALLEL_SMALL, async (photo) => {
    const key = keys.metaKey(photo.category, photo.id);
    if (metaSet.has(key)) photo.details = await readDetails(key);
  });

  const branding = await readBranding();
  const pagesChanged = await syncPages(ready, state, assigned.removed, catState, branding.businessName);
  // The code list is saved before the catalogue, so a code shown on the site is always on record.
  if (assigned.changed || pagesChanged > 0) {
    await s3.send(new PutObjectCommand({
      Bucket: bucket, Key: config.codes.file, Body: JSON.stringify(state), ContentType: 'application/json',
    }));
  }

  // Display names and old-folder redirects go to the public site through the catalogue (FR-43, FR-45).
  // A folder that holds photos again is never redirected away.
  const folders = new Set(ready.map((p) => p.category));
  // Parent links count as live too, so an old link that is now a parent opens the parent (FR-48).
  const live = new Set([...folders, ...Object.keys(catState.parents)]);
  const catalogue = buildCatalogue(ready, new Date().toISOString(), catState.names, cats.liveRedirects(catState.redirects, live), catState.parentOf, catState.priority);
  catalogue.parents = cats.buildParents(catalogue.categories, catState);
  let written = false;
  if (!sameContent(await readJson(config.files.catalogue), catalogue)) {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: config.files.catalogue,
        Body: JSON.stringify(catalogue),
        ContentType: 'application/json',
        CacheControl: 'public, max-age=60',
      })
    );
    written = true;
  }

  // CloudFront paths are relative to the site/ origin path (FR-22). One wildcard covers all cake
  // pages and counts as one path towards the 1,000 free paths a month.
  const seoPaths = await syncSeo(branding, ready.map((p) => p.code));
  const paths = [...(written ? ['/catalogue.json'] : []), ...(pagesChanged > 0 ? ['/cake/*'] : []), ...seoPaths];
  if (paths.length > 0) {
    await cloudfront.send(
      new CreateInvalidationCommand({
        DistributionId: distributionId,
        InvalidationBatch: { CallerReference: `catalogue-${Date.now()}`, Paths: { Quantity: paths.length, Items: paths } },
      })
    );
  }

  const summary = {
    photos: ready.length,
    processed: plan.toProcess.length - failed.size,
    failed: failed.size,
    removed: plan.orphans.length,
    newCodes: state.next - before.next,
    seoFilesChanged: seoPaths.length,
    renamedFiles: moved,
    pagesChanged,
    catalogueWritten: written,
  };
  console.log(JSON.stringify(summary));
  return summary;
};
