// Rules for the optional details of a photo: cake name, description and price (FR-34 to FR-36).
// Pure logic with no AWS calls, so it can be unit tested. Stored as meta/<category>/<id>.json.

const config = require('./config');

// Cleans one text value: trimmed, control characters removed (line breaks kept when multiline).
// Inputs: value, label, maximum length, whether line breaks are allowed, and the error list.
function text(value, label, max, multiline, errors) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') { errors.push(`${label} must be text`); return ''; }
  // eslint-disable-next-line no-control-regex
  let v = value.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ');
  v = multiline ? v.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : v.replace(/\s+/g, ' ').trim();
  if (v.length > max) errors.push(`${label} is longer than ${max} characters`);
  return v;
}

// Checks a price: empty, or a whole number of rupees from 1 to the limit. Accepts a number or a
// string such as "1,200". Returns the number, or null when there is no price.
function price(value, errors) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(/[,\s₹]/g, '')) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > config.photoDetails.priceMax) {
    errors.push(`Price must be a whole number of rupees from 1 to ${config.photoDetails.priceMax.toLocaleString('en-IN')}`);
    return null;
  }
  return n;
}

// Validates the details sent by the admin console. Input: { name, description, price, priceNote }.
// Returns { details, errors }. Empty fields are left out of details, so a photo without details
// stores nothing and looks as before.
function normalize(input) {
  const errors = [];
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const lim = config.photoDetails;
  const details = {};
  const name = text(src.name, 'Name', lim.nameMax, false, errors);
  const description = text(src.description, 'Description', lim.descriptionMax, true, errors);
  const p = price(src.price, errors);
  const priceNote = text(src.priceNote, 'Price note', lim.priceNoteMax, false, errors);
  // Sold out hides the Order button but keeps the photo on the site (FR-41).
  if (src.soldOut !== undefined && src.soldOut !== null && typeof src.soldOut !== 'boolean') errors.push('Sold out must be true or false');
  if (name) details.name = name;
  if (description) details.description = description;
  if (p !== null) details.price = p;
  if (priceNote) {
    if (p === null) errors.push('A price note needs a price');
    else details.priceNote = priceNote;
  }
  // Stored only when true, so an available cake with no other details stores nothing.
  if (src.soldOut === true) details.soldOut = true;
  // The uploaded file's own name, without any folder, kept privately to spot duplicate uploads
  // (FR-51). It is never copied into catalogue.json or cake pages.
  const original = text(src.originalName, 'Original file name', lim.originalNameMax, false, errors);
  if (original) details.originalName = original.split(/[\\/]/).pop();
  return { details, errors };
}

// The details visitors may see, without private fields such as originalName.
// Input: details object. Returns a new object.
function publicDetails(d) {
  const rest = { ...(d || {}) };
  delete rest.originalName;
  return rest;
}

// Whether a details object has anything in it. Used to delete the file instead of storing "{}".
function isEmpty(details) {
  return Object.keys(details).length === 0;
}

module.exports = { normalize, isEmpty, publicDetails };
