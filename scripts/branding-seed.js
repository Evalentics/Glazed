// Prints the first branding.json for a customer: the product defaults with the optional "branding"
// section of customers/<name>/settings.json on top. Used by deploy.ps1 only when the bucket has no
// branding.json yet, so it never overwrites what a super admin saved (FR-33).
// Usage: node scripts/branding-seed.js customers/raasa-bake/settings.json <output file>

const fs = require('fs');
const brand = require('../src/shared/branding');

const [settingsFile, outFile] = process.argv.slice(2);
const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, ''));
const { branding, errors } = brand.normalize(brand.merge(brand.defaults(), settings.branding || {}));
if (errors.length > 0) {
  console.error(`The "branding" section of ${settingsFile} is not valid: ${errors.join('. ')}`);
  process.exit(1);
}
fs.writeFileSync(outFile, JSON.stringify(branding), 'utf8');
