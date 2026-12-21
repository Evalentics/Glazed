// Checks the Share button's copy fallback on a browser without a share menu. Not part of the product.
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');
(async () => {
  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-share-' + Date.now()),
  });
  await browser.defaultBrowserContext().overridePermissions('https://raasabake.com', ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const results = [];
  for (const where of ['lightbox', 'cake page']) {
    const page = await browser.newPage();
    page.setDefaultTimeout(60000);
    // Like Firefox on a computer: no navigator.share.
    await page.evaluateOnNewDocument(() => { delete Navigator.prototype.share; });
    if (where === 'lightbox') {
      await page.goto('https://raasabake.com/#wedding-cake', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#photo-grid .thumb');
      page.on('console', (m) => console.log('console:', m.type(), m.text().slice(0, 200)));
      page.on('pageerror', (e) => console.log('pageerror:', e.message));
      await page.click('#photo-grid .thumb');
      await new Promise((r) => setTimeout(r, 1500));
      console.log('debug', JSON.stringify(await page.evaluate(() => ({ open: document.getElementById('lightbox').open, caption: document.getElementById('lightbox-caption').innerHTML.slice(0, 400), order: typeof window.GlazedOrder }))));
      await page.waitForSelector('.lightbox-actions .button.secondary', { timeout: 5000 });
      await page.click('.lightbox-actions .button.secondary');
    } else {
      await page.goto('https://raasabake.com/cake/RB-0002/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.getElementById('order').hidden);
      await page.click('#share');
    }
    await new Promise((r) => setTimeout(r, 800));
    const msg = await page.evaluate(() => (document.querySelector('.share-status') || document.getElementById('share-status')).textContent);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    const ok = /Link copied/.test(msg) && clip === 'https://raasabake.com/cake/RB-0002/';
    results.push(`${ok ? 'PASS' : 'FAIL'}  ${where}: Share copies the link without a share menu  (${msg} | ${clip})`);
    await page.close();
  }
  await browser.close();
  console.log(results.join('\n'));
})();
