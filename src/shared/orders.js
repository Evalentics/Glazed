// Order button taps per cake (FR-42). Pure logic, so it can be unit tested.
// Each tap is one empty object: orders/<code>/<yyyy-mm-dd>/<random>. Separate objects mean two
// taps at the same moment can never overwrite each other, without needing a database (NFR-10).

const crypto = require('crypto');
const config = require('./config');

// Builds the key for one tap. Inputs: cake code and the time. Returns the S3 key.
function tapKey(code, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  return `${config.orders.prefix}${code}/${day}/${now.getTime()}-${crypto.randomBytes(4).toString('hex')}`;
}

// Counts taps from a bucket listing. Inputs: keys under orders/ and the time "now".
// Returns { "<code>": { total, recent } } where recent covers the last recentDays days.
function countTaps(keys, now = new Date()) {
  const since = new Date(now.getTime() - config.orders.recentDays * 86400000).toISOString().slice(0, 10);
  const counts = {};
  for (const key of keys) {
    const m = /^orders\/([A-Z]{1,5}-[0-9]+)\/(\d{4}-\d{2}-\d{2})\//.exec(key);
    if (!m) continue;
    const c = (counts[m[1]] = counts[m[1]] || { total: 0, recent: 0 });
    c.total += 1;
    if (m[2] >= since) c.recent += 1;
  }
  return counts;
}

// Reads the cake code from a tap request body. The browser sends it as text/plain (sendBeacon),
// so the body is parsed here. Returns the code or null.
function codeFromBody(body, isBase64) {
  if (typeof body !== 'string' || body.length > 200) return null;
  try {
    const data = JSON.parse(isBase64 ? Buffer.from(body, 'base64').toString('utf8') : body);
    return data && typeof data.code === 'string' && /^[A-Z]{1,5}-[0-9]{4,9}$/.test(data.code) ? data.code : null;
  } catch {
    return null;
  }
}

module.exports = { tapKey, countTaps, codeFromBody };
