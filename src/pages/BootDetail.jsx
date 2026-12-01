// ============================================================
// Modell részletező
// src/pages/BootDetail.jsx
// ============================================================

import React, { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api, listingImageUrl, useApi } from "../lib/api";
import { SURFACE_LABELS } from "../data/brandConfig";
import {
  Panel,
  Price,
  Badge,
  Chip,
  Button,
  ErrorState,
  StaggerList,
  StaggerItem,
  ShopImage,
} from "../components/ui";

const WIDTH_LABELS = {
  narrow: "Keskeny lábfej",
  regular: "Átlagos lábfej",
  wide: "Széles lábfej",
};

export default function BootDetail() {
  const { brand, slug } = useParams();
  const { data: boot, loading, error } = useApi(() => api.boot(slug), [slug]);

  if (loading) return <DetailSkeleton />;

  if (error || !boot) {
    return (
      <Wrapper>
        <ErrorState>{error || "Ez a modell nem található."}</ErrorState>
        <Link
          to={`/webshop/${brand}`}
          className="mt-5 inline-block text-indigo-300 hover:text-indigo-200"
        >
          Vissza a modellekhez
        </Link>
      </Wrapper>
    );
  }

  return (
    <Wrapper>
      {/* ---------- Fejléc ---------- */}
      <Link
        to={`/webshop/${brand}`}
        className="text-meta text-gray-500 transition-colors hover:text-gray-300"
      >
        {boot.brand_name} modellek
      </Link>

      <header className="mb-12 mt-3 grid items-start gap-7 lg:grid-cols-5">
        <div className={boot.shop_image ? "lg:col-span-3" : "lg:col-span-5"}>
          <p className="text-gray-500">{boot.line_name}</p>
          <h1 className="mt-1 text-white">{boot.name}</h1>
          {boot.tagline && (
            <p className="prose-narrow mt-4 text-lg text-gray-400">{boot.tagline}</p>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <Chip>{SURFACE_LABELS[boot.surface] || boot.surface}</Chip>
            <Chip>{boot.tier}</Chip>
            {boot.weight_grams && <Chip>{boot.weight_grams} g</Chip>}
            {boot.width_fit && <Chip>{WIDTH_LABELS[boot.width_fit]}</Chip>}
          </div>
        </div>

        {boot.shop_image && (
          <div className="lg:col-span-2">
            <ShopImage image={boot.shop_image} alt={`${boot.brand_name} ${boot.name}`} size="large" />
          </div>
        )}
      </header>

      <div className="grid gap-7 lg:grid-cols-5">
        {/* ---------- Bal oszlop ---------- */}
        <div className="space-y-7 lg:col-span-3">
          {boot.variants?.length > 0 && <VariantsPanel boot={boot} />}

          <Panel title="Specifikációk">
            <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Spec label="Felsőrész" value={boot.upper} />
              <Spec label="Stoplik" value={boot.studs} />
              <Spec label="Súly" value={boot.weight_grams && `${boot.weight_grams} g`} />
              <Spec label="Illeszkedés" value={WIDTH_LABELS[boot.width_fit]} />
            </dl>
          </Panel>

          {(boot.playstyle_txt || boot.players_txt) && (
            <Panel title="Kinek ajánljuk">
              {boot.playstyle_txt && (
                <p className="prose-narrow leading-relaxed text-gray-300">
                  {boot.playstyle_txt}
                </p>
              )}
              {boot.players_txt && (
                <p className="prose-narrow mt-4 leading-relaxed text-gray-500">
                  {boot.players_txt}
                </p>
              )}
            </Panel>
          )}

          {boot.sizes.length > 0 && (
            <Panel title="Elérhető méretek">
              <div className="flex flex-wrap gap-2">
                {boot.sizes.map((s) => (
                  <Chip key={s}>EU {s}</Chip>
                ))}
              </div>
            </Panel>
          )}

          <UsedListings boot={boot} />
        </div>

        {/* ---------- Jobb oszlop: árak ---------- */}
        <div className="lg:col-span-2">
          <Panel title="Webshopárak" sticky>
            {boot.offers.length === 0 ? (
              <p className="text-gray-500">
                Ehhez a modellhez jelenleg nincs webshopajánlat.
              </p>
            ) : (
              <>
                <StaggerList className="space-y-3">
                  {boot.offers.map((offer, i) => (
                    <StaggerItem key={offer.id}>
                      <div
                        className={`rounded-2xl px-4 py-4 transition-colors duration-200 ${
                          i === 0
                            ? "bg-amber-400/[0.09] ring-1 ring-amber-400/30"
                            : "bg-black/40 hover:bg-black/60"
                        }`}
                      >
                        <div className="flex items-end justify-between gap-3">
                          <span className="min-w-0 pb-1 text-gray-300">
                            {offer.partner_name}
                            {offer.variant_label && (
                              <span className="text-meta block truncate text-gray-500" title={offer.variant_label}>
                                {offer.variant_label}
                              </span>
                            )}
                          </span>
                          <Price
                            value={offer.price_formatted}
                            size={i === 0 ? "lead" : "sub"}
                          />
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {i === 0 && <Badge tone="amber">Legkedvezőbb</Badge>}
                          {offer.is_sale && <Badge tone="rose">Akciós</Badge>}
                          {!offer.in_stock && <Badge>Nincs készleten</Badge>}
                          {offer.note && (
                            <span className="text-meta text-gray-500">
                              {offer.note}
                            </span>
                          )}
                        </div>

                        {(offer.sizes || offer.product_url) && (
                          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                            {offer.sizes ? (
                              <span className="text-meta text-gray-400">
                                Méretek: {offer.sizes.split(",").join(", ")}
                              </span>
                            ) : <span />}
                            {offer.product_url && (
                              <a
                                href={`/api/go/${offer.id}?src=termekoldal`}
                                target="_blank"
                                rel="noopener nofollow sponsored"
                                className="text-meta font-medium text-indigo-300 hover:text-indigo-200"
                              >
                                Megnézem a webshopban ↗
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </StaggerItem>
                  ))}
                </StaggerList>

                <p className="text-meta mt-5 leading-relaxed text-gray-500">
                  A vásárlás a webshop oldalán történik. Az árak tájékoztató
                  jellegűek, a legutóbbi frissítés időpontjában érvényesek; a
                  pontos árat és készletet a webshopban ellenőrizd.
                </p>
              </>
            )}
          </Panel>
        </div>
      </div>
    </Wrapper>
  );
}

// ------------------------------------------------------------
// Használt hirdetések – a feladás külön oldalon történik
// ------------------------------------------------------------
function UsedListings({ boot }) {
  return (
    <Panel title="Használt hirdetések">
      {boot.listings.length > 0 ? (
        <ul className="mb-6 space-y-3">
          {boot.listings.map((l) => (
            <li key={l.id}>
              <Link to={`/hasznalt/${l.id}`} className="surface-quiet flex gap-4 px-4 py-4 transition-colors hover:bg-white/[0.06]">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-white/5">
                  {l.image_id && <img src={listingImageUrl(l.image_id)} alt="" loading="lazy" className="h-full w-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-end justify-between gap-3">
                    <span className="pb-1 text-gray-200">EU {l.eu_size} · {l.condition_txt}</span>
                    <Price value={l.price_formatted} size="sub" />
                  </div>
                  {l.note && <p className="text-meta mt-1 line-clamp-2 text-gray-500">{l.note}</p>}
                  <p className="text-meta mt-1 text-gray-600">
                    {l.seller}
                    {l.location ? ` · ${l.location}` : ""}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-6 text-gray-500">
          Ehhez a modellhez még nincs használt hirdetés. Legyél te az első.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Link to={`/hasznalt/uj?modell=${boot.slug}`}>
          <Button>Hirdetést adok fel erre a modellre</Button>
        </Link>
        <Link to="/hasznalt">
          <Button variant="ghost">Összes használt cipő →</Button>
        </Link>
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------
function Wrapper({ children }) {
  return <div className="mx-auto max-w-6xl px-4 pb-28 pt-12">{children}</div>;
}

// ------------------------------------------------------------
// Színváltozatok: minden szín saját képpel, és webshoponként a
// saját termékoldalára mutató ajánlattal. Az azonos gyártói
// cikkszámú termékek (több webshopból) egy kártyára kerülnek.
// ------------------------------------------------------------
const VARIANTS_SHOWN = 6;

function VariantsPanel({ boot }) {
  const [all, setAll] = useState(false);
  const list = all ? boot.variants : boot.variants.slice(0, VARIANTS_SHOWN);
  return (
    <Panel title={`Színváltozatok (${boot.variants.length})`}>
      <ul className="grid gap-4 sm:grid-cols-2">
        {list.map((v) => (
          <li key={v.key} className="rounded-2xl bg-black/40 p-4">
            {v.image && <ShopImage image={v.image} alt={`${boot.name} – ${v.label || "színváltozat"}`} />}
            <p className="mt-3 text-white">{v.label || "Színváltozat"}</p>
            <p className="text-meta mt-0.5 text-gray-500">
              {v.code ? `Cikkszám: ${v.code}` : "Cikkszám nélkül"}
              {v.min_price_formatted ? ` · ${v.min_price_formatted}-tól` : ""}
            </p>
            <ul className="mt-3 space-y-2">
              {v.offers.map((o) => (
                <li key={o.item_id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 text-gray-300">
                    {o.partner_name}
                    {o.is_sale && <span className="ml-2"><Badge tone="rose">Akciós</Badge></span>}
                    {!o.in_stock && <span className="text-meta ml-2 text-gray-500">nincs készleten</span>}
                    {o.sizes.length > 0 && (
                      <span className="text-meta block text-gray-500">EU {o.sizes.join(", ")}</span>
                    )}
                  </span>
                  <span className="flex items-baseline gap-3">
                    <span className="price text-white">{o.price_formatted}</span>
                    {o.has_link && (
                      <a
                        href={`/api/go/i/${o.item_id}?src=szinvaltozat`}
                        target="_blank"
                        rel="noopener nofollow sponsored"
                        className="text-meta font-medium text-indigo-300 hover:text-indigo-200"
                      >
                        Megnézem ↗
                      </a>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {boot.variants.length > VARIANTS_SHOWN && (
        <div className="mt-4">
          <Button variant="secondary" onClick={() => setAll(!all)}>
            {all ? "Kevesebb" : `Mind a ${boot.variants.length} színváltozat`}
          </Button>
        </div>
      )}
    </Panel>
  );
}

function Spec({ label, value }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-meta text-gray-500">{label}</dt>
      <dd className="mt-1 text-gray-200">{value}</dd>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Wrapper>
      <div className="skeleton h-4 w-32" />
      <div className="skeleton mt-5 h-12 w-80 max-w-full" />
      <div className="skeleton mt-4 h-5 w-[28rem] max-w-full" />

      <div className="mt-12 grid gap-7 lg:grid-cols-5">
        <div className="space-y-7 lg:col-span-3">
          <div className="surface-raised p-6">
            <div className="skeleton h-6 w-40" />
            <div className="skeleton mt-5 h-24 w-full" />
          </div>
          <div className="surface-raised p-6">
            <div className="skeleton h-6 w-48" />
            <div className="skeleton mt-5 h-20 w-full" />
          </div>
        </div>
        <div className="lg:col-span-2">
          <div className="surface-raised p-6">
            <div className="skeleton h-6 w-36" />
            <div className="skeleton mt-5 h-16 w-full" />
            <div className="skeleton mt-3 h-16 w-full" />
            <div className="skeleton mt-3 h-16 w-full" />
          </div>
        </div>
      </div>
    </Wrapper>
  );
}
