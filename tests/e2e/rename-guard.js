// Checks that uploads, details, sold-out and renames are refused while a category is moving (FR-44).
// Puts a dummy rename (qa-guard -> qa-guard-moved, no files) into data/categories.json, calls the
// API, then restores the file exactly as it was. Not part of the product.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CognitoUserPool, CognitoUser, AuthenticationDetails } = require('amazon-cognito-identity-js');

const [email, password] = process.argv.slice(2);
const API = 'https://majgfbwe4l.execute-api.us-east-1.amazonaws.com';
const S3URI = 's3://glazed-raasa-bake-897768184156/data/categories.json';
const AWS = ['--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1', '--only-show-errors'];
const tmp = path.join(os.tmpdir(), 'categories-guard.json');

const token = () => new Promise((resolve, reject) => {
  const pool = new CognitoUserPool({ UserPoolId: 'us-east-1_IyN4o5JaC', ClientId: '4o5a8mlg7t7uonf6rpc7ujjhnp' });
  new CognitoUser({ Username: email, Pool: pool }).authenticateUser(new AuthenticationDetails({ Username: email, Password: password }), { onSuccess: (s) => resolve(s.getIdToken().getJwtToken()), onFailure: reject });
});
const call = async (tok, method, p, body) => (await fetch(API + p, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;

(async () => {
  execFileSync('aws', ['s3', 'cp', S3URI, tmp, ...AWS]);
  const original = fs.readFileSync(tmp, 'utf8');
  const state = JSON.parse(original);
  if (state.pending) { console.log('A real rename is pending; not testing.'); return; }
  state.pending = { from: 'qa-guard', to: 'qa-guard-moved', name: 'QA Guard', merge: false, by: 'guard-test', at: new Date().toISOString() };
  fs.writeFileSync(tmp, JSON.stringify(state));
  execFileSync('aws', ['s3', 'cp', tmp, S3URI, '--content-type', 'application/json', ...AWS]);
  const results = [];
  try {
    const tok = await token();
    const up = await call(tok, 'POST', '/upload-url', { category: 'qa-guard', contentType: 'image/png', fileSize: 100 });
    results.push(`${up === 409 ? 'PASS' : 'FAIL'}  upload into a moving category is refused (${up})`);
    const up2 = await call(tok, 'POST', '/upload-url', { category: 'qa-guard-moved', contentType: 'image/png', fileSize: 100 });
    results.push(`${up2 === 409 ? 'PASS' : 'FAIL'}  upload into the target of a move is refused (${up2})`);
    const meta = await call(tok, 'PUT', '/photos/meta', { category: 'qa-guard', id: 'abcdef123456', name: 'x' });
    results.push(`${meta === 409 ? 'PASS' : 'FAIL'}  details in a moving category are refused (${meta})`);
    const sold = await call(tok, 'PATCH', '/photos/meta', { category: 'qa-guard', id: 'abcdef123456', soldOut: true });
    results.push(`${sold === 409 ? 'PASS' : 'FAIL'}  sold out in a moving category is refused (${sold})`);
    const del = await call(tok, 'DELETE', '/photos', { category: 'qa-guard', id: 'abcdef123456' });
    results.push(`${del === 409 ? 'PASS' : 'FAIL'}  delete in a moving category is refused (${del})`);
    const other = await call(tok, 'POST', '/upload-url', { category: 'new-year-cake', contentType: 'image/png', fileSize: 100 });
    results.push(`${other === 200 ? 'PASS' : 'FAIL'}  other categories keep working (${other})`);
  } finally {
    fs.writeFileSync(tmp, original);
    execFileSync('aws', ['s3', 'cp', tmp, S3URI, '--content-type', 'application/json', ...AWS]);
    execFileSync('aws', ['s3', 'cp', S3URI, tmp, ...AWS]);
    results.push(`INFO  categories.json restored: ${fs.readFileSync(tmp, 'utf8') === original}`);
  }
  console.log(results.join('\n'));
})();
