// Unit tests for category priority (FR-53, FR-54): the checks in src/shared/categories.js, the
// sorting and periods in site/priority.js, and how the catalogue carries priorities.
const test = require('node:test');
const assert = require('node:assert/strict');
const cats = require('../src/shared/categories');
const prio = require('../site/priority');
const { buildCatalogue } = require('../src/shared/catalogue');

test('accepts priorities 1 to 5 with or without a period', () => {
  assert.deepEqual(cats.cleanPriority({ level: 2 }), { priority: { level: 2 } });
  assert.deepEqual(cats.cleanPriority({ level: 5, from: '2026-12-15' }), { priority: null }, 'normal stores nothing');
  assert.deepEqual(cats.cleanPriority({ level: 1, from: '2026-12-15', until: '2027-01-05' }), { priority: { level: 1, from: '2026-12-15', until: '2027-01-05' } });
  assert.deepEqual(cats.cleanPriority({ level: 1, from: '12-15', until: '01-05', yearly: true }), { priority: { level: 1, from: '12-15', until: '01-05', yearly: true } });
  assert.deepEqual(cats.cleanPriority({ level: 3, until: '2027-01-05' }), { priority: { level: 3, until: '2027-01-05' } }, 'an end date alone is allowed');
});

test('refuses bad priorities and dates', () => {
  for (const bad of [{ level: 0 }, { level: 6 }, { level: 1.5 }, { level: '1' }, {}]) assert.match(cats.cleanPriority(bad).error, /1 to 5/);
  assert.match(cats.cleanPriority({ level: 1, from: '2026-02-30' }).error, /not a real date/);
  assert.match(cats.cleanPriority({ level: 1, from: '2027-02-29' }).error, /not a real date/, '2027 is not a leap year');
  assert.match(cats.cleanPriority({ level: 1, from: '15-12', until: '01-05', yearly: true }).error, /not a real date/);
  assert.match(cats.cleanPriority({ level: 1, from: '12-15', yearly: true }).error, /both a start and an end/);
  assert.match(cats.cleanPriority({ level: 1, from: '2026-12-20', until: '2026-12-01' }).error, /before the start/);
  assert.ok(cats.cleanPriority({ level: 1, from: '02-29', until: '03-01', yearly: true }).priority, '29 Feb is allowed for yearly periods');
});

test('fixed periods apply from the first to the last day', () => {
  const p = { level: 1, from: '2026-12-15', until: '2027-01-05' };
  assert.ok(!prio.isActive(p, '2026-12-14'));
  assert.ok(prio.isActive(p, '2026-12-15'));
  assert.ok(prio.isActive(p, '2027-01-05'));
  assert.ok(!prio.isActive(p, '2027-01-06'));
  assert.ok(prio.isActive({ level: 2 }, '2030-06-01'), 'no period always applies');
  assert.ok(prio.isActive({ level: 2, from: '2026-12-01' }, '2030-06-01'), 'a start alone applies from then on');
  assert.ok(!prio.isActive({ level: 2, until: '2026-12-01' }, '2026-12-02'));
});

test('yearly periods repeat, including across New Year', () => {
  const ny = { level: 1, from: '12-15', until: '01-05', yearly: true };
  for (const d of ['2026-12-15', '2026-12-31', '2027-01-01', '2027-01-05', '2031-12-20']) assert.ok(prio.isActive(ny, d), d);
  for (const d of ['2026-12-14', '2027-01-06', '2027-06-01']) assert.ok(!prio.isActive(ny, d), d);
  const val = { level: 2, from: '02-01', until: '02-14', yearly: true };
  assert.ok(prio.isActive(val, '2028-02-14'));
  assert.ok(!prio.isActive(val, '2028-02-15'));
  const oneDay = { level: 2, from: '10-31', until: '10-31', yearly: true };
  assert.ok(prio.isActive(oneDay, '2026-10-31') && !prio.isActive(oneDay, '2026-11-01'));
});

test('29 February counts as 28 February in other years', () => {
  const leap = { level: 1, from: '02-29', until: '03-02', yearly: true };
  assert.ok(prio.isActive(leap, '2027-02-28'), 'starts on 28 Feb when there is no 29th');
  assert.ok(prio.isActive(leap, '2028-02-29'));
  assert.ok(!prio.isActive(leap, '2028-02-28'), 'in a leap year it starts on the 29th');
});

test('sorts priority 1 to 4 first, then the rest A to Z', () => {
  const day = '2026-12-20';
  const cards = [
    { title: 'Wedding' },
    { title: 'Birthday' },
    { title: 'New Year', priority: { level: 1, from: '12-15', until: '01-05', yearly: true } },
    { title: 'Signature', priority: { level: 3 } },
    { title: 'Christmas', priority: { level: 2, from: '2026-12-01', until: '2026-12-26' } },
    { title: 'Anniversary', priority: { level: 3 } },
    { title: 'Valentine', priority: { level: 1, from: '02-01', until: '02-14', yearly: true } },
  ];
  assert.deepEqual(prio.sort(cards, day).map((c) => c.title), ['New Year', 'Christmas', 'Anniversary', 'Signature', 'Birthday', 'Valentine', 'Wedding']);
  assert.deepEqual(prio.sort(cards, '2027-01-10').map((c) => c.title), ['Anniversary', 'Signature', 'Birthday', 'Christmas', 'New Year', 'Valentine', 'Wedding'], 'after the periods they fall back to A to Z');
  assert.equal(cards[0].title, 'Wedding', 'the input is not changed');
});

test('today follows the shop time zone', () => {
  const late = new Date('2026-12-14T19:00:00Z');
  assert.equal(prio.today('Asia/Kolkata', late), '2026-12-15', '00:30 in India is already the 15th');
  assert.equal(prio.today('UTC', late), '2026-12-14');
});

test('describes priorities for the admin console', () => {
  assert.equal(prio.describe(null, '2026-12-20').text, 'Normal (5)');
  assert.equal(prio.describe({ level: 1, from: '12-15', until: '01-05', yearly: true }, '2026-12-20').text, 'Priority 1 · every year 15 Dec to 5 Jan · active now');
  assert.equal(prio.describe({ level: 2, from: '2026-12-01', until: '2026-12-26' }, '2026-12-30').text, 'Priority 2 · 1 Dec 2026 to 26 Dec 2026 · ended, so normal now');
  assert.match(prio.describe({ level: 2, from: '02-01', until: '02-14', yearly: true }, '2026-12-20').text, /normal until 1 Feb/);
});

test('the state keeps priorities through a waiting change and older files', () => {
  const old = cats.normalizeState({ names: {}, redirects: {}, pending: null });
  assert.deepEqual(old.priority, {}, 'files from before priorities get an empty list');
  assert.ok(cats.isValidState({ names: {}, redirects: {}, pending: null }));
  const state = { ...cats.emptyState(), priority: { a: { level: 1 } } };
  const after = cats.draft(state);
  after.priority.b = after.priority.a;
  delete after.priority.a;
  assert.deepEqual(state.priority, { a: { level: 1 } }, 'the draft is a copy');
  const done = cats.applyPending({ ...state, pending: { moves: [{ from: 'a', to: 'b' }], after, links: [] } });
  assert.deepEqual(done.priority, { b: { level: 1 } });
});

test('the catalogue carries priorities for categories and parents', () => {
  const photos = [
    { category: 'new-year', id: 'aaaaaa', uploadedAt: '2026-12-01T00:00:00Z' },
    { category: 'birthday-kids', id: 'bbbbbb', uploadedAt: '2026-12-01T00:00:00Z' },
  ];
  const state = { ...cats.emptyState(), parents: { birthday: { name: 'Birthday' } }, parentOf: { 'birthday-kids': 'birthday' }, priority: { 'new-year': { level: 1 }, birthday: { level: 2 } } };
  const c = buildCatalogue(photos, 'now', {}, {}, state.parentOf, state.priority);
  assert.deepEqual(c.categories.find((x) => x.name === 'new-year').priority, { level: 1 });
  assert.equal(c.categories.find((x) => x.name === 'birthday-kids').priority, undefined);
  assert.deepEqual(cats.buildParents(c.categories, state)[0].priority, { level: 2 });
});
