// Decides what a photo upload may look like before a presigned POST is created (FR-12, FR-14, FR-19).
// Pure logic with no AWS calls, so it can be unit tested.

const crypto = require('crypto');
const config = require('./config');
const keys = require('./keys');
const { isValidCategory, checkPhotoUpload } = require('./validation');

// Makes a new random photo id: 16 lowercase hex characters. The uploaded file name is never used.
function newPhotoId() {
  return crypto.randomBytes(8).toString('hex');
}

// Checks an upload request and plans the S3 object. Input: { category, contentType, fileSize }.
// Returns { error } when the request is not allowed, otherwise { key, contentType, maxBytes }.
function planUpload(request, makeId = newPhotoId) {
  const { category, contentType, fileSize } = request;
  if (!isValidCategory(category)) {
    return { error: 'Category must be 2 to 30 lowercase letters, digits or hyphens' };
  }
  const problem = checkPhotoUpload(contentType, fileSize);
  if (problem) return { error: problem };

  const ext = config.photo.contentTypes[contentType];
  return { key: keys.originalKey(category, makeId(), ext), contentType, maxBytes: config.photo.maxBytes };
}

module.exports = { planUpload, newPhotoId };
