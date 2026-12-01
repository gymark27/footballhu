// ============================================================
// FootballHu - API (Cloudflare Worker + Hono)
// worker/index.js
// ============================================================

import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";

import {
  hashPassword,
  verifyPassword,
  signToken,
  buildAuthCookie,
  buildLogoutCookie,
  attachUser,
  requireAuth,
  requireAdmin,
} from "./auth.js";
import { validateAnswers, recommend, summarizeSessions } from "./bootsfinder.js";
import { rerankWithFallback, mergeAiPicks, AI_CANDIDATES, DEFAULT_DAILY_LIMIT } from "./finder-ai.js";
import { registerImportRoutes } from "./feed/routes.js";
import { runAllFeeds } from "./feed/importer.js";
import { buildOutboundUrl, isBot, normalizeSource, summarizeClicks } from "./outbound.js";
import { registerListingRoutes } from "./listings-routes.js";
import { isEuSize } from "./listings.js";
import { generationOf } from "./feed/normalize.js";
import { modelKeyWords } from "./feed/catalog.js";
import { groupVariants } from "./variants.js";
import {
  validateRegistration, validateLogin, loginBlocked, recordFailedLogin, clearFailedLogins,
} from "./credentials.js";

// „Népszerű”: a kézzel jelölt modellek, és amit legalább ennyi webshop árul
const TOP_MIN_SHOPS = 3;

// „Újdonság”: a kézzel jelölt modellek, és minden modellsor legújabb generációja
// (például Mercurial Vapor 17 a 16 mellett) – csak ahol több generáció is kapható.
function newestGenerations(rows) {
  const fam = new Map();
  const info = rows.map((r) => {
    const gen = generationOf(r.name, r.brand_slug);
    const key = `${r.brand_slug}|${r.line_name}|${modelKeyWords(r.name, r.line_name).join(" ")}`;
    if (gen) {
      const f = fam.get(key) || new Set();
      f.add(gen);
      fam.set(key, f);
    }
    return { gen, key };
  });
  return rows.filter((r, i) => {
    if (r.is_new) return true;
    const { gen, key } = info[i];
    const gens = fam.get(key);
    return gen && gens && gens.size > 1 && gen === Math.max(...gens);
  });
}
import { registerPartnerRoutes } from "./partners-routes.js";
import { searchWords, SEARCH_SQL, SEARCH_MIN, SEARCH_MAX } from "./search.js";

const app = new Hono();

// ---------- CORS: csak a saját felületeink kérhetnek bejelentkezett adatot ----------
// Élesben a felület és az API ugyanazon a címen fut, így a CORS-ra csak a
// fejlesztői (Vite) szervernél és egy esetleges másik saját domainnél van szükség.
// Az ALLOWED_ORIGINS környezeti változóval (vesszővel elválasztva) felülírható.
export const DEFAULT_ORIGINS = [
  "https://footballhu.com",
  "https://www.footballhu.com",
  "https://footballhu-demo.gyarmati-mark0927.workers.dev",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

export function allowedOrigins(env) {
  const list = env?.ALLOWED_ORIGINS
    ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ORIGINS;
  return new Set(list);
}

app.use("/api/*", cors({
  origin: (origin, c) => (allowedOrigins(c.env).has(origin) ? origin : null),
  credentials: true,
}));
app.use("/api/*", attachUser);

// Biztonsági fejlécek minden API-válaszon; zárt tesztidőszak: a keresők se indexeljék
// (az X-Robots-Tag élesítéskor törölhető).
const API_HEADERS = {
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};
app.use("/api/*", async (c, next) => {
  await next();
  for (const [k, v] of Object.entries(API_HEADERS)) {
    try { c.res.headers.set(k, v); } catch { /* nem módosítható fejléc (pl. átirányítás) */ }
  }
});

// ---------- Rövid gyorsítótár a nyilvános termékadatokra (skálázhatóság) ----------
// A modellista, a márkák, a termékoldal és az ártörténet mindenkinek ugyanaz, ezért a
// Cloudflare adatközpontjának gyorsítótárából (Cache API) is kiszolgálható: a válasz
// API_CACHE_SEC másodpercig (alapból 300) érvényes, utána újra az adatbázisból készül.
// Az admin és a „?all=1” kérés sosem gyorsítótárazott; a változás legfeljebb ennyi
// késéssel látszik. Indok: a teljes modellista gyorsítótár nélkül kb. 23 000 D1-sort
// olvas, az ingyenes keret napi 5 millió (docs/TERHELES.md). API_CACHE_SEC = "0" kikapcsolja (a tesztek így futnak).
const CACHEABLE = [/^\/api\/boots$/, /^\/api\/boots\/[^/]+$/, /^\/api\/boots\/[^/]+\/price-history$/, /^\/api\/brands$/];
export function cacheSeconds(env) {
  const v = Number(env?.API_CACHE_SEC ?? 300);
  return Number.isFinite(v) && v > 0 ? Math.min(v, 3600) : 0;
}
app.use("/api/*", async (c, next) => {
  const ttl = cacheSeconds(c.env);
  const url = new URL(c.req.url);
  if (!ttl || c.req.method !== "GET" || typeof caches === "undefined"
      || url.searchParams.get("all") === "1" || !CACHEABLE.some((re) => re.test(url.pathname))) {
    return next();
  }
  // A kulcs a teljes URL (a szűrőkkel), süti és Origin nélkül
  url.searchParams.sort();
  const key = new Request(url.toString(), { method: "GET" });
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) {
    c.res = new Response(hit.body, hit);
    c.res.headers.delete("Cache-Control"); // a böngésző ne tárolja (csak az adatközpont)
    c.res.headers.set("X-Cache", "HIT");
    return;
  }
  await next();
  if (c.res.status !== 200) return;
  const copy = new Response(c.res.clone().body, c.res);
  copy.headers.delete("Access-Control-Allow-Origin");
  copy.headers.delete("Access-Control-Allow-Credentials");
  copy.headers.delete("Vary");
  copy.headers.set("Cache-Control", `public, max-age=${ttl}`);
  const put = cache.put(key, copy).catch((err) => console.warn("Gyorsítótár hiba:", err?.message));
  if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(put); else await put;
  c.res.headers.set("X-Cache", "MISS");
});

// ---------- Közös hibakezelő ----------
// Váratlan hiba esetén a kliens egységes JSON-választ kap, a részletek
// (veremkiírás) csak a Worker naplójába kerülnek.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  if (err instanceof SyntaxError) return c.json({ error: "Érvénytelen kérés." }, 400); // hibás JSON-törzs
  console.error(`Váratlan hiba: ${c.req.method} ${c.req.path}`, err?.stack || err);
  return c.json({ error: "Váratlan hiba történt. Kérlek, próbáld újra később." }, 500);
});

// ------------------------------------------------------------
// Segedfuggvenyek
// ------------------------------------------------------------

function toBool(row, ...fields) {
  for (const f of fields) {
    if (f in row) row[f] = Boolean(row[f]);
  }
  return row;
}

function formatPrice(huf) {
  if (huf == null) return null;
  return huf.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " Ft";
}

function isSecure(c) {
  return new URL(c.req.url).protocol === "https:";
}

// ============================================================
// AUTENTIKACIO
// ============================================================

// ---------- Regisztracio ----------
app.post("/api/auth/register", async (c) => {
  // Típus, hossz és formátum ellenőrzése (worker/credentials.js)
  const v = validateRegistration(await c.req.json());
  if (!v.ok) return c.json({ error: v.error }, 400);
  const { email, password, display_name } = v.data;

  const existing = await c.env.DB
    .prepare("SELECT id FROM users WHERE email = ?")
    .bind(email)
    .first();

  if (existing) {
    return c.json({ error: "Ezzel az e-mail címmel már van fiók." }, 409);
  }

  const password_hash = await hashPassword(password);

  const result = await c.env.DB
    .prepare(`INSERT INTO users (email, password_hash, display_name)
              VALUES (?, ?, ?) RETURNING id, email, display_name, role`)
    .bind(email, password_hash, display_name)
    .first();

  const token = await signToken(
    { id: result.id, email: result.email, name: result.display_name, role: result.role },
    c.env.JWT_SECRET
  );

  c.header("Set-Cookie", buildAuthCookie(token, isSecure(c)));
  return c.json({ user: result }, 201);
});

// ---------- Bejelentkezes ----------
app.post("/api/auth/login", async (c) => {
  const v = validateLogin(await c.req.json());
  if (!v.ok) return c.json({ error: v.error }, 400);
  const { email, password } = v.data;

  // Jelszópróbálgatás: túl sok hibás kísérlet után ideiglenes tiltás (H-12)
  const blocked = await loginBlocked(c.env.DB, email);
  if (blocked) {
    c.header("Retry-After", String(blocked.retryAfter));
    return c.json({ error: `Túl sok sikertelen bejelentkezési kísérlet. Próbáld újra ${Math.ceil(blocked.retryAfter / 60)} perc múlva.` }, 429);
  }

  const user = await c.env.DB
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first();

  // Ugyanaz az uzenet rossz email es rossz jelszo eseten is:
  // igy nem derul ki, hogy letezik-e a fiok.
  const ok = user && (await verifyPassword(password, user.password_hash));
  if (!ok) {
    await recordFailedLogin(c.env.DB, email);
    return c.json({ error: "Hibás e-mail cím vagy jelszó." }, 401);
  }
  await clearFailedLogins(c.env.DB, email);

  const token = await signToken(
    { id: user.id, email: user.email, name: user.display_name, role: user.role },
    c.env.JWT_SECRET
  );

  c.header("Set-Cookie", buildAuthCookie(token, isSecure(c)));
  return c.json({
    user: { id: user.id, email: user.email, display_name: user.display_name, role: user.role },
  });
});

// ---------- Kijelentkezes ----------
app.post("/api/auth/logout", (c) => {
  c.header("Set-Cookie", buildLogoutCookie(isSecure(c)));
  return c.json({ ok: true });
});

// ---------- Ki vagyok? ----------
app.get("/api/auth/me", (c) => {
  const user = c.get("user");
  if (!user) return c.json({ user: null });
  return c.json({ user });
});

// ============================================================
// HASZNÁLTCIPŐ-HIRDETÉSEK (worker/listings-routes.js)
// ============================================================
registerListingRoutes(app, { requireAuth, requireAdmin, formatPrice });

// ============================================================
// TERMEKEK (nyilvanos)
// ============================================================

// Zárt bemutató: csak az a modell látszik, amelyikhez van aktív webshopajánlat
// (HIDE_EMPTY_BOOTS = "1"; a ?all=1 lekérdezés – admin, hirdetésfeladás – mindet adja).
const hideEmptyBoots = (c) => String(c.env.HIDE_EMPTY_BOOTS || "") === "1" && c.req.query("all") !== "1";
const HAS_OFFER_SQL = `EXISTS (SELECT 1 FROM offers ox JOIN partners px ON px.id = ox.partner_id
  WHERE ox.boot_id = b.id AND ox.is_current = 1 AND px.is_active = 1)`;

app.get("/api/brands", async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT br.id, br.slug, br.name, br.tagline,
           COUNT(b.id) AS boot_count
    FROM brands br
    LEFT JOIN model_lines ml ON ml.brand_id = br.id
    LEFT JOIN boots b        ON b.line_id  = ml.id ${hideEmptyBoots(c) ? `AND ${HAS_OFFER_SQL}` : ""}
    GROUP BY br.id
    ORDER BY br.id
  `).all();

  return c.json(results);
});

// ------------------------------------------------------------
// Webshopkép modellenként (zárt bemutató)
//
// A webshop termékoldalán szereplő kép címe; a képet a böngésző a
// webshop szerveréről tölti be, forrásmegjelöléssel. Csak akkor kerül
// a válaszba, ha a SHOW_SHOP_IMAGES kapcsoló "1" (wrangler.toml), és
// csak aktív webshop párosított termékéből. Nyilvános indulás előtt
// a webshop engedélye kell, vagy a kapcsolót ki kell kapcsolni.
// ------------------------------------------------------------
function shopImagesOn(env) {
  return String(env.SHOW_SHOP_IMAGES || "") === "1";
}

const SHOP_IMAGE_SQL = `(SELECT json_object('url', fi.image_url, 'source', pi.name)
     FROM feed_items fi JOIN partners pi ON pi.id = fi.partner_id
     WHERE fi.boot_id = b.id AND fi.match_status = 'matched'
       AND fi.image_url IS NOT NULL AND pi.is_active = 1
     ORDER BY fi.in_stock DESC, fi.id LIMIT 1)`;

function withShopImage(row) {
  const { shop_image_json, ...rest } = row;
  let shop_image = null;
  try {
    const v = shop_image_json ? JSON.parse(shop_image_json) : null;
    if (v?.url && /^https:\/\//i.test(v.url)) shop_image = { url: v.url, source: v.source || null };
  } catch {
    // hibás érték: nincs kép
  }
  return { ...rest, shop_image };
}

app.get("/api/boots", async (c) => {
  const { brand, tier, surface, size, style, sort, tab, q } = c.req.query();
  const images = shopImagesOn(c.env);

  const where = [];
  const params = [];

  // Szabad szavas keresés (felső sáv): minden szónak szerepelnie kell a modell nevében
  if (q !== undefined && q !== "") {
    const words = searchWords(q);
    if (!words) return c.json({ error: `A keresőszó ${SEARCH_MIN}–${SEARCH_MAX} karakter lehet.` }, 400);
    for (const w of words) { where.push(SEARCH_SQL); params.push(w); }
  }

  if (brand)   { where.push("br.slug = ?");      params.push(brand); }
  if (tier)    { where.push("b.tier = ?");       params.push(tier); }
  if (surface) { where.push("b.surface = ?");    params.push(surface); }
  if (style)   { where.push("b.play_style = ?"); params.push(style); }

  if (hideEmptyBoots(c)) where.push(HAS_OFFER_SQL);
  // tab=new: a generációs szűrés a lekérdezés után (newestGenerations)
  if (tab === "top")  where.push(`(b.is_bestseller = 1 OR (SELECT COUNT(DISTINCT o4.partner_id)
    FROM offers o4 JOIN partners p4 ON p4.id = o4.partner_id
    WHERE o4.boot_id = b.id AND o4.is_current = 1 AND p4.is_active = 1) >= ${TOP_MIN_SHOPS})`);
  if (tab === "sale") where.push(`EXISTS (SELECT 1 FROM offers o2 JOIN partners p2 ON p2.id = o2.partner_id
    WHERE o2.boot_id = b.id AND o2.is_sale = 1 AND o2.is_current = 1 AND p2.is_active = 1)`);

  if (size) {
    // Csak EU-méret (pl. 42 vagy 42,5) – minden más 400, így a LIKE-helyettesítő (%) sem jut be
    const eu = String(size).replace(".", ",");
    if (!isEuSize(eu)) return c.json({ error: "Érvénytelen méret (pl. 42 vagy 42,5)." }, 400);
    // A katalógus méretlistája, vagy egy aktív ajánlat méretei (a feedből; vesszővel elválasztott lista)
    where.push(`(EXISTS (SELECT 1 FROM boot_sizes bs WHERE bs.boot_id = b.id AND bs.eu_size IN (?, ?))
      OR EXISTS (SELECT 1 FROM offers o3 JOIN partners p3 ON p3.id = o3.partner_id
                 WHERE o3.boot_id = b.id AND o3.is_current = 1 AND p3.is_active = 1
                   AND (instr(',' || o3.sizes || ',', ',' || ? || ',') > 0
                     OR instr(',' || o3.sizes || ',', ',' || ? || ',') > 0)))`);
    const dot = eu.replace(",", ".");
    params.push(eu, dot, eu, dot);
  }

  const whereSql = where.length ? "WHERE " + where.join(" AND ") : "";

  // Alapból a népszerűbb (több webshopban kapható) modell kerül előre
  // (fehérlistás értékek; ár nélküli modell mindig a lista végére kerül)
  const orderSql =
    sort === "price_desc" ? "ORDER BY (min_price IS NULL), min_price DESC, b.name COLLATE NOCASE" :
    sort === "price_asc"  ? "ORDER BY (min_price IS NULL), min_price ASC, b.name COLLATE NOCASE" :
    sort === "name"       ? "ORDER BY b.name COLLATE NOCASE ASC, br.name" :
    sort === "name_desc"  ? "ORDER BY b.name COLLATE NOCASE DESC, br.name" :
                            "ORDER BY partner_count DESC, (min_price IS NULL), min_price ASC";

  const { results } = await c.env.DB.prepare(`
    SELECT
      b.id, b.slug, b.name, b.tagline, b.tier, b.surface,
      b.play_style, b.image_url, b.is_new, b.is_bestseller,
      br.slug AS brand_slug, br.name AS brand_name,
      ml.name AS line_name,
      MIN(o.price_huf) AS min_price,
      COUNT(DISTINCT o.partner_id) AS partner_count
      ${images ? `, ${SHOP_IMAGE_SQL} AS shop_image_json` : ""}
    FROM boots b
    JOIN model_lines ml ON b.line_id  = ml.id
    JOIN brands br      ON ml.brand_id = br.id
    LEFT JOIN offers o  ON o.boot_id = b.id AND o.is_current = 1
                       AND o.partner_id IN (SELECT id FROM partners WHERE is_active = 1)
    ${whereSql}
    GROUP BY b.id
    ${orderSql}
  `).bind(...params).all();

  const rows = tab === "new" ? newestGenerations(results) : results;
  return c.json(rows.map((r) => ({
    ...withShopImage(toBool(r, "is_new", "is_bestseller")),
    min_price_formatted: formatPrice(r.min_price),
  })));
});

app.get("/api/boots/:slug", async (c) => {
  const slug = c.req.param("slug");

  const boot = await c.env.DB.prepare(`
    SELECT b.*, br.slug AS brand_slug, br.name AS brand_name,
           ml.name AS line_name, ml.description AS line_description
           ${shopImagesOn(c.env) ? `, ${SHOP_IMAGE_SQL} AS shop_image_json` : ""}
    FROM boots b
    JOIN model_lines ml ON b.line_id  = ml.id
    JOIN brands br      ON ml.brand_id = br.id
    WHERE b.slug = ?
  `).bind(slug).first();

  if (!boot) return c.json({ error: "Nem található ez a modell." }, 404);

  const { results: offers } = await c.env.DB.prepare(`
    SELECT o.id, o.price_huf, o.eu_size, o.in_stock, o.is_sale,
           o.product_url, o.note, o.fetched_at, o.sizes, o.source,
           p.name AS partner_name, p.slug AS partner_slug
    FROM offers o
    JOIN partners p ON o.partner_id = p.id
    WHERE o.boot_id = ? AND o.is_current = 1 AND p.is_active = 1
    ORDER BY o.price_huf ASC
  `).bind(boot.id).all();

  const { results: sizes } = await c.env.DB
    .prepare("SELECT eu_size FROM boot_sizes WHERE boot_id = ? ORDER BY eu_size")
    .bind(boot.id).all();

  const { results: listings } = await c.env.DB.prepare(`
    SELECT l.id, l.eu_size, l.condition_txt, l.price_huf,
           l.location, COALESCE(l.description, l.note) AS note, l.created_at,
           COALESCE(l.seller_name, u.display_name) AS seller,
           (SELECT li.id FROM listing_images li WHERE li.listing_id = l.id
            ORDER BY li.sort_order, li.id LIMIT 1) AS image_id
    FROM listings l
    JOIN users u ON l.user_id = u.id
    WHERE l.boot_id = ? AND l.status = 'approved'
    ORDER BY l.created_at DESC
  `).bind(boot.id).all();

  // Színváltozatok: a modellhez párosított webshoptételek (aktív webshopokból)
  const { results: items } = await c.env.DB.prepare(`
    SELECT fi.id, fi.title, fi.price_huf, fi.sale_price_huf, fi.in_stock, fi.product_url, fi.image_url,
           fi.eu_size, fi.colors, fi.mfr_code, fi.external_id,
           json_extract(fi.attrs_json, '$.brand') AS brand, p.name AS partner_name
    FROM feed_items fi JOIN partners p ON p.id = fi.partner_id
    WHERE fi.boot_id = ? AND fi.match_status = 'matched' AND p.is_active = 1
    LIMIT 400
  `).bind(boot.id).all();
  const variants = groupVariants(items);
  // Az ajánlat (boltonként a legolcsóbb) melyik színváltozathoz tartozik
  const labelByUrl = new Map();
  for (const v of variants) for (const o of v.offers) if (o.product_url) labelByUrl.set(o.product_url, v.label);

  // Elérhető méretek: a katalógus listája és a webshopok által közölt méretek uniója
  const sizeSet = new Set(sizes.map((s) => s.eu_size));
  for (const o of offers) for (const s of (o.sizes || "").split(",")) if (s.trim()) sizeSet.add(s.trim());
  const sizeList = [...sizeSet].sort((a, b) => parseFloat(a) - parseFloat(b) || a.localeCompare(b));

  return c.json({
    ...withShopImage(toBool(boot, "is_new", "is_bestseller")),
    sizes: sizeList,
    offers: offers.map((o) => ({
      ...toBool(o, "in_stock", "is_sale"),
      price_formatted: formatPrice(o.price_huf),
      variant_label: labelByUrl.get(o.product_url) || null,
    })),
    variants: variants.map((v) => ({
      ...v,
      image: shopImagesOn(c.env) ? v.image : null,
      min_price_formatted: formatPrice(v.min_price),
      offers: v.offers.map((o) => {
        const out = { ...o, price_formatted: formatPrice(o.price_huf) };
        delete out.product_url; // a link a naplózó átirányításon megy (/api/go/i/:id)
        return out;
      }),
    })),
    listings: listings.map((l) => ({ ...l, price_formatted: formatPrice(l.price_huf) })),
  });
});

app.get("/api/boots/:slug/price-history", async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT o.price_huf, o.fetched_at, p.name AS partner_name
    FROM offers o
    JOIN boots b    ON o.boot_id = b.id
    JOIN partners p ON o.partner_id = p.id
    WHERE b.slug = ? AND p.is_active = 1
    ORDER BY o.fetched_at ASC
  `).bind(c.req.param("slug")).all();

  return c.json(results);
});

app.get("/api/posts", async (c) => {
  const { results } = await c.env.DB.prepare(`
    SELECT id, type, title, body, cta_label, cta_url, tags, published_at
    FROM posts ORDER BY published_at DESC
  `).all();

  return c.json(results.map((p) => ({
    ...p,
    tags: p.tags ? p.tags.split(",") : [],
  })));
});

// ============================================================
// BOOTSFINDER (hibrid ajánló)
// ============================================================

// A futtatási mód a wrangler.toml [vars] részében állítható:
//   FINDER_MODE = "ai"   – szabályalapú szűrés + MI-rangsorolás (alapértelmezett)
//   FINDER_MODE = "rule" – csak szabályalapú ajánlás
//   FINDER_MODE = "ab"   – kitöltésenként véletlenszerűen az egyik (összehasonlító méréshez)
function pickVariant(env) {
  const mode = env.FINDER_MODE || "ai";
  if (mode === "rule") return "rule";
  if (mode === "ab") return Math.random() < 0.5 ? "ai" : "rule";
  return "ai";
}

app.post("/api/finder", async (c) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Érvénytelen kérés." }, 400);
  }

  const v = validateAnswers(body?.answers);
  if (!v.ok) return c.json({ error: v.error }, 400);
  const answers = v.answers;

  // 1. lépés: jelöltek az adatbázisból, a legkedvezőbb aktuális árral
  const { results: boots } = await c.env.DB.prepare(`
    SELECT b.id, b.slug, b.name, b.tagline, b.tier, b.surface, b.play_style,
           b.weight_grams, b.width_fit, b.playstyle_txt,
           br.slug AS brand_slug, br.name AS brand_name, ml.name AS line_name,
           MIN(o.price_huf) AS min_price,
           COUNT(DISTINCT o.partner_id) AS partner_count
    FROM boots b
    JOIN model_lines ml ON b.line_id  = ml.id
    JOIN brands br      ON ml.brand_id = br.id
    LEFT JOIN offers o  ON o.boot_id = b.id AND o.is_current = 1
                       AND o.partner_id IN (SELECT id FROM partners WHERE is_active = 1)
    GROUP BY b.id
  `).all();

  // 2. lépés: kemény szűrés és szabályalapú pontozás
  const rec = recommend(answers, boots, { limit: 5 });

  // 3. lépés: MI-rangsorolás és indoklás (hiba esetén marad a szabályalapú eredmény)
  const variant = pickVariant(c.env);
  let results = rec.results;
  let summary = null;
  let aiUsed = false;
  let ai = { provider: null, model: null, errors: [] };

  if (variant === "ai" && rec.candidates.length) {
    // A fizetős szolgáltató napi kerete (költségvédelem)
    const limit = Number(c.env.AI_DAILY_LIMIT || DEFAULT_DAILY_LIMIT);
    const used = await c.env.DB.prepare(`
      SELECT COUNT(*) AS n FROM finder_sessions
      WHERE date(created_at) = date('now')
        AND json_extract(results_json, '$.ai_provider') = 'claude'
    `).first();
    const externalAllowed = (used?.n ?? 0) < limit;

    const top = rec.candidates.slice(0, AI_CANDIDATES);
    try {
      const r = await rerankWithFallback(c.env, answers, top, { externalAllowed });
      const merged = mergeAiPicks(r.out, top, { limit: 5 });
      results = merged.results;
      summary = merged.summary;
      aiUsed = true;
      ai = { provider: r.provider, model: r.model, errors: r.errors };
    } catch (err) {
      ai.errors = err.errors?.length ? err.errors : [String(err?.message || err).slice(0, 200)];
      console.warn("BootsFinder MI-hiba:", ai.errors.join(" | "));
    }
    if (!externalAllowed) ai.errors.push("A fizetős MI napi kerete elfogyott.");
  }

  // 4. lépés: a kitöltés mentése (a K2 kiértékeléshez)
  const token = crypto.randomUUID();
  const user = c.get("user");
  const saved = await c.env.DB.prepare(`
    INSERT INTO finder_sessions (user_id, answers_json, results_json, token)
    VALUES (?, ?, ?, ?) RETURNING id
  `).bind(
    user?.id ?? null,
    JSON.stringify(answers),
    JSON.stringify({
      variant,
      ai_used: aiUsed,
      ai_provider: ai.provider,
      model: ai.model,
      ai_errors: ai.errors,
      relaxed_brand: rec.relaxedBrand,
      relaxed_budget: rec.relaxedBudget,
      rule: rec.candidates.slice(0, AI_CANDIDATES).map((r) => ({ id: r.id, score: r.score })),
      shown: results.map((r) => r.id),
    }),
    token
  ).first();

  return c.json({
    session_id: saved.id,
    token,
    // variant: a kisorsolt/beállított változat; ai_used: ténylegesen futott-e MI-rangsorolás
    variant,
    ai_used: aiUsed,
    summary,
    relaxed_brand: rec.relaxedBrand,
    relaxed_budget: rec.relaxedBudget,
    stats: rec.stats,
    results: results.map((r) => ({ ...r, min_price_formatted: formatPrice(r.min_price) })),
  });
});

app.post("/api/finder/:id/rating", async (c) => {
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Érvénytelen kérés." }, 400);
  }

  const rating = Number(body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return c.json({ error: "Az értékelés 1 és 5 közötti egész szám legyen." }, 400);
  }
  if (typeof body?.token !== "string" || body.token.length < 16) {
    return c.json({ error: "Hiányzik a kitöltés azonosítója." }, 400);
  }
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 1000) : "";

  const { meta } = await c.env.DB
    .prepare("UPDATE finder_sessions SET rating = ?, comment = ? WHERE id = ? AND token = ?")
    .bind(rating, comment || null, c.req.param("id"), body.token)
    .run();

  if (!meta.changes) return c.json({ error: "Nem található ez a kitöltés." }, 404);
  return c.json({ ok: true });
});

// Összesítés a felhasználói validációhoz (K2)
app.get("/api/admin/finder-stats", requireAdmin, async (c) => {
  const { results } = await c.env.DB
    .prepare("SELECT answers_json, results_json, rating FROM finder_sessions")
    .all();
  return c.json(summarizeSessions(results));
});

// ============================================================
// PARTNERHIVATKOZÁS (F-35)
// A felület gombja ide mutat: /api/go/:offerId?src=termekoldal
// (az /api/ előtag kell, mert a többi útvonalat a statikus felület kapja).
// ============================================================
function goneHtml(c, msg) {
  return c.html(
    `<!doctype html><html lang="hu"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>FootballHu</title>` +
    `<body style="font-family:system-ui,sans-serif;background:#0a0a0a;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0">` +
    `<div style="max-width:28rem;padding:1.5rem;text-align:center"><p>${msg}</p><p><a style="color:#a5b4fc" href="/webshop">Vissza a webshopba</a></p></div></body></html>`,
    404,
  );
}

app.get("/api/go/:offerId", async (c) => {
  const id = Number(c.req.param("offerId"));
  if (!Number.isInteger(id)) return goneHtml(c, "Érvénytelen hivatkozás.");

  const offer = await c.env.DB.prepare(`
    SELECT o.id, o.boot_id, o.partner_id, o.product_url, p.website_url, p.affiliate_base_url
    FROM offers o JOIN partners p ON p.id = o.partner_id
    WHERE o.id = ? AND p.is_active = 1
  `).bind(id).first();
  if (!offer) return goneHtml(c, "Ez az ajánlat már nem érhető el.");

  const source = normalizeSource(c.req.query("src"));
  const target = buildOutboundUrl(offer.product_url || offer.website_url, {
    affiliateTemplate: offer.affiliate_base_url,
    source,
  });
  if (!target) return goneHtml(c, "Ehhez az ajánlathoz nincs érvényes webshopcím.");

  if (!isBot(c.req.header("user-agent"))) {
    const log = c.env.DB.prepare(
      "INSERT INTO offer_clicks (offer_id, boot_id, partner_id, source) VALUES (?, ?, ?, ?)"
    ).bind(offer.id, offer.boot_id, offer.partner_id, source).run()
      .catch((err) => console.warn("Kattintásnapló hiba:", err?.message));
    // A naplózás ne lassítsa az átirányítást.
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(log); else await log;
  }

  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  return c.redirect(target, 302);
});

// Egy konkrét webshoptétel (színváltozat) termékoldala – ugyanúgy naplózva
app.get("/api/go/i/:itemId", async (c) => {
  const id = Number(c.req.param("itemId"));
  if (!Number.isInteger(id)) return goneHtml(c, "Érvénytelen hivatkozás.");
  const it = await c.env.DB.prepare(`
    SELECT fi.id, fi.boot_id, fi.partner_id, fi.product_url, p.website_url, p.affiliate_base_url
    FROM feed_items fi JOIN partners p ON p.id = fi.partner_id
    WHERE fi.id = ? AND fi.match_status = 'matched' AND p.is_active = 1
  `).bind(id).first();
  if (!it || !it.boot_id) return goneHtml(c, "Ez az ajánlat már nem érhető el.");
  const source = normalizeSource(c.req.query("src"));
  const target = buildOutboundUrl(it.product_url || it.website_url, { affiliateTemplate: it.affiliate_base_url, source });
  if (!target) return goneHtml(c, "Ehhez az ajánlathoz nincs érvényes webshopcím.");
  if (!isBot(c.req.header("user-agent"))) {
    const log = c.env.DB.prepare(
      "INSERT INTO offer_clicks (offer_id, boot_id, partner_id, source) VALUES (NULL, ?, ?, ?)"
    ).bind(it.boot_id, it.partner_id, source).run()
      .catch((err) => console.warn("Kattintásnapló hiba:", err?.message));
    if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(log); else await log;
  }
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex, nofollow");
  return c.redirect(target, 302);
});

// Kattintási statisztika (admin): ?days=30
app.get("/api/admin/clicks", requireAdmin, async (c) => {
  const days = Math.min(Math.max(Number(c.req.query("days")) || 30, 1), 365);
  const since = `-${days} days`;
  const [grouped, daily] = await Promise.all([
    c.env.DB.prepare(`
      SELECT p.name AS partner_name, b.name AS boot_name, k.source, COUNT(*) AS n
      FROM offer_clicks k
      JOIN partners p ON p.id = k.partner_id
      JOIN boots b    ON b.id = k.boot_id
      WHERE k.created_at >= datetime('now', ?)
      GROUP BY p.name, b.name, k.source
    `).bind(since).all(),
    c.env.DB.prepare(`
      SELECT date(created_at) AS day, COUNT(*) AS n FROM offer_clicks
      WHERE created_at >= datetime('now', ?) GROUP BY day ORDER BY day
    `).bind(since).all(),
  ]);
  return c.json({ days, ...summarizeClicks(grouped.results), daily: daily.results });
});

// ============================================================
// TERMÉKFEED-IMPORTÁLÓ (adminisztrátori végpontok)
// ============================================================
registerImportRoutes(app, { requireAdmin });
registerPartnerRoutes(app, { requireAdmin });

app.get("/api/health", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM boots").first();
  return c.json({ ok: true, boots: row.n });
});

// ------------------------------------------------------------
app.notFound((c) => {
  if (c.req.path.startsWith("/api")) {
    return c.json({ error: "Nincs ilyen API végpont." }, 404);
  }
  return c.text("Not found", 404);
});

// A Worker belépési pontjai: HTTP-kérések és ütemezett futás (F-29)
export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runAllFeeds(env).then((runs) => {
        for (const r of runs) console.log(`Feed-import #${r.run_id}: ${r.status}, ${r.rows_matched} párosítva`);
      })
    );
    // A félbeszakadt részletes feltöltések lezárása (egy óránál régebben „fut”)
    ctx.waitUntil(
      env.DB.prepare(`
        UPDATE import_runs SET status = 'error', finished_at = datetime('now'),
          messages_json = '["A feltöltés félbeszakadt, az ajánlatok nem frissültek."]'
        WHERE status = 'running' AND started_at < datetime('now', '-1 hour')
      `).run().catch((err) => console.warn("Importnapló takarítás hiba:", err?.message))
    );
    // A jelszópróbálgatás-korlát régi sorai (egy napnál régebbiek)
    ctx.waitUntil(
      env.DB.prepare("DELETE FROM login_attempts WHERE created_at < datetime('now', '-1 day')").run()
        .catch((err) => console.warn("Bejelentkezési napló takarítás hiba:", err?.message))
    );
    // Adatmegőrzés (adatkezelési tájékoztató): a 12 hónapnál régebbi BootsFinder-kitöltések törlése
    ctx.waitUntil(
      env.DB.prepare("DELETE FROM finder_sessions WHERE created_at < datetime('now', '-365 days')").run()
        .then((r) => r.meta?.changes && console.log(`Régi BootsFinder-kitöltés törölve: ${r.meta.changes}`))
        .catch((err) => console.warn("Adatmegőrzési takarítás hiba:", err?.message))
    );
  },
};
