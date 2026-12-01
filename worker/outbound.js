// ============================================================
// Kimenő (partner-) hivatkozások – F-35
// worker/outbound.js
//
// A „Megnézem a webshopban” gomb nem közvetlenül a boltba visz,
// hanem a /api/go/:offerId végponton keresztül. Itt:
//   1. ellenőrizzük, hogy a cél valódi http(s) cím (a feedből
//      érkező URL megbízhatatlan adat),
//   2. ha a partnernek van affiliate-sablonja, abba illesztjük,
//      különben UTM-paraméterekkel látjuk el,
//   3. a kattintást személyes adat nélkül naplózzuk.
// Tiszta függvények, Node.js-ben tesztelhetők.
// ============================================================

export const UTM = {
  utm_source: "footballhu",
  utm_medium: "referral",
  utm_campaign: "arosszehasonlito",
};

export const SOURCES = ["termekoldal", "szinvaltozat", "bootsfinder", "lista", "egyeb"];

export function isSafeHttpUrl(value) {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const u = new URL(value);
    return (u.protocol === "https:" || u.protocol === "http:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function normalizeSource(src) {
  return SOURCES.includes(src) ? src : "egyeb";
}

// target: a termékoldal címe; affiliateTemplate: pl. "https://halozat.example/klikk?p=123&url={url}"
export function buildOutboundUrl(target, { affiliateTemplate = null, source = "egyeb" } = {}) {
  if (!isSafeHttpUrl(target)) return null;

  if (affiliateTemplate && affiliateTemplate.includes("{url}")) {
    const out = affiliateTemplate.replace("{url}", encodeURIComponent(target));
    return isSafeHttpUrl(out) ? out : null;
  }

  const u = new URL(target);
  // A bolt saját UTM-paramétereit nem írjuk felül.
  for (const [k, v] of Object.entries(UTM)) {
    if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  }
  if (!u.searchParams.has("utm_content")) u.searchParams.set("utm_content", normalizeSource(source));
  return u.toString();
}

// Keresőrobotok és előnézet-készítők kattintását nem számoljuk.
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|curl|wget|python-requests/i;
export function isBot(userAgent) {
  return !userAgent || BOT_RE.test(userAgent);
}

// Admin statisztika összesítése (a lekérdezés soraiból)
export function summarizeClicks(rows) {
  const total = rows.reduce((a, r) => a + r.n, 0);
  const group = (key) => {
    const m = new Map();
    for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + r.n);
    return [...m.entries()].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n);
  };
  return { total, by_partner: group("partner_name"), by_source: group("source"), by_boot: group("boot_name").slice(0, 10) };
}
