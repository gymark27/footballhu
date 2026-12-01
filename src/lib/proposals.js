// ============================================================
// Javasolt új katalógusmodellek a nyitott feedtételekből
// src/lib/proposals.js
//
// A böngészőben fut (a Worker processzorideje így nem nő): a nem
// párosított és ellenőrzésre váró tételekből a terméknév alapján
// modelljavaslatot készít (worker/feed/catalog.js), és az azonos
// javaslatokat csoportosítja. Minél több webshop árul egy modellt,
// annál biztosabb, hogy valódi, felveendő modell.
// ============================================================

import { extractAttributes, generationOf } from "../../worker/feed/normalize.js";
import { suggestBoot, catalogKey } from "../../worker/feed/catalog.js";

// items: [{ id, partner_id, title, brand, price_huf, sale_price_huf, match_status, boot_id, generation }]
// lines: /api/admin/catalog/lines; boots: /api/boots (név, márka)
export function buildProposals(items, lines, boots = [], partnerNames = {}) {
  const brands = new Set(lines.map((l) => l.brand_slug));
  const lineName = new Map(lines.map((l) => [l.id, l.name]));
  // A meglévő modellek ugyanazzal a kulccsal, amivel a javaslatok csoportosulnak:
  // márka, család, modellszavak, kategória, talptípus (generáció és különkiadás nélkül)
  const existing = new Set(boots.map((b) => catalogKey({
    brand: b.brand_slug, line: b.line_name, tier: b.tier, surface: b.surface, name: b.name,
  })));
  const groups = new Map();
  const bootGen = new Map(boots.map((b) => [b.id, generationOf(b.name, b.brand_slug)]));

  for (const it of items) {
    // Párosított tétel csak akkor, ha a neve más generációt mond, mint a modellje
    // (például „Vapor 16” egy generáció nélküli „Vapor” modellen)
    if (it.match_status === "matched") {
      if (!it.generation || !bootGen.has(it.boot_id) || bootGen.get(it.boot_id) === it.generation) continue;
    }
    const attrs = extractAttributes({ title: it.title, brand: it.brand, tier_hint: it.tier_hint, surface_hint: it.surface_hint });
    if (!attrs.brand || !brands.has(attrs.brand) || !attrs.is_boot || attrs.junior) continue;
    const s = suggestBoot({ title: it.title }, attrs, lines);
    if (!s.name) continue;
    const line = s.line_id ? lineName.get(s.line_id) : s.new_line_name;
    const key = catalogKey({ brand: s.brand_slug, line, tier: s.tier, surface: s.surface, name: s.name });
    if (!groups.has(key)) {
      groups.set(key, {
        key, suggestion: s, names: new Map(), count: 0, partners: new Set(), minPrice: Infinity, maxPrice: 0, samples: [], image: null,
        complete: Boolean(s.tier && s.surface && (s.line_id || s.new_line_name)),
        exists: existing.has(key),
      });
    }
    const g = groups.get(key);
    g.names.set(s.name, (g.names.get(s.name) || 0) + 1);
    g.count++;
    g.partners.add(partnerNames[it.partner_id] || `#${it.partner_id}`);
    const price = it.sale_price_huf ?? it.price_huf;
    if (price) { g.minPrice = Math.min(g.minPrice, price); g.maxPrice = Math.max(g.maxPrice, price); }
    if (g.samples.length < 3) g.samples.push(it.title);
    if (!g.image && it.image_url) g.image = it.image_url;
  }

  return [...groups.values()]
    .map((g) => {
      // A csoport neve: a leggyakoribb névváltozat (a családnévvel kezdődőek előnyben)
      const best = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const { names: _NAMES, ...rest } = g;
      return {
        ...rest, suggestion: { ...g.suggestion, name: best, slug: undefined },
        partners: [...g.partners].sort(), shopCount: g.partners.size, minPrice: g.minPrice === Infinity ? null : g.minPrice,
      };
    })
    .sort((a, b) => b.shopCount - a.shopCount || b.count - a.count || a.suggestion.name.localeCompare(b.suggestion.name));
}
