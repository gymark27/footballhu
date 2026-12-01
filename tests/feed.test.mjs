// ============================================================
// Termékfeed-importáló – egységtesztek
// Futtatás:  node --test tests/feed.test.mjs
// ============================================================

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { parsePrice, parseAvailability, normalizeGtin, normalizeSize, extractAttributes } from "../worker/feed/normalize.js";
import { parseFeed, parseCsv, splitCsv, detectKind } from "../worker/feed/parsers.js";
import { buildCatalogIndex, matchRow } from "../worker/feed/match.js";
import { aggregateOffers, diffOffers, sortSizes } from "../worker/feed/importer.js";
import { isAllowedByRobots, checkUrl, fetchProductPages } from "../worker/feed/fetcher.js";

const catalog = JSON.parse(fs.readFileSync(new URL("./fixtures/catalog.json", import.meta.url)));
const index = buildCatalogIndex(catalog);
const match = (title, extra = {}, gtins) => {
  const row = { title, ...extra };
  return matchRow(row, extractAttributes(row), index, gtins);
};

// ---------- Normalizálás ----------
test("árak különböző írásmódokban", () => {
  assert.deepEqual(parsePrice("34 990 Ft"), { amount: 34990, currency: "HUF" });
  assert.deepEqual(parsePrice("34990.00 HUF"), { amount: 34990, currency: "HUF" });
  assert.deepEqual(parsePrice("34.990,00 Ft"), { amount: 34990, currency: "HUF" });
  assert.deepEqual(parsePrice("34.990 Ft"), { amount: 34990, currency: "HUF" });
  assert.deepEqual(parsePrice("34 990,- Ft"), { amount: 34990, currency: "HUF" });
  assert.deepEqual(parsePrice("110490"), { amount: 110490, currency: "HUF" });
  assert.deepEqual(parsePrice("89,99 €"), { amount: 90, currency: "EUR" });
  assert.equal(parsePrice(""), null);
  assert.equal(parsePrice("ingyenes"), null);
});

test("készletinformáció", () => {
  for (const v of ["in_stock", "in stock", "Raktáron", "https://schema.org/InStock", "5", "igen"]) assert.equal(parseAvailability(v), true, v);
  for (const v of ["out_of_stock", "Nincs készleten", "https://schema.org/OutOfStock", "0", "preorder", "elfogyott"]) assert.equal(parseAvailability(v), false, v);
});

test("vonalkód: ellenőrzőszám és egységes 14 jegyű alak", () => {
  assert.equal(normalizeGtin("5901234123457"), "05901234123457");
  assert.equal(normalizeGtin("5901234123458"), null); // rossz ellenőrzőszám
  assert.equal(normalizeGtin("12345"), null);
});

test("méretek", () => {
  assert.equal(normalizeSize("42"), "42");
  assert.equal(normalizeSize("EU 42,5"), "42.5");
  assert.equal(normalizeSize("42 1/2"), "42.5");
  assert.equal(normalizeSize("44 2/3"), "44 2/3");
  assert.equal(normalizeSize("UK 8"), null);
  assert.deepEqual(sortSizes(["44", "40", "42.5", "42", "44 2/3"]), ["40", "42", "42.5", "44", "44 2/3"]);
});

// ---------- Attribútumkinyerés ----------
test("a Nike-név elemei: márka, család, kategória, talp, generáció, szín, méret", () => {
  const a = extractAttributes({ title: "Nike Zoom Mercurial Vapor 16 Elite FG férfi focicipő – fekete/arany, 42" });
  assert.equal(a.brand, "nike");
  assert.equal(a.line, "mercurial");
  assert.equal(a.tier, "Elite");
  assert.equal(a.surface, "FG");
  assert.equal(a.generation, 16);
  assert.deepEqual(a.colors, ["fekete", "arany"]);
  assert.equal(a.size, "42");
  assert.equal(a.junior, false);
});

test("márkánként eltérő kategórianevek és talpjelölések", () => {
  assert.equal(extractAttributes({ title: "adidas Predator League MG" }).tier, "Academy");
  assert.equal(extractAttributes({ title: "PUMA ULTRA 5 ULTIMATE FG/AG" }).tier, "Elite");
  assert.equal(extractAttributes({ title: "Puma Future 7 Play TT" }).tier, "Club");
  assert.equal(extractAttributes({ title: "Puma Future 7 Play TT" }).surface, "TF");
  assert.equal(extractAttributes({ title: "adidas Copa Pure 2 League IN" }).surface, "IC");
  assert.equal(extractAttributes({ title: "adidas X Crazyfast.1 FG" }).tier, "Elite");
  assert.equal(extractAttributes({ title: "adidas X Crazyfast.3 FG" }).tier, "Academy");
  const fgag = extractAttributes({ title: "PUMA KING ULTIMATE FG/AG" });
  assert.equal(fgag.surface, "FG");
  assert.deepEqual(fgag.surface_alt, ["AG"]);
});

test("a Nike SG-PRO és AG-PRO jelölésében a „pro” nem kategória", () => {
  const sg = extractAttributes({ title: "Nike Mercurial Vapor 16 Elite SG-Pro AC" });
  assert.equal(sg.tier, "Elite");
  assert.equal(sg.surface, "SG");
  assert.equal(extractAttributes({ title: "Nike Mercurial Vapor 16 Pro AG-Pro" }).tier, "Pro");
});

test("gyerekcipő, nem cipő, márka külön mezőben", () => {
  assert.equal(extractAttributes({ title: "Nike Mercurial Vapor 16 Academy FG/MG Jr." }).junior, true);
  assert.equal(extractAttributes({ title: "Mercurial Vapor 16 Club TF", age_group: "kids" }).junior, true);
  assert.equal(extractAttributes({ title: "Nike Academy sípcsontvédő" }).is_boot, false);
  assert.equal(extractAttributes({ title: "Mercurial Vapor 16 Club TF", brand: "Nike" }).brand, "nike");
});

// ---------- Párosítás ----------
test("egyértelmű név alapján automatikusan párosít", () => {
  const m = match("NIKE PHANTOM GX II ACADEMY TF műfüves focicipő");
  assert.equal(m.status, "matched");
  assert.equal(m.method, "key");
  assert.equal(catalog.find((c) => c.id === m.boot_id).name, "Phantom GX Academy TF");
});

test("a katalógusban nem szereplő változatot nem párosítja automatikusan", () => {
  assert.equal(match("Nike Mercurial Superfly 10 Elite FG").status, "review");     // más modell
  assert.notEqual(match("Nike Mercurial Vapor 16 Elite SG-Pro AC").status, "matched"); // más talp
  assert.equal(match("adidas F50 Elite FG").status, "unmatched");                  // ismeretlen család
});

test("gyerekcipőt és kiegészítőt kihagy", () => {
  assert.equal(match("Nike Mercurial Vapor 16 Academy FG/MG Jr gyerek focicipő").status, "skipped");
  assert.equal(match("Nike Strike Crew zokni").status, "skipped");
});

test("ismert vonalkódnál a név nem számít", () => {
  const gtins = new Map([["05990002420004", 2]]);
  const m = match("NIKE VAPOR 16 ELT FG", { gtin: "05990002420004" }, gtins);
  assert.equal(m.status, "matched");
  assert.equal(m.method, "gtin");
  assert.equal(m.boot_id, 2);
});

test("ellenőrzésre küldött tételhez javaslatot ad", () => {
  const m = match("Nike Mercurial Superfly 10 Elite FG");
  assert.ok(m.suggestions.length > 0);
  assert.equal(m.suggestions[0].name, "Mercurial Vapor Elite FG");
  assert.ok(m.reason.includes("modellnév"));
});

// ---------- Forrásadapterek ----------
test("formátumfelismerés", () => {
  assert.equal(detectKind('<?xml version="1.0"?><rss xmlns:g="http://base.google.com/ns/1.0">'), "google_xml");
  assert.equal(detectKind("<?xml version='1.0'?><Products><Product>"), "arukereso_xml");
  assert.equal(detectKind("<!doctype html><html>"), "product_pages");
  assert.equal(detectKind("Terméknév;Ár\nA;1"), "csv");
});

test("Google Shopping-feed: ár, akció, készlet, méret, vonalkód", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>A1</g:id><g:title>Nike Mercurial Vapor 16 Elite FG &amp; co</g:title><g:link>https://x.example/a1</g:link>
      <g:price>99990.00 HUF</g:price><g:sale_price>94990.00 HUF</g:sale_price><g:availability>out_of_stock</g:availability>
      <g:gtin>5901234123457</g:gtin><g:size>42</g:size><g:brand>Nike</g:brand></item>
    <item><g:id>A2</g:id><g:title>EUR-os tétel</g:title><g:price>89.00 EUR</g:price></item>
  </channel></rss>`;
  const { rows, errors } = parseFeed(xml, "google_xml");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Nike Mercurial Vapor 16 Elite FG & co");
  assert.equal(rows[0].price_huf, 99990);
  assert.equal(rows[0].sale_price_huf, 94990);
  assert.equal(rows[0].in_stock, false);
  assert.equal(rows[0].gtin, "05901234123457");
  assert.equal(rows[0].url, "https://x.example/a1");
  assert.ok(errors[0].includes("EUR"));
});

test("Árukereső-feed: kis- és nagybetűs mezőnevek, attribútumok", () => {
  const xml = `<Products><Product><Identifier>P1</Identifier><Manufacturer>Puma</Manufacturer><Name>PUMA KING MATCH IT</Name>
    <Product_url>https://y.example/p1</Product_url><Price>29990</Price><EAN_code>5901234123457</EAN_code>
    <Attributes><Attribute><Attribute_name>Méret</Attribute_name><Attribute_value>42</Attribute_value></Attribute>
    <Attribute><Attribute_name>Szín</Attribute_name><Attribute_value>fekete</Attribute_value></Attribute></Attributes></Product>
    <product><identifier>P2</identifier><name>PUMA FUTURE 7 MATCH TT</name><price>31 990 Ft</price><product_url>https://y.example/p2</product_url></product>
  </Products>`;
  const { rows } = parseFeed(xml, "arukereso_xml");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].size, "42");
  assert.equal(rows[0].color, "fekete");
  assert.equal(rows[0].brand, "Puma");
  assert.equal(rows[1].price_huf, 31990);
});

test("CSV: tagolófelismerés, idézőjeles mező, magyar fejléc", () => {
  const csv = '\uFEFFTerméknév;Cikkszám;Bruttó ár;Készlet\n"Nike Tiempo Legend 10 Club IC; terem";T1;"19.990 Ft";Raktáron\nPuma King Pro FG;T2;59 990 Ft;Nincs készleten\n';
  const { rows } = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "Nike Tiempo Legend 10 Club IC; terem");
  assert.equal(rows[0].price_huf, 19990);
  assert.equal(rows[1].in_stock, false);
  assert.deepEqual(splitCsv('a,"b ""c""",d\n', ","), [["a", 'b "c"', "d"]]);
});

test("CSV: kézi oszlopmegfeleltetés", () => {
  const { rows } = parseCsv("Megnevezés X,Ár Y\nNike Phantom GX Pro AG,74990\n", { columns: { "Megnevezés X": "title", "Ár Y": "price" } });
  assert.equal(rows[0].title, "Nike Phantom GX Pro AG");
  assert.equal(rows[0].price_huf, 74990);
});

test("termékoldal: schema.org ProductGroup változatokkal", () => {
  const html = fs.readFileSync(new URL("../samples/speedboots_termekoldal.html", import.meta.url), "utf8");
  const { rows } = parseFeed(html, "product_pages", { page_url: "https://speedboots.example/p" });
  assert.equal(rows.length, 4);
  assert.equal(rows[0].brand, "Nike");
  assert.ok(rows[0].gtin);
  assert.equal(rows.filter((r) => !r.in_stock).length, 1);
});

test("a mintafeedek hiba nélkül feldolgozhatók", () => {
  const files = [["bootstore_google.xml", "google_xml"], ["partnersport_arukereso.xml", "arukereso_xml"], ["csukashop.csv", "csv"]];
  for (const [f, kind] of files) {
    const { rows } = parseFeed(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), "utf8"), "auto");
    assert.ok(rows.length > 10, f);
    assert.equal(detectKind(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), "utf8")), kind, f);
  }
});

// ---------- Ajánlatok és árelőzmény ----------
const item = (o) => ({ match_status: "matched", in_stock: 1, sale_price_huf: null, product_url: "u", eu_size: null, ...o });

test("cipőnként a legkedvezőbb raktáron lévő változat ára, a méretek uniója", () => {
  const offers = aggregateOffers([
    item({ boot_id: 1, price_huf: 100000, eu_size: "42" }),
    item({ boot_id: 1, price_huf: 99000, sale_price_huf: 95000, eu_size: "41", product_url: "akcios" }),
    item({ boot_id: 1, price_huf: 80000, eu_size: "45", in_stock: 0 }), // nincs raktáron
    item({ boot_id: 2, price_huf: 30000, match_status: "review" }),      // nincs párosítva
  ]);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].price_huf, 95000);
  assert.equal(offers[0].is_sale, 1);
  assert.equal(offers[0].product_url, "akcios");
  assert.equal(offers[0].sizes, "41,42");
});

test("árváltozásnál új sor, változatlan árnál nincs írás, eltűnt ajánlat lezárul", () => {
  const current = [
    { id: 10, boot_id: 1, price_huf: 95000, is_sale: 1, product_url: "akcios", sizes: "41,42" },
    { id: 11, boot_id: 2, price_huf: 40000, is_sale: 0, product_url: "u", sizes: null },
    { id: 12, boot_id: 3, price_huf: 50000, is_sale: 0, product_url: "u", sizes: null },
  ];
  const next = [
    { boot_id: 1, price_huf: 95000, is_sale: 1, product_url: "akcios", sizes: "41,42" }, // változatlan
    { boot_id: 2, price_huf: 38000, is_sale: 0, product_url: "u", sizes: null },          // árváltozás
    { boot_id: 4, price_huf: 20000, is_sale: 0, product_url: "u", sizes: null },          // új
  ];
  const ops = diffOffers(next, current);
  assert.equal(ops.unchanged, 1);
  assert.deepEqual(ops.replace.map((o) => o.old_id), [11]);
  assert.deepEqual(ops.insert.map((o) => o.boot_id), [4]);
  assert.deepEqual(ops.close, [12]);
  assert.deepEqual(diffOffers(next, current, { allowClose: false }).close, []);
});

// ---------- Udvarias letöltés ----------
test("robots.txt: tiltás, engedélyezés, saját csoport, helyettesítő jelek", () => {
  const robots = "User-agent: *\nDisallow: /kosar\nDisallow: /*?sort=\nAllow: /kosar/info$\n\nUser-agent: FootballHuBot\nDisallow: /privat/\n";
  assert.equal(isAllowedByRobots(robots, "https://s.example/termek/1"), true);
  assert.equal(isAllowedByRobots(robots, "https://s.example/privat/x"), false);
  // a saját csoport felülírja a „*” csoportot
  assert.equal(isAllowedByRobots(robots, "https://s.example/kosar"), true);
  const star = "User-agent: *\nDisallow: /kosar\nDisallow: /*?sort=\nAllow: /kosar/info$\n";
  assert.equal(isAllowedByRobots(star, "https://s.example/kosar/1"), false);
  assert.equal(isAllowedByRobots(star, "https://s.example/kosar/info"), true);
  assert.equal(isAllowedByRobots(star, "https://s.example/lista?sort=ar"), false);
  assert.equal(isAllowedByRobots("", "https://s.example/barmi"), true);
});

test("belső hálózati címre nem indít kérést", () => {
  assert.ok(checkUrl("http://127.0.0.1/feed.xml"));
  assert.ok(checkUrl("http://192.168.1.10/feed.xml"));
  assert.ok(checkUrl("file:///etc/passwd"));
  assert.equal(checkUrl("https://shop.example/feed.xml"), null);
  assert.equal(checkUrl("http://localhost:5173/feed.xml", { allowPrivate: true }), null);
});

test("termékoldalak: a robots.txt tiltását betartja, a kérések között vár", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nDisallow: /tiltott/\n");
    return new Response("<html></html>");
  };
  const waits = [];
  const { pages, errors } = await fetchProductPages(
    ["https://s.example/a", "https://s.example/tiltott/b", "https://s.example/c"],
    { fetchImpl, sleep: async (ms) => waits.push(ms), delayMs: 1500 },
  );
  assert.deepEqual(pages.map((p) => p.url), ["https://s.example/a", "https://s.example/c"]);
  assert.ok(errors.some((e) => e.includes("robots.txt")));
  assert.equal(calls.filter((u) => u.endsWith("robots.txt")).length, 1); // originenként egyszer
  assert.deepEqual(waits, [1500]);
});
