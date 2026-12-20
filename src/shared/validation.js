// Input checks shared by the Lambdas. The server always re-checks what the browser already checked (FR-14).

const config = require('./config');

// Checks a category name against the allowed pattern. Input: any value. Returns true or false.
function isValidCategory(category) {
  return typeof category === 'string' && config.categoryPattern.test(category);
}

// Checks a photo upload request. Input: content type and size in bytes.
// Returns an error message, or null when the upload is allowed.
function checkPhotoUpload(contentType, fileSize) {
  if (!Object.prototype.hasOwnProperty.call(config.photo.contentTypes, contentType)) {
    return 'Only JPEG, PNG and WebP images are allowed';
  }
  if (!Number.isInteger(fileSize) || fileSize <= 0) {
    return 'File size must be a positive number of bytes';
  }
  if (fileSize > config.photo.maxBytes) {
    return `File is larger than ${config.photo.maxBytes / (1024 * 1024)} MB`;
  }
  return null;
}

module.exports = { isValidCategory, checkPhotoUpload };
