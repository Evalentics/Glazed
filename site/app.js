// Public catalogue. Loads catalogue.json once, then shows the home page or one category
// depending on the URL hash (for example /#wedding), and opens photos in a lightbox.
'use strict';

(function () {
  // siteName: the business name (replaced from branding.json); homeTitle: the home page's search title
  // written into the page by the catalogue builder (FR-55), kept when visitors come back to the home view.
  const ogName = document.querySelector('meta[property="og:site_name"]');
  const state = { categories: [], parents: [], redirects: {}, current: null, index: 0, opener: null, siteName: (ogName && ogName.content) || document.title, homeTitle: document.title };
  const $ = (id) => document.getElementById(id);

  // Turns a category name like "wedding-cakes" into "Wedding cakes" for display.
  function displayName(name) {
    const text = name.replace(/-/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // Builds the site URL of an image from its catalogue path, for example "thumbs/x/y.webp".
  function imageUrl(path) {
    return '/' + path;
  }

  // Alt text is the cake's name when it has one, otherwise the category name plus the photo number (NFR-7).
  function altText(category, i) {
    const photo = category.photos[i];
    return photo && photo.name ? photo.name : `${titleOf(category)} cake ${i + 1}`;
  }

  // Indian rupee format with lakh grouping, for example "₹1,200" or "₹1,25,000".
  const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  // Formats a photo's price with its note, for example "₹1,200 per kg". Returns '' without a price.
  function priceText(photo) {
    if (typeof photo.price !== 'number') return '';
    return photo.priceNote ? `${rupees.format(photo.price)} ${photo.priceNote}` : rupees.format(photo.price);
  }

  // Adds a paragraph with a class to a parent, only when there is text. Uses textContent, so
  // saved text can never become markup.
  function addText(parent, tag, className, text) {
    if (!text) return;
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    parent.append(el);
  }

  // Fetches catalogue.json. Returns the list of categories that have photos (FR-6).
  // A missing file (403 or 404 from CloudFront) means no photos yet, not an error.
  async function loadCategories() {
    const res = await fetch('/catalogue.json', { cache: 'no-cache' });
    if (res.status === 403 || res.status === 404) return [];
    if (!res.ok) throw new Error(`catalogue.json returned ${res.status}`);
    const data = await res.json();
    // Old category links keep working after a rename (FR-45).
    state.redirects = data.redirects || {};
    // Parent categories group subcategories (FR-46).
    state.parents = data.parents || [];
    return (data.categories || []).filter((c) => c.photos && c.photos.length > 0);
  }

  // The shown name of a category: its display name, or one made from the folder (FR-43).
  function titleOf(cat) {
    return cat.title || displayName(cat.name);
  }

  // Shows a short message under the content, or clears it when text is empty.
  function setStatus(text) {
    $('status').textContent = text;
  }

  // Creates an image element that loads only when it scrolls into view (FR-3).
  function lazyImage(src, alt) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    return img;
  }

  // Makes one card: cover photo, title and photo count, linking to a category or parent.
  // Inputs: list element, link, title, cover thumbnail path and count.
  function addCard(list, link, titleText, thumb, n) {
    const a = document.createElement('a');
    a.className = 'card';
    a.href = '#' + link;
    const title = document.createElement('h2');
    title.textContent = titleText;
    const count = document.createElement('p');
    count.className = 'muted';
    count.textContent = n === 1 ? '1 photo' : `${n} photos`;
    a.append(lazyImage(imageUrl(thumb), `${titleText} cakes`), title, count);
    const item = document.createElement('li');
    item.append(a);
    list.append(item);
  }

  // Draws the home page: one card per parent category and per category without a parent, with
  // its first photo and photo count, in alphabetical order (FR-1, FR-47).
  function renderHome() {
    const list = $('category-list');
    list.replaceChildren();
    const cards = [
      ...state.parents.map((p) => ({ link: p.name, title: p.title, thumb: p.cover, count: p.count, priority: p.priority })),
      ...state.categories.filter((c) => !parentOf(c)).map((c) => ({ link: c.name, title: titleOf(c), thumb: c.photos[0].thumb, count: c.count, priority: c.priority })),
    ];
    for (const c of sortCards(cards)) addCard(list, c.link, c.title, c.thumb, c.count);
    document.title = state.homeTitle;
    setStatus(cards.length === 0 ? 'Photos are coming soon.' : '');
  }

  // The parent of a category, if it has one that is shown on the site. Returns the parent or null.
  function parentOf(cat) {
    return (cat.parent && state.parents.find((p) => p.name === cat.parent)) || null;
  }

  // Orders cards: priority 1 to 4 first, then the rest, A to Z within each (FR-53, FR-54). Whether
  // a priority's period applies depends on today's date in the shop's time zone. Without
  // priority.js (an old cached page) the cards stay A to Z.
  function sortCards(cards) {
    const P = window.GlazedPriority;
    if (!P) return [...cards].sort((a, b) => a.title.localeCompare(b.title));
    return P.sort(cards, P.today((window.GLAZED_CONFIG || {}).timeZone));
  }
  // Draws a parent category: one card per subcategory, by priority then A to Z (FR-47, FR-54).
  function renderParent(p) {
    $('parent-title').textContent = p.title;
    const list = $('subcategory-list');
    list.replaceChildren();
    const cards = p.children.map((folder) => state.categories.find((x) => x.name === folder)).filter(Boolean)
      .map((c) => ({ link: c.name, title: titleOf(c), thumb: c.photos[0].thumb, count: c.count, priority: c.priority }));
    for (const c of sortCards(cards)) addCard(list, c.link, c.title, c.thumb, c.count);
    document.title = `${p.title} | ${state.siteName}`;
    setStatus('');
  }

  // Draws one category as a grid of thumbnails. Each thumbnail is a button that opens the lightbox (FR-2).
  function renderCategory(cat) {
    // A subcategory links back to its parent, a top-level category to the home page (FR-47).
    const parent = parentOf(cat);
    const back = $('category-back');
    back.href = parent ? `#${parent.name}` : '#';
    back.textContent = parent ? `\u2190 ${parent.title}` : '\u2190 All categories';
    $('category-title').textContent = titleOf(cat);
    $('category-count').textContent = cat.count === 1 ? '1 photo' : `${cat.count} photos`;
    const grid = $('photo-grid');
    grid.replaceChildren();
    cat.photos.forEach((photo, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'thumb';
      button.append(lazyImage(imageUrl(photo.thumb), altText(cat, i)));
      button.addEventListener('click', () => openLightbox(i, button));
      const item = document.createElement('li');
      item.append(button);
      // Name, price (FR-35) and code (FR-37) under the thumbnail, so customers can quote the code
      // on the phone. Only filled fields are shown.
      if (photo.name || priceText(photo) || photo.code) {
        const info = document.createElement('div');
        info.className = 'thumb-info';
        addText(info, 'p', 'thumb-name', photo.name);
        addText(info, 'p', 'thumb-price', priceText(photo));
        if (photo.soldOut) addText(info, 'p', 'sold-out', 'Sold out');
        addText(info, 'p', 'thumb-code', photo.code);
        item.append(info);
      }
      grid.append(item);
    });
    document.title = parent ? `${titleOf(cat)} | ${parent.title} | ${state.siteName}` : `${titleOf(cat)} | ${state.siteName}`;
    setStatus('');
  }

  // Shows the view that matches the URL hash. An empty hash is the home page (FR-5).
  // Input: moveFocus, true when the user navigated, so screen readers hear the new heading.
  function route(moveFocus) {
    if ($('lightbox').open) $('lightbox').close();
    let name = decodeURIComponent(location.hash.slice(1));
    const known = (n) => state.categories.some((c) => c.name === n) || state.parents.some((p) => p.name === n);
    // A renamed category's old link: show the new one and fix the address without a new history
    // entry, so the Back button still works (FR-45).
    if (name && !known(name) && state.redirects[name]) {
      name = state.redirects[name];
      history.replaceState(null, '', `#${name}`);
    }
    const cat = name ? state.categories.find((c) => c.name === name) : null;
    const parent = name && !cat ? state.parents.find((p) => p.name === name) : null;

    $('home-view').hidden = Boolean(cat || parent);
    $('parent-view').hidden = !parent;
    $('category-view').hidden = !cat;
    state.current = cat || null;

    if (cat) renderCategory(cat);
    else if (parent) renderParent(parent);
    else renderHome();
    if (name && !cat && !parent) setStatus('That category has no photos. Here are all our cakes.');

    window.scrollTo(0, 0);
    if (moveFocus) $(cat ? 'category-title' : parent ? 'parent-title' : 'home-title').focus();
  }

  // Puts photo number i of the current category into the lightbox and preloads the next one.
  function showPhoto(i) {
    const photos = state.current.photos;
    state.index = (i + photos.length) % photos.length;
    const photo = photos[state.index];
    const img = $('lightbox-image');
    img.src = imageUrl(photo.display);
    img.alt = altText(state.current, state.index);

    // Name, price and description under the large photo (FR-35), then the position.
    const caption = $('lightbox-caption');
    caption.replaceChildren();
    addText(caption, 'p', 'lightbox-name', photo.name);
    addText(caption, 'p', 'lightbox-price', priceText(photo));
    addText(caption, 'p', 'lightbox-description', photo.description);
    if (photo.soldOut) addText(caption, 'p', 'sold-out', 'Sold out for now');
    if (photo.code) addText(caption, 'p', 'lightbox-code', `Code: ${photo.code}`);
    if (photo.code) caption.append(cakeActions(photo));
    addText(caption, 'p', 'lightbox-count', `${state.index + 1} of ${photos.length}`);

    const single = photos.length === 1;
    $('lightbox-prev').hidden = single;
    $('lightbox-next').hidden = single;
    if (!single) new Image().src = imageUrl(photos[(state.index + 1) % photos.length].display);
  }

  // Builds the Order on WhatsApp and Share buttons for one cake (FR-39, FR-40). The order button
  // only appears when the shop has a WhatsApp number in its branding. Returns the element.
  function cakeActions(photo) {
    const O = window.GlazedOrder;
    const box = document.createElement('div');
    box.className = 'lightbox-actions';
    if (!O) return box;
    const url = O.cakeUrl(location.origin, photo.code);
    const link = O.orderLink(state.whatsapp, O.orderMessage(state.siteName, photo, url));
    // A sold-out cake keeps its photo but cannot be ordered (FR-41).
    if (link && !photo.soldOut) {
      const a = document.createElement('a');
      a.className = 'button order-button';
      a.href = link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Order on WhatsApp';
      const cfg = window.GLAZED_CONFIG || {};
      a.addEventListener('click', () => O.trackTap(cfg.apiUrl, photo.code));
      box.append(a);
    }
    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'button secondary';
    share.textContent = 'Share';
    const status = document.createElement('p');
    status.className = 'share-status';
    status.setAttribute('role', 'status');
    share.addEventListener('click', async () => {
      const title = photo.name || `Cake ${photo.code}`;
      status.textContent = O.shareStatus(await O.share({ title, text: `${title} from ${state.siteName}`, url }));
    });
    box.append(share, status);
    return box;
  }

  // Opens the lightbox at photo i. Input: index and the thumbnail button, so focus can return to it.
  function openLightbox(i, opener) {
    state.opener = opener;
    showPhoto(i);
    $('lightbox').showModal();
    $('lightbox-close').focus();
  }

  // Wires up lightbox buttons, arrow keys, backdrop clicks and swipes. Esc is handled by the dialog itself.
  function setUpLightbox() {
    const dialog = $('lightbox');
    $('lightbox-prev').addEventListener('click', () => showPhoto(state.index - 1));
    $('lightbox-next').addEventListener('click', () => showPhoto(state.index + 1));
    $('lightbox-close').addEventListener('click', () => dialog.close());

    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') showPhoto(state.index - 1);
      if (e.key === 'ArrowRight') showPhoto(state.index + 1);
    });
    // A click on the dark area around the photo (the dialog itself) closes it.
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      if (state.opener) state.opener.focus();
    });

    // Swipe left or right on phones to move between photos.
    let startX = null;
    dialog.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    dialog.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      startX = null;
      if (Math.abs(dx) > 50) showPhoto(state.index + (dx < 0 ? 1 : -1));
    });
  }

  // Starts the page: loads branding and the catalogue at the same time, draws the right view and
  // follows hash changes. Branding failing to load is not fatal; the page keeps its default look.
  async function start() {
    setUpLightbox();
    const branding = window.GlazedBranding ? window.GlazedBranding.load() : Promise.resolve(null);
    try {
      const [b, categories] = await Promise.all([branding, loadCategories()]);
      if (b && b.businessName) state.siteName = b.businessName;
      state.whatsapp = b && b.contact ? b.contact.whatsapp : '';
      state.categories = categories;
    } catch (err) {
      console.error(err);
      setStatus('Sorry, the catalogue could not be loaded. Please try again later.');
      return;
    }
    route(false);
    window.addEventListener('hashchange', () => route(true));
  }

  start();
})();
