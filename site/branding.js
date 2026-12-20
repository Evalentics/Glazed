// Applies branding.json to a page: colours and fonts as CSS variables, logo, name, tagline, hero
// and footer (FR-26, FR-32). Used by the public site, the admin header and the editor preview.
// Font stacks come from /config.js, which deploy.ps1 copies from src/shared/config.js.
'use strict';

(function () {
  // Reads a font stack by its key, for example "Georgia". Falls back to the system font.
  function fontStack(key) {
    const fonts = (window.GLAZED_CONFIG && window.GLAZED_CONFIG.fontStacks) || {};
    return fonts[key] || 'system-ui, sans-serif';
  }

  // WCAG relative brightness of "#rrggbb". Same formula as src/shared/branding.js, which the
  // server uses; the browser cannot load that file without a build step.
  function luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // Contrast ratio between two colours, 1 to 21, rounded to 2 decimals.
  function contrastRatio(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }

  // Sets the colour and font variables on an element, for example <html> or the preview box.
  // CSSOM changes like this are allowed by the site's strict Content-Security-Policy.
  function setVariables(el, b) {
    el.style.setProperty('--color-primary', b.colors.primary);
    el.style.setProperty('--color-secondary', b.colors.secondary);
    el.style.setProperty('--color-background', b.colors.background);
    el.style.setProperty('--color-text', b.colors.text);
    el.style.setProperty('--font-heading', fontStack(b.fonts.heading));
    el.style.setProperty('--font-body', fontStack(b.fonts.body));
  }

  // Builds the site URL of a branding image key such as "branding/logo-ab12.webp".
  function assetUrl(key) {
    return key ? '/' + key : '';
  }

  // Fills a header: logo image, or the business name as text when there is no logo, plus the tagline.
  // Inputs: the header element and the branding. Elements used: .brand and .tagline (optional).
  function fillHeader(header, b, { tagline = true } = {}) {
    const link = header.querySelector('.brand');
    if (link) {
      link.replaceChildren();
      if (b.logo) {
        const img = document.createElement('img');
        img.src = assetUrl(b.logo);
        img.alt = b.businessName;
        link.append(img);
        link.classList.remove('brand-text');
      } else {
        link.textContent = b.businessName;
        link.classList.add('brand-text');
      }
    }
    const tag = header.querySelector('.tagline');
    if (tag && tagline) {
      tag.textContent = b.tagline;
      tag.hidden = !b.tagline;
    }
  }

  // Fills the hero banner: optional image and title. Hidden when both are empty.
  function fillHero(hero, b) {
    if (!hero) return;
    hero.replaceChildren();
    if (b.hero.image) {
      const img = document.createElement('img');
      img.src = assetUrl(b.hero.image);
      img.alt = '';
      hero.append(img);
    }
    if (b.hero.title) {
      const p = document.createElement('p');
      p.className = 'hero-title';
      p.textContent = b.hero.title;
      hero.append(p);
    }
    hero.hidden = !b.hero.image && !b.hero.title;
  }

  // Adds one contact line to a list. Inputs: list, label, text, and an optional link.
  function contactItem(list, label, value, href) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'contact-label';
    name.textContent = `${label}: `;
    li.append(name);
    if (href) {
      const a = document.createElement('a');
      a.href = href;
      a.textContent = value;
      if (href.startsWith('https://')) { a.target = '_blank'; a.rel = 'noopener'; }
      li.append(a);
    } else {
      const span = document.createElement('span');
      span.textContent = value;
      li.append(span);
    }
    list.append(li);
  }

  // Fills the footer: contact details, footer text and the copyright line.
  function fillFooter(footer, b) {
    if (!footer) return;
    footer.replaceChildren();
    const c = b.contact;
    if (c.phone || c.email || c.whatsapp || c.address) {
      const list = document.createElement('ul');
      list.className = 'contact';
      if (c.phone) contactItem(list, 'Phone', c.phone, 'tel:' + c.phone.replace(/[^0-9+]/g, ''));
      if (c.whatsapp) contactItem(list, 'WhatsApp', c.whatsapp, 'https://wa.me/' + c.whatsapp.replace(/\D/g, ''));
      if (c.email) contactItem(list, 'Email', c.email, 'mailto:' + c.email);
      if (c.address) contactItem(list, 'Address', c.address);
      footer.append(list);
    }
    if (b.footer) {
      const p = document.createElement('p');
      p.className = 'footer-text';
      p.textContent = b.footer;
      footer.append(p);
    }
    const copy = document.createElement('p');
    copy.textContent = `© ${new Date().getFullYear()} ${b.businessName}`;
    footer.append(copy);
  }

  // Points the browser tab icon at the branding favicon.
  function setFavicon(b) {
    if (!b.favicon) return;
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.append(link);
    }
    link.href = assetUrl(b.favicon);
  }

  // Loads /branding.json and applies it to the page. Options: { tagline } (false keeps the page's
  // own tagline, as in the admin header). Returns the branding, or null when it could not be loaded,
  // in which case the page keeps its built-in look. Always reveals the page at the end.
  async function load(options = {}) {
    try {
      const res = await fetch('/branding.json', { cache: 'no-cache' });
      if (!res.ok) return null;
      const b = await res.json();
      setVariables(document.documentElement, b);
      const header = document.querySelector('.site-header');
      if (header) fillHeader(header, b, options);
      fillHero(document.getElementById('hero'), b);
      fillFooter(document.querySelector('.site-footer'), b);
      setFavicon(b);
      return b;
    } catch (err) {
      console.error('Branding could not be loaded', err);
      return null;
    } finally {
      document.documentElement.classList.remove('branding-pending');
    }
  }

  window.GlazedBranding = { load, setVariables, fillHeader, fillHero, fillFooter, contrastRatio, assetUrl };
})();
