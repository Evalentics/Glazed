// Admin console. Signs in with Cognito, then uploads photos straight to S3, lists them and deletes them.
// Settings (API URL, Cognito IDs, upload limits) come from /config.js, written at deploy time.
'use strict';

(function () {
  const cfg = window.GLAZED_CONFIG;
  const Cognito = window.AmazonCognitoIdentity;
  const $ = (id) => document.getElementById(id);

  // How many files upload at the same time, and how long to wait for new photos to appear.
  const PARALLEL_UPLOADS = 3;
  const POLL_EVERY_MS = 3000;
  const POLL_FOR_MS = 60000;

  const state = { pool: null, pendingUser: null, photos: [], email: '', isSuper: false };

  // Tabs other scripts add, for example admin-branding.js. Each entry: { superOnly, activate }.
  const tabs = { photos: { superOnly: false, activate: () => {} } };

  // ---------- Small helpers ----------

  // Shows one of the main views and hides the others. Input: the id of the view to show.
  function showView(id) {
    for (const v of ['sign-in-view', 'new-password-view', 'console-view']) $(v).hidden = v !== id;
    $('account').hidden = id !== 'console-view';
  }

  // Shows a message above the content. Inputs: text (empty hides it) and whether it is good news.
  function showMessage(text, ok = false) {
    const el = $('message');
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('ok', ok);
  }

  // Turns "wedding-cakes" into "Wedding cakes".
  function displayName(name) {
    const text = name.replace(/-/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // Formats a byte count for people, for example "2.4 MB".
  function formatSize(bytes) {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
  }

  // Makes the user-facing text for a Cognito error. Input: the error. Returns a sentence.
  function signInError(err) {
    if (!err) return 'Sign-in failed. Please try again.';
    if (err.code === 'NotAuthorizedException') {
      return /attempts exceeded/i.test(err.message) ? 'Too many attempts. Please wait a few minutes.' : 'Incorrect email or password.';
    }
    if (err.code === 'InvalidPasswordException') return err.message;
    if (err.code === 'NetworkError') return 'No connection. Please check your internet and try again.';
    return err.message || 'Sign-in failed. Please try again.';
  }

  // ---------- Session ----------

  // Gets a valid session, refreshing tokens when needed. Returns the session, or null when the user
  // is signed out or the refresh token has expired (FR-11).
  function getSession() {
    return new Promise((resolve) => {
      const user = state.pool.getCurrentUser();
      if (!user) return resolve(null);
      user.getSession((err, session) => resolve(!err && session && session.isValid() ? session : null));
    });
  }

  // Reads the groups claim from a session. Returns an array of group names.
  function groupsOf(session) {
    return session.getIdToken().decodePayload()['cognito:groups'] || [];
  }

  // Signs the user out on this device and shows the sign-in form with an optional message.
  function signOut(message) {
    const user = state.pool.getCurrentUser();
    if (user) user.signOut();
    state.photos = [];
    showView('sign-in-view');
    showMessage(message || '');
  }

  // Opens the console for a signed-in session, if the account is in an admin group (FR-9).
  async function enterConsole(session) {
    const groups = groupsOf(session);
    if (!groups.includes('admins') && !groups.includes('superadmins')) {
      signOut('This account does not have access to the admin console.');
      return;
    }
    state.email = session.getIdToken().decodePayload().email || '';
    state.isSuper = groups.includes('superadmins');
    $('account-email').textContent = state.email;
    for (const el of document.querySelectorAll('.super-only')) el.hidden = !state.isSuper;
    showView('console-view');
    showMessage('');
    await loadPhotos();
    showTab();
  }

  // ---------- Tabs ----------

  // Shows the tab named in the URL hash (#photos, #branding, #users). Admins only see Photos;
  // the API refuses the other sections for them anyway (FR-9).
  function showTab() {
    let name = location.hash.slice(1) || 'photos';
    if (!tabs[name] || (tabs[name].superOnly && !state.isSuper)) name = 'photos';
    for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
    for (const link of document.querySelectorAll('.tabs a')) {
      if (link.dataset.tab === name) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    showMessage('');
    tabs[name].activate();
  }

  // Lets another script add a tab. Inputs: name (matches data-panel), whether only super admins may
  // see it, and a function called each time the tab is shown.
  function registerTab(name, superOnly, activate) {
    tabs[name] = { superOnly, activate };
  }

  // ---------- API ----------

  // Calls the admin API with the current ID token. Inputs: method, path and optional body.
  // Returns { status, data }. Signs out when the session can no longer be refreshed.
  async function api(method, path, body) {
    const session = await getSession();
    if (!session) {
      signOut('Your session has ended. Please sign in again.');
      throw new Error('signed out');
    }
    const res = await fetch(cfg.apiUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${session.getIdToken().getJwtToken()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      signOut('Your session has ended. Please sign in again.');
      throw new Error('signed out');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: res.status, data };
  }

  // ---------- Sign in ----------

  // Handles the sign-in form. Opens the new-password form on a first sign-in (FR-10).
  function setUpSignIn() {
    $('sign-in-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = $('email').value.trim().toLowerCase();
      const password = $('password').value;
      if (!email || !password) return showMessage('Please enter your email and password.');

      const button = e.submitter || $('sign-in-form').querySelector('button');
      button.disabled = true;
      showMessage('');
      const user = new Cognito.CognitoUser({ Username: email, Pool: state.pool });
      user.authenticateUser(new Cognito.AuthenticationDetails({ Username: email, Password: password }), {
        onSuccess: (session) => { button.disabled = false; $('password').value = ''; enterConsole(session); },
        onFailure: (err) => { button.disabled = false; showMessage(signInError(err)); },
        newPasswordRequired: () => {
          button.disabled = false;
          $('password').value = '';
          state.pendingUser = user;
          showView('new-password-view');
          $('new-password').focus();
        },
      });
    });

    $('new-password-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const pw = $('new-password').value;
      if (pw !== $('new-password-again').value) return showMessage('The two passwords do not match.');
      if (pw.length < 12 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw)) {
        return showMessage('The password needs at least 12 characters, with an uppercase letter, a lowercase letter and a number.');
      }
      const button = e.submitter || $('new-password-form').querySelector('button');
      button.disabled = true;
      // No attributes are changed here. Email and email_verified are managed by Cognito.
      state.pendingUser.completeNewPasswordChallenge(pw, {}, {
        onSuccess: (session) => {
          button.disabled = false;
          $('new-password').value = '';
          $('new-password-again').value = '';
          state.pendingUser = null;
          enterConsole(session).then(() => showMessage('Your new password is saved.', true));
        },
        onFailure: (err) => { button.disabled = false; showMessage(signInError(err)); },
      });
    });

    $('sign-out').addEventListener('click', () => signOut('You are signed out.'));
  }

  // ---------- Photo list ----------

  // Returns the sorted list of category names that currently have photos.
  function categories() {
    return [...new Set(state.photos.map((p) => p.category))].sort();
  }

  // Fills a select element with categories. Inputs: element, names and an optional first option.
  function fillSelect(select, names, firstLabel) {
    const keep = select.value;
    select.replaceChildren();
    if (firstLabel) select.append(new Option(firstLabel, ''));
    for (const n of names) select.append(new Option(displayName(n), n));
    if ([...select.options].some((o) => o.value === keep)) select.value = keep;
  }

  // Loads every photo from the API and redraws the category pickers and the list.
  async function loadPhotos() {
    let res;
    try {
      res = await api('GET', '/photos');
    } catch (err) {
      if (err.message !== 'signed out') showMessage('The photo list could not be loaded. Please refresh the page.');
      return;
    }
    if (res.status !== 200) {
      showMessage((res.data && res.data.error) || 'The photo list could not be loaded.');
      return;
    }
    state.photos = res.data.photos;
    const names = categories();
    fillSelect($('existing-category'), names);
    fillSelect($('filter-category'), names, 'All categories');

    // With no categories yet, the only choice is to create one.
    const none = names.length === 0;
    document.querySelector('input[name="category-mode"][value="existing"]').disabled = none;
    if (none) document.querySelector('input[name="category-mode"][value="new"]').checked = true;
    updateCategoryMode();
    renderPhotos();
  }

  // Draws the photos of the chosen category, newest first (FR-16).
  function renderPhotos() {
    const filter = $('filter-category').value;
    const list = $('photo-list');
    list.replaceChildren();
    const shown = state.photos.filter((p) => !filter || p.category === filter);
    $('photos-empty').hidden = shown.length > 0;

    for (const photo of shown) {
      const item = document.createElement('li');
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = `${displayName(photo.category)} photo`;
      img.src = photo.thumbUrl;
      // The thumbnail does not exist for a few seconds after upload.
      img.addEventListener('error', () => {
        const pending = document.createElement('div');
        pending.className = 'pending';
        pending.textContent = 'Processing…';
        img.replaceWith(pending);
      }, { once: true });

      const meta = document.createElement('p');
      meta.className = 'meta';
      meta.textContent = `${displayName(photo.category)} · ${new Date(photo.uploadedAt).toLocaleDateString()}`;

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'button danger';
      del.textContent = 'Delete';
      del.setAttribute('aria-label', `Delete ${displayName(photo.category)} photo uploaded ${meta.textContent.split(' · ')[1]}`);
      del.addEventListener('click', () => deletePhoto(photo, del));

      item.append(img, meta, del);
      list.append(item);
    }
  }

  // Deletes a photo after the admin confirms (FR-17). A category with no photos left disappears (FR-18).
  async function deletePhoto(photo, button) {
    const last = state.photos.filter((p) => p.category === photo.category).length === 1;
    const warning = last ? `\n\nThis is the last photo in "${displayName(photo.category)}", so the category will disappear.` : '';
    if (!window.confirm(`Delete this photo from "${displayName(photo.category)}"?${warning}`)) return;

    button.disabled = true;
    let res;
    try {
      res = await api('DELETE', '/photos', { category: photo.category, id: photo.id });
    } catch (err) {
      if (err.message !== 'signed out') showMessage('The photo could not be deleted. Please try again.');
      button.disabled = false;
      return;
    }
    // 404 means it was already gone, which is the result we wanted.
    if (res.status === 204 || res.status === 404) {
      state.photos = state.photos.filter((p) => !(p.id === photo.id && p.category === photo.category));
      const names = categories();
      fillSelect($('existing-category'), names);
      fillSelect($('filter-category'), names, 'All categories');
      renderPhotos();
      showMessage('Photo deleted. The public site updates within a minute.', true);
    } else {
      button.disabled = false;
      showMessage((res.data && res.data.error) || 'The photo could not be deleted.');
    }
  }

  // ---------- Upload ----------

  // Shows the existing-category picker or the new-category field, depending on the radio buttons.
  function updateCategoryMode() {
    const isNew = document.querySelector('input[name="category-mode"]:checked').value === 'new';
    $('existing-category-row').hidden = isNew;
    $('new-category-row').hidden = !isNew;
  }

  // Reads the chosen category. Returns { name } or { error }. New names are tidied to the allowed form.
  function chosenCategory() {
    const isNew = document.querySelector('input[name="category-mode"]:checked').value === 'new';
    const name = isNew
      ? $('new-category').value.trim().toLowerCase().replace(/\s+/g, '-')
      : $('existing-category').value;
    if (!new RegExp(cfg.categoryPattern).test(name)) {
      return { error: 'Please choose a category. New names use 2 to 30 lowercase letters, digits or hyphens.' };
    }
    return { name };
  }

  // Adds a row for one file to the upload list. Returns functions to update its progress and state.
  function uploadRow(file) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = `${file.name} (${formatSize(file.size)})`;
    const bar = document.createElement('progress');
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute('aria-label', `Upload progress for ${file.name}`);
    const status = document.createElement('span');
    status.className = 'state';
    status.textContent = 'Waiting…';
    item.append(name, bar, status);
    $('upload-list').append(item);
    return {
      progress: (pct) => { bar.value = pct; status.textContent = `Uploading ${pct}%`; },
      done: (text) => { bar.value = 100; status.textContent = text; item.className = 'done'; },
      fail: (text) => { bar.hidden = true; status.textContent = text; item.className = 'error'; },
    };
  }

  // Checks a file in the browser before asking the server (FR-14). Returns an error message or null.
  function checkFile(file) {
    if (!cfg.photoTypes.includes(file.type)) return 'Not allowed: only JPEG, PNG and WebP photos can be uploaded.';
    if (file.size > cfg.photoMaxBytes) return `Too large: the limit is ${formatSize(cfg.photoMaxBytes)}.`;
    if (file.size === 0) return 'This file is empty.';
    return null;
  }

  // Sends one file to S3 with the presigned POST, reporting progress. Resolves when S3 accepts it.
  // XMLHttpRequest is used because fetch cannot report upload progress.
  function postToS3(link, file, onProgress) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(link.fields)) form.append(k, v);
      form.append('file', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', link.url);
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      });
      xhr.addEventListener('load', () => {
        if (xhr.status === 204 || xhr.status === 201) return resolve();
        const match = /<Message>([^<]*)<\/Message>/.exec(xhr.responseText || '');
        reject(new Error(match ? `Rejected by storage: ${match[1]}` : `Upload failed (${xhr.status}).`));
      });
      xhr.addEventListener('error', () => reject(new Error('Upload failed. Please check your connection.')));
      xhr.send(form);
    });
  }

  // Uploads one file: checks it, asks for a link, sends it. Returns the new photo id, or null on error.
  async function uploadOne(file, category) {
    const row = uploadRow(file);
    const problem = checkFile(file);
    if (problem) { row.fail(problem); return null; }

    try {
      const res = await api('POST', '/upload-url', { category, contentType: file.type, fileSize: file.size });
      if (res.status !== 200) { row.fail((res.data && res.data.error) || 'The upload was refused.'); return null; }
      await postToS3(res.data, file, row.progress);
      row.done('Uploaded. Preparing the photo…');
      return { id: res.data.key.split('/')[2].split('.')[0], row };
    } catch (err) {
      row.fail(err.message === 'signed out' ? 'Signed out before the upload finished.' : err.message);
      return null;
    }
  }

  // Uploads a set of files, a few at a time, then waits for them to appear in the catalogue (FR-13, FR-24).
  async function uploadFiles(fileList) {
    const files = [...fileList];
    if (files.length === 0) return;
    const category = chosenCategory();
    if (category.error) { showMessage(category.error); return; }
    showMessage('');

    const results = [];
    let next = 0;
    async function worker() {
      while (next < files.length) {
        const file = files[next++];
        results.push(await uploadOne(file, category.name));
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, files.length) }, worker));

    const uploaded = results.filter(Boolean);
    if (uploaded.length === 0) return;
    // The new category is now an existing one.
    document.querySelector('input[name="category-mode"][value="existing"]').checked = true;
    $('new-category').value = '';
    await loadPhotos();
    $('existing-category').value = category.name;
    await waitForCatalogue(uploaded);
  }

  // Polls catalogue.json until every new photo is in it, then reloads the list so thumbnails show.
  async function waitForCatalogue(uploaded) {
    const status = $('processing');
    const ids = new Set(uploaded.map((u) => u.id));
    const started = Date.now();
    status.textContent = `Preparing ${ids.size} photo${ids.size === 1 ? '' : 's'} for the website…`;

    while (Date.now() - started < POLL_FOR_MS) {
      await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
      let catalogue;
      try {
        const res = await fetch('/catalogue.json', { cache: 'no-store' });
        catalogue = res.ok ? await res.json() : { categories: [] };
      } catch {
        continue;
      }
      const live = new Set(catalogue.categories.flatMap((c) => c.photos.map((p) => p.id)));
      for (const u of uploaded) if (live.has(u.id)) u.row.done('Live on the website.');
      if ([...ids].every((id) => live.has(id))) {
        status.textContent = '';
        await loadPhotos();
        showMessage(`${ids.size} photo${ids.size === 1 ? ' is' : 's are'} now on the website.`, true);
        return;
      }
    }
    status.textContent = 'Photos are uploaded but still being prepared. They will appear shortly. Refresh this page to check.';
  }

  // Wires up the category choice, file picker and drag and drop.
  function setUpUpload() {
    for (const radio of document.querySelectorAll('input[name="category-mode"]')) {
      radio.addEventListener('change', updateCategoryMode);
    }
    $('file-input').addEventListener('change', (e) => {
      uploadFiles(e.target.files);
      e.target.value = '';
    });
    const zone = $('drop-zone');
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragging'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragging');
      uploadFiles(e.dataTransfer.files);
    });
    $('filter-category').addEventListener('change', renderPhotos);
  }

  // ---------- Start ----------

  // Starts the console: applies the branding to the header (FR-32), checks configuration, then
  // resumes a saved session or shows the sign-in form.
  async function start() {
    if (window.GlazedBranding) {
      window.GlazedBranding.load({ tagline: false }).then((b) => {
        if (b && b.businessName) document.title = `Admin | ${b.businessName}`;
      });
    } else {
      document.documentElement.classList.remove('branding-pending');
    }
    if (!cfg || !Cognito) {
      showMessage('The admin console is not configured. Run scripts/deploy.ps1.');
      return;
    }
    state.pool = new Cognito.CognitoUserPool({ UserPoolId: cfg.userPoolId, ClientId: cfg.clientId });
    setUpSignIn();
    setUpUpload();
    window.addEventListener('hashchange', () => { if (!$('console-view').hidden) showTab(); });
    const session = await getSession();
    if (session) await enterConsole(session);
    else showView('sign-in-view');
  }

  // Helpers for admin-branding.js and admin-users.js, so they share one session and API client.
  window.GlazedAdmin = { api, showMessage, displayName, formatSize, postToS3, registerTab, config: cfg };

  // DOMContentLoaded fires after every deferred script has run, so all tabs are registered
  // before a saved session opens the console.
  document.addEventListener('DOMContentLoaded', start);
})();
