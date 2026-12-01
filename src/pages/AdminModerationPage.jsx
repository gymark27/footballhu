// ============================================================
// Használtcipő-hirdetések moderálása – adminisztrátori felület (F-27)
// src/pages/AdminModerationPage.jsx
// ============================================================

import React, { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";

import { api, listingImageUrl } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Badge, Button, ErrorState, TabBar } from "../components/ui";

const STATUS = {
  pending: ["Moderálásra vár", "amber"],
  approved: ["Megjelenik", "emerald"],
  rejected: ["Elutasítva", "rose"],
  sold: ["Eladva", "neutral"],
};

// Ugyanaz, mint a szerveren (worker/index.js – LISTING_TRANSITIONS)
const TRANSITIONS = {
  pending: ["approved", "rejected"],
  approved: ["sold", "rejected"],
  rejected: ["pending", "approved"],
  sold: [],
};

const ACTION_LABEL = {
  approved: "Jóváhagyás",
  rejected: "Elutasítás",
  sold: "Eladottnak jelölés",
  pending: "Újra ellenőrzésre",
};

const fmtTime = (s) =>
  s ? new Date(s.replace(" ", "T") + "Z").toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" }) : "–";

export default function AdminModerationPage() {
  const { user, loading } = useAuth();

  if (loading) return <Shell><p className="text-gray-400">Betöltés…</p></Shell>;
  if (!user) return <Navigate to="/belepes" replace />;
  if (user.role !== "admin") {
    return <Shell><ErrorState>Ez az oldal csak adminisztrátoroknak érhető el.</ErrorState></Shell>;
  }
  return <Shell><Moderation /></Shell>;
}

function Shell({ children }) {
  return <div className="mx-auto max-w-5xl px-4 pb-28 pt-12 sm:px-6">{children}</div>;
}

function Moderation() {
  const [status, setStatus] = useState("pending");
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.adminListings(status)
      .then((list) => { if (!cancelled) { setItems(list); setError(null); } })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [status, reloadKey]);

  const tabs = Object.entries(STATUS).map(([k, [label]]) => [k, label]);

  return (
    <>
      <header className="mb-8">
        <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">Adminisztráció</p>
        <h1 className="mt-2 text-white">Hirdetések moderálása</h1>
        <p className="prose-narrow mt-3 text-gray-400">
          A használtcipő-hirdetések csak jóváhagyás után jelennek meg a modell oldalán.
        </p>
        <p className="text-meta mt-3">
          <Link to="/profil" className="text-gray-400 hover:text-white">← Vissza a profilhoz</Link>
        </p>
      </header>

      <div className="-mx-1 mb-6 overflow-x-auto px-1 pb-1">
        <TabBar tabs={tabs} value={status} onChange={setStatus} idPrefix="mod-status" />
      </div>

      {error && <ErrorState onRetry={reload}>{error}</ErrorState>}
      {items === null && !error && <p className="text-gray-400">Betöltés…</p>}
      {items?.length === 0 && (
        <div className="surface-base p-8 text-center text-gray-400">Ebben a csoportban nincs hirdetés.</div>
      )}

      <ul className="space-y-3">
        {items?.map((l) => <ListingCard key={l.id} listing={l} onChanged={reload} />)}
      </ul>
    </>
  );
}

function ListingCard({ listing: l, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [label, tone] = STATUS[l.status] || STATUS.pending;

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <li className="surface-base p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{label}</Badge>
            <span className="text-meta text-gray-500">#{l.id} · {fmtTime(l.created_at)}</span>
          </div>
          <Link
            to={`/webshop/${l.brand_slug}/${l.boot_slug}`}
            className="mt-2 block font-semibold text-white hover:text-indigo-300"
          >
            {l.boot_name}
          </Link>
          <p className="text-meta mt-1 text-gray-400">
            EU {l.eu_size} · {l.condition_txt}
            {l.location ? ` · ${l.location}` : ""}
          </p>
          {l.description && <p className="mt-2 whitespace-pre-line text-gray-300">{l.description}</p>}
          {l.images?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {l.images.map((imgId) => (
                <a key={imgId} href={listingImageUrl(imgId)} target="_blank" rel="noreferrer"
                  className="block h-20 w-20 overflow-hidden rounded-lg border border-white/10">
                  <img src={listingImageUrl(imgId)} alt="" className="h-full w-full object-cover" />
                </a>
              ))}
            </div>
          )}
          <dl className="text-meta mt-3 grid gap-x-6 gap-y-1 text-gray-400 sm:grid-cols-2">
            <div>Név: <span className="text-gray-200">{l.seller_name}</span></div>
            <div>Fiók: {l.account_name} ({l.email})</div>
            {l.contact_phone && <div>Telefon: <span className="text-gray-200">{l.contact_phone}</span></div>}
            {l.contact_email && <div>E-mail: <span className="text-gray-200">{l.contact_email}</span></div>}
            {l.contact_social && <div>Közösségi: <span className="text-gray-200">{l.contact_social}</span></div>}
            {l.preferred_contact && <div>Preferált: <span className="text-gray-200">{l.preferred_contact}</span></div>}
            {l.vinted_url && (
              <div className="sm:col-span-2">
                Vinted: <a href={l.vinted_url} target="_blank" rel="noreferrer nofollow" className="break-all text-indigo-300">{l.vinted_url}</a>
              </div>
            )}
          </dl>
        </div>
        <p className="price whitespace-nowrap text-[1.4rem] text-amber-300">{l.price_formatted}</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-white/10 pt-4">
        {TRANSITIONS[l.status].map((to) => (
          <Button
            key={to}
            variant={to === "approved" ? "primary" : "secondary"}
            disabled={busy}
            onClick={() => run(() => api.setListingStatus(l.id, to))}
          >
            {ACTION_LABEL[to]}
          </Button>
        ))}
        {confirmDelete ? (
          <>
            <Button variant="danger" disabled={busy} onClick={() => run(() => api.deleteListing(l.id))}>
              Biztosan törlöd?
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>Mégse</Button>
          </>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>Törlés</Button>
        )}
      </div>
      {error && <p role="alert" className="text-meta mt-3 text-rose-300">{error}</p>}
    </li>
  );
}
