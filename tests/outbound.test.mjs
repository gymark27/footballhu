// ============================================================
// Partnerhivatkozások (F-35) – egységtesztek
// Futtatás: node --test tests/outbound.test.mjs
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOutboundUrl, isSafeHttpUrl, isBot, normalizeSource, summarizeClicks } from "../worker/outbound.js";

test("UTM-paraméterekkel egészíti ki a bolt címét", () => {
  const u = new URL(buildOutboundUrl("https://bolt.hu/cipo?id=5", { source: "termekoldal" }));
  assert.equal(u.searchParams.get("id"), "5");
  assert.equal(u.searchParams.get("utm_source"), "footballhu");
  assert.equal(u.searchParams.get("utm_medium"), "referral");
  assert.equal(u.searchParams.get("utm_content"), "termekoldal");
});

test("a bolt saját UTM-paramétereit nem írja felül", () => {
  const u = new URL(buildOutboundUrl("https://bolt.hu/cipo?utm_source=sajat"));
  assert.equal(u.searchParams.get("utm_source"), "sajat");
});

test("affiliate-sablonba illeszti a kódolt címet", () => {
  const out = buildOutboundUrl("https://bolt.hu/x?a=1&b=2", { affiliateTemplate: "https://halozat.example/c?p=9&url={url}" });
  assert.equal(out, "https://halozat.example/c?p=9&url=" + encodeURIComponent("https://bolt.hu/x?a=1&b=2"));
});

test("nem http(s) címre nem irányít", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://bolt.hu", "", null, "nem url"]) {
    assert.equal(buildOutboundUrl(bad), null, String(bad));
    assert.equal(isSafeHttpUrl(bad), false);
  }
  assert.equal(buildOutboundUrl("https://bolt.hu", { affiliateTemplate: "javascript:{url}" }), null);
});

test("robotfelismerés és forrásnormalizálás", () => {
  assert.equal(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)"), true);
  assert.equal(isBot(""), true);
  assert.equal(isBot("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/141.0"), false);
  assert.equal(normalizeSource("bootsfinder"), "bootsfinder");
  assert.equal(normalizeSource("<script>"), "egyeb");
});

test("kattintások összesítése", () => {
  const s = summarizeClicks([
    { partner_name: "A", boot_name: "X", source: "termekoldal", n: 3 },
    { partner_name: "B", boot_name: "X", source: "termekoldal", n: 1 },
    { partner_name: "A", boot_name: "Y", source: "bootsfinder", n: 2 },
  ]);
  assert.equal(s.total, 6);
  assert.deepEqual(s.by_partner[0], { key: "A", n: 5 });
  assert.deepEqual(s.by_boot[0], { key: "X", n: 4 });
});
