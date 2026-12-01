// ============================================================
// BootsFinder – egységtesztek (Node.js beépített tesztfuttatója)
// Futtatás a projekt gyökeréből:  node --test tests/bootsfinder.test.mjs
// ============================================================

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  WEIGHTS, validateAnswers, recommend, scoreBoot, summarizeSessions,
} from "../worker/bootsfinder.js";
import {
  aiRerank, aiRerankClaude, rerankWithFallback, mergeAiPicks, parseResponse, buildMessages,
} from "../worker/finder-ai.js";

// ---------- Tesztadatok ----------
const boot = (id, o) => ({
  id, slug: `cipo-${id}`, name: `Cipő ${id}`, brand_slug: "nike", brand_name: "Nike",
  line_name: "Teszt", partner_count: 2, tagline: null, playstyle_txt: null, ...o,
});

const adidas = { brand_slug: "adidas", brand_name: "Adidas" };
const puma = { brand_slug: "puma", brand_name: "Puma" };

const BOOTS = [
  boot(1, { tier: "Elite",   surface: "FG", play_style: "speed",   width_fit: "narrow",  weight_grams: 185, min_price: 119990 }),
  boot(2, { tier: "Pro",     surface: "FG", play_style: "control", width_fit: "wide",    weight_grams: 225, min_price: 62990, ...adidas }),
  boot(3, { tier: "Academy", surface: "MG", play_style: "speed",   width_fit: "regular", weight_grams: 225, min_price: 34990, ...puma }),
  boot(4, { tier: "Academy", surface: "TF", play_style: "control", width_fit: "wide",    weight_grams: 245, min_price: 33990 }),
  boot(5, { tier: "Club",    surface: "IC", play_style: "classic", width_fit: "wide",    weight_grams: 250, min_price: 19990, ...adidas }),
  boot(6, { tier: "Academy", surface: "AG", play_style: "classic", width_fit: "wide",    weight_grams: 235, min_price: 36990, ...adidas }),
  boot(7, { tier: "Pro",     surface: "AG", play_style: "speed",   width_fit: "narrow",  weight_grams: 205, min_price: 64990 }),
  boot(8, { tier: "Elite",   surface: "FG", play_style: "power",   width_fit: "regular", weight_grams: 215, min_price: null, ...adidas }), // nincs ajánlat
  boot(9, { tier: "Academy", surface: "FG", play_style: "speed",   width_fit: "narrow",  weight_grams: 215, min_price: 37990, ...adidas }),
];

const base = { style: "speed", surface: "FG", width: "regular", brands: [], tier: "auto", budget: null, text: "" };

// ---------- Válaszok ellenőrzése ----------
test("érvényes válaszok elfogadása, a szöveg megvágása", () => {
  const r = validateAnswers({ ...base, budget: "40000", text: "  sokat futok  " });
  assert.equal(r.ok, true);
  assert.equal(r.answers.budget, 40000);
  assert.equal(r.answers.text, "sokat futok");
});

test("a márka- és kategóriakérdés alapértéke: mindegy", () => {
  const r = validateAnswers({ style: "auto", surface: "IC", width: "unknown" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.answers.brands, []);
  assert.equal(r.answers.tier, "auto");
  // mindhárom márka kiválasztása ugyanaz, mint a „mindegy”
  assert.deepEqual(validateAnswers({ ...base, brands: ["nike", "adidas", "puma"] }).answers.brands, []);
});

test("érvénytelen válaszok elutasítása", () => {
  assert.equal(validateAnswers(null).ok, false);
  assert.equal(validateAnswers({ ...base, style: "gyors" }).ok, false);
  assert.equal(validateAnswers({ ...base, surface: "beton" }).ok, false);
  assert.equal(validateAnswers({ ...base, surface: "MIX" }).ok, false); // a kérdőívben már nem választható
  assert.equal(validateAnswers({ ...base, brands: ["reebok"] }).ok, false);
  assert.equal(validateAnswers({ ...base, brands: "nike" }).ok, false);
  assert.equal(validateAnswers({ ...base, tier: "Legend" }).ok, false);
  assert.equal(validateAnswers({ ...base, budget: -5 }).ok, false);
  assert.equal(validateAnswers({ ...base, budget: 12.5 }).ok, false);
  assert.equal(validateAnswers({ ...base, text: "x".repeat(501) }).ok, false);
});

// ---------- Kemény szűrés ----------
test("a súlyok összege 100", () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
});

test("teremre csak termes vagy kispályás cipő jöhet szóba", () => {
  const { candidates } = recommend({ ...base, surface: "IC" }, BOOTS);
  assert.ok(candidates.length > 0);
  for (const c of candidates) assert.ok(["IC", "TF"].includes(c.surface), c.surface);
});

test("ajánlat nélküli cipőt nem ajánl", () => {
  const { candidates } = recommend(base, BOOTS);
  assert.ok(!candidates.some((c) => c.id === 8));
});

test("a költségkeret felső határként szűr", () => {
  const { candidates, relaxedBudget } = recommend({ ...base, budget: 40000 }, BOOTS);
  assert.equal(relaxedBudget, false);
  for (const c of candidates) assert.ok(c.min_price <= 40000);
});

test("ha semmi nem fér a keretbe, keret nélkül ajánl és ezt jelzi", () => {
  const r = recommend({ ...base, surface: "AG", budget: 10000 }, BOOTS);
  assert.equal(r.relaxedBudget, true);
  assert.equal(r.relaxedBrand, false);
  assert.ok(r.results.length > 0);
});

test("fémstoplisnál az SG modell az első, száraz pályás FG csak részlegesen illik", () => {
  const boots = [...BOOTS, boot(10, { tier: "Elite", surface: "SG", play_style: "power", width_fit: "regular", weight_grams: 225, min_price: 119990 })];
  const { candidates } = recommend({ ...base, surface: "SG", style: "power" }, boots);
  assert.equal(candidates[0].id, 10);
  for (const c of candidates) assert.ok(["SG", "FG", "MG"].includes(c.surface), c.surface);
  const fg = candidates.find((c) => c.surface === "FG");
  assert.ok(fg.cautions.some((t) => t.includes("kompromisszummal")));
});

test("vegyes talpnál az MG modell teljes, az FG és AG részleges illeszkedést kap", () => {
  const { candidates } = recommend({ ...base, surface: "MG" }, BOOTS);
  assert.equal(candidates.find((c) => c.surface === "MG").parts.surface, 1);
  assert.equal(candidates.find((c) => c.surface === "FG").parts.surface, 0.7);
  assert.ok(!candidates.some((c) => c.surface === "IC"));
});

test("a márkaválasztás szűr", () => {
  const { candidates, relaxedBrand } = recommend({ ...base, brands: ["adidas"] }, BOOTS);
  assert.equal(relaxedBrand, false);
  assert.ok(candidates.length > 0);
  for (const c of candidates) assert.equal(c.brand_slug, "adidas");
});

test("ha a márkától nincs megfelelő modell, előbb a márkát lazítja, a keretet nem", () => {
  // Puma teremcipő nincs a tesztadatokban, Adidas igen, és belefér a keretbe
  const r = recommend({ ...base, surface: "IC", brands: ["puma"], budget: 25000 }, BOOTS);
  assert.equal(r.relaxedBrand, true);
  assert.equal(r.relaxedBudget, false);
  for (const c of r.candidates) assert.ok(c.min_price <= 25000);
});

// ---------- Pontozás ----------
test("a pontszám 0 és 100 közé esik, a lista csökkenő sorrendű", () => {
  const { candidates } = recommend(base, BOOTS);
  for (const c of candidates) assert.ok(c.score >= 0 && c.score <= 100);
  for (let i = 1; i < candidates.length; i++) assert.ok(candidates[i - 1].score >= candidates[i].score);
});

test("gyors játékosnak füvön, Elite kategóriában a gyorsasági Elite FG modell nyer", () => {
  const { results } = recommend({ ...base, tier: "Elite" }, BOOTS);
  assert.equal(results[0].id, 1);
});

test("a kategóriaválasztás számít: Academy esetén az Academy modell kerül előre", () => {
  const { results } = recommend({ ...base, tier: "Academy" }, BOOTS);
  assert.equal(results[0].tier, "Academy");
  const academyFg = results.find((r) => r.id === 9);
  assert.ok(academyFg.reasons.some((t) => t.includes("Academy kategóriából")));
  const elite = results.find((r) => r.id === 1);
  assert.ok(elite.cautions.some((t) => t.includes("magasabb")));
});

test("'nem tudom' stílusnál és kategóriánál minden modell ugyanannyit kap ezekre", () => {
  const ctx = { minW: 185, maxW: 250, speed: false };
  const a = scoreBoot(BOOTS[0], { ...base, style: "auto" }, ctx);
  const b = scoreBoot(BOOTS[1], { ...base, style: "auto" }, ctx);
  assert.equal(a.parts.style, b.parts.style);
  assert.equal(a.parts.tier, b.parts.tier);
});

test("széles lábfejnél a keskeny szabásra figyelmeztet", () => {
  const { candidates } = recommend({ ...base, width: "wide" }, BOOTS);
  const narrow = candidates.find((c) => c.id === 1);
  assert.ok(narrow.cautions.some((t) => t.includes("szoros")));
});

test("minden ajánláshoz van legalább egy indoklás", () => {
  const { results } = recommend({ ...base, surface: "TF", width: "wide", tier: "Club" }, BOOTS);
  for (const r of results) assert.ok(r.reasons.length + r.cautions.length > 0);
});

// ---------- MI-réteg ----------
test("az MI kitalált és ismételt azonosítóit eldobja, és pótol a szabályalapú sorrendből", () => {
  const { candidates } = recommend(base, BOOTS);
  const out = { summary: "Összefoglaló", picks: [{ id: 999, reason: "kitalált" }, { id: candidates[1].id, reason: "jó" }, { id: candidates[1].id, reason: "ismét" }] };
  const merged = mergeAiPicks(out, candidates);
  assert.equal(merged.dropped, 2);
  assert.equal(merged.results[0].id, candidates[1].id);
  assert.equal(merged.results.length, 3);
  assert.ok(merged.results.every((r) => candidates.some((c) => c.id === r.id)));
});

test("a szöveges JSON-választ is feldolgozza", () => {
  const parsed = parseResponse({ response: 'Íme: {"summary":"ok","picks":[{"id":1,"reason":"x"}]}' });
  assert.equal(parsed.picks[0].id, 1);
  assert.throws(() => parseResponse({ response: "nem json" }));
});

test("a modell hívása a jelölteket és a felhasználói szöveget is megkapja", async () => {
  const { candidates } = recommend({ ...base, text: "fáj a sarkam" }, BOOTS);
  let sent;
  const fakeAi = { run: async (model, input) => { sent = input; return { response: { summary: "s", picks: [{ id: candidates[0].id, reason: "r" }] } }; } };
  const out = await aiRerank(fakeAi, { ...base, text: "fáj a sarkam" }, candidates);
  assert.equal(out.picks[0].id, candidates[0].id);
  assert.ok(sent.messages[1].content.includes("fáj a sarkam"));
  assert.ok(sent.response_format.type === "json_schema");
});

test("a modell hibája kivételt dob (a hívó ilyenkor a szabályalapú eredményt mutatja)", async () => {
  const failing = { run: async () => { throw new Error("hálózati hiba"); } };
  await assert.rejects(() => aiRerank(failing, base, []));
  const slow = { run: () => new Promise(() => {}) };
  await assert.rejects(() => aiRerank(slow, base, [], { timeoutMs: 50 }));
});

test("a prompt nem tartalmaz árat vagy terméket a jelöltlistán kívülről", () => {
  const { candidates } = recommend(base, BOOTS);
  const msgs = buildMessages(base, candidates.slice(0, 2));
  const ids = [...msgs[1].content.matchAll(/"id": (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, candidates.slice(0, 2).map((c) => c.id));
});

test("a prompt tartalmazza a márka- és kategóriaválasztást, és tiltja a színígéretet", () => {
  const answers = { ...base, brands: ["adidas", "puma"], tier: "Pro" };
  const { candidates } = recommend(answers, BOOTS);
  const [system, user] = buildMessages(answers, candidates);
  assert.ok(user.content.includes("Adidas") && user.content.includes("Puma"));
  assert.ok(user.content.includes("Pro (haladó)"));
  assert.ok(system.content.includes("színekről nincs adatod"));
});

// ---------- Claude és tartalék ----------
const okFetch = (picks) => async (url, init) => {
  okFetch.last = { url, init, body: JSON.parse(init.body) };
  return new Response(JSON.stringify({
    content: [{ type: "tool_use", name: "ajanlas_rogzitese", input: { summary: "Claude-összefoglaló", picks } }],
  }), { status: 200, headers: { "content-type": "application/json" } });
};
const failFetch = async () => new Response(JSON.stringify({ error: { message: "túlterhelt" } }), { status: 529 });
const workersAi = (id) => ({ run: async () => ({ response: { summary: "Workers", picks: [{ id, reason: "w" }] } }) });

test("a Claude-hívás kötelező eszközhasználattal, a kulccsal és a jelöltekkel megy ki", async () => {
  const { candidates } = recommend(base, BOOTS);
  const out = await aiRerankClaude("teszt-kulcs", base, candidates, { fetchImpl: okFetch([{ id: candidates[0].id, reason: "r" }]) });
  assert.equal(out.picks[0].id, candidates[0].id);
  const req = okFetch.last;
  assert.equal(req.url, "https://api.anthropic.com/v1/messages");
  assert.equal(req.init.headers["x-api-key"], "teszt-kulcs");
  assert.deepEqual(req.body.tool_choice, { type: "tool", name: "ajanlas_rogzitese" });
  assert.ok(req.body.messages[0].content.includes(`"id": ${candidates[0].id}`));
});

test("ha a Claude hibázik, a Workers AI veszi át", async () => {
  const { candidates } = recommend(base, BOOTS);
  const env = { ANTHROPIC_API_KEY: "k", AI: workersAi(candidates[2].id) };
  const r = await rerankWithFallback(env, base, candidates, { fetchImpl: failFetch });
  assert.equal(r.provider, "workers-ai");
  assert.match(r.errors[0], /claude: Claude API 529/);
});

test("elfogyott napi keretnél vagy workers beállításnál a Claude kimarad", async () => {
  const { candidates } = recommend(base, BOOTS);
  let called = false;
  const spy = async (...a) => { called = true; return okFetch([])(...a); };
  const env = { ANTHROPIC_API_KEY: "k", AI: workersAi(candidates[0].id) };
  assert.equal((await rerankWithFallback(env, base, candidates, { externalAllowed: false, fetchImpl: spy })).provider, "workers-ai");
  assert.equal((await rerankWithFallback({ ...env, AI_PROVIDER: "workers" }, base, candidates, { fetchImpl: spy })).provider, "workers-ai");
  assert.equal(called, false);
});

test("ha egyik szolgáltató sincs beállítva, kivételt dob", async () => {
  await assert.rejects(() => rerankWithFallback({}, base, []), /Nincs beállított MI-szolgáltató/);
});

// ---------- Kiértékelés ----------
test("az értékelések összesítése", () => {
  const rows = [
    { answers_json: JSON.stringify({ surface: "FG", style: "speed" }), results_json: JSON.stringify({ ai_used: true }), rating: 5 },
    { answers_json: JSON.stringify({ surface: "FG", style: "control" }), results_json: JSON.stringify({ ai_used: true }), rating: 4 },
    { answers_json: JSON.stringify({ surface: "TF", style: "speed" }), results_json: JSON.stringify({ ai_used: false }), rating: 2 },
    { answers_json: JSON.stringify({ surface: "TF", style: "speed" }), results_json: JSON.stringify({ ai_used: false }), rating: null },
  ];
  const s = summarizeSessions(rows);
  assert.equal(s.sessions, 4);
  assert.equal(s.rated, 3);
  assert.equal(s.avg, 3.67);
  assert.equal(s.share_4_5, 0.667);
  assert.equal(s.by_variant.ai.avg, 4.5);
  assert.equal(s.by_variant.rule.rated, 1);
  assert.equal(s.by_surface.TF.sessions, 2);
  assert.equal(s.by_style.speed.rated, 2);
});
