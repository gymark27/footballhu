// FootballHu – terheléses teszt (lépcsőzetesen növekvő párhuzamos felhasználószám)
//
// Helyi mérés (ajánlott; előtte: node tests/terheles-adat.mjs):
//   npx wrangler dev --local-upstream 127.0.0.1:8787     (másik ablakban)
//   node tests/terheles.mjs
//
// Rövid, korlátozott éles mérés (Cloudflare Access mögött szolgáltatási tokennel):
//   set API_BASE=https://footballhu.com
//   set CF_ACCESS_CLIENT_ID=...        (Zero Trust → Access → Service Auth)
//   set CF_ACCESS_CLIENT_SECRET=...
//   node tests/terheles.mjs --eles
// Éles módban legfeljebb 10 párhuzamos felhasználó és lépcsőnként 20 mp fut
// (összesen néhány ezer kérés – bőven a Workers ingyenes napi 100 000-es keretén belül).
//
// Minden virtuális felhasználó egy „látogatót” utánoz: főoldal-lista, szűrés, termékoldal,
// márkák, ártörténet, néha BootsFinder (szabályalapú mód). Két kérés között 0–200 ms szünet.
// Eredmény: tests/terheles-eredmenyek.json + táblázat a konzolon.
import { writeFileSync } from "node:fs";

const LIVE = process.argv.includes("--eles");
const BASE = process.env.API_BASE || "http://127.0.0.1:8787";
const STEPS = LIVE ? [1, 5, 10] : [1, 5, 10, 25, 50, 100];
const STEP_SEC = Number(process.env.STEP_SEC || (LIVE ? 20 : 30));
const THINK_MS = Number(process.env.THINK_MS ?? 200);
const HEADERS = {
  "User-Agent": "FootballHu-terheles/1.0 (szakdolgozati meres)",
  ...(process.env.CF_ACCESS_CLIENT_ID ? {
    "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
    "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
  } : {}),
};
if (LIVE && !process.env.CF_ACCESS_CLIENT_ID) {
  console.error("Éles méréshez szolgáltatási token kell (CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET).");
  process.exit(1);
}

// Valós kérésminta: a modellek listájából véletlen termékoldalak
const listRes = await fetch(`${BASE}/api/boots`, { headers: HEADERS });
if (!listRes.ok) { console.error(`A ${BASE}/api/boots nem érhető el: ${listRes.status}`); process.exit(1); }
const boots = await listRes.json();
const slugs = boots.map((b) => b.slug);
const brands = [...new Set(boots.map((b) => b.brand_slug))];
console.log(`Cél: ${BASE} – ${boots.length} modell, ${brands.length} márka; lépcsők: ${STEPS.join(", ")} felhasználó × ${STEP_SEC} mp`);

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const SCENARIO = [
  // [súly, név, kérés]
  [30, "GET /api/boots (lista)", () => ["GET", "/api/boots"]],
  [15, "GET /api/boots?… (szűrés)", () => ["GET", `/api/boots?brand=${pick(brands)}&surface=${pick(["FG", "AG", "TF"])}`]],
  [5, "GET /api/boots?size=42", () => ["GET", "/api/boots?size=42"]],
  [5, "GET /api/boots?tab=top", () => ["GET", `/api/boots?tab=${pick(["top", "new", "sale"])}`]],
  [25, "GET /api/boots/:slug (termékoldal)", () => ["GET", `/api/boots/${pick(slugs)}`]],
  [8, "GET /api/boots/:slug/price-history", () => ["GET", `/api/boots/${pick(slugs)}/price-history`]],
  [7, "GET /api/brands", () => ["GET", "/api/brands"]],
  [5, "POST /api/finder (BootsFinder)", () => ["POST", "/api/finder", { answers: { style: pick(["speed", "control", "power", "classic"]), surface: pick(["FG", "AG", "SG", "TF"]), width: "regular", tier: "auto", brands: [], budget: 60000 } }]],
];
const TOTAL_W = SCENARIO.reduce((s, x) => s + x[0], 0);
function nextRequest() {
  let r = Math.random() * TOTAL_W;
  for (const [w, name, make] of SCENARIO) { if ((r -= w) < 0) return [name, ...make()]; }
  return [SCENARIO[0][1], ...SCENARIO[0][2]()];
}

const pct = (arr, p) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : null);
const round = (x) => (x == null ? null : Math.round(x * 10) / 10);

async function runStep(users) {
  const lat = [], byName = new Map();
  let ok = 0, err = 0, s429 = 0, s5xx = 0, neterr = 0;
  const end = performance.now() + STEP_SEC * 1000;
  async function vu() {
    while (performance.now() < end) {
      const [name, method, path, body] = nextRequest();
      const t0 = performance.now();
      try {
        const res = await fetch(BASE + path, {
          method,
          headers: { ...HEADERS, ...(body ? { "Content-Type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        await res.arrayBuffer();
        const ms = performance.now() - t0;
        lat.push(ms);
        const e = byName.get(name) || { n: 0, lat: [], err: 0 };
        e.n++; e.lat.push(ms);
        if (res.ok) ok++; else { err++; e.err++; if (res.status === 429) s429++; if (res.status >= 500) s5xx++; }
        byName.set(name, e);
      } catch {
        neterr++; err++;
      }
      if (THINK_MS) await new Promise((r) => setTimeout(r, Math.random() * THINK_MS));
    }
  }
  const t0 = performance.now();
  await Promise.all(Array.from({ length: users }, vu));
  const sec = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const endpoints = Object.fromEntries([...byName].map(([k, v]) => {
    v.lat.sort((a, b) => a - b);
    return [k, { n: v.n, p50: round(pct(v.lat, 0.5)), p95: round(pct(v.lat, 0.95)), err: v.err }];
  }));
  return {
    users, seconds: round(sec), requests: lat.length + neterr, rps: round((lat.length + neterr) / sec),
    p50: round(pct(lat, 0.5)), p90: round(pct(lat, 0.9)), p95: round(pct(lat, 0.95)), p99: round(pct(lat, 0.99)), max: round(lat.at(-1)),
    errors: err, error_rate: round((err / Math.max(1, lat.length + neterr)) * 100), s429, s5xx, neterr, endpoints,
  };
}

const steps = [];
for (const u of STEPS) {
  process.stdout.write(`${u} párhuzamos felhasználó… `);
  const r = await runStep(u);
  steps.push(r);
  console.log(`${r.requests} kérés, ${r.rps} kérés/mp, p95 ${r.p95} ms, hiba ${r.error_rate}%`);
}

console.table(Object.fromEntries(steps.map((s) => [`${s.users} felhasználó`, {
  "kérés": s.requests, "kérés/mp": s.rps, "medián (ms)": s.p50, "p90 (ms)": s.p90, "p95 (ms)": s.p95, "p99 (ms)": s.p99, "max (ms)": s.max, "hiba (%)": s.error_rate,
}])));
const last = steps.at(-1);
console.log(`Végpontonként (${last.users} felhasználónál):`);
console.table(last.endpoints);

writeFileSync(LIVE ? "tests/terheles-eredmenyek-eles.json" : "tests/terheles-eredmenyek.json", JSON.stringify({
  datum: new Date().toISOString(), base: LIVE ? "éles" : BASE, modellek: boots.length, step_sec: STEP_SEC, think_ms: THINK_MS,
  forgatokonyv: SCENARIO.map(([w, n]) => ({ suly: w, keres: n })), steps,
}, null, 2));
