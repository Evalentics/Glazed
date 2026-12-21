// Live test of sold-out cakes (FR-41) and order tap counting (FR-42). Not part of the product.
// Usage: node e2e-orders.js <adminEmail> <password>. Removes its test photo and every tap it made.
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
const AWS = ['--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1'];
const CAT = 'zz-ordertest';
const dir = path.join(os.tmpdir(), 'glazed-e2e');
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function png(w, h) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 200; raw[o + 1] = 120; raw[o + 2] = 60 + (y * 100) / h; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
  });
}
async function api(method, p, tok, body, headers = {}) {
  const h = { ...headers };
  if (tok) h.Authorization = `Bearer ${tok}`;
  if (body && !h['Content-Type']) h['Content-Type'] = 'application/json';
  const res = await fetch(API + p, { method, headers: h, body: typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
const tapsOf = async (tok, code) => ((await api('GET', '/order-stats', tok)).body.counts[code] || { total: 0, recent: 0 }).total;
const catalogue = async () => (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
function tapKeys(code) {
  const out = execFileSync('aws', ['s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', `orders/${code}/`, '--query', 'Contents[].Key', '--output', 'text', ...AWS], { shell: true }).toString().trim();
  return out === 'None' || !out ? [] : out.split(/\s+/);
}

(async () => {
  const tok = await token();
  const startTaps = { 'RB-0002': tapKeys('RB-0002') };

  // --- API ---
  const anon = await api('POST', '/order-tap', null, '{"code":"RB-0002"}', { 'Content-Type': 'text/plain' });
  check('a visitor can record a tap without signing in', anon.status === 204, `status ${anon.status}`);
  const fake = await api('POST', '/order-tap', null, '{"code":"RB-9999"}', { 'Content-Type': 'text/plain' });
  check('a tap for an unknown code is ignored', fake.status === 204 && tapKeys('RB-9999').length === 0);
  const junk = await api('POST', '/order-tap', null, 'garbage', { 'Content-Type': 'text/plain' });
  check('a malformed tap is ignored', junk.status === 204);
  const statsAnon = await api('GET', '/order-stats', null);
  check('visitors cannot read the counts', statsAnon.status === 401, `status ${statsAnon.status}`);
  check('admins can read the counts', (await tapsOf(tok, 'RB-0002')) >= 1);
  const burst = await Promise.all(Array.from({ length: 40 }, () => api('POST', '/order-tap', null, '{"code":"RB-9999"}', { 'Content-Type': 'text/plain' })));
  const limited = burst.filter((r) => r.status === 429).length;
  check('a burst of taps is rate-limited', limited > 0, `${limited} of 40 got 429`);

  // Upload a test cake through the API
  const image = png(800, 600);
  const link = await api('POST', '/upload-url', tok, { category: CAT, contentType: 'image/png', fileSize: image.length });
  const form = new FormData();
  for (const [k, v] of Object.entries(link.body.fields)) form.append(k, v);
  form.append('file', new Blob([image]));
  await fetch(link.body.url, { method: 'POST', body: form });
  const id = link.body.key.split('/')[2].split('.')[0];
  let code = '';
  for (let i = 0; i < 45 && !code; i++) {
    await sleep(2000);
    code = ((await catalogue()).categories.find((c) => c.name === CAT)?.photos[0] || {}).code || '';
  }
  check('test cake is live with a code', Boolean(code), code);
  await api('PUT', '/photos/meta', tok, { category: CAT, id, name: 'Sold out test cake', price: 700 });

  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()),
  });
  const errors = [];
  const watch = (pg) => {
    pg.setDefaultTimeout(60000);
    pg.on('console', (m) => { const t = m.text(); if (!/kaspersky-labs/.test(t) && (/Content Security Policy/i.test(t) || (m.type() === 'error' && !/40[134]|Failed to load resource/.test(t)))) errors.push(t); });
    pg.on('pageerror', (e) => errors.push(e.message));
  };
  // Stops new tabs (WhatsApp) from opening during the test.


  try {
    // --- Tap tracking from the real button ---
    const pub = await browser.newPage();
    watch(pub);
    await pub.bringToFront();
    await pub.goto(`${SITE}/#wedding-cake`, { waitUntil: 'domcontentloaded' });
    await pub.waitForSelector('#photo-grid .thumb');
    await pub.click('#photo-grid .thumb');
    await pub.waitForSelector('.lightbox-actions .order-button');
    const before = await tapsOf(tok, 'RB-0002');
    await pub.$eval('.lightbox-actions .order-button', (a) => { a.addEventListener('click', (e) => e.preventDefault()); a.click(); });
    await sleep(3000);
    const afterOne = await tapsOf(tok, 'RB-0002');
    check('pressing Order on WhatsApp records one tap', afterOne === before + 1, `${before} -> ${afterOne}`);
    await pub.$eval('.lightbox-actions .order-button', (a) => { a.addEventListener('click', (e) => e.preventDefault()); a.click(); });
    await sleep(3000);
    check('a second press in the same visit is not counted again', (await tapsOf(tok, 'RB-0002')) === afterOne);
    check('the public page shows no tap counts', !/tap/i.test(await pub.$eval('body', (b) => b.innerText)));

    // --- Admin: counts, sort, sold-out toggle ---
    const page = await browser.newPage();
    watch(page);
    await page.setViewport({ width: 1200, height: 1000 });
    await page.goto(`${SITE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length >= 3);
    const truffle = await page.$$eval('#photo-list li', (els) => (els.find((li) => /RB-0002/.test(li.textContent)) || {}).textContent || '');
    check('the photo card shows its order taps', new RegExp(`Order taps: ${afterOne} \\(`).test(truffle), truffle.match(/Order taps:[^R]*/)?.[0]);
    await page.select('#photo-sort', 'taps');
    check('"Most order taps" puts the most tapped cake first', /RB-0002/.test(await page.$eval('#photo-list li', (li) => li.textContent)));

    await page.select('#photo-sort', 'newest');
    await page.$eval('#photo-search', (e, c) => { e.value = c; e.dispatchEvent(new Event('input')); }, code);
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length === 1);
    await page.$$eval('#photo-list li .button', (bs) => bs.find((b) => b.textContent === 'Mark sold out').click());
    await page.waitForFunction(() => /Marked sold out/.test(document.getElementById('message').textContent));
    const card = await page.$eval('#photo-list li', (li) => li.textContent);
    check('Mark sold out updates the card at once', /Sold out/.test(card) && /Mark available/.test(card));
    await page.screenshot({ path: path.join(dir, 'orders-1-admin.png') });

    let entry = null;
    for (let i = 0; i < 45; i++) {
      entry = (await catalogue()).categories.find((c) => c.name === CAT)?.photos[0];
      if (entry && entry.soldOut) break;
      await sleep(2000);
    }
    check('sold out reaches the catalogue and keeps the other details', entry && entry.soldOut === true && entry.name === 'Sold out test cake' && entry.price === 700, JSON.stringify(entry));

    await pub.bringToFront();
    await pub.goto(`${SITE}/?v=${Date.now()}#${CAT}`, { waitUntil: 'domcontentloaded' });
    await pub.waitForSelector('#photo-grid .thumb');
    check('the grid shows "Sold out"', /Sold out/i.test(await pub.$eval('#photo-grid', (g) => g.textContent)));
    await pub.click('#photo-grid .thumb');
    await pub.waitForSelector('.lightbox-actions');
    const lb = await pub.evaluate(() => ({ order: Boolean(document.querySelector('.lightbox-actions .order-button')), share: Boolean(document.querySelector('.lightbox-actions .button.secondary')), label: document.querySelector('#lightbox-caption .sold-out')?.textContent }));
    check('the lightbox hides Order, keeps Share and says sold out', !lb.order && lb.share && lb.label === 'Sold out for now', JSON.stringify(lb));
    await pub.screenshot({ path: path.join(dir, 'orders-2-lightbox-soldout.png') });

    let cakeOk = false;
    for (let i = 0; i < 30 && !cakeOk; i++) {
      await pub.bringToFront();
    await pub.goto(`${SITE}/cake/${code}/?v=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      await sleep(1500);
      cakeOk = await pub.evaluate(() => document.getElementById('cake').dataset.soldOut === 'true' && document.getElementById('order').hidden && /Sold out for now/.test(document.body.textContent));
      if (!cakeOk) await sleep(2000);
    }
    check('the cake page hides Order and says sold out', cakeOk);

    // Back to available
    await page.bringToFront();
    await page.$$eval('#photo-list li .button', (bs) => bs.find((b) => b.textContent === 'Mark available').click());
    await page.waitForFunction(() => /Marked available/.test(document.getElementById('message').textContent));
    for (let i = 0; i < 45; i++) {
      entry = (await catalogue()).categories.find((c) => c.name === CAT)?.photos[0];
      if (entry && !entry.soldOut) break;
      await sleep(2000);
    }
    check('Mark available brings the cake back with its details', entry && !('soldOut' in entry) && entry.name === 'Sold out test cake');
    await pub.bringToFront();
    await pub.goto(`${SITE}/?v=${Date.now()}#${CAT}`, { waitUntil: 'domcontentloaded' });
    await pub.waitForSelector('#photo-grid .thumb');
    await pub.click('#photo-grid .thumb');
    await pub.waitForSelector('.lightbox-actions .order-button', { timeout: 15000 }).catch(() => {});
    check('the Order button is back', Boolean(await pub.$('.lightbox-actions .order-button')));

    // The edit form checkbox
    await page.bringToFront();
    await page.click('#photo-list li .button.secondary');
    await page.waitForFunction(() => document.getElementById('details-dialog').open);
    check('the edit form shows the sold-out box unticked', !(await page.$eval('#d-soldOut', (c) => c.checked)));
    await page.click('#details-cancel');
    check('no CSP or JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
  } finally {
    await browser.close();
    await api('DELETE', '/photos', tok, { category: CAT, id }).catch(() => {});
    // Remove every tap this test created, so the shop's real counts are untouched.
    const made = tapKeys('RB-0002').filter((k) => !startTaps['RB-0002'].includes(k)).concat(code ? tapKeys(code) : []);
    for (const k of made) execFileSync('aws', ['s3', 'rm', `s3://${BUCKET}/${k}`, '--only-show-errors', ...AWS], { shell: true });
    results.push(`INFO  test photo deleted; test taps removed: ${made.length}`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})();
