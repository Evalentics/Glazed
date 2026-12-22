// Search engine support (FR-55 to FR-57): the home page's title, description and link-preview
// tags, schema.org data for the shop (Bakery) and each cake (Product), robots.txt and sitemap.xml.
// Pure logic with no AWS calls, so it can be unit tested. The catalogue builder writes the results.

// Escapes text for HTML content and attribute values.
function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Escapes text for XML (sitemap).
function xml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}

// Makes a JSON-LD block. "<" is written as \u003c so text such as "</script>" in a cake name can
// never end the block early. A data block is not run by the browser, so the strict CSP allows it.
function ldScript(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

// Cuts text to a length at a word boundary, adding "…". Inputs: text and maximum length.
function cut(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

// The home page title and description, from the Search engines settings or, when empty, from the
// business name, tagline and area. Input: branding. Returns { title, description }.
function homeText(b) {
  const seo = b.seo || {};
  const area = seo.area ? ` in ${seo.area}` : '';
  const title = seo.title || `${b.businessName}${b.tagline ? ` | ${b.tagline}` : ''}${area}`;
  const description = seo.description || cut(`${b.businessName}${area}: ${b.tagline || 'cakes'}. Browse our cakes and order on WhatsApp.`, 160);
  return { title, description };
}

// The address as schema.org parts. The Indian PIN code (6 digits) is taken from the text; the
// rest stays as the street address. Input: address text. Returns a PostalAddress or null.
function postalAddress(text) {
  // Line breaks become ", " unless the line already ends with a comma.
  const t = String(text || '').replace(/,?\s*\n\s*/g, ', ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const pin = /\b(\d{6})\b/.exec(t);
  return { '@type': 'PostalAddress', streetAddress: t, ...(pin ? { postalCode: pin[1] } : {}), addressCountry: 'IN' };
}

// schema.org data for the shop, so search engines know it is a bakery with this address and phone.
// The phone is the Phone setting, or the WhatsApp number when there is none.
// Inputs: branding and siteUrl. Returns an object.
function bakery(b, siteUrl) {
  const c = b.contact || {};
  const seo = b.seo || {};
  const image = b.logo || (b.hero && b.hero.image);
  const address = postalAddress(c.address);
  const phone = c.phone || c.whatsapp;
  return {
    '@context': 'https://schema.org',
    '@type': 'Bakery',
    name: b.businessName,
    url: `${siteUrl}/`,
    ...(b.tagline ? { description: b.tagline } : {}),
    ...(image ? { image: `${siteUrl}/${image}`, logo: `${siteUrl}/${image}` } : {}),
    ...(phone ? { telephone: phone } : {}),
    ...(c.email ? { email: c.email } : {}),
    ...(address ? { address } : {}),
    ...(seo.area ? { areaServed: seo.area } : {}),
    ...(seo.googleProfile ? { sameAs: [seo.googleProfile] } : {}),
  };
}

// The tags written into the home page between the seo markers: title, description, canonical
// link, link-preview tags and the Bakery data. Inputs: branding and siteUrl. Returns HTML.
function homeHead(b, siteUrl) {
  const { title, description } = homeText(b);
  const image = (b.hero && b.hero.image) || b.logo;
  return [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(siteUrl)}/">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${esc(b.businessName)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(siteUrl)}/">`,
    ...(image ? [`<meta property="og:image" content="${esc(siteUrl)}/${esc(image)}">`] : []),
    ldScript(bakery(b, siteUrl)),
  ].map((l) => `  ${l}`).join('\n');
}

const START = '<!-- seo:start -->';
const END = '<!-- seo:end -->';

// Puts the tags into the home page, replacing whatever is between the markers, so it can be run
// again on its own output. Inputs: page HTML and the tags. Returns the new HTML, or null when the
// markers are missing (an old page), so nothing is broken.
function injectHome(html, head) {
  const a = html.indexOf(START);
  const z = html.indexOf(END);
  if (a < 0 || z < a) return null;
  return `${html.slice(0, a + START.length)}\n${head}\n  ${html.slice(z)}`;
}

// schema.org data for one cake, so search results can show its price and whether it is in stock.
// Google wants a price for product results, so a cake without a price gets none.
// Inputs: photo { code, name?, description?, price?, soldOut? }, page URL, image URL, business name
// and category title. Returns an object or null.
function product(photo, url, image, businessName, categoryTitle) {
  if (typeof photo.price !== 'number') return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: photo.name || `${categoryTitle} cake`,
    sku: photo.code,
    image: [image],
    ...(photo.description ? { description: cut(photo.description, 500) } : {}),
    category: categoryTitle,
    brand: { '@type': 'Brand', name: businessName },
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'INR',
      price: photo.price,
      availability: photo.soldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      seller: { '@type': 'Organization', name: businessName },
    },
  };
}

// robots.txt: everything may be crawled except the admin console, and the sitemap is named.
function robots(siteUrl) {
  return `# Written by the catalogue builder (FR-56). Do not edit; it is rewritten.\nUser-agent: *\nDisallow: /admin/\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

// sitemap.xml: the home page and every cake page. Category links use "#", which search engines
// treat as the home page, so they are not listed. Inputs: siteUrl and cake codes. Returns XML.
function sitemap(siteUrl, codes) {
  const urls = [`${siteUrl}/`, ...[...codes].sort().map((c) => `${siteUrl}/cake/${c}/`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${xml(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

module.exports = { homeText, homeHead, injectHome, bakery, product, ldScript, robots, sitemap, postalAddress, START, END };
