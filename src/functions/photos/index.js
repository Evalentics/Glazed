// GET /photos and DELETE /photos: lists photos for the admin console and deletes one photo (FR-16, FR-17).
// S3 is the source of truth, so the list comes from the bucket, not from catalogue.json.

const { S3Client, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const keys = require('../../shared/keys');
const { isValidCategory } = require('../../shared/validation');

const s3 = new S3Client({});
const bucket = process.env.BUCKET_NAME;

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
  ];
  const res = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
  if (res.Errors && res.Errors.length > 0) {
    console.error(`Delete failed for ${category}/${id}:`, JSON.stringify(res.Errors));
    return http.error(500, 'The photo could not be deleted. Please try again.');
  }
  console.log(`Deleted ${category}/${id} for ${auth.callerEmail(event)}`);
  return http.empty(204);
}

// Routes the request by method. Only admins and super admins may use these routes (FR-9).
exports.handler = http.handle(async (event) => {
  if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');
  const method = event.requestContext?.http?.method;
  if (method === 'GET') return listPhotos(event);
  if (method === 'DELETE') return deletePhoto(event);
  return http.error(405, 'Method not allowed');
});
