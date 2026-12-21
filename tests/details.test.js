// Unit tests for photo details (name, description, price) and how they reach the catalogue.

const test = require('node:test');
const assert = require('node:assert/strict');
const details = require('../src/shared/details');
const keys = require('../src/shared/keys');
const { planSync, buildCatalogue } = require('../src/shared/catalogue');

test('normalize keeps filled fields and drops empty ones', () => {
  const { details: d, errors } = details.normalize({ name: '  Chocolate truffle ', description: '', price: '1,200', priceNote: 'per kg', extra: 'x' });
  assert.deepEqual(errors, []);
  assert.deepEqual(d, { name: 'Chocolate truffle', price: 1200, priceNote: 'per kg' });
});

test('all fields empty means no details', () => {
  const { details: d, errors } = details.normalize({ name: '', description: ' ', price: '', priceNote: '' });
  assert.deepEqual(errors, []);
  assert.equal(details.isEmpty(d), true);
});

test('price accepts numbers and rupee strings, whole rupees only', () => {
  assert.equal(details.normalize({ price: 850 }).details.price, 850);
  assert.equal(details.normalize({ price: '₹ 2,499' }).details.price, 2499);
  for (const bad of [0, -5, 12.5, '12.50', 'abc', 1000001, true]) {
    assert.match(details.normalize({ price: bad }).errors.join(), /whole number of rupees/, String(bad));
  }
});

test('limits and types are enforced', () => {
  assert.match(details.normalize({ name: 'x'.repeat(61) }).errors.join(), /Name is longer than 60/);
  assert.equal(details.normalize({ description: 'x'.repeat(1000) }).errors.length, 0);
  assert.match(details.normalize({ description: 'x'.repeat(1001) }).errors.join(), /Description is longer than 1000/);
  assert.match(details.normalize({ name: 42 }).errors.join(), /Name must be text/);
  assert.match(details.normalize({ priceNote: 'per kg' }).errors.join(), /needs a price/);
});

test('description keeps line breaks, other control characters are removed', () => {
  const d = details.normalize({ name: 'A\u0007B', description: 'Line one\n\n\n\nLine two\u0000' }).details;
  assert.equal(d.name, 'A B');
  assert.equal(d.description, 'Line one\n\nLine two');
});

test('metaKey and parsing follow the layout', () => {
  assert.equal(keys.metaKey('wedding', 'abc12345'), 'meta/wedding/abc12345.json');
  assert.deepEqual(keys.parseDerivedKey('meta/wedding/abc12345.json', 'meta/', 'json'), { category: 'wedding', id: 'abc12345' });
  assert.equal(keys.parseDerivedKey('meta/wedding/abc12345.webp', 'meta/', 'json'), null);
});

test('details files of deleted photos are orphans', () => {
  const plan = planSync(
    [{ category: 'wedding', id: 'aaaaaa01', key: 'originals/wedding/aaaaaa01.jpg' }],
    ['thumbs/wedding/aaaaaa01.webp'],
    ['display/wedding/aaaaaa01.webp'],
    ['meta/wedding/aaaaaa01.json', 'meta/wedding/gone0001.json']
  );
  assert.deepEqual(plan.orphans, ['meta/wedding/gone0001.json']);
});

test('catalogue includes details in a fixed order, and only when present', () => {
  const cat = buildCatalogue([
    { category: 'wedding', id: 'aaaaaa01', uploadedAt: '2025-01-01T00:00:00.000Z', details: { priceNote: 'per kg', price: 1200, name: 'Rose' } },
    { category: 'wedding', id: 'aaaaaa02', uploadedAt: '2025-01-02T00:00:00.000Z' },
  ], 'x');
  const [a, b] = cat.categories[0].photos;
  assert.deepEqual(Object.keys(a), ['id', 'thumb', 'display', 'uploadedAt', 'name', 'price', 'priceNote']);
  assert.deepEqual(Object.keys(b), ['id', 'thumb', 'display', 'uploadedAt']);
});
