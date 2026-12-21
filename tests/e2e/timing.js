// Measures how long a photo takes from landing in S3 to appearing in the live catalogue.json.
// Runs 3 times, then removes the test photos. Not part of the product.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const bucket = 'glazed-raasa-bake-897768184156';
const aws = ['--profile', 'AdministratorAccess-897768184156', '--region', 'us-east-1', '--only-show-errors'];

function png(file) {
  const w = 800, h = 600;
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xb0);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

(async () => {
  const file = path.join(os.tmpdir(), 'glazed-timing.png');
  png(file);
  for (let run = 1; run <= 3; run++) {
    const id = `timing${Date.now().toString(36)}`;
    execFileSync('aws', ['s3', 'cp', file, `s3://${bucket}/originals/zz-timing/${id}.png`, '--content-type', 'image/png', ...aws], { shell: true });
    const start = Date.now();
    let seen = false;
    while (Date.now() - start < 90000) {
      await new Promise((r) => setTimeout(r, 1000));
      const cat = await (await fetch('https://raasabake.com/catalogue.json', { cache: 'no-store' })).json();
      if (cat.categories.some((c) => c.photos.some((p) => p.id === id))) { seen = true; break; }
    }
    console.log(`run ${run}: ${seen ? ((Date.now() - start) / 1000).toFixed(1) + ' s' : 'not seen in 90 s'}`);
    await new Promise((r) => setTimeout(r, 20000)); // let the Lambda go idle between runs, like a real admin
  }
  execFileSync('aws', ['s3', 'rm', `s3://${bucket}/originals/zz-timing/`, '--recursive', ...aws], { shell: true });
  console.log('test photos removed');
})();
