// Import tab of the admin console (FR-50 to FR-52): reads a zip of category folders and an optional
// CSV of cake details in the browser, shows a review, then uploads each photo like the normal
// upload does (shrunk first, then a presigned POST, then its details). The zip itself is never sent.
// Pure logic is in bulk.js (window.GlazedBulk); the session and API come from admin.js.
'use strict';

(function () {
  const GA = window.GlazedAdmin;
  const B = window.GlazedBulk;
  if (!GA || !B) return;
  const cfg = GA.config || {};
  const $ = (id) => document.getElementById(id);
  const LIMITS = cfg.bulk || { zipMaxBytes: 2 * 1024 ** 3, zipMaxPhotos: 1000, phoneWarnBytes: 500 * 1024 ** 2 };
  const DETAIL_LIMITS = cfg.detailLimits || { nameMax: 60, descriptionMax: 1000, priceNoteMax: 20, priceMax: 1000000 };
  // Photos uploaded at the same time. Each one is unpacked and shrunk in memory first.
  const PARALLEL = 3;
  // Problems listed on the review screen; the rest are counted.
  const SHOW_PROBLEMS = 200;

  // zip: the chosen File; plan: from GlazedBulk.planImport; running: an import is uploading;
  // stopping: Stop was pressed; started: an import has run, so results can be downloaded.
  const imp = { zip: null, plan: null, running: false, stopping: false, started: false };

  // ---------- Small helpers ----------

  // Offers text as a file download. Inputs: file name and text.
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // The name a group is shown with: "Parent › Category" or "Category".
  const groupTitle = (g) => (g.parentName ? `${g.parentName} \u203a ${g.name}` : g.name);

  // Shows a line of status text under the file picker.
  function status(text) {
    $('import-status').textContent = text;
  }

  // Asks the server for the folder a name gives (FR-43, FR-46). Returns the response data or { error }.
  async function suggest(name, opts) {
    const q = new URLSearchParams({ name, ...opts });
    const res = await GA.api('GET', `/categories/suggest?${q}`);
    if (res.status === 200) return res.data;
    return { error: (res.data && res.data.error) || 'That name cannot be used.' };
  }

  // Marks every ready photo of a group as not importable. Inputs: group and message.
  function failGroup(g, message) {
    for (const p of g.photos) {
      if (p.status === 'ready') {
        p.status = 'error';
        p.message = message;
        imp.plan.problems.push({ path: p.path, level: 'error', message });
      }
    }
  }

  // ---------- Reading and reviewing the zip ----------

  // Clears the review and progress sections, for a new zip or Cancel.
  function reset() {
    imp.zip = null;
    imp.plan = null;
    imp.started = false;
    $('import-review').hidden = true;
    $('import-progress').hidden = true;
    $('import-file').value = '';
    status('');
  }

  // Reads the chosen zip, its CSV and the current categories, then shows the review (FR-50).
  async function chooseZip(file) {
    reset();
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) { status('Please choose a .zip file.'); return; }
    if (file.size > LIMITS.zipMaxBytes) { status(`This zip is ${GA.formatSize(file.size)}. The limit is ${GA.formatSize(LIMITS.zipMaxBytes)}; please split it into smaller zips.`); return; }
    if (typeof DecompressionStream === 'undefined') { status('This browser cannot unpack zips. Please use an up-to-date Chrome, Edge, Firefox or Safari.'); return; }
    const phone = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (phone && file.size > LIMITS.phoneWarnBytes && !window.confirm(`This zip is ${GA.formatSize(file.size)}. On a phone, a zip this large can take a long time and use a lot of battery and data. A computer is better for it.\n\nContinue anyway?`)) return;
    imp.zip = file;
    status('Reading the zip…');
    try {
      const entries = await B.readZipDirectory(file);
      const layout = B.findLayout(entries);
      let csv = null;
      if (layout.csv) {
        const decoded = B.decodeCsv(await B.readEntry(file, layout.csv));
        csv = decoded.error ? { error: decoded.error } : B.readCsvDetails(B.parseCsv(decoded.text), DETAIL_LIMITS);
      }
      await GA.loadCategoryInfo();
      const plan = B.planImport({ entries, root: layout.root, csv, existing: GA.categoryInfo(), maxPhotos: LIMITS.zipMaxPhotos });
      for (const p of layout.problems) (p.level === 'blocking' ? plan.blocking : plan.problems).push(p.level === 'blocking' ? p.message : p);
      plan.csvName = layout.csv ? layout.csv.path : null;
      imp.plan = plan;
      status('Checking category names and earlier uploads…');
      await resolveFolders(plan);
      await findDuplicates(plan);
      status('');
      renderReview();
    } catch (err) {
      imp.zip = null;
      status(err.message === 'signed out' ? '' : err.message || 'The zip could not be read.');
    }
  }

  // Gives each new category its folder, and checks new parent names, through the server (FR-46).
  // A folder that already holds photos is used as it is; nothing is renamed.
  async function resolveFolders(plan) {
    const parentChecks = new Map();
    for (const g of plan.groups) {
      if (g.folder || !g.photos.some((p) => p.status === 'ready')) continue;
      if (g.newParent) {
        if (!parentChecks.has(g.parentName)) parentChecks.set(g.parentName, await suggest(g.parentName, { kind: 'parent' }));
        const pr = parentChecks.get(g.parentName);
        if (pr.error) { failGroup(g, `Folder "${g.parentName}": ${pr.error}`); continue; }
        if (pr.exists) { failGroup(g, `Folder "${g.parentName}" gives the link /#${pr.folder}, which another category already uses. Please rename the folder.`); continue; }
      }
      const r = await suggest(g.name, g.parentLink ? { parent: g.parentLink } : g.parentName ? { parentName: g.parentName } : {});
      if (r.error) { failGroup(g, `Folder "${g.name}": ${r.error}`); continue; }
      if (r.usedBy === 'parent') { failGroup(g, `Folder "${g.name}" gives the link of a parent category. Please rename the folder.`); continue; }
      g.folder = r.folder;
      g.isNew = !r.exists;
    }
  }

  // Marks photos already uploaded to the same category under the same file name (FR-51).
  async function findDuplicates(plan) {
    plan.duplicates = 0;
    for (const g of plan.groups) {
      if (!g.folder || g.isNew || !g.photos.some((p) => p.status === 'ready')) continue;
      const res = await GA.api('GET', `/photos?category=${encodeURIComponent(g.folder)}&names=1`);
      if (res.status === 200) plan.duplicates += B.markDuplicates(g.photos, res.data.photos.map((p) => p.originalName));
    }
  }

  // The photos an import will upload, with or without duplicates.
  function toUpload() {
    const skip = $('import-skip-dups').checked;
    return imp.plan.photos.filter((p) => p.status === 'ready' && !(skip && p.duplicate));
  }

  // Updates the Import button with the number of photos it will upload.
  function updateStart() {
    const n = imp.plan ? toUpload().length : 0;
    $('import-start').textContent = n === 1 ? 'Import 1 photo' : `Import ${n} photos`;
    $('import-start').disabled = n === 0 || imp.plan.blocking.length > 0 || imp.running;
  }

  // Draws the review: what will be created, how many photos go where, and every problem (FR-50).
  function renderReview() {
    const plan = imp.plan;
    const ready = plan.photos.filter((p) => p.status === 'ready');
    const groups = plan.groups.filter((g) => g.photos.some((p) => p.status === 'ready'));
    const newParents = new Set(groups.filter((g) => g.newParent).map((g) => g.parentName.toLowerCase()));
    const withDetails = ready.filter((p) => p.details).length;
    $('import-summary').textContent = `${ready.length} photo${ready.length === 1 ? '' : 's'} in ${groups.length} categor${groups.length === 1 ? 'y' : 'ies'}`
      + ` (${groups.filter((g) => g.isNew).length} new categor${groups.filter((g) => g.isNew).length === 1 ? 'y' : 'ies'}, ${newParents.size} new parent${newParents.size === 1 ? '' : 's'}).`
      + ` ${plan.csvName ? `Details from ${plan.csvName} for ${withDetails} photo${withDetails === 1 ? '' : 's'}.` : 'No CSV, so the photos get no names or prices; add them later with Edit details.'}`
      + `${plan.ignored ? ` ${plan.ignored} other file${plan.ignored === 1 ? ' is' : 's are'} not photos and will be skipped.` : ''}`;

    const blocking = $('import-blocking');
    blocking.replaceChildren(...plan.blocking.map((m) => Object.assign(document.createElement('li'), { textContent: m })));
    blocking.hidden = plan.blocking.length === 0;

    const body = $('import-groups');
    body.replaceChildren();
    for (const g of groups) {
      const tr = document.createElement('tr');
      const n = g.photos.filter((p) => p.status === 'ready').length;
      const dups = g.photos.filter((p) => p.duplicate).length;
      const what = g.isNew ? (g.newParent ? 'New category in a new parent' : 'New category') : 'Existing category';
      for (const text of [groupTitle(g), String(n), `${what} \u00b7 /#${g.folder}${dups ? ` \u00b7 ${dups} already uploaded` : ''}`]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      body.append(tr);
    }

    const list = $('import-problems');
    list.replaceChildren();
    const order = { error: 0, warning: 1 };
    const problems = [...plan.problems].sort((a, b) => order[a.level] - order[b.level]);
    for (const p of problems.slice(0, SHOW_PROBLEMS)) {
      const li = document.createElement('li');
      li.className = p.level;
      const where = document.createElement('strong');
      where.textContent = `${p.path}: `;
      li.append(where, p.level === 'error' ? `Not imported. ${p.message}` : p.message);
      list.append(li);
    }
    if (problems.length > SHOW_PROBLEMS) list.append(Object.assign(document.createElement('li'), { textContent: `…and ${problems.length - SHOW_PROBLEMS} more. They are all in the results file.` }));
    $('import-problems-title').hidden = problems.length === 0;

    $('import-dups-row').hidden = plan.duplicates === 0;
    $('import-dups-label').textContent = `Skip ${plan.duplicates} photo${plan.duplicates === 1 ? '' : 's'} already uploaded to the same category under the same file name`;
    $('import-skip-dups').checked = true;
    $('import-review').hidden = false;
    updateStart();
    $('import-review-title').focus();
  }

  // ---------- Uploading ----------

  // Creates the new parents the import needs, once each (FR-46). Groups whose parent cannot be
  // created are marked failed.
  async function createParents(items) {
    const made = new Map();
    for (const g of new Set(items.map((p) => p.group))) {
      if (!g.newParent || g.parentLink) continue;
      const key = g.parentName.toLowerCase();
      if (!made.has(key)) {
        const res = await GA.api('POST', '/parents', { name: g.parentName });
        made.set(key, res.status === 200 ? { link: res.data.link } : { error: (res.data && res.data.error) || 'The parent category could not be created.' });
      }
      const r = made.get(key);
      if (r.link) g.parentLink = r.link;
      else g.parentError = r.error;
    }
  }

  // Gives a new category its name and parent once it holds its first photo (FR-43, FR-46).
  // Runs once per group. Input: group.
  function nameCategory(g) {
    if (!g.isNew) return Promise.resolve();
    if (!g.naming) {
      g.naming = GA.api('PUT', '/categories', { folder: g.folder, name: g.name, parent: g.parentLink || null })
        .then((res) => { if (res.status === 200 || res.status === 202) g.isNew = false; else g.namingError = (res.data && res.data.error) || 'The category name was not saved.'; })
        .catch(() => { g.namingError = 'The category name was not saved.'; });
    }
    return g.naming;
  }

  // Imports one photo: unpack, shrink, upload, then save its details and file name (FR-49 to FR-51).
  // Input: photo from the plan. Sets photo.result ('uploaded' or 'failed'), id and message.
  async function importOne(photo) {
    const g = photo.group;
    photo.message = '';
    try {
      if (g.parentError) throw new Error(`The parent "${g.parentName}" could not be created: ${g.parentError}`);
      const bytes = await B.readEntry(imp.zip, photo.entry);
      const file = await GA.shrinkImage(new File([bytes], photo.fileName, { type: photo.type }));
      const link = await GA.api('POST', '/upload-url', { category: g.folder, contentType: file.type, fileSize: file.size });
      if (link.status !== 200) throw new Error((link.data && link.data.error) || 'The upload was refused.');
      await GA.postToS3(link.data, file, () => {});
      photo.id = link.data.key.split('/')[2].split('.')[0];
      photo.result = 'uploaded';
    } catch (err) {
      photo.result = 'failed';
      photo.message = err.message === 'signed out' ? 'Signed out before this photo was uploaded.' : err.message;
      return;
    }
    await nameCategory(g);
    try {
      const res = await GA.api('PUT', '/photos/meta', { category: g.folder, id: photo.id, ...(photo.details || {}), originalName: photo.fileName });
      if (res.status !== 200 && photo.details) photo.message = `Uploaded, but the details were not saved: ${(res.data && res.data.error) || 'please try again'}. Use Edit details.`;
    } catch {
      if (photo.details) photo.message = 'Uploaded, but the details were not saved. Use Edit details.';
    }
  }

  // Shows how far the import is. Inputs: done and total counts.
  function progress(done, total) {
    $('import-bar').value = total ? Math.round((done / total) * 100) : 100;
    $('import-progress-text').textContent = `${done} of ${total} photo${total === 1 ? '' : 's'} done.`;
  }

  // Runs the import for some photos, a few at a time (FR-50). Input: the photos to upload.
  async function run(items) {
    imp.running = true;
    imp.stopping = false;
    imp.started = true;
    for (const p of items) { p.result = 'waiting'; p.message = ''; }
    $('import-review').hidden = true;
    $('import-progress').hidden = false;
    $('import-retry').hidden = true;
    $('import-stop').hidden = false;
    $('import-stop').disabled = false;
    $('import-failures').replaceChildren();
    $('import-live').textContent = '';
    GA.showMessage('');
    progress(0, items.length);
    try {
      await createParents(items);
    } catch {
      // Each photo reports its parent problem below.
    }
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < items.length && !imp.stopping) {
        const p = items[next++];
        await importOne(p);
        progress(++done, items.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
    for (const p of items) if (p.result === 'waiting') { p.result = 'failed'; p.message = 'Not started: the import was stopped.'; }
    // A category whose name failed to save still holds its photos; tell the admin.
    for (const g of new Set(items.map((p) => p.group))) {
      if (g.namingError) for (const p of g.photos) if (p.result === 'uploaded' && !p.message) p.message = `Uploaded, but the category name was not saved (${g.namingError}). Use Rename / move in the Categories tab.`;
    }
    imp.running = false;
    $('import-stop').hidden = true;
    finish(items);
  }

  // Shows the outcome, offers Retry failed, and waits for the cake codes (FR-52).
  async function finish(items) {
    const failed = imp.plan.photos.filter((p) => p.result === 'failed');
    const uploaded = items.filter((p) => p.result === 'uploaded');
    const list = $('import-failures');
    list.replaceChildren(...failed.slice(0, SHOW_PROBLEMS).map((p) => {
      const li = document.createElement('li');
      const where = document.createElement('strong');
      where.textContent = `${p.path}: `;
      li.append(where, p.message);
      return li;
    }));
    $('import-retry').hidden = failed.length === 0;
    $('import-retry').textContent = `Retry ${failed.length} failed`;
    GA.showMessage(failed.length ? `${uploaded.length} photo${uploaded.length === 1 ? '' : 's'} uploaded, ${failed.length} failed. Press Retry failed to try those again.` : `${uploaded.length} photo${uploaded.length === 1 ? '' : 's'} uploaded.`, failed.length === 0);
    await GA.reload();
    await waitForCodes();
  }

  // Polls catalogue.json until the uploaded photos have cake codes, then says so. The codes go
  // into the results file. Large imports take longer, so the wait grows with the photo count.
  async function waitForCodes() {
    const want = imp.plan.photos.filter((p) => p.result === 'uploaded' && !p.code);
    if (want.length === 0) return;
    const live = $('import-live');
    const until = Date.now() + Math.max(90000, want.length * 1500);
    while (Date.now() < until && !imp.running) {
      live.textContent = `Preparing the photos for the website and giving them cake codes: ${want.filter((p) => p.code).length} of ${want.length}…`;
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const cat = await (await fetch('/catalogue.json', { cache: 'no-store' })).json();
        const codes = new Map(cat.categories.flatMap((c) => c.photos.map((p) => [`${c.name}/${p.id}`, p.code])));
        for (const p of want) p.code = codes.get(`${p.group.folder}/${p.id}`) || p.code;
      } catch {
        // Try again.
      }
      if (want.every((p) => p.code)) {
        live.textContent = `All ${want.length} photo${want.length === 1 ? ' is' : 's are'} on the website. Download the results to see each cake code.`;
        await GA.reload();
        return;
      }
    }
    if (!imp.running) live.textContent = 'Some photos are still being prepared. Download the results again in a few minutes to get all the codes.';
  }

  // The results file: every file in the zip with what happened to it and its cake code (FR-52).
  function results() {
    return B.resultsCsv(imp.plan.photos.map((p) => {
      let st = 'not imported';
      if (p.result === 'uploaded') st = 'uploaded';
      else if (p.result === 'failed') st = 'failed';
      else if (p.duplicate && p.status === 'ready') st = 'skipped: already uploaded';
      else if (p.status === 'ready') st = 'not started';
      return {
        file: p.path,
        category: p.group ? groupTitle(p.group) : '',
        code: p.code || (p.result === 'uploaded' ? 'being assigned' : ''),
        status: st,
        message: p.message || '',
      };
    }));
  }

  // ---------- Wiring ----------

  // Wires up the Import tab.
  function setUp() {
    GA.registerTab('import', false, () => {});
    $('import-template').addEventListener('click', () => download('cake-details-template.csv', B.csvTemplate()));
    $('import-file').addEventListener('change', (e) => {
      if (imp.running) { GA.showMessage('Please wait until the current import has finished.'); return; }
      chooseZip(e.target.files[0]);
    });
    $('import-skip-dups').addEventListener('change', updateStart);
    $('import-start').addEventListener('click', () => { if (!imp.running) run(toUpload()); });
    $('import-cancel').addEventListener('click', reset);
    $('import-stop').addEventListener('click', () => { imp.stopping = true; $('import-stop').disabled = true; });
    $('import-retry').addEventListener('click', () => { if (!imp.running) run(imp.plan.photos.filter((p) => p.result === 'failed')); });
    $('import-results').addEventListener('click', () => {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      download(`import-results-${stamp}.csv`, results());
    });
    // Leaving the page stops the uploads, so ask first.
    window.addEventListener('beforeunload', (e) => { if (imp.running) e.preventDefault(); });
  }

  setUp();
})();
