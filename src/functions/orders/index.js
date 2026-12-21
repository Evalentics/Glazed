// Order button taps per cake (FR-42):
//   POST /order-tap    public, no sign-in. Body { code }. Records one tap and returns 204.
//   GET  /order-stats  admins only. Returns { counts: { "<code>": { total, recent } }, recentDays }.
// Counts are never shown on the public site. No personal data (IP, phone) is stored.

const { S3Client, GetObjectCommand, PutObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const orders = require('../../shared/orders');

const s3 = new S3Client({});
const bucket = process.env.BUCKET_NAME;

// Known codes, read from data/codes.json and kept for a minute, so taps for made-up codes are ignored.
let known = { codes: new Set(), at: 0 };

// Returns the set of codes that exist right now.
async function knownCodes() {
  if (Date.now() - known.at < 60000) return known.codes;
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: config.codes.file }));
    const state = JSON.parse(await res.Body.transformToString());
    known = { codes: new Set(Object.values(state.photos || {}).map((p) => p.code)), at: Date.now() };
  } catch (err) {
    if (err.name !== 'NoSuchKey') throw err;
    known = { codes: new Set(), at: Date.now() };
  }
  return known.codes;
}

// POST /order-tap. Always answers 204, even for unknown codes, so the endpoint reveals nothing.
async function recordTap(event) {
  const code = orders.codeFromBody(event.body, event.isBase64Encoded);
  if (code && (await knownCodes()).has(code)) {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: orders.tapKey(code), Body: '' }));
  }
  return http.empty(204);
}

// GET /order-stats. Lists every tap object and counts them per code.
async function stats(event) {
  if (!auth.isAdmin(event)) return http.error(403, 'You do not have access to photo management');
  const keys = [];
  let token;
  do {
    const res = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: config.orders.prefix, ContinuationToken: token }));
    for (const o of res.Contents || []) keys.push(o.Key);
    token = res.NextContinuationToken;
  } while (token);
  return http.json(200, { counts: orders.countTaps(keys), recentDays: config.orders.recentDays });
}

exports.handler = http.handle(async (event) => {
  switch (event.routeKey) {
    case 'POST /order-tap': return recordTap(event);
    case 'GET /order-stats': return stats(event);
    default: return http.error(404, 'Not found');
  }
});
