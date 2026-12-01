// ============================================================
// Termékfeed-importáló – a teljes folyamat
// worker/feed/importer.js
//
//   letöltés → feldolgozás (adapter) → attribútumkinyerés →
//   párosítás → feedtételek mentése → ajánlatok frissítése →
//   napló
//
// Árelőzmény (F-32): a korábbi ajánlatot nem írjuk felül. Ha az ár
// vagy az akció ténye változik, a régi sor is_current = 0 lesz, és új
// sor kerül be friss időbélyeggel. Változatlan árnál nem írunk – így
// marad kicsi a D1-írások száma.
// ============================================================

import { parseFeed } from "./parsers.js";
import { extractAttributes } from "./normalize.js";
import { buildCatalogIndex, matchRow } from "./match.js";
import { fetchText, fetchProductPages } from "./fetcher.js";

// Csak http(s) hivatkozás kerülhet be (javascript:, data: stb. nem) – a felület
// kattintható linkként és képként jeleníti meg őket.
export function safeHttpUrl(v, { httpsOnly = false } = {}) {
  if (typeof v !== "string" || !v.trim() || v.length > 2000) return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol === "https:" || (!httpsOnly && u.protocol === "http:")) return u.toString();
  } catch { /* nem URL */ }
  return null;
}

// Ha egy futás a korábbi aktuális ajánlatok kevesebb mint felét
// találja meg, valószínűleg csonka a feed: ilyenkor nem zárunk le
// ajánlatot, csak figyelmeztetünk.
export const CLOSE_SAFETY_RATIO = 0.5;
const BATCH = 50;
const MAX_MESSAGES = 50;

// ------------------------------------------------------------
// Tiszta segédfüggvények (egységtesztelhetők)
// ------------------------------------------------------------

// Partnerenként és cipőnként egy ajánlat: a raktáron lévő változatok
// közül a legalacsonyabb tényleges (akciós) ár, a méretek uniója.
export function aggregateOffers(items) {
  const byBoot = new Map();
  for (const it of items) {
    if (it.match_status !== "matched" || !it.boot_id || !it.in_stock) continue;
    const sale = it.sale_price_huf && it.sale_price_huf < it.price_huf ? it.sale_price_huf : null;
    const price = sale ?? it.price_huf;
    const cur = byBoot.get(it.boot_id);
    const sizes = cur?.sizeSet ?? new Set();
    // Egy tétel egy méretet („42”) vagy méretlistát („40,41,42”) hordozhat.
    if (it.eu_size) for (const sz of String(it.eu_size).split(",")) if (sz.trim()) sizes.add(sz.trim());
    if (!cur || price < cur.price_huf) {
      byBoot.set(it.boot_id, { boot_id: it.boot_id, price_huf: price, is_sale: sale ? 1 : 0, product_url: it.product_url || null, sizeSet: sizes });
    } else {
      cur.sizeSet = sizes;
    }
  }
  return [...byBoot.values()].map(({ sizeSet, ...o }) => ({ ...o, sizes: sortSizes([...sizeSet]).join(",") || null }));
}

export function sortSizes(list) {
  const val = (s) => {
    const [n, frac] = String(s).split(" ");
    const f = frac === "1/3" ? 0.33 : frac === "2/3" ? 0.67 : 0;
    return Number(n) + f;
  };
  return [...new Set(list)].sort((a, b) => val(a) - val(b));
}

// Összeveti az új ajánlatokat a partner aktuális ajánlataival.
export function diffOffers(next, current, { allowClose = true } = {}) {
  const cur = new Map(current.map((o) => [o.boot_id, o]));
  const ops = { insert: [], replace: [], touch: [], close: [], unchanged: 0 };
  for (const n of next) {
    const c = cur.get(n.boot_id);
    if (!c) ops.insert.push(n);
    else if (c.price_huf !== n.price_huf || Number(c.is_sale) !== n.is_sale) ops.replace.push({ old_id: c.id, ...n });
    else if ((c.sizes || null) !== n.sizes || (c.product_url || null) !== n.product_url) ops.touch.push({ id: c.id, ...n });
    else ops.unchanged++;
    cur.delete(n.boot_id);
  }
  if (allowClose) ops.close = [...cur.values()].map((c) => c.id);
  return ops;
}

// ------------------------------------------------------------
// D1-segédfüggvények
// ------------------------------------------------------------
async function runBatches(db, stmts) {
  for (let i = 0; i < stmts.length; i += BATCH) await db.batch(stmts.slice(i, i + BATCH));
}

async function loadCatalog(db) {
  const { results } = await db.prepare(`
    SELECT b.id, b.name, b.tier, b.surface, br.slug AS brand_slug, ml.slug AS line_slug
    FROM boots b
    JOIN model_lines ml ON b.line_id = ml.id
    JOIN brands br      ON ml.brand_id = br.id
  `).all();
  return buildCatalogIndex(results);
}

async function loadGtins(db, { manualOnly = false } = {}) {
  const { results } = await db.prepare(
    `SELECT gtin, boot_id FROM boot_gtins${manualOnly ? " WHERE source = 'manual'" : ""}`
  ).all();
  return new Map(results.map((r) => [r.gtin, r.boot_id]));
}

// ------------------------------------------------------------
// Forrás beolvasása
// ------------------------------------------------------------
async function readSource({ feed, content, kind, settings, fetchImpl, allowPrivate, sleep }) {
  if (content !== null && content !== undefined) {
    return parseFeed(content, kind || "auto", settings);
  }
  if (feed.kind === "product_pages") {
    const urls = Array.isArray(settings.urls) ? settings.urls : [];
    if (!urls.length) return { kind: "product_pages", rows: [], errors: ["Nincs megadva termékoldal (settings.urls)."] };
    const { pages, errors } = await fetchProductPages(urls, { fetchImpl, allowPrivate, sleep, delayMs: settings.delay_ms ?? 1500 });
    const rows = [];
    for (const p of pages) {
      const r = parseFeed(p.html, "product_pages", { page_url: p.url });
      rows.push(...r.rows);
      errors.push(...r.errors);
    }
    return { kind: "product_pages", rows, errors };
  }
  if (!feed.url) return { kind: feed.kind, rows: [], errors: ["Ehhez a forráshoz még nincs feedcím megadva."] };
  const text = await fetchText(feed.url, { fetchImpl, allowPrivate });
  return parseFeed(text, feed.kind, settings);
}

// ------------------------------------------------------------
// Egy importálás végrehajtása
// ------------------------------------------------------------
export async function runImport(env, {
  partnerId, feed = null, content = null, kind = null, trigger = "manual",
  fetchImpl = fetch, allowPrivate = false, sleep,
} = {}) {
  const db = env.DB;
  const started = Date.now();
  const settings = feed ? safeJson(feed.settings_json, {}) : {};
  const messages = [];
  const stats = {
    rows_total: 0, rows_skipped: 0, rows_matched: 0, rows_review: 0, rows_unmatched: 0,
    offers_new: 0, offers_changed: 0, offers_unchanged: 0, offers_closed: 0,
  };

  const run = await db.prepare(`
    INSERT INTO import_runs (partner_id, feed_id, trigger_type, source_kind)
    VALUES (?, ?, ?, ?) RETURNING id
  `).bind(partnerId, feed?.id ?? null, trigger, kind || feed?.kind || null).first();
  const runId = run.id;

  let status = "ok";
  try {
    // 1. Beolvasás
    const parsed = await readSource({ feed, content, kind, settings, fetchImpl, allowPrivate, sleep });
    messages.push(...parsed.errors);
    stats.rows_total = countRows(parsed);
    if (!parsed.rows.length) throw new Error(parsed.errors[0] || "A feed nem tartalmaz feldolgozható tételt.");

    // 2–3. Párosítás és a feedtételek mentése
    const items = await matchAndStore(db, partnerId, runId, parsed.rows, stats);

    // 4. Ajánlatok frissítése
    const sync = await syncOffers(db, partnerId, items);
    Object.assign(stats, sync.stats);
    if (sync.warning) { messages.push(sync.warning); status = "partial"; }
    if (parsed.errors.length && status === "ok") status = "partial";
  } catch (err) {
    status = "error";
    messages.unshift(String(err?.message || err).slice(0, 300));
  }

  const duration = Date.now() - started;
  await db.batch([
    db.prepare(`
      UPDATE import_runs SET status = ?, finished_at = datetime('now'), duration_ms = ?,
        rows_total = ?, rows_skipped = ?, rows_matched = ?, rows_review = ?, rows_unmatched = ?,
        offers_new = ?, offers_changed = ?, offers_unchanged = ?, offers_closed = ?, messages_json = ?
      WHERE id = ?
    `).bind(status, duration, stats.rows_total, stats.rows_skipped, stats.rows_matched, stats.rows_review,
      stats.rows_unmatched, stats.offers_new, stats.offers_changed, stats.offers_unchanged, stats.offers_closed,
      JSON.stringify(messages.slice(0, MAX_MESSAGES)), runId),
    ...(feed?.id ? [db.prepare("UPDATE partner_feeds SET last_run_at = datetime('now') WHERE id = ?").bind(feed.id)] : []),
  ]);

  return { run_id: runId, status, duration_ms: duration, ...stats, messages: messages.slice(0, MAX_MESSAGES) };
}

function countRows(parsed) {
  return parsed.rows.length + parsed.errors.filter((e) => /\d+\. tétel/.test(e)).length;
}

// ------------------------------------------------------------
// Párosítás és a feedtételek mentése (a kézi ellenőrzési sor is
// ebből dolgozik). A stats rows_* számlálóit növeli.
// ------------------------------------------------------------
async function matchAndStore(db, partnerId, runId, rows, stats) {
  const [index, gtinMap, existingRes] = await Promise.all([
    loadCatalog(db),
    loadGtins(db),
    db.prepare("SELECT external_id, match_status, match_method, boot_id, skip_reason FROM feed_items WHERE partner_id = ?").bind(partnerId).all(),
  ]);
  const existing = new Map(existingRes.results.map((r) => [r.external_id, r]));

  const items = [];
  const learnedGtins = new Map();
  for (const row of rows) {
    const attrs = extractAttributes(row);
    const prev = existing.get(row.external_id);
    let m;
    if (prev && (prev.match_method === "manual" || prev.match_status === "ignored")) {
      // A kézi döntés a következő importnál is érvényes marad.
      // A megjegyzés (például az automatikus rendezés jelölése) is megmarad.
      m = { status: prev.match_status, boot_id: prev.boot_id, method: prev.match_method, score: 1, suggestions: [], reason: prev.skip_reason ?? null };
    } else {
      m = matchRow(row, attrs, index, gtinMap);
    }
    if (m.status === "matched" && row.gtin && !gtinMap.has(row.gtin) && m.method !== "gtin") {
      learnedGtins.set(row.gtin, m.boot_id);
    }
    stats[`rows_${m.status === "ignored" ? "skipped" : m.status}`]++;
    items.push({
      ...row,
      attrs,
      match_status: m.status,
      match_method: m.method,
      match_score: m.score,
      boot_id: m.boot_id,
      suggestions: m.suggestions,
      skip_reason: m.reason,
      url: safeHttpUrl(row.url),
      product_url: safeHttpUrl(row.url),
      eu_size: row.sizes || attrs.size,
      colors: attrs.colors.join(","),
    });
  }

  const upsert = db.prepare(`
    INSERT INTO feed_items (partner_id, external_id, title, gtin, price_huf, sale_price_huf, in_stock,
                            product_url, eu_size, colors, attrs_json, match_status, match_method,
                            match_score, boot_id, suggestions_json, skip_reason, last_run_id, image_url, mfr_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (partner_id, external_id) DO UPDATE SET
      title = excluded.title, gtin = excluded.gtin, price_huf = excluded.price_huf,
      sale_price_huf = excluded.sale_price_huf, in_stock = excluded.in_stock,
      product_url = excluded.product_url, eu_size = excluded.eu_size, colors = excluded.colors,
      attrs_json = excluded.attrs_json, match_status = excluded.match_status,
      match_method = excluded.match_method, match_score = excluded.match_score,
      boot_id = excluded.boot_id, suggestions_json = excluded.suggestions_json,
      skip_reason = excluded.skip_reason, last_run_id = excluded.last_run_id,
      image_url = COALESCE(excluded.image_url, feed_items.image_url),
      mfr_code = COALESCE(excluded.mfr_code, feed_items.mfr_code),
      updated_at = datetime('now')
  `);
  const stmts = items.map((it) => upsert.bind(
    partnerId, it.external_id, it.title.slice(0, 300), it.gtin, it.price_huf, it.sale_price_huf, it.in_stock ? 1 : 0,
    it.url, it.eu_size, it.colors || null, JSON.stringify(it.attrs), it.match_status, it.match_method,
    it.match_score, it.boot_id, JSON.stringify(it.suggestions), it.skip_reason, runId, it.image_url || null,
    it.mpn ? String(it.mpn).trim().slice(0, 40) : null,
  ));
  const gtinStmt = db.prepare("INSERT OR IGNORE INTO boot_gtins (gtin, boot_id, source) VALUES (?, ?, 'feed')");
  for (const [gtin, bootId] of learnedGtins) stmts.push(gtinStmt.bind(gtin, bootId));
  await runBatches(db, stmts);
  return items;
}

// ------------------------------------------------------------
// Feltöltés részletekben
//
// Az ingyenes Workers-csomagban egy kérés legfeljebb ~10 ms
// processzoridőt használhat; néhány száz sor párosítása ennél több.
// Ezért a felület a nagy CSV-t részletekben küldi: minden részlet
// ugyanahhoz a futáshoz (run_id) tartozik, és csak az utolsó (final)
// után frissülnek az ajánlatok a futás összes tételéből.
// ------------------------------------------------------------
export async function importChunk(env, { partnerId, runId = null, content, kind = "auto", final = true }) {
  const db = env.DB;
  let run;
  if (runId) {
    run = await db.prepare("SELECT id, partner_id, status FROM import_runs WHERE id = ?").bind(runId).first();
    if (!run || run.partner_id !== partnerId) return { error: "Nincs ilyen futás ennél a partnernél.", code: 404 };
    if (run.status !== "running") return { error: "Ez a futás már lezárult; kezdd újra a feltöltést.", code: 409 };
  } else {
    run = await db.prepare(`
      INSERT INTO import_runs (partner_id, feed_id, trigger_type, source_kind)
      VALUES (?, NULL, 'upload', ?) RETURNING id, partner_id, status
    `).bind(partnerId, kind).first();
  }

  const stats = { rows_total: 0, rows_skipped: 0, rows_matched: 0, rows_review: 0, rows_unmatched: 0 };
  const messages = [];
  let failed = false;
  try {
    const parsed = parseFeed(content, kind || "auto", {});
    messages.push(...parsed.errors);
    stats.rows_total = countRows(parsed);
    if (parsed.rows.length) await matchAndStore(db, partnerId, run.id, parsed.rows, stats);
    else if (!runId) throw new Error(parsed.errors[0] || "A feltöltés nem tartalmaz feldolgozható tételt.");
  } catch (err) {
    failed = true;
    messages.unshift(String(err?.message || err).slice(0, 300));
  }

  // A részletek számlálói összeadódnak; az üzenetekből legfeljebb 50 marad.
  const prev = await db.prepare("SELECT messages_json FROM import_runs WHERE id = ?").bind(run.id).first();
  const allMessages = [...safeJson(prev?.messages_json, []), ...messages].slice(0, MAX_MESSAGES);
  await db.prepare(`
    UPDATE import_runs SET rows_total = rows_total + ?, rows_skipped = rows_skipped + ?,
      rows_matched = rows_matched + ?, rows_review = rows_review + ?, rows_unmatched = rows_unmatched + ?,
      messages_json = ?
    WHERE id = ?
  `).bind(stats.rows_total, stats.rows_skipped, stats.rows_matched, stats.rows_review, stats.rows_unmatched,
    JSON.stringify(allMessages), run.id).run();

  if (failed || final) return finishChunkedRun(db, partnerId, run.id, { failed });
  return { run_id: run.id, status: "running", ...stats, messages };
}

async function finishChunkedRun(db, partnerId, runId, { failed }) {
  const offerStats = { offers_new: 0, offers_changed: 0, offers_unchanged: 0, offers_closed: 0 };
  let status = failed ? "error" : "ok";
  const extra = [];
  if (!failed) {
    const { results } = await db.prepare(`
      SELECT boot_id, match_status, in_stock, price_huf, sale_price_huf, product_url, eu_size
      FROM feed_items WHERE partner_id = ? AND last_run_id = ?
    `).bind(partnerId, runId).all();
    if (!results.length) {
      status = "error";
      extra.push("A feltöltés nem tartalmaz feldolgozható tételt.");
    } else {
      const sync = await syncOffers(db, partnerId, results);
      Object.assign(offerStats, sync.stats);
      if (sync.warning) { extra.push(sync.warning); status = "partial"; }
    }
  }
  const prev = await db.prepare("SELECT messages_json FROM import_runs WHERE id = ?").bind(runId).first();
  const messages = [...extra, ...safeJson(prev?.messages_json, [])].slice(0, MAX_MESSAGES);
  if (status === "ok" && messages.length) status = "partial";
  const run = await db.prepare(`
    UPDATE import_runs SET status = ?, finished_at = datetime('now'),
      duration_ms = CAST((julianday('now') - julianday(started_at)) * 86400000 AS INTEGER),
      offers_new = ?, offers_changed = ?, offers_unchanged = ?, offers_closed = ?, messages_json = ?
    WHERE id = ? RETURNING *
  `).bind(status, offerStats.offers_new, offerStats.offers_changed, offerStats.offers_unchanged,
    offerStats.offers_closed, JSON.stringify(messages), runId).first();
  const { id, messages_json: _MESSAGES, ...rest } = run;
  return { ...rest, run_id: id, messages };
}

// ------------------------------------------------------------
// Újrapárosítás: a nyitott (ellenőrzésre váró és nem párosított)
// tételeket a jelenlegi katalógussal újra párosítja, letöltés nélkül.
// Új modell felvétele után így a többi bolt hasonló tételei is
// automatikusan a helyükre kerülnek. Részletekben fut (afterId).
// ------------------------------------------------------------
export const REMATCH_BATCH = 120;

// all: a már automatikusan párosított tételeket is újraértékeli (például új
// generációs modell felvétele vagy összevonás után). Ilyenkor csak a kézzel
// rögzített vonalkód számít, a feedből tanultakat a futás újraírja.
// resync: false esetén az ajánlatokat a hívó frissíti a végén (partner_ids).
export async function rematchOpenItems(env, { afterId = 0, limit = REMATCH_BATCH, all = false, resync = true } = {}) {
  const db = env.DB;
  const { results: rows } = await db.prepare(`
    SELECT id, partner_id, title, gtin, eu_size, colors, attrs_json, match_status, boot_id
    FROM feed_items
    WHERE match_status IN (${all ? "'review', 'unmatched', 'matched'" : "'review', 'unmatched'"})
      AND COALESCE(match_method, '') <> 'manual' AND id > ?
    ORDER BY id LIMIT ?
  `).bind(afterId, limit).all();
  if (!rows.length) return { processed: 0, changed: 0, matched: 0, next_after_id: null, done: true, partner_ids: [] };

  const [index, gtinMap] = await Promise.all([loadCatalog(db), loadGtins(db, { manualOnly: all })]);
  const stmts = [];
  const partners = new Set();
  let changed = 0, matched = 0;
  const learn = db.prepare(`
    INSERT INTO boot_gtins (gtin, boot_id, source) VALUES (?, ?, 'feed')
    ON CONFLICT(gtin) DO UPDATE SET boot_id = excluded.boot_id WHERE boot_gtins.source = 'feed'
  `);
  const forget = db.prepare("DELETE FROM boot_gtins WHERE gtin = ? AND source = 'feed'");
  const upd = db.prepare(`
    UPDATE feed_items SET match_status = ?, match_method = ?, match_score = ?, boot_id = ?,
      suggestions_json = ?, skip_reason = ?, attrs_json = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  for (const r of rows) {
    const prevAttrs = safeJson(r.attrs_json, {});
    // A márka a mentett attribútumokból jön (a feed márkamezője nincs külön tárolva).
    const row = {
      title: r.title, brand: prevAttrs.brand || null, gtin: r.gtin, size: r.eu_size, color: r.colors,
      tier_hint: prevAttrs.tier_hint || null, surface_hint: prevAttrs.surface_hint || null,
    };
    const attrs = extractAttributes(row);
    const m = matchRow(row, attrs, index, gtinMap);
    // A javaslatok akkor is frissülnek, ha az állapot nem változik
    // (az új modell így megjelenik a jelöltek között).
    const moved = m.status !== r.match_status || (m.boot_id ?? null) !== (r.boot_id ?? null);
    if (moved) changed++;
    if (m.status === "matched") matched++;
    if (m.status === "matched" ? moved || !all : moved) partners.add(r.partner_id);
    stmts.push(upd.bind(m.status, m.method, m.score, m.boot_id, JSON.stringify(m.suggestions), m.reason,
      JSON.stringify(attrs), r.id));
    if (all && r.gtin && !gtinMap.has(r.gtin)) {
      stmts.push(m.status === "matched" ? learn.bind(r.gtin, m.boot_id) : forget.bind(r.gtin));
    }
  }
  await runBatches(db, stmts);
  if (resync) for (const pid of partners) await resyncPartner(db, pid);

  const last = rows[rows.length - 1].id;
  return { processed: rows.length, changed, matched, next_after_id: last, done: rows.length < limit, partner_ids: [...partners] };
}

// ------------------------------------------------------------
// Ajánlatok szinkronizálása egy partner feedtételeiből
// items: a legutóbbi futás tételei (match_status, boot_id, in_stock, árak)
// ------------------------------------------------------------
export async function syncOffers(db, partnerId, items) {
  const next = aggregateOffers(items);
  const { results: current } = await db.prepare(`
    SELECT id, boot_id, price_huf, is_sale, product_url, sizes FROM offers
    WHERE partner_id = ? AND is_current = 1
  `).bind(partnerId).all();

  const allowClose = !current.length || next.length >= current.length * CLOSE_SAFETY_RATIO;
  const ops = diffOffers(next, current, { allowClose });

  const ins = db.prepare(`
    INSERT INTO offers (boot_id, partner_id, price_huf, is_sale, product_url, sizes, note, source, in_stock, is_current)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'feed', 1, 1)
  `);
  const note = (o) => (o.is_sale ? "Akciós ár" : null);
  const stmts = [];
  for (const o of ops.insert) stmts.push(ins.bind(o.boot_id, partnerId, o.price_huf, o.is_sale, o.product_url, o.sizes, note(o)));
  for (const o of ops.replace) {
    stmts.push(db.prepare("UPDATE offers SET is_current = 0 WHERE id = ?").bind(o.old_id));
    stmts.push(ins.bind(o.boot_id, partnerId, o.price_huf, o.is_sale, o.product_url, o.sizes, note(o)));
  }
  for (const o of ops.touch) {
    stmts.push(db.prepare("UPDATE offers SET sizes = ?, product_url = ? WHERE id = ?").bind(o.sizes, o.product_url, o.id));
  }
  for (const id of ops.close) stmts.push(db.prepare("UPDATE offers SET is_current = 0 WHERE id = ?").bind(id));
  await runBatches(db, stmts);

  return {
    stats: {
      offers_new: ops.insert.length,
      offers_changed: ops.replace.length,
      offers_unchanged: ops.unchanged + ops.touch.length,
      offers_closed: ops.close.length,
    },
    warning: allowClose ? null
      : `A feed a korábbi ${current.length} ajánlatból csak ${next.length} cipőt tartalmaz; csonka feedre gyanakodva egyetlen ajánlatot sem zártam le.`,
  };
}

// Kézi döntés után: a partner legutóbbi futásának tételeiből újraszámolja az ajánlatokat.
export async function resyncPartner(db, partnerId) {
  const last = await db.prepare(`
    SELECT MAX(last_run_id) AS run_id FROM feed_items WHERE partner_id = ?
  `).bind(partnerId).first();
  if (!last?.run_id) return null;
  const { results } = await db.prepare(`
    SELECT boot_id, match_status, in_stock, price_huf, sale_price_huf, product_url, eu_size
    FROM feed_items WHERE partner_id = ? AND last_run_id = ?
  `).bind(partnerId, last.run_id).all();
  return syncOffers(db, partnerId, results);
}

// ------------------------------------------------------------
// Ütemezett futtatás (F-29): minden aktív, beállított forrás sorban
// ------------------------------------------------------------
export async function runAllFeeds(env, { fetchImpl = fetch } = {}) {
  const { results: feeds } = await env.DB.prepare(`
    SELECT f.* FROM partner_feeds f JOIN partners p ON p.id = f.partner_id
    WHERE f.is_active = 1 AND p.is_active = 1
      AND (f.url IS NOT NULL OR f.kind = 'product_pages')
  `).all();
  const out = [];
  for (const feed of feeds) {
    out.push(await runImport(env, { partnerId: feed.partner_id, feed, trigger: "cron", fetchImpl }));
  }
  return out;
}

function safeJson(s, fallback) {
  try { return JSON.parse(s || ""); } catch { return fallback; }
}
