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
    // catInfo: categories, parents and any running change, from GET /categories (FR-43 to FR-48).
    // titles: each category by folder, from catInfo; savedTitles: names saved in this session.
    // changing: a category change is running; nameDialog/nameOpts: what the name dialog saves.
    catInfo: { categories: [], parents: [], renaming: null }, changing: false, nameDialog: null, nameOpts: null,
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
    $('app-version').hidden = id !== 'console-view' || !$('app-version-text').textContent;
  }

  // Writes the deployed version at the bottom of the console, for example "Glazed 1.2.0 ·
  // Developed by Evalentics Pvt. Ltd". The commit and deploy time show on hover, focus or tap of
  // the "i" button. "+ local changes" means the deploy was made from files not yet committed.
  function showVersion() {
    const b = cfg && cfg.build;
    if (!b || !b.version) return;
    const when = b.deployedAt ? new Date(b.deployedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'unknown';
    $('app-version-text').textContent = `Glazed ${b.version}`;
    $('build-details').textContent = `Commit ${b.commit}${b.dirty ? ' + local changes' : ''} \u00b7 Deployed ${when}`;
    // Esc hides the details (WCAG 1.4.13); the CSS shows them while the button has focus.
    $('build-info-button').addEventListener('keydown', (e) => { if (e.key === 'Escape') e.currentTarget.blur(); });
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
    await Promise.all([attachDetails(state.photos), loadTaps(), loadCategoryInfo()]);
    const names = categories();
    fillSelect($('existing-category'), names);
    fillSelect($('filter-category'), names, 'All categories');
    fillParentSelect($('new-parent'), $('new-parent').value, true);
    $('new-parent-name-row').hidden = $('new-parent').value !== '__new';
    state.syncRenameButton();
    if (!$('category-tree').closest('[data-panel]').hidden) renderCategoryTree();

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
      // Photo counts in the Categories tab change too; a category without photos disappears there.
      loadCategoryInfo();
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

  // ---------- Categories (FR-43 to FR-48) ----------

  // Loads category names, parents and subcategories, and whether a change is still running.
  // Keeps the last good copy when it cannot be loaded.
  async function loadCategoryInfo() {
    try {
      const res = await api('GET', '/categories');
      if (res.status === 200) {
        state.catInfo = res.data;
        state.titles = new Map(res.data.categories.map((c) => [c.folder, c]));
      }
    } catch {
      // Names fall back to ones made from the folder.
    }
  }

  // The parent with a given link, or undefined.
  function parentByLink(link) {
    return state.catInfo.parents.find((p) => p.link === link);
  }

  // The shown name of a category: "Birthday Cakes › Kids" for a subcategory, its name otherwise.
  // Names saved in this session are used until the list is reloaded.
  function categoryTitle(folder) {
    const c = state.titles.get(folder);
    if (!c) return state.savedTitles.get(folder) || displayName(folder);
    const p = c.parent && parentByLink(c.parent);
    return p ? `${p.name} \u203a ${c.name}` : c.name;
  }

  // Fills a select with "No parent" and every parent category. Inputs: select, chosen link, and
  // whether to add a "New parent category" choice.
  function fillParentSelect(select, chosen, withNew) {
    select.replaceChildren(new Option('No parent (top level)', ''));
    for (const p of [...state.catInfo.parents].sort((a, b) => a.name.localeCompare(b.name))) select.append(new Option(p.name, p.link));
    if (withNew) select.append(new Option('+ New parent category…', '__new'));
    select.value = chosen || '';
  }

  // Asks the server which link a name gives (FR-43, FR-46). The rules live only on the server, so
  // the browser never disagrees with it. Inputs: name and options { current, parent, kind }.
  // Returns { folder, exists, photos, title, usedBy } or { error }.
  async function suggestFolder(name, opts = {}) {
    const q = new URLSearchParams({ name });
    if (opts.current) q.set('current', opts.current);
    if (opts.parent) q.set('parent', opts.parent);
    if (opts.kind) q.set('kind', opts.kind);
    try {
      const res = await api('GET', `/categories/suggest?${q}`);
      if (res.status === 200) return res.data;
      return { error: (res.data && res.data.error) || 'That name cannot be used.' };
    } catch (err) {
      return { error: err.message === 'signed out' ? 'Signed out.' : 'Could not check the name. Please try again.' };
    }
  }

  // Shows the link a typed name will get, after the admin pauses typing. Inputs: the input, the
  // element for the preview, and a function returning the suggest options (current, parent, kind).
  // Returns a function that refreshes the preview, for when another field changes.
  function previewWhileTyping(input, out, options) {
    let timer = null;
    let seq = 0;
    const refresh = () => {
      clearTimeout(timer);
      const value = input.value;
      const opts = options ? options() : {};
      if (!value.trim() || opts.skip) { out.textContent = ''; return; }
      timer = setTimeout(async () => {
        const mine = ++seq;
        const r = await suggestFolder(value, opts);
        if (mine !== seq) return;
        out.classList.toggle('bad', Boolean(r.error || r.usedBy === 'parent'));
        if (r.error) { out.textContent = r.error; return; }
        const link = `Link: ${location.host}/#${r.folder}`;
        if (opts.kind === 'parent') out.textContent = r.exists ? `${link}. That name is already in use.` : link;
        else if (r.usedBy === 'parent') out.textContent = `${link}. That is a parent category's name; please choose another.`;
        else if (r.exists && r.folder !== opts.current) out.textContent = `${link}. "${r.title}" already exists with ${r.photos} photo${r.photos === 1 ? '' : 's'}.`;
        else out.textContent = link;
      }, 350);
    };
    input.addEventListener('input', refresh);
    return refresh;
  }

  // Reads the chosen category for an upload. A new category may go under an existing or a new
  // parent; a new parent is created here. Returns { name: folder, title, isNew, parent } or { error }.
  async function chosenCategory() {
    const isNew = document.querySelector('input[name="category-mode"]:checked').value === 'new';
    if (!isNew) {
      const folder = $('existing-category').value;
      return folder ? { name: folder, title: categoryTitle(folder), isNew: false } : { error: 'Please choose a category.' };
    }
    const typed = $('new-category').value;
    if (!typed.trim()) return { error: 'Please type a name for the new category.' };
    let parent = $('new-parent').value || null;
    if (parent === '__new') {
      const res = await api('POST', '/parents', { name: $('new-parent-name').value });
      if (res.status !== 200) return { error: (res.data && res.data.error) || 'The parent category could not be created.' };
      parent = res.data.link;
      await loadCategoryInfo();
    }
    const r = await suggestFolder(typed, { parent });
    if (r.error) return { error: r.error };
    if (r.usedBy === 'parent') return { error: 'That is a parent category\'s name. Please choose another name.' };
    return { name: r.folder, title: r.name, isNew: !r.exists, parent };
  }

  // Saves a new category's name and parent after its first upload.
  async function saveCategoryName(folder, name, parent) {
    try {
      const res = await api('PUT', '/categories', { folder, name, parent: parent || null });
      if (res.status === 200) state.savedTitles.set(folder, res.data.name);
    } catch {
      // The photos are uploaded; the name can be set later with Rename.
    }
  }

  // Shows a running category change and blocks other category actions until it is done.
  function setChanging(on) {
    state.changing = on;
    for (const b of document.querySelectorAll('.category-action')) b.disabled = on;
    $('categories-busy').hidden = !on;
  }

  // Waits until a queued category change is done (the builder has moved the files), then reloads
  // the lists. Input: the message to show when done.
  async function waitForChange(done) {
    setChanging(true);
    const started = Date.now();
    while (Date.now() - started < 180000) {
      await new Promise((r) => setTimeout(r, 3000));
      await loadCategoryInfo();
      if (!state.catInfo.renaming) {
        // The catalogue is written right after; give it a moment before reloading the photos.
        await new Promise((r) => setTimeout(r, 2000));
        setChanging(false);
        await loadPhotos();
        showMessage(done, true);
        return true;
      }
    }
    setChanging(false);
    showMessage('The change is taking longer than usual. Refresh this page in a minute to see it.');
    return false;
  }

  // Handles the answer to any category change: 200 saved, 202 moving, anything else an error.
  // Inputs: response, where to show errors, the dialog to close, and the message when done.
  async function afterChange(res, errorEl, dialog, done) {
    if (res.status === 200) {
      if (dialog) dialog.close();
      await loadPhotos();
      showMessage(`${done} The website shows it within about 30 seconds.`, true);
      return;
    }
    if (res.status === 202) {
      if (dialog) dialog.close();
      showMessage(`Moving ${res.data.photos} photo${res.data.photos === 1 ? '' : 's'}… This takes about a minute; uploads to the categories involved wait until it is done.`, true);
      await waitForChange(`${done} Old links still work.`);
      return;
    }
    errorEl.textContent = (res.data && res.data.error) || 'That did not work. Please try again.';
    errorEl.hidden = false;
    // The list on screen may be out of date, for example when photos were deleted meanwhile.
    if (res.status === 404 || res.status === 409) {
      await loadCategoryInfo();
      if (!$('category-tree').closest('[data-panel]').hidden) renderCategoryTree();
    }
  }

  // ---------- Rename or move a category ----------

  // Opens the rename dialog for a category (FR-44, FR-46). Input: folder; without one, the
  // category chosen in the photo filter is used.
  function openRename(folder) {
    folder = typeof folder === 'string' ? folder : $('filter-category').value;
    if (!folder) return;
    const c = state.titles.get(folder);
    state.renaming = { folder };
    $('rename-current').textContent = categoryTitle(folder);
    $('rename-name').value = c ? c.name : categoryTitle(folder);
    fillParentSelect($('rename-parent'), c && c.parent, false);
    $('rename-preview').textContent = `Link: ${location.host}/#${folder}`;
    $('rename-preview').classList.remove('bad');
    $('rename-error').hidden = true;
    $('rename-dialog').showModal();
    $('rename-name').select();
  }

  // Saves the rename or move. A merge into an existing category asks first (FR-45).
  async function saveRename(e) {
    e.preventDefault();
    const { folder } = state.renaming;
    const error = $('rename-error');
    const body = { folder, name: $('rename-name').value, parent: $('rename-parent').value || null };
    const button = e.submitter || $('rename-form').querySelector('button[type="submit"]');
    button.disabled = true;
    error.hidden = true;
    try {
      let res = await api('PUT', '/categories', body);
      if (res.status === 409 && res.data && res.data.merge) {
        const m = res.data.merge;
        const ok = window.confirm(`"${m.intoName}" already has ${m.existing} photo${m.existing === 1 ? '' : 's'}.\n\n`
          + `Merge the ${m.photos} photo${m.photos === 1 ? '' : 's'} of "${categoryTitle(folder)}" into it? This cannot be undone from the console.`);
        if (!ok) return;
        res = await api('PUT', '/categories', { ...body, merge: true });
      }
      await afterChange(res, error, $('rename-dialog'), 'Category saved.');
      if (res.status === 200 || res.status === 202) {
        $('filter-category').value = res.data.folder;
        renderPhotos();
      }
    } catch (err) {
      if (err.message !== 'signed out') { error.textContent = 'The category could not be saved. Please try again.'; error.hidden = false; }
    } finally {
      button.disabled = false;
    }
  }

  // ---------- Parents: create, rename, delete, nest (FR-46 to FR-48) ----------

  // Opens the small name dialog. Inputs: title, help text, starting value, suggest options, and the
  // function that saves (given the typed name, returns the API response).
  function openNameDialog(title, help, value, opts, save, done) {
    state.nameDialog = { save, done };
    $('name-title').textContent = title;
    $('name-help').textContent = help;
    $('name-input').value = value;
    state.nameOpts = opts;
    $('name-preview').textContent = '';
    $('name-error').hidden = true;
    $('name-dialog').showModal();
    $('name-input').select();
  }

  // Saves the name dialog.
  async function saveNameDialog(e) {
    e.preventDefault();
    const button = e.submitter || $('name-form').querySelector('button[type="submit"]');
    button.disabled = true;
    $('name-error').hidden = true;
    try {
      const res = await state.nameDialog.save($('name-input').value);
      await afterChange(res, $('name-error'), $('name-dialog'), state.nameDialog.done);
    } catch (err) {
      if (err.message !== 'signed out') { $('name-error').textContent = 'That did not work. Please try again.'; $('name-error').hidden = false; }
    } finally {
      button.disabled = false;
    }
  }

  // Makes a button for the categories tab. Inputs: label, aria label, click handler, extra class.
  function treeButton(label, aria, onClick, extra = 'secondary') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `button ${extra} category-action`;
    b.textContent = label;
    b.setAttribute('aria-label', aria);
    b.disabled = state.changing;
    b.addEventListener('click', onClick);
    return b;
  }

  // ---------- Priority (FR-53, FR-54) ----------

  const Prio = window.GlazedPriority;
  // Today in the shop's time zone, as "2026-12-15".
  const shopToday = () => Prio.today(cfg.timeZone);
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // Sorts categories the way visitors see them: priority 1 to 4 first, then A to Z.
  function byPriority(list) {
    return Prio.sort(list.map((c) => ({ ...c, title: c.name })), shopToday());
  }

  // A small label such as "Priority 1 · every year 15 Dec to 5 Jan · active now", or nothing for
  // normal. Input: priority or null. Returns an element.
  function priorityBadge(priority) {
    const span = document.createElement('span');
    if (!priority) return span;
    const d = Prio.describe(priority, shopToday());
    span.className = d.active ? 'priority-badge active' : 'priority-badge';
    span.textContent = d.text;
    return span;
  }

  // Draws the home page order as visitors see it today: parents that show on the site, and
  // categories without a parent (FR-53).
  function renderHomeOrder() {
    const info = state.catInfo;
    const day = shopToday();
    const cards = [
      ...info.parents.filter((p) => info.categories.some((c) => c.parent === p.link)).map((p) => ({ title: p.name, priority: p.priority, parent: true })),
      ...info.categories.filter((c) => !c.parent || !parentByLink(c.parent)).map((c) => ({ title: c.name, priority: c.priority })),
    ];
    const ol = $('home-order');
    ol.replaceChildren(...Prio.sort(cards, day).map((c) => {
      const li = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = c.title;
      const note = document.createElement('span');
      note.className = 'muted';
      note.textContent = `${c.parent ? ' (parent)' : ''} · ${Prio.describe(c.priority, day).text}`;
      li.append(name, note);
      return li;
    }));
    if (cards.length === 0) ol.append(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'No categories with photos yet.' }));
    const [y, m, d] = day.split('-').map(Number);
    $('home-order-date').textContent = `Today is ${d} ${MONTH_NAMES[m - 1]} ${y} in shop time.`;
  }

  // Sets the day and month lists of the yearly period. Inputs: "from" or "until", and "12-15" or null.
  function setDayMonth(which, md) {
    const [m, d] = md ? md.split('-') : ['', ''];
    $(`priority-${which}-month`).value = m;
    $(`priority-${which}-day`).value = d;
  }

  // Reads the priority dialog. Returns { level, from?, until?, yearly? } as the API expects.
  function readPriorityForm() {
    const level = Number($('priority-level').value);
    if (level === Prio.NORMAL || !$('priority-period').checked) return { level };
    if ($('priority-yearly').checked) {
      const md = (which) => {
        const m = $(`priority-${which}-month`).value;
        const d = $(`priority-${which}-day`).value;
        return m && d ? `${m}-${d}` : null;
      };
      return { level, yearly: true, from: md('from'), until: md('until') };
    }
    return { level, from: $('priority-from-date').value || null, until: $('priority-until-date').value || null };
  }

  // Shows the parts of the dialog that apply, and what the choice means today.
  function syncPriorityForm() {
    const normal = Number($('priority-level').value) === Prio.NORMAL;
    $('priority-period-row').hidden = normal;
    $('priority-dates').hidden = normal || !$('priority-period').checked;
    const yearly = $('priority-yearly').checked;
    $('priority-fixed').hidden = yearly;
    $('priority-yearly-days').hidden = !yearly;
    const v = readPriorityForm();
    const complete = v.level === Prio.NORMAL || !$('priority-period').checked || (v.yearly ? v.from && v.until : v.from || v.until);
    $('priority-preview').textContent = v.level === Prio.NORMAL ? 'Normal: shown A to Z after the categories with priority 1 to 4.'
      : complete ? Prio.describe(v, shopToday()).text : 'Choose the dates of the period.';
  }

  // Opens the priority dialog. Inputs: folder or parent link, its name, and its current priority.
  function openPriority(target, title, current) {
    state.priorityTarget = target;
    const p = current || null;
    $('priority-title').textContent = `Priority of "${title}"`;
    $('priority-level').value = String(p ? p.level : Prio.NORMAL);
    $('priority-period').checked = Boolean(p && (p.from || p.until));
    $('priority-yearly').checked = Boolean(p && p.yearly);
    $('priority-from-date').value = p && !p.yearly && p.from ? p.from : '';
    $('priority-until-date').value = p && !p.yearly && p.until ? p.until : '';
    setDayMonth('from', p && p.yearly ? p.from : null);
    setDayMonth('until', p && p.yearly ? p.until : null);
    $('priority-error').hidden = true;
    syncPriorityForm();
    $('priority-dialog').showModal();
    $('priority-level').focus();
  }

  // Saves a priority. Input: the values to send. Shows errors in the dialog.
  async function sendPriority(values, button) {
    button.disabled = true;
    $('priority-error').hidden = true;
    try {
      const res = await api('PUT', '/categories/priority', { target: state.priorityTarget, ...values });
      await afterChange(res, $('priority-error'), $('priority-dialog'), values.level === Prio.NORMAL ? 'Priority set back to normal.' : 'Priority saved.');
    } catch (err) {
      if (err.message !== 'signed out') { $('priority-error').textContent = 'The priority could not be saved. Please try again.'; $('priority-error').hidden = false; }
    } finally {
      button.disabled = false;
    }
  }

  // Wires up the priority dialog and fills its day and month lists.
  function setUpPriority() {
    for (const which of ['from', 'until']) {
      const day = $(`priority-${which}-day`);
      const month = $(`priority-${which}-month`);
      day.append(new Option('Day', ''), ...Array.from({ length: 31 }, (_, i) => new Option(String(i + 1), String(i + 1).padStart(2, '0'))));
      month.append(new Option('Month', ''), ...MONTH_NAMES.map((m, i) => new Option(m, String(i + 1).padStart(2, '0'))));
    }
    for (const id of ['priority-level', 'priority-period', 'priority-yearly', 'priority-from-date', 'priority-until-date', 'priority-from-day', 'priority-from-month', 'priority-until-day', 'priority-until-month']) {
      $(id).addEventListener('change', syncPriorityForm);
      $(id).addEventListener('input', syncPriorityForm);
    }
    $('priority-form').addEventListener('submit', (e) => {
      e.preventDefault();
      sendPriority(readPriorityForm(), e.submitter || $('priority-form').querySelector('button[type="submit"]'));
    });
    $('priority-reset').addEventListener('click', (e) => sendPriority({ level: Prio.NORMAL }, e.currentTarget));
    $('priority-cancel').addEventListener('click', () => $('priority-dialog').close());
  }

  // One row of the categories tab: a category with its photo count and actions.
  function categoryRow(c, top) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'tree-name';
    name.textContent = c.name;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = ` · ${c.photos} photo${c.photos === 1 ? '' : 's'} · /#${c.folder}`;
    const actions = document.createElement('span');
    actions.className = 'tree-actions';
    actions.append(
      treeButton('Priority', `Priority of ${c.name}`, () => openPriority(c.folder, c.name, c.priority)),
      treeButton('Rename / move', `Rename or move ${c.name}`, () => openRename(c.folder)),
    );
    if (top) {
      actions.append(treeButton('Move into a subcategory', `Make ${c.name} a parent category`, () => openNameDialog(
        `Make "${c.name}" a parent category`,
        `Its ${c.photos} photo${c.photos === 1 ? '' : 's'} move into a new subcategory with the name you type, for example "Classic". "${c.name}" then holds subcategories only. Codes and cake pages stay the same.`,
        'Classic', () => ({ parentName: c.name }),
        (child) => api('POST', '/categories/nest', { folder: c.folder, child }),
        `"${c.name}" is now a parent category.`,
      )));
    }
    li.append(name, meta, priorityBadge(c.priority), actions);
    return li;
  }

  // Draws the categories tab: parents with their subcategories, then top-level categories.
  function renderCategoryTree() {
    const tree = $('category-tree');
    tree.replaceChildren();
    const info = state.catInfo;
    const sorted = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name));
    for (const p of sorted(info.parents)) {
      const box = document.createElement('section');
      box.className = 'tree-parent';
      const head = document.createElement('div');
      head.className = 'tree-head';
      const h = document.createElement('h3');
      h.textContent = p.name;
      const link = document.createElement('span');
      link.className = 'muted';
      link.textContent = ` /#${p.link}`;
      h.append(link, priorityBadge(p.priority));
      const actions = document.createElement('span');
      actions.className = 'tree-actions';
      actions.append(
        treeButton('Priority', `Priority of parent ${p.name}`, () => openPriority(p.link, p.name, p.priority)),
        treeButton('Rename', `Rename parent ${p.name}`, () => openNameDialog(
          `Rename "${p.name}"`, 'Its subcategories move with it. Codes and cake pages stay the same, and old links keep working.',
          p.name, () => ({ kind: 'parent', current: p.link }),
          (name) => api('PUT', '/parents', { link: p.link, name }), 'Parent category renamed.',
        )),
        treeButton('Remove', `Remove parent ${p.name}`, async () => {
          if (!window.confirm(`Remove the parent "${p.name}"?\n\nNo photos are deleted. Its subcategories become top-level categories named "${p.name} / …".`)) return;
          await afterChange(await api('DELETE', '/parents', { link: p.link }), $('categories-error'), null, 'Parent category removed.');
        }, 'danger'),
      );
      head.append(h, actions);
      const ul = document.createElement('ul');
      ul.className = 'tree-list';
      // In the order visitors see them on the parent's page (FR-54).
      const children = byPriority(info.categories.filter((c) => c.parent === p.link));
      for (const c of children) ul.append(categoryRow(c, false));
      if (children.length === 0) {
        const li = document.createElement('li');
        li.className = 'muted';
        li.textContent = 'No subcategories yet. Upload photos into a new category under this parent, or move a category here with "Rename / move". Not shown on the website until it has photos.';
        ul.append(li);
      }
      box.append(head, ul);
      tree.append(box);
    }
    const top = sorted(info.categories.filter((c) => !c.parent || !parentByLink(c.parent)));
    if (top.length > 0) {
      const box = document.createElement('section');
      box.className = 'tree-parent';
      const h = document.createElement('h3');
      h.textContent = 'Categories without a parent';
      const ul = document.createElement('ul');
      ul.className = 'tree-list';
      for (const c of top) ul.append(categoryRow(c, true));
      box.append(h, ul);
      tree.append(box);
    }
    renderHomeOrder();
    setChanging(Boolean(info.renaming) || state.changing);
  }

  // Wires up the rename dialog, the name dialog, the new-parent form and the upload's parent picker.
  function setUpRename() {
    $('rename-start').addEventListener('click', () => openRename());
    $('rename-form').addEventListener('submit', saveRename);
    $('rename-cancel').addEventListener('click', () => $('rename-dialog').close());
    const renamePreview = previewWhileTyping($('rename-name'), $('rename-preview'),
      () => ({ current: state.renaming && state.renaming.folder, parent: $('rename-parent').value }));
    $('rename-parent').addEventListener('change', renamePreview);

    $('name-form').addEventListener('submit', saveNameDialog);
    $('name-cancel').addEventListener('click', () => $('name-dialog').close());
    previewWhileTyping($('name-input'), $('name-preview'), () => {
      const o = state.nameOpts ? state.nameOpts() : {};
      // A new subcategory under a parent that does not exist yet has no link to check.
      return o.parentName ? { skip: true } : o;
    });

    $('parent-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('POST', '/parents', { name: $('parent-new-name').value });
      if (res.status === 200) $('parent-new-name').value = '';
      await afterChange(res, $('categories-error'), null, 'Parent category created.');
    });
    previewWhileTyping($('parent-new-name'), $('parent-new-preview'), () => ({ kind: 'parent' }));

    const newPreview = previewWhileTyping($('new-category'), $('new-category-preview'), () => {
      const p = $('new-parent').value;
      return p === '__new' ? { skip: true } : { parent: p || null };
    });
    $('new-parent').addEventListener('change', () => {
      $('new-parent-name-row').hidden = $('new-parent').value !== '__new';
      newPreview();
    });

    // Rename works on one category, so the button follows the filter.
    const sync = () => { $('rename-start').hidden = !$('filter-category').value; };
    $('filter-category').addEventListener('change', sync);
    state.syncRenameButton = sync;
    // Photos may have been deleted or uploaded since the list was loaded, so reload it each time
    // the tab opens. The last list is drawn at once and redrawn when the new one arrives.
    registerTab('categories', false, async () => {
      renderCategoryTree();
      await loadCategoryInfo();
      renderCategoryTree();
    });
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

  // Checks a file in the browser before asking the server (FR-14). Photos larger than the upload
  // limit are allowed here, because they are shrunk first (FR-49). Returns an error message or null.
  function checkFile(file) {
    if (!cfg.photoTypes.includes(file.type)) return 'Not allowed: only JPEG, PNG and WebP photos can be uploaded.';
    if (file.size > SHRINK.inputMaxBytes) return `Too large: the limit is ${formatSize(SHRINK.inputMaxBytes)}.`;
    if (file.size === 0) return 'This file is empty.';
    return null;
  }

  // Photo shrinking settings from src/shared/config.js through config.js (FR-49).
  const SHRINK = (cfg && cfg.shrink) || { maxSide: 2500, inputMaxBytes: 50 * 1024 * 1024, quality: 0.9 };

  // Draws a photo smaller on a canvas and returns it as a Blob, or null when the browser cannot
  // write that type. Inputs: bitmap, size, type and quality.
  async function drawSmaller(bitmap, size, type, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    canvas.width = 0;
    canvas.height = 0;
    return blob && blob.type === type ? blob : null;
  }

  // Shrinks a photo in the browser so its longest side is at most SHRINK.maxSide pixels (FR-49).
  // Photos that are already small enough and within the upload limit are sent unchanged, so they
  // lose no quality. JPEG stays JPEG; PNG and WebP become WebP, which keeps transparency and is
  // much smaller. Browsers that cannot write WebP (older Safari) get JPEG.
  // Input: File. Returns a File. Throws an Error with a message for people when it cannot be read.
  async function shrinkImage(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error('This photo could not be read. It may be damaged, or not really a JPEG, PNG or WebP file.');
    }
    try {
      const size = window.GlazedBulk.shrinkSize(bitmap.width, bitmap.height, SHRINK.maxSide);
      if (!size.resize && file.size <= cfg.photoMaxBytes) return file;
      const wanted = file.type === 'image/jpeg' ? ['image/jpeg'] : ['image/webp', 'image/jpeg'];
      for (const quality of [SHRINK.quality, 0.8, 0.7]) {
        for (const type of wanted) {
          const blob = await drawSmaller(bitmap, size, type, quality);
          if (blob && blob.size <= cfg.photoMaxBytes) {
            const ext = cfg.photoTypes.includes(type) ? { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }[type] : 'jpg';
            return new File([blob], file.name.replace(/\.[^.]*$/, '') + `.${ext}`, { type });
          }
          if (blob) break;
        }
      }
      throw new Error(`This photo is still larger than ${formatSize(cfg.photoMaxBytes)} after shrinking. Please save it smaller and try again.`);
    } finally {
      bitmap.close();
    }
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
    item.bar.hidden = false;
    item.status.textContent = 'Preparing…';
    let id;
    let file;
    try {
      file = await shrinkImage(item.file);
      item.status.textContent = 'Uploading 0%';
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

    // Details are always saved, because they also keep the file's own name for spotting duplicate
    // uploads later (FR-51). The name is private and never shown on the website. Without details,
    // a failure here only loses the duplicate check, so the photo still counts as uploaded.
    item.status.textContent = item.details.empty ? 'Uploaded. Finishing…' : 'Uploaded. Saving details…';
    let saved = false;
    let reason = 'please try again';
    try {
      const res = await api('PUT', '/photos/meta', { category, id, ...item.details.values, originalName: item.file.name });
      if (res.status === 200) {
        saved = true;
        state.savedDetails.set(`${category}/${id}`, res.data.details);
      } else if (res.data && res.data.error) {
        reason = res.data.error;
      }
    } catch {
      // Handled below.
    }
    if (!saved && !item.details.empty) {
      finishCard(item, `Uploaded, but the details were not saved: ${reason}. Use Edit details on the photo.`, false);
      return { id, row: { done: () => {} } };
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
    if (category.isNew) await saveCategoryName(category.name, category.title, category.parent);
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
    showVersion();
    state.pool = new Cognito.CognitoUserPool({ UserPoolId: cfg.userPoolId, ClientId: cfg.clientId });
    setUpSignIn();
    setUpUpload();
    setUpDetails();
    setUpRename();
    setUpPriority();
    window.addEventListener('hashchange', () => { if (!$('console-view').hidden) showTab(); });
    const session = await getSession();
    if (session) await enterConsole(session);
    else showView('sign-in-view');
  }

  // Helpers for admin-branding.js and admin-users.js, so they share one session and API client.
  // admin-import.js also uses the photo shrinking, the category list and the photo list reload.
  window.GlazedAdmin = {
    api, showMessage, displayName, formatSize, postToS3, registerTab, config: cfg,
    shrinkImage, loadCategoryInfo, categoryInfo: () => state.catInfo, reload: () => loadPhotos(),
  };

  // DOMContentLoaded fires after every deferred script has run, so all tabs are registered
  // before a saved session opens the console.
  document.addEventListener('DOMContentLoaded', start);
})();
