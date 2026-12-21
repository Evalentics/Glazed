// Category priority (FR-53, FR-54): which categories show first on the home page and inside a
// parent. Each card has a priority from 1 (first) to 5 (normal, the default). Cards with priority
// 1 to 4 come first, by priority, then the rest; equal priorities are sorted A to Z. A priority
// may apply only during a period: fixed dates, or day and month that repeat every year.
// Used by the public site and the admin console, and by the unit tests in Node. No DOM here.
/* global module */
'use strict';

(function (root) {
  const NORMAL = 5;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Today's date in the shop's time zone, as "2026-12-15", so periods start and end at the
  // shop's midnight wherever the visitor is. Inputs: time zone (default India) and a Date.
  function today(timeZone, now = new Date()) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    } catch {
      return now.toISOString().slice(0, 10);
    }
  }

  // Whether a year has 29 February.
  const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

  // A yearly day as this year sees it: 29 February counts as 28 February in other years.
  function yearlyDay(md, year) {
    return md === '02-29' && !isLeap(year) ? '02-28' : md;
  }

  // Whether a priority applies today. Inputs: priority { level, from?, until?, yearly? } and today
  // ("2026-12-15"). Without a period it always applies. A yearly period whose start is later in
  // the year than its end crosses New Year, for example 15 Dec to 5 Jan.
  function isActive(p, day) {
    if (!p) return false;
    if (!p.from && !p.until) return true;
    if (!p.yearly) return (!p.from || day >= p.from) && (!p.until || day <= p.until);
    const year = Number(day.slice(0, 4));
    const md = day.slice(5);
    const from = yearlyDay(p.from, year);
    const until = yearlyDay(p.until, year);
    return from <= until ? md >= from && md <= until : md >= from || md <= until;
  }

  // The priority that counts today: the level while its period applies, otherwise normal (5).
  function level(p, day) {
    return p && isActive(p, day) ? p.level : NORMAL;
  }

  // Sorts cards for the home page or a parent's page. Inputs: cards [{ title, priority? }] and
  // today. Returns a new array: priority 1 to 4 first by priority, then the rest; A to Z within.
  function sort(cards, day) {
    return [...cards].sort((a, b) => level(a.priority, day) - level(b.priority, day) || a.title.localeCompare(b.title));
  }

  // "15 Dec 2026" or "15 Dec" for a stored date. Inputs: date text and whether it is yearly.
  function dateText(d, yearly) {
    const parts = d.split('-').map(Number);
    const [y, m, day] = yearly ? [null, parts[0], parts[1]] : parts;
    return `${day} ${MONTHS[m - 1]}${y ? ` ${y}` : ''}`;
  }

  // Describes a priority for the admin console, for example
  // "Priority 1 · every year 15 Dec to 5 Jan · active now". Inputs: priority and today.
  // Returns { text, active }; text is "Normal" without a priority.
  function describe(p, day) {
    if (!p) return { text: 'Normal (5)', active: false };
    const active = isActive(p, day);
    const parts = [`Priority ${p.level}`];
    if (p.from || p.until) {
      const y = p.yearly;
      if (p.from && p.until) parts.push(`${y ? 'every year ' : ''}${dateText(p.from, y)} to ${dateText(p.until, y)}`);
      else if (p.from) parts.push(`from ${dateText(p.from, y)}`);
      else parts.push(`until ${dateText(p.until, y)}`);
      if (active) parts.push('active now');
      else if (!y && p.until && day > p.until) parts.push('ended, so normal now');
      else parts.push(`not active now, so normal until ${dateText(p.from, y)}`);
    }
    return { text: parts.join(' \u00b7 '), active };
  }

  const api = { NORMAL, today, isActive, level, sort, describe };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GlazedPriority = api;
})(typeof window !== 'undefined' ? window : globalThis);
