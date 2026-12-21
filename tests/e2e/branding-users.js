// Live end-to-end test of M5b (branding and users). Not part of the product.
// Usage: node e2e-m5b.js <superEmail> <adminEmail> <password> <newUserEmail>
// Restores the original branding.json at the end, whatever happens.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const puppeteer = require('puppeteer-core');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [superEmail, adminEmail, password, newUserEmail] = process.argv.slice(2);
const SITE = 'https://raasabake.com';
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
const shotDir = path.join(os.tmpdir(), 'glazed-e2e');
fs.mkdirSync(shotDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function signIn(email) {
  return new Promise((resolve, reject) => {
    new CognitoUser({ Username: email, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: email, Password: password }), {
      onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject, newPasswordRequired: () => reject(new Error('new password required')),
    });
  });
}
async function api(method, p, token, body) {
  const res = await fetch(API + p, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, body: json, text };
}
async function liveBranding() {
  return (await fetch(`${SITE}/branding.json?nocache=${Date.now()}`, { cache: 'no-store' })).json();
}
function png(file, w, h) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 196; raw[o + 1] = 120 + (y * 100) / h; raw[o + 2] = 82; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

(async () => {
  const superToken = await signIn(superEmail);
  const adminToken = await signIn(adminEmail);
  const original = (await api('GET', '/branding', superToken)).body.branding;
  fs.writeFileSync(path.join(shotDir, 'branding-backup.json'), JSON.stringify(original));
  check('super admin can read branding', Boolean(original && original.businessName === 'Raasa Bake'), original && original.businessName);

  // --- API permissions (FR-9) ---
  for (const [m, p, b] of [['GET', '/branding'], ['PUT', '/branding', original], ['POST', '/branding/asset-url', { kind: 'logo', contentType: 'image/png', fileSize: 10 }], ['GET', '/users'], ['POST', '/users', { email: 'x@example.com' }], ['PATCH', '/users', { email: 'sales@evalentics.com', enabled: false }], ['DELETE', '/users', { email: 'sales@evalentics.com' }]]) {
    const r = await api(m, p, adminToken, b);
    check(`admin gets 403 on ${m} ${p}`, r.status === 403, `status ${r.status}`);
  }
  // --- API validation ---
  const badColour = await api('PUT', '/branding', superToken, { ...original, colors: { ...original.colors, text: 'red' } });
  check('PUT /branding rejects an invalid colour (FR-27)', badColour.status === 400 && /Text colour/.test(badColour.text), badColour.text);
  const badLogo = await api('PUT', '/branding', superToken, { ...original, logo: 'https://evil.example.com/x.png' });
  check('PUT /branding rejects an outside logo URL', badLogo.status === 400, badLogo.text);
  const bigAsset = await api('POST', '/branding/asset-url', superToken, { kind: 'logo', contentType: 'image/png', fileSize: 1024 * 1024 + 1 });
  check('asset upload over 1 MB is refused', bigAsset.status === 400, bigAsset.text);
  const gifAsset = await api('POST', '/branding/asset-url', superToken, { kind: 'logo', contentType: 'image/gif', fileSize: 100 });
  check('asset upload of a GIF is refused', gifAsset.status === 400, gifAsset.text);
  const superChange = await api('PATCH', '/users', superToken, { email: 'admin@evalentics.com', enabled: false });
  check('super admin account cannot be disabled from the API (FR-31)', superChange.status === 403, superChange.text);
  const superDelete = await api('DELETE', '/users', superToken, { email: 'admin@evalentics.com' });
  check('super admin account cannot be deleted from the API (FR-31)', superDelete.status === 403, superDelete.text);
  const dup = await api('POST', '/users', superToken, { email: 'SALES@evalentics.com' });
  check('adding an existing account returns 409', dup.status === 409, dup.text);
  const badEmail = await api('POST', '/users', superToken, { email: 'nope' });
  check('adding an invalid email returns 400', badEmail.status === 400, badEmail.text);

  const browser = await puppeteer.launch({
    executablePath: path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    headless: true, userDataDir: path.join(os.tmpdir(), 'glazed-e2e-profile-' + Date.now()), args: ['--no-first-run'],
  });
  const errors = [];
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  await page.setViewport({ width: 1300, height: 1000 });
  page.on('console', (m) => { if (m.type() === 'error' && !/kaspersky-labs|40[134]|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  let brandingGets = 0;
  page.on('request', (r) => { if (/execute-api.*\/branding$/.test(r.url()) && r.method() === 'GET') brandingGets++; });
  const hero = path.join(shotDir, 'hero-test.png');
  png(hero, 1200, 400);

  try {
    // --- Public site applies branding (FR-26, FR-32) ---
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.documentElement.classList.contains('branding-pending'));
    const pub = await page.evaluate(() => ({
      bg: getComputedStyle(document.documentElement).getPropertyValue('--color-background').trim(),
      logo: document.querySelector('.site-header .brand img')?.getAttribute('src'),
      tagline: document.querySelector('.tagline').textContent,
      footer: document.querySelector('.site-footer').textContent,
      title: document.title,
      icon: document.querySelector('link[rel="icon"]')?.getAttribute('href'),
    }));
    check('public site uses the saved colours', pub.bg === '#faf4ec', pub.bg);
    check('public site shows the saved logo, tagline, title and favicon', pub.logo === '/branding/logo.webp' && /Pastries/.test(pub.tagline) && pub.title === 'Raasa Bake' && pub.icon === '/branding/favicon-192.png', JSON.stringify(pub));
    check('footer shows the business name', /© \d{4} Raasa Bake/.test(pub.footer), pub.footer);
    await page.screenshot({ path: path.join(shotDir, 'm5b-1-public.png') });

    // --- Admin header is branded and admins see no super admin tabs ---
    await page.goto(SITE + '/admin/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('sign-in-view').hidden);
    await page.waitForSelector('.admin-header .brand img', { timeout: 15000 }).catch(() => {});
    const adminHeaderLogo = await page.$eval('.admin-header .brand img', (i) => i.getAttribute('src')).catch(() => null);
    check('Sign out button is hidden before sign-in', await page.$eval('#account', (e) => getComputedStyle(e).display === 'none'));
    check('admin header shows the branding logo (FR-32)', adminHeaderLogo === '/branding/logo.webp', adminHeaderLogo);
    await page.type('#email', adminEmail);
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);
    const adminTabs = await page.$$eval('.tabs a', (els) => els.filter((a) => !a.hidden).map((a) => a.textContent));
    check('an admin sees only the Photos tab', adminTabs.join() === 'Photos', adminTabs.join());
    await page.goto(SITE + '/admin/#branding', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);
    check('an admin opening #branding is sent to Photos', await page.$eval('#tab-branding', (e) => e.hidden));
    await page.click('#sign-out');

    // --- Super admin: branding editor ---
    await page.$eval('#email', (e) => { e.value = ''; });
    await page.type('#email', superEmail);
    await page.$eval('#password', (e) => { e.value = ''; });
    await page.type('#password', password);
    await page.click('#sign-in-form button');
    await page.waitForFunction(() => !document.getElementById('console-view').hidden);
    const superTabs = await page.$$eval('.tabs a', (els) => els.filter((a) => !a.hidden).map((a) => a.textContent));
    check('a super admin sees Photos, Branding and Users', superTabs.join() === 'Photos,Branding,Users', superTabs.join());

    await page.click('a[data-tab="branding"]');
    await page.waitForFunction(() => document.getElementById('b-businessName').value === 'Raasa Bake');
    check('editor loads the saved settings', true);

    // Live preview (FR-27)
    await page.$eval('#b-tagline', (e) => { e.value = ''; });
    await page.type('#b-tagline', 'E2E preview tagline');
    const previewTag = await page.$eval('#branding-preview .tagline', (e) => e.textContent);
    check('preview updates while typing', previewTag === 'E2E preview tagline', previewTag);

    // Contrast warning (FR-30)
    const setColor = (id, v) => page.$eval(id, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    await setColor('#b-text', '#e8dccb');
    const warn = await page.$$eval('#contrast .warn', (els) => els.map((e) => e.textContent));
    check('low text contrast shows a warning', warn.length >= 1 && /Text on background: [\d.]+:1/.test(warn[0]), warn[0]);
    let dialogText = '';
    page.once('dialog', (d) => { dialogText = d.message(); d.dismiss(); });
    await page.click('#branding-form button[type="submit"]');
    await sleep(800);
    check('saving with low contrast asks first, and cancel does not save', /hard to read/.test(dialogText) && (await liveBranding()).colors.text === original.colors.text);
    await setColor('#b-text', original.colors.text);
    check('restoring the colour clears the warning', (await page.$$('#contrast .warn')).length === 0);

    // Hero image upload
    const heroInput = await page.$('.asset-row[data-kind="hero"] input[type="file"]');
    await heroInput.uploadFile(hero);
    await page.waitForFunction(() => { const i = document.querySelector('#branding-preview .hero img'); return i && i.complete && i.naturalWidth > 0; }, { timeout: 30000 });
    const heroKey = await page.$eval('.asset-row[data-kind="hero"] .asset-thumb', (i) => i.getAttribute('src'));
    check('hero image uploads and shows in the preview', /^\/branding\/hero-[a-f0-9]{16}\.png$/.test(heroKey), heroKey);
    await page.type('#b-heroTitle', 'Freshly baked every day');
    await page.$eval('#b-footer', (e) => { e.value = 'E2E footer'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.screenshot({ path: path.join(shotDir, 'm5b-2-editor.png'), fullPage: true });

    // Save and see it live (FR-28)
    const before = await page.$eval('#b-tagline', (e) => e.value);
    check('edits are still in the form before saving', before === 'E2E preview tagline', `tagline '${before}', GET /branding calls: ${brandingGets}`);
    await page.click('#branding-form button[type="submit"]');
    await page.waitForFunction(() => /Saved/.test(document.getElementById('message').textContent), { timeout: 20000 });
    const savedAt = Date.now();
    let live;
    while (Date.now() - savedAt < 90000) {
      live = await liveBranding();
      if (live.tagline === 'E2E preview tagline') break;
      await sleep(2000);
    }
    const secs = Math.round((Date.now() - savedAt) / 1000);
    check('saved branding is live within about a minute (FR-28)', live.tagline === 'E2E preview tagline' && live.hero.image === heroKey.slice(1) && secs <= 75, `${secs} s`);
    const pubPage = await browser.newPage();
    await pubPage.goto(`${SITE}/?v=${Date.now()}`, { waitUntil: 'domcontentloaded' });
    await pubPage.waitForFunction(() => !document.documentElement.classList.contains('branding-pending'));
    await pubPage.waitForFunction(() => /E2E preview tagline/.test(document.querySelector('.tagline').textContent), { timeout: 70000 }).catch(() => {});
    const pubNow = await pubPage.evaluate(() => ({ tag: document.querySelector('.tagline').textContent, hero: !document.getElementById('hero').hidden, heroText: document.querySelector('.hero-title')?.textContent, foot: document.querySelector('.footer-text')?.textContent }));
    check('public site shows the new tagline, hero and footer', pubNow.tag === 'E2E preview tagline' && pubNow.hero && pubNow.heroText === 'Freshly baked every day' && pubNow.foot === 'E2E footer', JSON.stringify(pubNow));
    await pubPage.screenshot({ path: path.join(shotDir, 'm5b-3-public-changed.png') });
    await pubPage.close();

    // Reset and undo (FR-29)
    await page.click('#branding-reset');
    const afterReset = await page.$eval('#b-businessName', (e) => e.value);
    const previewBg = await page.$eval('#branding-preview', (e) => e.style.getPropertyValue('--color-background'));
    check('reset to defaults fills the form with the product defaults', afterReset === 'Cake Shop' && previewBg === '#ffffff', `${afterReset} ${previewBg}`);
    await page.click('#branding-undo');
    check('undo brings back the saved settings', (await page.$eval('#b-businessName', (e) => e.value)) === 'Raasa Bake');

    // --- Users (FR-31) ---
    await page.click('a[data-tab="users"]');
    await page.waitForFunction(() => document.querySelectorAll('#users-body tr').length >= 2);
    const rows = await page.$$eval('#users-body tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    const find = (email) => rows.find((r) => r[0] === email);
    check('users list shows roles', find('admin@evalentics.com')?.[1] === 'Super admin' && find('sales@evalentics.com')?.[1] === 'Admin');
    check('super admin rows have no buttons', /Cognito console/.test(find('admin@evalentics.com')?.[3] || ''));

    await page.type('#new-user-email', newUserEmail);
    await page.click('#add-user-form button');
    await page.waitForFunction((e) => [...document.querySelectorAll('#users-body tr td:first-child')].some((td) => td.textContent === e), { timeout: 20000 }, newUserEmail);
    const rowText = () => page.$$eval('#users-body tr', (trs, e) => { const tr = trs.find((t) => t.children[0].textContent === e); return tr ? tr.textContent : ''; }, newUserEmail);
    check('super admin can add an admin; it shows as invited', /Admin.*Invited/.test(await rowText()), await rowText());

    const clickIn = (label) => page.$$eval('#users-body tr', (trs, [e, l]) => {
      const tr = trs.find((t) => t.children[0].textContent === e);
      const b = tr && [...tr.querySelectorAll('button')].find((x) => x.textContent === l);
      if (b) b.click();
      return Boolean(b);
    }, [newUserEmail, label]);
    page.once('dialog', (d) => d.accept());
    await clickIn('Disable');
    await page.waitForFunction(async (e) => [...document.querySelectorAll('#users-body tr')].some((t) => t.children[0].textContent === e && /Disabled/.test(t.textContent)), { timeout: 20000 }, newUserEmail);
    check('super admin can disable an admin', true);
    await clickIn('Enable');
    await page.waitForFunction((e) => [...document.querySelectorAll('#users-body tr')].some((t) => t.children[0].textContent === e && !/Disabled/.test(t.textContent)), { timeout: 20000 }, newUserEmail);
    check('super admin can enable an admin again', true);
    page.once('dialog', (d) => d.accept());
    await clickIn('Delete');
    await page.waitForFunction((e) => ![...document.querySelectorAll('#users-body tr td:first-child')].some((td) => td.textContent === e), { timeout: 20000 }, newUserEmail);
    check('super admin can delete an admin', true);
    check('no JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    results.push(`FAIL  test stopped: ${err.message}`);
    await page.screenshot({ path: path.join(shotDir, 'm5b-error.png'), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    const restore = await api('PUT', '/branding', await signIn(superEmail), original);
    results.push(`${restore.status === 204 ? 'INFO' : 'FAIL'}  original branding restored (status ${restore.status})`);
  }
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})().catch((e) => { console.log(results.join('\n')); console.error('TEST ERROR', e); process.exit(1); });
