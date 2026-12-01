// ============================================================
// Használtcipő-hirdetés részletei
// src/pages/ListingDetailPage.jsx
// ============================================================

import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { api, listingImageUrl, useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Badge, Button, ErrorState, Panel, Price } from "../components/ui";
import { PREFERRED_LABEL, socialUrl } from "../data/listingOptions";

const STATUS = {
  pending: ["Moderálásra vár – még csak te látod", "amber"],
  rejected: ["Elutasítva – csak te látod", "rose"],
  sold: ["Eladva", "neutral"],
};

export default function ListingDetailPage() {
  const { id } = useParams();
  const { data: l, loading, error } = useApi(() => api.listing(id), [id]);

  if (loading) return <Wrapper><p className="text-gray-400">Betöltés…</p></Wrapper>;
  if (error || !l) {
    return (
      <Wrapper>
        <ErrorState>{error || "Ez a hirdetés nem található."}</ErrorState>
        <Link to="/hasznalt" className="text-meta mt-4 inline-block text-indigo-300 hover:text-indigo-200">
          ← Vissza a hirdetésekhez
        </Link>
      </Wrapper>
    );
  }

  const status = STATUS[l.status];

  return (
    <Wrapper>
      <Link to="/hasznalt" className="text-meta text-gray-400 hover:text-white">← Használt focicipők</Link>

      {/* Mobilon: képek → adatok és elérhetőség → leírás; asztali nézetben két oszlop */}
      <div className="mt-6 grid gap-7 lg:grid-cols-5 lg:grid-rows-[auto_1fr]">
        <div className="lg:col-span-3">
          <Gallery images={l.images} alt={`${l.brand_name} ${l.boot_name}`} />
        </div>

        <div className="space-y-7 lg:col-span-2 lg:row-span-2">
          <section className="surface-raised p-6">
            {status && <div className="mb-3"><Badge tone={status[1]}>{status[0]}</Badge></div>}
            <p className="text-meta text-gray-500">{l.brand_name}</p>
            <h1 className="mt-1 text-[clamp(1.6rem,1.3rem+1vw,2.2rem)] text-white">{l.boot_name}</h1>
            <div className="mt-4"><Price value={l.price_formatted} /></div>

            <dl className="mt-5 grid grid-cols-2 gap-4">
              <Spec label="Méret" value={`EU ${l.eu_size}`} />
              <Spec label="Állapot" value={l.condition_txt} />
              <Spec label="Település" value={l.location} />
              <Spec label="Feladva" value={new Date(l.created_at.replace(" ", "T") + "Z").toLocaleDateString("hu-HU")} />
              <Spec label="Eladó" value={l.seller_name} />
            </dl>

            <Link
              to={`/webshop/${l.brand_slug}/${l.boot_slug}`}
              className="text-meta mt-5 inline-block text-indigo-300 hover:text-indigo-200"
            >
              A modell adatlapja és új árai →
            </Link>
          </section>

          {l.status !== "sold" && <Contact listing={l} />}
          {l.is_owner && <OwnerActions listing={l} />}
          <NewPriceHint slug={l.boot_slug} brand={l.brand_slug} usedPrice={l.price_huf} />
        </div>

        <div className="lg:col-span-3 lg:self-start">
          <Panel title="Leírás">
            <p className="whitespace-pre-line text-gray-200">{l.description || "Nincs leírás."}</p>
            {l.vinted_url && (
              <a
                href={l.vinted_url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-meta mt-4 inline-block font-medium text-indigo-300 hover:text-indigo-200"
              >
                A hirdetés a Vinteden is megtalálható ↗
              </a>
            )}
          </Panel>
        </div>
      </div>
    </Wrapper>
  );
}

function Wrapper({ children }) {
  return <div className="mx-auto max-w-6xl px-4 pb-28 pt-12 sm:px-6">{children}</div>;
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

// ------------------------------------------------------------
// Képgaléria
// ------------------------------------------------------------
function Gallery({ images, alt }) {
  const [active, setActive] = useState(0);
  if (!images?.length) {
    return (
      <div className="surface-base flex aspect-[4/3] items-center justify-center text-gray-600">
        Ehhez a hirdetéshez nincs fénykép.
      </div>
    );
  }
  return (
    <div>
      <div className="surface-base overflow-hidden">
        <img src={listingImageUrl(images[active])} alt={alt} className="aspect-[4/3] w-full object-contain bg-black" />
      </div>
      {images.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {images.map((imgId, i) => (
            <button
              key={imgId}
              onClick={() => setActive(i)}
              aria-label={`${i + 1}. kép`}
              aria-current={i === active}
              className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border ${
                i === active ? "border-indigo-400" : "border-white/10 opacity-70 hover:opacity-100"
              }`}
            >
              <img src={listingImageUrl(imgId)} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Elérhetőség (csak bejelentkezve)
// ------------------------------------------------------------
function Contact({ listing }) {
  const { user } = useAuth();
  const [contact, setContact] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const reveal = async () => {
    setBusy(true);
    setError(null);
    try {
      setContact(await api.listingContact(listing.id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pref = contact?.preferred_contact;
  const rows = contact
    ? [
        contact.contact_phone && { key: "telefon", label: "Telefon", text: contact.contact_phone, href: `tel:${contact.contact_phone.replace(/[^\d+]/g, "")}` },
        contact.contact_email && { key: "email", label: "E-mail", text: contact.contact_email, href: `mailto:${contact.contact_email}` },
        contact.contact_social && {
          key: ["instagram", "facebook", "messenger", "tiktok"].includes(pref) ? pref : "social",
          label: ["instagram", "facebook", "messenger", "tiktok"].includes(pref) ? PREFERRED_LABEL[pref] : "Közösségi média",
          text: contact.contact_social,
          href: socialUrl(contact.contact_social, pref),
        },
      ].filter(Boolean)
    : [];

  return (
    <section className="surface-raised p-6" aria-labelledby="contact-title">
      <h2 id="contact-title" className="text-[1.25rem] text-white">Kapcsolatfelvétel</h2>

      {!user ? (
        <p className="mt-3 text-gray-400">
          Az eladó elérhetőségét{" "}
          <Link to="/belepes" className="text-indigo-300 hover:text-indigo-200">bejelentkezés</Link> után látod.
          Így védjük a hirdetőket a kéretlen üzenetektől.
        </p>
      ) : !contact ? (
        <>
          <p className="mt-3 text-gray-400">
            {listing.preferred_contact
              ? `Az eladó ezt kéri: ${PREFERRED_LABEL[listing.preferred_contact] || "egyéb"}.`
              : "Az eladó elérhetősége rejtve van."}
          </p>
          <Button className="mt-4" onClick={reveal} disabled={busy}>
            {busy ? "Betöltés…" : "Elérhetőség megjelenítése"}
          </Button>
          {error && <p role="alert" className="text-meta mt-3 text-rose-300">{error}</p>}
        </>
      ) : (
        <ul className="mt-4 space-y-2">
          {rows.map((r) => (
            <li key={r.key} className={`flex items-baseline justify-between gap-3 rounded-xl px-3 py-2 ${
              r.key === pref ? "bg-indigo-500/15 ring-1 ring-indigo-400/40" : "bg-white/[0.03]"
            }`}>
              <span className="text-meta text-gray-400">
                {r.label}{r.key === pref ? " · preferált" : ""}
              </span>
              <a href={r.href} target={r.href?.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer nofollow" className="break-all text-right text-white hover:text-indigo-200">
                {r.text}
              </a>
            </li>
          ))}
        </ul>
      )}

      <p className="text-meta mt-5 text-gray-500">
        Biztonsági tipp: ha lehet, személyesen vedd át és próbáld fel a cipőt, és ne utalj előre
        ismeretlennek. A FootballHu nem vesz részt az adásvételben.
      </p>
    </section>
  );
}

// ------------------------------------------------------------
// A feladó műveletei
// ------------------------------------------------------------
function OwnerActions({ listing }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);

  const run = async (fn, after) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <section className="surface-base p-5">
      <h2 className="text-[1.1rem] text-white">A te hirdetésed</h2>
      <div className="mt-4 flex flex-wrap gap-2">
        {listing.status === "approved" && (
          <Button variant="secondary" disabled={busy} onClick={() => run(() => api.markSold(listing.id), () => window.location.reload())}>
            Eladtam
          </Button>
        )}
        {confirm ? (
          <>
            <Button variant="danger" disabled={busy} onClick={() => run(() => api.deleteOwnListing(listing.id), () => navigate("/profil"))}>
              Biztosan törlöd?
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Mégse</Button>
          </>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>Hirdetés törlése</Button>
        )}
      </div>
      {error && <p role="alert" className="text-meta mt-3 text-rose-300">{error}</p>}
    </section>
  );
}

// ------------------------------------------------------------
// Összevetés az új árral (az ár-összehasonlító adataiból)
// ------------------------------------------------------------
function NewPriceHint({ slug, brand, usedPrice }) {
  const [best, setBest] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.boot(slug).then((b) => {
      if (cancelled || !b.offers?.length) return;
      setBest({ price: b.offers[0].price_huf, formatted: b.offers[0].price_formatted, n: b.offers.length });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [slug]);

  if (!best) return null;
  const saving = best.price - usedPrice;
  return (
    <section className="surface-base p-5">
      <p className="text-meta text-gray-500">Újonnan a legkedvezőbb ár</p>
      <p className="mt-1 text-white">
        <span className="price text-[1.3rem]">{best.formatted}</span>
        <span className="text-meta ml-2 text-gray-400">({best.n} webshopban)</span>
      </p>
      {saving > 0 && (
        <p className="text-meta mt-1 text-emerald-300">
          Ez a hirdetés {saving.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} Ft-tal olcsóbb.
        </p>
      )}
      <Link to={`/webshop/${brand}/${slug}`} className="text-meta mt-3 inline-block text-indigo-300 hover:text-indigo-200">
        Új árak összehasonlítása →
      </Link>
    </section>
  );
}
