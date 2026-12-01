// ============================================================
// Katalógus-segédelemek: rendezés és „További modellek” lapozás
// src/components/catalog.jsx
//
// A rendezést a szerver végzi (/api/boots?sort=…, fehérlistás
// értékek); a lapozás a böngészőben fut: a szűrt lista egyszerre
// érkezik (tömörítve kb. 17 KB), de egyszerre csak PAGE_SIZE kártya
// kerül az oldalra, a többit a gomb tölti be.
// ============================================================

import React, { useEffect, useState } from "react";
import { Button } from "./ui";

export const PAGE_SIZE = 24; // 2 és 3 oszlopos rácsban is teli sorok

export const SORT_OPTIONS = [
  ["popular", "Népszerűség"],
  ["price_asc", "Ár szerint növekvő"],
  ["price_desc", "Ár szerint csökkenő"],
  ["name", "Név szerint (A–Z)"],
  ["name_desc", "Név szerint (Z–A)"],
];

// Az API-nak csak a nem alapértelmezett rendezést küldjük
export const sortParam = (sort) => (sort === "popular" ? undefined : sort);

export function SortSelect({ value, onChange, id = "sort" }) {
  return (
    <label htmlFor={id} className="flex items-center gap-2">
      <span className="text-meta sr-only text-gray-500 sm:not-sr-only">Rendezés</span>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-[15px] text-white transition-colors focus:border-indigo-400"
      >
        {SORT_OPTIONS.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

// Az első PAGE_SIZE elem, gombnyomásra a következő adag.
// A resetKey változásakor (szűrő, fül, rendezés, keresés) újra az elejéről.
export function usePaged(items, resetKey, pageSize = PAGE_SIZE) {
  const [count, setCount] = useState(pageSize);
  useEffect(() => setCount(pageSize), [resetKey, pageSize]);
  const list = items || [];
  return {
    shown: list.slice(0, count),
    total: list.length,
    count: Math.min(count, list.length),
    hasMore: count < list.length,
    more: () => setCount((c) => c + pageSize),
  };
}

export function LoadMore({ paged, pageSize = PAGE_SIZE }) {
  if (paged.total <= pageSize) return null;
  const next = Math.min(pageSize, paged.total - paged.count);
  return (
    <div className="mt-8 flex flex-col items-center gap-3">
      <p className="text-meta text-gray-500" aria-live="polite">
        {paged.count} / {paged.total} modell látható
      </p>
      {paged.hasMore && (
        <Button variant="secondary" onClick={paged.more}>
          További {next} modell betöltése
        </Button>
      )}
    </div>
  );
}
