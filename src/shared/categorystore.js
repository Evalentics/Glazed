// Reads and saves data/categories.json for the Lambdas that need it (photos, presign, categories).
// The catalogue builder has its own reader, because it must stop on a broken file.

const { GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const config = require('./config');
const cats = require('./categories');

// Reads the category state. A missing file means no names, parents, redirects or renames yet.
// Inputs: S3 client and bucket. Returns a normalized state. Throws on a broken file.
async function read(s3, bucket) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: config.categoriesFile }));
    const state = JSON.parse(await res.Body.transformToString());
    if (!cats.isValidState(state)) throw new Error(`${config.categoriesFile} is not valid`);
    return cats.normalizeState(state);
  } catch (err) {
    if (err.name === 'NoSuchKey') return cats.emptyState();
    throw err;
  }
}

// Saves the category state. Inputs: S3 client, bucket and state.
function write(s3, bucket, state) {
  return s3.send(new PutObjectCommand({ Bucket: bucket, Key: config.categoriesFile, Body: JSON.stringify(state), ContentType: 'application/json' }));
}

module.exports = { read, write };
