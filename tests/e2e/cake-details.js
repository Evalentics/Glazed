// Live end-to-end test of cake name, description and price (FR-34 to FR-36). Not part of the product.
// Usage: node e2e-details.js <adminEmail> <password>
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [adminEmail, password] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const BUCKET = 'glazed-raasa-bake-897768184156';
const CAT = 'zz-detailtest';
const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shotDir = path.join(os.tmpdir(), 'glazed-e2e');

function signIn(email) {
  return new Promise((resolve, reject) => {
    new CognitoUser({ Username: email, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: email, Password: password }), {
      onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject, newPasswordRequired: () => reject(new Error('new password required')),
    });
  });
}
async function api(method, p, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
async function catalogueEntry(id) {
  const cat = await (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
  for (const c of cat.categories) for (const p of c.photos) if (p.id === id) return p;
  return null;
}
// Waits until test(entry) is true for the photo in the live catalogue. Returns { entry, seconds }.
async function waitForCatalogue(id, test, maxMs = 90000) {
  const start = Date.now();
  let entry = null;
  while (Date.now() - start < maxMs) {
    entry = await catalogueEntry(id);
    if (test(entry)) break;
    await sleep(2000);
  }
  return { entry, seconds: Math.round((Date.now() - start) / 1000) };
}
function png(w, h) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 120 + (x * 100) / w; raw[o + 1] = 70; raw[o + 2] = 40 + (y * 60) / h; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function metaFiles() {
  const out = execFileSync('aws', ['s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', `meta/${CAT}/`, '--query', 'Contents[].Key', '--output', 'text',
    '--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1'], { shell: true }).toString().trim();
  return out === 'None' || out === '' ? [] : out.split(/\s+/);
}

(async () => {
  const token = await signIn(adminEmail);

  // Upload one photo through the normal API
  const image = png(900, 700);
  const link = await api('POST', '/upload-url', token, { category: CAT, contentType: 'image/png', fileSize: image.length });
  const form = new FormData();
  for (const [k, v] of Object.entries(link.body.fields)) form.append(k, v);
  form.append('file', new Blob([image]));
  await fetch(link.body.url, { method: 'POST', body: form });
  const id = link.body.key.split('/')[2].split('.')[0];
  const ready = await waitForCatalogue(id, (e) => Boolean(e));
  check('test photo is in the catalogue', Boolean(ready.entry), `${ready.seconds} s`);
  check('a photo without details has no detail fields', ready.entry && !('name' in ready.entry) && !('price' in ready.entry));

  // API checks
  const noToken = await api('PUT', '/photos/meta', null, { category: CAT, id, name: 'x' });
  check('PUT /photos/meta without a token is rejected', noToken.status === 401, `status ${noToken.status}`);
  for (const [label, body, re] of [
    ['a decimal price', { price: 12.5 }, /whole number/],
    ['a price over the limit', { price: 2000000 }, /whole number/],
    ['a price note without a price', { priceNote: 'per kg' }, /needs a price/],
    ['a name over 60 characters', { name: 'x'.repeat(61) }, /longer than 60/],
  ]) {
    const r = await api('PUT', '/photos/meta', token, { category: CAT, id, ...body });
    check(`PUT /photos/meta rejects ${label}`, r.status === 400 && re.test(r.text), r.text);
  }
  const missing = await api('PUT', '/photos/meta', token, { category: CAT, id: 'abcdef123456', name: 'x' });
  check('details for a photo that does not exist return 404', missing.status === 404, `status ${missing.status}`);

  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()),
  });
  const errors = [];
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 950 });
  page.on('console', (m) => { if (m.type() === 'error' && !/kaspersky-labs|40[134]|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  try {
    // Admin console: edit details
    await page.goto(`${SITE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);
    await page.waitForFunction((c) => [...document.querySelectorAll('#filter-category option')].some((o) => o.value === c), {}, CAT);
    await page.select('#filter-category', CAT);
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length === 1);
    check('a photo without details says "No name yet"', /No name yet/.test(await page.$eval('#photo-list li', (li) => li.textContent)));

    await page.click('#photo-list li .button.secondary');
    await page.waitForFunction(() => document.getElementById('details-dialog').open);
    await page.type('#d-name', 'Chocolate truffle cake');
    await page.type('#d-description', 'Dark chocolate ganache.\nServes 8 to 10.');
    await page.type('#d-price', '12.5');
    await page.click('#details-form button[type="submit"]');
    check('the console refuses a decimal price before sending', /whole number of rupees/.test(await page.$eval('#details-error', (e) => (e.hidden ? '' : e.textContent))));
    await page.$eval('#d-price', (e) => { e.value = ''; });
    await page.type('#d-price', '1,250');
    await page.type('#d-priceNote', 'per kg');
    await page.click('#details-form button[type="submit"]');
    await page.waitForFunction(() => !document.getElementById('details-dialog').open);
    const savedAt = Date.now();
    const card = await page.$eval('#photo-list li', (li) => li.textContent);
    check('the card shows the new name and price at once', /Chocolate truffle cake/.test(card) && /₹1,250 per kg/.test(card), card);
    await page.screenshot({ path: path.join(shotDir, 'details-1-admin.png') });

    const live = await waitForCatalogue(id, (e) => e && e.name === 'Chocolate truffle cake');
    const total = Math.round((Date.now() - savedAt) / 1000);
    check('details reach catalogue.json within 30 seconds', live.entry && live.entry.name === 'Chocolate truffle cake' && total <= 30, `${total} s`);
    check('catalogue holds price as a number and keeps the description line break',
      live.entry && live.entry.price === 1250 && live.entry.priceNote === 'per kg' && live.entry.description === 'Dark chocolate ganache.\nServes 8 to 10.', JSON.stringify(live.entry));

    // Reload keeps the details (read from the catalogue)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);
    await page.waitForFunction((c) => [...document.querySelectorAll('#filter-category option')].some((o) => o.value === c), {}, CAT);
    await page.select('#filter-category', CAT);
    await page.waitForFunction(() => /Chocolate truffle cake/.test(document.getElementById('photo-list').textContent));
    check('details are shown again after a reload', true);

    // Public site: grid and lightbox (FR-35, FR-36)
    const pub = await browser.newPage();
    await pub.setViewport({ width: 1200, height: 950 });
    await pub.goto(`${SITE}/?v=${Date.now()}#${CAT}`, { waitUntil: 'domcontentloaded' });
    await pub.waitForSelector('#photo-grid .thumb-info');
    const grid = await pub.evaluate(() => ({
      name: document.querySelector('.thumb-name')?.textContent,
      price: document.querySelector('.thumb-price')?.textContent,
      alt: document.querySelector('#photo-grid .thumb img').alt,
    }));
    check('grid shows the name and price under the thumbnail', grid.name === 'Chocolate truffle cake' && grid.price === '₹1,250 per kg', JSON.stringify(grid));
    check('the thumbnail alt text is the cake name (NFR-7)', grid.alt === 'Chocolate truffle cake', grid.alt);
    await pub.screenshot({ path: path.join(shotDir, 'details-2-grid.png') });
    await pub.click('#photo-grid .thumb');
    await pub.waitForFunction(() => document.getElementById('lightbox').open);
    const box = await pub.evaluate(() => ({
      name: document.querySelector('.lightbox-name')?.textContent,
      price: document.querySelector('.lightbox-price')?.textContent,
      desc: document.querySelector('.lightbox-description')?.textContent,
      count: document.querySelector('.lightbox-count')?.textContent,
      alt: document.getElementById('lightbox-image').alt,
    }));
    check('lightbox shows name, price, description and position', box.name === 'Chocolate truffle cake' && box.price === '₹1,250 per kg' && box.desc === 'Dark chocolate ganache.\nServes 8 to 10.' && box.count === '1 of 1', JSON.stringify(box));
    await sleep(800);
    await pub.screenshot({ path: path.join(shotDir, 'details-3-lightbox.png') });
    await pub.close();

    // Clearing all fields removes the details
    await page.click('#photo-list li .button.secondary');
    await page.waitForFunction(() => document.getElementById('details-dialog').open);
    for (const f of ['#d-name', '#d-description', '#d-price', '#d-priceNote']) await page.$eval(f, (e) => { e.value = ''; });
    await page.click('#details-form button[type="submit"]');
    await page.waitForFunction(() => !document.getElementById('details-dialog').open);
    const cleared = await waitForCatalogue(id, (e) => e && !('name' in e));
    check('clearing every field removes the details from the site', cleared.entry && !('name' in cleared.entry) && !('price' in cleared.entry), `${cleared.seconds} s`);
    check('and removes the details file', metaFiles().length === 0, metaFiles().join(','));

    // Deleting a photo also deletes its details file
    const again = await api('PUT', '/photos/meta', token, { category: CAT, id, name: 'To be deleted', price: 500 });
    check('details can also be set through the API', again.status === 200 && again.body.details.price === 500, again.text);
    check('the details file exists', metaFiles().length === 1);
    const del = await api('DELETE', '/photos', token, { category: CAT, id });
    check('deleting the photo returns 204', del.status === 204);
    check('deleting the photo deletes its details file', metaFiles().length === 0, metaFiles().join(','));
    const gone = await waitForCatalogue(id, (e) => e === null);
    check('the photo leaves the catalogue', gone.entry === null, `${gone.seconds} s`);
    check('no JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(shotDir, 'details-error.png'), fullPage: true }).catch(() => {});
    await api('DELETE', '/photos', token, { category: CAT, id }).catch(() => {});
  } finally {
    await browser.close();
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})().catch((e) => { console.log(results.join('\n')); console.error('TEST ERROR', e); process.exit(1); });
