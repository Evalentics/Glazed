// Order and share helpers for the public site and the cake pages (FR-39, FR-40): the WhatsApp
// order message, the wa.me link, and sharing a cake link. Also loaded by the unit tests in Node.
/* global module */
'use strict';

(function (root) {
  // Link of a cake's own page. Inputs: site origin such as "https://raasabake.com" and the code.
  function cakeUrl(origin, code) {
    return `${origin}/cake/${code}/`;
  }

  // The message a customer sends to the shop. The price is left out on purpose: the shop owner
  // knows it, and an old message could show an outdated price. Inputs: business name, the cake
  // { code, name? } and its link. Returns the text.
  function orderMessage(businessName, cake, url) {
    const what = cake.name ? `${cake.name} (${cake.code})` : `Cake ${cake.code}`;
    return `Hi ${businessName}, I'd like to order this cake:\n${what}\n${url}`;
  }

  // Builds the wa.me link that opens a chat with the shop with the message filled in.
  // Input: the shop's WhatsApp number with country code (any format) and the message.
  // Returns the link, or '' when there is no usable number, so the button can stay hidden.
  function orderLink(whatsapp, message) {
    const digits = String(whatsapp || '').replace(/\D/g, '');
    if (digits.length < 6) return '';
    return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
  }

  // Counts one Order tap for a cake, for the shop's statistics (FR-42). Fire and forget: it never
  // delays opening WhatsApp. sendBeacon with text/plain needs no CORS preflight. Each cake is
  // counted once per browser tab session, so repeated taps by one visitor count once.
  // Inputs: API base URL from config.js and the cake code.
  function trackTap(apiUrl, code) {
    try {
      if (!apiUrl || !root.navigator || !root.navigator.sendBeacon) return;
      const seen = `glazed-tap-${code}`;
      if (root.sessionStorage && root.sessionStorage.getItem(seen)) return;
      root.navigator.sendBeacon(`${apiUrl}/order-tap`, new Blob([JSON.stringify({ code })], { type: 'text/plain' }));
      if (root.sessionStorage) root.sessionStorage.setItem(seen, '1');
    } catch {
      // Counting must never break ordering.
    }
  }

  // Shares a cake link: the phone's own share menu when there is one, otherwise copies the link.
  // Input: { title, text, url }. Returns "shared", "copied", "cancelled" or "failed".
  async function share(data) {
    if (root.navigator && root.navigator.share) {
      try {
        await root.navigator.share(data);
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
      }
    }
    try {
      await root.navigator.clipboard.writeText(data.url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }

  // Text shown after a share attempt, or '' when nothing needs saying.
  function shareStatus(result) {
    return { copied: 'Link copied. Paste it into WhatsApp or any app.', failed: 'Could not share. Copy the address from the browser.' }[result] || '';
  }

  const api = { cakeUrl, orderMessage, orderLink, trackTap, share, shareStatus };
  root.GlazedOrder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
