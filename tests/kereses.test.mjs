// A felső sáv keresőjének szófelbontása (worker/search.js)
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchWords, SEARCH_MAX } from "../worker/search.js";

test("keresés: szavakra bont, kisbetűsít, írásjeleket eldob", () => {
  assert.deepEqual(searchWords("  Mercurial Vapor 16 "), ["mercurial", "vapor", "16"]);
  assert.deepEqual(searchWords("Predator, Elite!"), ["predator", "elite"]);
  assert.deepEqual(searchWords("F50"), ["f50"]);
});

test("keresés: túl rövid, túl hosszú vagy nem szöveges bemenet érvénytelen", () => {
  assert.equal(searchWords("a"), null);
  assert.equal(searchWords("   "), null);
  assert.equal(searchWords("x".repeat(SEARCH_MAX + 1)), null);
  assert.equal(searchWords(["mercurial"]), null);
  assert.equal(searchWords("%%"), null);
});

test("keresés: SQL-szerű és helyettesítő karakterek nem jutnak át, legfeljebb 5 szó", () => {
  assert.deepEqual(searchWords("' OR 1=1 --"), ["or", "1", "1"]);
  assert.deepEqual(searchWords("%_%"), null);
  assert.equal(searchWords("a b c d e f g").length, 5);
});
