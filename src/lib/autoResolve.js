// ============================================================
// Automatikus katalógusrendezés
// src/lib/autoResolve.js
//
// A böngészőben fut. Minden nem kézzel eldöntött tételről eldönti, melyik
// modellhez tartozik – vagy hogy egyelőre kimarad az oldalról. Döntés csak
// akkor születik, ha a márka, a modellcsalád, a kategória és a talptípus
// egyértelmű (a névből, a termékleírásból vagy egy másik webshop azonos
// gyártói kódú termékéből), és a generáció sem kétes. Eltérő talp,
// kategória vagy generáció sosem kerül egy modellbe.
// ============================================================

import { extractAttributes, generationOf, normalizeText } from "../../worker/feed/normalize.js";
import { suggestBoot, catalogKey, AUTO_NOTE } from "../../worker/feed/catalog.js";
import { extractCodes } from "../../worker/feed/codes.js";

export { AUTO_NOTE };

// Gyártói cikkszám: worker/feed/codes.js
export { extractCodes };

// Egyszerű unió–keresés a közös cikkszámú tételekhez
function unionFind(n) {
  const p = Array.from({ length: n }, (_, i) => i);
  const find = (x) => (p[x] === x ? x : (p[x] = find(p[x])));
  return { find, union: (a, b) => { p[find(a)] = find(b); } };
}

// A generáció beírása a modellnévbe, ha a név nem tartalmazza
// („Copa Gloro FG” + 2 → „Copa Gloro 2 FG”): a kategória/talp elé kerül.
const TIER_OR_SURFACE = /^(elite|pro|academy|club|league|ultimate|match|play|fg|ag|sg|mg|tf|ic)$/i;
function withGeneration(name, gen) {
  if (!gen || generationOf(name)) return name;
  const words = name.split(" ");
  const at = words.findIndex((w, i) => i > 0 && TIER_OR_SURFACE.test(normalizeText(w)));
  words.splice(at > 0 ? at : words.length, 0, String(gen));
  return words.join(" ");
}

// A modellnév talpjelöléssel végződik („Tiempo Legend 10 Elite” → „… Elite FG”)
function withSurface(name, surface) {
  if (!surface) return name;
  const last = normalizeText(name.split(" ").pop());
  return /^(fg|ag|sg|mg|tf|ic)$/.test(last) ? name : `${name} ${surface}`;
}

const familyOf = (key) => key.replace(/ g\d+(?=\|)/, "").replace(/\|g\d+\|/, "||");

export const GENLESS_SHARE = 2 / 3;

export const HOLD_REASONS = {
  line: "nem derül ki a modellcsalád",
  tier: "nem derül ki a kategória",
  surface: "nem derül ki a talptípus",
  generation: "nem derül ki a generáció (a modellnek több generációja is kapható)",
  name: "nem képezhető modellnév",
  brand: "a márka nincs a katalógusban",
  notboot: "nem felnőtt futballcipő (például sípcsontvédő)",
};

// items: /api/admin/catalog/open-items?scope=auto; lines: /api/admin/catalog/lines; boots: /api/boots
export function planAutoResolve(items, lines, boots, partnerNames = {}) {
  const brands = new Set(lines.map((l) => l.brand_slug));
  const lineName = new Map(lines.map((l) => [l.id, l.name]));

  // 1. Jellemzők a névből és a leírásból vett jelzésből
  const recs = items.map((it) => {
    const attrs = extractAttributes({ title: it.title, brand: it.brand, tier_hint: it.tier_hint, surface_hint: it.surface_hint });
    return { it, attrs, codes: extractCodes(it, attrs.brand), filled: [] };
  });

  // 2. Azonos gyártói kód = azonos termék: a hiányzó generáció, kategória, talp
  //    a csoport többi tagjából pótolható, ha azok egybehangzóak
  const uf = unionFind(recs.length);
  const byCode = new Map();
  recs.forEach((r, i) => r.codes.forEach((c) => {
    const k = `${r.attrs.brand}:${c}`;
    if (byCode.has(k)) uf.union(i, byCode.get(k)); else byCode.set(k, i);
  }));
  const groups = new Map();
  recs.forEach((r, i) => { const g = uf.find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    for (const field of ["generation", "tier", "surface"]) {
      const vals = new Set(members.map((m) => m.attrs[field]).filter(Boolean));
      if (vals.size !== 1) continue;
      const v = [...vals][0];
      for (const m of members) if (!m.attrs[field]) { m.attrs = { ...m.attrs, [field]: v }; m.filled.push(field); }
    }
  }

  // 3. Modelljavaslat és kulcs tételenként
  for (const r of recs) {
    const a = r.attrs;
    // Ami a mostani szabályok szerint nem felnőtt futballcipő (sípcsontvédő, gyerekcipő), kimarad
    if (!a.is_boot || a.junior) { r.hold = "notboot"; continue; }
    if (!a.brand || !brands.has(a.brand)) { r.hold = "brand"; continue; }
    const s = suggestBoot({ title: r.it.title }, a, lines);
    if (!s.line_id && !s.new_line_name) { r.hold = "line"; continue; }
    if (!a.tier || !s.tier) { r.hold = "tier"; continue; }
    if (!a.surface || !s.surface) { r.hold = "surface"; continue; }
    if (!s.name) { r.hold = "name"; continue; }
    const name = withSurface(withGeneration(s.name, a.generation), s.surface);
    const line = s.line_id ? lineName.get(s.line_id) : s.new_line_name;
    r.suggestion = { ...s, name };
    r.key = catalogKey({ brand: s.brand_slug, line, tier: s.tier, surface: s.surface, name });
    r.family = familyOf(r.key);
  }

  // 3b. Új modellcsalád csak akkor, ha legalább két webshop így nevezi
  //     (egy bolt leíró szava ne legyen modellcsalád)
  const newLineShops = new Map();
  for (const r of recs) if (r.key && r.suggestion.new_line_name) {
    const k = `${r.suggestion.brand_slug}:${normalizeText(r.suggestion.new_line_name)}`;
    if (!newLineShops.has(k)) newLineShops.set(k, new Set());
    newLineShops.get(k).add(r.it.partner_id);
  }
  for (const r of recs) if (r.key && r.suggestion.new_line_name) {
    const k = `${r.suggestion.brand_slug}:${normalizeText(r.suggestion.new_line_name)}`;
    if (newLineShops.get(k).size < 2) { r.hold = "line"; r.key = null; }
  }

  // 4. Generáció: ha a modellnek számozott generációi is kaphatók, a generáció
  //    nélküli név csak akkor dönthető el, ha a webshopok túlnyomórészt így nevezik
  //    (például az Adidas a mostani Predatort nem számozza): legalább 2/3 arányban.
  //    Különben kimarad (Nike „Phantom GX” – az I. vagy a II.?).
  const fam = new Map();
  for (const r of recs) if (r.key) {
    const f = fam.get(r.family) || { total: 0, genless: 0 };
    f.total++;
    if (!r.attrs.generation) f.genless++;
    fam.set(r.family, f);
  }
  for (const r of recs) if (r.key && !r.attrs.generation) {
    const f = fam.get(r.family);
    if (f.genless < f.total && f.genless / f.total < GENLESS_SHARE) { r.hold = "generation"; r.key = null; }
  }

  // 5. Célmodell: meglévő (azonos kulcs) vagy új
  const existing = new Map();
  for (const b of boots) {
    const k = catalogKey({ brand: b.brand_slug, line: b.line_name, tier: b.tier, surface: b.surface, name: b.name });
    if (!existing.has(k)) existing.set(k, b);
  }
  const targets = new Map();
  for (const r of recs) {
    if (!r.key) continue;
    if (!targets.has(r.key)) {
      const b = existing.get(r.key) || null;
      targets.set(r.key, { key: r.key, boot: b, suggestion: r.suggestion, names: new Map(), items: [], partners: new Set(), image: null });
    }
    const t = targets.get(r.key);
    t.items.push(r);
    t.names.set(r.suggestion.name, (t.names.get(r.suggestion.name) || 0) + 1);
    t.partners.add(partnerNames[r.it.partner_id] || `#${r.it.partner_id}`);
    if (!t.image && r.it.image_url) t.image = r.it.image_url;
  }

  // 6. Teendők: csak ami változik
  const assign = [], newModels = [], hold = [];
  for (const t of targets.values()) {
    // Új modell neve: a leggyakoribb névváltozat, generációval
    const best = [...t.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    if (!t.boot) newModels.push({ key: t.key, suggestion: { ...t.suggestion, name: best, slug: undefined }, count: t.items.length, partners: [...t.partners].sort(), image: t.image });
    const move = t.items.filter((r) => !(r.it.match_status === "matched" && t.boot && r.it.boot_id === t.boot.id));
    if (move.length) assign.push({ key: t.key, boot_id: t.boot?.id ?? null, name: t.boot?.name || best, item_ids: move.map((r) => r.it.id) });
  }
  const reasons = {};
  for (const r of recs) if (r.hold) {
    reasons[r.hold] = (reasons[r.hold] || 0) + 1;
    // Ami már így van félretéve (ugyanezzel az indokkal), azt nem írjuk újra
    const note = `${AUTO_NOTE}: ${HOLD_REASONS[r.hold]}`;
    const already = r.it.match_status === "review" && r.it.match_method === "manual" && r.it.skip_reason === note;
    if (!already) hold.push({ id: r.it.id, reason: r.hold, note });
  }

  const decided = recs.filter((r) => r.key).length;
  return {
    total: recs.length, decided, held: recs.length - decided, reasons,
    filledByCode: recs.filter((r) => r.filled.length && r.key).length,
    models: targets.size, newModels: newModels.sort((a, b) => b.partners.length - a.partners.length || b.count - a.count),
    assign, hold,
    holdSamples: recs.filter((r) => r.hold).slice(0, 400).map((r) => ({ id: r.it.id, title: r.it.title, reason: r.hold, image: r.it.image_url })),
  };
}
