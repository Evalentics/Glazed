// Unit tests for S3 key helpers and input validation.

const test = require('node:test');
const assert = require('node:assert/strict');
const keys = require('../src/shared/keys');
const { isValidCategory, checkPhotoUpload } = require('../src/shared/validation');

test('parseOriginalKey reads a valid key', () => {
  assert.deepEqual(keys.parseOriginalKey('originals/wedding/a1b2c3d4.jpg'), {
    category: 'wedding',
    id: 'a1b2c3d4',
    ext: 'jpg',
  });
});

test('parseOriginalKey rejects bad keys', () => {
  const bad = [
    'originals/wedding/a1b2c3d4.gif', // type not allowed
    'originals/Wedding/a1b2c3d4.jpg', // uppercase category
    'originals/w/a1b2c3d4.jpg', // category too short
    'originals/wedding/ab.jpg', // id too short
    'originals/wedding/a1b2c3d4', // no extension
    'originals/wedding/sub/a1b2c3d4.jpg', // too deep
    'originals/wedding/a1b2c3d4.jpg.exe', // double extension
    'thumbs/wedding/a1b2c3d4.webp', // wrong prefix
    '',
    null,
  ];
  for (const key of bad) assert.equal(keys.parseOriginalKey(key), null, String(key));
});

test('parseDerivedKey reads thumb keys and checks the prefix', () => {
  assert.deepEqual(keys.parseDerivedKey('thumbs/wedding/a1b2c3d4.webp', 'thumbs/'), {
    category: 'wedding',
    id: 'a1b2c3d4',
  });
  assert.equal(keys.parseDerivedKey('display/wedding/a1b2c3d4.webp', 'thumbs/'), null);
  assert.equal(keys.parseDerivedKey('thumbs/wedding/a1b2c3d4.jpg', 'thumbs/'), null);
});

test('key builders follow the layout', () => {
  assert.equal(keys.thumbKey('birthday', 'abc12345'), 'thumbs/birthday/abc12345.webp');
  assert.equal(keys.displayKey('birthday', 'abc12345'), 'display/birthday/abc12345.webp');
  assert.equal(keys.originalKey('birthday', 'abc12345', 'png'), 'originals/birthday/abc12345.png');
});

test('isValidCategory follows FR-12', () => {
  assert.equal(isValidCategory('wedding-cakes'), true);
  assert.equal(isValidCategory('a'), false);
  assert.equal(isValidCategory('x'.repeat(31)), false);
  assert.equal(isValidCategory('Wedding'), false);
  assert.equal(isValidCategory('wed ding'), false);
  assert.equal(isValidCategory(undefined), false);
});

test('checkPhotoUpload enforces type and size', () => {
  assert.equal(checkPhotoUpload('image/jpeg', 1000), null);
  assert.equal(checkPhotoUpload('image/webp', 10 * 1024 * 1024), null);
  assert.match(checkPhotoUpload('image/gif', 1000), /JPEG, PNG and WebP/);
  assert.match(checkPhotoUpload('image/jpeg', 10 * 1024 * 1024 + 1), /larger than 10 MB/);
  assert.match(checkPhotoUpload('image/jpeg', 0), /positive/);
  assert.match(checkPhotoUpload('image/jpeg', '5'), /positive/);
  assert.match(checkPhotoUpload('toString', 1000), /JPEG, PNG and WebP/);
});
