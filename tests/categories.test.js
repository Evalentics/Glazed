// Unit tests for category display names, folders, redirects and renames (FR-43 to FR-45).

const test = require('node:test');
const assert = require('node:assert/strict');
const cats = require('../src/shared/categories');
const codes = require('../src/shared/codes');
const { buildCatalogue, sameContent } = require('../src/shared/catalogue');
const cakePage = require('../src/shared/cakepage');

test('folders follow the agreed examples', () => {
  const cases = {
    'Birthday Cakes': 'birthday-cakes',
    'Eggless / Jain | Kids Special': 'eggless-jain-kids-special',
    'Wedding & Anniversary': 'wedding-and-anniversary',
    'Cakes | Pastries | Desserts': 'cakes-pastries-desserts',
    "Mom's Special (Half Kg)": 'moms-special-half-kg',
    '1 Kg / 2 Kg Cakes': '1-kg-2-kg-cakes',
    'Theme Cakes \u2013 Kids | Cartoon': 'theme-cakes-kids-cartoon',
    'Crème Brûlée & Mousse': 'creme-brulee-and-mousse',
    'Christmas / New Year 2027': 'christmas-new-year-2027',
    'Premium Designer Wedding / Engagement': 'premium-designer-wedding',
  };
  for (const [name, folder] of Object.entries(cases)) assert.equal(cats.toFolder(name), folder, name);
});

test('names without Latin letters get a numbered folder, and keep it when renamed', () => {
  assert.equal(cats.toFolder('केक / पेस्ट्री'), null);
  assert.equal(cats.folderFor('केक / पेस्ट्री', null, new Set(['category-1', 'category-2'])), 'category-3');
  assert.equal(cats.folderFor('मिठाई', 'category-2', new Set(['category-2'])), 'category-2');
});

test('display names are checked', () => {
  assert.deepEqual(cats.cleanName('  Eggless  /  Jain | Kids  '), { name: 'Eggless / Jain | Kids' });
  assert.deepEqual(cats.cleanName('केक / पेस्ट्री'), { name: 'केक / पेस्ट्री' });
  assert.match(cats.cleanName('x'.repeat(41)).error, /longer than 40/);
  assert.match(cats.cleanName('/ | &').error, /at least 2 letters/);
  assert.match(cats.cleanName('Cakes <script>').error, /may use letters/);
  assert.match(cats.cleanName('🎂 Cakes').error, /may use letters/);
  assert.match(cats.cleanName('').error, /enter a category name/);
  assert.match(cats.cleanName(5).error, /must be text/);
});

test('titleOf uses the saved name or makes one from the folder', () => {
  assert.equal(cats.titleOf('birthday-cakes', cats.emptyState()), 'Birthday cakes');
  assert.equal(cats.titleOf('eggless-jain', { names: { 'eggless-jain': 'Eggless / Jain' } }), 'Eggless / Jain');
});

test('redirects chain, never loop, and an existing category wins', () => {
  let r = cats.addRedirect({}, 'a', 'b');
  r = cats.addRedirect(r, 'b', 'c');
  assert.deepEqual(r, { a: 'c', b: 'c' });
  r = cats.addRedirect(r, 'c', 'a');
  assert.deepEqual(r, { b: 'a', c: 'a' });
  assert.deepEqual(cats.liveRedirects({ old: 'new', x: 'y' }, new Set(['old'])), { x: 'y' });
});

test('planMove moves every file of the folder and nothing else', () => {
  const moves = cats.planMove({
    'originals/': ['originals/wedding/a1.jpg', 'originals/wedding-old/b2.jpg'],
    'thumbs/': ['thumbs/wedding/a1.webp'],
    'meta/': ['meta/wedding/a1.json'],
  }, 'wedding', 'wedding-and-anniversary');
  assert.deepEqual(moves, [
    { from: 'originals/wedding/a1.jpg', to: 'originals/wedding-and-anniversary/a1.jpg' },
    { from: 'thumbs/wedding/a1.webp', to: 'thumbs/wedding-and-anniversary/a1.webp' },
    { from: 'meta/wedding/a1.json', to: 'meta/wedding-and-anniversary/a1.json' },
  ]);
});

test('a rename keeps codes and first upload times (FR-37, FR-44)', () => {
  const photo = { category: 'wedding', id: 'aaaaaa01', uploadedAt: '2025-01-01T00:00:00Z' };
  const first = codes.assignCodes(codes.emptyState(), [photo], 'RB').state;
  assert.equal(first.photos['wedding/aaaaaa01'].uploadedAt, '2025-01-01T00:00:00Z');
  const moved = cats.remapCodes(first, 'wedding', 'wedding-cakes');
  const after = codes.assignCodes(moved, [{ category: 'wedding-cakes', id: 'aaaaaa01', uploadedAt: '2026-06-01T00:00:00Z' }], 'RB');
  assert.equal(after.changed, false);
  assert.equal(after.state.photos['wedding-cakes/aaaaaa01'].code, 'RB-0001');
  assert.equal(after.state.photos['wedding-cakes/aaaaaa01'].uploadedAt, '2025-01-01T00:00:00Z');
  assert.equal(after.state.next, 2);
});

test('old code entries get their upload time filled in once', () => {
  const old = { next: 2, photos: { 'w/aaaaaa01': { code: 'RB-0001', pageHash: 'x' } } };
  const r = codes.assignCodes(old, [{ category: 'w', id: 'aaaaaa01', uploadedAt: '2025-03-01T00:00:00Z' }], 'RB');
  assert.equal(r.changed, true);
  assert.equal(r.state.photos['w/aaaaaa01'].uploadedAt, '2025-03-01T00:00:00Z');
});

test('catalogue carries titles and redirects, and they count as content', () => {
  const p = [{ category: 'eggless-jain', id: 'aaaaaa01', code: 'RB-0001', uploadedAt: 'x' }];
  const a = buildCatalogue(p, '1', { 'eggless-jain': 'Eggless / Jain' }, { 'old-name': 'eggless-jain' });
  assert.equal(a.categories[0].title, 'Eggless / Jain');
  assert.deepEqual(a.redirects, { 'old-name': 'eggless-jain' });
  assert.equal(buildCatalogue(p, '1').categories[0].title, undefined);
  assert.equal(sameContent(a, buildCatalogue(p, '2', { 'eggless-jain': 'Eggless / Jain' }, { 'old-name': 'eggless-jain' })), true);
  assert.equal(sameContent(a, buildCatalogue(p, '2', { 'eggless-jain': 'Eggless / Jain' })), false);
});

test('cake pages use the category display name, escaped', () => {
  const html = cakePage.render({ category: 'eggless-jain', id: 'aaaaaa01', code: 'RB-0001' }, 'https://x.com', 'Shop', 'Eggless / Jain & <Kids>');
  assert.match(html, /&larr; More Eggless \/ Jain &amp; &lt;Kids&gt;<\/a>/);
  assert.match(html, /<h1>Eggless \/ Jain &amp; &lt;Kids&gt; cake<\/h1>/);
});
