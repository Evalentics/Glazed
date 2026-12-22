// Branding editor for super admins (#branding, FR-25 to FR-30). Loads the saved settings, shows a
// live preview while editing, checks colour contrast, uploads images and saves through the API.
'use strict';

(function () {
  const A = window.GlazedAdmin;
  const B = window.GlazedBranding;
  const $ = (id) => document.getElementById(id);
  if (!A || !B) return;

  // Form field id -> place in branding.json.
  const FIELDS = [
    ['b-businessName', 'businessName'], ['b-tagline', 'tagline'], ['b-heroTitle', 'hero.title'],
    ['b-primary', 'colors.primary'], ['b-secondary', 'colors.secondary'],
    ['b-background', 'colors.background'], ['b-text', 'colors.text'],
    ['b-heading', 'fonts.heading'], ['b-body', 'fonts.body'],
    ['b-phone', 'contact.phone'], ['b-whatsapp', 'contact.whatsapp'], ['b-email', 'contact.email'],
    ['b-address', 'contact.address'], ['b-footer', 'footer'],
    ['b-seoTitle', 'seo.title'], ['b-seoDescription', 'seo.description'], ['b-seoArea', 'seo.area'],
    ['b-seoGoogleProfile', 'seo.googleProfile'],
  ];
  // Upload kind -> place in branding.json.
  const ASSETS = { logo: 'logo', favicon: 'favicon', hero: 'hero.image' };
  const MIN_CONTRAST = 4.5;

  const state = { loaded: false, saved: null, defaults: null, assets: {} };

  // Reads a dotted path such as "colors.primary" from an object.
  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
  // Writes a dotted path into an object.
  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    keys.reduce((o, k) => (o[k] = o[k] || {}), obj)[last] = value;
  }

  // Puts a branding object into the form and redraws the preview.
  function fillForm(b) {
    for (const [id, path] of FIELDS) $(id).value = getPath(b, path) || '';
    for (const [kind, path] of Object.entries(ASSETS)) state.assets[kind] = getPath(b, path) || '';
    renderAssets();
    renderPreview();
  }

  // Builds a branding object from the form. The server validates it again before saving (FR-27).
  function readForm() {
    const b = JSON.parse(JSON.stringify(state.saved || state.defaults));
    for (const [id, path] of FIELDS) setPath(b, path, $(id).value.trim());
    for (const [kind, path] of Object.entries(ASSETS)) setPath(b, path, state.assets[kind] || '');
    return b;
  }

  // Shows each image's thumbnail, or "None", and whether it can be removed.
  function renderAssets() {
    for (const row of document.querySelectorAll('.asset-row')) {
      const key = state.assets[row.dataset.kind];
      const img = row.querySelector('.asset-thumb');
      img.hidden = !key;
      if (key) img.src = B.assetUrl(key);
      row.querySelector('.asset-none').hidden = Boolean(key);
      row.querySelector('.asset-remove').hidden = !key;
    }
  }

  // Lists contrast results for text and links on the background (FR-30). Returns the warnings.
  function renderContrast(b) {
    const list = $('contrast');
    list.replaceChildren();
    const warnings = [];
    for (const [label, fg] of [['Text on background', b.colors.text], ['Primary (links, buttons) on background', b.colors.primary]]) {
      const ratio = B.contrastRatio(fg, b.colors.background);
      const ok = ratio >= MIN_CONTRAST;
      const li = document.createElement('li');
      li.className = ok ? 'ok' : 'warn';
      li.textContent = `${label}: ${ratio}:1 ${ok ? '(good)' : `(below ${MIN_CONTRAST}:1, may be hard to read)`}`;
      list.append(li);
      if (!ok) warnings.push(li.textContent);
    }
    return warnings;
  }

  // Redraws the preview box from the current form values.
  function renderPreview() {
    const b = readForm();
    const preview = $('branding-preview');
    B.setVariables(preview, b);
    B.fillHeader(preview.querySelector('.site-header'), b);
    B.fillHero(preview.querySelector('.hero'), b);
    B.fillFooter(preview.querySelector('.site-footer'), b);
    renderContrast(b);
  }

  // Fills the two font pickers, each option shown in its own font.
  function fillFonts(fonts) {
    const stacks = (A.config && A.config.fontStacks) || {};
    for (const id of ['b-heading', 'b-body']) {
      const select = $(id);
      select.replaceChildren();
      for (const f of fonts) {
        const opt = new Option(f, f);
        if (stacks[f]) opt.style.fontFamily = stacks[f];
        select.append(opt);
      }
    }
  }

  // Loads the saved settings the first time the tab opens. If the tab is opened again while that
  // request is still running, the same request is reused, so a late answer never overwrites edits.
  function activate() {
    if (!state.loading) state.loading = load().finally(() => { if (!state.loaded) state.loading = null; });
    return state.loading;
  }

  async function load() {
    let res;
    try {
      res = await A.api('GET', '/branding');
    } catch (err) {
      if (err.message !== 'signed out') A.showMessage('Branding could not be loaded. Please refresh the page.');
      return;
    }
    if (res.status !== 200) { A.showMessage((res.data && res.data.error) || 'Branding could not be loaded.'); return; }
    state.saved = res.data.branding;
    state.defaults = res.data.defaults;
    fillFonts(res.data.fonts);
    fillForm(state.saved);
    state.loaded = true;
  }

  // Saves the form. Low contrast asks for confirmation but is allowed (FR-30).
  async function save(e) {
    e.preventDefault();
    const b = readForm();
    if (!b.businessName) { A.showMessage('Business name is required.'); $('b-businessName').focus(); return; }
    const warnings = renderContrast(b);
    if (warnings.length && !window.confirm(`Some colours may be hard to read:\n\n${warnings.join('\n')}\n\nSave anyway?`)) return;

    const button = $('branding-form').querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const res = await A.api('PUT', '/branding', b);
      if (res.status === 204) {
        state.saved = b;
        // Show the new look in the admin header right away (FR-32).
        B.setVariables(document.documentElement, b);
        B.fillHeader(document.querySelector('.admin-header'), b, { tagline: false });
        A.showMessage('Saved. Visitors see the change within about a minute.', true);
      } else {
        A.showMessage((res.data && res.data.error) || 'Branding could not be saved.');
      }
    } catch (err) {
      if (err.message !== 'signed out') A.showMessage('Branding could not be saved. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  // Uploads a logo, favicon or hero image and puts it in the form (not saved until Save).
  async function uploadAsset(row, file) {
    const kind = row.dataset.kind;
    const types = (A.config && A.config.assetTypes) || [];
    const max = (A.config && A.config.assetMaxBytes) || 1024 * 1024;
    if (!types.includes(file.type)) { A.showMessage('Images must be PNG, JPEG, WebP or SVG.'); return; }
    if (file.size > max) { A.showMessage(`That image is ${A.formatSize(file.size)}. The limit is ${A.formatSize(max)}.`); return; }

    const none = row.querySelector('.asset-none');
    none.hidden = false;
    none.textContent = 'Uploading…';
    try {
      const res = await A.api('POST', '/branding/asset-url', { kind, contentType: file.type, fileSize: file.size });
      if (res.status !== 200) throw new Error((res.data && res.data.error) || 'The upload was refused.');
      await A.postToS3(res.data, file, (pct) => { none.textContent = `Uploading ${pct}%`; });
      state.assets[kind] = res.data.key;
      A.showMessage('Image uploaded. Press Save to use it on the site.', true);
    } catch (err) {
      if (err.message !== 'signed out') A.showMessage(err.message);
    } finally {
      none.textContent = kind === 'logo' ? 'None. The business name is shown as text.' : 'None';
      renderAssets();
      renderPreview();
    }
  }

  // Wires up the form, the preview and the image buttons.
  function setUp() {
    const form = $('branding-form');
    form.addEventListener('input', renderPreview);
    form.addEventListener('change', renderPreview);
    form.addEventListener('submit', save);
    $('branding-undo').addEventListener('click', () => {
      fillForm(state.saved);
      A.showMessage('Changes undone.', true);
    });
    $('branding-reset').addEventListener('click', () => {
      fillForm(state.defaults);
      A.showMessage('Default look loaded into the form. Press Save to apply it (FR-29).', true);
    });
    for (const row of document.querySelectorAll('.asset-row')) {
      row.querySelector('input[type="file"]').addEventListener('change', (e) => {
        if (e.target.files[0]) uploadAsset(row, e.target.files[0]);
        e.target.value = '';
      });
      row.querySelector('.asset-remove').addEventListener('click', () => {
        state.assets[row.dataset.kind] = '';
        renderAssets();
        renderPreview();
      });
    }
  }

  setUp();
  A.registerTab('branding', true, activate);
})();
