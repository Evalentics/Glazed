// Rebuilds the photo catalogue. Triggered through SQS whenever a file is added to or removed from originals/.
// It makes missing thumbnails and display images, removes ones whose original is gone, and rewrites catalogue.json.
// It always looks at the whole bucket instead of the event contents, so running it twice gives the same result (FR-23).

const sharp = require('sharp');
const {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
} = require('@aws-sdk/client-s3');
const { CloudFrontClient, CreateInvalidationCommand } = require('@aws-sdk/client-cloudfront');

const config = require('../../shared/config');
const keys = require('../../shared/keys');
const { planSync, buildCatalogue, sameContent } = require('../../shared/catalogue');

const s3 = new S3Client({});
const cloudfront = new CloudFrontClient({});
const bucket = process.env.BUCKET_NAME;
const distributionId = process.env.DISTRIBUTION_ID;

// How many photos are resized at the same time. Kept low to stay within Lambda memory.
const PARALLEL_PHOTOS = 3;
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

// Makes one WebP image from an original. Inputs: original bytes and target width. Returns a Buffer.
// rotate() applies the camera orientation so phone photos are not sideways.
function toWebp(bytes, width) {
  return sharp(bytes).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
}

// Creates the thumbnail and display image for one original. Input: { category, id, key }.
// Errors are logged with the object key and rethrown so the caller can skip this photo.
async function processPhoto(photo) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: photo.key }));
    const bytes = await res.Body.transformToByteArray();
    const [thumb, display] = await Promise.all([
      toWebp(bytes, config.images.thumbWidth),
      toWebp(bytes, config.images.displayWidth),
    ]);
    const put = (key, body) =>
      s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'image/webp',
          CacheControl: IMAGE_CACHE,
        })
      );
    await Promise.all([
      put(keys.thumbKey(photo.category, photo.id), thumb),
      put(keys.displayKey(photo.category, photo.id), display),
    ]);
  } catch (err) {
    console.error(`Failed to process ${photo.key}: ${err.message}`);
    throw err;
  }
}

// Deletes generated images that no longer have an original. Input: array of keys.
async function deleteKeys(list) {
  for (let i = 0; i < list.length; i += 1000) {
    const batch = list.slice(i, i + 1000).map((Key) => ({ Key }));
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch, Quiet: true } }));
  }
}

// Reads the current catalogue.json. Returns the parsed object, or null when it does not exist yet.
async function readCatalogue() {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: config.files.catalogue }));
    return JSON.parse(await res.Body.transformToString());
  } catch (err) {
    if (err.name === 'NoSuchKey') return null;
    throw err;
  }
}

// Main entry point. Input: SQS event (ignored, see the file comment). Returns a short summary.
exports.handler = async () => {
  const [originalObjects, thumbObjects, displayObjects] = await Promise.all([
    listAll(config.prefixes.originals),
    listAll(config.prefixes.thumbs),
    listAll(config.prefixes.display),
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
    displayObjects.map((o) => o.key)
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

  // Only photos with both images go into the catalogue.
  const ready = originals.filter((o) => !failed.has(o.key));
  const catalogue = buildCatalogue(ready, new Date().toISOString());

  let written = false;
  if (!sameContent(await readCatalogue(), catalogue)) {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: config.files.catalogue,
        Body: JSON.stringify(catalogue),
        ContentType: 'application/json',
        CacheControl: 'public, max-age=60',
      })
    );
    // CloudFront paths are relative to the origin path, so the site/ prefix is not part of the URL (FR-22).
    await cloudfront.send(
      new CreateInvalidationCommand({
        DistributionId: distributionId,
        InvalidationBatch: {
          CallerReference: `catalogue-${Date.now()}`,
          Paths: { Quantity: 1, Items: ['/catalogue.json'] },
        },
      })
    );
    written = true;
  }

  const summary = {
    photos: ready.length,
    processed: plan.toProcess.length - failed.size,
    failed: failed.size,
    removed: plan.orphans.length,
    catalogueWritten: written,
  };
  console.log(JSON.stringify(summary));
  return summary;
};
