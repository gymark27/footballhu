// ============================================================
// Színváltozatok egy modellen belül
// worker/variants.js
//
// A modellhez párosított webshoptételeket színváltozatonként csoportosítja:
// azonos gyártói cikkszám = ugyanaz a szín (több webshopból is); cikkszám
// nélkül minden tétel külön változat. Minden ajánlat a saját termékoldalára
// mutat, saját képpel, árral és méretekkel.
// ============================================================

import { extractCodes } from "./feed/codes.js";
import { canonSurfacePhrases } from "./feed/normalize.js";

const SURFACE_AT = /(?:^|\s)(?:FG|AG|SG|MG|TF|TT|IC|IN|IT)(?:\/(?:FG|AG|SG|MG|TF|TT|IC|IN|IT))*(?:-?PRO)?(?=\s|$|[,;)])/gi;
const NOISE = /(?<![\p{L}\d])(stoplis|éles|eles|terem|salakcipő|salakcipo|futballcipők?|focicipők?|teremcipő|cipő|férfi|női|unisex|ac|anti-clog|p)(?![\p{L}\d])/giu;

// A szín(változat) neve a címből: ami a talpjelölés után áll
// („… FG Electric Stealth - Core Black/Karbon” → „Electric Stealth – Core Black/Karbon”)
export function colorwayLabel(title, colors = null) {
  const t = canonSurfacePhrases(String(title || ""));
  let last = -1, len = 0;
  for (const m of t.matchAll(SURFACE_AT)) { last = m.index; len = m[0].length; }
  let rest = last >= 0 ? t.slice(last + len) : "";
  rest = rest
    .replace(/(?<![A-Z0-9])[A-Z]{2}\d{4}(?:[-_ ]\d{3})?(?![0-9])/gi, " ") // cikkszám
    .replace(/(?<!\d)10\d{4}[-_ ]\d{2}(?!\d)/g, " ")
    .replace(/\b\d{2}([,.]\d)?(\s?[12]\/3)?\b/g, " ")                    // méret
    .replace(NOISE, " ")
    // méret-/hossz-maradék („43-1-327-5cm”): betű nélküli (a „cm”-et nem számítva) szavak
    .split(/\s+/).filter((w) => !/\d/.test(w) || /\p{L}/u.test(w.replace(/cm/gi, ""))).join(" ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—:,/]+|[\s\-–—:,/]+$/g, "")
    .trim();
  if (rest.length >= 3) return rest.slice(0, 80);
  if (colors) return String(colors).split(",").map((c) => c.trim()).filter(Boolean).join("/");
  return null;
}

export function groupVariants(items) {
  const groups = new Map();
  for (const it of items) {
    const code = extractCodes(it, it.brand)[0] || null;
    const key = code ? `c:${code}` : `i:${it.id}`;
    if (!groups.has(key)) groups.set(key, { key, code, label: null, image: null, offers: [] });
    const g = groups.get(key);
    const sale = it.sale_price_huf && it.sale_price_huf < it.price_huf ? it.sale_price_huf : null;
    const label = colorwayLabel(it.title, it.colors);
    if (label && (!g.label || label.length > g.label.length)) g.label = label;
    if (it.image_url && /^https:\/\//i.test(it.image_url) && (!g.image || (it.in_stock && !g.imageInStock))) {
      g.image = { url: it.image_url, source: it.partner_name };
      g.imageInStock = Boolean(it.in_stock);
    }
    g.offers.push({
      item_id: it.id, partner_name: it.partner_name, price_huf: sale ?? it.price_huf,
      is_sale: Boolean(sale), in_stock: Boolean(it.in_stock),
      sizes: it.eu_size ? String(it.eu_size).split(",").map((s) => s.trim()).filter(Boolean) : [],
      has_link: Boolean(it.product_url), product_url: it.product_url,
    });
  }
  return [...groups.values()]
    .map((g0) => {
      const g = { ...g0 };
      delete g.imageInStock;
      g.offers.sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || (a.price_huf ?? Infinity) - (b.price_huf ?? Infinity));
      const prices = g.offers.filter((o) => o.in_stock && o.price_huf).map((o) => o.price_huf);
      return { ...g, min_price: prices.length ? Math.min(...prices) : null, in_stock: g.offers.some((o) => o.in_stock) };
    })
    .sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || (a.min_price ?? Infinity) - (b.min_price ?? Infinity));
}
