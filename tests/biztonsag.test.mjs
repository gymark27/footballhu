// Egységtesztek a bemenetellenőrző függvényekhez (node --test tests/)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeEmail, checkPassword, normalizeName, validateRegistration, validateLogin,
  MAX_PASSWORD, MAX_NAME,
} from "../worker/credentials.js";
import { isEuSize } from "../worker/listings.js";
import { safeHttpUrl } from "../worker/feed/importer.js";

test("e-mail: típus, formátum, hossz, kisbetűsítés", () => {
  assert.equal(normalizeEmail("  Kiss.Peter@Pelda.HU "), "kiss.peter@pelda.hu");
  for (const bad of [12345, ["a@b.hu"], { $ne: null }, null, "", "a@b", "a b@pelda.hu", "nincs-kukac.hu", `${"a".repeat(250)}@pelda.hu`]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
});

test("jelszó: 8–128 karakter, szöveg, nem csak szóköz", () => {
  assert.equal(checkPassword("Biztonsagos2026"), null);
  assert.ok(checkPassword("rovid"));
  assert.ok(checkPassword(123456789));
  assert.ok(checkPassword("        "));
  assert.ok(checkPassword("x".repeat(MAX_PASSWORD + 1)));
  assert.equal(checkPassword("x".repeat(MAX_PASSWORD)), null);
});

test("név: vezérlőkarakterek törlése, szóközök összevonása, 2–60 karakter", () => {
  assert.equal(normalizeName("  Kiss \n\t Péter "), "Kiss Péter");
  assert.equal(normalizeName("a\u0000b​c"), "abc");
  assert.equal(normalizeName("   "), null);
  assert.equal(normalizeName(42), null);
  assert.equal(normalizeName("N".repeat(MAX_NAME + 1)), null);
  // A támadó szöveg megengedett név (szövegként tárolódik, paraméterként kerül az SQL-be)
  assert.equal(normalizeName("x'); DROP TABLE boots;--"), "x'); DROP TABLE boots;--");
});

test("regisztráció és bejelentkezés: rossz típusú törzs", () => {
  assert.equal(validateRegistration(null).ok, false);
  assert.equal(validateRegistration([]).ok, false);
  assert.equal(validateRegistration({ email: "a@b.hu", password: "Biztonsagos2026" }).ok, false);
  assert.deepEqual(validateRegistration({ email: "A@B.hu", password: "Biztonsagos2026", display_name: " Teszt " }),
    { ok: true, data: { email: "a@b.hu", password: "Biztonsagos2026", display_name: "Teszt" } });
  assert.equal(validateLogin({ email: 1, password: true }).ok, false);
  assert.equal(validateLogin({ email: "a@b.hu", password: "x".repeat(100_000) }).ok, false);
  assert.equal(validateLogin({ email: " A@B.hu", password: "x" }).data.email, "a@b.hu");
});

test("EU-méret: 16–52, egész vagy fél méret", () => {
  for (const ok of ["42", "42,5", "42.5", "16", "52"]) assert.ok(isEuSize(ok), ok);
  for (const bad of ["99", "15", "52,5", "42,3", "42' OR '1'='1", "%", "", null, "4 2"]) assert.equal(isEuSize(bad), false, String(bad));
});

test("importált hivatkozás: csak http(s)", () => {
  assert.equal(safeHttpUrl("https://bolt.hu/a?b=1"), "https://bolt.hu/a?b=1");
  assert.equal(safeHttpUrl("http://bolt.hu/a"), "http://bolt.hu/a");
  assert.equal(safeHttpUrl("http://bolt.hu/a", { httpsOnly: true }), null);
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<script>", "//bolt.hu", "ftp://bolt.hu", "", null, `https://a.hu/${"x".repeat(2000)}`]) {
    assert.equal(safeHttpUrl(bad), null, String(bad));
  }
});
