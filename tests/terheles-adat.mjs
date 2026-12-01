// FootballHu – mesterséges adat a terheléses teszthez (csak a HELYI adatbázisba)
//
// A valós gyűjtés méretével azonos mennyiség (2026. 11. 08.): 9–10 webshop,
// ~680 modell, ~4700 webshoptétel. A sorok „terh-” előtaggal kerülnek be,
// és a --torles kapcsolóval nyomtalanul eltávolíthatók.
//
//   node tests/terheles-adat.mjs           – feltöltés
//   node tests/terheles-adat.mjs --torles  – törlés
import { execSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const APP = process.cwd();
const BOOTS = 680, SHOPS = 10, ITEMS = 4700;
const run = (file) => execSync(`npx wrangler d1 execute footballhu-db --local --file "${file}"`, { cwd: APP, stdio: "ignore" });
mkdirSync("tests/.terheles", { recursive: true });

const CLEAN = `
DELETE FROM offer_clicks WHERE partner_id IN (SELECT id FROM partners WHERE slug LIKE 'terh-%');
DELETE FROM offers WHERE partner_id IN (SELECT id FROM partners WHERE slug LIKE 'terh-%');
DELETE FROM feed_items WHERE partner_id IN (SELECT id FROM partners WHERE slug LIKE 'terh-%');
DELETE FROM boot_sizes WHERE boot_id IN (SELECT id FROM boots WHERE slug LIKE 'terh-%');
DELETE FROM boots WHERE slug LIKE 'terh-%';
DELETE FROM partners WHERE slug LIKE 'terh-%';
`;
writeFileSync("tests/.terheles/torles.sql", CLEAN);
run("tests/.terheles/torles.sql");
if (process.argv.includes("--torles")) {
  console.log("A terheléses teszt adatai törölve.");
  process.exit(0);
}

// Determinisztikus álvéletlen, hogy a mérés megismételhető legyen
let seed = 20261108;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const lines = JSON.parse(execSync(`npx wrangler d1 execute footballhu-db --local --json --command "SELECT id, name FROM model_lines"`, { cwd: APP }).toString())[0].results;
const TIERS = ["Elite", "Pro", "Academy", "Club"];
const SURF = ["FG", "AG", "SG", "TF", "IC", "MG"];
const STYLES = ["speed", "control", "power", "classic"];
const SIZES = ["38", "39", "40", "40,5", "41", "42", "42,5", "43", "44", "44,5", "45", "46"];

const sql = [];
for (let s = 1; s <= SHOPS; s++) {
  sql.push(`INSERT INTO partners (slug, name, website_url, feed_format, is_active, is_demo, data_source) VALUES ('terh-${s}', 'Terhelés bolt ${s}', 'https://terh${s}.example', 'manual', 1, 0, 'manual');`);
}
for (let i = 1; i <= BOOTS; i++) {
  const line = pick(lines);
  const gen = 1 + Math.floor(rnd() * 3);
  const tier = pick(TIERS), surf = pick(SURF);
  sql.push(`INSERT INTO boots (line_id, slug, name, tier, surface, play_style, weight_grams, width_fit, is_new, is_bestseller) VALUES (${line.id}, 'terh-${i}', ${q(`${line.name} ${10 + gen} ${tier} ${surf} T${i}`)}, '${tier}', '${surf}', '${pick(STYLES)}', ${180 + Math.floor(rnd() * 80)}, '${pick(["narrow", "regular", "wide"])}', ${rnd() < 0.03 ? 1 : 0}, ${rnd() < 0.03 ? 1 : 0});`);
}
writeFileSync("tests/.terheles/1.sql", sql.join("\n"));
run("tests/.terheles/1.sql");

const ids = JSON.parse(execSync(`npx wrangler d1 execute footballhu-db --local --json --command "SELECT (SELECT MIN(id) FROM boots WHERE slug LIKE 'terh-%') AS b0, (SELECT MIN(id) FROM partners WHERE slug LIKE 'terh-%') AS p0"`, { cwd: APP }).toString())[0].results[0];

// Webshoptételek (párosítva, képpel) és ajánlatok (aktuális + korábbi árak)
const items = [], offers = [];
const seen = new Set();
for (let k = 0; k < ITEMS; k++) {
  const boot = ids.b0 + Math.floor(rnd() * BOOTS);
  const shop = ids.p0 + Math.floor(rnd() * SHOPS);
  const price = 15000 + Math.floor(rnd() * 90) * 1000 + 990;
  const sizes = SIZES.filter(() => rnd() < 0.6).map((x) => x.replace(",", ".")).join(",");
  items.push(`INSERT INTO feed_items (partner_id, external_id, title, price_huf, in_stock, product_url, eu_size, colors, attrs_json, match_status, match_method, match_score, boot_id, image_url, mfr_code) VALUES (${shop}, 'terh-${k}', 'Terhelés tétel ${k}', ${price}, 1, 'https://terh.example/p/${k}', ${q(sizes)}, ${q(pick(["fekete", "fehér", "piros", "kék"]))}, '{}', 'matched', 'key', 0.9, ${boot}, 'https://terh.example/img/${k}.jpg', 'AB${1000 + (k % 900)}');`);
  const key = `${boot}|${shop}`;
  if (seen.has(key)) continue;
  seen.add(key);
  offers.push(`INSERT INTO offers (boot_id, partner_id, price_huf, is_sale, product_url, sizes, source, in_stock, is_current, fetched_at) VALUES (${boot}, ${shop}, ${price}, ${rnd() < 0.2 ? 1 : 0}, 'https://terh.example/p/${k}', ${q(sizes)}, 'feed', 1, 1, datetime('now'));`);
  for (let h = 1; h <= 2; h++) {
    offers.push(`INSERT INTO offers (boot_id, partner_id, price_huf, product_url, source, in_stock, is_current, fetched_at) VALUES (${boot}, ${shop}, ${price + h * 2000}, 'https://terh.example/p/${k}', 'feed', 1, 0, datetime('now', '-${h * 7} days'));`);
  }
}
writeFileSync("tests/.terheles/2.sql", items.join("\n"));
run("tests/.terheles/2.sql");
writeFileSync("tests/.terheles/3.sql", offers.join("\n"));
run("tests/.terheles/3.sql");

const count = JSON.parse(execSync(`npx wrangler d1 execute footballhu-db --local --json --command "SELECT (SELECT COUNT(*) FROM boots) AS boots, (SELECT COUNT(*) FROM feed_items) AS items, (SELECT COUNT(*) FROM offers WHERE is_current = 1) AS offers_current, (SELECT COUNT(*) FROM offers) AS offers_all, (SELECT COUNT(*) FROM partners WHERE is_active = 1) AS shops"`, { cwd: APP }).toString())[0].results[0];
console.log("Helyi adatbázis a terheléses teszthez:", count);
