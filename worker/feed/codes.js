// ============================================================
// Gyártói cikkszám (színváltozat-azonosító)
// worker/feed/codes.js
//
// Nike: DJ4978-760 (modell + színkód), Adidas: IF9464, Puma: 107563-01.
// Ugyanaz a kód két webshopban = ugyanaz a termék, ugyanabban a színben.
// A webshopok a termékoldal rejtett adataiban (mpn, sku), a címben, az
// azonosítóban, a termékoldal vagy a kép címében, vagy a leírásban írják.
// ============================================================

const NIKE_RE = /(?<![A-Z0-9])([A-Z]{2}\d{4})[-_ ]?(\d{3})(?![0-9])/gi;
const ADIDAS_RE = /(?<![A-Z0-9])([A-Z]{2}\d{4})(?![0-9A-Z])/gi;
const PUMA_RE = /(?<!\d)(10\d{4})[-_ ]?(\d{2})(?!\d)/g;

// A szövegben talált kódok, márka szerint (sorrendben; all: ismétléssel együtt)
function allCodes(text, brand) {
  const hay = String(text || "");
  const out = [];
  if (brand === "puma") {
    for (const m of hay.matchAll(PUMA_RE)) out.push(`${m[1]}-${m[2]}`);
  } else if (brand === "adidas") {
    for (const m of hay.matchAll(ADIDAS_RE)) out.push(m[1].toUpperCase());
    if (!out.length) for (const m of hay.matchAll(NIKE_RE)) out.push(m[1].toUpperCase()); // „JH7631_000”
  } else {
    for (const m of hay.matchAll(NIKE_RE)) out.push(`${m[1]}-${m[2]}`.toUpperCase());
    if (!out.length) for (const m of hay.matchAll(ADIDAS_RE)) out.push(m[1].toUpperCase());
  }
  return out;
}

export function codesIn(text, brand) {
  return [...new Set(allCodes(text, brand))];
}

// Egy feedtétel kódjai: előbb a gyűjtőtől kapott cikkszám, aztán a többi mező
export function extractCodes(it, brand) {
  const own = codesIn(it.mfr_code, brand);
  if (own.length) return own.slice(0, 1);
  return codesIn([it.external_id, it.product_url, it.title, it.image_url].filter(Boolean).join(" "), brand);
}

// A termékoldal HTML-jéből a fő termék kódja. Erős forrás: a rejtett adat
// (mpn, sku, productID), a <title>/og:title, a „cikkszám”-szerű címkék mellett
// álló érték. Gyenge forrás: az oldal egésze – csak ha egy kód egyértelműen
// a leggyakoribb (a kapcsolódó termékek kódjai ne zavarjanak be).
export function findMfrCode(html, brand, strong = []) {
  for (const s of strong) {
    const c = codesIn(s, brand);
    if (c.length) return c[0];
  }
  const h = String(html || "");
  const title = (h.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "";
  const og = (h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)/i) || [])[1] || "";
  const t = codesIn(`${title} ${og}`, brand);
  if (t.length) return t[0];
  const labelled = h.match(/(?:cikksz[áa]m|term[ée]kk[óo]d|gy[áa]rt[óo]i\s*k[óo]d|style\s*(?:code|no)?|article\s*(?:no|number)|item\s*no|modell?sz[áa]m)(?:[\s:#.\-–]|<[^>]{0,60}>){0,12}([A-Z0-9][A-Z0-9 _-]{4,14})/i);
  if (labelled) {
    const c = codesIn(labelled[1], brand);
    if (c.length) return c[0];
  }
  const counts = new Map();
  for (const code of allCodes(h, brand)) counts.set(code, (counts.get(code) || 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length && ranked[0][1] >= 2 && (!ranked[1] || ranked[0][1] >= 2 * ranked[1][1])) return ranked[0][0];
  return null;
}
