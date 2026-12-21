// Live test of cake codes, cake pages, Order on WhatsApp, Share and code search (FR-37 to FR-40).
// Not part of the product. Usage: node e2e-codes.js <adminEmail> <password>
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [adminEmail, password] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const CAT = 'zz-codetest';
const dir = path.join(os.tmpdir(), 'glazed-e2e');
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function png(file) {
  const w = 900, h = 700;
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 150; raw[o + 1] = 80 + (y * 90) / h; raw[o + 2] = 50 + (x * 60) / w; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
  });
}
const catalogue = async () => (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
const status = async (p) => (await fetch(`${SITE}${p}?x=${Date.now()}`, { redirect: 'manual', cache: 'no-store' })).status;

(async () => {
  const before = await catalogue();
  const existing = before.categories.flatMap((c) => c.photos.map((p) => p.code));
  check('existing photos have codes, oldest first', existing.includes('RB-0001') && existing.includes('RB-0002'), existing.join(','));
  const raw = await (await fetch(`${SITE}/cake/RB-0002/`)).text();
  check('cake page text is proper UTF-8 (₹ sign)', raw.includes('₹1,200'), raw.match(/cake-price">([^<]*)/)?.[1]);

  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()),
  });
  const ctx = browser.defaultBrowserContext();
  await ctx.overridePermissions(SITE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const errors = [];
  const csp = [];
  const watch = (pg) => {
    pg.setDefaultTimeout(60000);
    pg.on('console', (m) => {
      const t = m.text();
      if (/kaspersky-labs/.test(t)) return;
      if (/Content Security Policy/i.test(t)) csp.push(t);
      else if (m.type() === 'error' && !/40[134]|Failed to load resource/.test(t)) errors.push(t);
    });
    pg.on('pageerror', (e) => errors.push(e.message));
  };
  const page = await browser.newPage();
  watch(page);
  await page.setViewport({ width: 1200, height: 1000 });

  let newCode = '';
  let newId = '';
  try {
    // --- Public lightbox ---
    await page.goto(`${SITE}/#wedding-cake`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#photo-grid .thumb');
    check('grid shows the code under the thumbnail', (await page.$eval('#photo-grid', (g) => g.textContent)).includes('RB-0002'));
    await page.click('#photo-grid .thumb');
    await page.waitForSelector('.lightbox-actions .order-button');
    const box = await page.evaluate(() => ({
      code: document.querySelector('.lightbox-code')?.textContent,
      href: document.querySelector('.lightbox-actions .order-button').href,
      target: document.querySelector('.lightbox-actions .order-button').target,
    }));
    const msg = decodeURIComponent(box.href.split('?text=')[1] || '');
    check('lightbox shows the code', box.code === 'Code: RB-0002', box.code);
    check('order link goes to the shop number', box.href.startsWith('https://wa.me/919356226488?text=') && box.target === '_blank', box.href.slice(0, 45));
    check('order message names the cake, code and page, without the price',
      msg === "Hi Raasa Bake, I'd like to order this cake:\nChocolate Truffle (RB-0002)\nhttps://raasabake.com/cake/RB-0002/" && !/₹|1,200/.test(msg), JSON.stringify(msg));
    await page.click('.lightbox-actions .button.secondary');
    await sleep(800);
    const shared = await page.$eval('.lightbox-actions .share-status', (e) => e.textContent);
    const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    check('Share copies the cake link when there is no share menu', /Link copied/.test(shared) && clip === 'https://raasabake.com/cake/RB-0002/', `${shared} | ${clip}`);
    check('round lightbox buttons kept their style; Share is a normal button',
      await page.evaluate(() => getComputedStyle(document.getElementById('lightbox-close')).position === 'absolute' && getComputedStyle(document.querySelector('.lightbox-actions .button.secondary')).position !== 'absolute'));
    await page.screenshot({ path: path.join(dir, 'codes-1-lightbox.png') });

    // --- Cake page ---
    const cake = await browser.newPage();
    watch(cake);
    await cake.setViewport({ width: 1200, height: 900 });
    await cake.goto(`${SITE}/cake/RB-0002`, { waitUntil: 'domcontentloaded' });
    await cake.waitForFunction(() => !document.getElementById('order').hidden);
    const cp = await cake.evaluate(() => ({
      url: location.href,
      h1: document.querySelector('h1').textContent,
      bg: getComputedStyle(document.documentElement).getPropertyValue('--color-background').trim(),
      logo: document.querySelector('.site-header .brand img')?.getAttribute('src'),
      href: document.getElementById('order').href,
      back: document.querySelector('.back-link').getAttribute('href'),
      img: document.querySelector('.cake-photo').naturalWidth,
    }));
    check('/cake/RB-0002 redirects to the page with a slash', cp.url === `${SITE}/cake/RB-0002/`, cp.url);
    check('cake page shows the cake with the shop branding', cp.h1 === 'Chocolate Truffle' && cp.bg === '#faf4ec' && cp.logo === '/branding/logo.webp' && cp.img > 0, JSON.stringify(cp));
    check('cake page order button has the same message', decodeURIComponent(cp.href.split('?text=')[1] || '') === msg);
    check('cake page links back to its category', cp.back === '/#wedding-cake');
    await cake.screenshot({ path: path.join(dir, 'codes-2-cakepage.png') });
    await cake.setViewport({ width: 390, height: 844 });
    await cake.screenshot({ path: path.join(dir, 'codes-3-cakepage-mobile.png'), fullPage: true });
    await cake.close();

    // --- Admin: code on cards, search, new upload gets the next code ---
    await page.goto(`${SITE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length >= 2);
    check('photo cards show their codes', /RB-0001/.test(await page.$eval('#photo-list', (l) => l.textContent)) && /RB-0002/.test(await page.$eval('#photo-list', (l) => l.textContent)));
    await page.type('#photo-search', '0002');
    const found = await page.$$eval('#photo-list li', (els) => els.map((li) => li.textContent));
    check('search by code finds exactly that photo', found.length === 1 && /Chocolate Truffle/.test(found[0]), `${found.length} found`);
    await page.$eval('#photo-search', (e) => { e.value = 'truffle'; e.dispatchEvent(new Event('input')); });
    check('search by name works too', (await page.$$('#photo-list li')).length === 1);
    await page.$eval('#photo-search', (e) => { e.value = 'RB-9999'; e.dispatchEvent(new Event('input')); });
    check('no match says so', /No photo matches/.test(await page.$eval('#photos-empty', (e) => (e.hidden ? '' : e.textContent))));
    await page.$eval('#photo-search', (e) => { e.value = ''; e.dispatchEvent(new Event('input')); });

    const file = path.join(dir, 'code-test.png');
    png(file);
    await page.click('input[name="category-mode"][value="new"]');
    await page.type('#new-category', CAT);
    await (await page.$('#file-input')).uploadFile(file);
    await page.waitForSelector('#upload-list li.staged [id$="-name"]');
    await page.type('#upload-list li.staged [id$="-name"]', 'Code test cake');
    await page.click('#upload-start');
    await page.waitForFunction(() => /Live on the website as [A-Z]+-\d+/.test(document.getElementById('upload-list').textContent), { timeout: 90000 });
    newCode = (await page.$eval('#upload-list', (e) => e.textContent)).match(/Live on the website as ([A-Z]+-\d+)/)[1];
    check('a new upload gets the next code and the console shows it', newCode === 'RB-0003', newCode);
    const cat = await catalogue();
    newId = (cat.categories.find((c) => c.name === CAT)?.photos[0] || {}).id;
    check('its cake page exists', (await status(`/cake/${newCode}/`)) === 200);

    // --- Delete: page removed, code not reused ---
    const t = await token();
    await fetch(`${API}/photos`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ category: CAT, id: newId }) });
    let gone = 0;
    for (let i = 0; i < 45 && gone !== 403; i++) { await sleep(2000); gone = await status(`/cake/${newCode}/`); }
    check('deleting the photo removes its cake page', gone === 403, `status ${gone}`);
    const share = await status(`/share/${CAT}/${newId}.jpg`);
    check('and its share image', share === 403, `status ${share}`);
    check('no Content-Security-Policy violations', csp.length === 0, csp.slice(0, 2).join(' | '));
    check('no JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'codes-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    // Remove anything left in the test category.
    try {
      const t = await token();
      const { photos } = await (await fetch(`${API}/photos?category=${CAT}`, { headers: { Authorization: `Bearer ${t}` } })).json();
      for (const p of photos) await fetch(`${API}/photos`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ category: CAT, id: p.id }) });
      results.push(`INFO  leftover test photos deleted: ${photos.length}`);
    } catch (e) { results.push(`INFO  cleanup failed: ${e.message}`); }
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})();
