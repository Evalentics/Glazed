// Checks the description boxes: 4 lines, 1000-character limit and the counter. Nothing is saved.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');
const [email, password] = process.argv.slice(2);
const dir = path.join(os.tmpdir(), 'glazed-e2e');
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  (' + d + ')' : ''}`);

// A tiny valid PNG for the upload card (never uploaded).
const file = path.join(dir, 'desc-test.png');
(() => {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((10 * 3 + 1) * 10, 0x99);
  for (let y = 0; y < 10; y++) raw[y * 31] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(10, 0); ihdr.writeUInt32BE(10, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
})();

(async () => {
  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-d-' + Date.now()) });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1100, height: 1000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto('https://raasabake.com/admin/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', email);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => document.querySelectorAll('#photo-list li').length >= 1);

    // Upload card (staged only)
    await (await page.$('#file-input')).uploadFile(file);
    await page.waitForSelector('#upload-list textarea');
    const card = await page.$eval('#upload-list textarea', (t) => ({ rows: t.rows, max: t.maxLength, count: t.nextElementSibling.textContent }));
    check('upload card description is 4 lines with a 1000 limit', card.rows === 4 && card.max === 1000, JSON.stringify(card));
    check('upload card shows the counter', card.count === '0 / 1000', card.count);
    await page.type('#upload-list textarea', 'Rich chocolate');
    check('counter updates while typing', (await page.$eval('#upload-list .char-count', (c) => c.textContent)) === '14 / 1000');
    await page.$eval('#upload-list textarea', (t) => { t.value = 'x'.repeat(950); t.dispatchEvent(new Event('input')); });
    check('counter warns near the limit', await page.$eval('#upload-list .char-count', (c) => c.classList.contains('near') && c.textContent === '950 / 1000'));
    await page.click('#upload-list textarea');
    await page.keyboard.type('y'.repeat(80));
    check('the box stops at 1000 characters', (await page.$eval('#upload-list textarea', (t) => t.value.length)) === 1000);
    await page.screenshot({ path: path.join(dir, 'desc-1-upload.png') });
    await page.click('#upload-clear');

    // Edit details form (opened and cancelled)
    await page.click('#photo-list li .button.secondary');
    await page.waitForFunction(() => document.getElementById('details-dialog').open);
    const form = await page.$eval('#d-description', (t) => ({ rows: t.rows, max: t.maxLength, len: t.value.length, count: document.getElementById('d-description-count').textContent }));
    check('edit form description is 4 lines with a 1000 limit', form.rows === 4 && form.max === 1000, JSON.stringify(form));
    check('edit form counter matches the existing text', form.count === `${form.len} / 1000`, form.count);
    await page.screenshot({ path: path.join(dir, 'desc-2-edit.png') });
    await page.click('#details-cancel');
    check('no JavaScript errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    results.push(`FAIL  stopped: ${e.message}`);
  }
  await browser.close();
  console.log(results.join('\n'));
})();
