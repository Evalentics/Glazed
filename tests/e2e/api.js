// Live acceptance test for M4 against the deployed stack. Not part of the product.
// Usage: node test.js <apiUrl> <userPoolId> <clientId> <noGroupEmail> <adminEmail> <password>
const zlib = require('zlib');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [apiUrl, poolId, clientId, noGroupEmail, adminEmail, password] = process.argv.slice(2);
const pool = new CognitoUserPool({ UserPoolId: poolId, ClientId: clientId });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);

// Signs in with SRP and returns the ID token.
function signIn(email) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: pool });
    user.authenticateUser(new AuthenticationDetails({ Username: email, Password: password }), {
      onSuccess: (s) => resolve(s.getIdToken().getJwtToken()),
      onFailure: reject,
      newPasswordRequired: () => reject(new Error('new password required')),
    });
  });
}

// Calls the API. Returns { status, body }.
async function api(method, path, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(apiUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty body */ }
  return { status: res.status, body: json, text };
}

// Uploads bytes with a presigned POST. Returns the S3 status and body text.
async function s3Post(presign, bytes, contentType) {
  const form = new FormData();
  for (const [k, v] of Object.entries(presign.fields)) form.append(k, v);
  if (contentType && contentType !== presign.fields['Content-Type']) form.set('Content-Type', contentType);
  form.append('file', new Blob([bytes]), 'upload');
  const res = await fetch(presign.url, { method: 'POST', body: form });
  return { status: res.status, text: await res.text() };
}

// Small valid PNG so the catalogue builder can process it.
function png(w, h) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xc8);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const cat = 'zz-apitest';
  const good = { category: cat, contentType: 'image/png', fileSize: 5000 };

  // 1. No token
  const anon = await api('POST', '/upload-url', null, good);
  check('no token is rejected by the authorizer', anon.status === 401, `status ${anon.status}`);

  // 2. Signed in, but not in admins or superadmins
  const nobody = await signIn(noGroupEmail);
  for (const [m, p, b] of [['POST', '/upload-url', good], ['GET', '/photos', null], ['DELETE', '/photos', { category: cat, id: 'abcdef123456' }]]) {
    const r = await api(m, p, nobody, b);
    check(`user without a group gets 403 on ${m} ${p}`, r.status === 403, `status ${r.status} ${r.text}`);
  }

  // 3. Admin: input checks on the server
  const admin = await signIn(adminEmail);
  const cases = [
    ['wrong type (gif)', { ...good, contentType: 'image/gif' }],
    ['oversized (10 MB + 1 byte)', { ...good, fileSize: 10 * 1024 * 1024 + 1 }],
    ['bad category', { ...good, category: '../Secret' }],
    ['missing size', { category: cat, contentType: 'image/png' }],
  ];
  for (const [name, body] of cases) {
    const r = await api('POST', '/upload-url', admin, body);
    check(`upload-url rejects ${name}`, r.status === 400, `status ${r.status} ${r.text}`);
  }
  const bad = await fetch(apiUrl + '/upload-url', { method: 'POST', headers: { Authorization: `Bearer ${admin}` }, body: 'not json' });
  check('upload-url rejects a body that is not JSON', bad.status === 400, `status ${bad.status}`);

  // 4. Admin: S3 enforces the signed limits even if the browser lies
  const bigLink = (await api('POST', '/upload-url', admin, good)).body;
  const tooBig = await s3Post(bigLink, Buffer.alloc(10 * 1024 * 1024 + 10, 1));
  check('S3 refuses a file over 10 MB on a valid link', tooBig.status === 400 && /EntityTooLarge/.test(tooBig.text), `status ${tooBig.status}`);
  const typeLink = (await api('POST', '/upload-url', admin, good)).body;
  const wrongType = await s3Post(typeLink, png(10, 10), 'text/html');
  check('S3 refuses a different Content-Type than signed', wrongType.status === 403, `status ${wrongType.status}`);

  // 5. Admin: real upload, list, delete
  const image = png(800, 600);
  const link = await api('POST', '/upload-url', admin, { ...good, fileSize: image.length });
  check('upload-url returns url, fields and a generated key', link.status === 200 && link.body.url && link.body.fields && /^originals\/zz-apitest\/[a-f0-9]{16}\.png$/.test(link.body.key), link.body && link.body.key);
  const up = await s3Post(link.body, image);
  check('browser-style upload to S3 succeeds', up.status === 204, `status ${up.status}`);
  const id = link.body.key.split('/')[2].split('.')[0];

  const list = await api('GET', `/photos?category=${cat}`, admin);
  const found = list.body && list.body.photos.find((p) => p.id === id);
  check('GET /photos lists the new photo', list.status === 200 && Boolean(found), found ? `${found.thumbUrl}` : list.text);
  const all = await api('GET', '/photos', admin);
  check('GET /photos without a category works', all.status === 200 && Array.isArray(all.body.photos));
  const badList = await api('GET', '/photos?category=BAD!', admin);
  check('GET /photos rejects a bad category', badList.status === 400, `status ${badList.status}`);

  const del = await api('DELETE', '/photos', admin, { category: cat, id });
  check('DELETE /photos returns 204', del.status === 204, `status ${del.status} ${del.text}`);
  const after = await api('GET', `/photos?category=${cat}`, admin);
  check('photo is gone after delete', after.status === 200 && after.body.photos.length === 0);
  const again = await api('DELETE', '/photos', admin, { category: cat, id });
  check('deleting it again returns 404', again.status === 404, `status ${again.status}`);
  const badDel = await api('DELETE', '/photos', admin, { category: cat, id: '../x' });
  check('DELETE rejects a bad id', badDel.status === 400, `status ${badDel.status}`);

  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
})().catch((e) => { console.log(results.join('\n')); console.error('TEST ERROR:', e.message || e); process.exit(1); });
