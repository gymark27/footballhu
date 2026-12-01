// ============================================================
// Termékfeed-importáló – normalizálás és attribútumkinyerés (F-30)
// worker/feed/normalize.js
//
// A webshopok ugyanazt a cipőt eltérő néven árulják, például:
//   „Nike Zoom Mercurial Vapor 16 Elite FG – fekete/arany, 42”
//   „NIKE MERCURIAL VAPOR 16 ELITE FG férfi focicipő”
// Ebből a modul szabályokkal kinyeri a márkát, a modellcsaládot,
// a kategóriát, a talpat, a generációt, a színt, a méretet és azt,
// hogy gyerekcipőről vagy egyáltalán futballcipőről van-e szó.
// ============================================================

// ---------- Szövegnormalizálás ----------
export function normalizeText(s) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Többszavas és összevont talpjelölések egységesítése („Firm Ground” → FG,
// „SGPRO” → SG, Puma „MxSG” → SG), hogy a név többi része érintetlen maradjon.
// A magyar boltok leíró kifejezései is: „magas szárú” = High (más modell),
// „felhajtható nyelvvel” = FT (Fold-Over Tongue), „többféle felületre” stb. elhagyható.
const L = "(?<![\\p{L}\\d])", R = "(?![\\p{L}\\d])";
const PHRASES = [
  [new RegExp(`${L}(?:bokav[ée]d[őo]s|magas\\s+sz[áa]r[úu]|bokamagass[áa]g[úu])${R}`, "giu"), " High "],
  [new RegExp(`${L}(?:fold[\\s-]*over[\\s-]*tongue|felhajthat[óo]\\s+nyelvvel)${R}`, "giu"), " FT "],
  [new RegExp(`${L}(?:t[öo]bbf[ée]le\\s+fel[üu]letre(?:\\s+val[óo])?|k[üu]l[öo]nb[öo]z[őo]\\s+(?:fel[üu]letekre|talajokra)|kem[ée]ny\\s+talajra(?:\\s+k[ée]sz[üu]lt)?(?:\\s+stoplik)?)${R}`, "giu"), " "],
  [new RegExp(`${L}(?:mixed|mx)\\s+sg${R}`, "giu"), " SG "],
  [new RegExp(`${L}legend\\s+x${R}`, "giu"), " Legend 10 "], // Nike „Tiempo Legend X” = 10. generáció
  [new RegExp(`${L}(?:laceless|f[űü]z[ée]s\\s+n[ée]lk[üu]li?)${R}`, "giu"), " LL "],
];
export function canonSurfacePhrases(s) {
  let out = String(s ?? "");
  for (const [re, to] of PHRASES) out = out.replace(re, to);
  return out
    .replace(/\bFG\/A(?![A-Za-z])/gi, "FG/AG") // csonka „FG/A”
    .replace(/\bfirm[\s-]+ground\b/gi, "FG")
    .replace(/\bsoft[\s-]+ground\b/gi, "SG")
    .replace(/\bartificial[\s-]+(?:grass|ground|turf)\b/gi, "AG")
    .replace(/\bmulti[\s-]+ground\b/gi, "MG")
    .replace(/\bsg-?pro\b/gi, "SG")
    .replace(/\bag-?pro\b/gi, "AG")
    .replace(/\bmxsg\b/gi, "SG");
}

export function tokens(s) {
  const t = normalizeText(s);
  return t ? t.split(" ") : [];
}

// ---------- Ár ----------
// Elfogadott alakok: „34 990 Ft”, „34990.00 HUF”, „34.990,00 Ft”,
// „34 990,- Ft”, „89,99 €”. Pénznem nélkül forintnak tekintjük.
export function parsePrice(value, currencyHint) {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim();

  let currency = null;
  if (/huf|\bft\b|forint/i.test(raw)) currency = "HUF";
  else if (/eur|€/i.test(raw)) currency = "EUR";
  else if (/usd|\$/i.test(raw)) currency = "USD";
  else if (/[a-z]{3}/i.test(raw)) currency = raw.match(/[a-z]{3}/i)[0].toUpperCase();
  if (!currency) currency = currencyHint ? String(currencyHint).trim().toUpperCase().replace("FT", "HUF") : "HUF";

  let num = raw.replace(/,-/g, "").replace(/[^\d.,\s\u00a0]/g, "").trim().replace(/[\s\u00a0]+/g, "");
  if (!num) return null;

  const lastDot = num.lastIndexOf(".");
  const lastComma = num.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // mindkettő szerepel: a később álló a tizedesjel
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    num = num.split(thou).join("").replace(dec, ".");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = num.split(sep);
    const tail = parts[parts.length - 1];
    // egyetlen elválasztó 1–2 számjeggyel utána: tizedesjel; különben ezres tagolás
    num = parts.length === 2 && tail.length <= 2 ? parts.join(".") : parts.join("");
  }

  const amount = Number(num);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { amount: Math.round(amount), currency };
}

// ---------- Készlet ----------
const IN_STOCK = ["instock", "in stock", "raktaron", "keszleten", "elerheto", "available", "igen", "yes", "true",
  "limitedavailability", "onlineonly", "van", "rendelheto"];
const OUT_OF_STOCK = ["outofstock", "out of stock", "nincs", "elfogyott", "false", "no", "nem", "preorder",
  "backorder", "soldout", "discontinued", "nem elerheto", "nincs keszleten"];

export function parseAvailability(v) {
  if (v === null || v === undefined || v === "") return true;
  if (typeof v === "boolean") return v;
  const s = normalizeText(String(v).replace(/^https?:\/\/schema\.org\//i, "")).replace(/ /g, "");
  if (/^\d+$/.test(s)) return Number(s) > 0;
  if (OUT_OF_STOCK.some((w) => s.includes(w.replace(/ /g, "")))) return false;
  if (IN_STOCK.some((w) => s.includes(w.replace(/ /g, "")))) return true;
  return true;
}

// ---------- Vonalkód ----------
// GTIN-8/12/13/14 → 14 jegyű alak, ellenőrzőszámmal együtt ellenőrizve.
export function normalizeGtin(v) {
  if (!v) return null;
  const d = String(v).replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length)) return null;
  const g = d.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(g[i]) * (i % 2 === 0 ? 3 : 1);
  const check = (10 - (sum % 10)) % 10;
  return check === Number(g[13]) ? g : null;
}

// ---------- Méret ----------
export function normalizeSize(v) {
  if (!v) return null;
  const s = String(v).replace(/^\s*(eu|eur)\s*/i, "").trim();
  const m = s.match(/^(3[0-9]|4[0-9]|50)(?:\s*(?:[.,]\s*5|1\/2|½)|\s+(1\/3|2\/3|⅓|⅔))?$/);
  if (!m) return null;
  if (/[.,]\s*5|1\/2|½/.test(s)) return `${m[1]}.5`;
  if (m[2]) return `${m[1]} ${m[2].replace("⅓", "1/3").replace("⅔", "2/3")}`;
  return m[1];
}

// ------------------------------------------------------------
// Jelzések a termékleírásból
// Csak akkor használjuk, ha a terméknévből nem derül ki a kategória vagy a
// talp, és csak egyértelmű esetben: ha a leírás pontosan egy kategóriát és
// pontosan egy talptípust említ. A leírás szövegét nem tároljuk.
// ------------------------------------------------------------
const HINT_TIERS = ["Elite", "Pro", "Academy", "Club"];
const HINT_SURFACES = ["FG", "AG", "SG", "MG", "TF", "IC"];
const DESC_SURFACE_PATTERNS = [
  [/\b(fg|firm ground)\b|természetes (fű|gyep)|füves pály/i, "FG"],
  [/\b(ag|artificial grass)\b|műf[űü]/i, "AG"],
  [/\b(sg|soft ground)\b|fémstopli|csavaros stopli|cserélhető stopli|puha talaj|vizes fű/i, "SG"],
  [/\b(mg|multi[- ]?ground)\b|vegyes talaj/i, "MG"],
  [/\b(tf|tt|turf)\b|salak|kispály|gumistopli|műfüves kispály/i, "TF"],
  [/\b(ic|indoor)\b|terem|csarnok|parketta/i, "IC"],
];

export function descriptionHints(text, brand = null) {
  // A Nike „SG-PRO”, „AG-PRO” talpneve nem kategória
  const desc = String(text || "").replace(/<[^>]+>/g, " ").replace(/\b(SG|AG)[\s-]*PRO\b/gi, "$1").slice(0, 4000);
  if (!desc.trim()) return { tier_hint: null, surface_hint: null };
  const b = normalizeText(brand).split(" ")[0];
  const tiers = new Set();
  if (TIER_ALIASES[b]) {
    for (const t of tokens(desc)) if (TIER_ALIASES[b][t]) tiers.add(TIER_ALIASES[b][t]);
  }
  // A kombinált jelölés („FG/AG”, „FG/MG”) elsődleges talpa számít
  const combo = desc.match(/\b(FG|AG|SG|MG|TF)\s*\/\s*(FG|AG|SG|MG|TF)\b/);
  const surfaces = new Set();
  if (combo) surfaces.add(combo[1].toUpperCase());
  else for (const [re, code] of DESC_SURFACE_PATTERNS) if (re.test(desc)) surfaces.add(code);
  return {
    tier_hint: tiers.size === 1 ? [...tiers][0] : null,
    surface_hint: surfaces.size === 1 ? [...surfaces][0] : null,
  };
}

// Webshopok méretfeliratai: „EU 39⅓/UK 6”, „40½”, „42-2-3” (WooCommerce), „EU 42”
export function normalizeSizeLabel(v) {
  if (v === null || v === undefined) return null;
  let s = String(v).split(/\s*\/\s*UK\b|\s+UK\s/i)[0];
  s = s.replace(/^\s*(eu|eur)\s*/i, "").trim();
  // Talphossz a méret után: „45-1-3 29cm”, „45-1-329cm”, „42 27,5 cm”
  s = s.replace(/\s+\d{2}(?:[.,]\d)?\s*cm$/i, "").replace(/^(\d\d-[12]-3)\d{2}(?:[.,]\d)?\s*cm$/i, "$1").trim();
  s = s.replace(/^(\d\d)\s*([⅓⅔½])$/, "$1 $2").replace(/^(\d\d)-([12])-3$/, "$1 $2/3").replace(/^(\d\d)-5$/, "$1.5");
  return normalizeSize(s);
}

// Méretlista (például „EU 39⅓/UK 6, EU 40/UK 6½” vagy „39|40|41”) → „39 1/3,40,41”.
// A vessző csak akkor elválasztó, ha utána újabb méret jön (a „42,5” egy méret).
export function normalizeSizeList(v) {
  if (v === null || v === undefined || v === "") return null;
  const parts = Array.isArray(v) ? v : String(v).split(/\s*[|;]\s*|,(?=\s*(?:eu\s*)?\d{2}(?:\D|$))/i);
  const out = [];
  for (const p of parts) {
    const n = normalizeSizeLabel(p);
    if (n && !out.includes(n)) out.push(n);
  }
  return out.length ? out.join(",") : null;
}

const SIZE_RE = /(?:^|[\s,(/–-]|eu\s?)(3[5-9]|4[0-9])(?:([.,]5)|\s?(1\/2|½)|\s(1\/3|2\/3))?(?=$|[\s,)/])/i;

function sizeFromTitle(title) {
  const m = String(title).match(SIZE_RE);
  if (!m) return null;
  if (m[2] || m[3]) return `${m[1]}.5`;
  if (m[4]) return `${m[1]} ${m[4]}`;
  return m[1];
}

// ---------- Szótárak ----------
export const BRANDS = { nike: "nike", adidas: "adidas", puma: "puma" };

// Modellcsalád-azonosító szavak márkánként (a katalógus model_lines.slug értékei).
const LINE_ALIASES = {
  nike: { mercurial: ["mercurial", "vapor", "superfly"], phantom: ["phantom"], tiempo: ["tiempo", "legend"] },
  adidas: { predator: ["predator"], x: ["x", "crazyfast", "speedportal", "speedflow"], copa: ["copa"] },
  puma: { ultra: ["ultra"], future: ["future"], king: ["king"] },
};

// Kategórianevek márkánként: az Adidas „League”, a Puma „Match” felel meg az Academy-nek.
const TIER_ALIASES = {
  nike: { elite: "Elite", pro: "Pro", profi: "Pro", academy: "Academy", acad: "Academy", club: "Club" },
  adidas: { elite: "Elite", pro: "Pro", profi: "Pro", league: "Academy", club: "Club" },
  puma: { ultimate: "Elite", csucs: "Elite", pro: "Pro", profi: "Pro", match: "Academy", play: "Club" },
};

const ADIDAS_NUMBERED = { 1: "Elite", 2: "Pro", 3: "Academy", 4: "Club" };

const SURFACE_TOKENS = {
  fg: "FG", ag: "AG", sg: "SG", mg: "MG", tf: "TF", tt: "TF", ic: "IC",
  turf: "TF", indoor: "IC", terem: "IC", teremcipo: "IC", mufuves: "AG", mufu: "AG",
  salak: "TF", salakos: "TF", gumistoplis: "TF", femstoplis: "SG", csavaros: "SG",
};
// Márkaspecifikus rövidítések: Adidas „IN” (indoor), Puma „IT” (indoor turf)
const BRAND_SURFACE_TOKENS = { adidas: { in: "IC" }, puma: { it: "IC" } };

// A katalógusban nem szereplő, de ismert modellnevek: ezek eltérést jeleznek
// (például a Superfly nem azonos a Vapor modellel).
export const KNOWN_MODEL_WORDS = ["superfly", "luna", "speedportal", "speedflow", "accuracy", "edge", "freak",
  "mundial", "sense", "gloro", "tekela", "evospeed", "evotouch"];

const COLOR_WORDS = {
  fekete: ["fekete", "black", "blk"],
  fehér: ["feher", "white"],
  piros: ["piros", "red", "crimson", "voros"],
  kék: ["kek", "blue", "navy", "royal", "sotetkek", "vilagoskek"],
  sárga: ["sarga", "yellow", "volt", "lemon"],
  zöld: ["zold", "green"],
  narancs: ["narancs", "narancssarga", "orange"],
  rózsaszín: ["rozsaszin", "pink"],
  lila: ["lila", "purple", "violet"],
  szürke: ["szurke", "grey", "gray"],
  arany: ["arany", "gold"],
  ezüst: ["ezust", "silver"],
  barna: ["barna", "brown"],
  bézs: ["bezs", "beige"],
  türkiz: ["turkiz", "turquoise", "teal"],
};
const COLOR_INDEX = new Map(Object.entries(COLOR_WORDS).flatMap(([c, ws]) => ws.map((w) => [w, c])));
export const isColorWord = (t) => COLOR_INDEX.has(normalizeText(t));

// A „J” az Adidas gyerekméret-jelölése („Copa Pure 2 League FG J”).
const JUNIOR_TOKENS = ["jr", "j", "junior", "gyerek", "gyermek", "kids", "kid", "youth", "ps", "gs", "td"];
const NON_BOOT_STEMS = ["kesztyu", "sipcsontved", "zokni", "focilabda", "kosarlabda", "teremlabda", "taska", "hatizsak", "kulacs", "gloves"];
const NON_BOOT_TOKENS = ["zokni", "sipcsontvedo", "labda", "mez", "kesztyu", "socks", "sock", "shin", "ball",
  "jersey", "gloves", "glove", "taska", "bag", "nadrag", "polo", "melegito", "sapka", "fuzo", "csukafuzo", "talpbetet",
  "guard", "guards", "shinguard", "shinguards", "shinpad", "shinpads", "sleeve", "sleeves", "backpack"];
const BOOT_TOKENS = ["focicipo", "futballcipo", "stoplis", "cipo", "boot", "boots", "cleats", "teremcipo", "football"];

// ---------- Generáció ----------
// Kis egész szám vagy római szám a modellnév után, a talpjelölés előtt
// („Vapor 16”, „Phantom GX II”, „Copa Pure 2 League”). Nem generáció a méret,
// a talpjelölés utáni szám (színkód) és az Adidas régi kategóriaszáma
// („Crazyfast.1” = Elite). A generációk külön modellek: más a megjelenésük.
export const ROMAN_GEN = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9 };

function findGeneration(title, brand, adidasNumbered) {
  const tks = tokens(canonSurfacePhrases(String(title || "").replace(SIZE_RE, " ")));
  const stop = tks.findIndex((t) => SURFACE_TOKENS[t] || (brand && BRAND_SURFACE_TOKENS[brand]?.[t]));
  const head = stop >= 0 ? tks.slice(0, stop) : tks;
  const d = head.find((t) => /^[1-9]\d?$/.test(t) && Number(t) <= 34 && t !== adidasNumbered);
  if (d) return Number(d);
  const r = head.find((t) => ROMAN_GEN[t]);
  return r ? ROMAN_GEN[r] : null;
}

// Gyors változat a katalógusnevekhez (például „Mercurial Vapor 16 Elite FG”)
export function generationOf(name, brandHint = null) {
  const norm = normalizeText(name);
  const tks = norm.split(" ").filter(Boolean);
  const brand = BRANDS[normalizeText(brandHint || "").split(" ")[0]] || tks.find((t) => BRANDS[t]) || null;
  const hasTier = brand && tks.some((t) => TIER_ALIASES[brand][t]);
  const n = hasTier ? null : numberedTier(norm, name, brand);
  return findGeneration(name, brand, n?.marker ?? null);
}

const ADIDAS_NUMBERED_RE = /\b(?:predator|accuracy|edge|freak|crazyfast|speedportal|speedflow|pure|sense|mundial|x)\s([1-4])\b/;
// Régi számozások: Adidas „Predator 19.1”, „Copa 20.3”; Puma „Future 4.1”, „Ultra 1.3”
const ADIDAS_SEASON_RE = /(?<!\d)(1[6-9]|2[0-3])\.([1-4])(?!\d)/;
const PUMA_NUMBERED_RE = /(?<![\d.])([1-9])\.([1-4])(?!\d)/;

// Kategória a számjelölésből, ha nincs kategóriaszó (marker: a kategóriát jelölő szám)
function numberedTier(norm, raw, brand) {
  if (brand === "adidas") {
    let m = norm.match(ADIDAS_NUMBERED_RE);
    if (m) return { tier: ADIDAS_NUMBERED[m[1]], marker: m[1] };
    m = String(raw).match(ADIDAS_SEASON_RE);
    if (m) return { tier: ADIDAS_NUMBERED[m[2]], marker: m[2] };
    // „Accuracy+”, „Crazyfast+”, „Predator 18+”: a fűző nélküli csúcsmodell
    if (/[a-z0-9]\s?\+(?![a-z0-9])/i.test(String(raw))) return { tier: "Elite", marker: null };
  }
  if (brand === "puma") {
    const m = String(raw).match(PUMA_NUMBERED_RE);
    if (m) return { tier: ADIDAS_NUMBERED[m[2]], marker: m[2] };
  }
  return null;
}

// ---------- Attribútumkinyerés ----------
export function extractAttributes(row) {
  const title = row.title || "";
  // Nike-talpjelölés („SG-PRO AC”, „AG-PRO”): a „pro” itt nem kategória.
  const norm = normalizeText(canonSurfacePhrases(title)).replace(/\b(sg|ag) pro\b/g, "$1").replace(/\banti clog\b|\bac\b/g, " ");
  const tks = norm.split(" ").filter(Boolean);
  const set = new Set(tks);

  // Márka: előbb a külön mezőből, aztán a névből
  const brandField = normalizeText(row.brand || "").split(" ")[0];
  const brand = BRANDS[brandField] || tks.find((t) => BRANDS[t]) || null;

  // Modellcsalád
  let line = null;
  if (brand) {
    for (const [slug, words] of Object.entries(LINE_ALIASES[brand])) {
      if (words.some((w) => set.has(w))) { line = slug; break; }
    }
  }

  // Kategória: a legutolsó kategóriaszó számít („Phantom GX Pro”)
  let tier = null;
  if (brand) for (const t of tks) if (TIER_ALIASES[brand][t]) tier = TIER_ALIASES[brand][t];
  // Az Adidas 2024 előtti jelölése: „Crazyfast.1” = Elite, „.2” = Pro, „.3” = League, „.4” = Club
  let adidasNumbered = null;
  if (!tier) {
    const n = numberedTier(norm, title, brand);
    if (n) { tier = n.tier; adidasNumbered = n.marker; }
  }

  // Talp(ak): „FG/AG” → elsődleges FG, másodlagos AG
  const surfaces = [];
  for (const t of tks) {
    const s = SURFACE_TOKENS[t] || (brand && BRAND_SURFACE_TOKENS[brand]?.[t]);
    if (s && !surfaces.includes(s)) surfaces.push(s);
  }
  // Ha a névből nem derül ki, a termékleírásból kinyert jelzés pótolja (lásd descriptionHints).
  // A jelzés nem dönti el, hogy cipő-e a termék: az csak a névből számít.
  const titleHasSurface = surfaces.length > 0;
  const tierHint = HINT_TIERS.includes(row.tier_hint) ? row.tier_hint : null;
  const surfaceHint = HINT_SURFACES.includes(row.surface_hint) ? row.surface_hint : null;
  if (!tier && tierHint) tier = tierHint;
  if (!surfaces.length && surfaceHint) surfaces.push(surfaceHint);

  // Generáció (lásd findGeneration)
  const gen = findGeneration(title, brand, adidasNumbered);

  // Szín: a külön mezőből és a névből, egységes magyar névvel
  const colors = [];
  for (const t of [...tokens(row.color), ...tks]) {
    const c = COLOR_INDEX.get(t);
    if (c && !colors.includes(c)) colors.push(c);
  }

  const size = normalizeSize(row.size) || sizeFromTitle(title);
  const ageGroup = normalizeText(row.age_group);
  const junior = JUNIOR_TOKENS.some((t) => set.has(t)) || /kids|child|toddler|infant|gyerek|junior/.test(ageGroup);

  // Összetett szavak is: „sportkesztyű”, „edzőkesztyű”, „focilabda”, „sípcsontvédők”
  // Ruhaméret a név végén („… League guard - xs”): nem cipő
  const clothingSize = /\s[-–]\s*(xxs|xs|s|m|l|xl|xxl|xxxl)\s*$/i.test(title);
  const nonBoot = clothingSize || NON_BOOT_TOKENS.some((t) => set.has(t)) || tks.some((t) => NON_BOOT_STEMS.some((st) => t.includes(st)));
  // A kiegészítő szava felülírja a talpjelölést („Nike Vapor Elite FG” edzőkesztyű is van).
  // Utcai cipő (például „Air Max … Phantom” színnév): talpjelölés nélkül nem focicipő
  const casual = !titleHasSurface && set.has("air") && set.has("max");
  const isBoot = !nonBoot && !casual && (titleHasSurface || BOOT_TOKENS.some((t) => set.has(t)));

  // Modellszavak: amit a katalógus modellnevei tartalmazhatnak (lásd match.js)
  const ignore = new Set([
    ...Object.keys(BRANDS), ...(brand ? Object.keys(TIER_ALIASES[brand]) : []),
    ...Object.keys(SURFACE_TOKENS), ...(brand ? Object.keys(BRAND_SURFACE_TOKENS[brand] || {}) : []),
    ...COLOR_INDEX.keys(), ...JUNIOR_TOKENS, ...BOOT_TOKENS,
    ...(line ? [line] : []),
  ]);
  const modelWords = tks.filter((t) => !ignore.has(t) && !/^\d+$/.test(t) && !ROMAN_GEN[t] && t.length > 1);

  return {
    brand,
    line,
    tier,
    surface: surfaces[0] || null,
    surface_alt: surfaces.slice(1),
    generation: gen ? Number(gen) : null,
    colors,
    size,
    junior,
    is_boot: isBoot,
    model_words: modelWords,
    // A leírásból vett jelzések megmaradnak az újrapárosításhoz
    tier_hint: tierHint,
    surface_hint: surfaceHint,
  };
}
