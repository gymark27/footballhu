// ============================================================
// Termékfeed-importáló – adminisztrátori végpontok
// worker/feed/routes.js
// ============================================================

import { runImport, resyncPartner, importChunk, rematchOpenItems } from "./importer.js";
import { KINDS } from "./parsers.js";
import { checkUrl } from "./fetcher.js";
import { extractAttributes } from "./normalize.js";
import { suggestBoot, validateNewBoot, lineDefaults, slugify, catalogKey, nameNoise, AUTO_NOTE } from "./catalog.js";
import { profileFor, profileTable, PROFILE_SOURCES } from "./profiles.js";

// A D1 egy lekérdezésben legfeljebb 100 kötött paramétert enged
function inChunks(list, size = 90) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const MAX_UPLOAD = 5 * 1024 * 1024;
const STATUSES = ["matched", "review", "unmatched", "skipped", "ignored"];

// Helyi fejlesztésnél (localhost) a feed lehet a saját gépen is.
function isLocal(c) {
  const h = new URL(c.req.url).hostname;
  return h === "localhost" || h === "127.0.0.1";
}

async function body(c) {
  try { return await c.req.json(); } catch { return null; }
}

function parseJsonField(row, field, fallback) {
  try { row[field] = JSON.parse(row[field] || ""); } catch { row[field] = fallback; }
  return row;
}

export function registerImportRoutes(app, { requireAdmin }) {
  // ---------- Források ----------
  app.get("/api/admin/import/feeds", requireAdmin, async (c) => {
    const { results } = await c.env.DB.prepare(`
      SELECT f.*, p.name AS partner_name,
             (SELECT json_object('id', r.id, 'status', r.status, 'started_at', r.started_at,
                                 'rows_matched', r.rows_matched, 'rows_review', r.rows_review,
                                 'rows_unmatched', r.rows_unmatched)
              FROM import_runs r WHERE r.feed_id = f.id ORDER BY r.id DESC LIMIT 1) AS last_run
      FROM partner_feeds f JOIN partners p ON p.id = f.partner_id
      ORDER BY f.id
    `).all();
    return c.json(results.map((r) => parseJsonField(parseJsonField(r, "settings_json", {}), "last_run", null)));
  });

  app.get("/api/admin/import/partners", requireAdmin, async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, slug, is_active, is_demo FROM partners ORDER BY is_demo, name"
    ).all();
    return c.json(results);
  });

  app.post("/api/admin/import/feeds", requireAdmin, async (c) => {
    const b = await body(c);
    const v = validateFeed(b, isLocal(c));
    if (v.error) return c.json({ error: v.error }, 400);
    const row = await c.env.DB.prepare(`
      INSERT INTO partner_feeds (partner_id, label, kind, url, settings_json, is_active)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING id
    `).bind(v.partner_id, v.label, v.kind, v.url, v.settings_json, v.is_active).first();
    return c.json({ id: row.id }, 201);
  });

  app.patch("/api/admin/import/feeds/:id", requireAdmin, async (c) => {
    const current = await c.env.DB.prepare("SELECT * FROM partner_feeds WHERE id = ?").bind(c.req.param("id")).first();
    if (!current) return c.json({ error: "Nincs ilyen forrás." }, 404);
    const b = await body(c);
    const v = validateFeed({ ...current, settings: safeParse(current.settings_json), ...b }, isLocal(c));
    if (v.error) return c.json({ error: v.error }, 400);
    await c.env.DB.prepare(`
      UPDATE partner_feeds SET label = ?, kind = ?, url = ?, settings_json = ?, is_active = ? WHERE id = ?
    `).bind(v.label, v.kind, v.url, v.settings_json, v.is_active, current.id).run();
    return c.json({ ok: true });
  });

  // ---------- Futtatás ----------
  app.post("/api/admin/import/feeds/:id/run", requireAdmin, async (c) => {
    const feed = await c.env.DB.prepare("SELECT * FROM partner_feeds WHERE id = ?").bind(c.req.param("id")).first();
    if (!feed) return c.json({ error: "Nincs ilyen forrás." }, 404);
    const result = await runImport(c.env, { partnerId: feed.partner_id, feed, trigger: "manual", allowPrivate: isLocal(c) });
    return c.json(result, result.status === "error" ? 422 : 200);
  });

  // Kézi feltöltés: a feed tartalma a kérés törzsében (CSV, XML vagy HTML)
  app.post("/api/admin/import/upload", requireAdmin, async (c) => {
    const b = await body(c);
    const partnerId = Number(b?.partner_id);
    if (!Number.isInteger(partnerId)) return c.json({ error: "Válassz partnert." }, 400);
    if (typeof b?.content !== "string" || !b.content.trim()) return c.json({ error: "Üres a feltöltött tartalom." }, 400);
    if (b.content.length > MAX_UPLOAD) return c.json({ error: "A feltöltés legfeljebb 5 MB lehet." }, 413);
    const kind = b.kind && b.kind !== "auto" ? b.kind : "auto";
    if (kind !== "auto" && !KINDS.includes(kind)) return c.json({ error: "Ismeretlen formátum." }, 400);
    const partner = await c.env.DB.prepare("SELECT id FROM partners WHERE id = ?").bind(partnerId).first();
    if (!partner) return c.json({ error: "Nincs ilyen partner." }, 404);

    // Részletes feltöltés: { run_id?, final } – lásd importer.importChunk
    if (b.run_id !== undefined || b.final === false) {
      const runId = b.run_id ? Number(b.run_id) : null;
      if (b.run_id && !Number.isInteger(runId)) return c.json({ error: "Érvénytelen futásazonosító." }, 400);
      const result = await importChunk(c.env, { partnerId, runId, content: b.content, kind, final: b.final !== false });
      if (result.error) return c.json({ error: result.error }, result.code || 400);
      return c.json(result, result.status === "error" ? 422 : 200);
    }

    const result = await runImport(c.env, { partnerId, content: b.content, kind, trigger: "upload" });
    return c.json(result, result.status === "error" ? 422 : 200);
  });

  // ---------- Újrapárosítás a jelenlegi katalógussal (részletekben) ----------
  app.post("/api/admin/import/rematch", requireAdmin, async (c) => {
    const b = await body(c);
    const afterId = Math.max(0, Number(b?.after_id) || 0);
    return c.json(await rematchOpenItems(c.env, { afterId, all: b?.all === true, resync: b?.resync !== false }));
  });

  // ---------- Tömeges katalógusbővítés ----------
  // A nyitott tételek tömören (a csoportosítást a böngésző végzi, hogy a
  // Worker processzorideje kicsi maradjon).
  app.get("/api/admin/catalog/open-items", requireAdmin, async (c) => {
    const afterId = Math.max(0, Number(c.req.query("after_id")) || 0);
    const limit = Math.min(1000, Math.max(1, Number(c.req.query("limit")) || 500));
    // with_generation=1: a generációval megnevezett, automatikusan párosított tételek is
    // (a böngésző kiválogatja, melyik ült generáció nélküli vagy más generációjú modellen)
    const withGen = c.req.query("with_generation") === "1" ? 1 : 0;
    // scope=auto: az automatikus rendezéshez minden nem kézzel eldöntött tétel
    // (a korábbi automatikus rendezés döntései is), a gyártói kódhoz a tétel azonosítójával
    const auto = c.req.query("scope") === "auto" ? 1 : 0;
    const { results } = await c.env.DB.prepare(`
      SELECT id, partner_id, title, price_huf, sale_price_huf, match_status, match_method, skip_reason, image_url, boot_id,
             CASE WHEN ? = 1 THEN external_id END AS external_id,
             CASE WHEN ? = 1 THEN product_url END AS product_url,
             mfr_code,
             json_extract(attrs_json, '$.generation') AS generation,
             json_extract(attrs_json, '$.brand') AS brand,
             json_extract(attrs_json, '$.surface') AS surface,
             json_extract(attrs_json, '$.tier_hint') AS tier_hint,
             json_extract(attrs_json, '$.surface_hint') AS surface_hint,
             json_extract(suggestions_json, '$[0].boot_id') AS top_boot_id,
             json_extract(suggestions_json, '$[0].name') AS top_name,
             json_extract(suggestions_json, '$[0].score') AS top_score,
             json_extract(suggestions_json, '$[1].score') AS second_score
      FROM feed_items
      WHERE id > ? AND (
        (? = 1 AND match_status IN ('review', 'unmatched', 'matched')
               AND (COALESCE(match_method, '') <> 'manual' OR skip_reason LIKE '${AUTO_NOTE}%'))
        OR (? = 0 AND COALESCE(match_method, '') <> 'manual'
            AND (match_status IN ('review', 'unmatched')
                 OR (? = 1 AND match_status = 'matched' AND json_extract(attrs_json, '$.generation') IS NOT NULL))))
      ORDER BY id LIMIT ?
    `).bind(auto, auto, afterId, auto, auto, withGen, limit).all();
    return c.json({ items: results, next_after_id: results.length === limit ? results[results.length - 1].id : null });
  });

  // Több új modell egyszerre (legfeljebb 15 kérésenként). A tételek párosítását
  // utána az újrapárosítás végzi.
  app.post("/api/admin/catalog/bulk-boots", requireAdmin, async (c) => {
    const b = await body(c);
    const list = Array.isArray(b?.boots) ? b.boots.slice(0, 15) : [];
    if (!list.length) return c.json({ error: "Nincs felveendő modell." }, 400);
    const db = c.env.DB;
    const out = [];
    // Modellcsaládonként egyszer számoljuk a meglévő modellek kulcsát (processzoridő),
    // és a márkát/családot is csak egyszer kérdezzük le (legfeljebb 50 lekérdezés/kérés)
    const lineCache = new Map();
    const brandCache = new Map();
    const newLineCache = new Map();
    for (const raw of list) {
      const v = validateNewBoot(raw);
      if (v.error) { out.push({ name: raw?.name, status: "error", error: v.error }); continue; }
      const d = v.data;
      try {
        let lineId = d.line_id;
        if (!lineId) {
          if (!brandCache.has(d.brand_slug)) {
            brandCache.set(d.brand_slug, await db.prepare("SELECT id FROM brands WHERE slug = ?").bind(d.brand_slug).first());
          }
          const brand = brandCache.get(d.brand_slug);
          if (!brand) { out.push({ name: d.name, status: "error", error: "Ismeretlen márka." }); continue; }
          const lineSlug = slugify(d.new_line_name);
          const lk = `${brand.id}:${lineSlug}`;
          if (!newLineCache.has(lk)) {
            const ex = await db.prepare("SELECT id FROM model_lines WHERE brand_id = ? AND slug = ?").bind(brand.id, lineSlug).first();
            newLineCache.set(lk, ex?.id ?? (await db.prepare("INSERT INTO model_lines (brand_id, slug, name) VALUES (?, ?, ?) RETURNING id")
              .bind(brand.id, lineSlug, d.new_line_name).first()).id);
          }
          lineId = newLineCache.get(lk);
        }
        // Ugyanaz a modell (család, modellszavak, kategória, talptípus) már megvan → nem veszünk fel újat
        if (!lineCache.has(lineId)) {
          const { results: siblings } = await db.prepare(`
            SELECT b.id, b.slug, b.name, b.tier, b.surface, ml.name AS line_name, br.slug AS brand_slug
            FROM boots b JOIN model_lines ml ON ml.id = b.line_id JOIN brands br ON br.id = ml.brand_id
            WHERE b.line_id = ?
          `).bind(lineId).all();
          const lineName = siblings[0]?.line_name ?? (await db.prepare("SELECT name FROM model_lines WHERE id = ?").bind(lineId).first())?.name ?? d.new_line_name;
          const brandSlug = siblings[0]?.brand_slug ?? d.brand_slug;
          const keys = new Map();
          for (const x of siblings) {
            const k = catalogKey({ brand: x.brand_slug, line: x.line_name, tier: x.tier, surface: x.surface, name: x.name });
            if (!keys.has(k)) keys.set(k, x);
          }
          lineCache.set(lineId, { lineName, brandSlug, keys });
        }
        const lc = lineCache.get(lineId);
        const key = catalogKey({ brand: lc.brandSlug, line: lc.lineName, tier: d.tier, surface: d.surface, name: d.name });
        const same = lc.keys.get(key);
        if (same) { out.push({ name: d.name, status: "exists", boot_id: same.id, slug: same.slug }); continue; }
        // Egyedi URL-név egy lekérdezéssel („…-2”, „…-3”, ha már foglalt)
        const { results: taken } = await db.prepare("SELECT slug FROM boots WHERE slug = ? OR slug LIKE ?")
          .bind(d.slug, `${d.slug}-%`).all();
        const used = new Set(taken.map((r) => r.slug));
        let slug = d.slug;
        for (let i = 2; used.has(slug); i++) {
          if (i > 50) throw new Error("Nem sikerült egyedi URL-nevet találni.");
          slug = `${d.slug}-${i}`;
        }
        const boot = await db.prepare(`
          INSERT INTO boots (line_id, slug, name, tagline, tier, surface, play_style, weight_grams, width_fit)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, slug
        `).bind(lineId, slug, d.name, d.tagline, d.tier, d.surface, d.play_style, d.weight_grams, d.width_fit).first();
        lc.keys.set(key, { id: boot.id, slug: boot.slug });
        out.push({ name: d.name, status: "created", boot_id: boot.id, slug: boot.slug, line_id: lineId });
      } catch (err) {
        out.push({ name: d.name, status: "error", error: String(err?.message || err).slice(0, 200) });
      }
    }
    return c.json({ results: out });
  });

  // ---------- Duplikált modellek összevonása ----------
  // Ugyanaz a modell (márka, család, modellszavak, kategória, talptípus) több
  // néven is bekerülhetett (például „SG-PRO” és „SG”, vagy különkiadás). Az
  // összevonás a legrégebbi (legkisebb azonosítójú) modellt tartja meg, a
  // többi tételeit, vonalkódjait, hirdetéseit és kattintásait áthelyezi.
  app.get("/api/admin/catalog/duplicates", requireAdmin, async (c) => {
    return c.json({ groups: await findDuplicates(c.env.DB) });
  });

  app.post("/api/admin/catalog/merge-duplicates", requireAdmin, async (c) => {
    const b = await body(c);
    const limit = Math.min(25, Math.max(1, Number(b?.limit) || 20));
    const db = c.env.DB;
    // keep_id: csak az adott modell csoportja (egyenkénti összevonáshoz)
    const keepId = Number(b?.keep_id) || null;
    const groups = (await findDuplicates(db)).filter((g) => !keepId || g.keep.id === keepId);
    const pairs = groups.flatMap((g) => g.duplicates.map((d) => ({ keep: g.keep.id, dup: d.id })));
    const todo = pairs.slice(0, limit);
    const stmts = [];
    for (const { keep, dup } of todo) {
      stmts.push(
        db.prepare("UPDATE feed_items SET boot_id = ? WHERE boot_id = ?").bind(keep, dup),
        // Kézi döntést nem írunk felül; a nyitott tételek javaslatait az újrapárosítás frissíti
        db.prepare("UPDATE boot_gtins SET boot_id = ? WHERE boot_id = ?").bind(keep, dup),
        db.prepare("UPDATE listings SET boot_id = ? WHERE boot_id = ?").bind(keep, dup),
        db.prepare("UPDATE offer_clicks SET boot_id = ? WHERE boot_id = ?").bind(keep, dup),
        db.prepare("INSERT OR IGNORE INTO boot_sizes (boot_id, eu_size) SELECT ?, eu_size FROM boot_sizes WHERE boot_id = ?").bind(keep, dup),
        db.prepare("DELETE FROM offers WHERE boot_id = ?").bind(dup),
        db.prepare("DELETE FROM boots WHERE id = ?").bind(dup),
      );
    }
    for (let i = 0; i < stmts.length; i += 49) await db.batch(stmts.slice(i, i + 49));
    return c.json({ merged: todo.length, remaining: pairs.length - todo.length });
  });

  // Egy webshop ajánlatainak újraszámolása a feedtételeiből (összevonás után)
  app.post("/api/admin/import/resync", requireAdmin, async (c) => {
    const b = await body(c);
    const partnerId = Number(b?.partner_id);
    if (!Number.isInteger(partnerId)) return c.json({ error: "Hiányzó webshop." }, 400);
    const sync = await resyncPartner(c.env.DB, partnerId);
    return c.json({ ok: true, offers: sync?.stats ?? null });
  });

  // ---------- Csoportos jóváhagyás ----------
  // ---------- Cipőprofilok (stílus, szabás, tömeg) a forrásolt szabályokból ----------
  // Lapozva (after_id), egy SELECT + egy batch kérésenként; csak a változott sorokat írja.
  // A kézzel megadott profilt (profile_source = 'kezi') nem írja felül.
  app.get("/api/admin/catalog/profiles", requireAdmin, (c) =>
    c.json({ rules: profileTable(), sources: PROFILE_SOURCES }));

  app.post("/api/admin/catalog/apply-profiles", requireAdmin, async (c) => {
    const b = await body(c);
    const afterId = Number.isInteger(Number(b?.after_id)) ? Number(b.after_id) : 0;
    const dryRun = b?.dry_run === true;
    const PAGE = 150;
    const db = c.env.DB;
    const { results } = await db.prepare(`
      SELECT b.id, b.name, b.tier, b.play_style, b.width_fit, b.weight_grams, b.profile_source,
             ml.name AS line_name, br.slug AS brand_slug
      FROM boots b JOIN model_lines ml ON ml.id = b.line_id JOIN brands br ON br.id = ml.brand_id
      WHERE b.id > ? ORDER BY b.id LIMIT ?
    `).bind(afterId, PAGE).all();
    const stmts = [];
    const byRule = {};
    let unchanged = 0, manual = 0;
    const unmatched = [];
    for (const boot of results) {
      if (boot.profile_source === "kezi") { manual++; continue; }
      const p = profileFor(boot);
      byRule[p.source] = (byRule[p.source] || 0) + 1;
      if (p.source === "nincs" && unmatched.length < 50) unmatched.push(boot.name);
      if (boot.play_style === p.style && boot.width_fit === p.width && boot.weight_grams === p.weight && boot.profile_source === p.source) {
        unchanged++;
        continue;
      }
      stmts.push(db.prepare("UPDATE boots SET play_style = ?, width_fit = ?, weight_grams = ?, profile_source = ? WHERE id = ?")
        .bind(p.style, p.width, p.weight, p.source, boot.id));
    }
    if (!dryRun && stmts.length) await db.batch(stmts);
    return c.json({
      checked: results.length, updated: dryRun ? 0 : stmts.length, would_update: stmts.length, unchanged, manual,
      by_rule: byRule, unmatched,
      next_after_id: results.length === PAGE ? results[results.length - 1].id : null,
    });
  });

  // ---------- Automatikus rendezés végrehajtása ----------
  // A böngésző készíti a tervet (src/lib/autoResolve.js), ez a végpont részletekben
  // írja be: assign – a tételek a modellhez (kézi döntésként, AUTO_NOTE jelöléssel, hogy
  // a következő automatikus rendezés újraértékelhesse); hold – a nem eldönthető tételek
  // ellenőrzésre várnak, és nem jelennek meg az oldalon. A kézi döntést nem írja felül.
  app.post("/api/admin/catalog/auto-apply", requireAdmin, async (c) => {
    const b = await body(c);
    const assign = Array.isArray(b?.assign) ? b.assign : [];
    const hold = Array.isArray(b?.hold) ? b.hold : [];
    const ids = (arr) => [...new Set((arr || []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    const total = assign.reduce((n, a) => n + ids(a.item_ids).length, 0) + hold.reduce((n, h) => n + ids(h.item_ids).length, 0);
    if (!total) return c.json({ error: "Nincs teendő." }, 400);
    if (total > 300) return c.json({ error: "Egyszerre legfeljebb 300 tétel." }, 400);
    const db = c.env.DB;
    const editable = `(COALESCE(match_method, '') <> 'manual' OR skip_reason LIKE '${AUTO_NOTE}%')
      AND match_status IN ('review', 'unmatched', 'matched')`;
    // Az ingyenes Workers-csomag egy kérésben legfeljebb 50 D1-lekérdezést enged
    // (egy batch egynek számít): a modelleket egyben ellenőrizzük, az írás egy batch.
    const stmts = [];
    const touched = new Set();
    const bootIds = [...new Set(assign.map((a) => Number(a.boot_id)).filter((x) => Number.isInteger(x) && x > 0))];
    const known = new Set();
    for (const part of inChunks(bootIds)) {
      const { results } = await db.prepare(`SELECT id FROM boots WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all();
      results.forEach((r) => known.add(r.id));
    }
    const missing = bootIds.find((x) => !known.has(x));
    if (missing) return c.json({ error: `Nincs ilyen modell: ${missing}` }, 400);
    for (const a of assign) {
      const list = ids(a.item_ids);
      const bootId = Number(a.boot_id);
      if (!list.length || !known.has(bootId)) continue;
      for (const part of inChunks(list)) {
        stmts.push(db.prepare(`
          UPDATE feed_items SET match_status = 'matched', match_method = 'manual', match_score = 1, boot_id = ?,
            skip_reason = '${AUTO_NOTE}', updated_at = datetime('now')
          WHERE id IN (${part.map(() => "?").join(",")}) AND ${editable}
        `).bind(bootId, ...part));
      }
    }
    for (const h of hold) {
      const list = ids(h.item_ids);
      if (!list.length) continue;
      const note = `${AUTO_NOTE}: ${String(h.reason || "nem dönthető el").slice(0, 120)}`;
      for (const part of inChunks(list)) {
        stmts.push(db.prepare(`
          UPDATE feed_items SET match_status = 'review', match_method = 'manual', match_score = NULL, boot_id = NULL,
            skip_reason = ?, updated_at = datetime('now')
          WHERE id IN (${part.map(() => "?").join(",")}) AND ${editable}
        `).bind(note, ...part));
      }
    }
    const all = [...assign.flatMap((a) => ids(a.item_ids)), ...hold.flatMap((h) => ids(h.item_ids))];
    for (const part of inChunks(all)) {
      const { results: parts } = await db.prepare(`SELECT DISTINCT partner_id FROM feed_items WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all();
      parts.forEach((p) => touched.add(p.partner_id));
    }
    const res = stmts.length ? await db.batch(stmts) : [];
    const changed = res.reduce((n, r) => n + (r.meta?.changes || 0), 0);
    return c.json({ ok: true, changed, partner_ids: [...touched] });
  });

  // Több ellenőrzésre váró tétel párosítása ugyanahhoz a modellhez (kézi döntésként).
  // resync: false esetén az ajánlatok újraszámolását a hívó végzi a végén
  // (sok csoportnál webshoponként egyszer, a /api/admin/import/resync végponttal).
  app.post("/api/admin/import/bulk-decide", requireAdmin, async (c) => {
    const b = await body(c);
    const ids = Array.isArray(b?.item_ids) ? b.item_ids.map(Number).filter(Number.isInteger).slice(0, 200) : [];
    const bootId = Number(b?.boot_id);
    if (!ids.length || !Number.isInteger(bootId)) return c.json({ error: "Hiányzó tételek vagy modell." }, 400);
    const db = c.env.DB;
    const boot = await db.prepare("SELECT id FROM boots WHERE id = ?").bind(bootId).first();
    if (!boot) return c.json({ error: "Nincs ilyen modell." }, 404);
    // A D1 egy lekérdezésben legfeljebb 100 paramétert enged: részletekben
    const affected = new Set();
    const stmts = [];
    for (const part of inChunks(ids)) {
      const marks = part.map(() => "?").join(",");
      const { results } = await db.prepare(
        `SELECT DISTINCT partner_id FROM feed_items WHERE id IN (${marks}) AND match_status IN ('review', 'unmatched')`
      ).bind(...part).all();
      results.forEach((r) => affected.add(r.partner_id));
      stmts.push(db.prepare(`
        UPDATE feed_items SET match_status = 'matched', match_method = 'manual', match_score = 1, boot_id = ?,
          skip_reason = NULL, updated_at = datetime('now')
        WHERE id IN (${marks}) AND match_status IN ('review', 'unmatched')
      `).bind(bootId, ...part));
    }
    const res = await db.batch(stmts);
    const partnersAffected = [...affected];
    if (b?.resync !== false) for (const p of partnersAffected) await resyncPartner(db, p);
    return c.json({ ok: true, updated: res.reduce((n, r) => n + (r.meta?.changes || 0), 0), partner_ids: partnersAffected });
  });

  // ---------- Katalógus: modellcsaládok az „új modell” űrlaphoz ----------
  app.get("/api/admin/catalog/lines", requireAdmin, async (c) => {
    return c.json(await loadLines(c.env.DB));
  });

  // Javaslat egy feedtételből
  app.get("/api/admin/import/items/:id/suggest-boot", requireAdmin, async (c) => {
    const item = await c.env.DB.prepare("SELECT id, title, attrs_json FROM feed_items WHERE id = ?").bind(c.req.param("id")).first();
    if (!item) return c.json({ error: "Nincs ilyen feedtétel." }, 404);
    const lines = await loadLines(c.env.DB);
    const attrs = safeParse(item.attrs_json);
    const fresh = extractAttributes({ title: item.title, brand: attrs.brand, tier_hint: attrs.tier_hint, surface_hint: attrs.surface_hint });
    return c.json({
      suggestion: suggestBoot(item, { ...fresh, brand: fresh.brand || attrs.brand || null }, lines),
      lines,
    });
  });

  // Új katalógusmodell (szükség esetén új modellcsalád) a tételből, és a tétel párosítása vele
  app.post("/api/admin/import/items/:id/new-boot", requireAdmin, async (c) => {
    const db = c.env.DB;
    const item = await db.prepare("SELECT * FROM feed_items WHERE id = ?").bind(c.req.param("id")).first();
    if (!item) return c.json({ error: "Nincs ilyen feedtétel." }, 404);
    const v = validateNewBoot(await body(c));
    if (v.error) return c.json({ error: v.error }, 400);
    const d = v.data;

    // Modellcsalád: meglévő vagy új
    let lineId = d.line_id;
    if (lineId) {
      const line = await db.prepare("SELECT id FROM model_lines WHERE id = ?").bind(lineId).first();
      if (!line) return c.json({ error: "Nincs ilyen modellcsalád." }, 400);
    } else {
      const brand = await db.prepare("SELECT id FROM brands WHERE slug = ?").bind(d.brand_slug).first();
      if (!brand) return c.json({ error: "Ismeretlen márka. Új márkát a katalógusba csak migrációval lehet felvenni." }, 400);
      const lineSlug = slugify(d.new_line_name);
      const existing = await db.prepare("SELECT id FROM model_lines WHERE brand_id = ? AND slug = ?").bind(brand.id, lineSlug).first();
      lineId = existing?.id ?? (await db.prepare(`
        INSERT INTO model_lines (brand_id, slug, name) VALUES (?, ?, ?) RETURNING id
      `).bind(brand.id, lineSlug, d.new_line_name).first()).id;
    }

    // Egyedi URL-név
    let slug = d.slug;
    for (let i = 2; await db.prepare("SELECT 1 FROM boots WHERE slug = ?").bind(slug).first(); i++) {
      if (i > 20) return c.json({ error: "Ilyen URL-nevű modell már van." }, 409);
      slug = `${d.slug}-${i}`;
    }

    const boot = await db.prepare(`
      INSERT INTO boots (line_id, slug, name, tagline, tier, surface, play_style, weight_grams, width_fit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, slug
    `).bind(lineId, slug, d.name, d.tagline, d.tier, d.surface, d.play_style, d.weight_grams, d.width_fit).first();

    const stmts = [db.prepare(`
      UPDATE feed_items SET match_status = 'matched', match_method = 'manual', match_score = 1,
        boot_id = ?, skip_reason = NULL, updated_at = datetime('now') WHERE id = ?
    `).bind(boot.id, item.id)];
    if (item.gtin) {
      stmts.push(db.prepare(`
        INSERT INTO boot_gtins (gtin, boot_id, source) VALUES (?, ?, 'manual')
        ON CONFLICT (gtin) DO UPDATE SET boot_id = excluded.boot_id, source = 'manual'
      `).bind(item.gtin, boot.id));
    }
    await db.batch(stmts);
    const sync = await resyncPartner(db, item.partner_id);
    return c.json({ ok: true, boot_id: boot.id, slug: boot.slug, line_id: lineId, offers: sync?.stats ?? null }, 201);
  });

  // ---------- Napló ----------
  app.get("/api/admin/import/runs", requireAdmin, async (c) => {
    const limit = Math.min(Number(c.req.query("limit")) || 20, 100);
    const { results } = await c.env.DB.prepare(`
      SELECT r.*, p.name AS partner_name, f.label AS feed_label
      FROM import_runs r
      JOIN partners p ON p.id = r.partner_id
      LEFT JOIN partner_feeds f ON f.id = r.feed_id
      ORDER BY r.id DESC LIMIT ?
    `).bind(limit).all();
    return c.json(results.map((r) => parseJsonField(r, "messages_json", [])));
  });

  // ---------- Feedtételek és kézi ellenőrzés ----------
  app.get("/api/admin/import/items", requireAdmin, async (c) => {
    const status = c.req.query("status") || "review";
    if (!STATUSES.includes(status)) return c.json({ error: "Érvénytelen állapot." }, 400);
    const partner = c.req.query("partner_id");
    const { results } = await c.env.DB.prepare(`
      SELECT i.id, i.partner_id, p.name AS partner_name, i.external_id, i.title, i.gtin, i.price_huf,
             i.sale_price_huf, i.in_stock, i.product_url, i.eu_size, i.colors, i.attrs_json,
             i.match_status, i.match_method, i.match_score, i.boot_id, b.name AS boot_name,
             i.suggestions_json, i.skip_reason, i.updated_at, i.image_url
      FROM feed_items i
      JOIN partners p ON p.id = i.partner_id
      LEFT JOIN boots b ON b.id = i.boot_id
      WHERE i.match_status = ? AND (? IS NULL OR i.partner_id = ?)
      ORDER BY i.updated_at DESC, i.id DESC
      LIMIT 300
    `).bind(status, partner ?? null, partner ?? null).all();
    return c.json(results.map((r) => parseJsonField(parseJsonField(r, "attrs_json", {}), "suggestions_json", [])));
  });

  app.get("/api/admin/import/summary", requireAdmin, async (c) => {
    const { results } = await c.env.DB.prepare(`
      SELECT match_status AS status, COALESCE(match_method, '-') AS method, COUNT(*) AS n
      FROM feed_items GROUP BY match_status, match_method
    `).all();
    return c.json(results);
  });

  // Döntés: { action: "match", boot_id } | { action: "ignore" } | { action: "reset" }
  app.post("/api/admin/import/items/:id", requireAdmin, async (c) => {
    const item = await c.env.DB.prepare("SELECT * FROM feed_items WHERE id = ?").bind(c.req.param("id")).first();
    if (!item) return c.json({ error: "Nincs ilyen feedtétel." }, 404);
    const b = await body(c);
    const db = c.env.DB;
    const stmts = [];

    if (b?.action === "match") {
      const boot = await db.prepare("SELECT id FROM boots WHERE id = ?").bind(Number(b.boot_id)).first();
      if (!boot) return c.json({ error: "Nincs ilyen katalógustétel." }, 400);
      stmts.push(db.prepare(`
        UPDATE feed_items SET match_status = 'matched', match_method = 'manual', match_score = 1,
          boot_id = ?, skip_reason = NULL, updated_at = datetime('now') WHERE id = ?
      `).bind(boot.id, item.id));
      if (item.gtin) {
        stmts.push(db.prepare(`
          INSERT INTO boot_gtins (gtin, boot_id, source) VALUES (?, ?, 'manual')
          ON CONFLICT (gtin) DO UPDATE SET boot_id = excluded.boot_id, source = 'manual'
        `).bind(item.gtin, boot.id));
      }
    } else if (b?.action === "ignore") {
      stmts.push(db.prepare(`
        UPDATE feed_items SET match_status = 'ignored', match_method = 'manual', boot_id = NULL,
          updated_at = datetime('now') WHERE id = ?
      `).bind(item.id));
    } else if (b?.action === "reset") {
      // A következő import újra automatikusan párosítja.
      stmts.push(db.prepare(`
        UPDATE feed_items SET match_status = 'review', match_method = NULL, updated_at = datetime('now') WHERE id = ?
      `).bind(item.id));
    } else {
      return c.json({ error: "Ismeretlen művelet." }, 400);
    }

    await db.batch(stmts);
    const sync = await resyncPartner(db, item.partner_id);
    return c.json({ ok: true, offers: sync?.stats ?? null });
  });
}

function safeParse(s) {
  try { return JSON.parse(s || "{}"); } catch { return {}; }
}

// Azonos kulcsú modellek csoportjai (a legrégebbi marad meg)
async function findDuplicates(db) {
  const { results } = await db.prepare(`
    SELECT b.id, b.slug, b.name, b.tier, b.surface, ml.name AS line_name, br.slug AS brand_slug,
           (SELECT COUNT(*) FROM feed_items fi WHERE fi.boot_id = b.id) AS items
    FROM boots b JOIN model_lines ml ON ml.id = b.line_id JOIN brands br ON br.id = ml.brand_id
    ORDER BY b.id
  `).all();
  const map = new Map();
  for (const b of results) {
    const key = catalogKey({ brand: b.brand_slug, line: b.line_name, tier: b.tier, surface: b.surface, name: b.name });
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(b);
  }
  // A legtisztább nevű (különkiadás és generáció nélküli) modell marad; egyezésnél
  // amelyikhez több tétel tartozik, majd a régebbi.
  return [...map.values()].filter((g) => g.length > 1).map((g) => {
    const sorted = [...g].sort((a, b) => nameNoise(a.name) - nameNoise(b.name) || b.items - a.items || a.id - b.id);
    return { keep: sorted[0], duplicates: sorted.slice(1) };
  });
}

// Márkák és modellcsaládok, a családok alapértékeivel (stílus, szélesség, tömeg)
async function loadLines(db) {
  const [{ results: lines }, { results: boots }] = await Promise.all([
    db.prepare(`
      SELECT ml.id, ml.slug, ml.name, br.slug AS brand_slug, br.name AS brand_name
      FROM model_lines ml JOIN brands br ON br.id = ml.brand_id
      ORDER BY br.id, ml.name
    `).all(),
    db.prepare("SELECT line_id, tier, play_style, width_fit, weight_grams FROM boots").all(),
  ]);
  return lines.map((l) => ({ ...l, defaults: lineDefaults(boots.filter((b) => b.line_id === l.id)) }));
}

function validateFeed(b, allowPrivate) {
  if (!b) return { error: "Érvénytelen kérés." };
  const partner_id = Number(b.partner_id);
  if (!Number.isInteger(partner_id)) return { error: "Válassz partnert." };
  const label = String(b.label || "").trim().slice(0, 120);
  if (!label) return { error: "Adj nevet a forrásnak." };
  const kind = b.kind;
  if (![...KINDS, "auto"].includes(kind)) return { error: "Ismeretlen forrástípus." };
  const url = b.url ? String(b.url).trim() : null;
  if (url) {
    const bad = checkUrl(url, { allowPrivate });
    if (bad) return { error: bad };
  }
  const settings = b.settings && typeof b.settings === "object" ? b.settings : {};
  if (kind === "product_pages") {
    const urls = Array.isArray(settings.urls) ? settings.urls.map(String) : [];
    for (const u of urls) {
      const bad = checkUrl(u, { allowPrivate });
      if (bad) return { error: `${u}: ${bad}` };
    }
  }
  return {
    partner_id, label, kind, url,
    settings_json: JSON.stringify(settings).slice(0, 20000),
    is_active: b.is_active === false || b.is_active === 0 ? 0 : 1,
  };
}
