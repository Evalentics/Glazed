// Unit tests for branding validation, contrast checks, asset uploads and user management rules.

const test = require('node:test');
const assert = require('node:assert/strict');
const brand = require('../src/shared/branding');
const users = require('../src/shared/users');
const config = require('../src/shared/config');

const valid = () => brand.merge(brand.defaults(), {
  businessName: 'Raasa Bake',
  tagline: 'Cakes • Pastries • Desserts',
  logo: 'branding/logo.webp',
  colors: { primary: '#462718', secondary: '#C49A52', background: '#faf4ec', text: '#341e13' },
  contact: { phone: '+91 98765 43210', email: 'hello@raasabake.com', whatsapp: '+91 98765-43210', address: '12 Baker Street\nChennai' },
});

test('defaults are themselves valid (FR-33)', () => {
  assert.deepEqual(brand.normalize(brand.defaults()).errors, []);
});

test('normalize accepts a full branding object and tidies values', () => {
  const { branding, errors } = brand.normalize(valid());
  assert.deepEqual(errors, []);
  assert.equal(branding.colors.secondary, '#c49a52');
  assert.equal(branding.contact.whatsapp, '+919876543210');
  assert.equal(branding.contact.address, '12 Baker Street\nChennai');
});

test('normalize drops unknown fields and fills missing sections from the defaults', () => {
  const { branding, errors } = brand.normalize({ businessName: 'X', script: '<script>', colors: undefined });
  assert.deepEqual(errors, []);
  assert.equal('script' in branding, false);
  assert.deepEqual(branding.colors, brand.DEFAULTS.colors);
});

test('normalize rejects bad values with readable messages (FR-27)', () => {
  const bad = valid();
  bad.colors.text = 'red';
  bad.fonts.heading = 'Comic Sans';
  bad.logo = 'https://evil.example.com/logo.png';
  bad.hero.image = '../site/index.html';
  bad.businessName = '   ';
  bad.tagline = 'x'.repeat(config.branding.maxLength.tagline + 1);
  bad.contact.email = 'not-an-email';
  bad.contact.whatsapp = '12';
  bad.contact.phone = 'call me';
  const { errors } = brand.normalize(bad);
  for (const part of ['Text colour', 'Heading font', 'Logo', 'Hero image', 'Business name is required', 'Tagline is longer', 'Email is not', 'WhatsApp', 'Phone']) {
    assert.ok(errors.some((e) => e.includes(part)), `expected an error about ${part}: ${errors.join(' | ')}`);
  }
});

test('normalize removes control characters', () => {
  const { branding } = brand.normalize({ ...valid(), tagline: 'Fresh\u0000 cakes\u0007', footer: 'Line one\nLine two\u001b' });
  assert.equal(branding.tagline, 'Fresh cakes');
  assert.equal(branding.footer, 'Line one\nLine two');
});

test('normalize rejects things that are not objects', () => {
  for (const input of [null, 'text', [1, 2]]) assert.ok(brand.normalize(input).errors.length > 0);
});

test('contrastRatio matches known WCAG values', () => {
  assert.equal(brand.contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(brand.contrastRatio('#ffffff', '#ffffff'), 1);
  assert.equal(brand.contrastRatio('#777777', '#ffffff'), 4.48);
});

test('contrastWarnings flags low contrast but the object stays valid (FR-30)', () => {
  const ok = valid();
  assert.deepEqual(brand.contrastWarnings(ok), []);
  const low = valid();
  low.colors.text = '#c49a52';
  low.colors.primary = '#e0d0b0';
  const warnings = brand.contrastWarnings(low);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /Text on background has a contrast of [\d.]+:1/);
  assert.deepEqual(brand.normalize(low).errors, []);
});

test('planAssetUpload accepts images up to 1 MB with a fresh name', () => {
  const plan = brand.planAssetUpload({ kind: 'logo', contentType: 'image/svg+xml', fileSize: 2000 });
  assert.match(plan.key, /^branding\/logo-[a-f0-9]{16}\.svg$/);
  assert.equal(plan.maxBytes, 1024 * 1024);
  assert.notEqual(plan.key, brand.planAssetUpload({ kind: 'logo', contentType: 'image/svg+xml', fileSize: 2000 }).key);
  assert.equal(brand.normalize({ ...valid(), logo: plan.key }).errors.length, 0);
});

test('planAssetUpload rejects other kinds, types and sizes', () => {
  assert.match(brand.planAssetUpload({ kind: 'banner', contentType: 'image/png', fileSize: 10 }).error, /Kind/);
  assert.match(brand.planAssetUpload({ kind: 'logo', contentType: 'image/gif', fileSize: 10 }).error, /PNG, JPEG, WebP and SVG/);
  assert.match(brand.planAssetUpload({ kind: 'logo', contentType: 'image/png', fileSize: 1024 * 1024 + 1 }).error, /larger than 1 MB/);
  assert.match(brand.planAssetUpload({ kind: 'logo', contentType: 'image/png', fileSize: 0 }).error, /positive/);
});

test('merge overrides per section', () => {
  const merged = brand.merge(brand.defaults(), { colors: { primary: '#111111' } });
  assert.equal(merged.colors.primary, '#111111');
  assert.equal(merged.colors.text, brand.DEFAULTS.colors.text);
});

test('only admins accounts can be managed from the console (FR-31)', () => {
  assert.equal(users.canManage(['admins']), true);
  assert.equal(users.canManage(['superadmins']), false);
  assert.equal(users.canManage(['admins', 'superadmins']), false);
  assert.equal(users.canManage([]), false);
  assert.equal(users.roleOf(['admins', 'superadmins']), 'superadmins');
});

test('cleanEmail and summarize', () => {
  assert.equal(users.cleanEmail('  Sales@Example.COM '), 'sales@example.com');
  assert.equal(users.cleanEmail('nope'), null);
  assert.equal(users.cleanEmail(42), null);
  const s = users.summarize({ Username: 'uuid', Enabled: true, UserStatus: 'FORCE_CHANGE_PASSWORD', Attributes: [{ Name: 'email', Value: 'a@b.co' }] }, 'admins');
  assert.deepEqual(s, { email: 'a@b.co', group: 'admins', enabled: true, status: 'invited' });
});
