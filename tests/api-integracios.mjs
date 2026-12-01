// FootballHu – API integrációs tesztek (a helyi `npx wrangler dev` ellen)
//
// Futtatás a projekt gyökeréből, miközben egy másik ablakban fut a
//   npx wrangler dev --test-scheduled --local-upstream 127.0.0.1:8787 --var API_CACHE_SEC:0
// parancs (a --local-upstream kell, mert a wrangler.toml saját domainje miatt
// a helyi szerver különben footballhu.com-nak látná a kéréseket; a gyorsítótár
// kikapcsolva, mert a tesztek a módosítások azonnali megjelenését is ellenőrzik):
//   node tests/api-integracios.mjs
// Az eredmény a konzolon táblázatként jelenik meg, a részletek a tests/eredmenyek.json fájlba kerülnek.
// A teszt két új felhasználót regisztrál a HELYI adatbázisba, és az egyiket adminná teszi.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const BASE = process.env.API_BASE || "http://127.0.0.1:8787";
const APP = process.argv[2] || process.cwd();
const results = [];

function cookieFrom(res) {
  const sc = res.headers.get("set-cookie") || "";
  const m = sc.match(/token=([^;]*)/);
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

async function call(method, path, { body, cookie } = {}) {
  const t0 = performance.now();
  const res = await fetchRetry(BASE + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ms = performance.now() - t0;
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data, res, ms };
}

function check(id, desc, expected, cond, actual) {
  results.push({ id, desc, expected, actual, ok: !!cond });
}

// A 0009-es migráció óta a demópartnerek rejtettek (valós adatokra álltunk át).
// A tesztek a demóárakkal dolgoznak, ezért a futás idejére visszakapcsoljuk őket,
// a végén (hiba esetén is) újra elrejtjük.
const d1 = (cmd) => execSync(`npx wrangler d1 execute footballhu-db --local --command "${cmd}"`, { cwd: APP, stdio: "ignore" });
d1("UPDATE partners SET is_active = 1 WHERE is_demo = 1;");
process.on("exit", () => { try { d1("UPDATE partners SET is_active = 0 WHERE is_demo = 1;"); } catch { /* a szerver már leállt */ } });

const email = `teszt${Date.now()}@pelda.hu`;
const email2 = `masik${Date.now()}@pelda.hu`;

// ---------- Termékvégpontok ----------
const health = await call("GET", "/api/health");
let r = await call("GET", "/api/boots");
check("I-01", "Összes cipő lekérése", `200, ${health.data?.boots} elem (az adatbázis szerint)`, r.status === 200 && r.data.length === health.data?.boots, `${r.status}, ${r.data?.length} elem`);

r = await call("GET", "/api/boots?brand=nike");
check("I-02", "Szűrés márkára (nike)", "csak Nike", r.status === 200 && r.data.length > 0 && r.data.every(b => b.brand_slug === "nike"), `${r.data.length} elem, mind Nike: ${r.data.every(b => b.brand_slug === "nike")}`);

r = await call("GET", "/api/boots?tier=Pro&surface=AG");
check("I-03", "Két feltétel együtt (Pro + AG)", "nem üres, minden elem Pro és AG", r.status === 200 && r.data.length > 0 && r.data.every(b => b.tier === "Pro" && b.surface === "AG"), `${r.data.length} elem: ${r.data.map(b=>b.name).join(", ")}`);

r = await call("GET", "/api/boots?size=42");
check("I-04", "Méretszűrés (42)", "200, nem üres", r.status === 200 && r.data.length > 0, `${r.data.length} elem`);

r = await call("GET", "/api/boots?brand=nemletezo");
check("I-05", "Nem létező márka", "200, üres lista", r.status === 200 && r.data.length === 0, `${r.status}, ${r.data.length} elem`);

r = await call("GET", "/api/boots/mercurial-vapor-elite-fg");
const prices = (r.data?.offers || []).map(o => o.price_huf);
const sorted = [...prices].sort((a, b) => a - b);
check("I-06", "Részletek: ajánlatok ár szerint növekvő sorrendben", "rendezett lista", r.status === 200 && JSON.stringify(prices) === JSON.stringify(sorted), prices.join(" ≤ "));

r = await call("GET", "/api/boots/nemletezo");
check("I-07", "Nem létező modell", "404", r.status === 404, `${r.status}`);

r = await call("GET", "/api/boots?brand=" + encodeURIComponent("nike' OR 1=1 --"));
check("I-08", "SQL injection kísérlet a márka paraméterben", "200, üres lista", r.status === 200 && r.data.length === 0, `${r.status}, ${r.data.length} elem`);

// I-95: a felső sáv keresője (/webshop?q=… → /api/boots?q=…)
{
  const hay = (b) => `${b.brand_name} ${b.line_name} ${b.name}`.toLowerCase().replace(/ /g, "");
  const a = await call("GET", "/api/boots?q=mercurial");
  const b2 = await call("GET", "/api/boots?q=" + encodeURIComponent("Nike Vapor elite"));
  const c2 = await call("GET", "/api/boots?q=xyzqwv");
  const d2 = await call("GET", "/api/boots?q=a");
  check("I-95", "Keresés a modellek között (q)", "„mercurial”: nem üres, mind Mercurial; több szó: mind illeszkedik; értelmetlen szó: üres; 1 karakter: 400",
    a.status === 200 && a.data.length > 0 && a.data.every((x) => hay(x).includes("mercurial")) &&
    b2.status === 200 && b2.data.length > 0 && b2.data.every((x) => ["nike", "vapor", "elite"].every((w) => hay(x).includes(w))) &&
    c2.status === 200 && c2.data.length === 0 && d2.status === 400,
    `${a.data?.length} / ${b2.data?.length} / ${c2.data?.length} elem; 1 karakter: ${d2.status}`);
}

// I-96: rendezés (népszerűség, ár, név) – fehérlistás értékek
{
  const get = async (s) => (await call("GET", "/api/boots?tab=all" + (s ? "&sort=" + s : ""))).data;
  const asc = await get("price_asc"), desc = await get("price_desc"), nm = await get("name"), nd = await get("name_desc"), bad = await get("1;DROP");
  const priced = (l) => l.filter((x) => x.min_price != null).map((x) => x.min_price);
  const sortedBy = (a, f) => a.every((v, i) => i === 0 || f(a[i - 1], v));
  const names = (l) => l.map((x) => x.name.toLowerCase());
  check("I-96", "Rendezés ár és név szerint", "növekvő/csökkenő ár, A–Z és Z–A név; ismeretlen érték: alapértelmezett sorrend",
    sortedBy(priced(asc), (a, b) => a <= b) && sortedBy(priced(desc), (a, b) => a >= b) &&
    sortedBy(names(nm), (a, b) => a <= b) && sortedBy(names(nd), (a, b) => a >= b) &&
    Array.isArray(bad) && bad.length === asc.length,
    `${asc.length} elem; legolcsóbb ${asc[0]?.min_price}, legdrágább ${desc[0]?.min_price}`);
}

r = await call("GET", "/api/nincsilyen");
check("I-09", "Nem létező API végpont", "404", r.status === 404, `${r.status}`);

// ---------- Autentikáció ----------
r = await call("POST", "/api/auth/register", { body: { email, password: "Biztonsagos2026", display_name: "Teszt Felhasználó" } });
const cookieA = cookieFrom(r.res);
const setCookie = r.res.headers.get("set-cookie") || "";
check("I-10", "Érvényes regisztráció", "201, HttpOnly süti", r.status === 201 && /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie), `${r.status}, HttpOnly: ${/HttpOnly/i.test(setCookie)}, SameSite=Lax: ${/SameSite=Lax/i.test(setCookie)}`);
const registerMs = r.ms;

r = await call("POST", "/api/auth/register", { body: { email, password: "Biztonsagos2026", display_name: "Duplikált" } });
check("I-11", "Foglalt e-mail cím", "409", r.status === 409, `${r.status}`);

r = await call("POST", "/api/auth/register", { body: { email: email2, password: "rovid", display_name: "X" } });
check("I-12", "8 karakternél rövidebb jelszó", "400", r.status === 400, `${r.status}`);

r = await call("POST", "/api/auth/register", { body: { email: "nememail", password: "Biztonsagos2026", display_name: "X" } });
check("I-13", "Érvénytelen e-mail formátum", "400", r.status === 400, `${r.status}`);

r = await call("POST", "/api/auth/login", { body: { email, password: "Biztonsagos2026" } });
check("I-14", "Helyes bejelentkezés", "200, süti", r.status === 200 && !!cookieFrom(r.res), `${r.status}`);
const loginMs = r.ms;

const wrongPw = await call("POST", "/api/auth/login", { body: { email, password: "rosszjelszo" } });
const noUser = await call("POST", "/api/auth/login", { body: { email: "nincs@pelda.hu", password: "rosszjelszo" } });
check("I-15", "Hibás jelszó", "401", wrongPw.status === 401, `${wrongPw.status}`);
check("I-16", "Nem létező fiók: azonos üzenet, mint hibás jelszónál", "azonos hibaüzenet", noUser.status === 401 && noUser.data.error === wrongPw.data.error, `„${noUser.data.error}”`);

r = await call("GET", "/api/auth/me");
check("I-17", "Munkamenet lekérdezése süti nélkül", "user: null", r.status === 200 && r.data.user === null, JSON.stringify(r.data));

r = await call("GET", "/api/auth/me", { cookie: cookieA });
check("I-18", "Munkamenet lekérdezése sütivel", "a felhasználó adatai", r.status === 200 && r.data.user?.email === email, `${r.data.user?.email}`);

const forged = cookieA.slice(0, -4) + "AAAA";
r = await call("GET", "/api/auth/me", { cookie: forged });
check("I-19", "Meghamisított token (aláírás módosítva)", "user: null", r.status === 200 && r.data.user === null, JSON.stringify(r.data));

// ---------- Jogosultságok, hirdetések ----------
const LISTING = {
  boot_id: 2, eu_size: "42", condition_txt: "Újszerű", price_huf: 45000, location: "Győr",
  description: "Két szezont használtam füves pályán, a stoplik épek, eredeti doboz megvan.",
  seller_name: "Teszt Elek", contact_phone: "+36 30 123 4567", contact_email: "elado@pelda.hu",
  contact_social: "@tesztelek", preferred_contact: "instagram",
  vinted_url: "https://www.vinted.hu/items/123-mercurial", consent: true,
};
// 1×1 képpontos JPEG
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
const upload = (id, body, type, cookie) => fetchRetry(`${BASE}/api/listings/${id}/images`, {
  method: "POST", headers: { "Content-Type": type, ...(cookie ? { Cookie: cookie } : {}) }, body,
});

r = await call("POST", "/api/listings", { body: LISTING });
check("I-20", "Hirdetésfeladás bejelentkezés nélkül", "401", r.status === 401, `${r.status}`);

r = await call("POST", "/api/listings", { cookie: cookieA, body: LISTING });
const listingId = r.data?.listing?.id;
check("I-21", "Részletes hirdetés feladása bejelentkezve", "201, státusz: pending", r.status === 201 && r.data.listing.status === "pending", `${r.status}, ${r.data?.listing?.status}`);

r = await call("POST", "/api/listings", { cookie: cookieA, body: { ...LISTING, price_huf: "-5" } });
check("I-22", "Negatív ár", "400", r.status === 400, `${r.status}`);

// Képfeltöltés
let up = await upload(listingId, JPEG, "image/jpeg", cookieA);
const imageId = (await up.json().catch(() => ({}))).id;
const upOk = up.status === 201;
up = await upload(listingId, Buffer.from("<html>nem kép</html>"), "image/jpeg", cookieA);
check("I-67", "Képfeltöltés: valódi JPEG elfogadva, álcázott fájl elutasítva", "201, majd 415", upOk && up.status === 415, `${upOk ? 201 : "hiba"}, ${up.status}`);

let img = await fetchRetry(`${BASE}/api/listing-images/${imageId}`);
const imgOwner = await fetchRetry(`${BASE}/api/listing-images/${imageId}`, { headers: { Cookie: cookieA } });
check("I-68", "Moderálás előtti kép", "kívülállónak 404, a feladónak 200", img.status === 404 && imgOwner.status === 200, `${img.status}, ${imgOwner.status}`);

r = await call("GET", "/api/boots/mercurial-vapor-elite-fg");
check("I-23", "Moderálásra váró hirdetés a nyilvános oldalon", "nem jelenik meg", !(r.data.listings || []).some(l => l.id === listingId), `${(r.data.listings || []).length} nyilvános hirdetés`);

// második felhasználó
r = await call("POST", "/api/auth/register", { body: { email: email2, password: "Masikjelszo2026", display_name: "Másik" } });
const cookieB = cookieFrom(r.res);
r = await call("DELETE", `/api/listings/${listingId}`, { cookie: cookieB });
check("I-24", "Más felhasználó hirdetésének törlése", "404", r.status === 404, `${r.status}`);
up = await upload(listingId, JPEG, "image/jpeg", cookieB);
check("I-69", "Kép feltöltése más hirdetéséhez", "404", up.status === 404, `${up.status}`);

r = await call("GET", "/api/admin/listings", { cookie: cookieA });
check("I-25", "Admin végpont sima felhasználóval", "403", r.status === 403, `${r.status}`);

// admin jog
execSync(`npx wrangler d1 execute footballhu-db --local --command "UPDATE users SET role='admin' WHERE email='${email2}';"`, { cwd: APP, stdio: "ignore" });
r = await call("POST", "/api/auth/login", { body: { email: email2, password: "Masikjelszo2026" } });
const cookieAdmin = cookieFrom(r.res);
r = await call("GET", "/api/admin/listings", { cookie: cookieAdmin });
const adminRow = (r.data || []).find((l) => l.id === listingId);
check("I-26", "Admin: moderálásra váró hirdetések", "200, a hirdetés szerepel képpel és elérhetőséggel",
  r.status === 200 && adminRow && adminRow.images.length === 1 && adminRow.contact_phone === LISTING.contact_phone,
  `${r.status}, ${r.data?.length} db, kép: ${adminRow?.images?.length}`);

r = await call("PATCH", `/api/admin/listings/${listingId}`, { cookie: cookieAdmin, body: { status: "approved" } });
const pub = await call("GET", "/api/boots/mercurial-vapor-elite-fg");
check("I-27", "Jóváhagyott hirdetés a nyilvános oldalon", "megjelenik, borítóképpel", r.status === 200 && pub.data.listings.some(l => l.id === listingId && l.image_id === imageId), `${r.status}, látható: ${pub.data.listings.some(l => l.id === listingId)}`);

// Nyilvános lista, részletek, elérhetőség
r = await call("GET", "/api/listings?brand=nike&size=42&max_price=50000");
const inList = (r.data || []).find((l) => l.id === listingId);
check("I-70", "Használt hirdetések listája szűrőkkel", "a hirdetés benne van, elérhetőség nélkül",
  r.status === 200 && inList && !("contact_phone" in inList) && !("user_id" in inList), `${r.status}, ${r.data?.length} db`);
r = await call("GET", "/api/listings?max_price=10000");
const outOfBudget = !(r.data || []).some((l) => l.id === listingId);

r = await call("GET", `/api/listings/${listingId}`);
check("I-71", "Hirdetés részletei", "leírás, Vinted-link, 1 kép, elérhetőség nélkül; árszűrő kizárja",
  r.status === 200 && r.data.description === LISTING.description && r.data.vinted_url === LISTING.vinted_url &&
  r.data.images.length === 1 && !("contact_phone" in r.data) && outOfBudget,
  `${r.status}, képek: ${r.data?.images?.length}, árszűrő kizárja: ${outOfBudget}`);

r = await call("GET", `/api/listings/${listingId}/contact`);
const anon = r.status;
r = await call("GET", `/api/listings/${listingId}/contact`, { cookie: cookieB });
check("I-72", "Elérhetőség csak bejelentkezve", "névtelenül 401, bejelentkezve 200 a megadott adatokkal",
  anon === 401 && r.status === 200 && r.data.contact_phone === LISTING.contact_phone && r.data.preferred_contact === "instagram",
  `${anon}, ${r.status}`);

img = await fetchRetry(`${BASE}/api/listing-images/${imageId}`);
check("I-73", "Jóváhagyott hirdetés képe", "200, image/jpeg, nyilvánosan gyorsítótárazható",
  img.status === 200 && img.headers.get("content-type") === "image/jpeg" && /public/.test(img.headers.get("cache-control") || ""),
  `${img.status}, ${img.headers.get("content-type")}, ${img.headers.get("cache-control")}`);

// Moderáció: csak érvényes állapotátmenetek (H-11)
r = await call("PATCH", `/api/admin/listings/${listingId}`, { cookie: cookieAdmin, body: { status: "pending" } });
check("I-58", "Érvénytelen állapotváltás (jóváhagyott → függő)", "409", r.status === 409, `${r.status}: ${r.data?.error}`);
r = await call("POST", `/api/listings/${listingId}/sold`, { cookie: cookieB });
const othersSold = r.status;
r = await call("POST", `/api/listings/${listingId}/sold`, { cookie: cookieA });
const soldOk = r.status === 200;
r = await call("PATCH", `/api/admin/listings/${listingId}`, { cookie: cookieAdmin, body: { status: "approved" } });
check("I-59", "Eladottnak jelölés a feladó által, utána lezárt", "más: 409, feladó: 200, utána bármi 409",
  othersSold === 409 && soldOk && r.status === 409, `más: ${othersSold}, feladó: ${soldOk}, utána: ${r.status}`);

r = await call("DELETE", `/api/listings/${listingId}`, { cookie: cookieA });
img = await fetchRetry(`${BASE}/api/listing-images/${imageId}`, { headers: { Cookie: cookieAdmin } });
check("I-28", "Saját hirdetés törlése a képekkel együtt", "200, utána a kép 404", r.status === 200 && img.status === 404, `${r.status}, kép: ${img.status}`);

// Hirdetés bemeneti ellenőrzése
const badListings = [
  { ...LISTING, price_huf: 10 },
  { ...LISTING, eu_size: "nagy" },
  { ...LISTING, boot_id: 9999 },
  { ...LISTING, description: "rövid" },
  { ...LISTING, contact_phone: "", contact_email: "", contact_social: "" },
  { ...LISTING, vinted_url: "https://gonosz.example/vinted" },
  { ...LISTING, consent: false },
  { ...LISTING, contact_social: "", preferred_contact: "instagram" },
];
const badCodes = [];
for (const b of badListings) badCodes.push((await call("POST", "/api/listings", { cookie: cookieA, body: b })).status);
check("I-60", "Hirdetés érvénytelen adatokkal (ár, méret, modell, leírás, elérhetőség, Vinted, hozzájárulás)", "mind 400", badCodes.every((x) => x === 400), badCodes.join(", "));

// ---------- BootsFinder ----------
const answers = { style: "speed", surface: "AG", width: "regular", brands: [], tier: "Academy", budget: 40000, text: "Heti kétszer játszom műfüvön." };
r = await call("POST", "/api/finder", { body: { answers } });
const finder = r.data;
const inBudget = finder?.relaxed_budget || (finder?.results || []).every((x) => x.min_price <= 40000);
check("I-29", "BootsFinder-ajánlás érvényes válaszokkal", "200, 1–5 találat, a keretben, indoklással",
  r.status === 200 && finder.results.length >= 1 && finder.results.length <= 5 && inBudget && finder.results.every((x) => x.reasons.length + x.cautions.length > 0 || x.ai_reason),
  `${r.status}, ${finder?.results?.length} találat, MI: ${finder?.ai_used}, keretben: ${inBudget}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, surface: "MIX" } } });
check("I-30", "BootsFinder érvénytelen válasszal", "400", r.status === 400, `${r.status}: ${r.data?.error}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, surface: "IC", budget: null, text: "" } } });
check("I-31", "Teremre csak termes vagy kispályás cipő", "minden találat IC vagy TF",
  r.status === 200 && r.data.results.length > 0 && r.data.results.every((x) => ["IC", "TF"].includes(x.surface)),
  r.data?.results?.map((x) => x.surface).join(", "));

r = await call("POST", `/api/finder/${finder.session_id}/rating`, { body: { token: "rossz-azonosito-0000000", rating: 5 } });
check("I-32", "Értékelés hibás azonosítóval", "404", r.status === 404, `${r.status}`);

r = await call("POST", `/api/finder/${finder.session_id}/rating`, { body: { token: finder.token, rating: 7 } });
check("I-33", "Értékelés tartományon kívüli értékkel", "400", r.status === 400, `${r.status}`);

r = await call("POST", `/api/finder/${finder.session_id}/rating`, { body: { token: finder.token, rating: 4, comment: "Hasznos lista." } });
check("I-34", "Érvényes értékelés", "200", r.status === 200, `${r.status}`);

r = await call("GET", "/api/admin/finder-stats", { cookie: cookieA });
check("I-35", "Értékelési statisztika sima felhasználóval", "403", r.status === 403, `${r.status}`);

r = await call("GET", "/api/admin/finder-stats", { cookie: cookieAdmin });
check("I-36", "Értékelési statisztika adminisztrátorként", "200, a kitöltések és az értékelés benne",
  r.status === 200 && r.data.sessions >= 2 && r.data.rated >= 1,
  `${r.status}, ${r.data?.sessions} kitöltés, ${r.data?.rated} értékelt, átlag: ${r.data?.avg}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, surface: "IC", brands: ["puma"], budget: null, text: "" } } });
check("I-37", "Márkaszűrés (csak Puma)", "minden találat Puma, nincs lazítás",
  r.status === 200 && r.data.results.length > 0 && !r.data.relaxed_brand && r.data.results.every((x) => x.brand_slug === "puma"),
  `${r.status}: ${r.data?.results?.map((x) => x.brand_slug).join(", ")}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, surface: "IC", brands: ["adidas"], budget: 20000, text: "" } } });
check("I-38", "Márka lazítása, ha a márkától nincs a keretbe férő modell", "relaxed_brand, a keret marad",
  r.status === 200 && r.data.relaxed_brand === true && r.data.relaxed_budget === false && r.data.results.every((x) => x.min_price <= 20000),
  `${r.status}, márka lazítva: ${r.data?.relaxed_brand}, keret lazítva: ${r.data?.relaxed_budget}, árak: ${r.data?.results?.map((x) => x.min_price).join(", ")}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, style: "power", surface: "SG", tier: "auto", budget: null, text: "" } } });
check("I-39", "Fémstoplis (SG) választása", "csak SG, FG vagy MG talp, köztük az SG modell",
  r.status === 200 && r.data.results.every((x) => ["SG", "FG", "MG"].includes(x.surface)) && r.data.results.some((x) => x.surface === "SG"),
  `${r.status}: ${r.data?.results?.map((x) => x.surface).join(", ")}`);

r = await call("POST", "/api/finder", { body: { answers: { ...answers, surface: "MG", budget: null, text: "" } } });
check("I-40", "Vegyes talp (MG) választása", "nincs termes vagy fémstoplis találat, van MG modell",
  r.status === 200 && r.data.results.every((x) => !["IC", "SG"].includes(x.surface)) && r.data.results.some((x) => x.surface === "MG"),
  `${r.status}: ${r.data?.results?.map((x) => x.surface).join(", ")}`);

// ---------- Biztonság: CORS és hibakezelés (H-08, H-10) ----------
let res = await fetchRetry(BASE + "/api/auth/me", { headers: { Origin: "https://gonosz-oldal.example" } });
const foreignAcao = res.headers.get("access-control-allow-origin");
res = await fetchRetry(BASE + "/api/auth/me", { headers: { Origin: "http://localhost:5173" } });
const ownAcao = res.headers.get("access-control-allow-origin");
check("I-61", "CORS csak a saját felületeknek", "idegen: nincs engedély, saját: igen",
  !foreignAcao && ownAcao === "http://localhost:5173", `idegen: ${foreignAcao}, saját: ${ownAcao}`);

res = await fetchRetry(BASE + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{hibás json" });
const badJson = await res.json().catch(() => null);
check("I-62", "Hibás JSON-törzs", "400, JSON-hibaüzenet", res.status === 400 && typeof badJson?.error === "string", `${res.status}: ${badJson?.error}`);

// ---------- Partnerhivatkozás (F-35) ----------
const sql = (cmd) => execSync(`npx wrangler d1 execute footballhu-db --local --json --command "${cmd}"`, { cwd: APP, encoding: "utf8" });
sql("INSERT INTO offers (boot_id, partner_id, price_huf, product_url, is_current, note) VALUES (2, 5, 99999, 'https://bolt.example/termek?id=7', 0, 'teszt-go'), (2, 5, 99999, 'javascript:alert(1)', 0, 'teszt-go');");
const ids = JSON.parse(sql("SELECT id, product_url FROM offers WHERE note = 'teszt-go' ORDER BY id DESC LIMIT 2;"))[0].results;
const goodId = ids.find((x) => x.product_url.startsWith("https"))?.id;
const evilId = ids.find((x) => x.product_url.startsWith("javascript"))?.id;

const clicksBefore = (await call("GET", "/api/admin/clicks?days=1", { cookie: cookieAdmin })).data?.total ?? 0;
res = await fetchRetry(`${BASE}/api/go/${goodId}?src=termekoldal`, { redirect: "manual" });
const loc = res.headers.get("location") || "";
check("I-63", "Partnerhivatkozás átirányít UTM-paraméterekkel", "302, a bolt címe utm_source=footballhu és utm_content=termekoldal paraméterrel",
  res.status === 302 && loc.startsWith("https://bolt.example/termek?id=7") && loc.includes("utm_source=footballhu") && loc.includes("utm_content=termekoldal"),
  `${res.status} → ${loc}`);

await fetchRetry(`${BASE}/api/go/${goodId}?src=termekoldal`, { redirect: "manual", headers: { "User-Agent": "Googlebot/2.1" } });
await new Promise((ok) => setTimeout(ok, 300));
r = await call("GET", "/api/admin/clicks?days=1", { cookie: cookieAdmin });
check("I-64", "Kattintás naplózása, robot nélkül", "+1 kattintás (a Googlebot nem számít)", r.status === 200 && r.data.total === clicksBefore + 1, `előtte ${clicksBefore}, utána ${r.data?.total}`);

res = await fetchRetry(`${BASE}/api/go/${evilId}`, { redirect: "manual" });
const res2 = await fetchRetry(`${BASE}/api/go/99999999`, { redirect: "manual" });
check("I-65", "Nem http(s) cél és nem létező ajánlat", "mindkettő 404, nincs átirányítás", res.status === 404 && res2.status === 404, `${res.status}, ${res2.status}`);

r = await call("GET", "/api/admin/clicks", { cookie: cookieA });
check("I-66", "Kattintási statisztika sima felhasználóval", "403", r.status === 403, `${r.status}`);
sql("DELETE FROM offer_clicks WHERE offer_id IN (SELECT id FROM offers WHERE note = 'teszt-go'); DELETE FROM offers WHERE note = 'teszt-go';");

// ---------- Webshopok kezelése, rejtett webshop (valós adatok) ----------
r = await call("GET", "/api/admin/partners", { cookie: cookieA });
const partnersAdmin = await call("GET", "/api/admin/partners", { cookie: cookieAdmin });
check("I-74", "Webshoplista: sima felhasználó / admin", "403 / 200, a demópartnerek jelölve",
  r.status === 403 && partnersAdmin.status === 200 && partnersAdmin.data.filter((p) => p.is_demo).length === 5,
  `${r.status} / ${partnersAdmin.status}, demó: ${partnersAdmin.data?.filter((p) => p.is_demo).length}`);

const before = (await call("GET", "/api/boots/mercurial-vapor-elite-fg")).data;
const hiddenPartner = before.offers[0];
const hp = partnersAdmin.data.find((p) => p.slug === hiddenPartner.partner_slug);
await call("PATCH", `/api/admin/partners/${hp.id}`, { cookie: cookieAdmin, body: { is_active: false } });
const after = (await call("GET", "/api/boots/mercurial-vapor-elite-fg")).data;
const listAfter = (await call("GET", "/api/boots?brand=nike")).data.find((b) => b.slug === "mercurial-vapor-elite-fg");
const histAfter = (await call("GET", "/api/boots/mercurial-vapor-elite-fg/price-history")).data;
await call("PATCH", `/api/admin/partners/${hp.id}`, { cookie: cookieAdmin, body: { is_active: true } });
check("I-75", "Rejtett webshop árai nem látszanak", "a termékoldalon, a listában és az árelőzményben sem",
  !after.offers.some((o) => o.partner_slug === hp.slug) && listAfter.partner_count === before.offers.length - 1
    && !histAfter.some((h) => h.partner_name === hp.name),
  `${hp.name} elrejtve: ${before.offers.length} → ${after.offers.length} ajánlat, lista: ${listAfter.partner_count} webshop`);

const stampP = Date.now();
r = await call("POST", "/api/admin/partners", { cookie: cookieAdmin, body: { name: `Tesztbolt ${stampP}`, website_url: "https://teszt.example/", data_source: "public_pages" } });
const badP = await call("POST", "/api/admin/partners", { cookie: cookieAdmin, body: { name: "Rossz", website_url: "ftp://teszt.example" } });
const badSrc = await call("POST", "/api/admin/partners", { cookie: cookieAdmin, body: { name: "Rossz", data_source: "demo" } });
check("I-76", "Új webshop felvétele", "201 URL-névvel; hibás webcím és tiltott adatforrás 400",
  r.status === 201 && r.data.slug === `tesztbolt-${stampP}` && badP.status === 400 && badSrc.status === 400,
  `${r.status} (${r.data?.slug}), ${badP.status}, ${badSrc.status}`);
sql(`DELETE FROM partners WHERE slug = 'tesztbolt-${stampP}';`);

// ---------- Cipőprofilok (BootsFinder: stílus, szabás, tömeg forrásolt szabályokból) ----------
{
  const anon = await call("POST", "/api/admin/catalog/apply-profiles", { cookie: cookieA, body: { dry_run: true } });
  const rules = await call("GET", "/api/admin/catalog/profiles", { cookie: cookieAdmin });
  sql("UPDATE boots SET profile_source = 'kezi' WHERE slug = 'mercurial-vapor-elite-fg';");
  let after = 0, checked = 0, manual = 0, would = 0, updated = 0;
  const byRule = {};
  for (;;) {
    const x = (await call("POST", "/api/admin/catalog/apply-profiles", { cookie: cookieAdmin, body: { after_id: after, dry_run: true } })).data;
    checked += x.checked; manual += x.manual; would += x.would_update; updated += x.updated;
    for (const [k, v] of Object.entries(x.by_rule)) byRule[k] = (byRule[k] || 0) + v;
    if (x.next_after_id == null) break;
    after = x.next_after_id;
  }
  sql("UPDATE boots SET profile_source = NULL WHERE slug = 'mercurial-vapor-elite-fg';");
  const total = JSON.parse(sql("SELECT COUNT(*) AS n FROM boots"))[0].results[0].n;
  check("I-93", "Cipőprofilok: jogosultság és szabálytábla", "sima felhasználó 403; admin: 13 szabály forrásokkal",
    anon.status === 403 && rules.status === 200 && rules.data.rules.length === 13 && Object.keys(rules.data.sources).length === 7,
    `${anon.status}; ${rules.data?.rules?.length} szabály, ${Object.keys(rules.data?.sources || {}).length} forrás`);
  check("I-94", "Cipőprofilok előnézete (dry run) a teljes katalógusra", "minden modell átnézve, nem ír, a kézi profil kimarad, minden demómodellnek van szabálya",
    checked === total && updated === 0 && would > 0 && manual === 1 && !byRule.nincs,
    `${checked}/${total} modell, ${would} változna, ${updated} írás, kézi: ${manual}, szabályok: ${JSON.stringify(byRule)}`);
}

// ---------- Zárt tesztidőszak: ne indexeljék ----------
res = await fetchRetry(BASE + "/api/health");
const robotsRes = await fetchRetry(BASE + "/robots.txt");
const robotsTxt = await robotsRes.text();
const botPage = await fetchRetry(BASE + "/bot.html");
const botHtml = await botPage.text();
check("I-77", "Keresők kizárása és a gyűjtő bemutatkozó oldala", "API: X-Robots-Tag noindex; robots.txt: Disallow: /; /bot.html elérhető",
  /noindex/.test(res.headers.get("x-robots-tag") || "") && /Disallow:\s*\/\s*$/m.test(robotsTxt) && botPage.status === 200 && botHtml.includes("FootballHuBot"),
  `API: ${res.headers.get("x-robots-tag")}; robots: ${robotsRes.status}; bot.html: ${botPage.status}`);

// ---------- Válaszidők ----------
async function timeit(path, n = 50) {
  const arr = [];
  for (let i = 0; i < n; i++) arr.push((await call("GET", path)).ms);
  arr.sort((a, b) => a - b);
  const avg = arr.reduce((s, x) => s + x, 0) / n;
  return { avg, p50: arr[Math.floor(n * 0.5)], p95: arr[Math.floor(n * 0.95)] };
}
const perf = {
  "GET /api/boots": await timeit("/api/boots"),
  "GET /api/boots?brand=nike&tier=Elite": await timeit("/api/boots?brand=nike&tier=Elite"),
  "GET /api/boots/:slug": await timeit("/api/boots/mercurial-vapor-elite-fg"),
  "GET /api/posts": await timeit("/api/posts"),
};
const loginTimes = [];
for (let i = 0; i < 10; i++) loginTimes.push((await call("POST", "/api/auth/login", { body: { email, password: "Biztonsagos2026" } })).ms);

const round = (x) => Math.round(x * 10) / 10;
console.table(results.map(r => ({ ID: r.id, Teszteset: r.desc, Elvárt: r.expected, Kapott: r.actual, OK: r.ok ? "✔" : "✘" })));
console.log(`Sikeres: ${results.filter(r => r.ok).length} / ${results.length}`);
console.table(Object.fromEntries(Object.entries(perf).map(([k, v]) => [k, { "átlag (ms)": round(v.avg), "medián (ms)": round(v.p50), "95. percentilis (ms)": round(v.p95) }])));
const loginAvg = loginTimes.reduce((a, b) => a + b, 0) / loginTimes.length;
console.log(`Bejelentkezés átlaga (10 kérés): ${round(loginAvg)} ms`);
writeFileSync("tests/eredmenyek.json", JSON.stringify({ datum: new Date().toISOString(), results, perf, registerMs, loginMs, loginTimes }, null, 2));
process.exitCode = results.every(r => r.ok) ? 0 : 1;
