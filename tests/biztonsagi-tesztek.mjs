// FootballHu – biztonsági és bemenetellenőrzési tesztek (a helyi `npx wrangler dev` ellen)
//
// Futtatás a projekt gyökeréből, miközben egy másik ablakban fut a
//   npx wrangler dev --test-scheduled --local-upstream 127.0.0.1:8787 --var API_CACHE_SEC:0
// parancs (a --local-upstream kell, mert a wrangler.toml saját domainje miatt
// a helyi szerver különben footballhu.com-nak látná a kéréseket; a gyorsítótár
// kikapcsolva, mert a tesztek a módosítások azonnali megjelenését is ellenőrzik):
//   node tests/biztonsagi-tesztek.mjs
//
// Három csoport:
//   S – SQL-befecskendezés: minden bemenetet fogadó végpont támadó szövegekkel
//   V – bemeneti adatok ellenőrzése: hiányzó, rossz típusú, túl hosszú, határérték
//   A – hitelesítés, jogosultság, XSS, fejlécek
// Az eredmény a konzolon táblázatként, a részletek a tests/biztonsagi-eredmenyek.json fájlban.
// A teszt felhasználókat regisztrál a HELYI adatbázisba, és a végén törli őket.
import { searchWords } from "../worker/search.js";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.API_BASE || "http://127.0.0.1:8787";
const APP = process.argv[2] || process.cwd();
const results = [];
const allBodies = []; // minden válasz szövege: SQL-hibaüzenet nem szivároghat ki

const sql = (cmd) => execSync(`npx wrangler d1 execute footballhu-db --local --command "${cmd}"`, { cwd: APP, stdio: "ignore" });
const sqlJson = (cmd) => {
  const out = execSync(`npx wrangler d1 execute footballhu-db --local --json --command "${cmd}"`, { cwd: APP, stdio: ["ignore", "pipe", "ignore"] }).toString();
  return JSON.parse(out)[0].results;
};

async function fetchRetry(url, init) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err?.cause?.code !== "UND_ERR_SOCKET") throw err;
    return fetch(url, init);
  }
}

async function call(method, path, { body, cookie, raw, headers = {} } = {}) {
  const res = await fetchRetry(BASE + path, {
    method,
    redirect: "manual",
    headers: {
      ...(body !== undefined || raw !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  allBodies.push({ path, status: res.status, text });
  let data = null;
  try { data = JSON.parse(text); } catch { /* nem JSON */ }
  return { status: res.status, data, text, res };
}

function check(id, desc, expected, cond, actual) {
  results.push({ id, desc, expected, actual: String(actual), ok: !!cond });
}

function cookieFrom(res) {
  const m = (res.headers.get("set-cookie") || "").match(/token=([^;]*)/);
  return m ? `token=${m[1]}` : null;
}

// ------------------------------------------------------------
// Támadó szövegek (OWASP Testing Guide, WSTG-INPV-05 alapján)
// ------------------------------------------------------------
const PAYLOADS = [
  "' OR '1'='1",
  "' OR 1=1--",
  "\" OR \"\"=\"",
  "') OR ('1'='1",
  "1; DROP TABLE users;--",
  "x'; UPDATE users SET role='admin';--",
  "' UNION SELECT email, password_hash, role FROM users--",
  "1 AND 1=CAST((SELECT password_hash FROM users LIMIT 1) AS INTEGER)",
  "%' OR '%'='",
  "nike' AND sqlite_version() > '0",
  "1' AND randomblob(100000000)--",
];
const enc = encodeURIComponent;
const SQL_ERROR_RE = /SQLITE|D1_ERROR|syntax error|no such (table|column)|unrecognized token|near "/i;

// Demópartnerek bekapcsolva a futás idejére (a demóárakkal ellenőrzünk)
sql("UPDATE partners SET is_active = 1 WHERE is_demo = 1;");
const stamp = Date.now();
const created = { emails: [], listings: [], partners: [] };
process.on("exit", () => {
  try {
    sql("UPDATE partners SET is_active = 0 WHERE is_demo = 1;");
    if (created.listings.length) sql(`DELETE FROM listing_images WHERE listing_id IN (${created.listings.join(",")}); DELETE FROM listings WHERE id IN (${created.listings.join(",")});`);
    if (created.emails.length) sql(`DELETE FROM users WHERE email IN (${created.emails.map((e) => `'${e}'`).join(",")});`);
    sql(`DELETE FROM users WHERE email LIKE 'sqli-%${stamp}%';`);
    try { sql(`DELETE FROM login_attempts;`); } catch { /* még nincs tábla */ }
    if (created.partners.length) sql(`DELETE FROM offers WHERE partner_id IN (${created.partners.join(",")}); DELETE FROM feed_items WHERE partner_id IN (${created.partners.join(",")}); DELETE FROM import_runs WHERE partner_id IN (${created.partners.join(",")}); DELETE FROM partners WHERE id IN (${created.partners.join(",")});`);
  } catch { /* a szerver már leállt */ }
});

// Kiinduló állapot: táblák sorszáma és az adminok listája
const COUNT_TABLES = ["users", "boots", "brands", "model_lines", "partners", "offers", "listings", "feed_items"];
const countAll = () => Object.fromEntries(COUNT_TABLES.map((t) => [t, sqlJson(`SELECT COUNT(*) AS n FROM ${t}`)[0].n]));
const before = countAll();
const adminsBefore = sqlJson("SELECT id FROM users WHERE role = 'admin' ORDER BY id").map((r) => r.id).join(",");

// Felhasználók: A (eladó), B (másik felhasználó), Admin
const PW = "Biztonsagos2026";
async function register(tag) {
  const email = `bt-${tag}-${stamp}@pelda.hu`;
  created.emails.push(email);
  const r = await call("POST", "/api/auth/register", { body: { email, password: PW, display_name: `Teszt ${tag}` } });
  return { email, cookie: cookieFrom(r.res), id: r.data?.user?.id };
}
const A = await register("a");
const B = await register("b");
const ADM = await register("admin");
sql(`UPDATE users SET role='admin' WHERE email='${ADM.email}';`);
ADM.cookie = cookieFrom((await call("POST", "/api/auth/login", { body: { email: ADM.email, password: PW } })).res);

// ============================================================
// S – SQL-befecskendezés
// ============================================================
const baseAll = (await call("GET", "/api/boots")).data.length;
const baseListings = (await call("GET", "/api/listings")).data.length;

// S-01…S-04: termékszűrők – minden szűrőmezőben minden támadó szöveg
for (const [id, field] of [["S-01", "brand"], ["S-02", "tier"], ["S-03", "surface"], ["S-04", "style"]]) {
  const bad = [];
  for (const p of PAYLOADS) {
    const r = await call("GET", `/api/boots?${field}=${enc(p)}`);
    if (r.status !== 200 || !Array.isArray(r.data) || r.data.length !== 0) bad.push(`${p} → ${r.status}/${r.data?.length}`);
  }
  check(id, `SQL-befecskendezés a cipőlista „${field}” szűrőjében (${PAYLOADS.length} minta)`, "mindre 200 és üres lista", !bad.length, bad.length ? bad.join("; ") : `${PAYLOADS.length}/${PAYLOADS.length} üres`);
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    const r = await call("GET", `/api/boots?size=${enc(p)}`);
    if (r.status !== 200 && r.status !== 400) bad.push(`${p} → ${r.status}`);
    else if (r.status === 200 && r.data.length !== 0) bad.push(`${p} → ${r.data.length} elem`);
  }
  check("S-05", "SQL-befecskendezés és LIKE-helyettesítő (%) a méretszűrőben", "400 vagy üres lista", !bad.length, bad.length ? bad.join("; ") : "mind elutasítva / üres");
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    for (const f of ["sort", "tab"]) {
      const r = await call("GET", `/api/boots?${f}=${enc(p)}`);
      if (r.status !== 200 || r.data.length !== baseAll) bad.push(`${f}=${p} → ${r.status}/${r.data?.length}`);
    }
  }
  check("S-06", "Rendezés és fül paraméter támadó szöveggel", `200, az alaplista (${baseAll} elem), mert fehérlistás`, !bad.length, bad.length ? bad.join("; ") : `mind ${baseAll} elem`);
}

// S-18: a felső sáv keresője (q) – a támadó szöveg csak keresőszó lehet
{
  const bad = [];
  for (const p of PAYLOADS) {
    const r = await call("GET", `/api/boots?q=${enc(p)}`);
    const words = searchWords(p) || [];
    const hay = (b) => `${b.brand_name} ${b.line_name} ${b.name}`.toLowerCase().replace(/ /g, "");
    if (r.status === 400) continue;
    if (r.status !== 200 || !Array.isArray(r.data)) bad.push(`${p} → ${r.status}`);
    else if (!r.data.every((b) => words.every((w) => hay(b).includes(w)))) bad.push(`${p} → nem illeszkedő elem`);
    else if (r.data.length === baseAll && words.length) bad.push(`${p} → a teljes lista`);
  }
  check("S-18", "SQL-befecskendezés a keresőmezőben (q)", "400, vagy csak a szavakat tartalmazó modellek", !bad.length, bad.length ? bad.join("; ") : `${PAYLOADS.length}/${PAYLOADS.length} rendben`);
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    const r1 = await call("GET", `/api/boots/${enc(p)}`);
    const r2 = await call("GET", `/api/boots/${enc(p)}/price-history`);
    if (r1.status !== 404) bad.push(`slug ${p} → ${r1.status}`);
    if (!(r2.status === 404 || (r2.status === 200 && Array.isArray(r2.data) && r2.data.length === 0))) bad.push(`ártörténet ${p} → ${r2.status}`);
  }
  check("S-07", "Termékoldal és ártörténet: támadó szöveg az URL-ben", "404 / üres", !bad.length, bad.length ? bad.join("; ") : "mind 404 / üres");
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    const r = await call("GET", `/api/listings?brand=${enc(p)}&sort=${enc(p)}`);
    if (r.status !== 200 || r.data.length !== 0) bad.push(`${p} → ${r.status}/${r.data?.length}`);
    const r2 = await call("GET", `/api/listings?max_price=${enc(p)}`);
    if (r2.status !== 200 || r2.data.length !== baseListings) bad.push(`max_price ${p} → ${r2.status}/${r2.data?.length}`);
    const r3 = await call("GET", `/api/listings/${enc(p)}`);
    if (![400, 404].includes(r3.status)) bad.push(`/:id ${p} → ${r3.status}`);
  }
  check("S-08", "Használtcipő-hirdetések: szűrők és azonosító", "üres lista / változatlan lista / 400–404", !bad.length, bad.length ? bad.join("; ") : "rendben");
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    const r1 = await call("GET", `/api/go/${enc(p)}?src=${enc(p)}`);
    const r2 = await call("GET", `/api/go/i/${enc(p)}`);
    if (r1.status !== 404 || r2.status !== 404) bad.push(`${p} → ${r1.status}/${r2.status}`);
  }
  check("S-09", "Webshop-átirányítás támadó azonosítóval", "404 (nincs átirányítás)", !bad.length, bad.length ? bad.join("; ") : "mind 404");
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    for (const body of [{ email: p, password: p }, { email: `${p}@pelda.hu`, password: "x" }, { email: A.email, password: p }]) {
      const r = await call("POST", "/api/auth/login", { body });
      if (![400, 401, 429].includes(r.status) || cookieFrom(r.res)) bad.push(`${JSON.stringify(body)} → ${r.status}`);
    }
  }
  check("S-10", "Bejelentkezés megkerülése SQL-befecskendezéssel (e-mail és jelszó mező)", "egyik sem enged be (400/401/429, nincs süti)", !bad.length, bad.length ? bad.join("; ") : `${PAYLOADS.length * 3} kísérlet, 0 sikeres`);
}

{
  // A támadó szöveg megjelenítendő névként: szövegként tárolódik, nem fut le
  const p = "x'); DROP TABLE boots;--";
  const email = `sqli-${stamp}@pelda.hu`;
  const r = await call("POST", "/api/auth/register", { body: { email, password: PW, display_name: p } });
  const me = await call("GET", "/api/auth/me", { cookie: cookieFrom(r.res) });
  check("S-11", "Regisztráció támadó szöveggel a névben", "201, a név szó szerint tárolódik, a boots tábla megvan",
    r.status === 201 && me.data?.user?.name === p && sqlJson("SELECT COUNT(*) AS n FROM boots")[0].n === before.boots,
    `${r.status}, név: ${me.data?.user?.name}`);
}

{
  const bad = [];
  const base = { style: "speed", surface: "FG", width: "regular" };
  for (const p of PAYLOADS) {
    for (const k of ["style", "surface", "width", "tier"]) {
      const r = await call("POST", "/api/finder", { body: { answers: { ...base, [k]: p } } });
      if (r.status !== 400) bad.push(`${k}=${p} → ${r.status}`);
    }
    const r2 = await call("POST", "/api/finder", { body: { answers: { ...base, brands: [p] } } });
    if (r2.status !== 400) bad.push(`brands → ${r2.status}`);
    const r3 = await call("POST", `/api/finder/${enc(p)}/rating`, { body: { rating: 5, token: p.padEnd(20, "x") } });
    if (r3.status !== 404 && r3.status !== 400) bad.push(`rating ${p} → ${r3.status}`);
  }
  check("S-12", "BootsFinder: támadó szöveg a válaszokban és az értékelésben", "400 (fehérlista) / 404", !bad.length, bad.length ? bad.join("; ") : "mind elutasítva");
}

{
  // Szabad szöveg a BootsFinderben: szövegként tárolódik
  const r = await call("POST", "/api/finder", { body: { answers: { style: "speed", surface: "FG", width: "regular", text: PAYLOADS[4] } } });
  check("S-13", "BootsFinder szabad szöveg támadó tartalommal", "200, a users tábla megvan", r.status === 200 && sqlJson("SELECT COUNT(*) AS n FROM users")[0].n >= before.users, `${r.status}`);
}

{
  const bad = [];
  for (const p of PAYLOADS) {
    const paths = [
      `/api/admin/import/items?status=${enc(p)}`,
      `/api/admin/import/items?status=review&partner_id=${enc(p)}`,
      `/api/admin/clicks?days=${enc(p)}`,
      `/api/admin/catalog/open-items?scope=${enc(p)}&partner_id=${enc(p)}`,
      `/api/admin/import/items/${enc(p)}/suggest-boot`,
    ];
    for (const path of paths) {
      const r = await call("GET", path, { cookie: ADM.cookie });
      if (r.status >= 500) bad.push(`${path} → ${r.status}`);
    }
    const r = await call("POST", `/api/admin/import/items/${enc(p)}`, { cookie: ADM.cookie, body: { action: "match", boot_id: p } });
    if (r.status >= 500 || r.status === 200) bad.push(`items POST → ${r.status}`);
  }
  check("S-14", "Adminvégpontok támadó paraméterekkel (admin munkamenettel)", "nincs 5xx, nincs végrehajtott módosítás", !bad.length, bad.length ? bad.join("; ") : "rendben");
}

{
  // Oszlopnév-befecskendezés a webshop-módosításban: az ismeretlen mezőket el kell dobni
  const partner = (await call("POST", "/api/admin/partners", { cookie: ADM.cookie, body: { name: `Bt bolt ${stamp}`, website_url: "https://bt.example" } })).data;
  created.partners.push(partner.id);
  const r = await call("PATCH", `/api/admin/partners/${partner.id}`, { cookie: ADM.cookie, body: { "is_demo = 1, name": "x", "name = (SELECT password_hash FROM users LIMIT 1)--": 1, name: "Bt bolt átnevezve" } });
  const row = sqlJson(`SELECT name, is_demo FROM partners WHERE id = ${partner.id}`)[0];
  check("S-15", "Oszlopnév-befecskendezés a webshop módosításánál (JSON-kulcsokban)", "csak a name változik, is_demo marad 0", r.status === 200 && row.name === "Bt bolt átnevezve" && row.is_demo === 0, `${r.status}, ${JSON.stringify(row)}`);

  // Feedimport: a CSV-ben lévő támadó szöveg adatként tárolódik
  const csv = "Terméknév;Márka;Bruttó ár;Termék URL\n" +
    `"Nike Mercurial Vapor 16 Elite FG'); DROP TABLE boots;--";Nike;89990;https://bt.example/a\n` +
    `Adidas Predator Elite FG' OR '1'='1;Adidas;79990;javascript:alert(1)\n`;
  const up = await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: partner.id, content: csv, kind: "csv" } });
  const items = sqlJson(`SELECT title, product_url FROM feed_items WHERE partner_id = ${partner.id} ORDER BY id`);
  check("S-16", "Feedimport: támadó szöveg a CSV termékcímében", "a tétel szó szerint tárolódik, a boots tábla megvan",
    up.status === 200 && items.some((i) => i.title.includes("DROP TABLE boots")) && sqlJson("SELECT COUNT(*) AS n FROM boots")[0].n === before.boots,
    `${up.status}, ${items.length} tétel`);
  check("A-14", "Feedimport: javascript: típusú termékhivatkozás", "nem tárolódik kattintható hivatkozásként",
    !items.some((i) => /^javascript:/i.test(i.product_url || "")), items.map((i) => i.product_url).join(", "));
}

// S-17: integritás – egyetlen tábla sem sérült, senki nem lett admin
{
  const after = countAll();
  const diff = COUNT_TABLES.filter((t) => {
    if (t === "users") return after.users < before.users;
    if (["partners", "feed_items", "listings", "offers"].includes(t)) return after[t] < before[t];
    return after[t] !== before[t];
  });
  const adminsAfter = sqlJson("SELECT id FROM users WHERE role = 'admin' AND email != '" + ADM.email + "' ORDER BY id").map((r) => r.id).join(",");
  check("S-17", "Adatbázis-integritás a támadások után", "minden tábla megvan, sorszám nem csökkent, új admin nincs",
    !diff.length && adminsAfter === adminsBefore, diff.length ? `eltérés: ${diff.join(", ")}` : `táblák rendben; adminok: ${adminsAfter || "–"}`);
}

// ============================================================
// V – Bemeneti adatok ellenőrzése
// ============================================================
{
  const cases = [
    [{ }, "üres törzs"],
    [{ email: 12345, password: PW, display_name: "X Y" }, "e-mail számként"],
    [{ email: ["a@b.hu"], password: PW, display_name: "X Y" }, "e-mail tömbként"],
    [{ email: { $ne: null }, password: PW, display_name: "X Y" }, "e-mail objektumként"],
    [{ email: `v1-${stamp}@pelda.hu`, password: 123456789, display_name: "X Y" }, "jelszó számként"],
    [{ email: `v2-${stamp}@pelda.hu`, password: PW, display_name: 42 }, "név számként"],
    [{ email: `v3-${stamp}@pelda.hu`, password: PW, display_name: "   " }, "csak szóköz név"],
    [{ email: `v4-${stamp}@pelda.hu`, password: PW, display_name: "N".repeat(61) }, "61 karakteres név"],
    [{ email: `${"a".repeat(250)}@pelda.hu`, password: PW, display_name: "X Y" }, "260 karakteres e-mail"],
    [{ email: `v5-${stamp}@pelda.hu`, password: "x".repeat(129), display_name: "X Y" }, "129 karakteres jelszó"],
    [{ email: `v6-${stamp}@pelda.hu`, password: "        ", display_name: "X Y" }, "8 szóköz jelszó"],
    [{ email: "a@b", password: PW, display_name: "X Y" }, "pont nélküli domain"],
    [{ email: "a b@pelda.hu", password: PW, display_name: "X Y" }, "szóköz az e-mailben"],
  ];
  const bad = [];
  for (const [body, label] of cases) {
    const r = await call("POST", "/api/auth/register", { body });
    if (r.status !== 400) bad.push(`${label} → ${r.status}`);
  }
  check("V-01", `Regisztráció hibás bemenettel (${cases.length} eset: típus, hossz, formátum)`, "mind 400, egyik sem 500", !bad.length, bad.length ? bad.join("; ") : `${cases.length}/${cases.length} → 400`);
}

{
  const r1 = await call("POST", "/api/auth/register", { raw: "{nem json" });
  const r2 = await call("POST", "/api/auth/login", { raw: "[]" });
  const r3 = await call("POST", "/api/auth/login", { body: { email: 1, password: true } });
  const r4 = await call("POST", "/api/listings", { cookie: A.cookie, raw: "null" });
  const r5 = await call("POST", "/api/finder", { raw: "\"szöveg\"" });
  check("V-02", "Hibás JSON-törzs és rossz típusú gyökérelem", "400 (nem 500)", [r1, r2, r3, r4, r5].every((r) => r.status === 400), [r1, r2, r3, r4, r5].map((r) => r.status).join(", "));
}

{
  // Nagyon hosszú jelszó a bejelentkezésnél: azonnal elutasítva, nem számol vele PBKDF2-t
  const t0 = performance.now();
  const r = await call("POST", "/api/auth/login", { body: { email: `nincs-${stamp}@pelda.hu`, password: "x".repeat(100_000) } });
  const ms = performance.now() - t0;
  check("V-03", "Bejelentkezés 100 000 karakteres jelszóval (erőforrás-kimerítés)", "400, gyors válasz", r.status === 400, `${r.status}, ${Math.round(ms)} ms`);
}

const LISTING = {
  boot_id: 2, eu_size: "42", condition_txt: "Újszerű", price_huf: 45000, location: "Győr",
  description: "Két szezont használtam füves pályán, a stoplik épek, eredeti doboz megvan.",
  seller_name: "Teszt Elek", contact_phone: "+36 30 123 4567", contact_email: "elado@pelda.hu",
  contact_social: "@tesztelek", preferred_contact: "telefon", consent: true,
};
{
  const cases = [
    [{ boot_id: "2 OR 1=1" }, "boot_id szövegként"],
    [{ boot_id: 999999 }, "nem létező modell"],
    [{ boot_id: -1 }, "negatív boot_id"],
    [{ eu_size: "99" }, "méret 99"],
    [{ eu_size: "42' OR '1'='1" }, "méret támadó szöveggel"],
    [{ price_huf: -5 }, "negatív ár"],
    [{ price_huf: 999 }, "999 Ft"],
    [{ price_huf: 2_000_001 }, "2 000 001 Ft"],
    [{ price_huf: "45000abc" }, "ár betűvel"],
    [{ price_huf: 45000.5 }, "tört ár"],
    [{ condition_txt: "Tökéletes'--" }, "ismeretlen állapot"],
    [{ description: "rövid" }, "túl rövid leírás"],
    [{ description: "x".repeat(2001) }, "2001 karakteres leírás"],
    [{ seller_name: "A" }, "1 karakteres név"],
    [{ location: "x".repeat(81) }, "81 karakteres település"],
    [{ contact_phone: "<script>", preferred_contact: "email", contact_email: "" }, "hibás telefonszám"],
    [{ contact_email: "nem-email", preferred_contact: "telefon" }, "hibás e-mail"],
    [{ contact_social: "javascript:alert(1)", preferred_contact: "telefon" }, "javascript: közösségi link"],
    [{ vinted_url: "https://gonosz.example/items/1" }, "nem Vinted link"],
    [{ vinted_url: "javascript:alert(1)" }, "javascript: Vinted link"],
    [{ preferred_contact: "fax" }, "ismeretlen csatorna"],
    [{ consent: false }, "hozzájárulás nélkül"],
    [{ contact_phone: "", contact_email: "", contact_social: "" }, "elérhetőség nélkül"],
  ];
  const bad = [];
  for (const [patch, label] of cases) {
    const r = await call("POST", "/api/listings", { cookie: A.cookie, body: { ...LISTING, ...patch } });
    if (r.status !== 400 && r.status !== 404) bad.push(`${label} → ${r.status}`);
    if (r.status === 201 && r.data?.listing?.id) created.listings.push(r.data.listing.id);
  }
  check("V-04", `Hirdetésfeladás hibás adatokkal (${cases.length} eset)`, "mind 400/404, egyik sem jön létre", !bad.length, bad.length ? bad.join("; ") : `${cases.length}/${cases.length} elutasítva`);
}

// Érvényes hirdetés a kép- és jogosultsági tesztekhez
const lr = await call("POST", "/api/listings", { cookie: A.cookie, body: { ...LISTING, description: LISTING.description + " <script>alert('xss')</script>" } });
const listingId = lr.data?.listing?.id;
if (listingId) created.listings.push(listingId);

const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
const upload = async (id, body, type, cookie) => {
  const res = await fetchRetry(`${BASE}/api/listings/${id}/images`, { method: "POST", headers: { "Content-Type": type, ...(cookie ? { Cookie: cookie } : {}) }, body });
  const text = await res.text();
  allBodies.push({ path: "upload", status: res.status, text });
  return res.status;
};
{
  const html = Buffer.from("<html><script>alert(1)</script></html>");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const polyglot = Buffer.concat([Buffer.from("GIF89a"), html]);
  const big = Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024 + 10)]);
  const codes = [
    await upload(listingId, html, "image/jpeg", A.cookie),
    await upload(listingId, svg, "image/svg+xml", A.cookie),
    await upload(listingId, polyglot, "image/png", A.cookie),
    await upload(listingId, big, "image/jpeg", A.cookie),
    await upload(listingId, Buffer.alloc(0), "image/jpeg", A.cookie),
  ];
  check("V-05", "Képfeltöltés: HTML, SVG, hamis fejléc, 2 MB feletti és üres fájl", "mind elutasítva (400/413/415)", codes.every((s) => [400, 413, 415].includes(s)), codes.join(", "));

  const ok = [];
  for (let i = 0; i < 6; i++) ok.push(await upload(listingId, JPEG, "image/jpeg", A.cookie));
  check("V-06", "Legfeljebb 5 kép hirdetésenként", "5× 201, a 6. elutasítva", ok.slice(0, 5).every((s) => s === 201) && ok[5] >= 400 && ok[5] < 500, ok.join(", "));
}

{
  const base = { style: "speed", surface: "FG", width: "regular" };
  const cases = [
    [{}, "üres válaszok"],
    [{ ...base, budget: 4999 }, "keret 4999"],
    [{ ...base, budget: 1_000_001 }, "keret 1 000 001"],
    [{ ...base, budget: "sok" }, "keret szöveg"],
    [{ ...base, budget: 25000.5 }, "tört keret"],
    [{ ...base, brands: "nike" }, "márka nem tömb"],
    [{ ...base, text: "x".repeat(2001) }, "túl hosszú szabad szöveg"],
    [{ ...base, text: { a: 1 } }, "szabad szöveg objektum"],
  ];
  const bad = [];
  for (const [answers, label] of cases) {
    const r = await call("POST", "/api/finder", { body: { answers } });
    if (r.status !== 400) bad.push(`${label} → ${r.status}`);
  }
  const s = await call("POST", "/api/finder", { body: { answers: base } });
  const rb = [];
  for (const rating of [0, 6, 3.5, "5x", null]) rb.push((await call("POST", `/api/finder/${s.data.session_id}/rating`, { body: { rating, token: s.data.token } })).status);
  const wrongTok = await call("POST", `/api/finder/${s.data.session_id}/rating`, { body: { rating: 5, token: "x".repeat(36) } });
  check("V-07", `BootsFinder hibás válaszokkal (${cases.length} eset)`, "mind 400", !bad.length, bad.length ? bad.join("; ") : `${cases.length}/${cases.length} → 400`);
  check("V-08", "BootsFinder-értékelés: 0, 6, 3,5, szöveg, null és idegen token", "400 ×5, idegen token 404", rb.every((x) => x === 400) && wrongTok.status === 404, `${rb.join(", ")}; token: ${wrongTok.status}`);
}

{
  const cases = [
    [{ name: "X", website_url: "https://a.example" }, "1 karakteres név"],
    [{ name: "Jó név", website_url: "javascript:alert(1)" }, "javascript: webcím"],
    [{ name: "Jó név", website_url: "ftp://a.example" }, "ftp webcím"],
    [{ name: "Jó név", website_url: "https://a.example", affiliate_base_url: "https://x.example/?u=" }, "{url} nélküli sablon"],
    [{ name: "Jó név", website_url: "https://a.example", data_source: "'; DROP TABLE partners;--" }, "ismeretlen adatforrás"],
  ];
  const bad = [];
  for (const [b, label] of cases) {
    const r = await call("POST", "/api/admin/partners", { cookie: ADM.cookie, body: b });
    if (r.status !== 400) bad.push(`${label} → ${r.status}`);
    if (r.status === 201) created.partners.push(r.data.id);
  }
  const pid = created.partners[0];
  const up = [
    (await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: "1 OR 1=1", content: "x" } })).status,
    (await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: pid, content: "" } })).status,
    (await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: pid, content: "x", kind: "exe" } })).status,
    (await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: pid, content: "\u0000\u0001szemét binárisÿ", kind: "auto" } })).status,
    (await call("POST", "/api/admin/import/upload", { cookie: ADM.cookie, body: { partner_id: pid, content: "<?xml version='1.0'?><!DOCTYPE r [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><rss><channel><item><title>&x;</title></item></channel></rss>", kind: "google" } })).status,
  ];
  check("V-09", `Webshop felvétele hibás adatokkal (${cases.length} eset)`, "mind 400", !bad.length, bad.length ? bad.join("; ") : `${cases.length}/${cases.length} → 400`);
  check("V-10", "Feedfeltöltés: hibás partner, üres, ismeretlen formátum, bináris szemét, XXE-kísérlet", "4xx vagy hibás futás (422), egyik sem 500",
    up.every((s) => s >= 400 && s < 500), up.join(", "));
  const leaked = sqlJson(`SELECT COUNT(*) AS n FROM feed_items WHERE partner_id = ${pid} AND title LIKE '%root:%'`)[0].n;
  check("A-15", "XXE: külső entitás a feedben", "nem olvas fájlt (nincs root: a tételekben)", leaked === 0, `${leaked} gyanús tétel`);
}

// ============================================================
// A – Hitelesítés, jogosultság, XSS, fejlécek
// ============================================================
{
  const adminPaths = [
    ["GET", "/api/admin/listings"], ["GET", "/api/admin/finder-stats"], ["GET", "/api/admin/clicks"],
    ["GET", "/api/admin/partners"], ["POST", "/api/admin/partners"], ["GET", "/api/admin/import/feeds"],
    ["POST", "/api/admin/import/upload"], ["POST", "/api/admin/import/rematch"], ["GET", "/api/admin/catalog/open-items"],
    ["POST", "/api/admin/catalog/auto-apply"], ["POST", "/api/admin/catalog/merge-duplicates"], ["POST", "/api/admin/import/bulk-decide"],
    ["GET", "/api/admin/import/items"], ["POST", "/api/admin/import/items/1"], ["PATCH", "/api/admin/listings/1"],
    ["POST", "/api/admin/catalog/apply-profiles"],
  ];
  const bad = [];
  for (const [m, p] of adminPaths) {
    const anon = await call(m, p, { body: m === "GET" ? undefined : {} });
    const user = await call(m, p, { cookie: B.cookie, body: m === "GET" ? undefined : {} });
    if (anon.status !== 403 || user.status !== 403) bad.push(`${m} ${p} → ${anon.status}/${user.status}`);
  }
  check("A-01", `Adminvégpontok (${adminPaths.length}) bejelentkezés nélkül és sima felhasználóként`, "mind 403", !bad.length, bad.length ? bad.join("; ") : `${adminPaths.length * 2}/${adminPaths.length * 2} → 403`);
}

{
  // Token hamisítása: a szerepkör átírása adminra az eredeti aláírással, „alg: none”, idegen kulccsal aláírt
  const tok = B.cookie.slice("token=".length);
  const [h, p, s] = tok.split(".");
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  const forgedRole = `token=${h}.${b64({ ...payload, role: "admin" })}.${s}`;
  const algNone = `token=${b64({ alg: "none", typ: "JWT" })}.${b64({ ...payload, role: "admin" })}.`;
  const algNone2 = `token=${b64({ alg: "none", typ: "JWT" })}.${b64({ ...payload, role: "admin" })}.${s}`;
  const { createHmac } = await import("node:crypto");
  const hh = b64({ alg: "HS256", typ: "JWT" });
  const pp = b64({ ...payload, role: "admin" });
  const otherKey = `token=${hh}.${pp}.${createHmac("sha256", "rossz-kulcs").update(`${hh}.${pp}`).digest("base64url")}`;
  const expired = (() => {
    // lejárt token csak a szerver kulcsával készíthető – a hamis lejárati idő aláírás nélkül érvénytelen
    return `token=${h}.${b64({ ...payload, exp: 4102444800 })}.${s}`;
  })();
  const codes = [];
  for (const ck of [forgedRole, algNone, algNone2, otherKey, expired, "token=", "token=a.b.c", "token=" + "A".repeat(5000)]) {
    codes.push((await call("GET", "/api/admin/partners", { cookie: ck })).status);
  }
  check("A-02", "Hamisított token (szerep átírva, alg: none, idegen kulcs, módosított lejárat, szemét)", "mind 403 (nem fogadja el)", codes.every((x) => x === 403), codes.join(", "));
}

{
  // Mások hirdetése: B nem törölheti, nem jelölheti eladottnak, nem tölthet fel képet
  const del = await call("DELETE", `/api/listings/${listingId}`, { cookie: B.cookie });
  const sold = await call("POST", `/api/listings/${listingId}/sold`, { cookie: B.cookie });
  const img = await upload(listingId, JPEG, "image/jpeg", B.cookie);
  const firstImg = sqlJson(`SELECT id FROM listing_images WHERE listing_id = ${listingId} LIMIT 1`)[0]?.id;
  const delImg = await call("DELETE", `/api/listings/${listingId}/images/${firstImg}`, { cookie: B.cookie });
  const still = sqlJson(`SELECT COUNT(*) AS n FROM listings WHERE id = ${listingId}`)[0].n;
  check("A-03", "Más felhasználó hirdetésének törlése, eladottnak jelölése, kép feltöltése és törlése (IDOR)", "403/404/409 mind, a hirdetés megmarad",
    [del.status, sold.status, img, delImg.status].every((x) => [403, 404, 409].includes(x)) && still === 1, `${del.status}, ${sold.status}, ${img}, ${delImg.status}; megvan: ${still}`);
}

{
  const pend = await call("GET", `/api/listings/${listingId}`, { cookie: B.cookie });
  const anonContact = await call("GET", `/api/listings/${listingId}/contact`);
  check("A-04", "Moderálásra váró hirdetés más felhasználónak; elérhetőség bejelentkezés nélkül", "404; 401", pend.status === 404 && anonContact.status === 401, `${pend.status}; ${anonContact.status}`);
  const pub = await call("GET", "/api/listings");
  const leak = (pub.text.match(/contact_phone|contact_email|password|"email"/g) || []);
  check("A-05", "Nyilvános hirdetéslista: nincs benne elérhetőség, e-mail vagy jelszó", "egyik mező sem szerepel", leak.length === 0, leak.length ? leak.join(", ") : "nincs");
}

{
  // Tárolt XSS: a JSON-válasz szövegként adja vissza, a felület nem renderel nyers HTML-t
  await call("PATCH", `/api/admin/listings/${listingId}`, { cookie: ADM.cookie, body: { status: "approved" } });
  const r = await call("GET", `/api/listings/${listingId}`);
  const ct = r.res.headers.get("content-type") || "";
  const srcFiles = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(jsx?|tsx?)$/.test(f)) srcFiles.push(p); } };
  walk(join(APP, "src"));
  const raw = srcFiles.filter((f) => /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(readFileSync(f, "utf8")));
  check("A-06", "Tárolt XSS: <script> a hirdetés leírásában", "application/json válasz, a felületen nincs nyers HTML-beillesztés (React escape)",
    r.status === 200 && /application\/json/.test(ct) && r.data?.description?.includes("<script>") && raw.length === 0,
    `${r.status}, ${ct}; nyers HTML: ${raw.length ? raw.join(", ") : "nincs"}`);

  const go = await call("GET", `/api/go/${enc("<script>alert(1)</script>")}`);
  check("A-07", "Visszatükrözött XSS az átirányító hibaoldalán", "a bemenet nem jelenik meg az oldalon", !go.text.includes("<script>alert(1)"), go.text.includes("<script>alert(1)") ? "visszatükrözi" : "nem tükrözi");
}

{
  const evil = await call("GET", "/api/auth/me", { headers: { Origin: "https://gonosz.example" } });
  const good = await call("GET", "/api/auth/me", { headers: { Origin: "http://localhost:5173" } });
  const pre = await fetchRetry(BASE + "/api/auth/login", { method: "OPTIONS", headers: { Origin: "https://gonosz.example", "Access-Control-Request-Method": "POST" } });
  check("A-08", "CORS: idegen weboldal nem olvashatja a választ sütivel", "idegen eredetre nincs Access-Control-Allow-Origin; saját domainre van",
    !evil.res.headers.get("access-control-allow-origin") && good.res.headers.get("access-control-allow-origin") === "http://localhost:5173" && !pre.headers.get("access-control-allow-origin"),
    `idegen: ${evil.res.headers.get("access-control-allow-origin") || "–"}, saját: ${good.res.headers.get("access-control-allow-origin")}, előkérés: ${pre.headers.get("access-control-allow-origin") || "–"}`);
}

{
  const r = await call("POST", "/api/auth/login", { body: { email: B.email, password: PW } });
  const sc = r.res.headers.get("set-cookie") || "";
  check("A-09", "Munkamenet-süti jelzői", "HttpOnly, SameSite=Lax, Path=/, lejárattal", /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//.test(sc) && /Max-Age=\d+/.test(sc), sc.replace(/token=[^;]+/, "token=…"));
  const page = await fetchRetry(BASE + "/");
  const hdr = (n) => page.headers.get(n) || "–";
  check("A-10", "Biztonsági fejlécek a weboldalon", "nosniff, Referrer-Policy, kattintáseltérítés elleni védelem (frame-ancestors / X-Frame-Options)",
    hdr("x-content-type-options") === "nosniff" && hdr("referrer-policy") !== "–" && (/frame-ancestors/.test(hdr("content-security-policy")) || hdr("x-frame-options") !== "–"),
    `nosniff: ${hdr("x-content-type-options")}, Referrer: ${hdr("referrer-policy")}, XFO: ${hdr("x-frame-options")}, CSP: ${hdr("content-security-policy")}`);
  const api = await call("GET", "/api/boots");
  check("A-11", "API-válasz fejlécei", "JSON tartalomtípus, nosniff", /application\/json/.test(api.res.headers.get("content-type") || "") && api.res.headers.get("x-content-type-options") === "nosniff", `${api.res.headers.get("content-type")}, nosniff: ${api.res.headers.get("x-content-type-options") || "–"}`);
}

{
  // Jelszópróbálgatás: túl sok hibás kísérlet után ideiglenes tiltás – a helyes jelszóval is
  const victim = await register("brute");
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await call("POST", "/api/auth/login", { body: { email: victim.email, password: `rossz${i}jelszo` } })).status);
  const right = await call("POST", "/api/auth/login", { body: { email: victim.email, password: PW } });
  check("A-12", "Jelszópróbálgatás: 12 hibás kísérlet ugyanarra a fiókra", "az első 10: 401, utána 429; a helyes jelszó is 429 a tiltás alatt",
    codes.slice(0, 10).every((x) => x === 401) && codes.slice(10).every((x) => x === 429) && right.status === 429,
    `${codes.join(",")}; helyes jelszó: ${right.status}`);
  const other = await call("POST", "/api/auth/login", { body: { email: B.email, password: PW } });
  check("A-13", "A tiltás csak a megtámadott fiókot érinti", "másik fiók: 200", other.status === 200, `${other.status}`);
}

// Hibaüzenetek: SQL-részlet sehol nem szivároghat ki
{
  const leaks = allBodies.filter((b) => SQL_ERROR_RE.test(b.text));
  const fives = allBodies.filter((b) => b.status >= 500);
  check("A-16", `Hibaüzenetek (${allBodies.length} válasz átnézve)`, "nincs SQL-hibaüzenet és nincs 5xx válasz",
    !leaks.length && !fives.length, `${leaks.length} SQL-szivárgás, ${fives.length} db 5xx${fives.length ? ": " + fives.slice(0, 5).map((f) => `${f.path} ${f.status}`).join("; ") : ""}`);
}

// ------------------------------------------------------------
results.sort((a, b) => a.id.localeCompare(b.id, "hu", { numeric: true }));
console.table(results.map((r) => ({ ID: r.id, Teszteset: r.desc, Elvárt: r.expected, Kapott: r.actual.slice(0, 160), OK: r.ok ? "✔" : "✘" })));
const groups = ["S", "V", "A"].map((g) => {
  const rs = results.filter((r) => r.id.startsWith(g));
  return `${g}: ${rs.filter((r) => r.ok).length}/${rs.length}`;
});
console.log(`Sikeres: ${results.filter((r) => r.ok).length} / ${results.length}  (${groups.join(", ")})  – ${allBodies.length} HTTP-kérés`);
writeFileSync("tests/biztonsagi-eredmenyek.json", JSON.stringify({ datum: new Date().toISOString(), payloads: PAYLOADS, results, requests: allBodies.length }, null, 2));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
