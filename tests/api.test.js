// Unit tests for the group checks, HTTP helpers and upload planning used by the admin APIs.

const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../src/shared/auth');
const http = require('../src/shared/http');
const { planUpload, newPhotoId } = require('../src/shared/uploads');
const config = require('../src/shared/config');

// Builds a fake HTTP API event with the given groups claim.
const eventWithGroups = (groups) => ({
  requestContext: { authorizer: { jwt: { claims: groups === undefined ? {} : { 'cognito:groups': groups } } } },
});

test('callerGroups reads the HTTP API string form and arrays', () => {
  assert.deepEqual(auth.callerGroups(eventWithGroups('[admins superadmins]')), ['admins', 'superadmins']);
  assert.deepEqual(auth.callerGroups(eventWithGroups('[admins]')), ['admins']);
  assert.deepEqual(auth.callerGroups(eventWithGroups(['superadmins'])), ['superadmins']);
  assert.deepEqual(auth.callerGroups(eventWithGroups(undefined)), []);
  assert.deepEqual(auth.callerGroups({}), []);
});

test('admins and super admins may manage photos, others may not', () => {
  assert.equal(auth.isAdmin(eventWithGroups('[admins]')), true);
  assert.equal(auth.isAdmin(eventWithGroups('[superadmins]')), true);
  assert.equal(auth.isAdmin(eventWithGroups('[viewers]')), false);
  assert.equal(auth.isAdmin(eventWithGroups(undefined)), false);
  // A group whose name only contains "admins" must not count.
  assert.equal(auth.isAdmin(eventWithGroups('[notadmins]')), false);
});

test('only super admins pass the super admin check', () => {
  assert.equal(auth.isSuperAdmin(eventWithGroups('[superadmins]')), true);
  assert.equal(auth.isSuperAdmin(eventWithGroups('[admins]')), false);
});

test('readJson parses objects and rejects everything else', () => {
  assert.deepEqual(http.readJson({ body: '{"a":1}' }), { a: 1 });
  assert.deepEqual(http.readJson({ body: Buffer.from('{"a":2}').toString('base64'), isBase64Encoded: true }), { a: 2 });
  for (const body of [undefined, '', 'not json', '[1,2]', 'null', '5']) {
    assert.throws(() => http.readJson({ body }), http.BadRequest, String(body));
  }
});

test('handle turns bad input into 400 and crashes into 500 without leaking details', async () => {
  const bad = http.handle(async () => { throw new http.BadRequest('nope'); });
  assert.deepEqual(JSON.parse((await bad({})).body), { error: 'nope' });
  assert.equal((await bad({})).statusCode, 400);

  const original = console.error;
  console.error = () => {};
  try {
    const crash = await http.handle(async () => { throw new Error('secret detail'); })({});
    assert.equal(crash.statusCode, 500);
    assert.doesNotMatch(crash.body, /secret detail/);
  } finally {
    console.error = original;
  }
});

test('planUpload builds a safe key with a generated id', () => {
  const plan = planUpload({ category: 'wedding', contentType: 'image/png', fileSize: 2048 }, () => 'abcdef0123456789');
  assert.deepEqual(plan, {
    key: 'originals/wedding/abcdef0123456789.png',
    contentType: 'image/png',
    maxBytes: config.photo.maxBytes,
  });
});

test('planUpload rejects bad categories, types and sizes', () => {
  const ok = { category: 'wedding', contentType: 'image/jpeg', fileSize: 1000 };
  assert.match(planUpload({ ...ok, category: '../etc' }).error, /Category/);
  assert.match(planUpload({ ...ok, category: undefined }).error, /Category/);
  assert.match(planUpload({ ...ok, contentType: 'image/svg+xml' }).error, /JPEG, PNG and WebP/);
  assert.match(planUpload({ ...ok, fileSize: config.photo.maxBytes + 1 }).error, /larger than/);
  assert.match(planUpload({ ...ok, fileSize: -1 }).error, /positive/);
});

test('generated ids match the id pattern', () => {
  for (let i = 0; i < 50; i++) assert.match(newPhotoId(), config.idPattern);
});
