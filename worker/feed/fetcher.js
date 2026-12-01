// ============================================================
// Termékfeed-importáló – letöltés
// worker/feed/fetcher.js
//
// - Feed letöltése időkorláttal és méretkorláttal.
// - Termékoldalak letöltése „udvariasan”: a robots.txt tiltásait
//   betartjuk, a kérések között várunk, és a robot megnevezi magát.
// - Belső hálózati címekre nem indítunk kérést (SSRF elleni védelem),
//   kivéve helyi fejlesztésnél.
// ============================================================

export const USER_AGENT = "FootballHuBot/0.2 (+https://footballhu.com/bot.html; egyetemi szakdolgozati projekt)";
export const BOT_TOKEN = "footballhubot";

export function isPrivateHost(hostname) {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || h === "0.0.0.0"
    || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^f[cd][0-9a-f]{2}:/.test(h);
}

export function checkUrl(url, { allowPrivate = false } = {}) {
  let u;
  try { u = new URL(url); } catch { return "Érvénytelen URL."; }
  if (!["http:", "https:"].includes(u.protocol)) return "Csak http(s) cím adható meg.";
  if (!allowPrivate && isPrivateHost(u.hostname)) return "Belső hálózati címről nem tölthető le feed.";
  return null;
}

export async function fetchText(url, { timeoutMs = 20000, maxBytes = 20 * 1024 * 1024, fetchImpl = fetch, allowPrivate = false } = {}) {
  const bad = checkUrl(url, { allowPrivate });
  if (bad) throw new Error(bad);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { "user-agent": USER_AGENT, accept: "application/xml, text/xml, text/csv, text/html, */*" },
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`A letöltés sikertelen: HTTP ${res.status}.`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > maxBytes) throw new Error(`A feed túl nagy (${Math.round(len / 1048576)} MB).`);
    const text = await res.text();
    if (text.length > maxBytes) throw new Error("A feed túl nagy.");
    return text;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("A letöltés időtúllépés miatt megszakadt.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------
// robots.txt
// A Google által is használt értelmezés: a ránk vonatkozó csoport
// (vagy a „*” csoport) szabályai közül a leghosszabb illeszkedő
// dönt; egyenlő hossznál az Allow nyer. Támogatja a * és $ jelet.
// ------------------------------------------------------------
export function parseRobots(txt) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const rawLine of String(txt || "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === "allow" || field === "disallow") && cur) {
      if (value) cur.rules.push({ allow: field === "allow", path: value });
      lastWasAgent = false;
    } else if (field === "crawl-delay" && cur) {
      const n = parseFloat(value.replace(",", "."));
      if (Number.isFinite(n) && n >= 0) cur.crawlDelay = n;
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

function ruleMatches(rulePath, path) {
  const anchored = rulePath.endsWith("$");
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
    .split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp("^" + pattern + (anchored ? "$" : "")).test(path);
}

export function isAllowedByRobots(robotsTxt, url, botToken = BOT_TOKEN) {
  const groups = parseRobots(robotsTxt);
  const own = groups.filter((g) => g.agents.some((a) => a && a !== "*" && botToken.includes(a)));
  const applicable = own.length ? own : groups.filter((g) => g.agents.includes("*"));
  const u = new URL(url);
  const path = u.pathname + u.search;
  let best = null;
  for (const g of applicable) {
    for (const r of g.rules) {
      if (!ruleMatches(r.path, path)) continue;
      const len = r.path.replace(/[*$]/g, "").length;
      if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
    }
  }
  return best ? best.allow : true;
}

// A ránk vonatkozó csoport Crawl-delay értéke másodpercben (ha van).
export function robotsCrawlDelay(robotsTxt, botToken = BOT_TOKEN) {
  const groups = parseRobots(robotsTxt);
  const own = groups.filter((g) => g.agents.some((a) => a && a !== "*" && botToken.includes(a)));
  const applicable = own.length ? own : groups.filter((g) => g.agents.includes("*"));
  const delays = applicable.map((g) => g.crawlDelay).filter((d) => d !== undefined);
  return delays.length ? Math.max(...delays) : null;
}

// A robots.txt-ben megadott oldaltérképek (Sitemap: sorok, csoporttól függetlenek)
export function robotsSitemaps(robotsTxt) {
  const out = [];
  for (const raw of String(robotsTxt || "").split(/\r?\n/)) {
    const m = raw.replace(/#.*$/, "").match(/^\s*sitemap\s*:\s*(\S+)/i);
    if (m && /^https?:\/\//i.test(m[1]) && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

// ------------------------------------------------------------
// Termékoldalak udvarias letöltése
// ------------------------------------------------------------
export async function fetchProductPages(urls, {
  maxPages = 20, delayMs = 1500, fetchImpl = fetch, allowPrivate = false,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const pages = [];
  const errors = [];
  const robotsCache = new Map();
  const list = [...new Set(urls)].slice(0, maxPages);
  if (urls.length > maxPages) errors.push(`Futásonként legfeljebb ${maxPages} oldalt töltünk le; a többit kihagytam.`);

  for (let i = 0; i < list.length; i++) {
    const url = list[i];
    const bad = checkUrl(url, { allowPrivate });
    if (bad) { errors.push(`${url}: ${bad}`); continue; }

    const origin = new URL(url).origin;
    if (!robotsCache.has(origin)) {
      try {
        robotsCache.set(origin, await fetchText(`${origin}/robots.txt`, { fetchImpl, allowPrivate, timeoutMs: 8000 }));
      } catch {
        robotsCache.set(origin, ""); // nincs robots.txt: nincs tiltás
      }
    }
    if (!isAllowedByRobots(robotsCache.get(origin), url)) {
      errors.push(`${url}: a webshop robots.txt fájlja tiltja a letöltést, kihagytam.`);
      continue;
    }

    if (pages.length) await sleep(delayMs);
    try {
      pages.push({ url, html: await fetchText(url, { fetchImpl, allowPrivate, maxBytes: 5 * 1024 * 1024 }) });
    } catch (err) {
      errors.push(`${url}: ${err.message}`);
    }
  }
  return { pages, errors };
}
