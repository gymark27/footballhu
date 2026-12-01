// ============================================================
// K3 – a termékpárosítás pontosságának mérése
// Futtatás:  node tests/k3-parositas.mjs [címkefájl] [--json] [--no-gtin]
//
// A címkefájl minden feedtételhez megadja az elvárt eredményt
// (tests/fixtures/k3_cimkek.json a mintafeedekhez). Valódi feedeknél
// ugyanilyen szerkezetű, kézzel címkézett fájllal mérhető.
//
// Mérőszámok:
//   pontosság (precision) = helyes automatikus párosítás / összes automatikus párosítás
//   felidézés (recall)    = helyes automatikus párosítás / a katalógusban meglévő tételek
//   F1                    = a kettő harmonikus közepe
//   ellenőrzési arány     = kézi ellenőrzésre küldött tételek aránya
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseFeed } from "../worker/feed/parsers.js";
import { extractAttributes } from "../worker/feed/normalize.js";
import { buildCatalogIndex, matchRow } from "../worker/feed/match.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const args = process.argv.slice(2);
const labelFile = args.find((a) => !a.startsWith("--")) || path.join(here, "fixtures/k3_cimkek.json");
const asJson = args.includes("--json");
const noGtin = args.includes("--no-gtin"); // összehasonlításhoz: csak névalapú párosítás

const catalog = JSON.parse(fs.readFileSync(path.join(here, "fixtures/catalog.json"), "utf8"));
const labels = JSON.parse(fs.readFileSync(labelFile, "utf8"));
const index = buildCatalogIndex(catalog);

// A partnerek feldolgozási sorrendje számít: a korábbi feedekből
// megtanult vonalkódok a későbbieknél már azonnal párosítanak.
const SOURCES = [
  { partner: "bootstore", file: "samples/bootstore_google.xml", kind: "google_xml" },
  { partner: "partnersport", file: "samples/partnersport_arukereso.xml", kind: "arukereso_xml" },
  { partner: "csukashop", file: "samples/csukashop.csv", kind: "csv" },
  { partner: "speedboots", file: "samples/speedboots_termekoldal.html", kind: "product_pages" },
];

const gtinMap = new Map();
const outcomes = new Map();
const parseErrors = [];
for (const s of SOURCES) {
  const { rows, errors } = parseFeed(fs.readFileSync(path.join(root, s.file), "utf8"), s.kind);
  parseErrors.push(...errors.map((e) => `${s.partner}: ${e}`));
  for (const row of rows) {
    const m = matchRow(row, extractAttributes(row), index, noGtin ? new Map() : gtinMap);
    if (!noGtin && m.status === "matched" && row.gtin && !gtinMap.has(row.gtin)) gtinMap.set(row.gtin, m.boot_id);
    outcomes.set(`${s.partner}|${row.external_id}`, { ...m, title: row.title });
  }
}

const c = {
  pos: 0, auto_ok: 0, auto_wrong: 0, review_ok: 0, review_other: 0, pos_unmatched: 0, pos_skipped: 0,
  none: 0, none_auto: 0, none_review: 0, none_unmatched: 0, none_skipped: 0,
  skip: 0, skip_ok: 0, skip_auto: 0, skip_other: 0,
  by_method: {}, missing: 0,
};
const mistakes = [];

for (const l of labels) {
  const o = outcomes.get(`${l.partner}|${l.external_id}`);
  if (!o) { c.missing++; mistakes.push({ ...l, got: "nincs a feldolgozott tételek között" }); continue; }
  if (o.status === "matched") c.by_method[o.method] = (c.by_method[o.method] || 0) + 1;

  if (l.kind === "match") {
    c.pos++;
    if (o.status === "matched" && o.boot_id === l.expected) c.auto_ok++;
    else if (o.status === "matched") { c.auto_wrong++; mistakes.push({ ...l, got: `hibás párosítás: ${o.boot_id}` }); }
    else if (o.status === "review" && o.suggestions[0]?.boot_id === l.expected) c.review_ok++;
    else if (o.status === "review") { c.review_other++; mistakes.push({ ...l, got: `ellenőrzés, rossz javaslat (${o.suggestions[0]?.boot_id})` }); }
    else if (o.status === "skipped") { c.pos_skipped++; mistakes.push({ ...l, got: `kihagyva: ${o.reason}` }); }
    else { c.pos_unmatched++; mistakes.push({ ...l, got: `nem párosítható: ${o.reason}` }); }
  } else if (l.kind === "none") {
    c.none++;
    if (o.status === "matched") { c.none_auto++; mistakes.push({ ...l, got: `téves párosítás: ${o.boot_id}` }); }
    else if (o.status === "review") c.none_review++;
    else if (o.status === "skipped") c.none_skipped++;
    else c.none_unmatched++;
  } else if (l.kind === "skip") {
    c.skip++;
    if (o.status === "skipped") c.skip_ok++;
    else if (o.status === "matched") { c.skip_auto++; mistakes.push({ ...l, got: `nem cipő/gyerek, mégis párosítva: ${o.boot_id}` }); }
    else c.skip_other++;
  }
}

const autoAll = c.auto_ok + c.auto_wrong + c.none_auto + c.skip_auto;
const precision = autoAll ? c.auto_ok / autoAll : null;
const recall = c.pos ? c.auto_ok / c.pos : null;
const f1 = precision && recall ? (2 * precision * recall) / (precision + recall) : null;
const recallWithReview = c.pos ? (c.auto_ok + c.review_ok) / c.pos : null;
const reviewRate = labels.length ? (c.review_ok + c.review_other + c.none_review) / labels.length : null;
const pct = (x) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);

const summary = {
  labelled: labels.length,
  precision, recall, f1, recall_with_review: recallWithReview, review_rate: reviewRate,
  counts: c, parse_errors: parseErrors, mistakes,
};

if (asJson) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`K3 – párosítási pontosság (${labels.length} címkézett tétel, ${path.basename(labelFile)}${noGtin ? ", vonalkód nélkül" : ""})\n`);
  console.table({
    "Pontosság (automatikus párosítás)": pct(precision),
    "Felidézés (automatikus párosítás)": pct(recall),
    "F1": pct(f1),
    "Felidézés kézi ellenőrzéssel együtt": pct(recallWithReview),
    "Kézi ellenőrzésre küldött tételek": pct(reviewRate),
  });
  console.table({
    "Katalógusban van": { db: c.pos, "auto, helyes": c.auto_ok, "auto, hibás": c.auto_wrong, "kézi ellenőrzésre": c.review_ok + c.review_other, "nem párosított": c.pos_unmatched, "kihagyva": c.pos_skipped },
    "Nincs a katalógusban": { db: c.none, "auto, helyes": "–", "auto, hibás": c.none_auto, "kézi ellenőrzésre": c.none_review, "nem párosított": c.none_unmatched, "kihagyva": c.none_skipped },
    "Nem felnőtt focicipő": { db: c.skip, "auto, helyes": "–", "auto, hibás": c.skip_auto, "kézi ellenőrzésre": c.skip_other, "nem párosított": "–", "kihagyva": c.skip_ok },
  });
  console.log(`A kézi ellenőrzésre küldött, katalógusban meglévő tételek közül ${c.review_ok} esetben az első javaslat a helyes modell.`);
  console.log("Automatikus párosítások módszer szerint:", c.by_method);
  if (parseErrors.length) console.log("\nFeldolgozási hibák (szándékos hibás sorok is):\n- " + parseErrors.join("\n- "));
  const reviews = labels.filter((l) => outcomes.get(`${l.partner}|${l.external_id}`)?.status === "review");
  if (reviews.length) {
    console.log("\nKézi ellenőrzésre küldött tételek:");
    for (const l of reviews) {
      const o = outcomes.get(`${l.partner}|${l.external_id}`);
      console.log(`- [${l.partner}] ${l.title} → ${o.reason}; javaslat: ${o.suggestions[0]?.name ?? "–"} (elvárt: ${l.expected ?? l.kind})`);
    }
  }
  if (mistakes.length) {
    console.log("\nEltérések:");
    for (const m of mistakes) console.log(`- [${m.partner}] ${m.title} → ${m.got} (elvárt: ${m.expected ?? m.kind})`);
  }
}
