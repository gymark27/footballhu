// ============================================================
// Termékfeed-importáló – párosítás a katalógussal (F-31)
// worker/feed/match.js
//
// A rekordösszekapcsolás szokásos lépései (Christen, 2012):
//   1. normalizálás és attribútumkinyerés (normalize.js);
//   2. blokkolás: csak az azonos márkájú és modellcsaládú
//      katalógustételek jönnek szóba;
//   3. összehasonlítás: kategória, talp és modellnév egyezése;
//   4. osztályozás: párosított / kézi ellenőrzésre vár / nem párosítható.
//
// A vonalkód (GTIN) a legerősebb azonosító: ha egyszer már ismert,
// a párosítás azonnal eldől. Puszta szöveges hasonlóság alapján
// soha nem párosítunk automatikusan, csak javaslatot teszünk.
// ============================================================

import { tokens, KNOWN_MODEL_WORDS, ROMAN_GEN, generationOf } from "./normalize.js";

export const THRESHOLDS = { match: 0.85, review: 0.55, margin: 0.1 };
export const SCORE_WEIGHTS = { tier: 0.35, surface: 0.35, model: 0.30 };
// Generáció: eltérő generáció nem lehet ugyanaz a modell (legfeljebb 0,5 pont);
// ha csak az egyik oldalon ismert, kis levonás – így a pontos generációjú modell nyer,
// generáció nélküli katalógusmodellnél pedig a „családmodell” marad a tartalék.
export const GENERATION = { mismatchCap: 0.5, unknownPenalty: 0.12 };

// Kategória- és talpszavak, amelyeket a katalógusnévből el kell hagyni,
// hogy csak a modellnév maradjon („Mercurial Vapor Elite FG” → vapor).
const STRIP = new Set(["elite", "pro", "academy", "club", "league", "ultimate", "match", "play",
  "fg", "ag", "sg", "mg", "tf", "tt", "ic", "in", "it"]);

// ------------------------------------------------------------
// Katalógusindex
// boots: [{ id, name, brand_slug, line_slug, tier, surface }]
// ------------------------------------------------------------
export function buildCatalogIndex(boots) {
  const byBlock = new Map();
  const vocab = new Set(KNOWN_MODEL_WORDS);
  // Márkánként a katalógus modellcsaládjai: így az adminfelületen újonnan
  // felvett család (például az Adidas F50) is felismerhető a névből,
  // nem csak a normalize.js beépített szótárában szereplők.
  const linesByBrand = new Map();
  const items = boots.map((b) => {
    const lineWords = new Set(tokens(b.line_slug));
    const model = tokens(b.name).filter((t) => !STRIP.has(t) && !lineWords.has(t) && !/^\d+$/.test(t) && !ROMAN_GEN[t]);
    model.forEach((w) => vocab.add(w));
    const item = { ...b, model, generation: generationOf(b.name, b.brand_slug), nameTokens: tokens(b.name) };
    const key = `${b.brand_slug}|${b.line_slug}`;
    if (!byBlock.has(key)) byBlock.set(key, []);
    byBlock.get(key).push(item);
    if (!linesByBrand.has(b.brand_slug)) linesByBrand.set(b.brand_slug, new Map());
    linesByBrand.get(b.brand_slug).set(b.line_slug, [...lineWords]);
    return item;
  });
  return { items, byBlock, vocab, linesByBrand, byId: new Map(items.map((i) => [i.id, i])) };
}

// A katalógus modellcsaládjai közül az, amelynek minden szava szerepel a
// terméknévben (több találatnál a hosszabb nevű).
export function detectCatalogLine(title, brand, index) {
  const lines = index.linesByBrand?.get(brand);
  if (!lines) return null;
  const set = new Set(tokens(title));
  let best = null;
  for (const [slug, words] of lines) {
    if (words.length && words.every((w) => set.has(w)) && (!best || words.join("").length > best.len)) {
      best = { slug, len: words.join("").length };
    }
  }
  return best?.slug ?? null;
}

function dice(a, b) {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0.5; // egyik oldalon nincs modellnév: bizonytalan
  const A = new Set(a), B = new Set(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size);
}

export function scoreCandidate(attrs, cand, vocab) {
  const tier = attrs.tier ? (attrs.tier === cand.tier ? 1 : 0) : 0.5;
  const surface = attrs.surface
    ? attrs.surface === cand.surface ? 1 : attrs.surface_alt.includes(cand.surface) ? 0.8 : 0
    : 0.5;
  const feedModel = attrs.model_words.filter((w) => vocab.has(w));
  const model = dice(feedModel, cand.model);
  let score = SCORE_WEIGHTS.tier * tier + SCORE_WEIGHTS.surface * surface + SCORE_WEIGHTS.model * model;
  const fg = attrs.generation ?? null, cg = cand.generation ?? null;
  const generation = fg && cg ? (fg === cg ? 1 : 0) : fg || cg ? 0.5 : 1;
  if (generation === 0) score = Math.min(score, GENERATION.mismatchCap);
  // A levonás nem viszi az ellenőrzési küszöb alá a tételt (az ellenőrzési sorban maradjon)
  else if (generation === 0.5) score = Math.max(Math.min(score, THRESHOLDS.review), score - GENERATION.unknownPenalty);
  return { score: Math.round(score * 1000) / 1000, parts: { tier, surface, model: Math.round(model * 100) / 100, generation } };
}

// ------------------------------------------------------------
// Egy feedtétel párosítása
// gtinMap: Map(gtin → boot_id)
// Eredmény: { status, boot_id, method, score, suggestions, reason }
// ------------------------------------------------------------
export function matchRow(row, attrs, index, gtinMap = new Map()) {
  // Nem futballcipő vagy gyerekcipő: kihagyjuk (a katalógus felnőttméretű csukákat tartalmaz).
  if (!attrs.is_boot) return result("skipped", { reason: "nem futballcipő" });
  if (attrs.junior) return result("skipped", { reason: "gyerekcipő" });

  if (row.gtin && gtinMap.has(row.gtin)) {
    return result("matched", { boot_id: gtinMap.get(row.gtin), method: "gtin", score: 1 });
  }

  if (!attrs.brand) return result("unmatched", { reason: "ismeretlen márka" });

  const line = attrs.line || detectCatalogLine(row.title, attrs.brand, index);
  const block = line ? index.byBlock.get(`${attrs.brand}|${line}`) || [] : [];

  if (!block.length) {
    // Tartalék: szöveges hasonlóság a márka összes modelljével – csak javaslat.
    const sims = index.items
      .filter((c) => c.brand_slug === attrs.brand)
      .map((c) => ({ boot_id: c.id, name: c.name, score: Math.round(dice(tokens(row.title), c.nameTokens) * 1000) / 1000 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    const reason = line ? "a modellcsalád nincs a katalógusban" : "ismeretlen modellcsalád";
    return sims[0]?.score >= 0.6
      ? result("review", { method: "similarity", score: sims[0].score, suggestions: sims, reason })
      : result("unmatched", { suggestions: sims, reason });
  }

  const ranked = block
    .map((c) => ({ boot_id: c.id, name: c.name, ...scoreCandidate(attrs, c, index.vocab) }))
    .sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  const margin = second ? best.score - second.score : 1;
  const suggestions = ranked.slice(0, 3).map(({ boot_id, name, score }) => ({ boot_id, name, score }));

  if (best.score >= THRESHOLDS.match && margin >= THRESHOLDS.margin) {
    return result("matched", { boot_id: best.boot_id, method: "key", score: best.score, suggestions });
  }
  if (best.score >= THRESHOLDS.review) {
    return result("review", { method: "key", score: best.score, suggestions, reason: explainReview(attrs, best) });
  }
  return result("unmatched", { score: best.score, suggestions, reason: "nincs elég hasonló katalógustétel" });
}

function explainReview(attrs, best) {
  const why = [];
  if (best.parts.tier < 1) why.push(attrs.tier ? "eltérő kategória" : "nem derül ki a kategória");
  if (best.parts.surface < 1) why.push(attrs.surface ? "eltérő talp" : "nem derül ki a talp");
  if (best.parts.model < 1) why.push("eltérő vagy hiányzó modellnév");
  if (best.parts.generation === 0) why.push("eltérő generáció");
  else if (best.parts.generation < 1) why.push("nem derül ki a generáció");
  return why.join(", ") || "kis különbség a legjobb két jelölt között";
}

function result(status, o = {}) {
  return {
    status,
    boot_id: o.boot_id ?? null,
    method: o.method ?? null,
    score: o.score ?? null,
    suggestions: o.suggestions ?? [],
    reason: o.reason ?? null,
  };
}
