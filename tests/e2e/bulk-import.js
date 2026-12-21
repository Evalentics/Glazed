// Live test of photo shrinking and the zip import (FR-49 to FR-52): review screen, problems, new
// parents and categories, CSV details, results file with codes, duplicate check, non-UTF-8 CSV,
// the CSV template, and the private original file name. Not part of the product.
// Usage: node bulk-import.js <adminEmail> <password>
// Needs ../../scripts/lib/zipwriter.js. Cleans up its photos and its entries in data/categories.json.
// Uses 5 cake codes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');
const { makeZip, cakePng } = require(process.env.GLAZED_ZIPWRITER || '../../scripts/lib/zipwriter');

const [adminEmail, password] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const BUCKET = 'glazed-raasa-bake-897768184156';
const AWS = ['--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1'];
const dir = path.join(os.tmpdir(), 'glazed-e2e-bulk');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aws = (args) => execFileSync('aws', [...args, ...AWS], { shell: false }).toString();

// Signs in through Cognito and returns an ID token.
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
  });
}
// Calls the admin API. Returns { status, body, text }.
async function api(method, p, tok, body) {
  const res = await fetch(API + p, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
const catalogue = async () => (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
const catOf = (c, name) => c.categories.find((x) => x.name === name);
// Waits until no category change is running.
async function waitIdle(tok, ms = 180000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const r = await api('GET', '/categories', tok); if (r.status === 200 && !r.body.renaming) return true; await sleep(3000); }
  return false;
}
// Reads the size of a WebP or JPEG file. Input: Buffer. Returns { type, width, height }.
function imageSize(b) {
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { type: 'webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { type: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return { type: 'webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let p = 2; p < b.length;) {
      const marker = b[p + 1];
      const len = b.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return { type: 'jpeg', width: b.readUInt16BE(p + 7), height: b.readUInt16BE(p + 5) };
      p += 2 + len;
    }
  }
  return { type: 'unknown', width: 0, height: 0 };
}
// Waits for a downloaded file whose name matches a pattern. Returns its text, or '' on timeout.
async function downloaded(pattern, ms = 15000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const f = fs.readdirSync(dir).find((n) => pattern.test(n) && !n.endsWith('.crdownload'));
    if (f) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); fs.unlinkSync(path.join(dir, f)); return t; }
    await sleep(300);
  }
  return '';
}

(async () => {
  const tok = await token();
  // The test zip: an outer folder (as Windows makes), a new parent with two categories, a top-level
  // category, a large photo to shrink, and things that must be reported or skipped.
  const csv = '\ufeff' + [
    'file,name,price,price_note,description,sold_out',
    'QA Bulk/QA Kids/qa-a.png,QA Unicorn,"1,200",per kg,"Vanilla, strawberry",no',
    'qa-big.png,क्यूए केक,₹950,,"Two lines\nof text",yes',
    'qa-missing.png,Nobody,,,,',
  ].join('\r\n');
  const zipFile = path.join(dir, 'qa-import.zip');
  fs.writeFileSync(zipFile, makeZip([
    { path: 'Outer/cakes.csv', data: csv },
    { path: 'Outer/QA Bulk/QA Kids/qa-a.png', data: cakePng(900, 700, [236, 150, 200]) },
    { path: 'Outer/QA Bulk/QA Kids/qa-b.png', data: cakePng(900, 700, [120, 180, 240]) },
    { path: 'Outer/QA Bulk/QA Adults/qa-big.png', data: cakePng(3200, 2400, [110, 70, 45]) },
    { path: 'Outer/QA Flat/qa-c.png', data: cakePng(900, 700, [240, 215, 150]) },
    { path: 'Outer/QA Flat/notes.txt', data: 'not a photo' },
    { path: 'Outer/QA Flat/qa-e.heic', data: 'heic' },
    { path: 'Outer/qa-loose.png', data: cakePng(100, 100, [1, 2, 3]) },
    { path: '__MACOSX/Outer/._qa-a.png', data: 'mac' },
  ]));
  const latin1Zip = path.join(dir, 'qa-latin1.zip');
  fs.writeFileSync(latin1Zip, makeZip([
    { path: 'cakes.csv', data: Buffer.from('file,price\nqa-x.png,\xa3 5\n', 'latin1') },
    { path: 'QA Flat/qa-x.png', data: cakePng(200, 200, [9, 9, 9]) },
  ]));
  const plainPhoto = path.join(dir, 'qa-plain-upload.png');
  fs.writeFileSync(plainPhoto, cakePng(2600, 1300, [200, 120, 90]));

  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-b-' + Date.now()) });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 1000 });
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { const t = m.text(); if (!/kaspersky/.test(t) && (/Content Security Policy/.test(t) || (m.type() === 'error' && !/40[1349]|Failed to load resource/.test(t)))) errors.push(t); });
  const text = (id) => page.$eval(`#${id}`, (e) => e.textContent);

  try {
    await page.goto(`${SITE}/admin/#import`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('tab-import').hidden);
    check('the Import zip tab opens for an admin', true);

    // --- CSV template ---
    await page.click('#import-template');
    const template = await downloaded(/template\.csv$/);
    check('the CSV template downloads with the agreed columns', template.startsWith('\ufefffile,name,price,price_note,description,sold_out'), template.slice(0, 60));

    // --- Review ---
    await (await page.$('#import-file')).uploadFile(zipFile);
    await page.waitForFunction(() => !document.getElementById('import-review').hidden, { timeout: 90000 });
    const summary = await text('import-summary');
    check('the review counts photos, new categories and new parents', /^4 photos in 3 categories \(3 new categories, 1 new parent\)/.test(summary), summary);
    check('the review counts CSV details and skipped files', /Details from Outer\/cakes\.csv for 2 photos/.test(summary) && /1 other file is not photos/.test(summary), summary);
    const groups = await page.$$eval('#import-groups tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
    check('the review lists each category with its link', groups.some((g) => g[0] === 'QA Bulk \u203a QA Kids' && g[1] === '2' && g[2].includes('/#qa-bulk-qa-kids'))
      && groups.some((g) => g[0] === 'QA Flat' && g[2].includes('/#qa-flat')), JSON.stringify(groups));
    const problems = await text('import-problems');
    check('loose photos, HEIC and unknown CSV files are reported', /qa-loose\.png: Not imported/.test(problems) && /qa-e\.heic: Not imported\. HEIC/.test(problems) && /No photo "qa-missing\.png"/.test(problems), problems.slice(0, 300));
    check('system files are not mentioned', !/__MACOSX|\._qa/.test(problems));
    check('the Import button shows the count', (await text('import-start')) === 'Import 4 photos');
    await page.screenshot({ path: path.join(dir, 'bulk-1-review.png'), fullPage: true });

    // --- Import ---
    await page.click('#import-start');
    await page.waitForFunction(() => /4 photos uploaded\./.test(document.getElementById('message').textContent), { timeout: 180000 });
    check('all 4 photos upload', true);
    await page.waitForFunction(() => /All 4 photos are on the website/.test(document.getElementById('import-live').textContent), { timeout: 200000 });
    check('the import waits until every photo has a cake code', true);
    await page.click('#import-results');
    const res = await downloaded(/^import-results-.*\.csv$/);
    const rows = res.replace(/^\ufeff/, '').trim().split(/\r\n/).map((l) => l.split(','));
    const up = rows.filter((r) => r[3] === 'uploaded');
    check('the results file lists each upload with its code', up.length === 4 && up.every((r) => /^RB-\d{4}$/.test(r[2])), JSON.stringify(up));
    check('the results file lists files that were not imported', rows.some((r) => r[0] === 'qa-loose.png' && r[3] === 'not imported') && rows.some((r) => r[0] === 'QA Flat/qa-e.heic'));
    await page.screenshot({ path: path.join(dir, 'bulk-2-done.png'), fullPage: true });

    // --- What the website got ---
    const c = await catalogue();
    const parent = (c.parents || []).find((p) => p.name === 'qa-bulk');
    check('a new parent with its 2 categories, alphabetical', parent && parent.title === 'QA Bulk' && parent.children.join() === 'qa-bulk-qa-adults,qa-bulk-qa-kids', JSON.stringify(parent));
    check('a new top-level category', catOf(c, 'qa-flat') && !catOf(c, 'qa-flat').parent && catOf(c, 'qa-flat').title === 'QA Flat');
    const kids = catOf(c, 'qa-bulk-qa-kids').photos;
    const unicorn = kids.find((p) => p.name === 'QA Unicorn');
    check('CSV details by path reach the website', unicorn && unicorn.price === 1200 && unicorn.priceNote === 'per kg' && unicorn.description === 'Vanilla, strawberry', JSON.stringify(unicorn));
    const big = catOf(c, 'qa-bulk-qa-adults').photos[0];
    check('CSV details by file name, with ₹, Hindi, line break and sold out', big.name === 'क्यूए केक' && big.price === 950 && big.description === 'Two lines\nof text' && big.soldOut === true, JSON.stringify(big));
    check('a photo without a CSV line has no details', kids.some((p) => !p.name));
    const raw = await (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`)).text();
    check('original file names are not public', !/originalName|qa-big\.png|qa-a\.png/.test(raw));
    const pageHtml = await (await fetch(`${SITE}/cake/${big.code}/?v=${Date.now()}`)).text();
    check('the cake page does not show the original file name', /क्यूए केक/.test(pageHtml) && !/qa-big\.png/.test(pageHtml));

    // --- Shrinking and the stored file name ---
    const listed = (await api('GET', '/photos?category=qa-bulk-qa-adults&names=1', tok)).body.photos;
    check('the original file name is stored privately', listed[0] && listed[0].originalName === 'qa-big.png', JSON.stringify(listed));
    const keys = aws(['s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', 'originals/qa-bulk-qa-adults/', '--query', 'Contents[].Key', '--output', 'text']).trim();
    const file = path.join(dir, 'big-original');
    aws(['s3', 'cp', `s3://${BUCKET}/${keys.split(/\s+/)[0]}`, file]);
    const size = imageSize(fs.readFileSync(file));
    check('a 3200 x 2400 PNG is stored as a 2500 x 1875 WebP', keys.endsWith('.webp') && size.width === 2500 && size.height === 1875, `${keys} ${JSON.stringify(size)}`);
    check('names=1 needs a category', (await api('GET', '/photos?names=1', tok)).status === 400);

    // --- The same zip again: duplicates ---
    await page.click('#import-cancel').catch(() => {});
    await (await page.$('#import-file')).uploadFile(zipFile);
    await page.waitForFunction(() => !document.getElementById('import-review').hidden && !document.getElementById('import-dups-row').hidden, { timeout: 90000 });
    check('the second import finds 4 photos already uploaded', /Skip 4 photos already uploaded/.test(await text('import-dups-label')));
    check('with duplicates skipped there is nothing to import', (await text('import-start')) === 'Import 0 photos' && await page.$eval('#import-start', (b) => b.disabled));
    await page.click('#import-skip-dups');
    check('unticking Skip offers them again', (await text('import-start')) === 'Import 4 photos');
    await page.click('#import-cancel');

    // --- A CSV that is not UTF-8 ---
    await (await page.$('#import-file')).uploadFile(latin1Zip);
    await page.waitForFunction(() => !document.getElementById('import-review').hidden, { timeout: 60000 });
    check('a CSV not saved as UTF-8 stops the import with advice', /CSV UTF-8/.test(await text('import-blocking')) && await page.$eval('#import-start', (b) => b.disabled));
    await page.click('#import-cancel');

    // --- The normal upload shrinks too and keeps the file name ---
    await page.evaluate(() => { location.hash = 'photos'; });
    await page.waitForFunction(() => !document.getElementById('tab-photos').hidden);
    await page.waitForFunction(() => [...document.querySelectorAll('#existing-category option')].some((o) => o.value === 'qa-flat'));
    await page.click('input[name="category-mode"][value="existing"]');
    await page.select('#existing-category', 'qa-flat');
    await (await page.$('#file-input')).uploadFile(plainPhoto);
    await page.waitForSelector('#upload-list li.staged');
    await page.click('#upload-start');
    await page.waitForFunction(() => /now on the website/.test(document.getElementById('message').textContent), { timeout: 150000 });
    const flat = (await api('GET', '/photos?category=qa-flat&names=1', tok)).body.photos;
    const plain = flat.find((p) => p.originalName === 'qa-plain-upload.png');
    check('a normal upload keeps its file name for the duplicate check', Boolean(plain), JSON.stringify(flat.map((p) => p.originalName)));
    const plainKey = aws(['s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', `originals/qa-flat/${plain && plain.id}`, '--query', 'Contents[].Key', '--output', 'text']).trim();
    aws(['s3', 'cp', `s3://${BUCKET}/${plainKey}`, file]);
    const plainSize = imageSize(fs.readFileSync(file));
    check('a normal upload of 2600 x 1300 is shrunk to 2500 x 1250', plainSize.width === 2500 && plainSize.height === 1250, JSON.stringify(plainSize));
    check('no JavaScript or CSP errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'bulk-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    await waitIdle(tok);
    let removed = 0;
    const info = (await api('GET', '/categories', tok)).body || { categories: [] };
    for (const cat of info.categories.filter((x) => x.folder.startsWith('qa-'))) {
      const { photos } = (await api('GET', `/photos?category=${cat.folder}`, tok)).body || { photos: [] };
      for (const p of photos) { await api('DELETE', '/photos', tok, { category: cat.folder, id: p.id }); removed += 1; }
    }
    results.push(`INFO  test photos deleted: ${removed}`);
    await sleep(15000);
    await waitIdle(tok);
    const file = path.join(dir, 'categories.json');
    aws(['s3', 'cp', `s3://${BUCKET}/data/categories.json`, file]);
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    const qa = (k) => k.startsWith('qa-');
    for (const key of ['names', 'parents', 'parentOf']) for (const k of Object.keys(s[key] || {})) if (qa(k)) delete s[key][k];
    for (const [k, v] of Object.entries(s.redirects || {})) if (qa(k) || qa(v)) delete s.redirects[k];
    fs.writeFileSync(file, JSON.stringify(s));
    aws(['s3', 'cp', file, `s3://${BUCKET}/data/categories.json`, '--content-type', 'application/json']);
    results.push(`INFO  data/categories.json now: ${JSON.stringify(s)}`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((x) => x.startsWith('PASS')).length} passed, ${results.filter((x) => x.startsWith('FAIL')).length} failed`);
})();
