// ============================================================
// Webshop-gyűjtő és katalógusbővítés – egységtesztek
// Futtatás: node --test tests/gyujto.test.mjs
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isCandidateUrl, parseSitemap, prioritizeSitemaps, extractLinks, isPaginationLink, extractProducts,
  extractFallback, keepRow, dedupeRows, toCsv, politeDelayMs, brandFromUrl, parseUrlList, collapseVariants, variantSize,
} from "../scripts/gyujto-lib.mjs";
import { parseCsv, parseProductPage, offerPrice } from "../worker/feed/parsers.js";
import { normalizeSizeLabel, normalizeSizeList } from "../worker/feed/normalize.js";
import { aggregateOffers } from "../worker/feed/importer.js";
import { robotsCrawlDelay, robotsSitemaps, isAllowedByRobots } from "../worker/feed/fetcher.js";
import { extractAttributes } from "../worker/feed/normalize.js";
import { buildCatalogIndex, matchRow, detectCatalogLine } from "../worker/feed/match.js";
import { suggestBoot, validateNewBoot, lineDefaults, slugify, catalogKey } from "../worker/feed/catalog.js";
import { generationOf } from "../worker/feed/normalize.js";
import { chunkCsv, splitCsvRecords, looksLikeCsv } from "../src/lib/csvChunks.js";

// ---------- URL-szűrés ----------
test("URL-szűrés: futballcipő-oldalak igen, sípcsontvédő, labda, gyerekcipő, energiaszelet nem", () => {
  const shop = { host: "sportano.hu" };
  assert.equal(isCandidateUrl("https://sportano.hu/p/257349/ferfi-futballcipo-puma-king-match-fg-ag-puma-fekete", shop), true);
  assert.equal(isCandidateUrl("https://focivilag.hu/products/mercurial-superfly-11-elite-ag-mufuves-focicipo-feher", { host: "focivilag.hu" }), true);
  assert.equal(isCandidateUrl("https://sportano.hu/p/1/puma-ultra-light-strap-sipcsontvedo-puma-feher", shop), false);
  assert.equal(isCandidateUrl("https://sportano.hu/p/2/focilabda-nike-mercurial-fade-white", shop), false);
  assert.equal(isCandidateUrl("https://sportano.hu/p/3/puma-future-8-play-tt-jr-gyermek-focicipo", shop), false);
  assert.equal(isCandidateUrl("https://sportano.hu/p/4/naak-ultra-energy-szelet-30-g", shop), false);
  assert.equal(isCandidateUrl("https://masik.hu/p/5/nike-mercurial-vapor-fg", shop), false, "más webshop címe");
  assert.equal(isCandidateUrl("https://sportano.hu/img/nike-mercurial-fg.jpg", shop), false, "kép");
});

test("URL-szűrés kikapcsolható, és saját mintával szűkíthető", () => {
  assert.equal(isCandidateUrl("https://bolt.hu/termek/12345", { host: "bolt.hu", filterByUrl: false }), true);
  assert.equal(isCandidateUrl("https://bolt.hu/blog/12345", { host: "bolt.hu", filterByUrl: false, productUrlPattern: "/termek/" }), false);
});

// ---------- robots.txt ----------
const ROBOTS = `User-agent: mozilla/5
Disallow: /

User-agent: *
Allow: /
Disallow: /catalog/*
Crawl-delay: 4

Sitemap: https://bolt.hu/sitemap/sitemap_hu.xml
Sitemap: https://bolt.hu/blog/sitemap_index.xml`;

test("robots.txt: Crawl-delay, oldaltérképek, és más robotnak szóló tiltás nem vonatkozik ránk", () => {
  assert.equal(robotsCrawlDelay(ROBOTS), 4);
  assert.deepEqual(robotsSitemaps(ROBOTS), ["https://bolt.hu/sitemap/sitemap_hu.xml", "https://bolt.hu/blog/sitemap_index.xml"]);
  assert.equal(isAllowedByRobots(ROBOTS, "https://bolt.hu/p/1/nike-fg"), true);
  assert.equal(isAllowedByRobots(ROBOTS, "https://bolt.hu/catalog/x"), false);
  assert.equal(isAllowedByRobots("User-agent: FootballHuBot\nDisallow: /", "https://bolt.hu/p/1"), false, "név szerinti tiltás");
  assert.equal(robotsCrawlDelay("User-agent: *\nDisallow: /admin"), null);
});

test("udvarias várakozás: a beállítás és a Crawl-delay közül a nagyobb", () => {
  assert.equal(politeDelayMs(2500, null, () => 0), 2500);
  assert.equal(politeDelayMs(2500, 4, () => 0), 4000);
  assert.equal(politeDelayMs(0, null, () => 0), 1000, "legalább 1 mp");
});

// ---------- Oldaltérkép ----------
test("oldaltérkép: index és URL-lista, a termékes oldaltérképek előre", () => {
  const index = `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://b.hu/sitemap-other-1.xml</loc></sitemap>
    <sitemap><loc>https://b.hu/sitemap-category-1.xml</loc></sitemap><sitemap><loc>https://b.hu/sitemap-product-1.xml</loc></sitemap></sitemapindex>`;
  const sm = parseSitemap(index);
  assert.equal(sm.sitemaps.length, 3);
  assert.deepEqual(prioritizeSitemaps(sm.sitemaps), ["https://b.hu/sitemap-product-1.xml"]);
  const list = parseSitemap(`<urlset><url><loc>https://b.hu/p/1?a=1&amp;b=2</loc></url><url><loc><![CDATA[https://b.hu/p/2]]></loc></url></urlset>`);
  assert.deepEqual(list.urls, ["https://b.hu/p/1?a=1&b=2", "https://b.hu/p/2"]);
});

test("kategóriaoldal: hivatkozások és lapozó felismerése", () => {
  const html = `<a href="/products/nike-mercurial-fg">x</a><a href="https://b.hu/focicipok?page=2">2</a><a href="#top">fel</a>`;
  const links = extractLinks(html, "https://b.hu/focicipok");
  assert.ok(links.includes("https://b.hu/products/nike-mercurial-fg"));
  assert.equal(isPaginationLink("https://b.hu/focicipok?page=2", "https://b.hu/focicipok"), true);
  assert.equal(isPaginationLink("https://b.hu/mezek?page=2", "https://b.hu/focicipok"), false);
});

test("linklista: soronként egy cím, megjegyzés és ismétlődés nélkül", () => {
  assert.deepEqual(parseUrlList("# fejléc\nhttps://a.hu/1\n\nhttps://a.hu/1\nnem-url\nhttps://a.hu/2 # megj."), ["https://a.hu/1", "https://a.hu/2"]);
});

// ---------- Termékadat kinyerése ----------
const SPORTANO_LIKE = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org/", "@type": "Product", sku: "2000066334",
  name: "Férfi futballcipő PUMA King Match FG/AG puma fekete/puma fehér", brand: { "@type": "Brand", name: "PUMA" },
  description: "Hosszú leírás, amit nem tárolunk.", image: { url: "https://x/kep.jpg" },
  offers: [
    { "@type": "Offer", priceCurrency: "HUF", price: 8805, availability: "https://schema.org/OutOfStock", sku: "4065454996671" },
    { "@type": "Offer", priceCurrency: "HUF", price: 8805, availability: "https://schema.org/InStock", sku: "4065454996732" },
  ],
})}</script></head><body></body></html>`;

test("termékoldal (JSON-LD): több változat egy sorrá vonva, raktáron, leírás és kép nélkül", () => {
  const url = "https://sportano.hu/p/257349/ferfi-futballcipo-puma-king-match-fg-ag";
  const ex = extractProducts(SPORTANO_LIKE, url);
  assert.equal(ex.method, "json-ld");
  assert.equal(ex.rows.length, 2);
  const rows = dedupeRows(ex.rows);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].in_stock, true);
  assert.equal(rows[0].price_huf, 8805);
  assert.equal(rows[0].brand, "PUMA");
  assert.ok(!("description" in rows[0]) && !("image" in rows[0]));
});

test("termékoldal JSON-LD nélkül: Open Graph / microdata tartalék", () => {
  const html = `<meta property="og:title" content="Nike Phantom 6 Elite FG focicipő" />
    <meta property="product:price:amount" content="119990" /><meta property="product:price:currency" content="HUF" />
    <meta property="product:availability" content="instock" />`;
  const rows = extractFallback(html, "https://b.hu/products/phantom-6-elite-fg");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].price_huf, 119990);
  assert.equal(rows[0].title, "Nike Phantom 6 Elite FG focicipő");
  assert.equal(extractProducts("<html>semmi</html>", "https://b.hu/x").rows.length, 0);
});

test("szűrés: csak felnőtt futballcipő a katalógus márkáiból; márka a címből is jöhet", () => {
  const base = { price_huf: 30000, in_stock: true };
  assert.equal(keepRow({ ...base, title: "Nike Mercurial Vapor 16 Academy FG" }).keep, true);
  assert.equal(keepRow({ ...base, title: "Mizuno Morelia Neo IV FG" }).reason, "más márka");
  assert.equal(keepRow({ ...base, title: "Nike Mercurial Vapor 16 Academy FG Jr" }).reason, "gyerekcipő");
  assert.equal(keepRow({ ...base, title: "Nike Mercurial sípcsontvédő", brand: "Nike" }).reason, "nem futballcipő");
  assert.equal(keepRow({ ...base, price_huf: null, title: "Nike Phantom 6 Elite FG" }).reason, "nincs forintár");
  assert.equal(brandFromUrl("https://b.hu/p/1/ferfi-futballcipo-puma-king"), "puma");
});

test("CSV-kimenet: az importáló felismeri a fejlécet, az idézőjeles mezőt és a készletet", () => {
  const csv = toCsv([
    { external_id: "A1", title: 'Nike "United" Phantom 6 Elite FG; kék', brand: "Nike", gtin: null, price_huf: 119990, sale_price_huf: null, currency: "HUF", in_stock: true, url: "https://b.hu/1", size: null, color: null, group_id: null },
    { external_id: "A2", title: "adidas Predator Elite FG", brand: "adidas", gtin: "4066746000000", price_huf: 99990, sale_price_huf: null, currency: "HUF", in_stock: false, url: "https://b.hu/2", size: "42", color: null, group_id: null },
  ]);
  const parsed = parseCsv(csv);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].title, 'Nike "United" Phantom 6 Elite FG; kék');
  assert.equal(parsed.rows[0].price_huf, 119990);
  assert.equal(parsed.rows[1].in_stock, false);
  assert.equal(parsed.rows[1].url, "https://b.hu/2");
});

// ---------- Részletes feltöltés (kliens) ----------
test("CSV darabolása: minden részlet megkapja a fejlécet, az idézőjeles sortörés egyben marad", () => {
  const text = 'id;title\n1;"Nike\nMercurial"\n2;b\n3;c\n';
  assert.equal(splitCsvRecords(text).length, 4);
  const chunks = chunkCsv(text, 2);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((c) => c.startsWith("id;title\n")));
  assert.equal(parseCsv(chunks[0]).rows.length + parseCsv(chunks[1]).rows.length, 0, "ár nélkül egyik sor sem érvényes – csak a darabolást nézzük");
  assert.equal(looksLikeCsv("<rss>", "auto"), false);
  assert.equal(looksLikeCsv("id;title", "auto"), true);
});

// ---------- Párosítás az admin által felvett modellcsaláddal ----------
const CATALOG = [
  { id: 1, name: "Mercurial Vapor Elite FG", tier: "Elite", surface: "FG", brand_slug: "nike", line_slug: "mercurial" },
  { id: 5, name: "Predator Elite FG", tier: "Elite", surface: "FG", brand_slug: "adidas", line_slug: "predator" },
  { id: 40, name: "F50 Elite FG", tier: "Elite", surface: "FG", brand_slug: "adidas", line_slug: "f50" },
  { id: 41, name: "F50 League MG", tier: "Academy", surface: "MG", brand_slug: "adidas", line_slug: "f50" },
];

test("új modellcsalád (F50) a katalógusból is felismerhető, és automatikusan párosít", () => {
  const index = buildCatalogIndex(CATALOG);
  assert.equal(detectCatalogLine("adidas F50 Elite FG fehér", "adidas", index), "f50");
  assert.equal(detectCatalogLine("adidas Copa Pure 3 Elite FG", "adidas", index), null);
  const row = { title: "adidas F50 Elite FG – fehér/piros", brand: "adidas" };
  const m = matchRow(row, extractAttributes(row), index);
  assert.equal(m.status, "matched");
  assert.equal(m.boot_id, 40);
});

test("új modell javaslata a terméknévből (generációval, szín és méret nélkül)", () => {
  const lines = [{ id: 1, slug: "mercurial", name: "Mercurial", brand_slug: "nike", defaults: { play_style: "speed", width_fit: "narrow", weight_by_tier: { Elite: 190 } } }];
  const t = "Nike Mercurial Superfly 10 Elite FG focicipő fekete/arany 42,5";
  const s = suggestBoot({ title: t }, extractAttributes({ title: t }), lines);
  assert.equal(s.name, "Mercurial Superfly 10 Elite FG");
  assert.equal(s.line_id, 1);
  assert.equal(s.tier, "Elite");
  assert.equal(s.surface, "FG");
  assert.equal(s.play_style, "speed");
  assert.equal(s.weight_grams, 190);

  const t2 = "adidas F50 Elite FG – fehér/piros";
  const s2 = suggestBoot({ title: t2 }, extractAttributes({ title: t2 }), lines);
  assert.equal(s2.line_id, null);
  assert.equal(s2.new_line_name, "F50");
  assert.equal(s2.name, "F50 Elite FG");
  assert.equal(slugify("Mercurial Vapor Academy FG/MG"), "mercurial-vapor-academy-fg-mg");
});

test("új modell űrlapjának ellenőrzése", () => {
  const ok = { name: "F50 Elite FG", tier: "Elite", surface: "FG", new_line_name: "F50", brand_slug: "adidas" };
  assert.equal(validateNewBoot(ok).ok, true);
  assert.equal(validateNewBoot(ok).data.slug, "f50-elite-fg");
  assert.match(validateNewBoot({ ...ok, tier: "Mega" }).error, /kategóriát/);
  assert.match(validateNewBoot({ ...ok, surface: "XX" }).error, /talpat/);
  assert.match(validateNewBoot({ ...ok, new_line_name: "" }).error, /modellcsaládot/);
  assert.match(validateNewBoot({ ...ok, weight_grams: 5 }).error, /tömeg/);
  assert.equal(validateNewBoot({ ...ok, line_id: 4, new_line_name: "" }).data.line_id, 4);
});

test("modellcsalád alapértékei a meglévő modellekből", () => {
  const d = lineDefaults([
    { tier: "Elite", play_style: "speed", width_fit: "narrow", weight_grams: 190 },
    { tier: "Elite", play_style: "speed", width_fit: "regular", weight_grams: 200 },
    { tier: "Academy", play_style: "control", width_fit: "narrow", weight_grams: 230 },
  ]);
  assert.equal(d.play_style, "speed");
  assert.equal(d.width_fit, "narrow");
  assert.equal(d.weight_by_tier.Elite, 195);
  assert.equal(d.weight_grams, 207);
});

// ---------- Valós webshopok adatformátumai (2026. novemberi felmérés alapján) ----------
test("méretfeliratok: EU/UK kettős felirat, törtek, WooCommerce-alak", () => {
  assert.equal(normalizeSizeLabel("EU 39⅓/UK 6"), "39 1/3");
  assert.equal(normalizeSizeLabel("EU 40/UK 6½"), "40");
  assert.equal(normalizeSizeLabel("40½"), "40.5");
  assert.equal(normalizeSizeLabel("42-2-3"), "42 2/3");
  assert.equal(normalizeSizeLabel("42-5"), "42.5");
  assert.equal(normalizeSizeList(["EU 39⅓/UK 6", "EU 40/UK 6½", "EU 40⅔/UK 7"]), "39 1/3,40,40 2/3");
  assert.equal(normalizeSizeList("40|41|42,5"), "40,41,42.5");
  assert.equal(normalizeSizeList("39, 40, 41"), "39,40,41");
});

test("ár: AggregateOffer, és áthúzott ár a priceSpecification-listában (akció)", () => {
  assert.deepEqual(offerPrice({ "@type": "AggregateOffer", lowPrice: "45990.00", priceCurrency: "HUF" }), { price: "45990.00", sale: null, currency: "HUF" });
  const ks = offerPrice({ priceSpecification: [
    { "@type": "UnitPriceSpecification", price: 63980, priceCurrency: "HUF", priceType: "https://schema.org/StrikethroughPrice" },
    { "@type": "UnitPriceSpecification", price: 47990, priceCurrency: "HUF" },
  ] });
  assert.deepEqual(ks, { price: 63980, sale: 47990, currency: "HUF" });
});

const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;

test("Unisport-szerű oldal: AggregateOffer és méretlista egy sorban", () => {
  const html = ld({ "@context": "https://schema.org", "@graph": [
    { "@type": "Organization", name: "Bolt" },
    { "@type": "Product", name: "adidas Predator Elite SG - Narancs", brand: { "@type": "Brand", name: "adidas" }, sku: "426023",
      offers: { "@type": "AggregateOffer", lowPrice: "45990.00", priceCurrency: "HUF", availability: "https://schema.org/InStock" },
      size: ["EU 39⅓/UK 6", "EU 40/UK 6½"] },
  ] });
  const url = "https://www.unisportstore.hu/focicipo/adidas-predator-elite-sg-narancs/426023/";
  const rows = collapseVariants(parseProductPage(html, url).rows, url);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].price_huf, 45990);
  assert.equal(rows[0].sizes, "39 1/3|40");
  const parsed = parseCsv(toCsv(rows)).rows[0];
  assert.equal(parsed.sizes, "39 1/3,40");
});

test("Keepersport-szerű termékcsoport: méretenkénti változatok egy sorrá, akciós árral", () => {
  const v = (size, stock, price) => ({ "@type": "Product", name: `Nike Mercurial Vapor 17 Pro FG ${size}`, sku: `G1/${size}`, inProductGroupWithID: "G1",
    offers: { "@type": "Offer", availability: stock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock", priceSpecification: [
      { price: 63980, priceCurrency: "HUF", priceType: "https://schema.org/StrikethroughPrice" }, { price, priceCurrency: "HUF" }] } });
  const html = ld({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Nike Mercurial Vapor 17 Pro FG", productGroupID: "G1",
    brand: { "@type": "Brand", name: "NIKE" }, hasVariant: [v("38.5", false, 47990), v("42", true, 49990), v("44.5", true, 47990)] });
  const url = "https://www.keepersport.hu/stoplis-nike-mercurial-vapor-17-pro-fg-1.html";
  const rows = collapseVariants(parseProductPage(html, url).rows, url);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.title, "Nike Mercurial Vapor 17 Pro FG");
  assert.equal(r.external_id, "G1");
  assert.equal(r.sizes, "42|44.5", "csak a raktáron lévő méretek");
  assert.equal(r.price_huf, 63980);
  assert.equal(r.sale_price_huf, 47990);
  assert.equal(r.url, url);
});

test("WooCommerce-változat („… - 42-2-3”) mérete és alapneve", () => {
  assert.equal(variantSize({ title: "Adidas Predator Accuracy.3 TF - 42-2-3" }), "42 2/3");
  const rows = collapseVariants([
    { external_id: "GW4640", title: "Adidas Predator Accuracy.3 TF - 42-2-3", price_huf: 19990, in_stock: true, group_id: "GW4640" },
    { external_id: "GW4640", title: "Adidas Predator Accuracy.3 TF - 44", price_huf: 19990, in_stock: true, group_id: "GW4640" },
  ], "https://raktarsportbolt.hu/termek/adidas-predator-accuracy-3-tf/");
  assert.equal(rows[0].title, "Adidas Predator Accuracy.3 TF");
  assert.equal(rows[0].sizes, "42 2/3|44");
});

test("microdata-oldal (Shoprenter): ár, pénznem, készlet, márka a h1 alapján", () => {
  const html = `<nav><span itemprop="name">Főoldal</span></nav><div itemscope itemtype="//schema.org/Product">
    <h1 class="t"><span itemprop="name">PUMA FUTURE 4.1 NETFIT MX SG éles focicipő</span></h1>
    <meta itemprop="price" content="25990"/><meta itemprop="pricecurrency" content="HUF"/>
    <link itemprop="availability" href="http://schema.org/InStock"/><span itemprop="brand">
      Puma
    </span></div>`;
  const r = extractFallback(html, "https://futballcipo.hu/puma-future-41-netfit-mx-sg-7690")[0];
  assert.equal(r.title, "PUMA FUTURE 4.1 NETFIT MX SG éles focicipő");
  assert.equal(r.price_huf, 25990);
  assert.equal(r.in_stock, true);
  assert.equal(r.brand, "Puma");
});

test("importáló: a méretlistás tétel méretei az ajánlatba kerülnek", () => {
  const offers = aggregateOffers([
    { match_status: "matched", boot_id: 7, in_stock: 1, price_huf: 50000, sale_price_huf: null, product_url: "u", eu_size: "42,40.5" },
    { match_status: "matched", boot_id: 7, in_stock: 1, price_huf: 52000, sale_price_huf: null, product_url: "u2", eu_size: "44" },
  ]);
  assert.equal(offers[0].sizes, "40.5,42,44");
  assert.equal(offers[0].price_huf, 50000);
});

test("felmérés utáni javítások: WooCommerce-címkeoldal, méretoldalak kizárása, „J” gyerekcipő, cm-es méret", () => {
  assert.deepEqual(prioritizeSitemaps(["https://r.hu/product_tag-sitemap.xml", "https://r.hu/product-sitemap.xml", "https://r.hu/product_cat-sitemap.xml"]), ["https://r.hu/product-sitemap.xml"]);
  const sz = { host: "szizosport.hu", excludeUrlPattern: "-(3[5-9]|4[0-9])(-[12]-3)?-\\d+\\.html$" };
  assert.equal(isCandidateUrl("https://szizosport.hu/termek/adidas-copa-pure-2-club-fg-focicipo-ig6410-26140.html", sz), true);
  assert.equal(isCandidateUrl("https://szizosport.hu/termek/adidas-copa-pure-2-club-fg-focicipo-ig6410-42-27151.html", sz), false);
  assert.equal(isCandidateUrl("https://szizosport.hu/termek/adidas-copa-pure-2-club-fg-focicipo-ig6410-43-1-3-26907.html", sz), false);
  assert.equal(isCandidateUrl("https://11teamsports.hu/p/adidas-copa-pure-2-league-fg-j-ie4987", { host: "11teamsports.hu" }), false);
  assert.equal(keepRow({ title: "adidas Copa Pure 2 League FG J", price_huf: 20000 }).reason, "gyerekcipő");
  assert.equal(normalizeSizeLabel("45-1-329cm"), "45 1/3");
  assert.equal(normalizeSizeLabel("42 27,5 cm"), "42");
  const rows = collapseVariants([
    { external_id: "A", title: 'Adidas "Argentina" Copa Mundial FG - 45-1-329cm', price_huf: 59990, in_stock: true, group_id: "G", group_title: 'Adidas "Argentina" Copa Mundial FG' },
    { external_id: "A", title: 'Adidas "Argentina" Copa Mundial FG - 4227cm', price_huf: 59990, in_stock: true, group_id: "G", group_title: 'Adidas "Argentina" Copa Mundial FG' },
  ], "https://raktarsportbolt.hu/termek/adidas-argentina-copa-mundial-fg/");
  assert.equal(rows[0].title, 'Adidas "Argentina" Copa Mundial FG');
});

test("összetett szavas kiegészítők (sportkesztyű, focilabda) nem futballcipők", () => {
  assert.equal(keepRow({ title: "Női sportkesztyű Nike Vapor Elite FG black/black/white", brand: "Nike", price_huf: 9685 }).reason, "nem futballcipő");
  assert.equal(keepRow({ title: "Férfi edzőkesztyű Nike Vapor Elite FG", brand: "Nike", price_huf: 9685 }).reason, "nem futballcipő");
  assert.equal(keepRow({ title: "Labdarúgó cipő Nike Phantom 6 Elite FG", price_huf: 99990 }).keep, true, "a labdarúgó szó nem zárja ki");
  assert.equal(isCandidateUrl("https://sportano.hu/p/1/noi-sportkesztyu-nike-vapor-elite-fg", { host: "sportano.hu" }), false);
});

test("kép és leírásjelzés: a JSON-LD képe megmarad, a leírásból csak egyértelmű kategória/talp jön", async () => {
  const { descriptionHints, extractAttributes } = await import("../worker/feed/normalize.js");
  assert.deepEqual(descriptionHints("A Phantom 6 Elite stoplis focicipő természetes füves pályára készült.", "Nike"), { tier_hint: "Elite", surface_hint: "FG" });
  assert.deepEqual(descriptionHints("Cserélhető fémstoplik, SG-PRO talp, vizes fűre.", "Nike"), { tier_hint: null, surface_hint: "SG" });
  assert.deepEqual(descriptionHints("Füves pályán és műfüvön is használható.", "Nike").surface_hint, null, "két talp → nincs jelzés");
  assert.equal(descriptionHints("Ideal for match play, Ultimate comfort.", "Puma").tier_hint, null, "két kategóriaszó → nincs jelzés");
  const a = extractAttributes({ title: "Nike Phantom 6 Low", tier_hint: "Elite", surface_hint: "FG" });
  assert.equal(a.tier, "Elite");
  assert.equal(a.surface, "FG");
  const b = extractAttributes({ title: "Nike Phantom 6 Low Pro AG", tier_hint: "Elite", surface_hint: "FG" });
  assert.equal(b.tier, "Pro", "a név erősebb a leírásnál");
  assert.equal(b.surface, "AG");

  const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Nike Phantom 6 Low", brand: "Nike",
    description: "Elite szintű focicipő természetes füves pályára.", image: [{ "@type": "ImageObject", url: "https://cdn.bolt.hu/kep1.jpg" }],
    offers: { price: 99990, priceCurrency: "HUF", availability: "InStock" } })}</script>`;
  const rows = parseProductPage(html, "https://bolt.hu/p/1").rows;
  assert.equal(rows[0].image_url, "https://cdn.bolt.hu/kep1.jpg");
  assert.equal(rows[0].tier_hint, "Elite");
  assert.equal(rows[0].surface_hint, "FG");
  assert.ok(!("description" in rows[0]), "a leírás nem kerül a sorba");
  const back = parseCsv(toCsv(collapseVariants(rows, "https://bolt.hu/p/1"))).rows[0];
  assert.equal(back.image_url, "https://cdn.bolt.hu/kep1.jpg");
  assert.equal(back.surface_hint, "FG");
});

// ---------- Generációk ----------
test("generáció a névből: szám vagy római szám, a méret, színkód és régi Adidas-kategóriaszám nem", () => {
  assert.equal(generationOf("Nike Mercurial Vapor 16 Elite FG", "nike"), 16);
  assert.equal(generationOf("NIKE PHANTOM GX II ACADEMY TF", "nike"), 2);
  assert.equal(generationOf("Phantom GX 2 Academy TF", "nike"), 2);
  assert.equal(generationOf("adidas Copa Pure 2 League FG", "adidas"), 2);
  assert.equal(generationOf("adidas Copa Pure.2 FG", "adidas"), null);       // .2 = Pro kategória
  assert.equal(generationOf("PUMA KING ULTIMATE FG/AG - 107563 01", "puma"), null); // talp utáni színkód
  assert.equal(generationOf("Nike Phantom GX Elite FG 42,5", "nike"), null);
  assert.equal(extractAttributes({ title: "Nike Phantom Luna II Elite FG" }).generation, 2);
  assert.ok(!extractAttributes({ title: "Nike Phantom Luna II Elite FG" }).model_words.includes("ii"));
});

test("a generációk külön modellek a katalóguskulcsban, a „II” és a „2” ugyanaz", () => {
  const k = (name, surface = "SG") => catalogKey({ brand: "nike", line: "Phantom", tier: "Elite", surface, name });
  assert.notEqual(k("Phantom GX II Elite SG-PRO"), k("Phantom GX Elite SG"));
  assert.equal(k("Phantom GX II Elite SG-PRO"), k("Phantom GX 2 Elite SG"));
  assert.equal(k("Phantom GX II Elite SG-PRO"), k("Phantom GX II Elite LV8 SG"));
  assert.notEqual(k("Phantom GX II Elite FG", "FG"), k("Phantom GX II Elite SG"));
});

test("párosítás generáció szerint: a pontos generáció nyer, eltérő generációra nem párosít", () => {
  const boots = [
    { id: 1, name: "Mercurial Vapor Elite FG", tier: "Elite", surface: "FG", brand_slug: "nike", line_slug: "mercurial" },
    { id: 2, name: "Mercurial Vapor 15 Elite FG", tier: "Elite", surface: "FG", brand_slug: "nike", line_slug: "mercurial" },
    { id: 3, name: "Mercurial Vapor 16 Elite FG", tier: "Elite", surface: "FG", brand_slug: "nike", line_slug: "mercurial" },
  ];
  const index = buildCatalogIndex(boots);
  const m = (t) => { const row = { title: t }; return matchRow(row, extractAttributes(row), index); };
  assert.equal(m("Nike Mercurial Vapor 16 Elite FG fekete").boot_id, 3);
  assert.equal(m("Nike Zoom Mercurial Vapor 15 Elite FG").boot_id, 2);
  assert.equal(m("Nike Mercurial Vapor Elite FG").boot_id, 1);       // generáció nélkül: a családmodell
  const old = m("Nike Mercurial Vapor 14 Elite FG");                  // nincs 14-es: a családmodell, nem a 15/16
  assert.equal(old.boot_id, 1);

  const only = buildCatalogIndex(boots.slice(1));                     // csak generációs modellek
  const row = { title: "Nike Mercurial Vapor Elite FG" };
  assert.equal(matchRow(row, extractAttributes(row), only).status, "review"); // 15 vagy 16? kézzel, képpel
});

test("gyűjtő: a gyártói cikkszám az oldalcímből a CSV mpn oszlopába, és onnan vissza", () => {
  const html = `<html><head><title>Nike Mercurial Vapor 16 Academy FG/MG volt/black (FQ8374-700) | Bolt</title>
    <script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Nike Mercurial Vapor 16 Academy FG/MG", brand: { name: "Nike" },
      offers: { "@type": "Offer", price: 29990, priceCurrency: "HUF", availability: "https://schema.org/InStock" } })}</script></head></html>`;
  const ex = extractProducts(html, "https://bolt.example/p/1");
  assert.equal(ex.rows[0].mpn, "FQ8374-700");
  const back = parseCsv(toCsv(collapseVariants(ex.rows, "https://bolt.example/p/1"))).rows[0];
  assert.equal(back.mpn, "FQ8374-700");
});
