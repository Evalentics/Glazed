// Unit tests for search engine support (FR-55 to FR-57): home page tags, Bakery and Product data,
// robots.txt, sitemap.xml, and the Search engines branding settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const seo = require('../src/shared/seo');
const cakePage = require('../src/shared/cakepage');
const branding = require('../src/shared/branding');

const SITE = 'https://raasabake.com';
const shop = branding.normalize({
  businessName: 'Raasa Bake',
  tagline: 'Cakes • Pastries • Desserts',
  logo: 'branding/logo.webp',
  contact: { phone: '', email: 'sales@raasabake.com', whatsapp: '+919356226488', address: 'Shop 2 & 3, Prem Sagar Apartment,\nChinchwad, Maharashtra 411033' },
  seo: { area: 'Pune', googleProfile: 'https://share.google/abc' },
}).branding;

// Reads the JSON-LD blocks of an HTML page.
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('the home title and description fall back to the name, tagline and area', () => {
  assert.deepEqual(seo.homeText(shop), {
    title: 'Raasa Bake | Cakes • Pastries • Desserts in Pune',
    description: 'Raasa Bake in Pune: Cakes • Pastries • Desserts. Browse our cakes and order on WhatsApp.',
  });
  const own = { ...shop, seo: { ...shop.seo, title: 'Raasa Bake | Cakes in Pune', description: 'Custom cakes.' } };
  assert.deepEqual(seo.homeText(own), { title: 'Raasa Bake | Cakes in Pune', description: 'Custom cakes.' });
});

test('the Bakery data has the address, PIN code, phone, area and profile', () => {
  const b = seo.bakery(shop, SITE);
  assert.equal(b['@type'], 'Bakery');
  assert.equal(b.telephone, '+919356226488', 'WhatsApp number when there is no phone');
  assert.deepEqual(b.address, { '@type': 'PostalAddress', streetAddress: 'Shop 2 & 3, Prem Sagar Apartment, Chinchwad, Maharashtra 411033', postalCode: '411033', addressCountry: 'IN' });
  assert.equal(b.areaServed, 'Pune');
  assert.deepEqual(b.sameAs, ['https://share.google/abc']);
  assert.equal(b.logo, 'https://raasabake.com/branding/logo.webp');
  assert.equal(seo.bakery({ ...shop, contact: { ...shop.contact, phone: '020 1234 5678' } }, SITE).telephone, '020 1234 5678');
  assert.equal(seo.postalAddress(''), null);
});

test('the home page tags go between the markers and can be written again', () => {
  const page = '<head>\n  <!-- seo:start -->\n  <title>Cakes</title>\n  <!-- seo:end -->\n</head>';
  const once = seo.injectHome(page, seo.homeHead(shop, SITE));
  assert.match(once, /<title>Raasa Bake \| Cakes • Pastries • Desserts in Pune<\/title>/);
  assert.match(once, /<link rel="canonical" href="https:\/\/raasabake.com\/">/);
  assert.match(once, /<meta property="og:site_name" content="Raasa Bake">/);
  assert.equal(ldOf(once)[0].name, 'Raasa Bake');
  assert.ok(!once.includes('<title>Cakes</title>'), 'the old tags are replaced');
  assert.equal(seo.injectHome(once, seo.homeHead(shop, SITE)), once, 'running it again changes nothing');
  assert.equal(seo.injectHome('<head></head>', 'x'), null, 'a page without markers is left alone');
});

test('text in the tags is escaped and cannot end the data block', () => {
  const evil = { ...shop, businessName: 'A "B" <C> </script>' };
  const head = seo.homeHead(evil, SITE);
  assert.ok(!head.includes('</script> '), 'no early end of the JSON-LD block');
  assert.match(head, /<title>A &quot;B&quot; &lt;C&gt;/);
  assert.equal(ldOf(head)[0].name, 'A "B" <C> </script>');
});

test('cake pages with a price carry Product data with price and stock', () => {
  const photo = { category: 'kids-birthday-six-month', id: 'aaaaaaaa', code: 'RB-0034', name: 'Six Month Cake', price: 1200, description: 'Soft vanilla.' };
  let ld = ldOf(cakePage.render(photo, SITE, 'Raasa Bake', 'Kids Birthday › Six Month'));
  assert.equal(ld.length, 1);
  assert.equal(ld[0]['@type'], 'Product');
  assert.equal(ld[0].sku, 'RB-0034');
  assert.deepEqual([ld[0].offers.price, ld[0].offers.priceCurrency, ld[0].offers.availability], [1200, 'INR', 'https://schema.org/InStock']);
  assert.equal(ld[0].offers.url, 'https://raasabake.com/cake/RB-0034/');
  assert.equal(ld[0].image[0], 'https://raasabake.com/display/kids-birthday-six-month/aaaaaaaa.webp');
  ld = ldOf(cakePage.render({ ...photo, soldOut: true }, SITE, 'Raasa Bake', 'X'));
  assert.equal(ld[0].offers.availability, 'https://schema.org/OutOfStock');
  assert.equal(ldOf(cakePage.render({ ...photo, price: undefined }, SITE, 'Raasa Bake', 'X')).length, 0, 'no price, no Product data');
});

test('robots.txt keeps the admin console out and names the sitemap', () => {
  const r = seo.robots(SITE);
  assert.match(r, /^User-agent: \*$/m);
  assert.match(r, /^Disallow: \/admin\/$/m);
  assert.match(r, /^Sitemap: https:\/\/raasabake.com\/sitemap.xml$/m);
});

test('sitemap.xml lists the home page and every cake page, sorted', () => {
  const x = seo.sitemap(SITE, ['RB-0035', 'RB-0034']);
  const locs = [...x.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, ['https://raasabake.com/', 'https://raasabake.com/cake/RB-0034/', 'https://raasabake.com/cake/RB-0035/']);
  assert.ok(x.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
});

test('the Search engines settings are checked', () => {
  assert.deepEqual(branding.defaults().seo, { title: '', description: '', area: '', googleProfile: '' });
  const r = branding.normalize({ businessName: 'X', seo: { title: 'x'.repeat(71), googleProfile: 'javascript:alert(1)' } });
  assert.ok(r.errors.some((e) => /Search title is longer than 70/.test(e)));
  assert.ok(r.errors.some((e) => /must start with https/.test(e)));
  assert.equal(branding.normalize({ businessName: 'X' }).branding.seo.area, '', 'older branding files without seo still work');
});
