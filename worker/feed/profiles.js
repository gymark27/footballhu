// ============================================================
// Cipőprofilok: játékstílus, szabás (lábfej-szélesség) és tömeg
// almodellenként, forrásmegjelöléssel – a BootsFinder pontozásához.
// worker/feed/profiles.js
//
// Elv: csak forrással alátámasztott érték kerül a modellre. Ahol nincs
// megbízható adat, ott az érték üres (null), és a BootsFinder az adott
// szempontot semlegesnek veszi. A stílus és a szabás modellcsaládonként
// (almodellenként) azonos a kategóriák között (közös kaptafa és felsőrész-
// koncepció); a tömeget a gyártók/forrásaink csak a csúcsmodellekhez adják
// meg, ezért az csak az adott generáció Elite (Puma: Ultimate) modelljénél
// szerepel. A szabály azonosítója a boots.profile_source mezőbe kerül.
// ============================================================

export const PROFILE_SOURCES = {
  S1: "Unisport: Best Football Boots for 2026 – Top 14 models ranked. https://www.unisportstore.com/guides/best-football-boots-for-2026-top-14-models-ranked (letöltve: 2026. 11. 08.)",
  S2: "Unisport: Top 10 Best adidas Football Boots 2026. https://www.unisportstore.com/guides/top-10-best-adidas-football-boots-2026/ (letöltve: 2026. 11. 08.)",
  S3: "FourFourTwo: Nike Phantom GX 2 Elite review. https://fourfourtwo.com/reviews/nike-phantom-gx-2-elite-review-an-improvement-on-the-best-football-boot-of-2023 (letöltve: 2026. 11. 08.)",
  S4: "FourFourTwo: Adidas X Crazyfast+ review. https://www.fourfourtwo.com/reviews/adidas-x-crazyfast-review-a-super-lightweight-speed-boot-offering-a-barefoot-sensation (letöltve: 2026. 11. 08.)",
  S5: "FourFourTwo: Puma King Ultimate review. https://fourfourtwo.com/reviews/puma-king-ultimate-review-is-this-reimagining-of-a-cult-classic-worth-the-upgrade (letöltve: 2026. 11. 08.)",
  S6: "Unisport: Puma Future 8 Ultimate FG termékoldal. https://www.unisportstore.com/football-boots/future-8-ultimate-launch-fg-puma-white-puma-black-lime-squeeze-green-glare/358430/ (letöltve: 2026. 11. 08.)",
  S7: "Just Football Gear: Best Football Boots 2026 – Every Budget, Every Position. https://justfootballgear.com/guides/best-football-boots-2026 (letöltve: 2026. 11. 08.)",
};

// Az első illeszkedő szabály érvényes (a sorrend számít: a szűkebb előbb).
// weights: csak forrással alátámasztott tömeg, adott generáció adott kategóriájára.
export const PROFILE_RULES = [
  { id: "nike-superfly", brand: "nike", re: /superfly/, style: "speed", width: "narrow", src: ["S1"],
    note: "Szélsők, csatárok; standard–keskeny láb („suits players with standard to narrow feet”).",
    weights: [{ re: /superfly\s*10\b/, tier: "Elite", grams: 195, src: "S1" }] },
  { id: "nike-vapor", brand: "nike", re: /mercurial|vapor/, style: "speed", width: "narrow", src: ["S1", "S7"],
    note: "Szélsők, csatárok; a lábfejen a Superflyjal azonos szabás („standard to narrow”).",
    weights: [{ re: /vapor\s*16\b/, tier: "Elite", grams: 185, src: "S1" }] },
  { id: "nike-phantom-6", brand: "nike", re: /phantom\s*6\b/, style: "control", width: "regular", src: ["S1"],
    note: "Csatárok, támadó középpályások, befejezők; „true to size, medium forefoot”.",
    weights: [{ re: /phantom\s*6\b/, tier: "Elite", grams: 205, src: "S1" }] },
  { id: "nike-phantom-gx", brand: "nike", re: /phantom.*\bgx\b/, style: "control", width: "wide", src: ["S3", "S7"],
    note: "Kreatív, irányító játékosok; „a great option for those with wider feet” (GX 2).", weights: [] },
  { id: "nike-phantom", brand: "nike", re: /phantom/, style: "control", width: null, src: ["S1", "S3"],
    note: "Phantom-család (pl. Luna): kontrollra tervezett; a szabásra nincs megbízható forrás.", weights: [] },
  { id: "nike-tiempo", brand: "nike", re: /tiempo|legend/, style: "classic", width: "regular", src: ["S1", "S7"],
    note: "Védők, középpályások; „slightly wider forefoot than the Nike Mercurial line”.", weights: [] },
  { id: "adidas-f50", brand: "adidas", re: /\bf50\b/, style: "speed", width: "narrow", src: ["S1", "S2"],
    note: "Gyorsasági cipő; „very tight”, „aggressive fit may not suit every player”.",
    weights: [
      { re: /\bevo\b/, tier: "Elite", grams: 130, src: "S2" },
      { re: /messi/, tier: "Elite", grams: 185, src: "S1" },
    ] },
  { id: "adidas-x", brand: "adidas", re: /\bx\b|crazyfast|speedportal|speedflow/, style: "speed", width: "regular", src: ["S4"],
    note: "Gyorsasági cipő, de „fit a little wider than conventional speed boots”.", weights: [] },
  { id: "adidas-predator", brand: "adidas", re: /predator/, style: "control", width: "regular", src: ["S1", "S2", "S7"],
    note: "Irányító középpályások, kontrollra; „runs narrower than the adidas Copa line”.",
    // A 2024 utáni Predator (generációjelölés nélkül: „Predator Elite”)
    weights: [{ re: /^(?!.*(accuracy|edge|freak|mutator|\b(18|19|20)\b|\.\d)).*predator/, tier: "Elite", grams: 210, src: "S1" }] },
  { id: "adidas-copa", brand: "adidas", re: /copa/, style: "classic", width: "wide", src: ["S1", "S2", "S7"],
    note: "Bőr felsőrész, érintésre; „accommodates wider feet” (Copa Icon 2, Copa Pure IV), „generous through the midfoot” (Copa Pure 3).",
    weights: [{ re: /icon\s*2\b/, tier: null, grams: 225, src: "S1" }] }, // az Icon egyetlen, kategória nélküli csúcsmodell
  { id: "puma-ultra", brand: "puma", re: /ultra/, style: "speed", width: "narrow", src: ["S1", "S7"],
    note: "Csatárok, szélsők, a tömeg a fő szempont; „narrow midfoot”.",
    weights: [{ re: /ultra\s*6\b/, tier: "Elite", grams: 170, src: "S1" }] },
  { id: "puma-future", brand: "puma", re: /future/, style: "control", width: "regular", src: ["S1", "S6"],
    note: "Labdavezetés, cselezés, kreatív játék; „true to size with decent forefoot room”.",
    weights: [{ re: /future\s*8\b/, tier: "Elite", grams: 255, src: "S6" }] },
  { id: "puma-king", brand: "puma", re: /\bking\b/, style: "control", width: null, src: ["S5"],
    note: "„Best suited for a modern playmaker”; a szélességről a forrás ellentmondásos, ezért üres.", weights: [] },
];

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// boot: { brand_slug, line_name, name, tier }
// → { style, width, weight, source } – a source a szabály azonosítója (vagy "nincs")
export function profileFor(boot) {
  const brand = norm(boot.brand_slug);
  const text = norm(`${boot.line_name || ""} ${boot.name || ""}`).replace(/\s+/g, " ").trim();
  const rule = PROFILE_RULES.find((r) => r.brand === brand && r.re.test(text));
  if (!rule) return { style: null, width: null, weight: null, source: "nincs" };
  const w = rule.weights.find((x) => (!x.tier || x.tier === boot.tier) && x.re.test(text));
  return { style: rule.style, width: rule.width, weight: w ? w.grams : null, source: rule.id };
}

// A táblázat a dokumentációhoz és az admin felülethez
export function profileTable() {
  return PROFILE_RULES.map((r) => ({
    id: r.id, brand: r.brand, style: r.style, width: r.width, note: r.note, src: r.src,
    weights: r.weights.map((w) => ({ tier: w.tier, grams: w.grams, src: w.src, match: w.re.source })),
  }));
}
