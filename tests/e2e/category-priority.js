// Live test of category priority (FR-53, FR-54): the Priority dialog, the home page order list,
// the public home page and parent page, fixed and yearly periods, validation, and priorities kept
// through a rename and a parent removal. Not part of the product.
// Usage: node category-priority.js <adminEmail> <password>
// Needs site/priority.js and scripts/lib/zipwriter.js (set GLAZED_REPO to the repo when the script
// is copied elsewhere). Cleans up its photos and its entries in data/categories.json. Uses 5 codes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');
const repo = process.env.GLAZED_REPO || path.join(__dirname, '..', '..');
const { cakePng } = require(path.join(repo, 'scripts', 'lib', 'zipwriter'));
const prio = require(path.join(repo, 'site', 'priority'));

const [adminEmail, password] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const BUCKET = 'glazed-raasa-bake-897768184156';
const AWS = ['--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1'];
const dir = path.join(os.tmpdir(), 'glazed-e2e-prio');
fs.mkdirSync(dir, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aws = (args) => execFileSync('aws', [...args, ...AWS], { shell: false }).toString();

// Signs in through Cognito and returns an ID token.
function token() {
  return new Promise((resolve, reject) => {
    const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
    new CognitoUser({ Username: adminEmail, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: adminEmail, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
  });
}
// Calls the admin API. Returns { status, body, text }.
async function api(tok, method, p, body) {
  const res = await fetch(API + p, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
// Uploads one generated photo into a category and names the category.
async function seed(tok, folder, name, parent, shade) {
  const bytes = cakePng(400, 300, [shade, 120, 140]);
  const link = await api(tok, 'POST', '/upload-url', { category: folder, contentType: 'image/png', fileSize: bytes.length });
  const form = new FormData();
  for (const [k, v] of Object.entries(link.body.fields)) form.append(k, v);
  form.append('file', new Blob([bytes]));
  await fetch(link.body.url, { method: 'POST', body: form });
  return api(tok, 'PUT', '/categories', { folder, name, parent: parent || null });
}
const catalogue = async () => (await fetch(`${SITE}/catalogue.json?x=${Date.now()}`, { cache: 'no-store' })).json();
// Polls catalogue.json until test(c) is true. Returns the catalogue, or null on timeout.
async function waitCat(test, ms = 120000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const c = await catalogue(); if (test(c)) return c; await sleep(2500); }
  return null;
}
// Waits until no category change is running.
async function waitIdle(tok, ms = 180000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const r = await api(tok, 'GET', '/categories'); if (r.status === 200 && !r.body.renaming) return true; await sleep(3000); }
  return false;
}
const catOf = (c, name) => c.categories.find((x) => x.name === name);
const parentIn = (c, name) => (c.parents || []).find((p) => p.name === name);
// The QA card titles in the order a page shows them. Inputs: browser, hash and list id.
async function publicOrder(browser, hash, listId) {
  const pub = await browser.newPage();
  await pub.goto(`${SITE}/?v=${Date.now()}#${hash}`, { waitUntil: 'domcontentloaded' });
  await pub.waitForSelector(`#${listId} .card`);
  const titles = await pub.$$eval(`#${listId} .card h2`, (hs) => hs.map((h) => h.textContent));
  await pub.close();
  return titles.filter((t) => t.startsWith('QA'));
}

(async () => {
  const tok = await token();
  const day = prio.today('Asia/Kolkata');
  const md = day.slice(5);
  const [y, m, d] = day.split('-').map(Number);
  const past = new Date(Date.UTC(y, m - 1, d - 10)).toISOString().slice(0, 10);
  const past2 = new Date(Date.UTC(y, m - 1, d - 5)).toISOString().slice(0, 10);

  // --- Test data: 3 top-level categories and a parent with 2 subcategories ---
  await seed(tok, 'qa-alpha', 'QA Alpha', null, 60);
  await seed(tok, 'qa-bravo', 'QA Bravo', null, 90);
  await seed(tok, 'qa-charlie', 'QA Charlie', null, 120);
  await api(tok, 'POST', '/parents', { name: 'QA Parent' });
  await waitIdle(tok);
  await seed(tok, 'qa-parent-qa-adults', 'QA Adults', 'qa-parent', 150);
  await seed(tok, 'qa-parent-qa-kids', 'QA Kids', 'qa-parent', 180);
  let c = await waitCat((x) => ['qa-alpha', 'qa-bravo', 'qa-charlie', 'qa-parent-qa-adults', 'qa-parent-qa-kids'].every((f) => catOf(x, f)) && parentIn(x, 'qa-parent'));
  check('test categories are live', Boolean(c));

  const browser = await puppeteer.launch({ executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-p-' + Date.now()) });
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1200, height: 1100 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { const t = msg.text(); if (!/kaspersky/.test(t) && (/Content Security Policy/.test(t) || (msg.type() === 'error' && !/40[1349]|Failed to load resource/.test(t)))) errors.push(t); });

  try {
    // --- Before: everything normal, A to Z ---
    check('without priorities the home page is A to Z', JSON.stringify(await publicOrder(browser, '', 'category-list')) === JSON.stringify(['QA Alpha', 'QA Bravo', 'QA Charlie', 'QA Parent']));

    // --- The Priority dialog: QA Charlie priority 1, every year, today only ---
    await page.goto(`${SITE}/admin/#categories`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForSelector('button[aria-label="Priority of QA Charlie"]');
    await page.click('button[aria-label="Priority of QA Charlie"]');
    await page.waitForFunction(() => document.getElementById('priority-dialog').open);
    check('the dialog starts at normal with no period', (await page.$eval('#priority-level', (s) => s.value)) === '5' && await page.$eval('#priority-period-row', (e) => e.hidden));
    await page.select('#priority-level', '1');
    await page.click('#priority-period');
    await page.click('#priority-yearly');
    await page.select('#priority-from-day', md.slice(3));
    await page.select('#priority-from-month', md.slice(0, 2));
    await page.select('#priority-until-day', md.slice(3));
    await page.select('#priority-until-month', md.slice(0, 2));
    const preview = await page.$eval('#priority-preview', (e) => e.textContent);
    check('the dialog previews the choice', /Priority 1 · every year .* · active now/.test(preview), preview);
    await page.screenshot({ path: path.join(dir, 'prio-1-dialog.png') });
    await page.click('#priority-form button[type="submit"]');
    await page.waitForFunction(() => /Priority saved/.test(document.getElementById('message').textContent));
    await page.waitForFunction(() => document.querySelector('#home-order li strong') && document.querySelector('#home-order li strong').textContent === 'QA Charlie');
    check('the home page order list puts QA Charlie first', true);
    const badge = await page.$$eval('.priority-badge.active', (b) => b.map((x) => x.textContent));
    check('the tree shows an active badge', badge.some((t) => /Priority 1 · every year/.test(t)), badge.join(' | '));

    // --- More priorities through the API ---
    let r = await api(tok, 'PUT', '/categories/priority', { target: 'qa-bravo', level: 2, from: past, until: past2 });
    check('a fixed period in the past saves', r.status === 200, r.text);
    r = await api(tok, 'PUT', '/categories/priority', { target: 'qa-parent', level: 3 });
    check('a parent can have a priority', r.status === 200, r.text);
    r = await api(tok, 'PUT', '/categories/priority', { target: 'qa-parent-qa-kids', level: 1 });
    check('a subcategory can have a priority', r.status === 200, r.text);
    check('a level outside 1 to 5 is refused', (await api(tok, 'PUT', '/categories/priority', { target: 'qa-alpha', level: 7 })).status === 400);
    check('a date that does not exist is refused', (await api(tok, 'PUT', '/categories/priority', { target: 'qa-alpha', level: 2, from: '2026-02-30' })).status === 400);
    check('an unknown category is refused', (await api(tok, 'PUT', '/categories/priority', { target: 'qa-no-such', level: 2 })).status === 404);

    c = await waitCat((x) => catOf(x, 'qa-bravo') && catOf(x, 'qa-bravo').priority && parentIn(x, 'qa-parent') && parentIn(x, 'qa-parent').priority && catOf(x, 'qa-parent-qa-kids').priority);
    check('catalogue.json carries the priorities', c && catOf(c, 'qa-charlie').priority.level === 1 && parentIn(c, 'qa-parent').priority.level === 3, c && JSON.stringify(catOf(c, 'qa-charlie').priority));

    // --- The public site follows the rule ---
    const home = await publicOrder(browser, '', 'category-list');
    check('home: priority 1, then 3, then the rest A to Z (Bravo\'s period has ended)', JSON.stringify(home) === JSON.stringify(['QA Charlie', 'QA Parent', 'QA Alpha', 'QA Bravo']), home.join(', '));
    const inside = await publicOrder(browser, 'qa-parent', 'subcategory-list');
    check('parent page: Kids (priority 1) before Adults', JSON.stringify(inside) === JSON.stringify(['QA Kids', 'QA Adults']), inside.join(', '));

    // --- Reset to normal from the dialog ---
    await page.bringToFront();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[aria-label="Priority of QA Bravo"]');
    await page.click('button[aria-label="Priority of QA Bravo"]');
    await page.waitForFunction(() => document.getElementById('priority-dialog').open);
    check('the dialog shows a saved fixed period', (await page.$eval('#priority-from-date', (e) => e.value)) === past && (await page.$eval('#priority-level', (s) => s.value)) === '2');
    await page.click('#priority-reset');
    await page.waitForFunction(() => /Priority set back to normal/.test(document.getElementById('message').textContent));
    const info = (await api(tok, 'GET', '/categories')).body;
    check('Reset to normal removes the priority', info.categories.find((x) => x.folder === 'qa-bravo').priority === null);

    // --- Priorities survive a rename (files move) and a parent removal ---
    r = await api(tok, 'PUT', '/categories', { folder: 'qa-charlie', name: 'QA Charlie Renamed' });
    check('renaming a category with a priority queues a move', r.status === 202, r.text);
    await waitIdle(tok);
    let after = (await api(tok, 'GET', '/categories')).body;
    const moved = after.categories.find((x) => x.folder === 'qa-charlie-renamed');
    check('the renamed category keeps its priority', moved && moved.priority && moved.priority.level === 1 && moved.priority.yearly === true, JSON.stringify(moved));
    r = await api(tok, 'DELETE', '/parents', { link: 'qa-parent' });
    check('removing the parent works', r.status === 200 || r.status === 202, r.text);
    await waitIdle(tok);
    after = (await api(tok, 'GET', '/categories')).body;
    const kids = after.categories.find((x) => x.name === 'QA Parent / QA Kids');
    check('its subcategory keeps its own priority', kids && kids.priority && kids.priority.level === 1, JSON.stringify(kids));
    const raw = JSON.parse(aws(['s3', 'cp', `s3://${BUCKET}/data/categories.json`, '-']));
    check('the removed parent\'s priority is gone', !raw.priority['qa-parent'], JSON.stringify(raw.priority));
    check('no JavaScript or CSP errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(dir, 'prio-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    await waitIdle(tok);
    let removed = 0;
    const info = (await api(tok, 'GET', '/categories')).body || { categories: [] };
    for (const cat of info.categories.filter((x) => x.folder.startsWith('qa-'))) {
      const { photos } = (await api(tok, 'GET', `/photos?category=${cat.folder}`)).body || { photos: [] };
      for (const p of photos) { await api(tok, 'DELETE', '/photos', { category: cat.folder, id: p.id }); removed += 1; }
    }
    results.push(`INFO  test photos deleted: ${removed}`);
    await sleep(15000);
    await waitIdle(tok);
    const file = path.join(dir, 'categories.json');
    aws(['s3', 'cp', `s3://${BUCKET}/data/categories.json`, file]);
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    const qa = (k) => k.startsWith('qa-');
    for (const key of ['names', 'parents', 'parentOf', 'priority']) for (const k of Object.keys(s[key] || {})) if (qa(k)) delete s[key][k];
    for (const [k, v] of Object.entries(s.redirects || {})) if (qa(k) || qa(v)) delete s.redirects[k];
    fs.writeFileSync(file, JSON.stringify(s));
    aws(['s3', 'cp', file, `s3://${BUCKET}/data/categories.json`, '--content-type', 'application/json']);
    results.push(`INFO  data/categories.json now: ${JSON.stringify(s)}`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((x) => x.startsWith('PASS')).length} passed, ${results.filter((x) => x.startsWith('FAIL')).length} failed`);
})();
