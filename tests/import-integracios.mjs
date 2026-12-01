// ============================================================
// Termékfeed-importáló – integrációs tesztek (a helyi `npx wrangler dev` ellen)
//
// Futtatás a projekt gyökeréből, miközben egy másik ablakban fut a
//   npx wrangler dev --test-scheduled --local-upstream 127.0.0.1:8787 --var API_CACHE_SEC:0
// parancs (a --local-upstream kell, mert a wrangler.toml saját domainje miatt
// a helyi szerver különben footballhu.com-nak látná a kéréseket; a gyorsítótár
// kikapcsolva, mert a tesztek a módosítások azonnali megjelenését is ellenőrzik):
//   node tests/import-integracios.mjs
//
// A teszt a HELYI adatbázisba dolgozik: két felhasználót regisztrál,
// az egyiket adminná teszi, és a mintafeedeket importálja a demó-
// partnerekhez (BootStore, PartnerSport, CsukaShop). A feedeket és a
// termékoldalt egy, a teszt által indított kis helyi webszerver
// szolgálja ki (http://127.0.0.1:8899).
// ============================================================

import { execSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.API_BASE || "http://127.0.0.1:8787";
const APP = process.cwd();
const FEED_PORT = 8899;
const FEED_BASE = `http://127.0.0.1:${FEED_PORT}`;
const results = [];

function cookieFrom(res) {
  const m = (res.headers.get("set-cookie") || "").match(/token=([^;]*)/);
  return m ? `token=${m[1]}` : null;
}

// A szinkron `wrangler d1 execute` alatt a szerver lezárhatja a
// tétlen keep-alive kapcsolatot; ilyenkor egyszer újrapróbáljuk.
async function fetchRetry(url, init) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err?.cause?.code !== "UND_ERR_SOCKET") throw err;
    return fetch(url, init);
  }
}

async function call(method, p, { body, cookie } = {}) {
  const res = await fetchRetry(BASE + p, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* nincs törzs */ }
  return { status: res.status, data, res };
}

function check(id, desc, expected, cond, actual) {
  results.push({ id, desc, expected, actual, ok: !!cond });
}

const sample = (f) => fs.readFileSync(path.join(APP, "samples", f), "utf8");

// ---------- Helyi feedszerver (robots.txt tiltással) ----------
const server = http.createServer((req, res) => {
  if (req.url === "/robots.txt") return res.end("User-agent: *\nDisallow: /tiltott/\n");
  const name = path.basename(req.url.split("?")[0]);
  const file = path.join(APP, "samples", name);
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end("nincs"); }
  res.setHeader("content-type", name.endsWith(".xml") ? "application/xml" : name.endsWith(".csv") ? "text/csv" : "text/html");
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(FEED_PORT, "127.0.0.1", r));

try {
  // ---------- Felhasználók ----------
  const stamp = Date.now();
  const userMail = `feeduser${stamp}@pelda.hu`;
  const adminMail = `feedadmin${stamp}@pelda.hu`;
  await call("POST", "/api/auth/register", { body: { email: userMail, password: "Feedteszt2026", display_name: "Feed Felhasználó" } });
  await call("POST", "/api/auth/register", { body: { email: adminMail, password: "Feedadmin2026", display_name: "Feed Admin" } });
  execSync(`npx wrangler d1 execute footballhu-db --local --command "UPDATE users SET role='admin' WHERE email='${adminMail}';"`, { cwd: APP, stdio: "ignore" });
  // A demópartnerek korábbi tesztfutásainak nyomait töröljük, hogy a teszt megismételhető legyen
  // (csak a helyi adatbázisban; a minta-vonalkódok 05990-val kezdődnek).
  execSync(`npx wrangler d1 execute footballhu-db --local --command "DELETE FROM feed_items WHERE partner_id IN (1,2,3,4); DELETE FROM boot_gtins WHERE gtin LIKE '05990%'; DELETE FROM partner_feeds WHERE kind = 'product_pages' AND label LIKE 'SpeedBoots%';"`, { cwd: APP, stdio: "ignore" });
  // A 0009-es migráció óta a demópartnerek és forrásaik rejtettek; a teszt idejére visszakapcsoljuk őket.
  execSync(`npx wrangler d1 execute footballhu-db --local --command "UPDATE partners SET is_active = 1 WHERE is_demo = 1; UPDATE partner_feeds SET is_active = 1 WHERE partner_id IN (1,2,3); DELETE FROM partners WHERE slug LIKE 'importteszt-%'; DELETE FROM boots WHERE slug LIKE 'teszt-%'; DELETE FROM model_lines WHERE slug = 'f50' AND id NOT IN (SELECT line_id FROM boots);"`, { cwd: APP, stdio: "ignore" });
  const user = cookieFrom((await call("POST", "/api/auth/login", { body: { email: userMail, password: "Feedteszt2026" } })).res);
  const admin = cookieFrom((await call("POST", "/api/auth/login", { body: { email: adminMail, password: "Feedadmin2026" } })).res);

  // ---------- Jogosultság ----------
  let r = await call("GET", "/api/admin/import/feeds", { cookie: user });
  check("I-41", "Importálófelület sima felhasználóval", "403", r.status === 403, `${r.status}`);

  r = await call("GET", "/api/admin/import/feeds", { cookie: admin });
  const feeds = r.data || [];
  check("I-42", "Források listája adminként", "200, legalább 3 forrás", r.status === 200 && feeds.length >= 3, `${r.status}, ${feeds.length} forrás`);

  // ---------- Kézi feltöltés: Google Shopping-feed ----------
  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 1, kind: "auto", content: sample("bootstore_google.xml") } });
  const first = r.data;
  check("I-43", "Google Shopping-feed feltöltése (BootStore)", "200, sok párosított tétel, a hibás EUR-sor jelezve",
    r.status === 200 && first.rows_matched >= 50 && first.messages.some((m) => m.includes("EUR")) && first.status === "partial",
    `${r.status}, ${first?.status}, párosítva ${first?.rows_matched}, ellenőrzésre ${first?.rows_review}, kihagyva ${first?.rows_skipped}, új ajánlat ${first?.offers_new}, változott ${first?.offers_changed}`);

  r = await call("GET", "/api/boots/mercurial-vapor-elite-fg");
  const bsOffer = r.data?.offers?.find((o) => o.partner_name === "BootStore");
  check("I-44", "Az importált ajánlat megjelenik a termékoldalon", "BootStore-ajánlat feedből, méretekkel, akciós árral",
    bsOffer && bsOffer.source === "feed" && bsOffer.sizes && bsOffer.is_sale === true,
    bsOffer ? `${bsOffer.price_formatted}, méretek: ${bsOffer.sizes}, akciós: ${bsOffer.is_sale}` : "nincs ajánlat");

  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 1, content: sample("bootstore_google.xml") } });
  check("I-45", "Ugyanaz a feed még egyszer", "nincs új vagy megváltozott ajánlat (nincs fölösleges írás)",
    r.status === 200 && r.data.offers_new === 0 && r.data.offers_changed === 0 && r.data.offers_unchanged > 0,
    `új ${r.data?.offers_new}, változott ${r.data?.offers_changed}, változatlan ${r.data?.offers_unchanged}`);

  // Árváltozás: a Mercurial Vapor Elite akciós ára 91 490 helyett 89 990
  const changed = sample("bootstore_google.xml").replaceAll("<g:sale_price>91490.00 HUF</g:sale_price>", "<g:sale_price>89990.00 HUF</g:sale_price>");
  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 1, content: changed } });
  const hist = await call("GET", "/api/boots/mercurial-vapor-elite-fg/price-history");
  const bsHist = (hist.data || []).filter((h) => h.partner_name === "BootStore");
  check("I-46", "Árváltozás: új sor, a régi ár megmarad", "1 megváltozott ajánlat, az árelőzményben a régi és az új ár is",
    r.data?.offers_changed === 1 && bsHist.some((h) => h.price_huf === 91490) && bsHist.some((h) => h.price_huf === 89990),
    `változott ${r.data?.offers_changed}; árelőzmény (BootStore): ${bsHist.map((h) => h.price_huf).join(" → ")}`);

  // ---------- Kézi ellenőrzés ----------
  r = await call("GET", "/api/admin/import/items?status=review&partner_id=1", { cookie: admin });
  const superfly = (r.data || []).find((i) => i.title.includes("Superfly"));
  const ultraMatch = (r.data || []).find((i) => i.title.includes("ULTRA 5 MATCH"));
  check("I-47", "Ellenőrzési sor javaslatokkal", "a Superfly és az Ultra Match FG/AG ellenőrzésre vár, javaslattal",
    r.status === 200 && superfly?.suggestions_json?.length > 0 && ultraMatch,
    `${r.data?.length} tétel; Superfly javaslat: ${superfly?.suggestions_json?.[0]?.name}; ok: ${superfly?.skip_reason}`);

  r = await call("POST", `/api/admin/import/items/${superfly?.id}`, { cookie: admin, body: { action: "ignore" } });
  const r2 = await call("POST", `/api/admin/import/items/${ultraMatch?.id}`, { cookie: admin, body: { action: "match", boot_id: 25 } });
  const matchedNow = await call("GET", "/api/admin/import/items?status=matched&partner_id=1", { cookie: admin });
  const manual = matchedNow.data?.find((i) => i.id === ultraMatch?.id);
  check("I-48", "Kézi döntés: elvetés és párosítás", "200; a tétel kézzel párosítva, az ajánlatok újraszámolva",
    r.status === 200 && r2.status === 200 && manual?.match_method === "manual" && manual?.boot_id === 25 && r2.data?.offers,
    `elvetés ${r.status}, párosítás ${r2.status} → ${manual?.boot_name} (${manual?.match_method}); ajánlatok: ${JSON.stringify(r2.data?.offers)}`);

  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 1, content: changed } });
  const kept = await call("GET", "/api/admin/import/items?status=ignored&partner_id=1", { cookie: admin });
  check("I-49", "A kézi döntés a következő importnál is megmarad", "a Superfly továbbra is elvetett",
    kept.data?.some((i) => i.id === superfly?.id), `elvetett tételek: ${kept.data?.length}`);

  // ---------- Árukereső-feed: vonalkód alapján tanult párosítás ----------
  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 2, kind: "arukereso_xml", content: sample("partnersport_arukereso.xml") } });
  const gtinItems = await call("GET", "/api/admin/import/items?status=matched&partner_id=2", { cookie: admin });
  const elt = gtinItems.data?.find((i) => i.title === "NIKE VAPOR 16 ELT FG");
  check("I-50", "Árukereső-feed; ismert vonalkód alapján párosít", "a hiányos nevű tétel GTIN alapján párosul",
    r.status === 200 && elt?.match_method === "gtin" && elt?.boot_id === 2,
    `${r.status}, párosítva ${r.data?.rows_matched}; „ELT” tétel: ${elt?.match_method} → ${elt?.boot_name}`);

  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 3, content: sample("csukashop.csv") } });
  check("I-51", "CSV-feed feltöltése (CsukaShop)", "200, a tételek többsége párosítva",
    r.status === 200 && r.data.rows_matched >= 15, `${r.status}, ${r.data?.status}, párosítva ${r.data?.rows_matched} / ${r.data?.rows_total}`);

  // ---------- Csonka feed elleni védelem ----------
  const truncated = sample("bootstore_google.xml").split("<item>").slice(0, 3).join("<item>") + "</channel></rss>";
  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 1, content: truncated } });
  check("I-52", "Csonka feed", "nem zár le ajánlatot, figyelmeztet",
    r.data?.offers_closed === 0 && r.data?.status === "partial" && r.data.messages.some((m) => m.includes("csonka")),
    `lezárva ${r.data?.offers_closed}, ${r.data?.status}`);

  // ---------- Feed URL-ről ----------
  const bsFeed = feeds.find((f) => f.partner_id === 1);
  r = await call("PATCH", `/api/admin/import/feeds/${bsFeed.id}`, { cookie: admin, body: { url: "file:///etc/passwd" } });
  check("I-53", "Érvénytelen feedcím", "400", r.status === 400, `${r.status}: ${r.data?.error}`);

  await call("PATCH", `/api/admin/import/feeds/${bsFeed.id}`, { cookie: admin, body: { url: `${FEED_BASE}/bootstore_google.xml` } });
  r = await call("POST", `/api/admin/import/feeds/${bsFeed.id}/run`, { cookie: admin });
  check("I-54", "Feed letöltése URL-ről és importálása", "200, a tételek párosítva, az ajánlatok frissek",
    r.status === 200 && r.data.rows_matched >= 50 && r.data.offers_new + r.data.offers_changed + r.data.offers_unchanged >= 15,
    `${r.status}, ${r.data?.status}, párosítva ${r.data?.rows_matched}, új ${r.data?.offers_new}, változott ${r.data?.offers_changed}, változatlan ${r.data?.offers_unchanged}`);

  // ---------- Termékoldalak (schema.org) a robots.txt betartásával ----------
  r = await call("POST", "/api/admin/import/feeds", {
    cookie: admin,
    body: {
      partner_id: 4, label: "SpeedBoots – termékoldalak", kind: "product_pages",
      settings: { urls: [`${FEED_BASE}/speedboots_termekoldal.html`, `${FEED_BASE}/tiltott/speedboots_termekoldal.html`], delay_ms: 200 },
    },
  });
  const pageFeedId = r.data?.id;
  r = await call("POST", `/api/admin/import/feeds/${pageFeedId}/run`, { cookie: admin });
  check("I-55", "Termékoldal-adapter robots.txt-vel", "4 változat párosítva, a tiltott oldal kihagyva",
    r.status === 200 && r.data.rows_matched === 4 && r.data.messages.some((m) => m.includes("robots.txt")),
    `${r.status}, párosítva ${r.data?.rows_matched}, üzenet: ${r.data?.messages?.find((m) => m.includes("robots"))?.slice(0, 60)}`);

  // ---------- Részletes feltöltés (az ingyenes Workers-csomag processzoridő-korlátja miatt) ----------
  const csvText = sample("csukashop.csv").trim();
  const [csvHead, ...csvLines] = csvText.split(/\r?\n/);
  const parts = [csvLines.slice(0, 6), csvLines.slice(6, 12), csvLines.slice(12)].filter((x) => x.length).map((x) => [csvHead, ...x].join("\n"));
  let runId = null, lastPart = null;
  const partStatus = [];
  for (let i = 0; i < parts.length; i++) {
    r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 3, kind: "csv", content: parts[i], run_id: runId ?? undefined, final: i === parts.length - 1 } });
    partStatus.push(`${r.status}/${r.data?.status}`);
    runId = r.data?.run_id;
    lastPart = r.data;
  }
  const single = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 3, content: csvText } });
  check("I-79", "CSV feltöltése részletekben, egy futásként", "a köztes részletek „fut”, az utolsó lezárja; ugyanannyi sor és párosítás, mint egyben",
    partStatus.slice(0, -1).every((x) => x === "200/running") && ["ok", "partial"].includes(lastPart?.status)
      && lastPart.rows_total === single.data?.rows_total && lastPart.rows_matched === single.data?.rows_matched && lastPart.finished_at,
    `${partStatus.join(", ")}; sorok ${lastPart?.rows_total} (egyben ${single.data?.rows_total}), párosítva ${lastPart?.rows_matched} (${single.data?.rows_matched})`);

  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 3, kind: "csv", content: parts[0], run_id: runId, final: true } });
  const wrongPartner = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: 2, kind: "csv", content: parts[0], run_id: runId, final: true } });
  check("I-80", "Lezárt vagy más webshophoz tartozó futás folytatása", "409 / 404", r.status === 409 && wrongPartner.status === 404, `${r.status} / ${wrongPartner.status}`);

  // ---------- Új modell a katalógusba egy tételből ----------
  const stampT = Date.now();
  r = await call("POST", "/api/admin/partners", { cookie: admin, body: { name: `Importteszt ${stampT}`, website_url: "https://teszt.example" } });
  const tp = r.data?.id;
  const tcsv = (rows) => ["id;title;brand;price;availability;link", ...rows.map(([id, t, b, p]) => `${id};${t};${b};${p};in stock;https://teszt.example/${id}`)].join("\n");
  const F1 = ["T-F50-1", "adidas F50 Elite FG fehér/piros", "adidas", 109990];
  const F2 = ["T-F50-2", "adidas F50 Elite FG kék", "adidas", 104990];
  const F3 = ["T-F50-3", "ADIDAS F50 ELITE FG férfi focicipő (fekete)", "adidas", 99990];
  await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: tcsv([F1, F2]) } });
  const open = [
    ...((await call("GET", `/api/admin/import/items?status=unmatched&partner_id=${tp}`, { cookie: admin })).data || []),
    ...((await call("GET", `/api/admin/import/items?status=review&partner_id=${tp}`, { cookie: admin })).data || []),
  ];
  const f1 = open.find((i) => i.external_id === "T-F50-1");
  r = await call("GET", `/api/admin/import/items/${f1?.id}/suggest-boot`, { cookie: admin });
  const sug = r.data?.suggestion;
  check("I-81", "Javaslat új modellhez a terméknévből", "F50 Elite FG, Elite, FG; új modellcsalád: F50 (vagy a meglévő)",
    r.status === 200 && sug?.name === "F50 Elite FG" && sug.tier === "Elite" && sug.surface === "FG" && (sug.new_line_name === "F50" || sug.line_id),
    `${r.status}: ${sug?.name}, ${sug?.tier}, ${sug?.surface}, család: ${sug?.new_line_name || sug?.line_id}`);

  const bootSlug = `teszt-f50-elite-fg-${stampT}`;
  r = await call("POST", `/api/admin/import/items/${f1?.id}/new-boot`, { cookie: admin, body: { ...sug, slug: bootSlug, play_style: "speed", width_fit: "narrow", weight_grams: 185 } });
  const newBootId = r.data?.boot_id;
  const pub = await call("GET", `/api/boots/${bootSlug}`);
  const badBoot = await call("POST", `/api/admin/import/items/${f1?.id}/new-boot`, { cookie: admin, body: { ...sug, tier: "Mega" } });
  check("I-82", "Új modell felvétele és a tétel párosítása", "201; a modelloldalon megjelenik a webshop ajánlata; hibás kategória 400",
    r.status === 201 && pub.status === 200 && pub.data.line_name === "F50" && pub.data.offers.some((o) => o.price_huf === 109990) && badBoot.status === 400,
    `${r.status} (${r.data?.slug}), modelloldal ${pub.status}: ${pub.data?.brand_name} ${pub.data?.line_name} – ${pub.data?.offers?.map((o) => o.price_formatted).join(", ")}; hibás: ${badBoot.status}`);

  r = await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: 0 } });
  let rm = r.data, guard = 0;
  let matchedTotal = rm?.matched ?? 0;
  while (rm && !rm.done && guard++ < 50) { rm = (await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: rm.next_after_id } })).data; matchedTotal += rm?.matched ?? 0; }
  const f2 = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data?.find((i) => i.external_id === "T-F50-2");
  check("I-83", "Újrapárosítás az új modellel (letöltés nélkül)", "a másik F50-tétel automatikusan párosul",
    r.status === 200 && f2?.boot_id === newBootId && f2?.match_method === "key",
    `${r.status}, ${matchedTotal} párosítva; T-F50-2 → ${f2?.boot_name} (${f2?.match_method})`);

  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: tcsv([F1, F2, F3]) } });
  const f3 = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data?.find((i) => i.external_id === "T-F50-3");
  check("I-84", "Következő import: az új modellcsalád a névből felismerve", "az új F50-tétel is automatikusan párosul",
    r.status === 200 && f3?.boot_id === newBootId, `${r.status}, párosítva ${r.data?.rows_matched}/${r.data?.rows_total}; T-F50-3 → ${f3?.boot_name}`);

  // ---------- Tömeges katalógusbővítés ----------
  const openR = await call("GET", "/api/admin/catalog/open-items?after_id=0", { cookie: admin });
  const linesR = await call("GET", "/api/admin/catalog/lines", { cookie: admin });
  const merc = linesR.data?.find((l) => l.slug === "mercurial");
  const bulkBoot = { name: `Teszt Tömeges ${stampT} Elite FG`, slug: `teszt-tomeges-${stampT}`, tier: "Elite", surface: "FG", line_id: merc?.id, brand_slug: "nike" };
  const bulk1 = await call("POST", "/api/admin/catalog/bulk-boots", { cookie: admin, body: { boots: [bulkBoot, { ...bulkBoot, name: "X", slug: "teszt-x" }] } });
  const bulk2 = await call("POST", "/api/admin/catalog/bulk-boots", { cookie: admin, body: { boots: [bulkBoot] } });
  const anon = await call("GET", "/api/admin/catalog/open-items");
  check("I-85", "Tömeges modellfelvétel", "nyitott tételek márkával; új modell létrejön, hibás név elutasítva, ismételt felvételnél „már megvan”; vendégnek 401/403",
    openR.status === 200 && Array.isArray(openR.data.items) && openR.data.items.every((i) => "brand" in i)
      && bulk1.data?.results?.[0]?.status === "created" && bulk1.data.results[1].status === "error"
      && bulk2.data?.results?.[0]?.status === "exists" && [401, 403].includes(anon.status),
    `nyitott: ${openR.data?.items?.length}; 1. kör: ${bulk1.data?.results?.map((x) => x.status).join("/")}; 2. kör: ${bulk2.data?.results?.[0]?.status}; vendég: ${anon.status}`);

  // ---------- Webshopkép, leírásból vett jelzés, csoportos jóváhagyás, összevonás ----------
  const icsv = (rows) => ["id;title;brand;price;availability;link;image_link;surface_hint",
    ...rows.map(([id, t, img, hint]) => `${id};${t};adidas;99990;in stock;https://teszt.example/${id};${img};${hint}`)].join("\n");
  r = await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: icsv([
    ["T-IMG-1", "adidas F50 Elite FG zöld", "https://teszt.example/kep/f50.jpg", ""],
    ["T-HINT-1", "adidas F50 Elite férfi focicipő", "", "FG"],
    ["T-HINT-2", "adidas F50 Pro férfi focicipő", "", "AG"],
    ["T-REV-1", "adidas F50 Elite férfi focicipő piros", "", ""],
  ]) } });
  const detail = await call("GET", `/api/boots/${bootSlug}`);
  const listed = (await call("GET", "/api/boots?brand=adidas")).data?.find((b) => b.slug === bootSlug);
  check("I-86", "Webshopkép modellenként", "a kép címe tárolva; a modell adatlapján és a listában forrással jelenik meg",
    r.status === 200 && detail.data?.shop_image?.url === "https://teszt.example/kep/f50.jpg"
      && String(detail.data?.shop_image?.source).startsWith("Importteszt") && listed?.shop_image?.url === detail.data?.shop_image?.url,
    `${r.status}; adatlap: ${detail.data?.shop_image?.url} (${detail.data?.shop_image?.source}); lista: ${listed?.shop_image?.url}`);

  let matchedT = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const h1 = matchedT.find((i) => i.external_id === "T-HINT-1");
  rm = (await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: 0 } })).data; guard = 0;
  while (rm && !rm.done && guard++ < 50) rm = (await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: rm.next_after_id } })).data;
  const openAll = [];
  let after = 0;
  for (let i = 0; i < 20; i++) {
    const o = (await call("GET", `/api/admin/catalog/open-items?after_id=${after}`, { cookie: admin })).data;
    openAll.push(...(o?.items || []));
    if (!o?.next_after_id) break;
    after = o.next_after_id;
  }
  const h2 = openAll.find((i) => i.title === "adidas F50 Pro férfi focicipő");
  check("I-87", "Talptípus a termékleírásból", "a név nem mondja meg, a leírás igen: párosul; a jelzés az újrapárosítás után is megmarad",
    h1?.boot_id === newBootId && h1?.attrs_json?.surface === "FG" && h2?.surface === "AG" && h2?.surface_hint === "AG",
    `T-HINT-1 → ${h1?.boot_name} (${h1?.attrs_json?.surface}); T-HINT-2 nyitott, talp: ${h2?.surface} / jelzés: ${h2?.surface_hint}`);

  const rev = openAll.find((i) => i.title === "adidas F50 Elite férfi focicipő piros");
  const bd = await call("POST", "/api/admin/import/bulk-decide", { cookie: admin, body: { item_ids: [rev?.id], boot_id: newBootId, resync: false } });
  const bdBad = await call("POST", "/api/admin/import/bulk-decide", { cookie: admin, body: { item_ids: [], boot_id: newBootId } });
  const bdGuest = await call("POST", "/api/admin/import/bulk-decide", { cookie: user, body: { item_ids: [rev?.id], boot_id: newBootId } });
  const rs = await call("POST", "/api/admin/import/resync", { cookie: admin, body: { partner_id: tp } });
  matchedT = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const revAfter = matchedT.find((i) => i.external_id === "T-REV-1");
  check("I-88", "Csoportos jóváhagyás", "az ellenőrzésre váró tétel kézi döntéssel párosul; üres lista 400; nem admin 403",
    rev?.match_status === "review" && bd.data?.updated === 1 && bd.data?.partner_ids?.includes(tp) && rs.status === 200
      && revAfter?.boot_id === newBootId && revAfter?.match_method === "manual" && bdBad.status === 400 && [401, 403].includes(bdGuest.status),
    `előtte: ${rev?.match_status} (${rev?.top_name}, ${rev?.top_score}); jóváhagyva: ${bd.data?.updated}; utána: ${revAfter?.boot_name} (${revAfter?.match_method}); hibás: ${bdBad.status}; nem admin: ${bdGuest.status}`);

  execSync(`npx wrangler d1 execute footballhu-db --local --command "INSERT INTO boots (line_id, slug, name, tier, surface) SELECT line_id, 'teszt-dup-${stampT}', name || ' LE', tier, surface FROM boots WHERE id = ${newBootId}; INSERT INTO boots (line_id, slug, name, tier, surface) SELECT line_id, 'teszt-sg-${stampT}', 'F50 Elite SG', tier, 'SG' FROM boots WHERE id = ${newBootId}; UPDATE feed_items SET boot_id = (SELECT id FROM boots WHERE slug = 'teszt-dup-${stampT}') WHERE partner_id = ${tp} AND external_id = 'T-IMG-1';"`, { cwd: APP, stdio: "ignore" });
  const dups = await call("GET", "/api/admin/catalog/duplicates", { cookie: admin });
  const grp = dups.data?.groups?.find((g) => g.keep.id === newBootId);
  const mg = await call("POST", "/api/admin/catalog/merge-duplicates", { cookie: admin, body: { keep_id: newBootId } });
  const gone = await call("GET", `/api/boots/teszt-dup-${stampT}`);
  const sgStays = await call("GET", `/api/boots/teszt-sg-${stampT}`);
  matchedT = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const moved = matchedT.find((i) => i.external_id === "T-IMG-1");
  const dupGuest = await call("GET", "/api/admin/catalog/duplicates", { cookie: user });
  check("I-89", "Duplikált modellek összevonása", "a különkiadás beolvad, a tétele áthelyeződik; az eltérő talptípus (SG) külön marad; nem admin 403",
    grp?.duplicates?.length === 1 && grp.duplicates[0].name.endsWith(" LE") && mg.data?.merged === 1 && gone.status === 404
      && sgStays.status === 200 && moved?.boot_id === newBootId && [401, 403].includes(dupGuest.status),
    `csoport: ${grp?.keep?.name} ← ${grp?.duplicates?.map((d) => d.name).join(", ")}; összevonva: ${mg.data?.merged}; duplikátum: ${gone.status}; SG: ${sgStays.status}; T-IMG-1 → ${moved?.boot_name}; nem admin: ${dupGuest.status}`);

  // ---------- Generációk: új generációs modell és teljes újraértékelés ----------
  const gcsv = (rows) => ["id;title;brand;price;availability;link", ...rows.map(([id, t]) => `${id};${t};nike;129990;in stock;https://teszt.example/${id}`)].join("\n");
  await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: gcsv([
    ["T-GEN-16", "Nike Mercurial Vapor 16 Elite FG piros"], ["T-GEN-15", "Nike Mercurial Vapor 15 Elite FG kék"],
  ]) } });
  const seedVapor = (await call("GET", "/api/boots/mercurial-vapor-elite-fg")).data;
  const before = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const g16Before = before.find((i) => i.external_id === "T-GEN-16");
  const withGen = (await call("GET", "/api/admin/catalog/open-items?after_id=0&limit=1000&with_generation=1", { cookie: admin })).data?.items || [];
  const genBoot = { name: "Mercurial Vapor 16 Elite FG", slug: `teszt-vapor16-${stampT}`, tier: "Elite", surface: "FG", line_id: merc?.id, brand_slug: "nike" };
  const createdG = await call("POST", "/api/admin/catalog/bulk-boots", { cookie: admin, body: { boots: [genBoot] } });
  let full = (await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: 0, all: true, resync: false } })).data;
  const touchedG = new Set(full?.partner_ids || []); guard = 0;
  while (full && !full.done && guard++ < 80) {
    full = (await call("POST", "/api/admin/import/rematch", { cookie: admin, body: { after_id: full.next_after_id, all: true, resync: false } })).data;
    for (const p of full?.partner_ids || []) touchedG.add(p);
  }
  for (const p of touchedG) await call("POST", "/api/admin/import/resync", { cookie: admin, body: { partner_id: p } });
  const after16 = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const g16 = after16.find((i) => i.external_id === "T-GEN-16");
  const g15 = after16.find((i) => i.external_id === "T-GEN-15");
  const page16 = await call("GET", `/api/boots/${createdG.data?.results?.[0]?.slug}`);
  check("I-90", "Generációk szétválasztása", "a 16-os előbb a generáció nélküli modellen; a 16-os modell felvétele és a teljes újrapárosítás után átkerül, a 15-ös nem; az ár a 16-os modell oldalán",
    g16Before?.boot_id === seedVapor?.id && withGen.some((i) => i.title.startsWith("Nike Mercurial Vapor 16") && i.generation === 16)
      && createdG.data?.results?.[0]?.status === "created" && g16?.boot_id === createdG.data.results[0].boot_id
      && g15?.boot_id === seedVapor?.id && touchedG.has(tp) && page16.data?.offers?.some((o) => o.price_huf === 129990),
    `előtte: ${g16Before?.boot_name}; új modell: ${createdG.data?.results?.[0]?.status}; utána 16 → ${g16?.boot_name}, 15 → ${g15?.boot_name}; ajánlat a 16-os oldalon: ${page16.data?.offers?.length}`);

  // ---------- Automatikus rendezés: beírás, félretétel, megmarad újraimportnál ----------
  await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: gcsv([
    ["T-AUTO-1", "Nike Mercurial Vapor 16 Elite FG zöld"], ["T-AUTO-2", "Nike Phantom 6 FG"],
  ]) } });
  const autoAll = [];
  for (let after = 0, i = 0; i < 20; i++) {
    const o = (await call("GET", `/api/admin/catalog/open-items?after_id=${after}&limit=1000&scope=auto`, { cookie: admin })).data;
    autoAll.push(...(o?.items || []));
    if (!o?.next_after_id) break;
    after = o.next_after_id;
  }
  const a1 = autoAll.find((i) => i.external_id === "T-AUTO-1");
  const a2 = autoAll.find((i) => i.external_id === "T-AUTO-2");
  const vapor16 = createdG.data?.results?.[0]?.boot_id;
  const ap = await call("POST", "/api/admin/catalog/auto-apply", { cookie: admin, body: {
    assign: [{ boot_id: vapor16, item_ids: [a1?.id] }], hold: [{ reason: "nem derül ki a kategória", item_ids: [a2?.id] }] } });
  const apGuest = await call("POST", "/api/admin/catalog/auto-apply", { cookie: user, body: { hold: [{ item_ids: [a2?.id] }] } });
  const apEmpty = await call("POST", "/api/admin/catalog/auto-apply", { cookie: admin, body: {} });
  // újraimport: a döntés és a jelölés megmarad
  await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: gcsv([
    ["T-AUTO-1", "Nike Mercurial Vapor 16 Elite FG zöld"], ["T-AUTO-2", "Nike Phantom 6 FG"],
  ]) } });
  const mAfter = (await call("GET", `/api/admin/import/items?status=matched&partner_id=${tp}`, { cookie: admin })).data || [];
  const rAfter = (await call("GET", `/api/admin/import/items?status=review&partner_id=${tp}`, { cookie: admin })).data || [];
  const x1 = mAfter.find((i) => i.external_id === "T-AUTO-1");
  const x2 = rAfter.find((i) => i.external_id === "T-AUTO-2");
  const pubAll = (await call("GET", "/api/boots?all=1")).data || [];
  const pubShown = (await call("GET", "/api/boots")).data || [];
  check("I-91", "Automatikus rendezés: beírás és félretétel", "a tétel a modellhez kerül, a nem eldönthető félre (indokkal); újraimport után is így marad; nem admin 403; az ajánlat nélküli modell a listában nem látszik (?all=1-gyel igen)",
    a1 && a2 && ap.data?.changed === 2 && ap.data?.partner_ids?.includes(tp) && x1?.boot_id === vapor16 && x1?.skip_reason === "Automatikus rendezés"
      && x2?.skip_reason === "Automatikus rendezés: nem derül ki a kategória" && !x2?.boot_id && [401, 403].includes(apGuest.status) && apEmpty.status === 400
      && pubAll.length > pubShown.length && pubShown.every((b) => b.partner_count > 0),
    `beírva: ${ap.data?.changed}; T-AUTO-1 → ${x1?.boot_name} (${x1?.skip_reason}); T-AUTO-2: ${x2?.match_status} (${x2?.skip_reason}); nem admin: ${apGuest.status}; üres: ${apEmpty.status}; modellek: ${pubShown.length} látható / ${pubAll.length}`);

  // ---------- Színváltozatok: cikkszám szerint csoportosítva, saját linkkel ----------
  const vcsv = ["id;title;brand;price;availability;link;image_link;mpn",
    "T-VAR-1;Nike Mercurial Vapor 16 Elite FG Mad Ambition - piros;nike;139990;in stock;https://teszt.example/T-VAR-1;https://teszt.example/kep/v1.jpg;FQ1457-600",
    "T-VAR-2;Nike Mercurial Vapor 16 Elite FG;nike;134990;in stock;https://teszt.example/T-VAR-2;;FQ1457-600",
  ].join("\n");
  await call("POST", "/api/admin/import/upload", { cookie: admin, body: { partner_id: tp, content: vcsv } });
  const vSlug = createdG.data?.results?.[0]?.slug;
  const vPage = (await call("GET", `/api/boots/${vSlug}`)).data;
  const vGroup = vPage?.variants?.find((v) => v.code === "FQ1457-600");
  const vItem = vGroup?.offers?.[0];
  const go = await fetch(`${BASE}/api/go/i/${vItem?.item_id}?src=szinvaltozat`, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 teszt" } });
  const goBad = await fetch(`${BASE}/api/go/i/999999999`, { redirect: "manual" });
  check("I-92", "Színváltozatok a modelloldalon", "az azonos cikkszámú tételek egy színváltozatba kerülnek, saját képpel és névvel; a link a tétel saját termékoldalára visz (naplózva)",
    vGroup?.offers?.length === 2 && vGroup.label === "Mad Ambition - piros" && vGroup.image?.url === "https://teszt.example/kep/v1.jpg"
      && vItem?.price_huf === 134990 && !("product_url" in vItem) && go.status === 302 && String(go.headers.get("location")).startsWith("https://teszt.example/T-VAR-2")
      && goBad.status !== 302,
    `változatok: ${vPage?.variants?.length}; FQ1457-600: ${vGroup?.offers?.length} ajánlat, „${vGroup?.label}”; átirányítás: ${go.status} → ${go.headers.get("location")}; hibás: ${goBad.status}`);

  // ---------- Napló ----------
  r = await call("GET", "/api/admin/import/runs?limit=50", { cookie: admin });
  check("I-56", "Futásnapló", "a futások naplózva, időtartammal",
    r.status === 200 && r.data.length >= 8 && r.data.every((x) => x.finished_at && x.duration_ms !== null),
    `${r.data?.length} futás; utolsó: ${r.data?.[0]?.status}, ${r.data?.[0]?.duration_ms} ms`);

  // ---------- Ütemezett futás ----------
  // A cron nem kérésből indul, ezért belső címről nem tölthet le (SSRF-védelem).
  // Wrangler 4: /cdn-cgi/handler/scheduled; régebbi változat: /__scheduled. Az utóbbit a
  // statikus felület (SPA) is kiszolgálhatja HTML-lel, ezért a válasz típusát is nézzük.
  let sched = null;
  for (const p of ["/cdn-cgi/handler/scheduled", "/__scheduled"]) {
    try {
      const res = await fetch(`${BASE}${p}?cron=0+*/6+*+*+*`);
      if (res.status === 200 && !(res.headers.get("content-type") || "").includes("text/html")) { sched = res; break; }
    } catch { /* nincs ilyen végpont */ }
  }
  if (sched && sched.status === 200) {
    await new Promise((res) => setTimeout(res, 2500));
    r = await call("GET", "/api/admin/import/runs?limit=10", { cookie: admin });
    const cronRuns = (r.data || []).filter((x) => x.trigger_type === "cron");
    check("I-57", "Ütemezett futás (cron)", "a cron elindítja a beállított forrásokat; belső címről nem tölt le",
      cronRuns.length >= 1 && cronRuns.some((x) => x.messages_json.some((m) => m.includes("Belső hálózati"))),
      `${cronRuns.length} cron-futás; ${cronRuns.map((x) => `${x.feed_label}: ${x.status}`).join("; ")}`);
  } else {
    check("I-57", "Ütemezett futás (cron)", "a wrangler dev --test-scheduled kapcsolóval futtatható", false, "kihagyva: nincs __scheduled végpont");
  }

  // Visszaállítás: a demóforrás URL-je ne maradjon a helyi tesztszerveren
  await call("PATCH", `/api/admin/import/feeds/${bsFeed.id}`, { cookie: admin, body: { url: null } });
  await call("PATCH", `/api/admin/import/feeds/${pageFeedId}`, { cookie: admin, body: { is_active: false } });
} finally {
  server.close();
  // A tesztadatok törlése és a demópartnerek újbóli elrejtése (lásd 0009_valos_adatok.sql)
  try {
    execSync(`npx wrangler d1 execute footballhu-db --local --command "DELETE FROM partners WHERE slug LIKE 'importteszt-%'; DELETE FROM boots WHERE slug LIKE 'teszt-%'; DELETE FROM model_lines WHERE slug = 'f50' AND id NOT IN (SELECT line_id FROM boots); UPDATE partners SET is_active = 0 WHERE is_demo = 1; UPDATE partner_feeds SET is_active = 0 WHERE partner_id IN (SELECT id FROM partners WHERE is_demo = 1);"`, { cwd: APP, stdio: "ignore" });
  } catch { /* a helyi adatbázis nem érhető el */ }
}

console.table(results.map((r) => ({ ID: r.id, Teszteset: r.desc, Elvárt: r.expected, Kapott: r.actual, OK: r.ok ? "✔" : "✘" })));
console.log(`Sikeres: ${results.filter((r) => r.ok).length} / ${results.length}`);
fs.writeFileSync(path.join(APP, "tests", "import-eredmenyek.json"), JSON.stringify(results, null, 2));
