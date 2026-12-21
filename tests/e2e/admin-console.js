// Live end-to-end test of the admin console in a real Chrome. Not part of the product.
// Usage: node e2e.js <adminEmail> <tempPassword> <newPassword> <noGroupEmail> <noGroupPassword>
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');

const [adminEmail, tempPw, newPw, noGroupEmail, noGroupPw] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const CATEGORY = 'zz-e2etest';
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const shotDir = path.join(os.tmpdir(), 'glazed-e2e');
fs.mkdirSync(shotDir, { recursive: true });

// Writes a valid PNG with a gradient so the catalogue builder can resize it.
function png(file, w, h) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 196; raw[o + 1] = 154 - (y * 80) / h; raw[o + 2] = 82 + (x * 100) / w; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const files = {
  good1: path.join(shotDir, 'e2e-cake-one.png'),
  good2: path.join(shotDir, 'e2e-cake-two.png'),
  big: path.join(shotDir, 'too-big.jpg'),
  text: path.join(shotDir, 'notes.txt'),
};
png(files.good1, 1200, 900);
png(files.good2, 900, 1200);
fs.writeFileSync(files.big, Buffer.alloc(11 * 1024 * 1024, 7));
fs.writeFileSync(files.text, 'not a photo');

const textOf = (page, sel) => page.$eval(sel, (el) => el.textContent.trim()).catch(() => '');
const visible = (page, sel) => page.$eval(sel, (el) => !el.hidden && !el.closest('[hidden]')).catch(() => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true,
    userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()),
    args: ['--no-first-run', '--disable-extensions'],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1100, height: 900 });
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  const csp = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });

  try {
    // Public site renders under the real CSP
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#category-list .card');
    const cards = await page.$$eval('#category-list .card', (els) => els.length);
    check('public home page renders categories from catalogue.json', cards >= 1, `${cards} card(s)`);
    await page.screenshot({ path: path.join(shotDir, '1-public.png') });

    // Admin: sign-in form
    await page.goto(SITE + '/admin/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    check('admin page shows the sign-in form', await visible(page, '#sign-in-view'));

    // Wrong password
    await page.type('#email', adminEmail);
    await page.type('#password', 'WrongPassword123');
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('message').hidden, { timeout: 15000 });
    check('wrong password shows an error', /Incorrect email or password/.test(await textOf(page, '#message')), await textOf(page, '#message'));

    // First sign-in with the temporary password must ask for a new one (FR-10)
    await page.$eval('#password', (el) => { el.value = ''; });
    await page.type('#password', tempPw);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('new-password-view').hidden, { timeout: 15000 });
    check('temporary password forces a password change', true);

    await page.type('#new-password', 'short1A');
    await page.type('#new-password-again', 'short1A');
    await page.click('#new-password-form button');
    check('weak new password is refused in the browser', /at least 12 characters/.test(await textOf(page, '#message')));
    await page.$eval('#new-password', (el) => { el.value = ''; });
    await page.$eval('#new-password-again', (el) => { el.value = ''; });
    await page.type('#new-password', newPw);
    await page.type('#new-password-again', newPw);
    await page.click('#new-password-form button');
    await page.waitForFunction(() => !document.getElementById('console-view').hidden, { timeout: 20000 });
    check('after the change the console opens', true, await textOf(page, '#account-email'));
    await page.screenshot({ path: path.join(shotDir, '2-console.png') });

    // Session survives a reload
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !document.getElementById('console-view').hidden, { timeout: 15000 });
    check('session is kept after a page reload', true);

    // New category, upload two good files and two bad ones
    await page.click('input[name="category-mode"][value="new"]');
    await page.type('#new-category', CATEGORY);
    const input = await page.$('#file-input');
    const startUpload = Date.now();
    await input.uploadFile(files.good1, files.good2, files.big, files.text);
    await page.waitForFunction(() => document.querySelectorAll('#upload-list li.done, #upload-list li.error').length >= 4, { timeout: 60000 });
    const rows = await page.$$eval('#upload-list li', (els) => els.map((li) => ({ cls: li.className, text: li.textContent })));
    const byName = (n) => rows.find((r) => r.text.includes(n)) || { cls: '', text: '' };
    check('oversized file is rejected in the browser', byName('too-big.jpg').cls === 'error' && /Too large/.test(byName('too-big.jpg').text), byName('too-big.jpg').text);
    check('non-image file is rejected in the browser', byName('notes.txt').cls === 'error' && /only JPEG, PNG and WebP/.test(byName('notes.txt').text), byName('notes.txt').text);
    check('good files upload with progress to 100%', byName('e2e-cake-one').cls === 'done' && byName('e2e-cake-two').cls === 'done');
    await page.screenshot({ path: path.join(shotDir, '3-uploaded.png') });

    // FR-24: the console sees the photos on the website within 30 seconds
    await page.waitForFunction(() => /now on the website/.test(document.getElementById('message').textContent), { timeout: 70000 });
    const seconds = Math.round((Date.now() - startUpload) / 1000);
    check('new photos appear on the website within 30 seconds of upload (FR-24)', seconds <= 30, `${seconds} s after the upload started`);
    await sleep(1500);
    const thumbs = await page.$$eval('#photo-list li img', (els) => els.filter((i) => i.complete && i.naturalWidth > 0).length);
    check('photo list shows thumbnails', thumbs >= 2, `${thumbs} loaded`);
    await page.screenshot({ path: path.join(shotDir, '4-list.png') });

    // The new category shows on the public site
    const pub = await browser.newPage();
    await pub.goto(`${SITE}/#${CATEGORY}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pub.waitForSelector('#photo-grid .thumb img', { timeout: 15000 }).catch(() => {});
    const pubThumbs = await pub.$$eval('#photo-grid .thumb img', (els) => els.length);
    check('new category is live on the public site', pubThumbs === 2, `${pubThumbs} photo(s)`);
    await pub.close();

    // Delete: cancel first, then confirm (FR-17)
    await page.select('#filter-category', CATEGORY);
    page.once('dialog', (d) => d.dismiss());
    await page.click('#photo-list li .button.danger');
    await sleep(800);
    check('cancelling the confirmation keeps the photo', (await page.$$('#photo-list li')).length === 2);

    // Only ever click Delete on a card that belongs to the test category, never on real photos.
    const testCards = () => page.$$eval('#photo-list li', (els) => els.filter((li) => /Zz e2etest/.test(li.textContent)).length);
    for (let i = 0; i < 2; i++) {
      let dialogText = '';
      page.once('dialog', (d) => { dialogText = d.message(); d.accept(); });
      const before = await testCards();
      const clicked = await page.$$eval('#photo-list li', (els) => {
        const card = els.find((li) => /Zz e2etest/.test(li.textContent));
        if (!card) return false;
        card.querySelector('.button.danger').click();
        return true;
      });
      if (!clicked) throw new Error('no test photo left to delete');
      await page.waitForFunction(
        (n) => [...document.querySelectorAll('#photo-list li')].filter((li) => /Zz e2etest/.test(li.textContent)).length < n,
        { timeout: 15000 }, before);
      if (i === 1) check('deleting the last photo warns that the category disappears', /category will disappear/.test(dialogText));
    }
    const options = await page.$$eval('#filter-category option', (o) => o.map((x) => x.value));
    check('both photos deleted and the category left the filter', (await testCards()) === 0 && !options.includes(CATEGORY));

    // Category disappears from the public site after the rebuild (FR-18)
    await sleep(45000);
    const cat = await (await fetch(`${SITE}/catalogue.json`, { cache: 'no-store' })).json();
    check('empty category is gone from catalogue.json', !cat.categories.some((c) => c.name === CATEGORY));

    // Sign out
    await page.click('#sign-out');
    check('sign out returns to the sign-in form', await visible(page, '#sign-in-view'));

    // Account without a group cannot use the console (FR-9)
    await page.type('#email', noGroupEmail);
    await page.$eval('#password', (el) => { el.value = ''; });
    await page.type('#password', noGroupPw);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => /does not have access/.test(document.getElementById('message').textContent), { timeout: 15000 });
    check('account without an admin group is refused', await visible(page, '#sign-in-view'));
    await page.screenshot({ path: path.join(shotDir, '5-no-access.png') });

    // Kaspersky antivirus on the test machine injects its own script into every page; the CSP blocking it is correct.
    const ours = (list) => list.filter((e) => !/kaspersky-labs\.com/.test(e));
    check('no Content-Security-Policy violations from the site', ours(csp).length === 0, ours(csp).slice(0, 2).join(' | '));
    const real = ours(consoleErrors).filter((e) => !/40[13]|Failed to load resource/.test(e));
    check('no JavaScript errors', real.length === 0, real.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(shotDir, 'error.png') }).catch(() => {});
  } finally {
    await browser.close();
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})();
