// ============================================================
// CSV feldarabolása részletes feltöltéshez
// src/lib/csvChunks.js
//
// Az ingyenes Workers-csomag kérésenkénti processzoridő-korlátja
// miatt a nagy CSV-t részletekben küldjük; minden részlet megkapja
// a fejlécet. A darabolás figyel az idézőjelek közötti sortörésre.
// ============================================================

export function splitCsvRecords(text) {
  const t = String(text).replace(/^\uFEFF/, "");
  const records = [];
  let start = 0;
  let inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && (ch === "\n" || ch === "\r")) {
      records.push(t.slice(start, i));
      if (ch === "\r" && t[i + 1] === "\n") i++;
      start = i + 1;
    }
  }
  if (start < t.length) records.push(t.slice(start));
  return records.filter((r) => r.trim() !== "");
}

// Visszaad egy listát; mindegyik elem a fejléc + legfeljebb `size` adatsor.
export function chunkCsv(text, size = 80) {
  const [header, ...rows] = splitCsvRecords(text);
  if (!header) return [];
  if (!rows.length) return [header];
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push([header, ...rows.slice(i, i + size)].join("\n"));
  return out;
}

export function looksLikeCsv(content, kind) {
  if (kind === "csv") return true;
  if (kind !== "auto") return false;
  return !String(content).trimStart().startsWith("<");
}
