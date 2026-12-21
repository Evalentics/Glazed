// Live test of category display names, renames, merges and redirects (FR-43 to FR-45).
// Not part of the product. Usage: node e2e-rename.js <adminEmail> <password>
// Cleans up its photos, and its names and redirects in data/categories.json.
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
const dir = path.join(os.tmpdir(), 'glazed-e2e');
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aws = (args) => execFileSync('aws', [...args, ...AWS], { shell: false }).toString();

function png(file, shade) {
  const w = 600, h = 450;
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = shade; raw[o + 1] = 100 + (y * 80) / h; raw[o + 2] = 90; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
  });
}
async function api(method, p, tok, body) {
  const res = await fetch(API + p, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
async function uploadVia(tok, category, file) {
  const bytes = fs.readFileSync(file);
  const link = await api('POST', '/upload-url', tok, { category, contentType: 'image/png', fileSize: bytes.length });
  const form = new FormData();
  for (const [k, v] of Object.entries(link.body.fields)) form.append(k, v);
  form.append('file', new Blob([bytes]));
  await fetch(link.body.url, { method: 'POST', body: form });
  return link.body.key.split('/')[2].split('.')[0];
}
const catalogue = async () => (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
async function waitCat(test, ms = 120000) {
  const start = Date.now();
  let c;
  while (Date.now() - start < ms) { c = await catalogue(); if (test(c)) return { c, s: Math.round((Date.now() - start) / 1000) }; await sleep(2500); }
  return { c, s: -1 };
}
const catOf = (c, name) => c.categories.find((x) => x.name === name);
const listKeys = (prefix) => { const o = aws(['s3api', 'list-objects-v2', '--bucket', BUCKET, '--prefix', prefix, '--query', 'Contents[].Key', '--output', 'text']).trim(); return o === 'None' || !o ? [] : o.split(/\s+/); };

(async () => {
  const tok = await token();
  const files = ['a', 'b', 'c'].map((n, i) => { const f = path.join(dir, `qa-${n}.png`); png(f, 80 + i * 60); return f; });

  // --- API: suggest and validation ---
  let r = await api('GET', `/categories/suggest?name=${encodeURIComponent('Eggless / Jain | Kids Special')}`, tok);
  check('suggest makes the agreed folder', r.status === 200 && r.body.folder === 'eggless-jain-kids-special' && r.body.exists === false, r.text);
  r = await api('GET', `/categories/suggest?name=${encodeURIComponent('केक / पेस्ट्री')}`, tok);
  check('a Hindi name gets a numbered folder', r.status === 200 && /^category-\d+$/.test(r.body.folder), r.text);
  r = await api('GET', `/categories/suggest?name=${encodeURIComponent('Cakes <b>')}`, tok);
  check('a name with other signs is refused', r.status === 400, r.text);

  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-r-' + Date.now()) });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 1000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { const t = m.text(); if (!/kaspersky/.test(t) && (/Content Security Policy/.test(t) || (m.type() === 'error' && !/40[1349]|Failed to load resource/.test(t)))) errors.push(t); });

  const ids = {};
  try {
    // --- New category with a display name, from the console ---
    await page.goto(`${SITE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length >= 1);
    await page.click('input[name="category-mode"][value="new"]');
    await page.type('#new-category', 'QA / Test | One');
    await page.waitForFunction(() => /qa-test-one/.test(document.getElementById('new-category-preview').textContent));
    check('typing a new name shows its link', true, await page.$eval('#new-category-preview', (e) => e.textContent));
    await (await page.$('#file-input')).uploadFile(files[0], files[1]);
    await page.waitForSelector('#upload-list li.staged [id$="-name"]');
    await page.type('#upload-list li.staged [id$="-name"]', 'QA named cake');
    await page.click('#upload-start');
    await page.waitForFunction(() => /now on the website/.test(document.getElementById('message').textContent), { timeout: 120000 });
    let w = await waitCat((c) => catOf(c, 'qa-test-one') && catOf(c, 'qa-test-one').title === 'QA / Test | One');
    check('the new category is live under its display name', w.s >= 0, `${w.s} s`);
    const before = catOf(w.c, 'qa-test-one').photos.map((p) => ({ id: p.id, code: p.code, uploadedAt: p.uploadedAt, name: p.name }));
    before.forEach((p) => { ids[p.id] = p.code; });
    check('both photos have codes', before.length === 2 && before.every((p) => /^RB-\d+$/.test(p.code)), before.map((p) => p.code).join(','));
    const pageBefore = await (await fetch(`${SITE}/cake/${before[0].code}/`)).text();
    check('the cake page uses the display name', /More QA \/ Test \| One</.test(pageBefore));
    check('the public home card shows the display name', await (async () => {
      const pub = await browser.newPage();
      await pub.goto(`${SITE}/?v=${Date.now()}`, { waitUntil: 'domcontentloaded' });
      await pub.waitForSelector('#category-list .card');
      const t = await pub.$eval('#category-list', (l) => l.textContent);
      await pub.close();
      return t.includes('QA / Test | One');
    })());

    // --- Wording only: no move ---
    r = await api('PUT', '/categories', tok, { folder: 'qa-test-one', name: 'QA / TEST | One' });
    check('changing only the wording saves at once (200), no move', r.status === 200 && r.body.folder === 'qa-test-one', r.text);
    w = await waitCat((c) => catOf(c, 'qa-test-one') && catOf(c, 'qa-test-one').title === 'QA / TEST | One');
    check('the new wording is live', w.s >= 0, `${w.s} s`);

    // --- Real rename from the console ---
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => [...document.querySelectorAll('#filter-category option')].some((o) => o.value === 'qa-test-one'));
    await page.select('#filter-category', 'qa-test-one');
    await page.click('#rename-start');
    await page.waitForFunction(() => document.getElementById('rename-dialog').open);
    await page.$eval('#rename-name', (e) => { e.value = ''; });
    await page.type('#rename-name', 'QA Renamed & Moved');
    await page.waitForFunction(() => /qa-renamed-and-moved/.test(document.getElementById('rename-preview').textContent));
    await page.screenshot({ path: path.join(dir, 'rename-1-dialog.png') });
    await page.click('#rename-form button[type="submit"]');
    await page.waitForFunction(() => /Renaming/.test(document.getElementById('message').textContent));
    // Changes to the category are refused while its files move.
    const busy = await api('PATCH', '/photos/meta', tok, { category: 'qa-test-one', id: before[0].id, soldOut: true });
    check('changes are refused while the category moves', busy.status === 409 && /being renamed/.test(busy.text), `status ${busy.status}`);
    const second = await api('PUT', '/categories', tok, { folder: 'qa-test-one', name: 'Something else' });
    check('a second rename at the same time is refused', second.status === 409, second.text);
    await page.waitForFunction(() => /Renamed to "QA Renamed & Moved"/.test(document.getElementById('message').textContent), { timeout: 150000 });
    check('the console reports the rename and shows the new category', (await page.$eval('#filter-category', (s) => s.value)) === 'qa-renamed-and-moved');
    let c = await catalogue();
    const after = (catOf(c, 'qa-renamed-and-moved') || { photos: [] }).photos;
    check('the old category is gone and the new one has both photos', !catOf(c, 'qa-test-one') && after.length === 2);
    check('codes, upload times and details did not change', before.every((b) => { const a = after.find((x) => x.id === b.id); return a && a.code === b.code && a.uploadedAt === b.uploadedAt && a.name === b.name; }),
      JSON.stringify(after.map((a) => [a.code, a.uploadedAt, a.name])));
    check('the old link redirects', c.redirects && c.redirects['qa-test-one'] === 'qa-renamed-and-moved', JSON.stringify(c.redirects));
    const left = ['originals/', 'thumbs/', 'display/', 'share/', 'meta/'].flatMap((p) => listKeys(`${p}qa-test-one/`));
    check('no files are left in the old folder', left.length === 0, left.join(','));
    const page2 = await (await fetch(`${SITE}/cake/${before[0].code}/?v=${Date.now()}`)).text();
    let pageOk = /More QA Renamed &amp; Moved</.test(page2) && /href="\/#qa-renamed-and-moved"/.test(page2);
    for (let i = 0; i < 20 && !pageOk; i++) { await sleep(3000); const t = await (await fetch(`${SITE}/cake/${before[0].code}/?v=${Date.now()}`)).text(); pageOk = /More QA Renamed &amp; Moved</.test(t) && /href="\/#qa-renamed-and-moved"/.test(t); }
    check('the cake page keeps its address and points to the new category', pageOk);

    const pub = await browser.newPage();
    await pub.goto(`${SITE}/?v=${Date.now()}#qa-test-one`, { waitUntil: 'domcontentloaded' });
    await pub.waitForFunction(() => !document.getElementById('category-view').hidden, { timeout: 30000 }).catch(() => {});
    const red = await pub.evaluate(() => ({ hash: location.hash, title: document.getElementById('category-title').textContent }));
    check('opening the old link shows the renamed category', red.hash === '#qa-renamed-and-moved' && red.title === 'QA Renamed & Moved', JSON.stringify(red));
    await pub.close();

    // --- Merge ---
    ids[await uploadVia(tok, 'qa-merge-target', files[2])] = null;
    w = await waitCat((c2) => catOf(c2, 'qa-merge-target'));
    await api('PUT', '/categories', tok, { folder: 'qa-merge-target', name: 'QA Merge Target' });
    await waitCat((c2) => catOf(c2, 'qa-merge-target') && catOf(c2, 'qa-merge-target').title === 'QA Merge Target');
    await page.bringToFront();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => [...document.querySelectorAll('#filter-category option')].some((o) => o.value === 'qa-renamed-and-moved'));
    await page.select('#filter-category', 'qa-renamed-and-moved');
    await page.click('#rename-start');
    await page.waitForFunction(() => document.getElementById('rename-dialog').open);
    await page.$eval('#rename-name', (e) => { e.value = ''; });
    await page.type('#rename-name', 'QA Merge Target');
    await page.waitForFunction(() => /already exists with 1 photo/.test(document.getElementById('rename-preview').textContent));
    check('the preview warns that the name belongs to another category', true);
    let dialogText = '';
    page.once('dialog', (d) => { dialogText = d.message(); d.accept(); });
    await page.click('#rename-form button[type="submit"]');
    await page.waitForFunction(() => /Renamed to "QA Merge Target"/.test(document.getElementById('message').textContent), { timeout: 150000 });
    check('merging asks first and names both counts', /already has 1 photo/.test(dialogText) && /Merge the 2 photos/.test(dialogText), dialogText.replace(/\n/g, ' '));
    c = await catalogue();
    const merged = (catOf(c, 'qa-merge-target') || { photos: [] }).photos;
    check('the target now holds all 3 photos, codes unchanged', merged.length === 3 && before.every((b) => merged.find((m) => m.id === b.id && m.code === b.code)));
    check('both old links now lead to the merged category', c.redirects['qa-test-one'] === 'qa-merge-target' && c.redirects['qa-renamed-and-moved'] === 'qa-merge-target', JSON.stringify(c.redirects));
    check('no JavaScript or CSP errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'rename-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    // Delete the test photos in whichever test category they ended up.
    let removed = 0;
    for (const folder of ['qa-test-one', 'qa-renamed-and-moved', 'qa-merge-target']) {
      const { photos } = (await api('GET', `/photos?category=${folder}`, tok)).body || { photos: [] };
      for (const p of photos) { await api('DELETE', '/photos', tok, { category: folder, id: p.id }); removed += 1; }
    }
    results.push(`INFO  test photos deleted: ${removed}`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((x) => x.startsWith('PASS')).length} passed, ${results.filter((x) => x.startsWith('FAIL')).length} failed`);
})();
