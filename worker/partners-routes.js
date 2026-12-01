// ============================================================
// Partnerek (webshopok) kezelése – adminisztrátori végpontok
// worker/partners-routes.js
//
// A nyilvános oldalak csak az aktív (is_active = 1) partnerek
// ajánlatait mutatják; a kapcsolóval egy webshop adatai egy
// mozdulattal elrejthetők (például ha a webshop kéri).
// ============================================================

import { checkUrl } from "./feed/fetcher.js";
import { slugify } from "./feed/catalog.js";

export const DATA_SOURCES = ["feed", "public_pages", "manual"];

async function body(c) {
  try { return await c.req.json(); } catch { return null; }
}

export function validatePartner(b, { partial = false } = {}) {
  if (!b || typeof b !== "object") return { error: "Érvénytelen kérés." };
  const out = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 80) return { error: "A webshop neve 2–80 karakter legyen." };
    out.name = name;
  }
  if (!partial || b.website_url !== undefined) {
    const url = String(b.website_url || "").trim();
    if (url) {
      const bad = checkUrl(url);
      if (bad) return { error: `Webcím: ${bad}` };
      out.website_url = url.replace(/\/+$/, "");
    } else {
      out.website_url = null;
    }
  }
  if (b.affiliate_base_url !== undefined) {
    const tpl = String(b.affiliate_base_url || "").trim();
    if (tpl && (!/^https?:\/\//i.test(tpl) || !tpl.includes("{url}"))) {
      return { error: "A partnerhivatkozás-sablon http(s) cím legyen, benne a {url} jelölővel." };
    }
    out.affiliate_base_url = tpl || null;
  }
  if (b.data_source !== undefined) {
    if (!DATA_SOURCES.includes(b.data_source)) return { error: "Ismeretlen adatforrás." };
    out.data_source = b.data_source;
  } else if (!partial) {
    out.data_source = "public_pages";
  }
  if (!partial && b.slug !== undefined && b.slug !== null && b.slug !== "") {
    const slug = slugify(b.slug);
    if (slug.length < 2 || slug.length > 60) return { error: "Az URL-név 2–60 karakter legyen (betű, szám, kötőjel)." };
    out.slug = slug;
  }
  if (b.is_active !== undefined) out.is_active = b.is_active === true || b.is_active === 1 ? 1 : 0;
  else if (!partial) out.is_active = 1;
  return { ok: true, data: out };
}

export function registerPartnerRoutes(app, { requireAdmin }) {
  app.get("/api/admin/partners", requireAdmin, async (c) => {
    const { results } = await c.env.DB.prepare(`
      SELECT p.id, p.slug, p.name, p.website_url, p.affiliate_base_url, p.is_active, p.is_demo,
             p.data_source, p.created_at, p.updated_at,
             (SELECT COUNT(*) FROM offers o WHERE o.partner_id = p.id AND o.is_current = 1) AS current_offers,
             (SELECT COUNT(*) FROM feed_items i WHERE i.partner_id = p.id) AS feed_items,
             (SELECT COUNT(*) FROM feed_items i WHERE i.partner_id = p.id AND i.match_status = 'matched') AS matched_items,
             (SELECT MAX(r.started_at) FROM import_runs r WHERE r.partner_id = p.id) AS last_import_at
      FROM partners p
      ORDER BY p.is_demo, p.name
    `).all();
    return c.json(results.map((p) => ({ ...p, is_active: Boolean(p.is_active), is_demo: Boolean(p.is_demo) })));
  });

  app.post("/api/admin/partners", requireAdmin, async (c) => {
    const v = validatePartner(await body(c));
    if (v.error) return c.json({ error: v.error }, 400);
    const d = v.data;
    let slug;
    if (d.slug) {
      // Megadott URL-név (a gyűjtő CSV-jének fájlneve): ütközésnél hiba, nem számozunk
      if (await c.env.DB.prepare("SELECT 1 FROM partners WHERE slug = ?").bind(d.slug).first()) {
        return c.json({ error: `Már van „${d.slug}” URL-nevű webshop.` }, 409);
      }
      slug = d.slug;
    } else {
      const base = slugify(d.name) || "webshop";
      slug = base;
      for (let i = 2; await c.env.DB.prepare("SELECT 1 FROM partners WHERE slug = ?").bind(slug).first(); i++) {
        if (i > 20) return c.json({ error: "Ilyen nevű webshop már van." }, 409);
        slug = `${base}-${i}`;
      }
    }
    const row = await c.env.DB.prepare(`
      INSERT INTO partners (slug, name, website_url, affiliate_base_url, feed_format, is_active, is_demo, data_source, updated_at)
      VALUES (?, ?, ?, ?, 'manual', ?, 0, ?, datetime('now')) RETURNING id, slug
    `).bind(slug, d.name, d.website_url, d.affiliate_base_url ?? null, d.is_active, d.data_source).first();
    return c.json(row, 201);
  });

  app.patch("/api/admin/partners/:id", requireAdmin, async (c) => {
    const current = await c.env.DB.prepare("SELECT * FROM partners WHERE id = ?").bind(c.req.param("id")).first();
    if (!current) return c.json({ error: "Nincs ilyen webshop." }, 404);
    const v = validatePartner(await body(c), { partial: true });
    if (v.error) return c.json({ error: v.error }, 400);
    const d = v.data;
    // A demópartner adatforrása nem írható át (a jelző a tesztekhez kell).
    if (current.is_demo) delete d.data_source;
    const fields = Object.keys(d);
    if (!fields.length) return c.json({ error: "Nincs mit módosítani." }, 400);
    await c.env.DB.prepare(`
      UPDATE partners SET ${fields.map((f) => `${f} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?
    `).bind(...fields.map((f) => d[f]), current.id).run();
    return c.json({ ok: true });
  });
}
