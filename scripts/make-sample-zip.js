// Makes the zips in samples/: bulk-import-sample.zip, a small zip in the layout the Import tab
// expects (FR-50), with drawn cake pictures and a CSV of details; bulk-import-test.zip, for trying
// every problem the review reports; and bulk-import-test-ansi-csv.zip, with a CSV that is not UTF-8.
// Usage: node scripts/make-sample-zip.js
// Not part of the product; run it again after changing the layout rules.
'use strict';
const fs = require('fs');
const path = require('path');
const { makeZip, cakePng } = require('./lib/zipwriter');

// Excel-style CSV: byte order mark and Windows line ends, as "CSV UTF-8" saves it.
const csv = '\ufeff' + [
  'file,name,price,price_note,description,sold_out',
  'Birthday Cakes/Kids/unicorn-cake.png,Unicorn cake,1200,per kg,"Vanilla sponge with strawberry cream, serves 8 to 10.",no',
  'Birthday Cakes/Kids/cartoon-cake.png,Cartoon cake,"1,400",per kg,"Any cartoon on top.\nOrder 2 days ahead.",',
  'Birthday Cakes/Adults/chocolate-truffle.png,Chocolate truffle,₹950,,Dark chocolate ganache.,yes',
  'three-tier-white.png,Three tier white,9500,onwards,Fondant with sugar flowers.,',
  'rasmalai-cake.png,रसमलाई केक,1100,per kg,केसर और पिस्ता के साथ।,',
].join('\r\n') + '\r\n';

const files = [
  { path: 'cakes.csv', data: csv },
  { path: 'Birthday Cakes/Kids/unicorn-cake.png', data: cakePng(1200, 900, [236, 150, 200]) },
  { path: 'Birthday Cakes/Kids/cartoon-cake.png', data: cakePng(1200, 900, [120, 180, 240]) },
  { path: 'Birthday Cakes/Adults/chocolate-truffle.png', data: cakePng(1200, 900, [110, 70, 45]) },
  // Larger than 2,500 pixels, to show that photos are made smaller before upload (FR-49).
  { path: 'Wedding Cakes/three-tier-white.png', data: cakePng(3200, 2400, [245, 240, 232]) },
  { path: 'Indian Fusion/rasmalai-cake.png', data: cakePng(1200, 900, [240, 215, 150]) },
];

// A zip for trying the import by hand: good photos plus one case of every problem the review must
// report (FR-50 to FR-52). Folders start with "Test" so the categories are easy to find and delete.
const testCsv = '\ufeff' + [
  'file,name,price,price_note,description,sold_out',
  'Test Birthday/Test Kids/test-unicorn.png,Test Unicorn,1200,per kg,"Pink and white, serves 8.",no',
  'test-rainbow.png,Test Rainbow,"1,350",per kg,"Six layers.\nOrder 2 days ahead.",',
  'Test Birthday/Test Adults/test-truffle.png,Test Truffle,₹950,,Dark chocolate.,yes',
  'test-large.png,Test Large Photo,9500,onwards,Made smaller to 2500 x 1875 before upload.,',
  'test-hindi.png,टेस्ट रसमलाई केक,1100,per kg,केसर और पिस्ता के साथ।,',
  'test-bad-price.png,Bad price,twelve hundred,,This line has a price that is not a number.,',
  'test-not-in-zip.png,Missing,500,,There is no such photo in the zip.,',
].join('\r\n') + '\r\n';
const testFiles = [
  { path: 'cakes.csv', data: testCsv },
  // Imported: a new parent with 2 categories, and 2 top-level categories.
  { path: 'Test Birthday/Test Kids/test-unicorn.png', data: cakePng(1200, 900, [236, 150, 200]) },
  { path: 'Test Birthday/Test Kids/test-rainbow.png', data: cakePng(1200, 900, [150, 120, 230]) },
  { path: 'Test Birthday/Test Kids/test-no-details.png', data: cakePng(1200, 900, [120, 200, 160]) },
  { path: 'Test Birthday/Test Adults/test-truffle.png', data: cakePng(1200, 900, [110, 70, 45]) },
  { path: 'Test Wedding/test-large.png', data: cakePng(4000, 3000, [245, 240, 232]) },
  { path: 'Test Fusion/test-hindi.png', data: cakePng(1200, 900, [240, 215, 150]) },
  // Reported as problems and not imported.
  { path: 'Test Fusion/test-bad-price.png', data: cakePng(600, 450, [200, 60, 60]) },
  { path: 'test-loose-photo.png', data: cakePng(600, 450, [90, 90, 90]) },
  { path: 'Test Wedding/test-iphone.heic', data: 'not a real HEIC file' },
  { path: 'Test Birthday/test-in-parent-folder.png', data: cakePng(600, 450, [60, 60, 200]) },
  { path: 'Test Deep/Level 2/Level 3/test-too-deep.png', data: cakePng(600, 450, [60, 160, 60]) },
  // Skipped quietly or with a count.
  { path: 'Test Wedding/notes.txt', data: 'Not a photo, so it is skipped.' },
  { path: '__MACOSX/Test Wedding/._test-large.png', data: 'macOS file' },
  { path: 'Test Wedding/Thumbs.db', data: 'Windows file' },
];
// The same photo with a CSV saved as plain "CSV" from Excel (Windows-1252), which the import refuses.
const ansiFiles = [
  { path: 'cakes.csv', data: Buffer.from('file,name,price\r\ntest-ansi.png,Caf\xe9 cake,\xa3500\r\n', 'latin1') },
  { path: 'Test ANSI/test-ansi.png', data: cakePng(600, 450, [180, 140, 100]) },
];

const dir = path.join(__dirname, '..', 'samples');
fs.mkdirSync(dir, { recursive: true });
for (const [name, list] of [['bulk-import-sample.zip', files], ['bulk-import-test.zip', testFiles], ['bulk-import-test-ansi-csv.zip', ansiFiles]]) {
  const out = path.join(dir, name);
  fs.writeFileSync(out, makeZip(list));
  console.log(`Wrote ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
}
