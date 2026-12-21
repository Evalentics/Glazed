// Zip import logic for the admin console (FR-50 to FR-52): reads a zip file in the browser, works
// out which photos go into which categories, reads the CSV of cake details, and writes the CSV files
// the admin downloads. No DOM and no network here, so the same file runs in Node for unit tests.
//
// The zip is never loaded as a whole. Its central directory (the list at the end of the file) is
// read first, then each photo is read on its own with Blob.slice and unpacked with the browser's
// DecompressionStream, so a 2 GB zip needs only a few MB of memory at a time and no extra library.
/* global module */
'use strict';

(function (root) {
  // ---------- Zip reading ----------

  const SIG_EOCD = 0x06054b50;
  const SIG_EOCD64 = 0x06064b50;
  const SIG_LOCATOR64 = 0x07064b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_LOCAL = 0x04034b50;

  // Characters 128 to 255 of code page 437, used by zips made on older Windows for file names
  // that are not marked as UTF-8.
  const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

  // Reads part of a Blob or File. Inputs: blob, start and end byte. Returns a DataView.
  async function readRange(blob, start, end) {
    return new DataView(await blob.slice(start, end).arrayBuffer());
  }

  // Turns the bytes of a file name into text. Zips mark UTF-8 names with flag bit 11; others are
  // tried as UTF-8 (macOS writes UTF-8 without the flag) and then read as code page 437.
  // Inputs: bytes, whether the UTF-8 flag is set, and a UTF-8 name from the 0x7075 extra field.
  function decodeName(bytes, utf8Flag, unicodeExtra) {
    if (unicodeExtra) return unicodeExtra;
    if (utf8Flag) return new TextDecoder('utf-8').decode(bytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      let s = '';
      for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP437[b - 128];
      return s;
    }
  }

  // Reads the extra fields of a central directory entry: zip64 sizes and offset, and the
  // Info-ZIP Unicode path. Inputs: DataView, start, length, and the 32-bit values that may be
  // replaced. Returns { size, compressedSize, offset, unicodeName }.
  function readExtra(view, start, length, values) {
    const out = { ...values, unicodeName: null };
    let p = start;
    while (p + 4 <= start + length) {
      const id = view.getUint16(p, true);
      const len = view.getUint16(p + 2, true);
      const body = p + 4;
      if (id === 0x0001) {
        // Zip64: only the fields that were 0xFFFFFFFF are present, in this order.
        let q = body;
        for (const field of ['size', 'compressedSize', 'offset']) {
          if (values[field] === 0xffffffff && q + 8 <= body + len) {
            out[field] = Number(view.getBigUint64(q, true));
            q += 8;
          }
        }
      } else if (id === 0x7075 && len > 5) {
        out.unicodeName = new TextDecoder('utf-8').decode(new Uint8Array(view.buffer, view.byteOffset + body + 5, len - 5));
      }
      p = body + len;
    }
    return out;
  }

  // Lists the entries of a zip from its central directory. Input: Blob or File.
  // Returns [{ path, size, compressedSize, method, offset, crc, encrypted, isDir }].
  // Throws an Error with a message for people when the file is not a zip that can be read.
  async function readZipDirectory(blob) {
    const notZip = 'This file is not a zip file, or it is damaged.';
    if (blob.size < 22) throw new Error(notZip);
    // The end record is in the last 22 bytes plus a comment of up to 65,535 bytes.
    const tailStart = Math.max(0, blob.size - 22 - 65535 - 20);
    const tail = await readRange(blob, tailStart, blob.size);
    let eocd = -1;
    for (let p = tail.byteLength - 22; p >= 0; p -= 1) {
      if (tail.getUint32(p, true) === SIG_EOCD) { eocd = p; break; }
    }
    if (eocd < 0) throw new Error(notZip);
    if (tail.getUint16(eocd + 4, true) !== 0 || tail.getUint16(eocd + 6, true) !== 0) {
      throw new Error('Zips split into several parts cannot be imported. Please make one zip file.');
    }
    let count = tail.getUint16(eocd + 10, true);
    let cdSize = tail.getUint32(eocd + 12, true);
    let cdOffset = tail.getUint32(eocd + 16, true);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      // Zip64: the locator just before the end record points at the larger end record.
      const loc = eocd - 20;
      if (loc < 0 || tail.getUint32(loc, true) !== SIG_LOCATOR64) throw new Error(notZip);
      const at = Number(tail.getBigUint64(loc + 8, true));
      const rec = await readRange(blob, at, at + 56);
      if (rec.getUint32(0, true) !== SIG_EOCD64) throw new Error(notZip);
      count = Number(rec.getBigUint64(32, true));
      cdSize = Number(rec.getBigUint64(40, true));
      cdOffset = Number(rec.getBigUint64(48, true));
    }
    if (cdOffset + cdSize > blob.size) throw new Error(notZip);
    const cd = await readRange(blob, cdOffset, cdOffset + cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i += 1) {
      if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== SIG_CENTRAL) throw new Error(notZip);
      const flags = cd.getUint16(p + 8, true);
      const nameLen = cd.getUint16(p + 28, true);
      const extraLen = cd.getUint16(p + 30, true);
      const commentLen = cd.getUint16(p + 32, true);
      const values = readExtra(cd, p + 46 + nameLen, extraLen, {
        compressedSize: cd.getUint32(p + 20, true),
        size: cd.getUint32(p + 24, true),
        offset: cd.getUint32(p + 42, true),
      });
      const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen);
      const raw = decodeName(nameBytes, (flags & 0x0800) !== 0, values.unicodeName);
      const path = raw.replace(/\\/g, '/').replace(/^\/+/, '');
      entries.push({
        path,
        size: values.size,
        compressedSize: values.compressedSize,
        offset: values.offset,
        method: cd.getUint16(p + 10, true),
        crc: cd.getUint32(p + 16, true),
        encrypted: (flags & 0x0001) !== 0,
        isDir: path.endsWith('/'),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  // CRC-32 table, for checking that a photo was unpacked without damage.
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  // CRC-32 of some bytes. Input: Uint8Array. Returns an unsigned number.
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // Reads one file out of the zip. Inputs: the zip Blob and an entry from readZipDirectory.
  // Returns a Uint8Array. Throws an Error with a message for people when it cannot be read.
  async function readEntry(blob, entry) {
    if (entry.encrypted) throw new Error('This file is password-protected in the zip.');
    const head = await readRange(blob, entry.offset, entry.offset + 30);
    if (head.getUint32(0, true) !== SIG_LOCAL) throw new Error('This file is damaged in the zip.');
    const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const part = blob.slice(start, start + entry.compressedSize);
    let bytes;
    if (entry.method === 0) {
      bytes = new Uint8Array(await part.arrayBuffer());
    } else if (entry.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack zips. Please use an up-to-date Chrome, Edge, Firefox or Safari.');
      try {
        const stream = part.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } catch {
        throw new Error('This file is damaged in the zip.');
      }
    } else {
      throw new Error('This file is packed in a way the import cannot read. Please make the zip again with Windows, macOS or 7-Zip.');
    }
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new Error('This file is damaged in the zip.');
    return bytes;
  }

  // ---------- Paths and layout ----------

  // Files that operating systems add to zips, skipped without a message.
  function isIgnored(path) {
    const parts = path.split('/');
    const name = parts[parts.length - 1];
    return parts.includes('__MACOSX') || name.startsWith('._') || /^(\.ds_store|thumbs\.db|desktop\.ini)$/i.test(name);
  }

  // The photo type from a file name. Returns 'image/jpeg', 'image/png', 'image/webp', 'heic' or null.
  function imageType(path) {
    const ext = (/\.([a-z0-9]+)$/i.exec(path) || [])[1];
    if (!ext) return null;
    const e = ext.toLowerCase();
    if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
    if (e === 'png') return 'image/png';
    if (e === 'webp') return 'image/webp';
    if (e === 'heic' || e === 'heif') return 'heic';
    return null;
  }

  // Finds the folder that holds the categories, and the CSV. Zipping a folder on Windows or macOS
  // puts everything inside one outer folder, for example "Cakes/Birthday Cakes/Kids/a.jpg". That
  // outer folder is left out when the CSV is inside it, or when photos are 4 levels deep.
  // Input: entries. Returns { root, csv, problems } with root '' or 'Outer/'.
  function findLayout(entries) {
    const files = entries.filter((e) => !e.isDir && !isIgnored(e.path));
    const tops = new Set(files.map((e) => e.path.split('/')[0]));
    let root = '';
    if (tops.size === 1 && files.every((e) => e.path.includes('/'))) {
      const outer = `${[...tops][0]}/`;
      const csvInside = files.some((e) => /\.csv$/i.test(e.path) && e.path.split('/').length === 2);
      const deep = files.some((e) => imageType(e.path) && e.path.split('/').length >= 4);
      if (csvInside || deep) root = outer;
    }
    const problems = [];
    const csvs = files.filter((e) => /\.csv$/i.test(e.path) && e.path.startsWith(root));
    const topCsvs = csvs.filter((e) => !e.path.slice(root.length).includes('/'));
    for (const e of csvs.filter((x) => !topCsvs.includes(x))) {
      problems.push({ path: e.path, level: 'warning', message: 'CSV files inside category folders are not read. Put one CSV at the top of the zip.' });
    }
    if (topCsvs.length > 1) {
      return { root, csv: null, problems: [...problems, { path: topCsvs.map((e) => e.path).join(', '), level: 'blocking', message: 'The zip has more than one CSV file at the top. Please keep only one.' }] };
    }
    return { root, csv: topCsvs[0] || null, problems };
  }

  // ---------- CSV ----------

  // Turns CSV bytes into text. Excel's "CSV UTF-8" adds a byte order mark, which is removed.
  // Plain "CSV" from Excel uses the Windows code page, which would garble ₹ and Hindi, so it is
  // refused. Input: Uint8Array. Returns { text } or { error }.
  function decodeCsv(bytes) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text: text.replace(/^\ufeff/, '') };
    } catch {
      return { error: 'The CSV file is not saved as UTF-8, so ₹ signs and Hindi or Marathi text would come out wrong. In Excel choose File > Save As > "CSV UTF-8 (Comma delimited)", then make the zip again.' };
    }
  }

  // Splits CSV text into rows of cells (RFC 4180: quotes, doubled quotes, line breaks in quotes).
  // Excel in some regions separates with semicolons; that is detected from the header line.
  // Input: text. Returns an array of rows, each an array of strings. Blank lines are skipped.
  function parseCsv(text) {
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const sep = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        cell = '';
      } else cell += ch;
    }
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
  }

  // Column names the CSV may use, with the spellings people tend to type.
  const COLUMNS = {
    file: ['file', 'filename', 'file name', 'path', 'photo'],
    name: ['name', 'cake name'],
    price: ['price'],
    priceNote: ['price_note', 'price note', 'pricenote'],
    description: ['description'],
    soldOut: ['sold_out', 'sold out', 'soldout'],
  };

  // Reads a price the way the console does: whole rupees, commas, spaces and ₹ allowed.
  // Returns { value } (a number or '') or { error }.
  function readPrice(raw, max) {
    const v = raw.replace(/[,\s₹]/g, '');
    if (!v) return { value: '' };
    if (!/^[1-9][0-9]*$/.test(v) || Number(v) > max) return { error: `Price "${raw}" must be a whole number of rupees, for example 1200.` };
    return { value: Number(v) };
  }

  // Reads the cake details from CSV rows (FR-50). Inputs: rows from parseCsv and the detail limits
  // { nameMax, descriptionMax, priceNoteMax, priceMax }. Returns { rows: [{ line, file, details,
  // errors }], problems } where problems are messages about the whole file.
  function readCsvDetails(rows, limits) {
    if (rows.length === 0) return { rows: [], problems: ['The CSV file is empty.'] };
    const header = rows[0].map((h) => h.replace(/^\ufeff/, '').trim().toLowerCase());
    const col = {};
    for (const [key, names] of Object.entries(COLUMNS)) col[key] = header.findIndex((h) => names.includes(h));
    if (col.file < 0) return { rows: [], problems: ['The CSV needs a "file" column with the photo file names. Download the CSV template to see the layout.'] };
    const problems = [];
    const unknown = header.filter((h, i) => h && !Object.values(col).includes(i));
    if (unknown.length) problems.push(`These CSV columns are not used: ${unknown.join(', ')}.`);
    const out = [];
    rows.slice(1).forEach((r, i) => {
      const get = (key) => (col[key] >= 0 && r[col[key]] !== undefined ? r[col[key]].trim() : '');
      const errors = [];
      const name = get('name').replace(/\s+/g, ' ');
      const description = col.description >= 0 && r[col.description] !== undefined ? r[col.description].replace(/\r\n?/g, '\n').trim() : '';
      const priceNote = get('priceNote');
      const price = readPrice(get('price'), limits.priceMax);
      if (price.error) errors.push(price.error);
      if (name.length > limits.nameMax) errors.push(`The name is longer than ${limits.nameMax} characters.`);
      if (description.length > limits.descriptionMax) errors.push(`The description is longer than ${limits.descriptionMax} characters.`);
      if (priceNote.length > limits.priceNoteMax) errors.push(`The price note is longer than ${limits.priceNoteMax} characters.`);
      if (priceNote && !price.error && price.value === '') errors.push('A price note needs a price.');
      const sold = get('soldOut').toLowerCase();
      let soldOut = false;
      if (['yes', 'y', 'true', '1', 'sold out'].includes(sold)) soldOut = true;
      else if (!['', 'no', 'n', 'false', '0'].includes(sold)) errors.push(`sold_out "${get('soldOut')}" must be yes or no.`);
      out.push({ line: i + 2, file: get('file'), details: { name, description, price: price.value === undefined ? '' : price.value, priceNote, soldOut }, errors });
    });
    return { rows: out, problems };
  }

  // Makes one CSV cell. Cells that Excel would run as a formula get a leading apostrophe, so a
  // downloaded file can never run anything. Input: any value. Returns text.
  function csvCell(value) {
    let s = value === undefined || value === null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // Makes CSV text that Excel opens as UTF-8: byte order mark, Windows line ends.
  // Input: rows of cells. Returns text.
  function toCsv(rows) {
    return `\ufeff${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
  }

  // The CSV template offered for download (FR-50), with two example rows.
  function csvTemplate() {
    return toCsv([
      ['file', 'name', 'price', 'price_note', 'description', 'sold_out'],
      ['Birthday Cakes/Kids/unicorn.jpg', 'Unicorn cake', '1200', 'per kg', 'Vanilla sponge, serves 8 to 10.', 'no'],
      ['wedding-1.jpg', 'Three tier white', '9500', 'onwards', '', ''],
    ]);
  }

  // The results CSV after an import (FR-52). Input: [{ file, category, code, status, message }].
  function resultsCsv(results) {
    return toCsv([['file', 'category', 'code', 'status', 'message'], ...results.map((r) => [r.file, r.category, r.code, r.status, r.message])]);
  }

  // ---------- Import plan ----------

  // Compares names the way people read them: case, spacing and Unicode form ignored.
  const sameName = (a, b) => norm(a) === norm(b);
  function norm(s) {
    return String(s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Works out what an import will do (FR-50, FR-51). Folders are display names: a top folder with
  // photos is a category; a top folder with subfolders is a parent and its subfolders are its
  // subcategories. Existing parents and categories are matched by name and never renamed.
  // Inputs: { entries, root, csv: null | { rows, problems } | { error }, existing: { categories:
  // [{ folder, name, parent, photos }], parents: [{ link, name }] }, maxPhotos }.
  // Returns { groups, photos, problems, blocking, ignored }:
  //   groups: [{ key, parentName, name, parentLink, folder, newParent, photos: [photo] }], with
  //     folder set for existing categories; new ones get theirs from the server.
  //   photos: [{ path, fileName, type, entry, group, details, csvLine, status: 'ready' | 'error', message }]
  //   problems: [{ path, level: 'error' | 'warning', message }]; blocking: messages that stop the import.
  function planImport({ entries, root = '', csv = null, existing = { categories: [], parents: [] }, maxPhotos = Infinity }) {
    const problems = [];
    const blocking = [];
    const photos = [];
    const groups = new Map();
    let ignored = 0;
    const parents = existing.parents || [];
    const categories = existing.categories || [];
    const parentLinks = new Set(parents.map((p) => p.link));

    for (const e of entries) {
      if (e.isDir || isIgnored(e.path)) continue;
      if (!e.path.startsWith(root)) { ignored += 1; continue; }
      const rel = e.path.slice(root.length);
      if (/\.csv$/i.test(rel)) continue;
      const parts = rel.split('/');
      const fileName = parts[parts.length - 1];
      const type = imageType(rel);
      if (parts.includes('..') || parts.some((x) => x.trim() === '')) {
        problems.push({ path: e.path, level: 'error', message: 'This path is not allowed in the zip.' });
        continue;
      }
      if (!type) { ignored += 1; continue; }
      const photo = { path: rel, fileName, type, entry: e, group: null, details: null, csvLine: null, status: 'ready', message: '' };
      photos.push(photo);
      const fail = (message) => { photo.status = 'error'; photo.message = message; };
      if (type === 'heic') { fail('HEIC photos cannot be imported. On the iPhone choose Settings > Camera > Formats > Most Compatible, or export them as JPEG.'); continue; }
      if (e.encrypted) { fail('This file is password-protected in the zip.'); continue; }
      if (parts.length === 1) { fail('Photos must be inside a folder named after their category.'); continue; }
      if (parts.length > 3) { fail('Too many folder levels. Use "Parent/Category/photo.jpg" or "Category/photo.jpg".'); continue; }
      const parentName = parts.length === 3 ? parts[0].trim() : null;
      const name = (parts.length === 3 ? parts[1] : parts[0]).trim();
      const key = `${parentName ? norm(parentName) : ''}/${norm(name)}`;
      if (!groups.has(key)) groups.set(key, { key, parentName, name, parentLink: null, folder: null, newParent: false, photos: [] });
      photo.group = groups.get(key);
      photo.group.photos.push(photo);
    }

    // A parent holds subcategories only, so a top folder cannot have both photos and subfolders.
    const asParent = new Set([...groups.values()].filter((g) => g.parentName).map((g) => norm(g.parentName)));
    for (const g of groups.values()) {
      if (!g.parentName && asParent.has(norm(g.name))) {
        for (const p of g.photos) { p.status = 'error'; p.message = `"${g.name}" has subfolders, so it is a parent category and cannot hold photos itself. Move these photos into a subfolder.`; }
      }
    }

    // Match folders with existing parents and categories by name.
    const topLevel = categories.filter((c) => !c.parent || !parentLinks.has(c.parent));
    for (const g of groups.values()) {
      const failAll = (message) => { for (const p of g.photos) if (p.status === 'ready') { p.status = 'error'; p.message = message; } };
      if (!g.parentName) {
        const cat = topLevel.find((c) => sameName(c.name, g.name));
        if (cat) g.folder = cat.folder;
        else if (parents.some((p) => sameName(p.name, g.name))) failAll(`"${g.name}" is a parent category on the website. Put these photos in a subfolder for one of its categories.`);
        continue;
      }
      const parent = parents.find((p) => sameName(p.name, g.parentName));
      if (parent) {
        g.parentLink = parent.link;
        const cat = categories.find((c) => c.parent === parent.link && sameName(c.name, g.name));
        if (cat) g.folder = cat.folder;
      } else if (topLevel.some((c) => sameName(c.name, g.parentName) && c.photos > 0)) {
        failAll(`"${g.parentName}" is a category with photos. To give it subcategories, first use "Move into a subcategory" in the Categories tab.`);
      } else {
        g.newParent = true;
      }
    }

    // Cake details from the CSV, matched by path inside the zip or by a file name used only once.
    if (csv && csv.error) blocking.push(csv.error);
    if (csv && csv.rows) {
      for (const m of csv.problems || []) problems.push({ path: 'CSV', level: 'warning', message: m });
      const byPath = new Map(photos.map((p) => [norm(p.path), p]));
      const byName = new Map();
      for (const p of photos) byName.set(norm(p.fileName), byName.has(norm(p.fileName)) ? null : p);
      const rootNorm = norm(root);
      for (const row of csv.rows) {
        const where = `CSV line ${row.line}`;
        let key = norm(row.file.replace(/\\/g, '/').replace(/^\.?\//, ''));
        if (rootNorm && key.startsWith(rootNorm)) key = key.slice(rootNorm.length);
        if (!key) { problems.push({ path: where, level: 'warning', message: 'This line has no file name and is not used.' }); continue; }
        let photo = byPath.get(key);
        if (!photo && !key.includes('/')) {
          photo = byName.get(key);
          if (photo === null) { problems.push({ path: where, level: 'warning', message: `"${row.file}" matches several photos. Use the full path, for example "Birthday Cakes/Kids/${row.file}".` }); continue; }
        }
        if (!photo) { problems.push({ path: where, level: 'warning', message: `No photo "${row.file}" in the zip, so this line is not used.` }); continue; }
        if (photo.csvLine) { problems.push({ path: where, level: 'warning', message: `"${row.file}" is already on line ${photo.csvLine}; this line is not used.` }); continue; }
        photo.csvLine = row.line;
        if (row.errors.length) {
          if (photo.status === 'ready') { photo.status = 'error'; photo.message = `${where}: ${row.errors.join(' ')} Fix the CSV and choose the zip again.`; }
        } else {
          photo.details = row.details;
        }
      }
    }

    const ready = photos.filter((p) => p.status === 'ready').length;
    if (ready > maxPhotos) blocking.push(`The zip has ${ready} photos. Up to ${maxPhotos} can be imported at once; please split it into smaller zips.`);
    if (photos.length === 0) blocking.push('The zip has no JPEG, PNG or WebP photos.');
    for (const p of photos) if (p.status === 'error') problems.push({ path: p.path, level: 'error', message: p.message });
    return { groups: [...groups.values()], photos, problems, blocking, ignored };
  }

  // Marks photos whose file name is already in the same category, from an earlier upload or import
  // (FR-51). Inputs: the photos of one group, and the original names stored in that category.
  // Returns how many were marked. Marked photos get duplicate = true and stay 'ready'.
  function markDuplicates(groupPhotos, storedNames) {
    const have = new Set(storedNames.filter(Boolean).map(norm));
    let n = 0;
    for (const p of groupPhotos) {
      p.duplicate = p.status === 'ready' && have.has(norm(p.fileName));
      if (p.duplicate) n += 1;
    }
    return n;
  }

  // ---------- Photo shrinking ----------

  // The size a photo is shrunk to so its longest side is at most max pixels (FR-49).
  // Inputs: width, height, max. Returns { width, height, resize }.
  function shrinkSize(width, height, max) {
    const long = Math.max(width, height);
    if (long <= max) return { width, height, resize: false };
    const f = max / long;
    return { width: Math.max(1, Math.round(width * f)), height: Math.max(1, Math.round(height * f)), resize: true };
  }

  const api = {
    readZipDirectory, readEntry, crc32, decodeName, isIgnored, imageType, findLayout,
    decodeCsv, parseCsv, readCsvDetails, csvCell, toCsv, csvTemplate, resultsCsv,
    planImport, markDuplicates, shrinkSize,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GlazedBulk = api;
})(typeof window !== 'undefined' ? window : globalThis);
