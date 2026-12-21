// POST /upload-url: gives an admin a presigned POST so the browser uploads a photo straight to S3 (FR-15).
// The POST policy repeats the limits, so S3 itself rejects a wrong type or an oversized file (FR-14, NFR-3).

const { S3Client } = require('@aws-sdk/client-s3');
const { createPresignedPost } = require('@aws-sdk/s3-presigned-post');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const { planUpload } = require('../../shared/uploads');
const cats = require('../../shared/categories');
const store = require('../../shared/categorystore');

const s3 = new S3Client({});
const bucket = process.env.BUCKET_NAME;

// Handles the request. Input: { category, contentType, fileSize }. Returns { url, fields, key }.
exports.handler = http.handle(async (event) => {
  if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');

  const body = http.readJson(event);
  const plan = planUpload(body);
  if (plan.error) return http.error(400, plan.error);
  // No uploads into a category whose files are being moved (FR-44).
  if (cats.isMoving(await store.read(s3, bucket), body.category)) {
    return http.error(409, 'This category is being renamed. Please try again in a minute.');
  }

  const { url, fields } = await createPresignedPost(s3, {
    Bucket: bucket,
    Key: plan.key,
    Fields: { 'Content-Type': plan.contentType },
    Conditions: [
      ['content-length-range', 1, plan.maxBytes],
      ['eq', '$Content-Type', plan.contentType],
    ],
    Expires: config.uploadUrlExpirySeconds,
  });

  console.log(`Upload link for ${plan.key} given to ${auth.callerEmail(event)}`);
  return http.json(200, { url, fields, key: plan.key });
});
