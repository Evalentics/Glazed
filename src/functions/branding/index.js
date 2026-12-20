// Branding API for super admins (FR-25 to FR-29):
//   GET  /branding            current settings, plus the defaults and the font list for the editor
//   PUT  /branding            validate and save settings to site/branding.json, then clear the cache
//   POST /branding/asset-url  presigned POST for a logo, favicon or hero image (max 1 MB)
// The public site reads branding.json through CloudFront, not through this API.

const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { CloudFrontClient, CreateInvalidationCommand } = require('@aws-sdk/client-cloudfront');
const { createPresignedPost } = require('@aws-sdk/s3-presigned-post');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const brand = require('../../shared/branding');

const s3 = new S3Client({});
const cloudfront = new CloudFrontClient({});
const bucket = process.env.BUCKET_NAME;
const distributionId = process.env.DISTRIBUTION_ID;

// Reads the saved branding. Returns the object, or the defaults when nothing has been saved yet.
async function readBranding() {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: config.files.branding }));
    return brand.normalize(JSON.parse(await res.Body.transformToString())).branding;
  } catch (err) {
    if (err.name === 'NoSuchKey') return brand.defaults();
    throw err;
  }
}

// GET /branding. Returns { branding, defaults, fonts } so the editor can offer "reset to defaults".
async function getBranding() {
  return http.json(200, { branding: await readBranding(), defaults: brand.defaults(), fonts: Object.keys(config.fonts) });
}

// PUT /branding. Saves only a fully valid object (FR-27) and clears the cached copy (FR-28).
async function putBranding(event) {
  const { branding, errors } = brand.normalize(http.readJson(event));
  if (errors.length > 0) return http.error(400, errors.join('. '));

  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: config.files.branding,
    Body: JSON.stringify(branding),
    ContentType: 'application/json',
    CacheControl: 'public, max-age=60',
  }));
  // CloudFront paths are relative to the site/ origin path.
  await cloudfront.send(new CreateInvalidationCommand({
    DistributionId: distributionId,
    InvalidationBatch: { CallerReference: `branding-${Date.now()}`, Paths: { Quantity: 1, Items: ['/branding.json'] } },
  }));

  const warnings = brand.contrastWarnings(branding);
  console.log(`Branding saved by ${auth.callerEmail(event)}${warnings.length ? ' with contrast warnings' : ''}`);
  return http.empty(204);
}

// POST /branding/asset-url. Returns { url, fields, key } for a direct browser upload.
async function assetUrl(event) {
  const plan = brand.planAssetUpload(http.readJson(event));
  if (plan.error) return http.error(400, plan.error);
  const { url, fields } = await createPresignedPost(s3, {
    Bucket: bucket,
    Key: plan.key,
    Fields: { 'Content-Type': plan.contentType, 'Cache-Control': 'public, max-age=31536000, immutable' },
    Conditions: [
      ['content-length-range', 1, plan.maxBytes],
      ['eq', '$Content-Type', plan.contentType],
      ['eq', '$Cache-Control', 'public, max-age=31536000, immutable'],
    ],
    Expires: config.uploadUrlExpirySeconds,
  });
  return http.json(200, { url, fields, key: plan.key });
}

// Routes the request. Only super admins may change branding (FR-9).
exports.handler = http.handle(async (event) => {
  if (!auth.isSuperAdmin(event)) return http.error(403, 'Only super admins can change branding');
  switch (event.routeKey) {
    case 'GET /branding': return getBranding();
    case 'PUT /branding': return putBranding(event);
    case 'POST /branding/asset-url': return assetUrl(event);
    default: return http.error(404, 'Not found');
  }
});
