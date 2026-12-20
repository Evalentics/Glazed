// Unit tests for catalogue building and the sync plan.

const test = require('node:test');
const assert = require('node:assert/strict');
const { planSync, buildCatalogue, sameContent } = require('../src/shared/catalogue');

const orig = (category, id) => ({ category, id, key: `originals/${category}/${id}.jpg` });

test('planSync finds photos that need images', () => {
  const originals = [orig('wedding', 'aaaaaa01'), orig('wedding', 'aaaaaa02')];
  const thumbs = ['thumbs/wedding/aaaaaa01.webp'];
  const displays = ['display/wedding/aaaaaa01.webp'];
  const plan = planSync(originals, thumbs, displays);
  assert.deepEqual(plan.toProcess.map((o) => o.id), ['aaaaaa02']);
  assert.deepEqual(plan.orphans, []);
});

test('planSync reprocesses a photo that has only one of the two images', () => {
  const plan = planSync([orig('wedding', 'aaaaaa01')], ['thumbs/wedding/aaaaaa01.webp'], []);
  assert.equal(plan.toProcess.length, 1);
});

test('planSync flags generated images whose original was deleted', () => {
  const plan = planSync(
    [orig('wedding', 'aaaaaa01')],
    ['thumbs/wedding/aaaaaa01.webp', 'thumbs/wedding/gone0001.webp'],
    ['display/wedding/aaaaaa01.webp', 'display/birthday/gone0002.webp', 'display/junk.txt']
  );
  assert.deepEqual(plan.orphans.sort(), [
    'display/birthday/gone0002.webp',
    'display/junk.txt',
    'thumbs/wedding/gone0001.webp',
  ]);
});

test('buildCatalogue groups, counts and sorts', () => {
  const photos = [
    { category: 'wedding', id: 'bbbbbb02', uploadedAt: '2025-01-02T00:00:00.000Z' },
    { category: 'birthday', id: 'cccccc03', uploadedAt: '2025-01-03T00:00:00.000Z' },
    { category: 'wedding', id: 'aaaaaa01', uploadedAt: '2025-01-01T00:00:00.000Z' },
  ];
  const cat = buildCatalogue(photos, '2025-02-01T00:00:00.000Z');
  assert.equal(cat.generatedAt, '2025-02-01T00:00:00.000Z');
  assert.deepEqual(cat.categories.map((c) => c.name), ['birthday', 'wedding']);
  const wedding = cat.categories[1];
  assert.equal(wedding.count, 2);
  assert.deepEqual(wedding.photos.map((p) => p.id), ['aaaaaa01', 'bbbbbb02']);
  assert.equal(wedding.photos[0].thumb, 'thumbs/wedding/aaaaaa01.webp');
  assert.equal(wedding.photos[0].display, 'display/wedding/aaaaaa01.webp');
});

test('buildCatalogue is idempotent regardless of input order', () => {
  const a = { category: 'wedding', id: 'aaaaaa01', uploadedAt: '2025-01-01T00:00:00.000Z' };
  const b = { category: 'birthday', id: 'bbbbbb02', uploadedAt: '2025-01-01T00:00:00.000Z' };
  const one = buildCatalogue([a, b], 'x');
  const two = buildCatalogue([b, a], 'x');
  assert.deepEqual(one, two);
});

test('buildCatalogue with no photos has no categories (empty categories are hidden)', () => {
  assert.deepEqual(buildCatalogue([], 'x').categories, []);
});

test('sameContent ignores generatedAt', () => {
  const p = [{ category: 'wedding', id: 'aaaaaa01', uploadedAt: '2025-01-01T00:00:00.000Z' }];
  assert.equal(sameContent(buildCatalogue(p, 'one'), buildCatalogue(p, 'two')), true);
  assert.equal(sameContent(buildCatalogue(p, 'one'), buildCatalogue([], 'two')), false);
  assert.equal(sameContent(null, buildCatalogue(p, 'two')), false);
});
