// Photo management for admins: lists photos (FR-16), deletes one (FR-17), and saves a photo's
// details and sold-out flag (FR-34, FR-41). Category names, renames and parents are handled by the
// categories Lambda; this one only refuses photo changes while a category's files are moving.
// S3 is the source of truth, so the list comes from the bucket, not from catalogue.json.

const { S3Client, ListObjectsV2Command, DeleteObjectsCommand, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const keys = require('../../shared/keys');
const { isValidCategory } = require('../../shared/validation');
const details = require('../../shared/details');
const cats = require('../../shared/categories');
const store = require('../../shared/categorystore');

const s3 = new S3Client({});
const bucket = process.env.BUCKET_NAME;

// Message shown while a category's files are being moved (FR-44).
const BUSY = 'This category is being renamed. Please try again in a minute.';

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

// Reads a photo's details file. Input: S3 key. Returns the stored object, or {} when there is none.
async function readMeta(Key) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey') return {};
    throw err;
  }
}

// How many details files are read at the same time for GET /photos?names=1.
const PARALLEL_READS = 16;

// GET /photos?category=x. Without a category, all photos are returned. Newest first.
// With names=1 and a category, each photo also gets originalName, the name of the file it was
// uploaded from, so the zip import can spot duplicates (FR-51). It reads one file per photo, so it
// is only allowed for one category at a time.
async function listPhotos(event) {
  const category = event.queryStringParameters?.category;
  const withNames = event.queryStringParameters?.names === '1';
  if (withNames && !category) return http.error(400, 'names=1 needs a category');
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
  if (withNames) {
    for (let i = 0; i < photos.length; i += PARALLEL_READS) {
      await Promise.all(photos.slice(i, i + PARALLEL_READS).map(async (p) => {
        const meta = await readMeta(keys.metaKey(p.category, p.id));
        p.originalName = typeof meta.originalName === 'string' ? meta.originalName : null;
      }));
    }
  }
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

// PUT /photos/meta with { category, id, name, description, price, priceNote, soldOut, originalName? }
// (FR-34, FR-51). Saves the details file; the catalogue builder copies it into catalogue.json within
// about 30 seconds. Sending all fields empty removes the details. A stored originalName is kept when
// the request has none, so editing details never loses it.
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
  if (body.originalName === undefined) {
    const stored = details.normalize({ originalName: (await readMeta(Key)).originalName }).details.originalName;
    if (stored) values.originalName = stored;
  }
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
  const current = await readMeta(Key);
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

// Refuses changes to photos in a category whose files are being moved, so nothing is lost mid-move.
// Input: the category of the request. Returns an error response, or null when the change may go ahead.
async function refuseIfBusy(category) {
  return cats.isMoving(await store.read(s3, bucket), category) ? http.error(409, BUSY) : null;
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
    default: return http.error(405, 'Method not allowed');
  }
});
