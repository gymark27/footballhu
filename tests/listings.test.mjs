// ============================================================
// Használtcipő-hirdetések – egységtesztek
// Futtatás: node --test tests/listings.test.mjs
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateListing, normalizeSocial, sniffImageType, canSeeListing, imageStore } from "../worker/listings.js";

const ok = {
  boot_id: 3, eu_size: "42.5", condition_txt: "Jó állapotú", price_huf: "25 000",
  description: "Egy szezont használtam műfüvön, a stoplik épek, doboz nincs.",
  seller_name: "Kovács Bence", contact_phone: "+36 30 123 4567", contact_email: "",
  contact_social: "bence.foci", preferred_contact: "telefon", vinted_url: "https://www.vinted.hu/items/1", consent: true,
};

test("érvényes hirdetés: normalizált méret, ár és közösségi név", () => {
  const r = validateListing(ok);
  assert.equal(r.ok, true);
  assert.equal(r.data.eu_size, "42,5");
  assert.equal(r.data.price_huf, 25000);
  assert.equal(r.data.contact_social, "@bence.foci");
  assert.equal(r.data.contact_email, null);
});

test("kötelező elemek és hibás értékek", () => {
  const bad = [
    { condition_txt: "Szuper" }, { description: "rövid" }, { seller_name: "X" }, { price_huf: 500 },
    { contact_phone: "", contact_social: "" }, { contact_phone: "abc" }, { contact_email: "nem-email" },
    { vinted_url: "http://www.vinted.hu/items/1" }, { vinted_url: "https://vinted.gonosz.example/x" },
    { preferred_contact: "email" }, { preferred_contact: "galamb" }, { consent: false }, { consent: "true" },
    { contact_social: "javascript:alert(1)" },
  ];
  for (const b of bad) assert.equal(validateListing({ ...ok, ...b }).ok, false, JSON.stringify(b));
});

test("közösségi elérhetőség: felhasználónév vagy ismert oldal", () => {
  assert.equal(normalizeSocial("@abc_12"), "@abc_12");
  assert.equal(normalizeSocial("https://www.instagram.com/abc"), "https://www.instagram.com/abc");
  assert.equal(normalizeSocial("https://m.me/abc"), "https://m.me/abc");
  assert.equal(normalizeSocial("https://gonosz.example/abc"), null);
  assert.equal(normalizeSocial(""), "");
});

test("képtípus a tartalom alapján", () => {
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF1234WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg>")), null);
});

test("láthatóság: jóváhagyott mindenkinek, függő csak a feladónak és az adminnak", () => {
  const pending = { status: "pending", user_id: 5 };
  assert.equal(canSeeListing({ status: "approved", user_id: 5 }, null), true);
  assert.equal(canSeeListing(pending, null), false);
  assert.equal(canSeeListing(pending, { id: 6, role: "user" }), false);
  assert.equal(canSeeListing(pending, { id: 5, role: "user" }), true);
  assert.equal(canSeeListing(pending, { id: 9, role: "admin" }), true);
});

test("képtároló: R2 és KV is használható", async () => {
  const kvData = new Map();
  const kv = {
    put: async (k, v, o) => kvData.set(k, { v, m: o.metadata }),
    getWithMetadata: async (k) => (kvData.has(k) ? { value: kvData.get(k).v, metadata: kvData.get(k).m } : { value: null }),
    delete: async (k) => kvData.delete(k),
  };
  const s = imageStore({ IMAGES: kv });
  assert.equal(s.kind, "kv");
  await s.put("a", "adat", "image/jpeg");
  assert.equal((await s.get("a")).type, "image/jpeg");
  const r2 = { head() {}, put: async () => {}, get: async () => null, delete: async () => {} };
  assert.equal(imageStore({ IMAGES: r2 }).kind, "r2");
  assert.equal(imageStore({}), null);
});
