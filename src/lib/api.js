// ============================================================
// API hivasok - kozponti helyen
// src/lib/api.js
// ============================================================

// A Vite proxy miatt eleg a relativ ut: "/api/..."
// Fejleszteskor a 8787-es Workerhez, elesben ugyanahhoz a domainhez megy.
const BASE = "/api";

async function request(path) {
  const res = await fetch(`${BASE}${path}`, { credentials: "include" });

  if (!res.ok) {
    let message = `Hiba: ${res.status}`;
    try {
      const body = await res.json();
      if (body.error) message = body.error;
    } catch {
      // nem JSON valasz - marad az altalanos uzenet
    }
    throw new Error(message);
  }

  return res.json();
}

// Adatkuldes (POST, PATCH...) JSON torzzsel.
async function send(path, method, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    // nem JSON valasz
  }

  if (!res.ok) {
    // A hibás importfutás is küld eredményt (napló, üzenetek) – ezt is továbbadjuk.
    const err = new Error(data?.error || data?.messages?.[0] || `Hiba: ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

// Query stringet epit, az ures ertekeket kihagyja.
// { brand: "nike", tier: "all" }  ->  "?brand=nike"
function buildQuery(params = {}) {
  const usable = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== null && v !== "" && v !== "all"
  );
  if (!usable.length) return "";
  return "?" + new URLSearchParams(usable).toString();
}

export const api = {
  brands: () => request("/brands"),
  boots: (params) => request("/boots" + buildQuery(params)),
  // Minden modell, az ajánlat nélküliek is (admin, hirdetésfeladás)
  allBoots: () => request("/boots?all=1"),
  boot: (slug) => request(`/boots/${slug}`),
  priceHistory: (slug) => request(`/boots/${slug}/price-history`),
  posts: () => request("/posts"),

  // BootsFinder
  finder: (answers) => send("/finder", "POST", { answers }),
  rateFinder: (id, token, rating, comment) =>
    send(`/finder/${id}/rating`, "POST", { token, rating, comment }),

  // Termékfeed-import (adminisztrátor)
  importFeeds: () => request("/admin/import/feeds"),
  importPartners: () => request("/admin/import/partners"),
  importRuns: (limit = 15) => request(`/admin/import/runs?limit=${limit}`),
  importSummary: () => request("/admin/import/summary"),
  importItems: (status, partnerId) =>
    request("/admin/import/items" + buildQuery({ status, partner_id: partnerId })),
  createFeed: (feed) => send("/admin/import/feeds", "POST", feed),
  updateFeed: (id, patch) => send(`/admin/import/feeds/${id}`, "PATCH", patch),
  runFeed: (id) => send(`/admin/import/feeds/${id}/run`, "POST", {}),
  uploadFeed: (partnerId, kind, content) =>
    send("/admin/import/upload", "POST", { partner_id: partnerId, kind, content }),
  // Részletes feltöltés: az első részlet run_id nélkül megy, a továbbiak a kapott run_id-val
  uploadFeedChunk: (partnerId, kind, content, runId, final) =>
    send("/admin/import/upload", "POST", { partner_id: partnerId, kind, content, run_id: runId ?? undefined, final }),
  decideItem: (id, action, bootId) =>
    send(`/admin/import/items/${id}`, "POST", { action, boot_id: bootId }),
  rematch: (afterId = 0, { all = false, resync = true } = {}) =>
    send("/admin/import/rematch", "POST", { after_id: afterId, all, resync }),
  suggestBoot: (itemId) => request(`/admin/import/items/${itemId}/suggest-boot`),
  createBootFromItem: (itemId, data) => send(`/admin/import/items/${itemId}/new-boot`, "POST", data),

  // Tömeges katalógusbővítés
  catalogLines: () => request("/admin/catalog/lines"),
  openItems: (afterId = 0, withGeneration = false) =>
    request(`/admin/catalog/open-items?after_id=${afterId}&limit=500${withGeneration ? "&with_generation=1" : ""}`),
  bulkBoots: (boots) => send("/admin/catalog/bulk-boots", "POST", { boots }),
  catalogDuplicates: () => request("/admin/catalog/duplicates"),
  mergeDuplicates: () => send("/admin/catalog/merge-duplicates", "POST", { limit: 20 }),
  resyncPartner: (partnerId) => send("/admin/import/resync", "POST", { partner_id: partnerId }),
  autoItems: (afterId = 0) => request(`/admin/catalog/open-items?after_id=${afterId}&limit=1000&scope=auto`),
  autoApply: (assign, hold) => send("/admin/catalog/auto-apply", "POST", { assign, hold }),
  // Cipőprofilok (stílus, szabás, tömeg) a forrásolt szabályokból – lapozva
  applyProfiles: (afterId = 0, dryRun = false) => send("/admin/catalog/apply-profiles", "POST", { after_id: afterId, dry_run: dryRun }),
  profileRules: () => send("/admin/catalog/profiles"),
  bulkDecide: (itemIds, bootId, resync = true) =>
    send("/admin/import/bulk-decide", "POST", { item_ids: itemIds, boot_id: bootId, resync }),

  // Webshopok (partnerek) kezelése
  adminPartners: () => request("/admin/partners"),
  createPartner: (data) => send("/admin/partners", "POST", data),
  updatePartner: (id, patch) => send(`/admin/partners/${id}`, "PATCH", patch),

  // Hirdetések moderálása és kattintási statisztika (adminisztrátor)
  adminListings: (status) => request("/admin/listings" + buildQuery({ status })),
  setListingStatus: (id, status) => send(`/admin/listings/${id}`, "PATCH", { status }),
  deleteListing: (id) => send(`/listings/${id}`, "DELETE"),
  clickStats: (days = 30) => request(`/admin/clicks?days=${days}`),

  // Használtcipő-hirdetések
  listings: (params) => request("/listings" + buildQuery(params)),
  listing: (id) => request(`/listings/${id}`),
  listingContact: (id) => request(`/listings/${id}/contact`),
  myListings: () => request("/listings/mine"),
  createListing: (data) => send("/listings", "POST", data),
  markSold: (id) => send(`/listings/${id}/sold`, "POST", {}),
  deleteOwnListing: (id) => send(`/listings/${id}`, "DELETE"),
  uploadListingImage: async (id, blob) => {
    const res = await fetch(`${BASE}/listings/${id}/images`, {
      method: "POST",
      headers: { "Content-Type": blob.type || "image/jpeg" },
      credentials: "include",
      body: blob,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `Hiba: ${res.status}`);
    return data;
  },
};

export const listingImageUrl = (imageId) => `${BASE}/listing-images/${imageId}`;

// ------------------------------------------------------------
// useApi - egyszeru hook adatlekereshez
//
// Harom allapotot ad vissza:
//   data    - a megerkezett adat (kezdetben null)
//   loading - toltes alatt van-e
//   error   - hibauzenet, ha volt
//
// A "deps" tomb mondja meg, mikor kell ujra lekerni
// (pl. amikor valtozik egy szuro).
// ------------------------------------------------------------
import { useState, useEffect } from "react";

export function useApi(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError(null);

    fetcher()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    // Ha a komponens eltunik vagy ujraindul a lekeres,
    // a regi valaszt eldobjuk - igy nem villog az adat.
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error };
}
