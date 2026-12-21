// Unit tests for cake codes (FR-37), cake pages (FR-38) and the WhatsApp order message (FR-39).

const test = require('node:test');
const assert = require('node:assert/strict');
const codes = require('../src/shared/codes');
const cakePage = require('../src/shared/cakepage');
const { planSync, buildCatalogue } = require('../src/shared/catalogue');
const order = require('../site/order');

const photo = (category, id, uploadedAt) => ({ category, id, uploadedAt });

test('formatCode pads to four digits and keeps growing', () => {
  assert.equal(codes.formatCode('RB', 1), 'RB-0001');
  assert.equal(codes.formatCode('RB', 12), 'RB-0012');
  assert.equal(codes.formatCode('RB', 12345), 'RB-12345');
  assert.ok(codes.codePattern('RB').test('RB-0012'));
  assert.ok(!codes.codePattern('RB').test('XX-0012'));
});

test('new photos get codes oldest first', () => {
  const { state, changed } = codes.assignCodes(codes.emptyState(), [
    photo('wedding', 'bbbbbb02', '2025-01-02T00:00:00Z'),
    photo('birthday', 'aaaaaa01', '2025-01-01T00:00:00Z'),
  ], 'RB');
  assert.equal(changed, true);
  assert.equal(state.photos['birthday/aaaaaa01'].code, 'RB-0001');
  assert.equal(state.photos['wedding/bbbbbb02'].code, 'RB-0002');
  assert.equal(state.next, 3);
});

test('existing codes never change and a second run changes nothing (FR-23)', () => {
  const photos = [photo('wedding', 'aaaaaa01', '2025-01-01T00:00:00Z')];
  const first = codes.assignCodes(codes.emptyState(), photos, 'RB');
  const second = codes.assignCodes(first.state, photos, 'RB');
  assert.equal(second.changed, false);
  assert.deepEqual(second.state, first.state);
});

test('codes of deleted photos are never reused', () => {
  const a = photo('wedding', 'aaaaaa01', '2025-01-01T00:00:00Z');
  const b = photo('wedding', 'bbbbbb02', '2025-01-02T00:00:00Z');
  const one = codes.assignCodes(codes.emptyState(), [a, b], 'RB');
  const two = codes.assignCodes(one.state, [a], 'RB');
  assert.deepEqual(two.removed, ['RB-0002']);
  const three = codes.assignCodes(two.state, [a, photo('wedding', 'cccccc03', '2025-01-03T00:00:00Z')], 'RB');
  assert.equal(three.state.photos['wedding/cccccc03'].code, 'RB-0003');
});

test('isValidState rejects broken code files', () => {
  assert.equal(codes.isValidState(codes.emptyState()), true);
  for (const bad of [null, {}, { next: 0, photos: {} }, { next: 'x', photos: {} }, { next: 2 }]) assert.equal(codes.isValidState(bad), false);
});

test('catalogue entries carry the code right after the id', () => {
  const cat = buildCatalogue([{ category: 'wedding', id: 'aaaaaa01', code: 'RB-0001', uploadedAt: 'x', details: { name: 'Rose' } }], 'x');
  assert.deepEqual(Object.keys(cat.categories[0].photos[0]), ['id', 'code', 'thumb', 'display', 'uploadedAt', 'name']);
});

test('planSync reprocesses photos without a share image and removes orphan share images', () => {
  const plan = planSync(
    [{ category: 'wedding', id: 'aaaaaa01', key: 'originals/wedding/aaaaaa01.jpg' }],
    ['thumbs/wedding/aaaaaa01.webp'],
    ['display/wedding/aaaaaa01.webp'],
    [],
    ['share/wedding/gone0001.jpg']
  );
  assert.equal(plan.toProcess.length, 1);
  assert.deepEqual(plan.orphans, ['share/wedding/gone0001.jpg']);
});

test('cake page has preview tags, links and escaped text', () => {
  const html = cakePage.render(
    { category: 'birthday-cakes', id: 'aaaaaa01', code: 'RB-0012', name: 'Choco <b>"truffle"</b>', price: 1250, priceNote: 'per kg', description: 'Serves 8' },
    'https://raasabake.com', 'Raasa Bake'
  );
  assert.match(html, /<meta property="og:image" content="https:\/\/raasabake\.com\/share\/birthday-cakes\/aaaaaa01\.jpg">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/raasabake\.com\/cake\/RB-0012\/">/);
  assert.match(html, /og:title" content="Choco &lt;b&gt;&quot;truffle&quot;&lt;\/b&gt; \(RB-0012\)"/);
  assert.match(html, /₹1,250 per kg/);
  assert.match(html, /href="\/#birthday-cakes">&larr; More Birthday cakes/);
  assert.doesNotMatch(html, /<b>"truffle"/);
  assert.doesNotMatch(html, /<script>|style="/, 'no inline script or style, the CSP would block it');
});

test('cake page without details still has a title and summary', () => {
  const html = cakePage.render({ category: 'wedding', id: 'aaaaaa01', code: 'RB-0001' }, 'https://x.com', 'Raasa Bake');
  assert.match(html, /<h1>Wedding cake<\/h1>/);
  assert.match(html, /og:description" content="Wedding by Raasa Bake"/);
  assert.doesNotMatch(html, /cake-price|cake-description/);
});

test('order message has name, code and link, but no price (FR-39)', () => {
  const url = order.cakeUrl('https://raasabake.com', 'RB-0012');
  assert.equal(url, 'https://raasabake.com/cake/RB-0012/');
  const msg = order.orderMessage('Raasa Bake', { code: 'RB-0012', name: 'Chocolate truffle cake', price: 1250 }, url);
  assert.equal(msg, "Hi Raasa Bake, I'd like to order this cake:\nChocolate truffle cake (RB-0012)\nhttps://raasabake.com/cake/RB-0012/");
  assert.doesNotMatch(msg, /₹|1250|1,250/);
  assert.match(order.orderMessage('Raasa Bake', { code: 'RB-0003' }, url), /\nCake RB-0003\n/);
});

test('orderLink keeps digits only and hides the button without a number', () => {
  assert.equal(order.orderLink('+91 93562-26488', 'Hi & bye'), 'https://wa.me/919356226488?text=Hi%20%26%20bye');
  assert.equal(order.orderLink('', 'x'), '');
  assert.equal(order.orderLink(undefined, 'x'), '');
  assert.equal(order.orderLink('123', 'x'), '');
});
