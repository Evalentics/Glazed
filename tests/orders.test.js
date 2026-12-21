// Unit tests for sold-out cakes (FR-41) and order tap counting (FR-42).

const test = require('node:test');
const assert = require('node:assert/strict');
const details = require('../src/shared/details');
const orders = require('../src/shared/orders');
const cakePage = require('../src/shared/cakepage');
const { buildCatalogue } = require('../src/shared/catalogue');

test('sold out is stored only when true', () => {
  assert.deepEqual(details.normalize({ soldOut: true }).details, { soldOut: true });
  assert.equal(details.isEmpty(details.normalize({ soldOut: false }).details), true);
  assert.match(details.normalize({ soldOut: 'yes' }).errors.join(), /true or false/);
});

test('catalogue carries soldOut after the other details', () => {
  const cat = buildCatalogue([{ category: 'w', id: 'aaaaaa01', code: 'RB-0001', uploadedAt: 'x', details: { soldOut: true, name: 'Rose' } }], 'x');
  const keys = Object.keys(cat.categories[0].photos[0]);
  assert.deepEqual(keys.slice(-2), ['name', 'soldOut']);
});

test('cake page marks sold-out cakes', () => {
  const html = cakePage.render({ category: 'wedding', id: 'aaaaaa01', code: 'RB-0001', soldOut: true }, 'https://x.com', 'Shop');
  assert.match(html, /data-sold-out="true"/);
  assert.match(html, /Sold out for now/);
  assert.match(cakePage.render({ category: 'wedding', id: 'aaaaaa01', code: 'RB-0001' }, 'https://x.com', 'Shop'), /data-sold-out="false"/);
});

test('tapKey groups taps by code and day, with a unique name', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const a = orders.tapKey('RB-0012', now);
  assert.match(a, /^orders\/RB-0012\/2026-12-21\/\d+-[0-9a-f]{8}$/);
  assert.notEqual(a, orders.tapKey('RB-0012', now));
});

test('countTaps counts totals and the last 30 days', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const counts = orders.countTaps([
    'orders/RB-0012/2026-12-21/1-aa',
    'orders/RB-0012/2026-11-25/2-bb',
    'orders/RB-0012/2026-10-01/3-cc',
    'orders/RB-0001/2026-12-01/4-dd',
    'orders/junk',
  ], now);
  assert.deepEqual(counts, { 'RB-0012': { total: 3, recent: 2 }, 'RB-0001': { total: 1, recent: 1 } });
});

test('codeFromBody accepts only a well-formed code', () => {
  assert.equal(orders.codeFromBody('{"code":"RB-0012"}'), 'RB-0012');
  assert.equal(orders.codeFromBody(Buffer.from('{"code":"RB-0012"}').toString('base64'), true), 'RB-0012');
  for (const bad of ['{"code":"../x"}', '{"code":"rb-0012"}', 'not json', '', null, 'x'.repeat(300)]) {
    assert.equal(orders.codeFromBody(bad), null, String(bad).slice(0, 20));
  }
});
