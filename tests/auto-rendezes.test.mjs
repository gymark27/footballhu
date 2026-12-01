// ============================================================
// Automatikus katalógusrendezés – egységtesztek
// tests/auto-rendezes.test.mjs
// ============================================================

import { test } from "node:test";
import assert from "node:assert/strict";
import { planAutoResolve, extractCodes } from "../src/lib/autoResolve.js";
import { extractAttributes, canonSurfacePhrases } from "../worker/feed/normalize.js";

const lines = [
  { id: 1, slug: "mercurial", name: "Mercurial", brand_slug: "nike" },
  { id: 2, slug: "phantom", name: "Phantom", brand_slug: "nike" },
  { id: 3, slug: "predator", name: "Predator", brand_slug: "adidas" },
  { id: 4, slug: "copa", name: "Copa", brand_slug: "adidas" },
];
const boots = [
  { id: 10, name: "Mercurial Vapor Elite FG", tier: "Elite", surface: "FG", line_name: "Mercurial", brand_slug: "nike" },
];
let n = 0;
const item = (title, extra = {}) => ({ id: ++n, partner_id: extra.partner_id ?? 1, title, match_status: "unmatched", ...extra });

test("webshopok kifejezései: Profi, Csúcs, MxSG, Firm Ground, magas szárú, felhajtható nyelv, régi számozás", () => {
  const a = (t) => extractAttributes({ title: t });
  assert.equal(a("Nike Air Zoom Mercurial Vapor 16 Profi AG-PRO").tier, "Pro");
  assert.equal(a("puma Future 8 Csúcs FG").tier, "Elite");
  assert.equal(a("Focicipő Puma Future 9 Match MxSG").surface, "SG");
  assert.equal(a("adidas Copa Pure 3 Elite Firm Ground Boots Black").surface, "FG");
  assert.match(canonSurfacePhrases("Magas szárú futballcipő Nike Phantom 6 Academy FG/MG"), /High/);
  assert.match(canonSurfacePhrases("adidas Predator Felhajtható Nyelvvel League TF"), /FT/);
  const old = a("ADIDAS PREDATOR MUTATOR 20.1 SG futballcipő");
  assert.equal(old.tier, "Elite"); assert.equal(old.generation, 20);
  const puma = a("PUMA FUTURE 4.1 NETFIT MX SG éles focicipő");
  assert.equal(puma.tier, "Elite"); assert.equal(puma.generation, 4);
  assert.equal(a("Adidas Predator Accuracy+ FG - gz2604").tier, "Elite");
  assert.equal(a("Férfi Nike Air Max Solo fehér/phantom cipő").is_boot, false);
});

test("gyártói kód a tétel azonosítójából, címéből, képéből", () => {
  assert.deepEqual(extractCodes({ external_id: "10352291_JH7631_000" }, "adidas"), ["JH7631"]);
  assert.deepEqual(extractCodes({ title: "Nike Phantom GX Academy FG/MG - dz3484-800" }, "nike"), ["DZ3484-800"]);
  assert.deepEqual(extractCodes({ title: "PUMA Future Z 1.4 FG/A focicipő 106989 03" }, "puma"), ["106989-03"]);
});

test("automatikus rendezés: meglévő modell, új modell, félretett tétel indokkal", () => {
  const items = [
    item("Nike Mercurial Vapor Elite FG fekete", { match_status: "review" }),          // meglévő (generáció nélküli család)
    item("Nike Phantom 6 Elite FG", { partner_id: 1 }),                               // új modell
    item("Nike Phantom 6 Elite FG piros", { partner_id: 2 }),                         // ugyanaz
    item("Nike Phantom 6 Elite SG-PRO", { partner_id: 2 }),                           // más talp: külön modell
    item("Nike Phantom 6 FG", { partner_id: 3 }),                                     // nincs kategória
    item("adidas F50 Elite FG", { partner_id: 1 }), item("adidas F50 Elite FG", { partner_id: 2 }), // új család, 2 bolt
    item("adidas Kopa Valami Elite FG", { partner_id: 1 }),                           // új család, csak 1 bolt
  ];
  const p = planAutoResolve(items, lines, boots);
  const assigned = new Map(p.assign.flatMap((a) => a.item_ids.map((id) => [id, a])));
  assert.equal(assigned.get(items[0].id).boot_id, 10);
  assert.equal(assigned.get(items[1].id).key, assigned.get(items[2].id).key);
  assert.notEqual(assigned.get(items[1].id).key, assigned.get(items[3].id).key);
  assert.ok(p.newModels.some((m) => m.suggestion.name === "Phantom 6 Elite FG"));
  assert.ok(p.newModels.some((m) => m.suggestion.new_line_name === "F50"));
  const held = new Map(p.hold.map((h) => [h.id, h.reason]));
  assert.equal(held.get(items[4].id), "tier");
  assert.equal(held.get(items[7].id), "line");
});

test("generáció: a számozott modelleknél a generáció nélküli név kimarad, a nem számozottnál nem", () => {
  const items = [
    item("Nike Phantom GX II Academy FG"), item("Nike Phantom GX II Academy FG kék"),
    item("Nike Phantom GX Academy FG"),                                                // I. vagy II.? → kimarad
    ...Array.from({ length: 5 }, (_, i) => item(`adidas Predator Elite FG ${i}`)),      // nem számozott: dönthető
    item("adidas Predator 24 Elite FG"),
  ];
  const p = planAutoResolve(items, lines, boots);
  const held = new Map(p.hold.map((h) => [h.id, h.reason]));
  assert.equal(held.get(items[2].id), "generation");
  assert.ok(!held.has(items[3].id));
  assert.ok(p.newModels.some((m) => m.suggestion.name === "Phantom GX II Academy FG"));
});

test("azonos gyártói kód: a másik webshop adata pótolja a hiányzó generációt", () => {
  const items = [
    item("adidas Copa Pure II Elite FG", { partner_id: 1, external_id: "IE4894" }),
    item("adidas Copa Pure III Elite FG", { partner_id: 1, external_id: "JI1234" }),
    item("adidas Copa Pure Elite FG", { partner_id: 2, product_url: "https://bolt.example/copa-pure-elite-ie4894" }),
  ];
  const p = planAutoResolve(items, lines, boots);
  const assigned = new Map(p.assign.flatMap((a) => a.item_ids.map((id) => [id, a])));
  assert.equal(p.filledByCode, 1);
  assert.equal(assigned.get(items[2].id).key, assigned.get(items[0].id).key);
});

test("a már így félretett tételt nem írja újra, a helyén lévőt nem mozgatja", () => {
  const t = item("Nike Phantom 6 FG", { match_status: "review", match_method: "manual", skip_reason: "Automatikus rendezés: nem derül ki a kategória" });
  const ok = item("Nike Mercurial Vapor Elite FG", { match_status: "matched", boot_id: 10 });
  const p = planAutoResolve([t, ok], lines, boots);
  assert.equal(p.hold.length, 0);
  assert.equal(p.assign.length, 0);
});

// ---------- Színváltozatok ----------
import { findMfrCode } from "../worker/feed/codes.js";
import { colorwayLabel, groupVariants } from "../worker/variants.js";

test("gyártói cikkszám a termékoldalról: rejtett adat, oldalcím, címke; kapcsolódó termékek nem zavarnak", () => {
  assert.equal(findMfrCode("", "adidas", ["IF6327"]), "IF6327");
  assert.equal(findMfrCode("<title>Nike Mercurial Vapor 16 Academy FG/MG volt/black (FQ8374-700)</title>", "nike"), "FQ8374-700");
  assert.equal(findMfrCode("<dt>Cikkszám:</dt><dd>IH7668</dd><a>JR1234</a>", "adidas"), "IH7668");
  assert.equal(findMfrCode("<p>IH7668 IH7668</p><p>kapcsolódó: JR1234</p>", "adidas"), "IH7668");
  assert.equal(findMfrCode("<p>JR1234</p><p>IH7668</p>", "adidas"), null);
  assert.equal(findMfrCode("<title>PUMA Future 8 Ultimate FG 107563-01</title>", "puma"), "107563-01");
});

test("színváltozat neve a címből, csoportosítás cikkszám szerint", () => {
  assert.equal(colorwayLabel("adidas Predator Elite FG Electric Stealth - Core Black/Karbon/Lucid Lemon"), "Electric Stealth - Core Black/Karbon/Lucid Lemon");
  assert.equal(colorwayLabel("adidas COPA GLORO II FG Futballcipő"), null);
  assert.equal(colorwayLabel("adidas COPA GLORO II FG Futballcipő", "fekete,arany"), "fekete/arany");
  const v = groupVariants([
    { id: 1, brand: "adidas", title: "adidas Predator League SG", external_id: "ID3762", partner_name: "A", price_huf: 31990, sale_price_huf: 21990, in_stock: 1, product_url: "https://a.example/1" },
    { id: 2, brand: "adidas", title: "adidas Predator League SG kék", product_url: "https://b.example/predator-id3762", partner_name: "B", price_huf: 23990, in_stock: 1 },
    { id: 3, brand: "adidas", title: "adidas Predator League SG fehér", partner_name: "C", price_huf: 19990, in_stock: 1 },
  ]);
  assert.equal(v.length, 2);
  const same = v.find((x) => x.code === "ID3762");
  assert.equal(same.offers.length, 2);
  assert.equal(same.min_price, 21990);
  assert.equal(v[0].min_price, 19990); // a legolcsóbb színváltozat elöl
});
