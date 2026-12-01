// ============================================================
// Használt focicipők – lista
// src/pages/UsedMarketPage.jsx
// ============================================================

import React, { useState } from "react";
import { Link } from "react-router-dom";

import { api, listingImageUrl, useApi } from "../lib/api";
import { Button, EmptyState, ErrorState, FilterButton, Price, StaggerItem, StaggerList } from "../components/ui";
import { FIELD, SIZES } from "../data/listingOptions";

const BRANDS = [["", "Mind"], ["nike", "Nike"], ["adidas", "Adidas"], ["puma", "Puma"]];
const SORTS = [["new", "Legfrissebb"], ["price_asc", "Ár szerint növekvő"], ["price_desc", "Ár szerint csökkenő"]];

export default function UsedMarketPage() {
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sort, setSort] = useState("new");

  const params = { brand, size, max_price: maxPrice, sort };
  const { data, loading, error } = useApi(() => api.listings(params), [brand, size, maxPrice, sort]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 pt-12 sm:px-6">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">Közösség</p>
          <h1 className="mt-2 text-white">Használt focicipők</h1>
          <p className="prose-narrow mt-3 text-gray-400">
            Játékosok hirdetései egymásnak. Minden hirdetést moderálunk; az eladó elérhetőségét
            bejelentkezés után látod.
          </p>
        </div>
        <Link to="/hasznalt/uj">
          <Button>Hirdetést adok fel</Button>
        </Link>
      </header>

      {/* Szűrők */}
      <section className="surface-base mb-8 grid gap-4 p-4 sm:p-5 md:grid-cols-[auto_1fr_1fr_1fr] md:items-end" aria-label="Szűrők">
        <div>
          <span className="text-meta mb-1.5 block text-gray-400">Márka</span>
          <div className="flex flex-wrap gap-2">
            {BRANDS.map(([v, l]) => (
              <FilterButton key={l} active={brand === v} onClick={() => setBrand(v)}>{l}</FilterButton>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Méret (EU)</span>
          <select className={FIELD} value={size} onChange={(e) => setSize(e.target.value)}>
            <option value="">Mind</option>
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Legfeljebb (Ft)</span>
          <input
            className={FIELD}
            inputMode="numeric"
            placeholder="pl. 30000"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Sorrend</span>
          <select className={FIELD} value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </section>

      {error && <ErrorState>{error}</ErrorState>}
      {loading && !data && <p className="text-gray-400">Betöltés…</p>}

      {data && data.length === 0 && (
        <EmptyState
          title="Nincs a szűrésnek megfelelő hirdetés"
          action={<Link to="/hasznalt/uj"><Button variant="secondary">Legyél te az első</Button></Link>}
        >
          Próbálj más méretet vagy árat, vagy adj fel te egy hirdetést.
        </EmptyState>
      )}

      {data && data.length > 0 && (
        <StaggerList className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((l) => (
            <StaggerItem key={l.id}>
              <ListingCard listing={l} />
            </StaggerItem>
          ))}
        </StaggerList>
      )}
    </div>
  );
}

export function ListingCard({ listing: l }) {
  return (
    <Link
      to={`/hasznalt/${l.id}`}
      className="surface-base group block overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-white/25"
    >
      <div className="relative aspect-[4/3] bg-white/[0.04]">
        {l.image_id ? (
          <img
            src={listingImageUrl(l.image_id)}
            alt={`${l.brand_name} ${l.boot_name}`}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-meta text-gray-600">Nincs fénykép</div>
        )}
        {l.image_count > 1 && (
          <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-2 py-0.5 text-[13px] text-white">
            {l.image_count} kép
          </span>
        )}
      </div>
      <div className="p-4">
        <p className="text-meta text-gray-500">{l.brand_name}</p>
        <h3 className="mt-0.5 text-[1.1rem] text-white">{l.boot_name}</h3>
        <p className="text-meta mt-1.5 text-gray-400">
          EU {l.eu_size} · {l.condition_txt}
          {l.location ? ` · ${l.location}` : ""}
        </p>
        <div className="mt-3 flex items-end justify-between gap-3">
          <Price value={l.price_formatted} size="sub" />
          <span className="text-meta text-gray-600">{new Date(l.created_at.replace(" ", "T") + "Z").toLocaleDateString("hu-HU")}</span>
        </div>
      </div>
    </Link>
  );
}
