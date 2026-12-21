// Makes samples/bulk-import-sample.zip: a small zip in the layout the Import tab expects (FR-50),
// with drawn cake pictures and a CSV of details. Usage: node scripts/make-sample-zip.js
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

const out = path.join(__dirname, '..', 'samples', 'bulk-import-sample.zip');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, makeZip(files));
console.log(`Wrote ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
