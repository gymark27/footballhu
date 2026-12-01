#!/usr/bin/env node
// ============================================================
// FootballHu – webshop-gyűjtő (a saját gépen futtatandó)
// scripts/webshop-gyujto.mjs
//
// A webshopok nyilvános termékoldalairól összegyűjti a futballcipők
// tényadatait (név, márka, ár, készlet, méret, vonalkód, cím), és
// boltonként egy CSV-t ír, amit az adminfelület „Kézi feltöltés”
// paneljén lehet beolvasni.
//
// Udvariassági szabályok (lásd public/bot.html):
//   - a robots.txt tiltásait és Crawl-delay értékét betartja;
//   - egy webshophoz egyszerre egy kérés, köztük legalább 2,5 mp;
//   - a letöltött oldalt elmenti, és 20 órán belül nem kéri le újra;
//   - 429/503 válasznál vár, ismétlődő tiltásnál leáll – a védelmet
//     (Cloudflare-ellenőrzés, CAPTCHA) nem kerüli meg;
//   - leírást, képet nem tárol.
//
// Használat (a projekt gyökeréből):
//   node scripts/webshop-gyujto.mjs --felderites          (csak felmérés, 3 próbaoldal)
//   node scripts/webshop-gyujto.mjs --limit 20            (boltonként legfeljebb 20 új letöltés)
//   node scripts/webshop-gyujto.mjs --bolt focivilag --limit 200
//   node scripts/webshop-gyujto.mjs --csak-csv            (letöltés nélkül, a mentett oldalakból)
// ============================================================

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

import { isAllowedByRobots, robotsCrawlDelay, robotsSitemaps } from "../worker/feed/fetcher.js";
import {
  isCandidateUrl, parseSitemap, prioritizeSitemaps, extractLinks, isPaginationLink,
  extractProducts, brandFromUrl, keepRow, dedupeRows, collapseVariants, toCsv, politeDelayMs, parseUrlList, DEFAULT_BRANDS,
} from "./gyujto-lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BOT_TOKEN = "footballhubot";

// ---------- Parancssor ----------
function parseArgs(argv) {
  const a = { limit: 30, shops: null, explore: false, refresh: false, csvOnly: false, config: path.join(ROOT, "scripts", "boltok.json"), out: path.join(ROOT, "adatok"), maxAgeHours: 20 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === "--limit") a.limit = Math.max(0, parseInt(next(), 10) || 0);
    else if (k === "--bolt") a.shops = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--felderites") a.explore = true;
    else if (k === "--frissites") a.refresh = true;
    else if (k === "--csak-csv") a.csvOnly = true;
    else if (k === "--konfig") a.config = path.resolve(next());
    else if (k === "--kimenet") a.out = path.resolve(next());
    else if (k === "--max-kor") a.maxAgeHours = Math.max(1, parseFloat(next()) || 20);
    else if (k === "--help" || k === "-h") a.help = true;
    else { console.error(`Ismeretlen kapcsoló: ${k}`); a.help = true; }
  }
  return a;
}

const HELP = `
FootballHu webshop-gyűjtő

  --felderites        csak felmérés: robots.txt, oldaltérkép, 3 próbaoldal (nem ír CSV-t)
  --limit N           boltonként legfeljebb N új oldalletöltés ebben a futásban (alap: 30)
  --bolt a,b          csak ezek a boltok (a boltok.json "kulcs" mezője)
  --frissites         az oldaltérképet és a termékoldalakat akkor is újratölti, ha friss
  --max-kor ÓRA       ennél régebbi mentett oldalt újratölt (alap: 20)
  --csak-csv          nem tölt le semmit, csak a mentett oldalakból újraírja a CSV-ket
  --konfig FÁJL       másik beállításfájl (alap: scripts/boltok.json)
  --kimenet MAPPA     kimeneti mappa (alap: adatok)
`;

// ---------- Kis segédek ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

function log(shop, msg) {
  console.log(`[${shop.kulcs}] ${msg}`);
}

class Stop extends Error {}

// Ctrl+C: minden futó bolt állapotát elmentjük, hogy a következő futás folytathassa.
const PERSIST = new Set();
process.on("SIGINT", () => {
  for (const fn of PERSIST) { try { fn(); } catch { /* mentés közbeni hiba */ } }
  console.log("\nMegszakítva, az állapot mentve – a következő futás innen folytatja.");
  process.exit(130);
});

// ---------- Letöltés egy webshopról, udvariasan ----------
class PoliteClient {
  constructor(shop, cfg) {
    this.shop = shop;
    this.ua = cfg.userAgent;
    this.configDelay = cfg.kesleltetesMs ?? 2500;
    this.crawlDelay = null;
    this.robots = "";
    this.last = 0;
    this.blocked = 0;
    this.requests = 0;
  }

  async init() {
    const origin = new URL(this.shop.webcim).origin;
    let res;
    try {
      res = await fetch(`${origin}/robots.txt`, { headers: { "user-agent": this.ua }, signal: AbortSignal.timeout(15000), redirect: "follow" });
    } catch (err) {
      throw new Stop(`a robots.txt nem érhető el (${err.cause?.code || err.message}) – biztonságból kihagyom a boltot`);
    }
    this.last = Date.now();
    this.requests++;
    if (res.status >= 500) throw new Stop(`a robots.txt HTTP ${res.status} hibát adott – biztonságból kihagyom a boltot`);
    this.robots = res.ok ? await res.text() : ""; // 4xx: nincs robots.txt, nincs tiltás
    this.crawlDelay = robotsCrawlDelay(this.robots, BOT_TOKEN);
    if (!isAllowedByRobots(this.robots, `${origin}/`, BOT_TOKEN) && !isAllowedByRobots(this.robots, this.shop.webcim, BOT_TOKEN)) {
      throw new Stop("a robots.txt a teljes webshopot tiltja a robotok elől – kihagyom");
    }
    return { sitemaps: robotsSitemaps(this.robots), crawlDelay: this.crawlDelay };
  }

  allowed(url) {
    return isAllowedByRobots(this.robots, url, BOT_TOKEN);
  }

  async get(url, { binary = false, maxBytes = 8 * 1024 * 1024 } = {}) {
    if (!this.allowed(url)) return { status: "robots" };
    const wait = this.last + politeDelayMs(this.configDelay, this.crawlDelay) - Date.now();
    if (wait > 0) await sleep(wait);

    for (let attempt = 0; attempt < 2; attempt++) {
      let res;
      try {
        res = await fetch(url, {
          headers: { "user-agent": this.ua, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "accept-language": "hu-HU,hu;q=0.9" },
          signal: AbortSignal.timeout(25000),
          redirect: "follow",
        });
      } catch (err) {
        this.last = Date.now();
        return { status: "error", error: err.cause?.code || err.name || String(err) };
      } finally {
        this.requests++;
      }
      this.last = Date.now();

      if (res.status === 429 || res.status === 503) {
        const ra = Number(res.headers.get("retry-after"));
        const pause = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 300) * 1000 : 60000;
        if (attempt === 0) {
          log(this.shop, `HTTP ${res.status}: a webshop lassítást kér, várok ${Math.round(pause / 1000)} mp-et…`);
          await sleep(pause);
          continue;
        }
        throw new Stop(`a webshop ismételten HTTP ${res.status} választ ad – leállok, később próbáld újra kisebb --limit értékkel`);
      }
      if (res.status === 403 || res.status === 401) {
        this.blocked++;
        if (this.blocked >= 3) throw new Stop("a webshop többször elutasította a kérést (HTTP 403) – valószínűleg robotvédelem; nem kerüljük meg, kihagyom");
        return { status: "blocked" };
      }
      if (res.status === 404 || res.status === 410) return { status: "gone" };
      if (!res.ok) return { status: "error", error: `HTTP ${res.status}` };

      const finalHost = new URL(res.url || url).hostname.replace(/^www\./, "");
      if (finalHost !== new URL(url).hostname.replace(/^www\./, "")) return { status: "error", error: `átirányítás másik címre (${finalHost})` };

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) return { status: "error", error: "túl nagy válasz" };
      this.blocked = 0;
      if (binary) return { status: "ok", buf };
      const text = buf.toString("utf8");
      if (/cf-chl|challenge-platform|captcha/i.test(text.slice(0, 5000)) && !/application\/ld\+json/i.test(text)) {
        this.blocked++;
        if (this.blocked >= 3) throw new Stop("a webshop robotellenőrzést (CAPTCHA) kér – nem kerüljük meg, kihagyom");
        return { status: "blocked" };
      }
      return { status: "ok", text, finalUrl: res.url || url };
    }
    return { status: "error", error: "ismeretlen hiba" };
  }
}

// ---------- Mentett állapot (gyorsítótár) ----------
function cachePath(out, shop) {
  return path.join(out, ".gyorsitotar", `${shop.kulcs}.json`);
}

function loadCache(out, shop) {
  try {
    return JSON.parse(fs.readFileSync(cachePath(out, shop), "utf8"));
  } catch {
    return { pages: {}, candidates: [], candidatesAt: null };
  }
}

function saveCache(out, shop, cache) {
  fs.mkdirSync(path.dirname(cachePath(out, shop)), { recursive: true });
  fs.writeFileSync(cachePath(out, shop), JSON.stringify(cache));
}

// A bolt URL-szűrője a boltok.json beállításaiból
function shopFilter(shop) {
  return {
    host: new URL(shop.webcim).hostname, productUrlPattern: shop.termekUrlMinta, excludeUrlPattern: shop.kizarUrlMinta,
    filterByUrl: shop.szuresUrlAlapjan, modelWords: shop.modellszavak, requireBootSignal: shop.cipoJelKell,
  };
}

// ---------- Termékoldalak felderítése ----------
async function discover(client, shop, robotsInfo) {
  const filter = shopFilter(shop);
  const host = filter.host;
  const found = new Set();
  let sitemapFiles = 0;

  // 0. kézzel gyűjtött terméklinkek (ha a webshopnak nincs oldaltérképe)
  if (shop.termekUrlFajl) {
    const file = path.resolve(ROOT, shop.termekUrlFajl);
    if (fs.existsSync(file)) {
      const list = parseUrlList(fs.readFileSync(file, "utf8"));
      for (const u of list) if (isCandidateUrl(u, filter)) found.add(u);
      log(shop, `linklista (${shop.termekUrlFajl}): ${list.length} cím, ${found.size} futballcipő-jelölt`);
    } else {
      log(shop, `a linklista még nem létezik: ${shop.termekUrlFajl} (lásd docs/ADATGYUJTES.md)`);
    }
    if (shop.oldalterkepNelkul) return [...found].sort();
  }

  // 1. oldaltérkép(ek)
  // A robots.txt néha egy testvérwebshop oldaltérképére mutat: csak a saját címűt használjuk.
  const sameHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, "") === host.replace(/^www\./, ""); } catch { return false; } };
  const ownSitemaps = robotsInfo.sitemaps.filter(sameHost);
  const queue = shop.sitemap?.length ? [...shop.sitemap]
    : ownSitemaps.length ? ownSitemaps
    : [`${new URL(shop.webcim).origin}/sitemap.xml`];
  const seen = new Set();
  const maxSitemaps = shop.maxOldalterkep ?? 40;
  while (queue.length && sitemapFiles < maxSitemaps) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const isGz = /\.gz($|\?)/i.test(url);
    const r = await client.get(url, { binary: isGz, maxBytes: 60 * 1024 * 1024 });
    sitemapFiles++;
    if (r.status !== "ok") { log(shop, `oldaltérkép kihagyva (${r.status}${r.error ? `: ${r.error}` : ""}): ${url}`); continue; }
    let xml = r.text;
    if (isGz) {
      try { xml = zlib.gunzipSync(r.buf).toString("utf8"); } catch { xml = r.buf.toString("utf8"); }
    }
    const sm = parseSitemap(xml);
    if (sm.sitemaps.length) queue.unshift(...prioritizeSitemaps(sm.sitemaps).filter((u) => !seen.has(u)));
    for (const u of sm.urls) if (isCandidateUrl(u, filter)) found.add(u);
  }
  log(shop, `oldaltérkép: ${sitemapFiles} fájl, ${found.size} futballcipő-jelölt`);

  // 2. tartalék: kategóriaoldalak bejárása
  if (!found.size && shop.kategoriaOldalak?.length) {
    const maxPages = shop.maxKategoriaOldal ?? 25;
    let pages = 0;
    for (const cat of shop.kategoriaOldalak) {
      const q = [cat];
      const visited = new Set();
      while (q.length && pages < maxPages) {
        const url = q.shift();
        if (visited.has(url)) continue;
        visited.add(url);
        const r = await client.get(url);
        pages++;
        if (r.status !== "ok") continue;
        for (const link of extractLinks(r.text, r.finalUrl)) {
          if (isCandidateUrl(link, filter)) found.add(link);
          else if (isPaginationLink(link, cat) && !visited.has(link)) q.push(link);
        }
      }
    }
    log(shop, `kategóriaoldalak: ${pages} oldal, ${found.size} futballcipő-jelölt`);
  }
  return [...found].sort();
}

// ---------- Egy bolt feldolgozása ----------
async function runShop(shop, cfg, args) {
  const cache = loadCache(args.out, shop);
  const stats = { downloaded: 0, robots: 0, gone: 0, nodata: 0, errors: 0, blocked: 0 };
  const client = new PoliteClient(shop, cfg);
  let stopped = null;

  const persist = () => saveCache(args.out, shop, cache);
  PERSIST.add(persist);

  if (!args.csvOnly) {
    try {
      const robotsInfo = await client.init();
      const d = politeDelayMs(client.configDelay, client.crawlDelay, () => 0);
      log(shop, `robots.txt rendben${robotsInfo.crawlDelay ? `, Crawl-delay: ${robotsInfo.crawlDelay} mp` : ""}; várakozás kérésenként ~${(d / 1000).toFixed(1)} mp`);

      const fresh = cache.candidatesAt && Date.now() - Date.parse(cache.candidatesAt) < 24 * 3600e3;
      if (!fresh || args.refresh || !cache.candidates.length) {
        cache.candidates = await discover(client, shop, robotsInfo);
        cache.candidatesAt = now();
        persist();
      } else {
        // A mentett listát a jelenlegi szűrővel újraszűrjük (ha közben változott a boltok.json).
        const before = cache.candidates.length;
        const filter = shopFilter(shop);
        cache.candidates = cache.candidates.filter((u) => isCandidateUrl(u, filter));
        log(shop, `${cache.candidates.length} jelölt a mentett listából (24 órán belüli)${before !== cache.candidates.length ? `; ${before - cache.candidates.length} kiszűrve az új beállítás szerint` : ""}`);
      }

      if (args.explore) {
        log(shop, cache.candidates.length ? `példák:\n    ${cache.candidates.slice(0, 8).join("\n    ")}` : "nincs futballcipő-jelölt");
        for (const url of cache.candidates.slice(0, 3)) {
          const r = await client.get(url);
          if (r.status !== "ok") { log(shop, `próbaoldal: ${r.status} ${url}`); continue; }
          const ex = extractProducts(r.text, url);
          const first = ex.rows[0];
          log(shop, first
            ? `próbaoldal (${ex.method}): ${first.title} | ${first.price_huf ?? "?"} Ft | ${first.in_stock ? "raktáron" : "nincs készleten"} | ${ex.rows.length} változat`
            : `próbaoldal: nincs kinyerhető termékadat (sem JSON-LD, sem metaadat) – ${url}`);
        }
        return { shop, stats, stopped, requests: client.requests, explore: true };
      }

      const maxAge = (args.refresh ? 0 : args.maxAgeHours) * 3600e3;
      const todo = cache.candidates.filter((u) => {
        const p = cache.pages[u];
        return !p || Date.now() - Date.parse(p.t) >= maxAge;
      }).slice(0, args.limit);
      const eta = Math.round((todo.length * politeDelayMs(client.configDelay, client.crawlDelay, () => 0.5)) / 60000);
      log(shop, `${todo.length} oldal letöltése (kb. ${eta < 1 ? "1 percnél kevesebb" : `${eta} perc`}); ${cache.candidates.length - todo.length} már mentve vagy a limit miatt később`);

      for (const [i, url] of todo.entries()) {
        const r = await client.get(url);
        if (r.status === "robots") { stats.robots++; cache.pages[url] = { t: now(), status: "robots", rows: [] }; continue; }
        if (r.status === "gone") { stats.gone++; cache.pages[url] = { t: now(), status: "gone", rows: [] }; continue; }
        if (r.status === "blocked") { stats.blocked++; continue; }
        if (r.status !== "ok") { stats.errors++; continue; }
        stats.downloaded++;
        const ex = extractProducts(r.text, url);
        const brand = brandFromUrl(url, shop.markak || cfg.markak || DEFAULT_BRANDS);
        // A hivatkozás mindig a letöltött termékoldal (a JSON-LD-beli cím néha hibás vagy belső).
        const rows = ex.rows.map((row) => ({ ...row, brand: row.brand || brand, url }));
        if (!rows.length) stats.nodata++;
        cache.pages[url] = { t: now(), url, status: rows.length ? "ok" : "nodata", method: ex.method, rows };
        if ((i + 1) % 10 === 0) { persist(); log(shop, `${i + 1}/${todo.length} kész`); }
      }
    } catch (err) {
      if (!(err instanceof Stop)) throw err;
      stopped = err.message;
      log(shop, `LEÁLLT: ${err.message}`);
    }
    persist();
  }

  // ---------- CSV ----------
  const brands = shop.markak || cfg.markak || DEFAULT_BRANDS;
  const keepDays = cfg.kimenetMaxNap ?? 7;
  const all = [];
  const dropped = {};
  for (const [pageUrl, p] of Object.entries(cache.pages)) {
    if (p.status !== "ok" || Date.now() - Date.parse(p.t) > keepDays * 86400e3) continue;
    for (const row of collapseVariants(p.rows, pageUrl)) {
      const k = keepRow(row, brands);
      if (k.keep) all.push(row);
      else dropped[k.reason] = (dropped[k.reason] || 0) + 1;
    }
  }
  const rows = dedupeRows(all);
  fs.mkdirSync(args.out, { recursive: true });
  const file = path.join(args.out, `${shop.kulcs}.csv`);
  if (rows.length) fs.writeFileSync(file, toCsv(rows), "utf8");
  PERSIST.delete(persist);
  return { shop, stats, stopped, requests: client.requests, rows: rows.length, dropped, file: rows.length ? file : null };
}

// ---------- Fő program ----------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (!globalThis.fetch) { console.error("Node.js 18 vagy újabb kell."); process.exit(1); }

  const cfg = JSON.parse(fs.readFileSync(args.config, "utf8"));
  if (!cfg.userAgent || !/footballhubot/i.test(cfg.userAgent)) {
    console.error("A boltok.json userAgent mezőjében szerepeljen a FootballHuBot név (a webshopok így tudják tiltani)."); process.exit(1);
  }
  let shops = (cfg.boltok || []).filter((s) => s.aktiv !== false);
  if (args.shops) shops = (cfg.boltok || []).filter((s) => args.shops.includes(s.kulcs));
  if (!shops.length) { console.error("Nincs futtatható bolt (boltok.json / --bolt)."); process.exit(1); }

  console.log(`FootballHu webshop-gyűjtő · ${shops.length} bolt · ${args.explore ? "felderítés" : args.csvOnly ? "csak CSV" : `limit: ${args.limit} oldal/bolt`}`);
  // A boltok párhuzamosan futnak (más-más szerver), egy bolton belül egymás után.
  const results = await Promise.all(shops.map((s) => runShop(s, cfg, args).catch((err) => ({ shop: s, error: err }))));

  console.log("\n================ Összesítés ================");
  for (const r of results) {
    if (r.error) { console.log(`${r.shop.nev}: HIBA – ${r.error.stack || r.error}`); continue; }
    if (r.explore) { console.log(`${r.shop.nev}: felderítés kész (${r.requests} kérés)${r.stopped ? ` – ${r.stopped}` : ""}`); continue; }
    const s = r.stats;
    console.log(`${r.shop.nev}: ${r.rows} sor a CSV-ben${r.file ? ` → ${path.relative(ROOT, r.file)}` : " (nem készült CSV)"}`);
    console.log(`   letöltve ${s.downloaded} · robots tiltás ${s.robots} · megszűnt ${s.gone} · adat nélkül ${s.nodata} · hiba ${s.errors} · elutasítva ${s.blocked} · összes kérés ${r.requests}`);
    const d = Object.entries(r.dropped || {}).map(([k, v]) => `${k}: ${v}`).join(", ");
    if (d) console.log(`   kiszűrve: ${d}`);
    if (r.stopped) console.log(`   LEÁLLT: ${r.stopped}`);
  }
  console.log("\nKövetkező lépés: adminfelület → Webshopok és termékimport → Kézi feltöltés → a bolt CSV-je.");
}

main().catch((err) => { console.error(err); process.exit(1); });
