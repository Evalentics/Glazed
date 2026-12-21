// Script of a cake's own page (/cake/<code>/, FR-38 to FR-40): applies branding and wires up
// the Order on WhatsApp and Share buttons. The page content itself is static HTML.
'use strict';

(function () {
  const page = document.getElementById('cake');
  const O = window.GlazedOrder;
  if (!page || !O) return;
  const cake = { code: page.dataset.code, name: page.dataset.name };
  const url = O.cakeUrl(location.origin, cake.code);

  // Shows the order button once the shop's WhatsApp number is known from branding.json.
  async function start() {
    const b = window.GlazedBranding ? await window.GlazedBranding.load() : null;
    const business = (b && b.businessName) || document.querySelector('.brand').textContent;
    const link = O.orderLink(b && b.contact && b.contact.whatsapp, O.orderMessage(business, cake, url));
    const order = document.getElementById('order');
    // A sold-out cake cannot be ordered (FR-41); its page says so instead.
    if (link && page.dataset.soldOut !== 'true') {
      order.href = link;
      order.target = '_blank';
      order.rel = 'noopener';
      order.hidden = false;
      const cfg = window.GLAZED_CONFIG || {};
      order.addEventListener('click', () => O.trackTap(cfg.apiUrl, cake.code));
    }
    document.getElementById('share').addEventListener('click', async () => {
      const title = cake.name || `Cake ${cake.code}`;
      const result = await O.share({ title, text: `${title} from ${business}`, url });
      document.getElementById('share-status').textContent = O.shareStatus(result);
    });
  }

  start();
})();
