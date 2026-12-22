// Branding rules shared by the branding Lambda and the deploy script: the product defaults,
// validation of every setting, and the colour contrast check (FR-25 to FR-33).
// Pure logic with no AWS calls, so it can be unit tested.

const crypto = require('crypto');
const config = require('./config');

// Shipped defaults, so a new customer's site works before anyone customises it (FR-33).
const DEFAULTS = Object.freeze({
  businessName: 'Cake Shop',
  tagline: 'Custom cakes',
  logo: '',
  favicon: '',
  colors: { primary: '#c2185b', secondary: '#f8bbd0', background: '#ffffff', text: '#222222' },
  fonts: { heading: 'Georgia', body: 'System' },
  hero: { title: '', image: '' },
  contact: { phone: '', email: '', whatsapp: '', address: '' },
  footer: '',
  // Search engines (FR-55). Empty title and description fall back to the business name and tagline.
  seo: { title: '', description: '', area: '', googleProfile: '' },
});

// Returns a fresh copy of the defaults that callers may change.
function defaults() {
  return JSON.parse(JSON.stringify(DEFAULTS));
}

const HEX = /^#[0-9a-f]{6}$/i;
const ASSET_KEY = /^branding\/[a-z0-9][a-z0-9-]{0,59}\.(png|jpg|jpeg|webp|svg)$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^[0-9+()\-.\s]*$/;
const WHATSAPP = /^\+?[0-9]{6,15}$/;
const HTTPS_URL = /^https:\/\/[^\s<>"]+$/;

// Cleans one text value: must be a string, trimmed, without control characters except line breaks.
// Inputs: value, field label, maximum length, whether line breaks are kept, and the error list.
function text(value, label, max, multiline, errors) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') { errors.push(`${label} must be text`); return ''; }
  // eslint-disable-next-line no-control-regex
  let v = value.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, '').trim();
  if (multiline) v = v.replace(/\n{3,}/g, '\n\n');
  if (v.length > max) errors.push(`${label} is longer than ${max} characters`);
  return v;
}

// Checks a colour. Input: value and label. Returns the lowercase hex value.
function color(value, label, errors) {
  if (typeof value !== 'string' || !HEX.test(value)) {
    errors.push(`${label} must be a colour like #1a2b3c`);
    return '#000000';
  }
  return value.toLowerCase();
}

// Checks a font choice against the fixed list. Returns the font key.
function font(value, label, errors) {
  if (!Object.prototype.hasOwnProperty.call(config.fonts, value)) {
    errors.push(`${label} must be one of: ${Object.keys(config.fonts).join(', ')}`);
    return 'System';
  }
  return value;
}

// Checks an image reference: empty, or a key under branding/ with an allowed image extension.
function asset(value, label, errors) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !ASSET_KEY.test(value)) {
    errors.push(`${label} must be an uploaded image under branding/`);
    return '';
  }
  return value;
}

// Validates and normalises a branding object from the editor (FR-27). Unknown fields are dropped,
// missing sections fall back to the defaults. Input: any value.
// Returns { branding, errors } where errors is a list of messages safe to show the user.
function normalize(input) {
  const errors = [];
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (src !== input) errors.push('Branding must be an object');
  const d = DEFAULTS;
  const len = config.branding.maxLength;
  const section = (name) => (src[name] && typeof src[name] === 'object' ? src[name] : d[name]);
  const colors = section('colors');
  const fonts = section('fonts');
  const hero = section('hero');
  const contact = section('contact');
  const seo = section('seo');

  const branding = {
    businessName: text(src.businessName ?? d.businessName, 'Business name', len.businessName, false, errors),
    tagline: text(src.tagline ?? d.tagline, 'Tagline', len.tagline, false, errors),
    logo: asset(src.logo, 'Logo', errors),
    favicon: asset(src.favicon, 'Favicon', errors),
    colors: {
      primary: color(colors.primary, 'Primary colour', errors),
      secondary: color(colors.secondary, 'Secondary colour', errors),
      background: color(colors.background, 'Background colour', errors),
      text: color(colors.text, 'Text colour', errors),
    },
    fonts: {
      heading: font(fonts.heading, 'Heading font', errors),
      body: font(fonts.body, 'Body font', errors),
    },
    hero: {
      title: text(hero.title, 'Hero text', len.heroTitle, false, errors),
      image: asset(hero.image, 'Hero image', errors),
    },
    contact: {
      phone: text(contact.phone, 'Phone', len.phone, false, errors),
      email: text(contact.email, 'Email', len.email, false, errors),
      whatsapp: text(contact.whatsapp, 'WhatsApp number', len.whatsapp, false, errors).replace(/[\s()-]/g, ''),
      address: text(contact.address, 'Address', len.address, true, errors),
    },
    footer: text(src.footer, 'Footer text', len.footer, true, errors),
    seo: {
      title: text(seo.title, 'Search title', len.seoTitle, false, errors),
      description: text(seo.description, 'Search description', len.seoDescription, false, errors),
      area: text(seo.area, 'Area served', len.seoArea, false, errors),
      googleProfile: text(seo.googleProfile, 'Google Business Profile link', len.seoGoogleProfile, false, errors),
    },
  };

  if (!branding.businessName) errors.push('Business name is required');
  if (branding.contact.phone && !PHONE.test(branding.contact.phone)) errors.push('Phone may only contain digits, spaces and + ( ) - .');
  if (branding.contact.email && !EMAIL.test(branding.contact.email)) errors.push('Email is not a valid address');
  if (branding.seo.googleProfile && !HTTPS_URL.test(branding.seo.googleProfile)) errors.push('Google Business Profile link must start with https://');
  if (branding.contact.whatsapp && !WHATSAPP.test(branding.contact.whatsapp)) {
    errors.push('WhatsApp number must be 6 to 15 digits, with the country code, for example +919876543210');
  }
  return { branding, errors };
}

// Merges a partial branding object over the defaults, section by section. Used for seeding a new
// customer from customers/<name>.json. Inputs: base and override. Returns a new object.
function merge(base, override) {
  const out = JSON.parse(JSON.stringify(base));
  for (const [k, v] of Object.entries(override || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...out[k], ...v } : v;
  }
  return out;
}

// Relative brightness of a hex colour as defined by WCAG 2. Input: "#rrggbb". Returns 0 to 1.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Contrast ratio between two hex colours, from 1 (same) to 21 (black on white). Rounded to 2 decimals.
function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

// Lists readability warnings for a branding object (FR-30). Returns an array of messages, empty if fine.
// Text and primary (links, buttons, brand name) are both shown as text on the background.
function contrastWarnings(branding) {
  const min = config.branding.minContrast;
  const { text: fg, primary, background } = branding.colors;
  const warnings = [];
  const t = contrastRatio(fg, background);
  if (t < min) warnings.push(`Text on background has a contrast of ${t}:1. At least ${min}:1 is recommended.`);
  const p = contrastRatio(primary, background);
  if (p < min) warnings.push(`Primary colour on background has a contrast of ${p}:1. Links may be hard to read.`);
  return warnings;
}

// Checks a branding asset upload request and plans its S3 key. Input: { kind, contentType, fileSize }.
// Returns { error } or { key, contentType, maxBytes }. Each upload gets a new name, so caches never
// serve an old logo.
function planAssetUpload({ kind, contentType, fileSize }) {
  if (!config.asset.kinds.includes(kind)) return { error: `Kind must be one of: ${config.asset.kinds.join(', ')}` };
  if (!Object.prototype.hasOwnProperty.call(config.asset.contentTypes, contentType)) {
    return { error: 'Only PNG, JPEG, WebP and SVG images are allowed' };
  }
  if (!Number.isInteger(fileSize) || fileSize <= 0) return { error: 'File size must be a positive number of bytes' };
  if (fileSize > config.asset.maxBytes) return { error: `File is larger than ${config.asset.maxBytes / (1024 * 1024)} MB` };
  const ext = config.asset.contentTypes[contentType];
  const key = `${config.prefixes.branding}${kind}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  return { key, contentType, maxBytes: config.asset.maxBytes };
}

module.exports = { DEFAULTS, defaults, normalize, merge, contrastRatio, contrastWarnings, planAssetUpload };
