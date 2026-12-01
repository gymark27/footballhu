// ============================================================
// Használtcipő-hirdetések – API-végpontok
// worker/listings-routes.js
//
// Nyilvános:   GET  /api/listings              jóváhagyott hirdetések, szűrőkkel
//              GET  /api/listings/:id          részletek (elérhetőség nélkül)
//              GET  /api/listing-images/:id    kép
// Bejelentkezve: GET  /api/listings/:id/contact elérhetőségek
//              POST /api/listings              új hirdetés (moderálásra vár)
//              POST /api/listings/:id/images   kép feltöltése (nyers törzs)
//              DELETE /api/listings/:id/images/:imageId
//              GET  /api/listings/mine
//              POST /api/listings/:id/sold     eladottnak jelölés
//              DELETE /api/listings/:id
// Admin:       GET  /api/admin/listings, PATCH /api/admin/listings/:id
// ============================================================

import {
  validateListing, sniffImageType, imageStore, canSeeListing,
  LISTING_TRANSITIONS, MAX_IMAGES, MAX_IMAGE_BYTES, IMAGE_TYPES,
} from "./listings.js";

const PUBLIC_COLS = `
  l.id, l.boot_id, l.user_id, l.status, l.eu_size, l.condition_txt, l.price_huf, l.location,
  COALESCE(l.description, l.note) AS description, COALESCE(l.seller_name, u.display_name) AS seller_name,
  l.vinted_url, l.preferred_contact, l.created_at,
  b.name AS boot_name, b.slug AS boot_slug, b.tier, b.surface, br.slug AS brand_slug, br.name AS brand_name,
  (SELECT li.id FROM listing_images li WHERE li.listing_id = l.id ORDER BY li.sort_order, li.id LIMIT 1) AS image_id,
  (SELECT COUNT(*) FROM listing_images li WHERE li.listing_id = l.id) AS image_count`;

const FROM = `
  FROM listings l
  JOIN boots b        ON b.id = l.boot_id
  JOIN model_lines ml ON ml.id = b.line_id
  JOIN brands br      ON br.id = ml.brand_id
  JOIN users u        ON u.id = l.user_id`;

function idParam(c, name = "id") {
  const n = Number(c.req.param(name));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function registerListingRoutes(app, { requireAuth, requireAdmin, formatPrice }) {
  const withPrice = (l) => ({ ...l, price_formatted: formatPrice(l.price_huf) });

  // ---------- Lista ----------
  app.get("/api/listings", async (c) => {
    const { brand, size, max_price, sort } = c.req.query();
    const where = ["l.status = 'approved'"];
    const params = [];
    if (brand) { where.push("br.slug = ?"); params.push(brand); }
    if (size) { where.push("l.eu_size = ?"); params.push(String(size).replace(".", ",")); }
    if (max_price && Number(max_price) > 0) { where.push("l.price_huf <= ?"); params.push(Number(max_price)); }
    const order = sort === "price_asc" ? "l.price_huf ASC" : sort === "price_desc" ? "l.price_huf DESC" : "l.created_at DESC";

    const { results } = await c.env.DB.prepare(
      `SELECT ${PUBLIC_COLS} ${FROM} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT 200`
    ).bind(...params).all();
    return c.json(results.map((row) => {
      const l = { ...row };
      delete l.user_id; // a nyilvános listában nem kell
      return withPrice(l);
    }));
  });

  // ---------- Saját hirdetések (a :id útvonal előtt kell lennie) ----------
  app.get("/api/listings/mine", requireAuth, async (c) => {
    const user = c.get("user");
    const { results } = await c.env.DB.prepare(
      `SELECT ${PUBLIC_COLS} ${FROM} WHERE l.user_id = ? ORDER BY l.created_at DESC`
    ).bind(user.id).all();
    return c.json(results.map(withPrice));
  });

  // ---------- Részletek ----------
  app.get("/api/listings/:id", async (c) => {
    const id = idParam(c);
    if (!id) return c.json({ error: "Nincs ilyen hirdetés." }, 404);
    const user = c.get("user");
    const l = await c.env.DB.prepare(`SELECT ${PUBLIC_COLS} ${FROM} WHERE l.id = ?`).bind(id).first();
    if (!l || !canSeeListing(l, user)) return c.json({ error: "Nincs ilyen hirdetés." }, 404);

    const { results: images } = await c.env.DB.prepare(
      "SELECT id FROM listing_images WHERE listing_id = ? ORDER BY sort_order, id"
    ).bind(id).all();
    const isOwner = Boolean(user && user.id === l.user_id);
    const { user_id: _u, ...rest } = l;
    return c.json({ ...withPrice(rest), images: images.map((i) => i.id), is_owner: isOwner });
  });

  // ---------- Elérhetőség: csak bejelentkezve ----------
  app.get("/api/listings/:id/contact", requireAuth, async (c) => {
    const id = idParam(c);
    const user = c.get("user");
    const l = await c.env.DB.prepare(`
      SELECT l.user_id, l.status, COALESCE(l.seller_name, u.display_name) AS seller_name,
             l.contact_phone, l.contact_email, l.contact_social, l.preferred_contact
      FROM listings l JOIN users u ON u.id = l.user_id WHERE l.id = ?
    `).bind(id).first();
    if (!l || !canSeeListing(l, user) || l.status === "sold" && user.id !== l.user_id && user.role !== "admin") {
      return c.json({ error: "Ehhez a hirdetéshez nem érhető el elérhetőség." }, 404);
    }
    const { user_id: _u, status: _s, ...contact } = l;
    c.header("Cache-Control", "private, no-store");
    return c.json(contact);
  });

  // ---------- Új hirdetés ----------
  app.post("/api/listings", requireAuth, async (c) => {
    const user = c.get("user");
    const v = validateListing(await c.req.json());
    if (!v.ok) return c.json({ error: v.error }, 400);
    const d = v.data;

    const boot = await c.env.DB.prepare("SELECT id FROM boots WHERE id = ?").bind(d.boot_id).first();
    if (!boot) return c.json({ error: "Nincs ilyen modell a katalógusban." }, 400);

    const open = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM listings WHERE user_id = ? AND status IN ('pending','approved')"
    ).bind(user.id).first();
    if ((open?.n ?? 0) >= 20) return c.json({ error: "Egyszerre legfeljebb 20 aktív hirdetésed lehet." }, 429);

    const listing = await c.env.DB.prepare(`
      INSERT INTO listings (boot_id, user_id, eu_size, condition_txt, price_huf, location, description,
                            seller_name, contact_phone, contact_email, contact_social, preferred_contact,
                            vinted_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      RETURNING id, status
    `).bind(d.boot_id, user.id, d.eu_size, d.condition_txt, d.price_huf, d.location, d.description,
      d.seller_name, d.contact_phone, d.contact_email, d.contact_social, d.preferred_contact, d.vinted_url).first();

    return c.json({ listing }, 201);
  });

  // ---------- Kép feltöltése (nyers törzs, Content-Type: image/…) ----------
  app.post("/api/listings/:id/images", requireAuth, async (c) => {
    const id = idParam(c);
    const user = c.get("user");
    const store = imageStore(c.env);
    if (!store) return c.json({ error: "A képfeltöltés nincs beállítva a szerveren (IMAGES tároló)." }, 503);

    const l = await c.env.DB.prepare("SELECT user_id, status FROM listings WHERE id = ?").bind(id).first();
    if (!l || l.user_id !== user.id) return c.json({ error: "Nincs ilyen hirdetésed." }, 404);
    if (l.status !== "pending") return c.json({ error: "Képet csak moderálás előtt lehet feltölteni." }, 409);

    const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM listing_images WHERE listing_id = ?").bind(id).first();
    if ((count?.n ?? 0) >= MAX_IMAGES) return c.json({ error: `Legfeljebb ${MAX_IMAGES} kép tölthető fel.` }, 409);

    const declared = (c.req.header("content-type") || "").split(";")[0].trim();
    if (!IMAGE_TYPES.includes(declared)) return c.json({ error: "Csak JPEG, PNG vagy WebP kép tölthető fel." }, 415);
    const len = Number(c.req.header("content-length") || 0);
    if (len > MAX_IMAGE_BYTES) return c.json({ error: "A kép legfeljebb 2 MB lehet." }, 413);

    const buf = await c.req.arrayBuffer();
    if (!buf.byteLength) return c.json({ error: "Üres kép." }, 400);
    if (buf.byteLength > MAX_IMAGE_BYTES) return c.json({ error: "A kép legfeljebb 2 MB lehet." }, 413);
    const type = sniffImageType(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)));
    if (!type) return c.json({ error: "A fájl nem érvényes kép." }, 415);

    const key = `listings/${id}/${crypto.randomUUID()}`;
    await store.put(key, buf, type);
    const row = await c.env.DB.prepare(`
      INSERT INTO listing_images (listing_id, r2_key, sort_order, content_type, bytes, created_at)
      VALUES (?, ?, ?, ?, ?, datetime('now')) RETURNING id
    `).bind(id, key, count?.n ?? 0, type, buf.byteLength).first();

    return c.json({ id: row.id }, 201);
  });

  app.delete("/api/listings/:id/images/:imageId", requireAuth, async (c) => {
    const user = c.get("user");
    const img = await c.env.DB.prepare(`
      SELECT li.id, li.r2_key, l.user_id FROM listing_images li JOIN listings l ON l.id = li.listing_id
      WHERE li.id = ? AND li.listing_id = ?
    `).bind(idParam(c, "imageId"), idParam(c)).first();
    if (!img || (img.user_id !== user.id && user.role !== "admin")) return c.json({ error: "Nincs ilyen kép." }, 404);
    await c.env.DB.prepare("DELETE FROM listing_images WHERE id = ?").bind(img.id).run();
    await imageStore(c.env)?.delete(img.r2_key).catch(() => {});
    return c.json({ ok: true });
  });

  // ---------- Kép kiszolgálása ----------
  app.get("/api/listing-images/:id", async (c) => {
    const img = await c.env.DB.prepare(`
      SELECT li.r2_key, li.content_type, l.status, l.user_id
      FROM listing_images li JOIN listings l ON l.id = li.listing_id WHERE li.id = ?
    `).bind(idParam(c)).first();
    if (!img || !canSeeListing(img, c.get("user"))) return c.json({ error: "Nincs ilyen kép." }, 404);

    const obj = await imageStore(c.env)?.get(img.r2_key);
    if (!obj) return c.json({ error: "Nincs ilyen kép." }, 404);
    const isPublic = img.status === "approved" || img.status === "sold";
    return new Response(obj.body, {
      headers: {
        "Content-Type": obj.type || img.content_type || "application/octet-stream",
        "Cache-Control": isPublic ? "public, max-age=86400" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  // ---------- Eladottnak jelölés (a feladó) ----------
  app.post("/api/listings/:id/sold", requireAuth, async (c) => {
    const user = c.get("user");
    const { meta } = await c.env.DB.prepare(`
      UPDATE listings SET status = 'sold', updated_at = datetime('now')
      WHERE id = ? AND user_id = ? AND status = 'approved'
    `).bind(idParam(c), user.id).run();
    if (!meta.changes) return c.json({ error: "Csak saját, megjelenő hirdetést jelölhetsz eladottnak." }, 409);
    return c.json({ ok: true });
  });

  // ---------- Törlés (feladó vagy admin) – a képekkel együtt ----------
  app.delete("/api/listings/:id", requireAuth, async (c) => {
    const user = c.get("user");
    const id = idParam(c);
    const l = await c.env.DB.prepare("SELECT user_id FROM listings WHERE id = ?").bind(id).first();
    if (!l || (l.user_id !== user.id && user.role !== "admin")) {
      return c.json({ error: "Nem található, vagy nincs jogosultságod." }, 404);
    }
    const { results: imgs } = await c.env.DB.prepare("SELECT r2_key FROM listing_images WHERE listing_id = ?").bind(id).all();
    await c.env.DB.prepare("DELETE FROM listings WHERE id = ?").bind(id).run();
    const store = imageStore(c.env);
    if (store) await Promise.all(imgs.map((i) => store.delete(i.r2_key).catch(() => {})));
    return c.json({ ok: true });
  });

  // ---------- Moderáció (admin) ----------
  app.get("/api/admin/listings", requireAdmin, async (c) => {
    const status = c.req.query("status") || "pending";
    if (!LISTING_TRANSITIONS[status]) return c.json({ error: "Érvénytelen státusz." }, 400);
    const { results } = await c.env.DB.prepare(`
      SELECT ${PUBLIC_COLS}, l.contact_phone, l.contact_email, l.contact_social, u.email,
             u.display_name AS account_name,
             (SELECT group_concat(li.id) FROM listing_images li WHERE li.listing_id = l.id) AS image_ids
      ${FROM} WHERE l.status = ? ORDER BY l.created_at ASC
    `).bind(status).all();
    return c.json(results.map((l) => withPrice({
      ...l,
      images: l.image_ids ? String(l.image_ids).split(",").map(Number) : [],
    })));
  });

  app.patch("/api/admin/listings/:id", requireAdmin, async (c) => {
    const { status } = await c.req.json();
    if (!LISTING_TRANSITIONS[status]) return c.json({ error: "Érvénytelen státusz." }, 400);

    const current = await c.env.DB.prepare("SELECT status FROM listings WHERE id = ?").bind(idParam(c)).first();
    if (!current) return c.json({ error: "Nincs ilyen hirdetés." }, 404);
    if (!LISTING_TRANSITIONS[current.status].includes(status)) {
      return c.json({ error: `Ez az állapotváltás nem engedélyezett (${current.status} → ${status}).` }, 409);
    }
    await c.env.DB.prepare(
      "UPDATE listings SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
    ).bind(status, idParam(c), current.status).run();
    return c.json({ ok: true, from: current.status, to: status });
  });
}
