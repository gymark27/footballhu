// ============================================================
// Katalógusbővítés feedtételből
// worker/feed/catalog.js
//
// Ha egy webshop olyan modellt árul, ami még nincs a katalógusban,
// az adminfelületen egy kattintással felvehető. Ez a modul a
// feedtétel nevéből javaslatot készít (modellnév, kategória, talp,
// modellcsalád), és ellenőrzi a beküldött űrlapot. Tiszta függvények,
// Node.js-ben önállóan tesztelhetők.
// ============================================================

import { normalizeText, isColorWord, generationOf, ROMAN_GEN, canonSurfacePhrases } from "./normalize.js";

export const TIERS = ["Elite", "Pro", "Academy", "Club"];

// Az automatikus rendezés döntéseinek jelölése (feed_items.skip_reason eleje):
// ezeket a következő automatikus rendezés újraértékelheti, a kézi döntéseket nem.
export const AUTO_NOTE = "Automatikus rendezés";
export const SURFACES = ["FG", "AG", "SG", "MG", "TF", "IC"];
export const STYLES = ["speed", "control", "power", "classic"];
export const WIDTHS = ["narrow", "regular", "wide"];

// A terméknévben gyakori, a modellnévhez nem tartozó szavak
const FILLER = new Set([
  "focicipo", "futballcipo", "stoplis", "cipo", "cipok", "ferfi", "noi", "unisex", "felnott", "teremcipo",
  "mufuves", "salakos", "football", "boots", "boot", "cleats", "zoom", "air", "uj", "new", "es", "and",
  "jr", "junior", "gyerek", "kids", "senior", "sr", "low", "cut", "alacsony", "szaru", "stopli", "stoplik",
  "women", "womens", "zm", "teremfocicipo",
  "focicipok", "futballcipok", "teremcipok", "labdarugo", "labdarugocipo", "sportcipo", "terepcipo", "eles",
  "fiu", "lany", "ferfiak", "noknek", "edzocipo", "shoes", "shoe", "soccer", "laced", "futsal",
]);

// Talpjelölések, ahogy a webshopok írják (a név ezeknél ér véget)
const SURFACE_RE = /^(fg|ag|sg|mg|tf|tt|ic|in|it)([/+-](fg|ag|sg|mg|tf|tt|ic|in|it|pro))*$/i;

// Márkánként a kategóriaszavak, ahogy a modellnévben szerepelnek
const TIER_WORDS = new Set(["elite", "pro", "profi", "academy", "acad", "club", "league", "ultimate", "csucs", "match", "play"]);

// Különkiadás- és generációjelölések: ugyanannak a modellnek a változatai
// (MDS = Mercurial Dream Speed, KM = Kylian Mbappé, LV8, LE, DF = Dynamic Fit,
// AC = Anti-Clog). A katalógus generáció- és kiadásfüggetlen.
export const EDITION_WORDS = new Set(["mds", "km", "kylian", "mbappe", "cr7", "united", "lv8", "le", "se", "df",
  "ac", "anticlog", "erling", "haaland", "fe"]);
const ROMAN = /^(ii|iii|iv|v|vi|vii|viii|ix)$/i;

// A modell azonosító szavai: család, kategória, talp, szín és különkiadás
// nélkül. Két modell akkor ugyanaz, ha ezek, a márka, a család, a generáció
// („II” = „2”), a kategória és a talptípus (FG/AG/SG/MG/TF/IC) is megegyezik.
const KEY_STRIP = new Set([...TIER_WORDS, "fg", "ag", "sg", "mg", "tf", "tt", "ic", "in", "it"]);

export function modelKeyWords(name, lineName = "") {
  const lineWords = new Set(normalizeText(lineName).split(" ").filter(Boolean));
  return normalizeText(name).split(" ")
    .filter((t) => t && !KEY_STRIP.has(t) && !lineWords.has(t) && !EDITION_WORDS.has(t) && !ROMAN.test(t)
      && !/^\d+$/.test(t) && !FILLER.has(t) && !isColorWord(t))
    .sort();
}

// A modellnév „zaja”: különkiadás, generációjelölés, kategória nélküli
// számjelölés, több talpjelölés. Összevonáskor a legkevésbé zajos név marad.
export function nameNoise(name) {
  const raw = String(name || "");
  const tks = normalizeText(raw).split(" ").filter(Boolean);
  let n = 0;
  for (const t of tks) if (EDITION_WORDS.has(t) || ROMAN.test(t) || /^\d+$/.test(t)) n++;
  if (!tks.some((t) => TIER_WORDS.has(t))) n++;
  if (/\b(SG|AG)-PRO\b/i.test(raw)) n++;
  const surfaces = tks.filter((t) => ["fg", "ag", "sg", "mg", "tf", "tt", "ic", "in", "it"].includes(t));
  if (surfaces.length > 1) n += surfaces.length - 1;
  return n;
}

export function catalogKey({ brand, line, tier, surface, name }) {
  const gen = generationOf(name, brand);
  const words = modelKeyWords(name, line).join(" ") + (gen ? ` g${gen}` : "");
  return [normalizeText(brand), normalizeText(line), words.trim(), tier || "", surface || ""].join("|");
}

export function slugify(s) {
  return normalizeText(s).replace(/\s+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function niceCase(word) {
  if (SURFACE_RE.test(word)) return word.toUpperCase();
  const tierFix = { acad: "Academy", profi: "Pro", csucs: "Ultimate" }[normalizeText(word)];
  if (tierFix) return tierFix;
  if (TIER_WORDS.has(normalizeText(word))) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  if (/^[A-Z0-9]{2,3}$/.test(word)) return word; // GX, F50, II
  if (word === word.toUpperCase() && /[A-ZÁÉÍÓÖŐÚÜŰ]/.test(word)) {
    return word.charAt(0) + word.slice(1).toLowerCase();
  }
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// ------------------------------------------------------------
// Javaslat egy feedtételből
// item:  { title }
// attrs: a normalize.extractAttributes eredménye (brand, line, tier, surface)
// lines: [{ id, slug, name, brand_slug, defaults }] – a katalógus modellcsaládjai
// ------------------------------------------------------------
export function suggestBoot(item, attrs, lines = []) {
  const brand = attrs?.brand || null;
  const raw = canonSurfacePhrases(String(item?.title || ""))
    .replace(/[()[\]{},;|]/g, " ")
    .replace(/\s[–—-]\s.*$/, " ") // „… FG – fekete/arany”: a gondolatjel utáni rész szín, méret
    .split(/\s+/)
    .filter(Boolean);
  // A márkanév előtti leírás („Fűzés nélküli stoplik adidas F50 …”) nem a modellnév része
  const brandAt = brand ? raw.findIndex((w) => normalizeText(w) === brand) : -1;
  if (brandAt > 0) raw.splice(0, brandAt);

  const words = [];
  for (const w of raw) {
    const n = normalizeText(w);
    if (!n) continue;
    if (brand && n === brand) continue;
    // A generáció a név része („Vapor 16”, „Phantom GX II”), a méret és más szám nem
    const gen = attrs?.generation ?? null;
    if (/^\d+([.,/]\d+)?$/.test(w)) { if (gen && w === String(gen) && !words.includes(w)) words.push(w); continue; }
    if (ROMAN.test(n)) { if (gen && ROMAN_GEN[n] === gen && !words.includes(w.toUpperCase())) words.push(w.toUpperCase()); continue; }
    if (FILLER.has(n) || isColorWord(n) || n.split(" ").every((p) => isColorWord(p))) continue;
    if (EDITION_WORDS.has(n)) continue;
    // Gyártói cikkszám a névben („DV4328”, „io8712-001”, „107563-01”)
    if (/^[a-z]{2}\d{4}(-\d{3})?$/i.test(w) || /^10\d{4}(-\d{2})?$/.test(w)) continue;
    if (SURFACE_RE.test(w)) {
      // A talp a katalógus egységes jelölésével (SG-PRO → SG, TT → TF, IT/IN → IC, FG/MG → FG)
      words.push(attrs?.surface || w.toUpperCase());
      break; // a talpjelölés után már szín, méret jön
    }
    if (words.some((x) => normalizeText(x) === n)) continue; // ismétlés („FT … FT”)
    if (n === "high" && /superfly/i.test(item?.title || "")) continue; // a Superfly eleve magas szárú
    words.push(niceCase(w));
  }

  const brandLines = lines.filter((l) => l.brand_slug === brand);
  const line = brandLines.find((l) => l.slug === attrs?.line)
    || brandLines.find((l) => normalizeText(l.name).split(" ").every((p) => words.some((w) => normalizeText(w) === p)))
    || null;

  // Új modellcsalád javasolt neve: az első szó, ami nem kategória és nem talp
  const newLineName = line ? null : words.find((w) => !TIER_WORDS.has(normalizeText(w)) && !SURFACE_RE.test(w)) || null;

  // A katalógus elnevezése: modellcsalád + modellnév + kategória + talp, generációszám nélkül
  let name = words.join(" ").trim();
  if (line && !normalizeText(name).startsWith(normalizeText(line.name))) {
    name = `${line.name} ${words.filter((w) => normalizeText(w) !== normalizeText(line.name)).join(" ")}`.trim();
  }

  const d = line?.defaults || {};
  return {
    brand_slug: brand,
    line_id: line?.id ?? null,
    new_line_name: newLineName,
    name: name.slice(0, 80),
    slug: slugify(name),
    tier: attrs?.tier || "",
    surface: attrs?.surface || "",
    play_style: d.play_style || "",
    width_fit: d.width_fit || "",
    weight_grams: attrs?.tier && d.weight_by_tier?.[attrs.tier] ? d.weight_by_tier[attrs.tier] : d.weight_grams ?? null,
  };
}

// ------------------------------------------------------------
// Az „új modell” űrlap ellenőrzése
// ------------------------------------------------------------
export function validateNewBoot(b) {
  if (!b || typeof b !== "object") return { error: "Érvénytelen kérés." };
  const name = String(b.name || "").trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 80) return { error: "A modell neve 3–80 karakter legyen." };
  if (!TIERS.includes(b.tier)) return { error: "Válassz kategóriát (Elite, Pro, Academy, Club)." };
  if (!SURFACES.includes(b.surface)) return { error: "Válassz talpat." };
  if (b.play_style && !STYLES.includes(b.play_style)) return { error: "Ismeretlen játékstílus." };
  if (b.width_fit && !WIDTHS.includes(b.width_fit)) return { error: "Ismeretlen szélesség." };
  let weight = null;
  if (b.weight_grams !== undefined && b.weight_grams !== null && b.weight_grams !== "") {
    weight = Number(b.weight_grams);
    if (!Number.isInteger(weight) || weight < 120 || weight > 450) return { error: "A tömeg 120 és 450 gramm közötti egész szám legyen." };
  }
  const lineId = b.line_id ? Number(b.line_id) : null;
  const newLine = String(b.new_line_name || "").trim().replace(/\s+/g, " ");
  if (!lineId && (newLine.length < 2 || newLine.length > 40)) {
    return { error: "Válassz modellcsaládot, vagy adj meg újat (2–40 karakter)." };
  }
  const brandSlug = String(b.brand_slug || "").trim();
  if (!lineId && !brandSlug) return { error: "Új modellcsaládhoz márka is kell." };
  const slug = slugify(b.slug || name);
  if (slug.length < 3) return { error: "Érvénytelen URL-név." };
  return {
    ok: true,
    data: {
      name, slug, tier: b.tier, surface: b.surface,
      play_style: b.play_style || null, width_fit: b.width_fit || null, weight_grams: weight,
      line_id: lineId, new_line_name: lineId ? null : newLine, brand_slug: brandSlug || null,
      tagline: String(b.tagline || "").trim().slice(0, 160) || null,
    },
  };
}

// Egy modellcsalád alapértékei a meglévő modelljei alapján (leggyakoribb
// stílus és szélesség, kategóriánkénti átlagtömeg).
export function lineDefaults(boots) {
  const mode = (arr) => {
    const m = new Map();
    for (const v of arr.filter(Boolean)) m.set(v, (m.get(v) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  const byTier = {};
  for (const t of TIERS) {
    const ws = boots.filter((b) => b.tier === t && b.weight_grams).map((b) => b.weight_grams);
    if (ws.length) byTier[t] = Math.round(ws.reduce((a, b) => a + b, 0) / ws.length);
  }
  const all = boots.map((b) => b.weight_grams).filter(Boolean);
  return {
    play_style: mode(boots.map((b) => b.play_style)),
    width_fit: mode(boots.map((b) => b.width_fit)),
    weight_grams: all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null,
    weight_by_tier: byTier,
  };
}
