// Live test of parent categories and subcategories (FR-46 to FR-48): creating a parent, uploading
// into a subcategory, the parent page, nesting, renaming and removing a parent, and moving a
// subcategory to another parent. Not part of the product.
// Usage: node subcategories.js <adminEmail> <password>
// Cleans up its photos, and its names, parents and redirects in data/categories.json. Uses 3 cake codes.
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
const SEP = '\u203a';
const dir = path.join(os.tmpdir(), 'glazed-e2e');
fs.mkdirSync(dir, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aws = (args) => execFileSync('aws', [...args, ...AWS], { shell: false }).toString();

// Writes a small PNG of one colour, so each test photo is different.
function png(file, shade) {
  const w = 600, h = 450;
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = shade; raw[o + 1] = 100 + (y * 80) / h; raw[o + 2] = 140; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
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
// Uploads one file into a category through the API. Returns the photo id.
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
// Polls catalogue.json until test(c) is true. Returns { c, s } with s = seconds, or -1 on timeout.
async function waitCat(test, ms = 150000) {
  const start = Date.now();
  let c;
  while (Date.now() - start < ms) { c = await catalogue(); if (test(c)) return { c, s: Math.round((Date.now() - start) / 1000) }; await sleep(2500); }
  return { c, s: -1 };
}
// Waits until no category change is running.
async function waitIdle(tok, ms = 180000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const r = await api('GET', '/categories', tok); if (r.status === 200 && !r.body.renaming) return true; await sleep(3000); }
  return false;
}
const catOf = (c, name) => c.categories.find((x) => x.name === name);
const parentIn = (c, name) => (c.parents || []).find((p) => p.name === name);
const codesOf = (c, name) => (catOf(c, name) || { photos: [] }).photos.map((p) => p.code);
// Fetches a cake page until test(html) is true. Returns whether it became true.
async function waitPage(code, test, tries = 25) {
  for (let i = 0; i < tries; i++) { const t = await (await fetch(`${SITE}/cake/${code}/?v=${Date.now()}`)).text(); if (test(t)) return true; await sleep(3000); }
  return false;
}

(async () => {
  const tok = await token();
  const files = ['k', 'a', 'n'].map((n, i) => { const f = path.join(dir, `qa-sub-${n}.png`); png(f, 60 + i * 70); return f; });

  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-s-' + Date.now()) });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 1000 });
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { const t = m.text(); if (!/kaspersky/.test(t) && (/Content Security Policy/.test(t) || (m.type() === 'error' && !/40[1349]|Failed to load resource/.test(t)))) errors.push(t); });
  };
  watch(page);
  // Opens the public site at a hash in a new tab and returns the tab.
  const openPublic = async (hash) => {
    const pub = await browser.newPage();
    watch(pub);
    await pub.goto(`${SITE}/?v=${Date.now()}#${hash}`, { waitUntil: 'domcontentloaded' });
    await pub.waitForFunction(() => document.querySelector('#category-list .card') || !document.getElementById('parent-view').hidden || !document.getElementById('category-view').hidden);
    return pub;
  };

  try {
    // --- Create a parent in the Categories tab ---
    await page.goto(`${SITE}/admin/#categories`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('tab-categories').hidden);
    check('the Categories tab opens for an admin', true);
    await page.type('#parent-new-name', 'QA Birthday');
    await page.waitForFunction(() => /qa-birthday/.test(document.getElementById('parent-new-preview').textContent));
    await page.click('#parent-form button[type="submit"]');
    await page.waitForFunction(() => /Parent category created/.test(document.getElementById('message').textContent));
    await page.waitForFunction(() => [...document.querySelectorAll('.tree-parent h3')].some((h) => h.textContent.startsWith('QA Birthday')));
    check('a new parent shows in the tree with no subcategories yet', /No subcategories yet/.test(await page.$eval('#category-tree', (e) => e.textContent)));
    let r = await api('POST', '/parents', tok, { name: 'QA Birthday' });
    check('a second parent with the same name is refused', r.status === 409, r.text);

    // --- Upload into a new subcategory under it, from the console ---
    await page.evaluate(() => { location.hash = 'photos'; });
    await page.waitForFunction(() => !document.getElementById('tab-photos').hidden);
    await page.click('input[name="category-mode"][value="new"]');
    await page.select('#new-parent', 'qa-birthday');
    await page.type('#new-category', 'Kids');
    await page.waitForFunction(() => /qa-birthday-kids/.test(document.getElementById('new-category-preview').textContent));
    check('the link preview includes the parent', true, await page.$eval('#new-category-preview', (e) => e.textContent));
    await (await page.$('#file-input')).uploadFile(files[0]);
    await page.waitForSelector('#upload-list li.staged [id$="-name"]');
    await page.click('#upload-start');
    await page.waitForFunction(() => /now on the website/.test(document.getElementById('message').textContent), { timeout: 150000 });

    // A second subcategory, through the API, named after its first upload like the console does.
    await uploadVia(tok, 'qa-birthday-adults', files[1]);
    await waitCat((c) => catOf(c, 'qa-birthday-adults'));
    r = await api('PUT', '/categories', tok, { folder: 'qa-birthday-adults', name: 'Adults', parent: 'qa-birthday' });
    check('naming a subcategory in its own folder saves at once', r.status === 200, r.text);
    let w = await waitCat((c) => { const p = parentIn(c, 'qa-birthday'); return p && p.children.length === 2; });
    let c = w.c;
    const p1 = parentIn(c, 'qa-birthday');
    check('the catalogue lists the parent with both subcategories, alphabetical', p1 && p1.title === 'QA Birthday' && p1.children.join() === 'qa-birthday-adults,qa-birthday-kids' && p1.count === 2, JSON.stringify(p1));
    check('each subcategory names its parent', catOf(c, 'qa-birthday-kids').parent === 'qa-birthday' && catOf(c, 'qa-birthday-adults').parent === 'qa-birthday');
    const kidsCode = codesOf(c, 'qa-birthday-kids')[0];
    const adultsCode = codesOf(c, 'qa-birthday-adults')[0];
    check('both photos have codes', /^RB-\d+$/.test(kidsCode) && /^RB-\d+$/.test(adultsCode), `${kidsCode}, ${adultsCode}`);

    // --- Public site ---
    let pub = await openPublic('');
    const home = await pub.$$eval('#category-list .card h2', (hs) => hs.map((h) => h.textContent));
    check('the home page shows the parent, not its subcategories', home.includes('QA Birthday') && !home.includes('Kids') && !home.includes('Adults'), home.join(' | '));
    check('home cards are alphabetical', home.join('|') === [...home].sort((a, b) => a.localeCompare(b)).join('|'));
    await pub.goto(`${SITE}/?v=${Date.now()}#qa-birthday`, { waitUntil: 'domcontentloaded' });
    await pub.waitForFunction(() => !document.getElementById('parent-view').hidden);
    const subs = await pub.$$eval('#subcategory-list .card h2', (hs) => hs.map((h) => h.textContent));
    check('the parent page shows subcategory cards alphabetically', subs.join('|') === 'Adults|Kids', subs.join(' | '));
    check('the parent page title', (await pub.$eval('#parent-title', (e) => e.textContent)) === 'QA Birthday');
    await pub.screenshot({ path: path.join(dir, 'sub-1-parent.png') });
    await pub.click('#subcategory-list a[href="#qa-birthday-kids"]');
    await pub.waitForFunction(() => !document.getElementById('category-view').hidden);
    const back = await pub.$eval('#category-back', (a) => ({ href: a.getAttribute('href'), text: a.textContent }));
    check('a subcategory links back to its parent', back.href === '#qa-birthday' && back.text.includes('QA Birthday'), JSON.stringify(back));
    await pub.close();
    check('the cake page shows "Parent › Child"', await waitPage(kidsCode, (t) => t.includes(`QA Birthday ${SEP} Kids`)));

    // --- Nest a top-level category from the Categories tab ---
    await uploadVia(tok, 'qa-nest', files[2]);
    await waitCat((x) => catOf(x, 'qa-nest'));
    await api('PUT', '/categories', tok, { folder: 'qa-nest', name: 'QA Nest' });
    c = (await waitCat((x) => catOf(x, 'qa-nest') && catOf(x, 'qa-nest').title === 'QA Nest')).c;
    const nestCode = codesOf(c, 'qa-nest')[0];
    await page.bringToFront();
    await page.evaluate(() => { location.hash = 'categories'; });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[aria-label="Make QA Nest a parent category"]');
    await page.click('button[aria-label="Make QA Nest a parent category"]');
    await page.waitForFunction(() => document.getElementById('name-dialog').open);
    check('the nest dialog suggests "Classic"', (await page.$eval('#name-input', (e) => e.value)) === 'Classic');
    await page.click('#name-form button[type="submit"]');
    await page.waitForFunction(() => /"QA Nest" is now a parent category/.test(document.getElementById('message').textContent), { timeout: 180000 });
    c = (await waitCat((x) => parentIn(x, 'qa-nest'))).c;
    check('nesting makes a parent with the same link and one subcategory', parentIn(c, 'qa-nest') && parentIn(c, 'qa-nest').children.join() === 'qa-nest-classic' && !catOf(c, 'qa-nest'), JSON.stringify(parentIn(c, 'qa-nest')));
    check('the nested photo keeps its code', codesOf(c, 'qa-nest-classic')[0] === nestCode, `${nestCode} -> ${codesOf(c, 'qa-nest-classic')}`);
    pub = await openPublic('qa-nest');
    check('the old category link now opens the parent page', !(await pub.$eval('#parent-view', (e) => e.hidden)));
    await pub.close();
    r = await api('POST', '/categories/nest', tok, { folder: 'qa-nest-classic', child: 'Deeper' });
    check('a subcategory cannot be nested again (2 levels only)', r.status === 409, r.text);
    r = await api('PUT', '/categories', tok, { folder: 'qa-birthday-kids', name: 'QA Nest', parent: null });
    check('a category cannot take a parent\'s name', r.status === 409, r.text);

    // --- Rename a parent: its subcategories move, codes stay, old links redirect ---
    r = await api('PUT', '/parents', tok, { link: 'qa-birthday', name: 'QA Celebration' });
    check('renaming a parent with photos queues a move (202)', r.status === 202 && r.body.link === 'qa-celebration' && r.body.photos === 2, r.text);
    const busy = await api('PUT', '/categories', tok, { folder: 'qa-nest-classic', name: 'Other' });
    check('other category changes wait while it moves', busy.status === 409, `status ${busy.status}`);
    check('the move finishes', await waitIdle(tok));
    c = (await waitCat((x) => parentIn(x, 'qa-celebration'))).c;
    const p2 = parentIn(c, 'qa-celebration');
    check('the renamed parent holds both subcategories in new folders', p2 && p2.children.join() === 'qa-celebration-adults,qa-celebration-kids' && !parentIn(c, 'qa-birthday'), JSON.stringify(p2));
    check('codes did not change', codesOf(c, 'qa-celebration-kids')[0] === kidsCode && codesOf(c, 'qa-celebration-adults')[0] === adultsCode);
    check('old parent and subcategory links redirect', c.redirects['qa-birthday'] === 'qa-celebration' && c.redirects['qa-birthday-kids'] === 'qa-celebration-kids', JSON.stringify(c.redirects));
    pub = await openPublic('qa-birthday-kids');
    const red = await pub.evaluate(() => ({ hash: location.hash, title: document.getElementById('category-title').textContent }));
    check('an old subcategory link opens the moved subcategory', red.hash === '#qa-celebration-kids' && red.title === 'Kids', JSON.stringify(red));
    await pub.close();
    check('the cake page follows the parent rename', await waitPage(kidsCode, (t) => t.includes(`QA Celebration ${SEP} Kids`) && t.includes('href="/#qa-celebration-kids"')));

    // --- Move a subcategory to another parent ---
    r = await api('PUT', '/categories', tok, { folder: 'qa-celebration-adults', name: 'Adults', parent: 'qa-nest' });
    check('moving a subcategory to another parent queues a move', r.status === 202 && r.body.folder === 'qa-nest-adults', r.text);
    check('the move finishes', await waitIdle(tok));
    c = (await waitCat((x) => parentIn(x, 'qa-nest') && parentIn(x, 'qa-nest').children.length === 2)).c;
    check('the other parent now lists it, alphabetical', parentIn(c, 'qa-nest').children.join() === 'qa-nest-adults,qa-nest-classic' && codesOf(c, 'qa-nest-adults')[0] === adultsCode, JSON.stringify(parentIn(c, 'qa-nest')));

    // --- Remove a parent: no photos deleted, subcategories become top-level ---
    await page.bringToFront();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[aria-label="Remove parent QA Celebration"]');
    let confirmText = '';
    page.once('dialog', (d) => { confirmText = d.message(); d.accept(); });
    await page.click('button[aria-label="Remove parent QA Celebration"]');
    await page.waitForFunction(() => /Parent category removed/.test(document.getElementById('message').textContent), { timeout: 180000 });
    check('removing a parent asks first and says no photos are deleted', /No photos are deleted/.test(confirmText), confirmText.replace(/\n/g, ' '));
    c = (await waitCat((x) => !parentIn(x, 'qa-celebration') && catOf(x, 'qa-celebration-kids') && !catOf(x, 'qa-celebration-kids').parent)).c;
    const kids = catOf(c, 'qa-celebration-kids');
    check('its subcategory is now top-level as "Parent / Child" with its code', kids && kids.title === 'QA Celebration / Kids' && kids.photos[0].code === kidsCode, kids && kids.title);
    await page.screenshot({ path: path.join(dir, 'sub-2-tree.png'), fullPage: true });
    check('no JavaScript or CSP errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'sub-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    // Delete the test photos wherever they ended up, then the qa- entries in data/categories.json.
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
