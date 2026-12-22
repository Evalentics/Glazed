// Live check of search engine support (FR-55 to FR-57): the home page keeps its search title after
// its scripts run, cake pages carry Product data only when they have a price, WhatsApp messages still
// use the business name, and there are no CSP or script errors. Not part of the product.
// Usage: node seo.js (no sign-in needed; reads only). The expected title is Raasa Bake's.
const path = require('path');
const os = require('os');
const puppeteer = require('puppeteer-core');
const SITE = 'https://raasabake.com';
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
(async () => {
  const out = [];
  const check = (n, ok, d = '') => out.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
  const cat = await (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`)).json();
  const photos = cat.categories.flatMap((c) => c.photos);
  const priced = photos.find((p) => typeof p.price === 'number');
  const plain = photos.find((p) => typeof p.price !== 'number');
  if (priced) {
    const ld = ldOf(await (await fetch(`${SITE}/cake/${priced.code}/?x=${Date.now()}`)).text());
    check('a cake with a price has Product data', ld[0] && ld[0]['@type'] === 'Product' && ld[0].offers.price === priced.price, `${priced.code} ${JSON.stringify(ld[0] && ld[0].offers)}`);
  } else check('a cake with a price has Product data', false, 'no priced cake on the site');
  if (plain) check('a cake without a price has none', ldOf(await (await fetch(`${SITE}/cake/${plain.code}/?x=${Date.now()}`)).text()).length === 0, plain.code);
  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-seo-' + Date.now()) });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { const t = m.text(); if (/Content Security Policy/.test(t) || (m.type() === 'error' && !/Failed to load resource/.test(t))) errors.push(t); });
  await page.goto(`${SITE}/?x=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2500));
  check('home keeps the search title after scripts run', (await page.title()) === 'Raasa Bake | Custom Cakes & Desserts in Pune', await page.title());
  check('home shows category cards', (await page.$$('#category-list .card')).length > 0);
  const first = await page.$eval('#category-list .card', (a) => a.getAttribute('href'));
  await page.goto(`${SITE}/?x=${Date.now()}${first}`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2500));
  await page.goto(`${SITE}/?x=${Date.now()}#`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2500));
  check('the title is the search title again on the home view', (await page.title()) === 'Raasa Bake | Custom Cakes & Desserts in Pune');
  if (priced) {
    await page.goto(`${SITE}/cake/${priced.code}/?x=${Date.now()}`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 2500));
    const order = await page.$eval('#order', (a) => a.href);
    check('the WhatsApp order message still uses the business name', decodeURIComponent(order).includes('Hi Raasa Bake'), decodeURIComponent(order).slice(0, 90));
  }
  check('no JavaScript or CSP errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})();
