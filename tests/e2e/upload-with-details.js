// Live test: adding cake details while uploading (FR-34). Not part of the product.
// Usage: node e2e-upload-details.js <adminEmail> <password>
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [adminEmail, password] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const CAT = 'zz-uploadtest';
const dir = path.join(os.tmpdir(), 'glazed-e2e');
fs.mkdirSync(dir, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function png(file, w, h, r) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = 90 + (y * 100) / h; raw[o + 2] = 60 + (x * 80) / w; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), {
      onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject,
    });
  });
}
async function cleanup() {
  const t = await token();
  const res = await fetch(`${API}/photos?category=${CAT}`, { headers: { Authorization: `Bearer ${t}` } });
  const { photos } = await res.json();
  for (const p of photos) {
    await fetch(`${API}/photos`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ category: CAT, id: p.id }) });
  }
  return photos.length;
}

const files = { a: path.join(dir, 'cake-a.png'), b: path.join(dir, 'cake-b.png'), c: path.join(dir, 'cake-c.png'), txt: path.join(dir, 'notes.txt') };
png(files.a, 900, 700, 190);
png(files.b, 800, 800, 120);
png(files.c, 700, 900, 60);
fs.writeFileSync(files.txt, 'not a photo');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()),
  });
  const errors = [];
  const csp = [];
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 1100 });
  page.on('console', (m) => {
    const t = m.text();
    if (/kaspersky-labs/.test(t)) return;
    if (/Content Security Policy/i.test(t)) csp.push(t);
    else if (m.type() === 'error' && !/40[134]|Failed to load resource/.test(t)) errors.push(t);
  });
  page.on('pageerror', (e) => errors.push(e.message));

  try {
    await page.goto(`${SITE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);

    await page.click('input[name="category-mode"][value="new"]');
    await page.type('#new-category', CAT);
    await (await page.$('#file-input')).uploadFile(files.a, files.b, files.c, files.txt);
    await page.waitForFunction(() => document.querySelectorAll('#upload-list li.staged').length === 4);
    check('choosing files does not start the upload', (await page.$$('#upload-list progress:not([hidden])')).length === 0);
    await page.waitForFunction(() => [...document.querySelectorAll('.staged-thumb')].every((i) => i.complete && i.naturalWidth > 0));
    const thumbs = await page.$$eval('.staged-thumb', (els) => els.map((i) => i.src.slice(0, 5)));
    check('each photo shows a local preview', thumbs.length === 3 && thumbs.every((s) => s === 'blob:'), thumbs.join(','));
    check('the non-image file is flagged and has no detail fields',
      await page.$$eval('#upload-list li.staged.error', (els) => els.length === 1 && /only JPEG, PNG and WebP/.test(els[0].textContent) && !els[0].querySelector('input')));
    check('the button counts only valid photos', (await page.$eval('#upload-start', (b) => b.textContent)) === 'Upload 3 photos');

    await page.$$eval('#upload-list li.staged.error .button', (b) => b[0].click());
    check('Remove takes a file off the list', (await page.$$('#upload-list li.staged')).length === 3);

    // Card order follows the chosen files: a, b, c
    const cards = await page.$$('#upload-list li.staged');
    const typeIn = async (card, sel, text) => { const el = await card.$(sel); await el.click(); await el.type(text); };
    await typeIn(cards[0], '[id$="-name"]', 'Mango mousse cake');
    await typeIn(cards[0], '[id$="-price"]', '1,450');
    await typeIn(cards[0], '[id$="-priceNote"]', 'per kg');
    await typeIn(cards[0], '[id$="-description"]', 'Fresh Alphonso mango.');
    await typeIn(cards[2], '[id$="-name"]', 'Red velvet');
    await typeIn(cards[2], '[id$="-price"]', '99.5');

    await page.click('#upload-start');
    await sleep(500);
    const blocked = await page.$eval('#upload-list li.staged:nth-child(3) .state', (e) => e.textContent);
    check('a bad price blocks the whole upload before anything is sent', /whole number of rupees/.test(blocked) && (await page.$$('#upload-list progress:not([hidden])')).length === 0, blocked);
    await page.screenshot({ path: path.join(dir, 'upload-details-1-review.png'), fullPage: true });

    await cards[2].$eval('[id$="-price"]', (e) => { e.value = ''; });
    await typeIn(cards[2], '[id$="-price"]', '899');
    const startedAt = Date.now();
    await page.click('#upload-start');
    await page.waitForFunction(() => document.querySelectorAll('#upload-list li.staged.done, #upload-list li.staged.error').length === 3, { timeout: 60000 });
    const states = await page.$$eval('#upload-list li.staged', (els) => els.map((li) => `${li.className}: ${li.querySelector('.state').textContent}`));
    check('all three photos upload', states.every((s) => /done/.test(s)), states.join(' | '));
    check('fields are locked once uploaded', await page.$$eval('.staged-fields input', (els) => els.every((i) => i.disabled)));

    await page.waitForFunction(() => /now on the website/.test(document.getElementById('message').textContent), { timeout: 90000 });
    const secs = Math.round((Date.now() - startedAt) / 1000);
    check('the console reports the photos live', true, `${secs} s after pressing Upload`);
    await page.screenshot({ path: path.join(dir, 'upload-details-2-done.png'), fullPage: true });

    const cat = await (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
    const photos = (cat.categories.find((c) => c.name === CAT) || { photos: [] }).photos;
    const byName = (n) => photos.find((p) => p.name === n);
    const mango = byName('Mango mousse cake');
    const velvet = byName('Red velvet');
    check('catalogue has 3 photos in the new category', photos.length === 3, `${photos.length}`);
    check('photo 1 has all its details', mango && mango.price === 1450 && mango.priceNote === 'per kg' && mango.description === 'Fresh Alphonso mango.', JSON.stringify(mango));
    check('photo 3 has name and price', velvet && velvet.price === 899 && !velvet.priceNote, JSON.stringify(velvet));
    check('photo 2, left empty, has no details', photos.filter((p) => !('name' in p) && !('price' in p)).length === 1);

    // Photo list shows the details right away
    await page.select('#filter-category', CAT);
    const list = await page.$eval('#photo-list', (e) => e.textContent);
    check('the photo list shows the names and prices', /Mango mousse cake/.test(list) && /₹1,450 per kg/.test(list) && /Red velvet/.test(list) && /₹899/.test(list));

    // Choosing new files clears the finished cards
    await (await page.$('#file-input')).uploadFile(files.a);
    await page.waitForFunction(() => document.querySelectorAll('#upload-list li.staged').length === 1);
    check('choosing new photos clears the finished cards', (await page.$eval('#upload-start', (b) => b.textContent)) === 'Upload 1 photo');
    await page.click('#upload-clear');
    check('Clear empties the review list', (await page.$$('#upload-list li.staged')).length === 0 && (await page.$eval('#upload-actions', (e) => e.hidden)));

    check('no Content-Security-Policy violations', csp.length === 0, csp.slice(0, 2).join(' | '));
    check('no JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'upload-details-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    const n = await cleanup().catch((e) => `cleanup failed: ${e.message}`);
    results.push(`INFO  test photos deleted: ${n}`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})();
