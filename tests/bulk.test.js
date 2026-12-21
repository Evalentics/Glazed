// Unit tests for the zip import logic in site/admin/bulk.js (FR-49 to FR-52) and the original file
// name kept in photo details (FR-51).
const test = require('node:test');
const assert = require('node:assert/strict');
const bulk = require('../site/admin/bulk');
const details = require('../src/shared/details');
const config = require('../src/shared/config');
const { makeZip } = require('../scripts/lib/zipwriter');

const limits = config.photoDetails;
const blobOf = (buf) => new Blob([buf]);
const entriesOf = (paths) => paths.map((path) => ({ path, isDir: path.endsWith('/'), encrypted: false, size: 1 }));

test('reads stored and deflated files and checks them', async () => {
  const big = Buffer.alloc(50000, 'cake ');
  const zip = makeZip([{ path: 'Wedding/', data: '' }, { path: 'Wedding/a.jpg', data: big }, { path: 'notes.txt', data: 'hi', store: true }]);
  const entries = await bulk.readZipDirectory(blobOf(zip));
  assert.deepEqual(entries.map((e) => [e.path, e.isDir, e.method]), [['Wedding/', true, 0], ['Wedding/a.jpg', false, 8], ['notes.txt', false, 0]]);
  assert.ok(entries[1].compressedSize < big.length);
  assert.deepEqual(Buffer.from(await bulk.readEntry(blobOf(zip), entries[1])), big);
  assert.equal(Buffer.from(await bulk.readEntry(blobOf(zip), entries[2])).toString(), 'hi');
});

test('reads zip64 records', async () => {
  const zip = makeZip([{ path: 'A/b.png', data: 'one' }, { path: 'A/c.png', data: 'two' }], { zip64: true });
  const entries = await bulk.readZipDirectory(blobOf(zip));
  assert.equal(entries.length, 2);
  assert.equal(Buffer.from(await bulk.readEntry(blobOf(zip), entries[1])).toString(), 'two');
});

test('reads Hindi names with and without the UTF-8 flag, and old code page names', async () => {
  const zip = makeZip([
    { path: 'केक/a.jpg', data: 'x' },
    { path: 'Gâteau/b.jpg', data: 'y', utf8Flag: false },
    { path: 'x', nameBytes: Buffer.from([0x43, 0x61, 0x66, 0x82, 0x2f, 0x63, 0x2e, 0x6a, 0x70, 0x67]), data: 'z' },
  ]);
  const names = (await bulk.readZipDirectory(blobOf(zip))).map((e) => e.path);
  assert.deepEqual(names, ['केक/a.jpg', 'Gâteau/b.jpg', 'Café/c.jpg']);
});

test('refuses files that are not zips, and damaged photos', async () => {
  await assert.rejects(bulk.readZipDirectory(blobOf(Buffer.from('not a zip at all, just text'))), /not a zip/);
  const zip = makeZip([{ path: 'A/b.jpg', data: Buffer.alloc(2000, 7) }]);
  const entries = await bulk.readZipDirectory(blobOf(zip));
  const broken = Buffer.from(zip);
  broken[40] ^= 0xff;
  await assert.rejects(bulk.readEntry(blobOf(broken), entries[0]), /damaged/);
  await assert.rejects(bulk.readEntry(blobOf(zip), { ...entries[0], encrypted: true }), /password/);
});

test('skips system files and finds the outer folder', () => {
  assert.ok(bulk.isIgnored('__MACOSX/A/._b.jpg'));
  assert.ok(bulk.isIgnored('A/.DS_Store'));
  assert.ok(bulk.isIgnored('A/Thumbs.db'));
  assert.ok(!bulk.isIgnored('A/b.jpg'));
  assert.equal(bulk.findLayout(entriesOf(['Cakes/cakes.csv', 'Cakes/Wedding/a.jpg'])).root, 'Cakes/');
  assert.equal(bulk.findLayout(entriesOf(['Cakes/Birthday/Kids/a.jpg'])).root, 'Cakes/');
  // One top folder with subfolders and no CSV is a parent, not an outer folder.
  assert.equal(bulk.findLayout(entriesOf(['Birthday/Kids/a.jpg', 'Birthday/Adults/b.jpg'])).root, '');
  const two = bulk.findLayout(entriesOf(['a.csv', 'b.csv', 'W/x.jpg']));
  assert.equal(two.problems[0].level, 'blocking');
  assert.equal(bulk.findLayout(entriesOf(['cakes.csv', 'W/x.jpg'])).csv.path, 'cakes.csv');
});

test('parses CSV with quotes, line breaks, BOM and semicolons', () => {
  const rows = bulk.parseCsv('\ufefffile,name,description\r\na.jpg,"Truffle, dark","Line one\nsaid ""wow"""\r\n\r\nb.jpg,Plain,\n');
  assert.deepEqual(rows, [['\ufefffile', 'name', 'description'], ['a.jpg', 'Truffle, dark', 'Line one\nsaid "wow"'], ['b.jpg', 'Plain', '']]);
  assert.deepEqual(bulk.parseCsv('file;price\na.jpg;1200'), [['file', 'price'], ['a.jpg', '1200']]);
});

test('refuses CSV files that are not UTF-8', () => {
  assert.equal(bulk.decodeCsv(Buffer.from('\ufefffile,name\na.jpg,₹ cake')).text, 'file,name\na.jpg,₹ cake');
  assert.match(bulk.decodeCsv(Buffer.from([0x66, 0x2c, 0xa3, 0x0a])).error, /CSV UTF-8/);
});

test('reads and checks cake details from the CSV', () => {
  const r = bulk.readCsvDetails(bulk.parseCsv([
    'File,Name,Price,Price note,Description,Sold out,Colour',
    'a.jpg,Truffle,"₹1,200",per kg,Rich,yes,red',
    'b.jpg,,abc,,,maybe,',
    'c.jpg,,,per kg,,,',
  ].join('\n')), limits);
  assert.deepEqual(r.rows[0].details, { name: 'Truffle', description: 'Rich', price: 1200, priceNote: 'per kg', soldOut: true });
  assert.equal(r.rows[0].errors.length, 0);
  assert.equal(r.rows[1].errors.length, 2);
  assert.match(r.rows[2].errors[0], /needs a price/);
  assert.match(r.problems[0], /colour/);
  assert.match(bulk.readCsvDetails([['name']], limits).problems[0], /"file" column/);
});

test('plans categories, parents and problems from folders', () => {
  const plan = bulk.planImport({
    entries: entriesOf([
      'Birthday Cakes/Kids/a.jpg', 'Birthday Cakes/Adults/b.JPG', 'wedding cakes/c.png',
      'loose.jpg', 'A/B/C/d.jpg', 'Wedding/e.heic', 'Wedding/notes.txt', 'Birthday Cakes/f.jpg', '__MACOSX/._a.jpg',
    ]),
    existing: {
      categories: [{ folder: 'wedding-cakes', name: 'Wedding Cakes', parent: null, photos: 3 }],
      parents: [],
    },
  });
  const g = (name) => plan.groups.find((x) => x.name === name);
  assert.equal(g('Kids').parentName, 'Birthday Cakes');
  assert.ok(g('Kids').newParent);
  assert.equal(g('Kids').folder, null);
  assert.equal(g('wedding cakes').folder, 'wedding-cakes', 'matches an existing category by name, any case');
  const status = Object.fromEntries(plan.photos.map((p) => [p.path, p.status]));
  assert.equal(status['loose.jpg'], 'error');
  assert.equal(status['A/B/C/d.jpg'], 'error');
  assert.equal(status['Wedding/e.heic'], 'error');
  assert.equal(status['Birthday Cakes/f.jpg'], 'error', 'a parent folder cannot hold photos');
  assert.equal(status['Birthday Cakes/Kids/a.jpg'], 'ready');
  assert.equal(plan.ignored, 1, 'the text file is skipped; system files are not counted');
  assert.equal(plan.blocking.length, 0);
});

test('matches existing parents and refuses clashes with them', () => {
  const existing = {
    categories: [
      { folder: 'birthday-kids', name: 'Kids', parent: 'birthday', photos: 2 },
      { folder: 'cupcakes', name: 'Cupcakes', parent: null, photos: 4 },
    ],
    parents: [{ link: 'birthday', name: 'Birthday' }],
  };
  const plan = bulk.planImport({ entries: entriesOf(['birthday/kids/a.jpg', 'Birthday/Teens/b.jpg', 'Birthday/c.jpg', 'Cupcakes/Mini/d.jpg']), existing });
  const g = (name) => plan.groups.find((x) => x.name.toLowerCase() === name);
  assert.equal(g('kids').folder, 'birthday-kids');
  assert.equal(g('kids').parentLink, 'birthday');
  assert.equal(g('teens').parentLink, 'birthday');
  assert.equal(g('teens').folder, null);
  const byPath = Object.fromEntries(plan.photos.map((p) => [p.path, p]));
  assert.match(byPath['Birthday/c.jpg'].message, /parent category/);
  assert.match(byPath['Cupcakes/Mini/d.jpg'].message, /Move into a subcategory/);
});

test('matches CSV lines by path or by a unique file name', () => {
  const csv = bulk.readCsvDetails(bulk.parseCsv([
    'file,name,price', 'Cakes/Kids/a.jpg,Unicorn,900', 'b.jpg,Truffle,', 'same.jpg,Which,', 'missing.jpg,No,', 'Kids/a.jpg,Again,', 'c.jpg,,x',
  ].join('\n')), limits);
  const plan = bulk.planImport({
    entries: entriesOf(['Cakes/cakes.csv', 'Cakes/Kids/a.jpg', 'Cakes/Kids/b.jpg', 'Cakes/Kids/same.jpg', 'Cakes/Adults/same.jpg', 'Cakes/Adults/c.jpg']),
    root: 'Cakes/',
    csv,
  });
  const p = Object.fromEntries(plan.photos.map((x) => [x.path, x]));
  assert.equal(p['Kids/a.jpg'].details.name, 'Unicorn');
  assert.equal(p['Kids/a.jpg'].details.price, 900);
  assert.equal(p['Kids/b.jpg'].details.name, 'Truffle');
  assert.equal(p['Kids/same.jpg'].details, null);
  assert.equal(p['Adults/c.jpg'].status, 'error', 'a bad price stops that photo');
  const warnings = plan.problems.filter((x) => x.level === 'warning').map((x) => x.message).join(' | ');
  assert.match(warnings, /matches several photos/);
  assert.match(warnings, /No photo "missing.jpg"/);
  assert.match(warnings, /already on line 2/);
});

test('blocks a zip with too many photos, none, or a bad CSV', () => {
  const many = bulk.planImport({ entries: entriesOf(['A/1.jpg', 'A/2.jpg', 'A/3.jpg']), maxPhotos: 2 });
  assert.match(many.blocking[0], /Up to 2/);
  assert.match(bulk.planImport({ entries: entriesOf(['A/readme.txt']) }).blocking[0], /no JPEG/);
  assert.match(bulk.planImport({ entries: entriesOf(['A/1.jpg']), csv: { error: 'CSV UTF-8 please' } }).blocking[0], /UTF-8/);
});

test('marks duplicates by original file name in the same category', () => {
  const plan = bulk.planImport({ entries: entriesOf(['A/One.jpg', 'A/two.jpg']) });
  assert.equal(bulk.markDuplicates(plan.groups[0].photos, ['one.JPG', null]), 1);
  assert.ok(plan.photos[0].duplicate);
  assert.ok(!plan.photos[1].duplicate);
});

test('writes CSV files Excel opens safely', () => {
  const t = bulk.csvTemplate();
  assert.ok(t.startsWith('\ufefffile,name,price,price_note,description,sold_out\r\n'));
  const r = bulk.resultsCsv([{ file: 'A/b.jpg', category: 'Birthday › Kids', code: 'RB-0022', status: 'uploaded', message: '=HYPERLINK("x")' }]);
  assert.match(r, /A\/b\.jpg,Birthday › Kids,RB-0022,uploaded,"'=HYPERLINK\(""x""\)"/);
  assert.equal(bulk.csvCell('a,b'), '"a,b"');
});

test('shrinks only photos larger than the limit, keeping the shape', () => {
  assert.deepEqual(bulk.shrinkSize(4000, 3000, 2500), { width: 2500, height: 1875, resize: true });
  assert.deepEqual(bulk.shrinkSize(1080, 1920, 2500), { width: 1080, height: 1920, resize: false });
  assert.deepEqual(bulk.shrinkSize(3000, 6000, 2500), { width: 1250, height: 2500, resize: true });
});

test('the sample zip plans cleanly', async () => {
  const fs = require('fs');
  const zip = new Blob([fs.readFileSync(require('path').join(__dirname, '..', 'samples', 'bulk-import-sample.zip'))]);
  const entries = await bulk.readZipDirectory(zip);
  const layout = bulk.findLayout(entries);
  const text = bulk.decodeCsv(await bulk.readEntry(zip, layout.csv)).text;
  const csv = bulk.readCsvDetails(bulk.parseCsv(text), limits);
  const plan = bulk.planImport({ entries, root: layout.root, csv, maxPhotos: 1000 });
  assert.equal(plan.problems.length, 0, JSON.stringify(plan.problems));
  assert.equal(plan.blocking.length, 0);
  assert.equal(plan.photos.length, 5);
  assert.ok(plan.photos.every((p) => p.status === 'ready' && p.details), 'every photo has details');
  const rasmalai = plan.photos.find((p) => p.fileName === 'rasmalai-cake.png');
  assert.equal(rasmalai.details.name, 'रसमलाई केक');
  assert.equal(plan.photos.find((p) => p.fileName === 'cartoon-cake.png').details.description, 'Any cartoon on top.\nOrder 2 days ahead.');
  assert.equal(plan.photos.find((p) => p.fileName === 'chocolate-truffle.png').details.soldOut, true);
  assert.equal(plan.groups.filter((g) => g.newParent).length, 2);
});

test('the test zip gives the review described in samples/README.md', async () => {
  const fs = require('fs');
  const dir = require('path').join(__dirname, '..', 'samples');
  const zip = new Blob([fs.readFileSync(`${dir}/bulk-import-test.zip`)]);
  const entries = await bulk.readZipDirectory(zip);
  const layout = bulk.findLayout(entries);
  assert.equal(layout.root, '');
  const csv = bulk.readCsvDetails(bulk.parseCsv(bulk.decodeCsv(await bulk.readEntry(zip, layout.csv)).text), limits);
  const plan = bulk.planImport({ entries, root: layout.root, csv, maxPhotos: 1000 });
  const ready = plan.photos.filter((p) => p.status === 'ready').map((p) => p.fileName).sort();
  assert.deepEqual(ready, ['test-hindi.png', 'test-large.png', 'test-no-details.png', 'test-rainbow.png', 'test-truffle.png', 'test-unicorn.png']);
  const errors = plan.problems.filter((p) => p.level === 'error').map((p) => p.path).sort();
  assert.deepEqual(errors, ['Test Birthday/test-in-parent-folder.png', 'Test Deep/Level 2/Level 3/test-too-deep.png', 'Test Fusion/test-bad-price.png', 'Test Wedding/test-iphone.heic', 'test-loose-photo.png']);
  assert.match(plan.problems.filter((p) => p.level === 'warning').map((p) => p.message).join(), /test-not-in-zip\.png/);
  assert.equal(plan.ignored, 1, 'notes.txt; the macOS and Windows files are skipped silently');
  assert.equal(new Set(plan.photos.filter((p) => p.status === 'ready').map((p) => p.group)).size, 4);
  const ansi = new Blob([fs.readFileSync(`${dir}/bulk-import-test-ansi-csv.zip`)]);
  const ae = await bulk.readZipDirectory(ansi);
  assert.match(bulk.decodeCsv(await bulk.readEntry(ansi, bulk.findLayout(ae).csv)).error, /CSV UTF-8/);
});

test('keeps the original file name privately in details', () => {
  const r = details.normalize({ name: 'Cake', originalName: 'C:\\Photos\\IMG_0042.JPG' });
  assert.equal(r.details.originalName, 'IMG_0042.JPG');
  assert.deepEqual(details.publicDetails(r.details), { name: 'Cake' });
  assert.ok(!details.isEmpty(details.normalize({ originalName: 'a.jpg' }).details), 'a file with only the name is kept');
  assert.match(details.normalize({ originalName: 'x'.repeat(201) }).errors[0], /Original file name/);
});
