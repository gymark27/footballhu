// Egységtesztek a cipőprofil-szabályokhoz (worker/feed/profiles.js)
import { test } from "node:test";
import assert from "node:assert/strict";
import { profileFor, PROFILE_RULES, PROFILE_SOURCES } from "../worker/feed/profiles.js";

const p = (brand_slug, line_name, name, tier) => profileFor({ brand_slug, line_name, name, tier });

test("minden szabálynak van forrása, és a források léteznek", () => {
  for (const r of PROFILE_RULES) {
    assert.ok(r.src.length > 0, r.id);
    for (const s of [...r.src, ...r.weights.map((w) => w.src)]) assert.ok(PROFILE_SOURCES[s], `${r.id}: ${s}`);
  }
});

test("almodellek: a szűkebb szabály nyer (Superfly ≠ Vapor, Phantom 6 ≠ GX, F50 ≠ X)", () => {
  assert.equal(p("nike", "Mercurial", "Mercurial Superfly 10 Academy MG", "Academy").source, "nike-superfly");
  assert.equal(p("nike", "Mercurial", "Mercurial Vapor 16 Pro AG", "Pro").source, "nike-vapor");
  assert.equal(p("nike", "Phantom", "Phantom 6 Low Pro FG", "Pro").source, "nike-phantom-6");
  assert.equal(p("nike", "Phantom", "Phantom GX 2 Club TF", "Club").source, "nike-phantom-gx");
  assert.equal(p("nike", "Phantom", "Phantom Luna 2 Elite FG", "Elite").width, null);
  assert.equal(p("adidas", "F50", "F50 League FG", "Academy").source, "adidas-f50");
  assert.equal(p("adidas", "X", "X Crazyfast.3 TF", "Academy").source, "adidas-x");
  assert.equal(p("puma", "King", "King Ultimate FG", "Elite").style, "control");
});

test("tömeg csak a forrásolt generáció adott kategóriájánál", () => {
  assert.equal(p("nike", "Mercurial", "Mercurial Vapor 16 Elite FG", "Elite").weight, 185);
  assert.equal(p("nike", "Mercurial", "Mercurial Vapor 17 Elite FG", "Elite").weight, null);
  assert.equal(p("nike", "Mercurial", "Mercurial Vapor 16 Academy FG", "Academy").weight, null);
  assert.equal(p("adidas", "Predator", "Predator Elite FG", "Elite").weight, 210);
  assert.equal(p("adidas", "Predator", "Predator Accuracy.1 FG", "Elite").weight, null);
  assert.equal(p("adidas", "Copa", "Copa Icon 2 FG", null).weight, 225);
  assert.equal(p("puma", "Ultra", "Ultra 6 Ultimate FG", "Elite").weight, 170);
});

test("ismeretlen család: nincs adat, semleges", () => {
  assert.deepEqual(p("puma", "Attacanto", "Attacanto FG", "Club"), { style: null, width: null, weight: null, source: "nincs" });
  assert.deepEqual(p("nike", "Premier", "Premier 3 FG", "Elite"), { style: null, width: null, weight: null, source: "nincs" });
});
