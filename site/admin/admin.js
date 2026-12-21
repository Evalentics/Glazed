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

  // savedDetails: details saved in this session, by "category/id", shown until the catalogue catches up.
  // editing: the photo whose details form is open.
  // staged: photos chosen but not uploaded yet; finished: cards of the last upload, kept until new
  // photos are chosen; stageCount: makes unique input ids; uploading: true while an upload runs.
  const state = {
    // codes: cake code of each photo by "category/id", read from catalogue.json (FR-37).
    // taps: order tap counts by code (FR-42); recentDays: the window of the "recent" count.
    pool: null, pendingUser: null, photos: [], email: '', isSuper: false, savedDetails: new Map(), editing: null, codes: new Map(),
    taps: {}, recentDays: 30,
    // titles: category display names from catalogue.json; savedTitles: names saved in this session (FR-43).
    titles: new Map(), savedTitles: new Map(), renaming: null, syncRenameButton: () => {},
    staged: [], finished: [], stageCount: 0, uploading: false,
  };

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
    for (const n of names) select.append(new Option(categoryTitle(n), n));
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
    await Promise.all([attachDetails(state.photos), loadTaps()]);
    const names = categories();
    fillSelect($('existing-category'), names);
    fillSelect($('filter-category'), names, 'All categories');
    state.syncRenameButton();

    // With no categories yet, the only choice is to create one.
    const none = names.length === 0;
    document.querySelector('input[name="category-mode"][value="existing"]').disabled = none;
    if (none) document.querySelector('input[name="category-mode"][value="new"]').checked = true;
    updateCategoryMode();
    renderPhotos();
  }

  // Adds each photo's name, description and price from catalogue.json (FR-34). Details saved in this
  // session win, because the catalogue needs about 30 seconds to catch up after a save.
  async function attachDetails(photos) {
    const fromCatalogue = new Map();
    try {
      const res = await fetch('/catalogue.json', { cache: 'no-store' });
      if (res.ok) {
        for (const c of (await res.json()).categories) {
          for (const p of c.photos) {
            if (c.title) state.titles.set(c.name, c.title);
            const { name, description, price, priceNote, soldOut } = p;
            fromCatalogue.set(`${c.name}/${p.id}`, { name, description, price, priceNote, soldOut });
            if (p.code) state.codes.set(`${c.name}/${p.id}`, p.code);
          }
        }
      }
    } catch {
      // Without the catalogue the list still works; details just show as empty.
    }
    for (const p of photos) {
      const key = `${p.category}/${p.id}`;
      p.details = state.savedDetails.get(key) || fromCatalogue.get(key) || {};
    }
  }

  // Indian rupee format with lakh grouping, the same as on the public site.
  const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  // Formats a price with its note, for example "₹1,200 per kg". Returns '' without a price.
  function priceText(d) {
    if (typeof d.price !== 'number') return '';
    return d.priceNote ? `${rupees.format(d.price)} ${d.priceNote}` : rupees.format(d.price);
  }

  // Opens the details form for one photo.
  function openDetails(photo, opener) {
    const d = photo.details || {};
    state.editing = { photo, opener };
    $('details-thumb').src = photo.thumbUrl;
    $('d-name').value = d.name || '';
    $('d-description').value = d.description || '';
    state.updateDescriptionCount();
    $('d-price').value = typeof d.price === 'number' ? String(d.price) : '';
    $('d-priceNote').value = d.priceNote || '';
    $('d-soldOut').checked = Boolean(d.soldOut);
    $('details-error').hidden = true;
    $('details-dialog').showModal();
    $('d-name').focus();
  }

  // Reads and checks detail inputs, used by the edit form and the upload cards. The server checks
  // everything again (FR-34). Input: { name, description, price, priceNote } input elements.
  // Returns { values, empty } or { error, field } with the input to focus.
  function readDetailInputs(inputs) {
    const priceRaw = inputs.price.value.replace(/[,\s₹]/g, '');
    if (priceRaw && !/^[1-9][0-9]*$/.test(priceRaw)) {
      return { error: 'Please enter the price as a whole number of rupees, for example 1200.', field: inputs.price };
    }
    if (inputs.priceNote.value.trim() && !priceRaw) {
      return { error: 'A price note needs a price.', field: inputs.price };
    }
    const values = {
      name: inputs.name.value,
      description: inputs.description.value,
      price: priceRaw ? Number(priceRaw) : '',
      priceNote: inputs.priceNote.value,
      // Upload cards have no sold-out box; a new cake is always available.
      soldOut: Boolean(inputs.soldOut && inputs.soldOut.checked),
    };
    const empty = !values.name.trim() && !values.description.trim() && values.price === '' && !values.priceNote.trim() && !values.soldOut;
    return { values, empty };
  }

  // Saves the details form through the API and updates the list (FR-34).
  async function saveDetails(e) {
    e.preventDefault();
    const { photo } = state.editing;
    const error = $('details-error');
    const read = readDetailInputs({ name: $('d-name'), description: $('d-description'), price: $('d-price'), priceNote: $('d-priceNote'), soldOut: $('d-soldOut') });
    if (read.error) {
      error.textContent = read.error;
      error.hidden = false;
      read.field.focus();
      return;
    }
    const body = { category: photo.category, id: photo.id, ...read.values };
    const button = e.submitter || $('details-form').querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const res = await api('PUT', '/photos/meta', body);
      if (res.status === 200) {
        photo.details = res.data.details;
        state.savedDetails.set(`${photo.category}/${photo.id}`, res.data.details);
        $('details-dialog').close();
        renderPhotos();
        showMessage('Details saved. The website shows them within about 30 seconds.', true);
      } else {
        error.textContent = (res.data && res.data.error) || 'The details could not be saved.';
        error.hidden = false;
      }
    } catch (err) {
      if (err.message !== 'signed out') {
        error.textContent = 'The details could not be saved. Please try again.';
        error.hidden = false;
      } else {
        $('details-dialog').close();
      }
    } finally {
      button.disabled = false;
    }
  }

  // Flips a cake between sold out and available (FR-41). Only the flag is sent; the server keeps
  // the stored name, description and price, because this page's copy may be a little out of date.
  async function toggleSoldOut(photo, button) {
    const d = photo.details || {};
    const body = { category: photo.category, id: photo.id, soldOut: !d.soldOut };
    button.disabled = true;
    try {
      const res = await api('PATCH', '/photos/meta', body);
      if (res.status === 200) {
        photo.details = res.data.details;
        state.savedDetails.set(`${photo.category}/${photo.id}`, res.data.details);
        renderPhotos();
        showMessage(body.soldOut ? 'Marked sold out. The Order button disappears from the website within about 30 seconds.' : 'Marked available. The Order button is back within about 30 seconds.', true);
      } else {
        button.disabled = false;
        showMessage((res.data && res.data.error) || 'That did not work. Please try again.');
      }
    } catch (err) {
      button.disabled = false;
      if (err.message !== 'signed out') showMessage('That did not work. Please try again.');
    }
  }

  // Loads the order tap counts (FR-42). Failure is not fatal; the list just shows no counts.
  async function loadTaps() {
    try {
      const res = await api('GET', '/order-stats');
      if (res.status === 200) {
        state.taps = res.data.counts || {};
        state.recentDays = res.data.recentDays || 30;
      }
    } catch {
      // Keep the previous counts.
    }
  }

  // Wires up the details dialog. Esc and Cancel close it without saving.
  function setUpDetails() {
    state.updateDescriptionCount = addCounter($('d-description'));
    $('details-form').addEventListener('submit', saveDetails);
    $('details-cancel').addEventListener('click', () => $('details-dialog').close());
    $('details-dialog').addEventListener('close', () => {
      if (state.editing && state.editing.opener && state.editing.opener.isConnected) state.editing.opener.focus();
    });
  }

  // Draws the photos of the chosen category, newest first (FR-16).
  function renderPhotos() {
    const filter = $('filter-category').value;
    // Search by code or name, for example "RB-0012" or "0012" from an order message.
    const query = $('photo-search').value.trim().toLowerCase();
    const list = $('photo-list');
    list.replaceChildren();
    const shown = state.photos.filter((p) => {
      if (filter && p.category !== filter) return false;
      if (!query) return true;
      const code = (state.codes.get(`${p.category}/${p.id}`) || '').toLowerCase();
      return code.includes(query) || ((p.details && p.details.name) || '').toLowerCase().includes(query);
    });
    // The API returns newest first; "Most order taps" sorts by the last 30 days, then all time.
    if ($('photo-sort').value === 'taps') {
      const tapsOf = (p) => state.taps[state.codes.get(`${p.category}/${p.id}`)] || { total: 0, recent: 0 };
      shown.sort((a, b) => tapsOf(b).recent - tapsOf(a).recent || tapsOf(b).total - tapsOf(a).total);
    }
    $('photos-empty').hidden = shown.length > 0;
    $('photos-empty').textContent = query ? `No photo matches "${$('photo-search').value.trim()}".` : 'No photos yet.';

    for (const photo of shown) {
      const item = document.createElement('li');
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = `${categoryTitle(photo.category)} photo`;
      img.src = photo.thumbUrl;
      // The thumbnail does not exist for a few seconds after upload.
      img.addEventListener('error', () => {
        const pending = document.createElement('div');
        pending.className = 'pending';
        pending.textContent = 'Processing…';
        img.replaceWith(pending);
      }, { once: true });

      const d = photo.details || {};
      if (d.name) img.alt = d.name;
      const uploaded = new Date(photo.uploadedAt).toLocaleDateString();
      const label = d.name || `${categoryTitle(photo.category)} photo uploaded ${uploaded}`;

      const info = document.createElement('div');
      info.className = 'meta';
      const title = document.createElement('p');
      title.className = d.name ? 'photo-name' : 'photo-name empty';
      title.textContent = d.name || 'No name yet';
      const price = document.createElement('p');
      price.textContent = priceText(d);
      const where = document.createElement('p');
      where.textContent = `${categoryTitle(photo.category)} · ${uploaded}`;
      // The code is given by the catalogue builder, so a new photo has none for a few seconds.
      const code = document.createElement('p');
      code.className = 'photo-code';
      const codeText = state.codes.get(`${photo.category}/${photo.id}`);
      code.textContent = codeText || 'Code: being assigned';
      // Order taps, visible to admins only (FR-42).
      const taps = document.createElement('p');
      taps.className = 'photo-taps';
      const t = codeText && state.taps[codeText];
      taps.textContent = t ? `Order taps: ${t.total} (${t.recent} in ${state.recentDays} days)` : 'Order taps: 0';
      const badge = [];
      if (d.soldOut) {
        const s = document.createElement('p');
        s.className = 'sold-out';
        s.textContent = 'Sold out';
        badge.push(s);
      }
      info.append(title, ...badge, ...(price.textContent ? [price] : []), code, taps, where);

      const actions = document.createElement('div');
      actions.className = 'photo-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'button secondary';
      edit.textContent = 'Edit details';
      edit.setAttribute('aria-label', `Edit details of ${label}`);
      edit.addEventListener('click', () => openDetails(photo, edit));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'button danger';
      del.textContent = 'Delete';
      del.setAttribute('aria-label', `Delete ${label}`);
      del.addEventListener('click', () => deletePhoto(photo, del));
      // One click to stop or allow orders without opening the form (FR-41).
      const sold = document.createElement('button');
      sold.type = 'button';
      sold.className = 'button secondary';
      sold.textContent = d.soldOut ? 'Mark available' : 'Mark sold out';
      sold.setAttribute('aria-label', `${sold.textContent}: ${label}`);
      sold.addEventListener('click', () => toggleSoldOut(photo, sold));
      actions.append(edit, sold, del);

      item.append(img, info, actions);
      list.append(item);
    }
  }

  // Deletes a photo after the admin confirms (FR-17). A category with no photos left disappears (FR-18).
  async function deletePhoto(photo, button) {
    const last = state.photos.filter((p) => p.category === photo.category).length === 1;
    const warning = last ? `\n\nThis is the last photo in "${categoryTitle(photo.category)}", so the category will disappear.` : '';
    if (!window.confirm(`Delete this photo from "${categoryTitle(photo.category)}"?${warning}`)) return;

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
    state.syncRenameButton();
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

  // Asks the server which folder a display name gives (FR-43). The rules live only on the server,
  // so the browser never disagrees with it. Inputs: name and the current folder when renaming.
  // Returns { folder, exists, photos, title } or { error }.
  async function suggestFolder(name, current) {
    const q = `name=${encodeURIComponent(name)}${current ? `&current=${encodeURIComponent(current)}` : ''}`;
    try {
      const res = await api('GET', `/categories/suggest?${q}`);
      if (res.status === 200) return res.data;
      return { error: (res.data && res.data.error) || 'That name cannot be used.' };
    } catch (err) {
      return { error: err.message === 'signed out' ? 'Signed out.' : 'Could not check the name. Please try again.' };
    }
  }

  // Shows the link a typed name will get, after the admin pauses typing. Inputs: the input, the
  // element for the preview, the current folder (when renaming) and a function given each result.
  function previewWhileTyping(input, out, current, onResult) {
    let timer = null;
    let seq = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const value = input.value;
      if (!value.trim()) { out.textContent = ''; if (onResult) onResult(null); return; }
      timer = setTimeout(async () => {
        const mine = ++seq;
        const r = await suggestFolder(value, current && current());
        if (mine !== seq) return;
        if (r.error) {
          out.textContent = r.error;
          out.classList.add('bad');
        } else {
          out.classList.remove('bad');
          const link = `${location.host}/#${r.folder}`;
          out.textContent = r.exists && r.folder !== (current && current())
            ? `Link: ${link}. "${r.title}" already exists with ${r.photos} photo${r.photos === 1 ? '' : 's'}.`
            : `Link: ${link}`;
        }
        if (onResult) onResult(r);
      }, 350);
    });
  }

  // Reads the chosen category for an upload. A new category's display name becomes a folder through
  // the server. Returns { name: folder, title, isNew } or { error }.
  async function chosenCategory() {
    const isNew = document.querySelector('input[name="category-mode"]:checked').value === 'new';
    if (!isNew) {
      const folder = $('existing-category').value;
      return folder ? { name: folder, title: categoryTitle(folder), isNew: false } : { error: 'Please choose a category.' };
    }
    const typed = $('new-category').value;
    if (!typed.trim()) return { error: 'Please type a name for the new category.' };
    const r = await suggestFolder(typed);
    if (r.error) return { error: r.error };
    return { name: r.folder, title: r.name, isNew: !r.exists };
  }

  // Saves a category's display name, for example after the first upload into a new category.
  async function saveCategoryName(folder, name) {
    try {
      const res = await api('PUT', '/categories', { folder, name });
      if (res.status === 200) state.savedTitles.set(folder, res.data.name);
    } catch {
      // The photos are uploaded; the name can be set later with Rename.
    }
  }

  // The shown name of a category: one saved in this session, the one in catalogue.json, or one made
  // from the folder for categories never named (FR-43).
  function categoryTitle(folder) {
    return state.savedTitles.get(folder) || state.titles.get(folder) || displayName(folder);
  }

  // ---------- Rename ----------

  // Opens the rename dialog for the category chosen in the filter (FR-44).
  function openRename() {
    const folder = $('filter-category').value;
    if (!folder) return;
    state.renaming = { folder, suggestion: null };
    $('rename-current').textContent = categoryTitle(folder);
    $('rename-name').value = categoryTitle(folder);
    $('rename-preview').textContent = `Link: ${location.host}/#${folder}`;
    $('rename-preview').classList.remove('bad');
    $('rename-error').hidden = true;
    $('rename-dialog').showModal();
    $('rename-name').select();
  }

  // Waits until a rename shows in catalogue.json, then reloads the list on the new category.
  async function waitForRename(from, to) {
    const started = Date.now();
    while (Date.now() - started < 120000) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const cat = await (await fetch('/catalogue.json', { cache: 'no-store' })).json();
        const names = cat.categories.map((c) => c.name);
        if (names.includes(to) && !names.includes(from)) {
          await loadPhotos();
          $('filter-category').value = to;
          renderPhotos();
          showMessage(`Renamed to "${categoryTitle(to)}". Old links still work.`, true);
          $('rename-start').disabled = false;
          return;
        }
      } catch {
        // Try again.
      }
    }
    $('rename-start').disabled = false;
    showMessage('The rename is taking longer than usual. Refresh this page in a minute to see it.');
  }

  // Saves the rename. A merge into an existing category asks first (FR-45).
  async function saveRename(e) {
    e.preventDefault();
    const { folder } = state.renaming;
    const error = $('rename-error');
    const name = $('rename-name').value;
    const button = e.submitter || $('rename-form').querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      let res = await api('PUT', '/categories', { folder, name });
      if (res.status === 409 && res.data && res.data.merge) {
        const m = res.data.merge;
        const ok = window.confirm(`"${m.intoName}" already has ${m.existing} photo${m.existing === 1 ? '' : 's'}.\n\n`
          + `Merge the ${m.photos} photo${m.photos === 1 ? '' : 's'} of "${categoryTitle(folder)}" into it? This cannot be undone from the console.`);
        if (!ok) { button.disabled = false; return; }
        res = await api('PUT', '/categories', { folder, name, merge: true });
      }
      if (res.status === 200) {
        state.savedTitles.set(folder, res.data.name);
        $('rename-dialog').close();
        const keep = $('filter-category').value;
        fillSelect($('existing-category'), categories());
        fillSelect($('filter-category'), categories(), 'All categories');
        $('filter-category').value = keep;
        renderPhotos();
        showMessage('Name saved. The website shows it within about 30 seconds.', true);
      } else if (res.status === 202) {
        state.savedTitles.set(res.data.folder, res.data.name);
        $('rename-dialog').close();
        $('rename-start').disabled = true;
        showMessage(`Renaming… ${res.data.photos} photo${res.data.photos === 1 ? '' : 's'} are moving. This takes about a minute; uploads to this category wait until it is done.`, true);
        waitForRename(res.data.from, res.data.folder);
      } else {
        error.textContent = (res.data && res.data.error) || 'The category could not be renamed.';
        error.hidden = false;
      }
    } catch (err) {
      if (err.message !== 'signed out') { error.textContent = 'The category could not be renamed. Please try again.'; error.hidden = false; }
    } finally {
      button.disabled = false;
    }
  }

  // Wires up the rename button and dialog.
  function setUpRename() {
    $('rename-start').addEventListener('click', openRename);
    $('rename-form').addEventListener('submit', saveRename);
    $('rename-cancel').addEventListener('click', () => $('rename-dialog').close());
    previewWhileTyping($('rename-name'), $('rename-preview'), () => state.renaming && state.renaming.folder);
    previewWhileTyping($('new-category'), $('new-category-preview'), null);
    // Rename works on one category, so the button follows the filter.
    const sync = () => { $('rename-start').hidden = !$('filter-category').value; };
    $('filter-category').addEventListener('change', sync);
    state.syncRenameButton = sync;
  }

  // Longest cake description, from src/shared/config.js through config.js (FR-34).
  const DESCRIPTION_MAX = (cfg && cfg.descriptionMax) || 1000;

  // Adds a "120 / 1000" counter under a textarea, read out by screen readers when it changes.
  // Returns a function that refreshes it, for when the value is set by code.
  function addCounter(textarea) {
    textarea.maxLength = DESCRIPTION_MAX;
    const counter = document.createElement('p');
    counter.className = 'char-count';
    counter.setAttribute('aria-live', 'polite');
    if (!textarea.id) textarea.id = `ta-${Math.random().toString(36).slice(2)}`;
    counter.id = `${textarea.id}-count`;
    textarea.setAttribute('aria-describedby', counter.id);
    const update = () => {
      const n = textarea.value.length;
      counter.textContent = `${n} / ${DESCRIPTION_MAX}`;
      counter.classList.toggle('near', n >= DESCRIPTION_MAX * 0.9);
    };
    textarea.addEventListener('input', update);
    textarea.after(counter);
    update();
    return update;
  }

  // Makes a labelled input or textarea for a staged photo card. Inputs: card number, field key,
  // label text, and attributes. Returns { wrap, input }.
  function detailField(n, key, label, attrs) {
    const wrap = document.createElement('div');
    wrap.className = `field field-${key}`;
    const lab = document.createElement('label');
    lab.htmlFor = `u${n}-${key}`;
    lab.textContent = label;
    const input = document.createElement(attrs.rows ? 'textarea' : 'input');
    input.id = `u${n}-${key}`;
    for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
    wrap.append(lab, input);
    return { wrap, input };
  }

  // Adds a card for one chosen file to the review list: preview, optional details and a Remove
  // button (FR-34). Invalid files get a card with the reason and are never uploaded.
  // Returns the staged item.
  function stageFile(file) {
    const n = ++state.stageCount;
    const item = { file, problem: checkFile(file), url: null, el: document.createElement('li') };
    item.el.className = item.problem ? 'staged error' : 'staged';

    const head = document.createElement('div');
    head.className = 'staged-head';
    if (!item.problem) {
      // A local preview, so the admin can see which cake they are naming. Needs img-src blob: in the CSP.
      item.url = URL.createObjectURL(file);
      const img = document.createElement('img');
      img.className = 'staged-thumb';
      img.src = item.url;
      img.alt = '';
      head.append(img);
    }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = `${file.name} (${formatSize(file.size)})`;
    item.remove = document.createElement('button');
    item.remove.type = 'button';
    item.remove.className = 'button secondary';
    item.remove.textContent = 'Remove';
    item.remove.setAttribute('aria-label', `Remove ${file.name}`);
    item.remove.addEventListener('click', () => unstage(item));
    head.append(name, item.remove);

    item.bar = document.createElement('progress');
    item.bar.max = 100;
    item.bar.value = 0;
    item.bar.hidden = true;
    item.bar.setAttribute('aria-label', `Upload progress for ${file.name}`);
    item.status = document.createElement('p');
    item.status.className = 'state';
    item.status.textContent = item.problem || '';
    item.el.append(head);

    if (!item.problem) {
      const fields = document.createElement('div');
      fields.className = 'staged-fields';
      const f = {
        name: detailField(n, 'name', 'Cake name', { type: 'text', maxlength: '60', placeholder: 'optional' }),
        price: detailField(n, 'price', 'Price in ₹', { type: 'text', inputmode: 'numeric', maxlength: '9', placeholder: 'optional' }),
        priceNote: detailField(n, 'priceNote', 'Price note', { type: 'text', maxlength: '20', placeholder: 'e.g. per kg' }),
        description: detailField(n, 'description', 'Description', { rows: '4', maxlength: String(DESCRIPTION_MAX), placeholder: 'optional' }),
      };
      item.inputs = { name: f.name.input, price: f.price.input, priceNote: f.priceNote.input, description: f.description.input };
      addCounter(f.description.input);
      fields.append(f.name.wrap, f.price.wrap, f.priceNote.wrap, f.description.wrap);
      item.el.append(fields);
    }
    item.el.append(item.bar, item.status);
    $('upload-list').append(item.el);
    return item;
  }

  // Takes a file off the review list and frees its preview.
  function unstage(item) {
    if (item.url) URL.revokeObjectURL(item.url);
    item.el.remove();
    state.staged = state.staged.filter((s) => s !== item);
    updateUploadButton();
  }

  // Shows the Upload button with the number of photos ready, or hides it when there are none.
  function updateUploadButton() {
    const ready = state.staged.filter((s) => !s.problem).length;
    $('upload-actions').hidden = state.staged.length === 0;
    $('upload-start').disabled = ready === 0 || state.uploading;
    $('upload-start').textContent = ready === 1 ? 'Upload 1 photo' : `Upload ${ready} photos`;
    $('upload-clear').disabled = state.uploading;
  }

  // Adds chosen or dropped files to the review list. Cards left from an earlier upload are cleared first.
  function addFiles(fileList) {
    if (state.uploading) { showMessage('Please wait until the current upload has finished.'); return; }
    if (state.finished.length) {
      for (const item of state.finished) { if (item.url) URL.revokeObjectURL(item.url); item.el.remove(); }
      state.finished = [];
    }
    for (const file of fileList) state.staged.push(stageFile(file));
    showMessage('');
    updateUploadButton();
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

  // Marks a staged card as finished, good or bad. Inputs: item, message, and whether it worked.
  function finishCard(item, text, ok) {
    item.status.textContent = text;
    item.el.classList.add(ok ? 'done' : 'error');
    if (!ok) item.bar.hidden = true;
  }

  // Uploads one staged photo, then saves its details if any were entered. The details are saved
  // only after S3 has the photo, because details without a photo are removed by the catalogue builder.
  // Returns { id, row } for the catalogue wait, or null when the photo was not uploaded.
  async function uploadOne(item, category) {
    const { file } = item;
    item.bar.hidden = false;
    item.status.textContent = 'Uploading 0%';
    let id;
    try {
      const res = await api('POST', '/upload-url', { category, contentType: file.type, fileSize: file.size });
      if (res.status !== 200) { finishCard(item, (res.data && res.data.error) || 'The upload was refused.', false); return null; }
      await postToS3(res.data, file, (pct) => { item.bar.value = pct; item.status.textContent = `Uploading ${pct}%`; });
      id = res.data.key.split('/')[2].split('.')[0];
    } catch (err) {
      finishCard(item, err.message === 'signed out' ? 'Signed out before the upload finished.' : err.message, false);
      return null;
    }
    item.bar.value = 100;
    const row = { done: (text) => finishCard(item, text, true) };

    if (!item.details.empty) {
      item.status.textContent = 'Uploaded. Saving details…';
      try {
        const res = await api('PUT', '/photos/meta', { category, id, ...item.details.values });
        if (res.status === 200) {
          state.savedDetails.set(`${category}/${id}`, res.data.details);
        } else {
          finishCard(item, `Uploaded, but the details were not saved: ${(res.data && res.data.error) || 'please try again'}. Use Edit details on the photo.`, false);
          return { id, row: { done: () => {} } };
        }
      } catch (err) {
        finishCard(item, 'Uploaded, but the details were not saved. Use Edit details on the photo.', false);
        return { id, row: { done: () => {} } };
      }
    }
    row.done('Uploaded. Preparing the photo…');
    return { id, row };
  }

  // Uploads every valid staged photo with its details, a few at a time, then waits for them to
  // appear in the catalogue (FR-13, FR-24, FR-34).
  async function uploadFiles() {
    const items = state.staged.filter((s) => !s.problem);
    if (items.length === 0) return;
    const category = await chosenCategory();
    if (category.error) { showMessage(category.error); return; }

    // Check every card first, so a typo in one price does not leave half the photos uploaded.
    for (const item of items) {
      item.details = readDetailInputs(item.inputs);
      if (item.details.error) {
        item.status.textContent = item.details.error;
        item.el.classList.add('invalid');
        item.details.field.focus();
        showMessage(`Please fix the details of ${item.file.name}.`);
        return;
      }
      item.el.classList.remove('invalid');
      item.status.textContent = '';
    }
    showMessage('');

    state.uploading = true;
    for (const item of state.staged) {
      item.remove.disabled = true;
      for (const input of Object.values(item.inputs || {})) input.disabled = true;
    }
    updateUploadButton();

    const results = [];
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const item = items[next++];
        results.push(await uploadOne(item, category.name));
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, items.length) }, worker));

    // The cards stay visible with their result until new photos are chosen.
    state.finished = state.staged;
    state.staged = [];
    state.uploading = false;
    updateUploadButton();

    const uploaded = results.filter(Boolean);
    if (uploaded.length === 0) return;
    // A new category gets the display name the admin typed, now that it holds a photo (FR-43).
    if (category.isNew) await saveCategoryName(category.name, category.title);
    // The new category is now an existing one.
    document.querySelector('input[name="category-mode"][value="existing"]').checked = true;
    $('new-category').value = '';
    $('new-category-preview').textContent = '';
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
      const live = new Map(catalogue.categories.flatMap((c) => c.photos.map((p) => [p.id, p.code])));
      for (const u of uploaded) {
        if (live.has(u.id)) u.row.done(live.get(u.id) ? `Live on the website as ${live.get(u.id)}.` : 'Live on the website.');
      }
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
      addFiles(e.target.files);
      e.target.value = '';
    });
    const zone = $('drop-zone');
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragging'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragging');
      addFiles(e.dataTransfer.files);
    });
    $('upload-start').addEventListener('click', uploadFiles);
    $('upload-clear').addEventListener('click', () => { for (const item of [...state.staged]) unstage(item); });
    $('filter-category').addEventListener('change', renderPhotos);
    $('photo-search').addEventListener('input', renderPhotos);
    $('photo-sort').addEventListener('change', renderPhotos);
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
    setUpDetails();
    setUpRename();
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
