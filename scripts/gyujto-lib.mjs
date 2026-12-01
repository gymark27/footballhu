// ============================================================
// FootballHu – webshop-gyűjtő: tiszta segédfüggvények
// scripts/gyujto-lib.mjs
//
// Hálózat és fájlrendszer nélkül, ezért egységtesztelhetők
// (tests/gyujto.test.mjs). A letöltést a webshop-gyujto.mjs végzi.
// ============================================================

import { parseProductPage, firstImage } from "../worker/feed/parsers.js";
import { extractAttributes, normalizeText, parsePrice, normalizeSizeLabel, descriptionHints } from "../worker/feed/normalize.js";
import { sortSizes } from "../worker/feed/importer.js";
import { findMfrCode } from "../worker/feed/codes.js";

export const DEFAULT_MODEL_WORDS = [
  "mercurial", "vapor", "superfly", "phantom", "tiempo", "predator", "copa", "f50",
  "crazyfast", "speedportal", "speedflow", "ultra", "future", "king",
];
export const DEFAULT_BRANDS = ["nike", "adidas", "puma"];

const JUNIOR = ["jr", "j", "junior", "gyerek", "gyermek", "kids", "kid", "youth", "ps", "gs", "td", "baby"];
const NOT_BOOT = ["zokni", "sipcsontvedo", "labda", "mez", "kesztyu", "kapuskesztyu", "socks", "sock", "shin",
  "ball", "jersey", "gloves", "glove", "taska", "bag", "nadrag", "short", "polo", "melegito", "sapka",
  "fuzo", "talpbetet", "poster", "kulacs", "hatizsak", "polotriko", "dzseki", "kabat", "pulover",
  "guard", "guards", "shinguard", "shinguards", "shinpad", "shinpads", "sleeve", "sleeves", "backpack"];

// ------------------------------------------------------------
// URL-szűrés: érdemes-e letölteni (a cím alapján futballcipőnek tűnik)
// ------------------------------------------------------------
export function urlTokens(url) {
  try {
    const u = new URL(url);
    return normalizeText(decodeURIComponent(u.pathname + " " + u.search)).split(" ").filter(Boolean);
  } catch {
    return [];
  }
}

// Összetett szavakban is: „sportkesztyu”, „focilabda”, „sipcsontvedok”
const NOT_BOOT_STEMS = ["kesztyu", "sipcsontved", "zokni", "focilabda", "kosarlabda", "teremlabda", "taska", "hatizsak", "kulacs", "gloves"];

// A cím futballcipőre utal: talpjelölés (FG, AG, TF…) vagy cipőt jelentő szó.
const BOOT_SIGNAL = ["fg", "ag", "sg", "mg", "tf", "tt", "ic", "in", "it", "turf", "indoor", "focicipo", "futballcipo",
  "stoplis", "teremcipo", "terepcipo", "mufuves", "cipo", "cipok", "boot", "boots", "cleats"];

// shop: { host, productUrlPattern, filterByUrl, modelWords, requireBootSignal }
export function isCandidateUrl(url, shop = {}) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (shop.host && u.hostname.replace(/^www\./, "") !== shop.host.replace(/^www\./, "")) return false;
  if (/\.(jpe?g|png|webp|gif|svg|pdf|css|js|xml|gz)$/i.test(u.pathname)) return false;
  if (shop.productUrlPattern && !new RegExp(shop.productUrlPattern, "i").test(url)) return false;
  if (shop.excludeUrlPattern && new RegExp(shop.excludeUrlPattern, "i").test(url)) return false;
  if (shop.filterByUrl === false) return true;
  const tks = new Set(urlTokens(url));
  const words = shop.modelWords || DEFAULT_MODEL_WORDS;
  if (!words.some((w) => tks.has(w))) return false;
  if (shop.requireBootSignal !== false && !BOOT_SIGNAL.some((w) => tks.has(w))) return false;
  if (JUNIOR.some((w) => tks.has(w))) return false;
  if (NOT_BOOT.some((w) => tks.has(w))) return false;
  if ([...tks].some((t) => NOT_BOOT_STEMS.some((st) => t.includes(st)))) return false;
  return true;
}

// Kézzel összegyűjtött terméklinkek (soronként egy; # után megjegyzés)
export function parseUrlList(text) {
  return [...new Set(String(text || "").split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim()).filter((l) => /^https?:\/\//i.test(l)))];
}

// ------------------------------------------------------------
// Oldaltérkép (sitemap.xml): oldaltérkép-index vagy URL-lista
// ------------------------------------------------------------
export function parseSitemap(xml) {
  const text = String(xml || "");
  const locs = [...text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decodeXml(m[1]));
  const isIndex = /<sitemapindex[\s>]/i.test(text);
  return isIndex ? { sitemaps: locs, urls: [] } : { sitemaps: [], urls: locs };
}

function decodeXml(s) {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

// Az oldaltérkép-indexből előre a termékoldaltérképek; a blog, kategória,
// márka és tartalmi oldaltérképek kimaradnak, ha van termékes.
export function prioritizeSitemaps(list) {
  // Csak a fájlnevet nézzük („sitemap” szóban ne találjon „item”-et), szóhatárral.
  const score = (u) => {
    let name = u.toLowerCase();
    try { name = new URL(u).pathname.toLowerCase(); } catch { /* relatív */ }
    const w = (re) => new RegExp(`(^|[^a-z])(${re})([^a-z]|$)`).test(name);
    // WooCommerce: product_tag, product_cat, product_brand – ezek nem termékoldalak
    if (w("(products?[_-](tags?|cat|categor(y|ies)|brands?))")) return 2;
    if (w("products?|termek|termekek|goods|sku")) return 0;
    if (w("blog|posts?|news|hirek|cms|pages?|oldalak|category|categories|kategoria|kategoriak|brands?|marka|markak|manufacturers?|tags?|authors?|images?|videos?")) return 2;
    return 1;
  };
  const sorted = [...new Set(list)].sort((a, b) => score(a) - score(b));
  const hasProduct = sorted.some((u) => score(u) === 0);
  return hasProduct ? sorted.filter((u) => score(u) === 0) : sorted.filter((u) => score(u) < 2);
}

// ------------------------------------------------------------
// Hivatkozások egy kategóriaoldalról (tartalék, ha nincs oldaltérkép)
// ------------------------------------------------------------
export function extractLinks(html, baseUrl) {
  const out = new Set();
  for (const m of String(html).matchAll(/<a\s[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(decodeXml(m[1]), baseUrl);
      if (u.protocol === "http:" || u.protocol === "https:") { u.hash = ""; out.add(u.toString()); }
    } catch { /* hibás cím */ }
  }
  return [...out];
}

export function isPaginationLink(url, categoryUrl) {
  try {
    const u = new URL(url), c = new URL(categoryUrl);
    if (u.hostname !== c.hostname) return false;
    const samePath = u.pathname.replace(/\/(page|oldal)\/\d+\/?$/i, "").replace(/\/$/, "") === c.pathname.replace(/\/$/, "");
    return samePath && (/[?&](page|p|oldal|pg)=\d+/i.test(u.search) || /\/(page|oldal)\/\d+\/?$/i.test(u.pathname));
  } catch {
    return false;
  }
}

// ------------------------------------------------------------
// Termékadat kinyerése egy termékoldalról
// 1. schema.org JSON-LD (a feed-importáló adaptere)
// 2. tartalék: Open Graph / schema.org microdata metaadatok
// Csak tényadat: név, márka, ár, készlet, méret, szín, vonalkód, cím.
// ------------------------------------------------------------
function metaContent(html, attr, name) {
  const re1 = new RegExp(`<meta[^>]*${attr}\\s*=\\s*["']${name}["'][^>]*content\\s*=\\s*["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attr}\\s*=\\s*["']${name}["']`, "i");
  return (html.match(re1) || html.match(re2))?.[1]?.trim() || null;
}

function itempropValue(html, prop) {
  const meta = metaContent(html, "itemprop", prop);
  if (meta) return meta;
  const link = html.match(new RegExp(`<link[^>]*itemprop\\s*=\\s*["']${prop}["'][^>]*href\\s*=\\s*["']([^"']*)["']`, "i"));
  if (link) return link[1];
  const el = html.match(new RegExp(`<[a-z]+[^>]*itemprop\\s*=\\s*["']${prop}["'][^>]*?(?:content\\s*=\\s*["']([^"']*)["'][^>]*)?>([^<]*)<`, "i"));
  return el ? (el[1] || el[2] || "").trim() || null : null;
}

function htmlText(s) {
  return String(s || "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"').replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function extractFallback(html, pageUrl) {
  const h = String(html);
  // A termékoldal főcíme (h1) a legmegbízhatóbb: az első itemprop="name" gyakran a morzsamenüé.
  const title = htmlText(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "")
    || htmlText(metaContent(h, "property", "og:title") || "").replace(/\s+[|–-]\s+[^|–-]+$/, "")
    || htmlText(itempropValue(h, "name") || "");
  const priceRaw = metaContent(h, "property", "product:price:amount") || metaContent(h, "property", "og:price:amount")
    || itempropValue(h, "price");
  const currency = metaContent(h, "property", "product:price:currency") || metaContent(h, "property", "og:price:currency")
    || itempropValue(h, "priceCurrency");
  const availability = metaContent(h, "property", "product:availability") || metaContent(h, "property", "og:availability")
    || itempropValue(h, "availability");
  const brand = metaContent(h, "property", "product:brand") || itempropValue(h, "brand");
  const gtin = itempropValue(h, "gtin13") || itempropValue(h, "gtin");
  const sku = itempropValue(h, "sku");
  const price = parsePrice(priceRaw, currency);
  if (!title || !price) return [];
  const image = htmlText(metaContent(h, "property", "og:image") || itempropValue(h, "image") || "");
  const description = metaContent(h, "property", "og:description") || metaContent(h, "name", "description") || itempropValue(h, "description");
  const hints = descriptionHints(description, brand);
  return [{
    external_id: sku || gtin || pageUrl,
    title,
    brand: brand ? htmlText(brand) : null,
    gtin: gtin || null,
    price_huf: price.currency === "HUF" ? price.amount : null,
    sale_price_huf: null,
    currency: price.currency,
    in_stock: availability ? !/outofstock|soldout|nincs|elfogyott/i.test(availability.replace(/\s/g, "")) : true,
    url: pageUrl,
    size: null,
    color: null,
    group_id: null,
    image_url: firstImage(image, pageUrl),
    tier_hint: hints.tier_hint,
    surface_hint: hints.surface_hint,
  }];
}

export function extractProducts(html, pageUrl) {
  const ld = parseProductPage(html, pageUrl);
  const found = ld.rows.length ? { method: "json-ld", rows: ld.rows } : (() => {
    const fb = extractFallback(html, pageUrl);
    return { method: fb.length ? "meta" : null, rows: fb };
  })();
  // Gyártói cikkszám (színváltozat-azonosító): a rejtett adatból, a címből vagy az oldalból
  for (const r of found.rows) {
    const brand = extractAttributes({ title: r.title, brand: r.brand }).brand;
    if (!brand) continue;
    r.mpn = findMfrCode(html, brand, [r.mpn, r.external_id, r.title]) || null;
  }
  return found;
}

// ------------------------------------------------------------
// Szűrés és összevonás a kimenet előtt
// ------------------------------------------------------------
// Márka a címből, ha a termékadatban nincs (például „/nike-mercurial-…”)
export function brandFromUrl(url, brands = DEFAULT_BRANDS) {
  const tks = new Set(urlTokens(url));
  return brands.find((b) => tks.has(b)) || null;
}

// Csak felnőtt futballcipők, a katalógus márkáiból.
export function keepRow(row, brands = DEFAULT_BRANDS) {
  const attrs = extractAttributes(row);
  if (!attrs.brand || !brands.includes(attrs.brand)) return { keep: false, reason: "más márka" };
  if (!attrs.is_boot) return { keep: false, reason: "nem futballcipő" };
  if (attrs.junior) return { keep: false, reason: "gyerekcipő" };
  if (row.price_huf === null || row.price_huf === undefined) return { keep: false, reason: "nincs forintár" };
  return { keep: true };
}

// ------------------------------------------------------------
// Méretváltozatok összevonása: egy termékoldal (vagy termékcsoport)
// egy sor lesz, a raktáron lévő méretek listájával és a legkisebb
// raktáron lévő árral. Így a feltöltés tízszer kisebb, és a méretszűrő
// is működik.
// ------------------------------------------------------------
const TRAILING_SIZE = /(?:\s+[-–]\s+|\s+)(?:eu\s*)?(?:3[5-9]|4[0-9])(?:[.,]5|\s?[⅓⅔½]|\s\d\/\d|-[12]-3|-5)?$/i;

export function variantSize(row) {
  if (row.size) return normalizeSizeLabel(row.size);
  const dash = String(row.title || "").match(/\s[-–]\s([^-–]+)$/);
  if (dash) { const s = normalizeSizeLabel(dash[1].trim()); if (s) return s; }
  const m = String(row.title || "").match(TRAILING_SIZE);
  return m ? normalizeSizeLabel(m[0].replace(/^\s*[-–]?\s*/, "")) : null;
}

export function collapseVariants(rows, pageUrl) {
  const groups = new Map();
  for (const r of rows) {
    const key = r.group_id || pageUrl || r.external_id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const [key, list] of groups) {
    const inStock = list.filter((r) => r.in_stock);
    const pool = inStock.length ? inStock : list;
    const eff = (r) => r.sale_price_huf ?? r.price_huf ?? Infinity;
    const best = pool.reduce((a, b) => (eff(b) < eff(a) ? b : a));
    const sizes = new Set();
    for (const r of inStock) {
      const vs = variantSize(r);
      if (vs) sizes.add(vs);
      for (const s of String(r.sizes || "").split(",")) if (s.trim()) sizes.add(s.trim());
    }
    const single = list.length === 1;
    out.push({
      ...best,
      external_id: single ? best.external_id : (best.group_id || key),
      title: single ? best.title : (best.group_title || String(best.title).replace(TRAILING_SIZE, "").replace(/\s[-–]\s\d[\w\s/.,-]*$/, "").trim()),
      size: null,
      sizes: sizes.size ? sortSizes([...sizes]).join("|") : null,
      in_stock: inStock.length > 0,
      url: pageUrl || best.url,
      // A kép és a leírásból vett jelzés bármelyik változatról jöhet
      image_url: best.image_url || list.find((r) => r.image_url)?.image_url || null,
      mpn: best.mpn || list.find((r) => r.mpn)?.mpn || null,
      tier_hint: best.tier_hint || list.find((r) => r.tier_hint)?.tier_hint || null,
      surface_hint: best.surface_hint || list.find((r) => r.surface_hint)?.surface_hint || null,
    });
  }
  return out;
}

// Azonos azonosító + méret: a raktáron lévő, legalacsonyabb árú marad.
export function dedupeRows(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = `${r.external_id}|${r.size || ""}`;
    const cur = map.get(key);
    const better = !cur
      || (r.in_stock && !cur.in_stock)
      || (r.in_stock === cur.in_stock && (r.price_huf ?? Infinity) < (cur.price_huf ?? Infinity));
    if (better) map.set(key, r);
  }
  return [...map.values()];
}

// ------------------------------------------------------------
// CSV a FootballHu importálójának (pontosvesszővel, UTF-8)
// A fejlécneveket a worker/feed/parsers.js szinonimaszótára ismeri.
// ------------------------------------------------------------
export const CSV_COLUMNS = ["id", "title", "brand", "gtin", "price", "sale_price", "currency", "availability", "link", "size", "sizes", "color", "item_group_id", "image_link", "tier_hint", "surface_hint", "mpn"];

function csvCell(v) {
  if (v === null || v === undefined) return "";
  const s = String(v).replace(/[\r\n]+/g, " ").trim();
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  const lines = [CSV_COLUMNS.join(";")];
  for (const r of rows) {
    lines.push([
      r.external_id, r.title, r.brand, r.gtin, r.price_huf, r.sale_price_huf, r.currency || "HUF",
      r.in_stock ? "in stock" : "out of stock", r.url, r.size, r.sizes, r.color, r.group_id,
      r.image_url, r.tier_hint, r.surface_hint, r.mpn,
    ].map(csvCell).join(";"));
  }
  return lines.join("\n") + "\n";
}

// Várakozás két kérés között: a beállított érték és a robots.txt
// Crawl-delay közül a nagyobb, kis véletlen eltéréssel.
export function politeDelayMs(configMs, crawlDelaySec, rand = Math.random) {
  const base = Math.max(configMs || 0, crawlDelaySec ? crawlDelaySec * 1000 : 0, 1000);
  return Math.round(base + rand() * 500);
}
