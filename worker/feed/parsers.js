// ============================================================
// Termékfeed-importáló – forrásadapterek
// worker/feed/parsers.js
//
// Minden adapter ugyanarra a közös sorszerkezetre alakítja a saját
// formátumát (FeedRow):
//
//   { external_id, title, brand, gtin, mpn, price_huf, sale_price_huf,
//     currency, in_stock, url, size, color, group_id, category,
//     age_group, line }
//
// Támogatott források:
//   google_xml     – Google Shopping (Merchant Center) RSS/Atom feed
//   arukereso_xml  – Árukereső-formátumú XML (Products/Product)
//   csv            – CSV/TSV, fejléces, automatikus tagolófelismeréssel
//   product_pages  – termékoldalak beágyazott schema.org-adata (JSON-LD)
//
// Tiszta függvények: nincs hálózat és adatbázis, ezért Node.js-ben
// önállóan tesztelhetők.
// ============================================================

import { XMLParser } from "fast-xml-parser";
import { parsePrice, parseAvailability, normalizeGtin, normalizeSizeList, descriptionHints } from "./normalize.js";

export const KINDS = ["google_xml", "arukereso_xml", "csv", "product_pages"];
export const MAX_ROWS = 20000;

// ------------------------------------------------------------
// Formátum felismerése (ha a forrás típusa „auto”)
// ------------------------------------------------------------
export function detectKind(content) {
  const head = String(content).slice(0, 4000).trimStart();
  if (head.startsWith("<")) {
    if (/<html[\s>]/i.test(head) || /<!doctype html/i.test(head)) return "product_pages";
    if (/<rss[\s>]|<feed[\s>]|base\.google\.com\/ns/i.test(head)) return "google_xml";
    if (/<products[\s>]/i.test(head)) return "arukereso_xml";
    return null;
  }
  const firstLine = head.split(/\r?\n/)[0] || "";
  if (/[;,\t]/.test(firstLine)) return "csv";
  return null;
}

export function parseFeed(content, kind, settings = {}) {
  const k = kind === "auto" || !kind ? detectKind(content) : kind;
  switch (k) {
    case "google_xml": return { kind: k, ...parseGoogleXml(content) };
    case "arukereso_xml": return { kind: k, ...parseArukeresoXml(content) };
    case "csv": return { kind: k, ...parseCsv(content, settings) };
    case "product_pages": return { kind: k, ...parseProductPage(content, settings.page_url || null) };
    default:
      return { kind: null, rows: [], errors: ["Ismeretlen feedformátum: nem XML, CSV vagy HTML-oldal."] };
  }
}

// ------------------------------------------------------------
// Közös mezőnév-szótár (kisbetűs, ékezet és írásjel nélküli kulcsok)
// ------------------------------------------------------------
const FIELD_SYNONYMS = {
  external_id: ["id", "identifier", "sku", "cikkszam", "azonosito", "termekazonosito", "productid", "itemid"],
  title: ["title", "name", "nev", "termeknev", "megnevezes", "productname", "termek"],
  brand: ["brand", "manufacturer", "gyarto", "marka"],
  gtin: ["gtin", "ean", "eancode", "ean13", "gtin13", "gtin12", "gtin14", "vonalkod", "barcode"],
  mpn: ["mpn", "productnumber", "gyartoicikkszam", "modellszam"],
  price: ["price", "ar", "bruttoar", "brutoar", "eladasiar", "fogyasztoiar"],
  sale_price: ["saleprice", "akciosar", "kedvezmenyesar"],
  availability: ["availability", "keszlet", "raktaron", "stock", "elerhetoseg", "instock", "keszletinfo"],
  url: ["link", "url", "producturl", "termekurl", "termeklink"],
  size: ["size", "meret", "eumeret", "cipomeret"],
  sizes: ["sizes", "meretek", "elerhetomeretek", "availablesizes"],
  color: ["color", "colour", "szin"],
  group_id: ["itemgroupid", "groupid", "csoportazonosito", "parentid", "fotermek"],
  category: ["category", "kategoria", "producttype", "googleproductcategory", "termektipus"],
  age_group: ["agegroup", "korosztaly", "korcsoport"],
  currency: ["currency", "penznem", "deviza"],
  image_url: ["imagelink", "image", "imageurl", "kep", "kepurl", "kephivatkozas", "foto"],
  tier_hint: ["tierhint", "kategoriajel"],
  surface_hint: ["surfacehint", "talpjel"],
};

export function keyOf(name) {
  return String(name)
    .replace(/^[a-z]+:/i, "") // névtér-előtag (g:price → price)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const SYNONYM_INDEX = (() => {
  const m = new Map();
  for (const [field, keys] of Object.entries(FIELD_SYNONYMS)) for (const k of keys) m.set(k, field);
  return m;
})();

// Egy kulcs–érték objektumból (XML-elem vagy CSV-sor) közös sort készít.
function toRow(flat, line, overrides = {}) {
  const pick = {};
  for (const [rawKey, value] of Object.entries(flat)) {
    const field = overrides[rawKey] || SYNONYM_INDEX.get(keyOf(rawKey));
    if (field && pick[field] === undefined && value !== "" && value !== null && value !== undefined) {
      pick[field] = String(value).trim();
    }
  }

  const price = parsePrice(pick.price, pick.currency);
  const sale = parsePrice(pick.sale_price, pick.currency);
  return {
    external_id: pick.external_id || null,
    title: pick.title || null,
    brand: pick.brand || null,
    gtin: normalizeGtin(pick.gtin),
    mpn: pick.mpn || null,
    price_huf: price?.currency === "HUF" ? price.amount : null,
    sale_price_huf: sale?.currency === "HUF" && sale.amount > 0 ? sale.amount : null,
    currency: price?.currency || null,
    in_stock: pick.availability === undefined ? true : parseAvailability(pick.availability),
    url: pick.url || null,
    size: pick.size || null,
    sizes: normalizeSizeList(pick.sizes),
    color: pick.color || null,
    group_id: pick.group_id || null,
    category: pick.category || null,
    age_group: pick.age_group || null,
    image_url: /^https?:\/\//i.test(pick.image_url || "") ? pick.image_url.slice(0, 500) : null,
    tier_hint: ["Elite", "Pro", "Academy", "Club"].includes(pick.tier_hint) ? pick.tier_hint : null,
    surface_hint: ["FG", "AG", "SG", "MG", "TF", "IC"].includes(pick.surface_hint) ? pick.surface_hint : null,
    line,
  };
}

// Sor ellenőrzése: minden további lépéshez kell azonosító, név és forintár.
function finalize(rows, errors) {
  const ok = [];
  for (const r of rows.slice(0, MAX_ROWS)) {
    if (!r.title) { errors.push(`${r.line}. tétel: hiányzik a terméknév.`); continue; }
    if (r.price_huf === null) {
      errors.push(r.currency && r.currency !== "HUF"
        ? `${r.line}. tétel (${r.title}): nem forintos ár (${r.currency}).`
        : `${r.line}. tétel (${r.title}): hiányzó vagy hibás ár.`);
      continue;
    }
    if (!r.external_id) r.external_id = r.gtin || r.url || `${r.title}|${r.size || ""}|${r.color || ""}`;
    ok.push(r);
  }
  if (rows.length > MAX_ROWS) errors.push(`A feed ${rows.length} tételéből csak az első ${MAX_ROWS} került feldolgozásra.`);
  return { rows: ok, errors };
}

// ------------------------------------------------------------
// XML segédfüggvények
// ------------------------------------------------------------
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false, // a „034990” típusú értékek maradjanak szövegek
  trimValues: true,
  processEntities: true,
  isArray: (name) => ["item", "entry", "product", "attribute"].includes(keyOf(name)),
});

function text(v) {
  if (v === null || v === undefined) return undefined;
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object") return v["#text"] !== undefined ? String(v["#text"]) : undefined;
  return String(v);
}

function findKey(obj, wanted) {
  if (!obj || typeof obj !== "object") return undefined;
  return Object.keys(obj).find((k) => keyOf(k) === wanted);
}

// Az összes azonos nevű (kis- és nagybetűtől független) gyermekelem egy listában.
function allOf(obj, wanted) {
  if (!obj || typeof obj !== "object") return [];
  return Object.keys(obj).filter((k) => keyOf(k) === wanted).flatMap((k) => [].concat(obj[k]));
}

function safeParseXml(content, errors) {
  try {
    return xml.parse(String(content));
  } catch (err) {
    errors.push(`Az XML nem dolgozható fel: ${String(err.message || err).slice(0, 160)}`);
    return null;
  }
}

// ------------------------------------------------------------
// Google Shopping (RSS 2.0 <channel><item>, illetve Atom <feed><entry>)
// ------------------------------------------------------------
export function parseGoogleXml(content) {
  const errors = [];
  const doc = safeParseXml(content, errors);
  if (!doc) return { rows: [], errors };

  const rssKey = findKey(doc, "rss");
  const feedKey = findKey(doc, "feed");
  let items = [];
  if (rssKey) {
    items = allOf(doc[rssKey][findKey(doc[rssKey], "channel")], "item");
  } else if (feedKey) {
    items = allOf(doc[feedKey], "entry");
  } else {
    errors.push("Nem Google Shopping-feed: hiányzik az <rss> vagy <feed> gyökérelem.");
  }

  const rows = items.map((item, i) => {
    const flat = {};
    for (const [k, v] of Object.entries(item)) {
      const key = keyOf(k);
      // az Atom-feedben a link attribútumban van
      if (key === "link" && v && typeof v === "object" && v["@_href"]) flat[k] = v["@_href"];
      else if (text(v) !== undefined) flat[k] = text(v);
    }
    return toRow(flat, i + 1);
  });
  return finalize(rows, errors);
}

// ------------------------------------------------------------
// Árukereső-formátum (<Products><Product>, kis- és nagybetű vegyesen)
// ------------------------------------------------------------
export function parseArukeresoXml(content) {
  const errors = [];
  const doc = safeParseXml(content, errors);
  if (!doc) return { rows: [], errors };

  const rootKey = findKey(doc, "products");
  if (!rootKey) {
    errors.push("Nem Árukereső-formátumú feed: hiányzik a <products> gyökérelem.");
    return { rows: [], errors };
  }
  const items = allOf(doc[rootKey], "product");

  const rows = items.map((item, i) => {
    const flat = {};
    for (const [k, v] of Object.entries(item)) {
      const key = keyOf(k);
      if (key === "attributes" && v && typeof v === "object") {
        // <Attributes><Attribute><Attribute_name>Méret</…><Attribute_value>42</…>
        const list = allOf(v, "attribute");
        for (const a of list) {
          const name = text(a[findKey(a, "attributename")]);
          const value = text(a[findKey(a, "attributevalue")]);
          if (name && value) flat[name] = value;
        }
      } else if (text(v) !== undefined) {
        flat[k] = text(v);
      }
    }
    return toRow(flat, i + 1);
  });
  return finalize(rows, errors);
}

// ------------------------------------------------------------
// CSV / TSV
// settings.columns: kézi oszlopmegfeleltetés, pl. { "Terméknév": "title" }
// ------------------------------------------------------------
export function parseCsv(content, settings = {}) {
  const errors = [];
  const textContent = String(content).replace(/^\uFEFF/, "");
  const delimiter = settings.delimiter || detectDelimiter(textContent);
  const records = splitCsv(textContent, delimiter);
  if (records.length < 2) {
    errors.push("A CSV-ben nincs fejléc vagy adatsor.");
    return { rows: [], errors };
  }

  const header = records[0].map((h) => h.trim());
  const overrides = {};
  for (const [col, field] of Object.entries(settings.columns || {})) overrides[col] = field;

  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const rec = records[i];
    if (rec.length === 1 && rec[0].trim() === "") continue; // üres sor
    const flat = {};
    header.forEach((h, j) => { flat[h] = rec[j] ?? ""; });
    rows.push(toRow(flat, i + 1, overrides));
  }
  return finalize(rows, errors);
}

function detectDelimiter(t) {
  const first = t.split(/\r?\n/)[0] || "";
  const counts = { ";": 0, ",": 0, "\t": 0 };
  let inQ = false;
  for (const ch of first) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

// RFC 4180 szerinti feldarabolás: idézőjelek, duplázott idézőjel, sortörés mezőn belül.
export function splitCsv(t, d) {
  const out = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inQ) {
      if (ch === '"' && t[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else if (ch === "\\" && t[i + 1] === '"') { field += '"'; i++; }
      else field += ch;
    } else if (ch === '"' && field === "") inQ = true;
    else if (ch === d) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(field); out.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); out.push(row); }
  return out;
}

// ------------------------------------------------------------
// Termékoldal beágyazott schema.org-adata (JSON-LD)
//
// Csak tényadatot veszünk át (név, ár, készlet, vonalkód, méret,
// szín) – leírást és képet nem.
// ------------------------------------------------------------
export function parseProductPage(html, pageUrl = null) {
  const errors = [];
  const nodes = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    const raw = m[1].trim().replace(/^<!--|-->$/g, "");
    try {
      collectProducts(JSON.parse(raw), nodes);
    } catch {
      errors.push("Egy JSON-LD blokk nem értelmezhető, kihagytam.");
    }
  }
  if (!nodes.length) {
    errors.push(`Az oldalon nincs schema.org Product adat${pageUrl ? ` (${pageUrl})` : ""}.`);
    return { rows: [], errors };
  }

  const rows = [];
  nodes.forEach((p, i) => {
    const brand = typeof p.brand === "object" ? p.brand?.name : p.brand;
    const offers = [].concat(p.offers || []);
    // Kép: az első képcím; leírás: csak a kategória- és talpjelzéshez (nem tároljuk)
    const image = firstImage(p.image, pageUrl) || firstImage(p.__groupImage, pageUrl);
    const hints = descriptionHints(p.description || p.__groupDescription, brand);
    const offerList = offers.length ? offers : [{}];
    offerList.forEach((o, j) => {
      const pr = offerPrice(o);
      const size = o.size || p.size;
      const flat = {
        id: p.sku || p.productID || null,
        name: p.name,
        brand,
        gtin: p.gtin13 || p.gtin || p.gtin12 || p.gtin14 || p.gtin8 || o.gtin13 || o.gtin || null,
        mpn: p.mpn,
        price: pr.price,
        sale_price: pr.sale,
        currency: pr.currency,
        availability: o.availability,
        link: o.url || p.url || pageUrl,
        // Egy méret („42”) vagy a termék méretlistája (["EU 39⅓/UK 6", …])
        size: Array.isArray(size) ? null : size,
        sizes: Array.isArray(size) ? size.join("|") : null,
        color: p.color,
        itemgroupid: p.inProductGroupWithID || null,
        image,
        tier_hint: hints.tier_hint,
        surface_hint: hints.surface_hint,
      };
      if (!flat.id) flat.id = flat.gtin || `${flat.link || "oldal"}#${i + 1}-${j + 1}`;
      const row = toRow(flat, rows.length + 1);
      if (p.__groupName) row.group_title = String(p.__groupName).trim(); // a változat neve gyakran a méretet is tartalmazza
      rows.push(row);
    });
  });
  return finalize(rows, errors);
}

// Ár egy Offer-ből: price, lowPrice (AggregateOffer) vagy priceSpecification-lista.
// Ha van áthúzott (eredeti) ár, és nagyobb a tényleges árnál, akciónak vesszük.
const LIST_PRICE = /strikethrough|listprice|msrp|srp/i;
export function offerPrice(o = {}) {
  const specs = [].concat(o.priceSpecification || []).filter((x) => x && typeof x === "object");
  const strike = specs.find((x) => LIST_PRICE.test(String(x.priceType || "")));
  const actualSpec = specs.find((x) => !LIST_PRICE.test(String(x.priceType || "")));
  const price = o.price ?? o.lowPrice ?? actualSpec?.price ?? null;
  const currency = o.priceCurrency ?? actualSpec?.priceCurrency ?? strike?.priceCurrency ?? null;
  if (strike && price !== null && Number(strike.price) > Number(price)) {
    return { price: strike.price, sale: price, currency };
  }
  return { price, sale: null, currency };
}

function isType(node, type) {
  const t = node?.["@type"];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

// schema.org image: szöveg, szöveglista, ImageObject vagy ImageObject-lista
// A relatív („/media/…”, „//cdn…”) címet az oldal címéhez képest oldja fel.
export function firstImage(img, base) {
  const first = Array.isArray(img) ? img[0] : img;
  const raw = typeof first === "string" ? first : first?.url || first?.contentUrl || null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim(), base || undefined);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

function collectProducts(node, out, group = null) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n) => collectProducts(n, out, group)); return; }
  if (isType(node, "ProductGroup")) {
    const base = {
      name: node.name, brand: node.brand, color: node.color, inProductGroupWithID: node.productGroupID, __groupName: node.name,
      __groupImage: node.image, __groupDescription: node.description,
    };
    for (const v of [].concat(node.hasVariant || [])) out.push({ ...base, ...v });
    return;
  }
  if (isType(node, "Product")) { out.push(group ? { ...group, ...node } : node); return; }
  if (node["@graph"]) collectProducts(node["@graph"], out, group);
}
