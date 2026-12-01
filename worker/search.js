// ============================================================
// Szabad szavas keresés a modellek között (a felső sáv keresője)
// worker/search.js
//
// A keresőszót szavakra bontjuk; egy modell akkor találat, ha
// minden szó szerepel a „márka + modellcsalád + modellnév”
// szövegben (kisbetűsen, szóközök nélkül, így a „vapor16” a
// „Vapor 16”-ot is megtalálja). A szavak paraméterként kerülnek
// a lekérdezésbe (instr), LIKE-helyettesítő nem jut be.
// ============================================================

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 60;
export const SEARCH_MAX_WORDS = 5;

// Érvényes keresésnél a szavak tömbje, különben null.
export function searchWords(q) {
  if (typeof q !== "string") return null;
  const s = q.trim();
  if (s.length < SEARCH_MIN || s.length > SEARCH_MAX) return null;
  const words = s
    .toLowerCase()
    .replace(/[^a-z0-9áéíóöőúüű.+\- ]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.\-+]+|[.\-+]+$/g, ""))
    .filter(Boolean)
    .slice(0, SEARCH_MAX_WORDS);
  return words.length ? words : null;
}

// SQL-feltétel szavanként (a hívó a szavakat paraméterként köti)
export const SEARCH_SQL =
  "instr(replace(lower(br.name || ' ' || ml.name || ' ' || b.name), ' ', ''), ?) > 0";
