// ============================================================
// Használtcipő-hirdetés feladása
// src/pages/NewListingPage.jsx
// ============================================================

import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { resizeImage } from "../lib/imageResize";
import { Button, ErrorState } from "../components/ui";
import { CONDITIONS, FIELD, PREFERRED, SIZES } from "../data/listingOptions";

const MAX_IMAGES = 5;
const MAX_DESC = 2000;

export default function NewListingPage() {
  const { user, loading } = useAuth();

  return (
    <div className="mx-auto max-w-3xl px-4 pb-28 pt-12 sm:px-6">
      <Link to="/hasznalt" className="text-meta text-gray-400 hover:text-white">← Használt focicipők</Link>
      <header className="mb-8 mt-4">
        <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">Hirdetésfeladás</p>
        <h1 className="mt-2 text-white">Add el a csukádat</h1>
        <p className="prose-narrow mt-3 text-gray-400">
          A hirdetés moderálás után jelenik meg. A neved, a leírás és a képek mindenkinek látszanak,
          az elérhetőségeidet csak bejelentkezett felhasználók látják.
        </p>
      </header>

      {loading ? (
        <p className="text-gray-400">Betöltés…</p>
      ) : !user ? (
        <section className="surface-raised p-6">
          <p className="text-gray-300">A hirdetésfeladáshoz be kell jelentkezned.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/belepes"><Button>Belépés</Button></Link>
            <Link to="/regisztracio"><Button variant="secondary">Regisztráció</Button></Link>
          </div>
        </section>
      ) : (
        <ListingForm user={user} />
      )}
    </div>
  );
}

function ListingForm({ user }) {
  const [params] = useSearchParams();
  const [boots, setBoots] = useState([]);
  const [form, setForm] = useState({
    boot_slug: params.get("modell") || "",
    eu_size: "",
    condition_txt: "",
    price_huf: "",
    location: "",
    description: "",
    vinted_url: "",
    seller_name: user.name || "",
    contact_phone: "",
    contact_email: user.email || "",
    contact_social: "",
    preferred_contact: "email",
    consent: false,
  });
  const [files, setFiles] = useState([]); // { file, url }
  const [phase, setPhase] = useState({ step: "form", error: null, progress: null, listingId: null, failed: [] });

  useEffect(() => {
    api.allBoots().then(setBoots).catch(() => setBoots([]));
  }, []);

  const byBrand = useMemo(() => {
    const groups = {};
    for (const b of boots) (groups[b.brand_name] ??= []).push(b);
    return Object.entries(groups);
  }, [boots]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const addFiles = (e) => {
    const picked = [...(e.target.files || [])].filter((f) => f.type.startsWith("image/"));
    const room = MAX_IMAGES - files.length;
    setFiles([...files, ...picked.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
    e.target.value = "";
  };
  const removeFile = (i) => {
    URL.revokeObjectURL(files[i].url);
    setFiles(files.filter((_, j) => j !== i));
  };

  const submit = async (e) => {
    e.preventDefault();
    const boot = boots.find((b) => b.slug === form.boot_slug);
    if (!boot) return setPhase({ ...phase, error: "Válaszd ki a modellt." });

    setPhase({ step: "sending", error: null, progress: "Hirdetés mentése…", listingId: null, failed: [] });
    try {
      const { boot_slug: _s, ...rest } = form;
      const { listing } = await api.createListing({ ...rest, boot_id: boot.id });

      const failed = [];
      for (let i = 0; i < files.length; i++) {
        setPhase((p) => ({ ...p, progress: `Képek feltöltése: ${i + 1} / ${files.length}` }));
        try {
          const blob = await resizeImage(files[i].file);
          await api.uploadListingImage(listing.id, blob);
        } catch (err) {
          failed.push(err.message);
        }
      }
      setPhase({ step: "done", error: null, progress: null, listingId: listing.id, failed });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setPhase({ step: "form", error: err.message, progress: null, listingId: null, failed: [] });
    }
  };

  if (phase.step === "done") {
    return (
      <section className="surface-raised p-6 sm:p-8" role="status">
        <h2 className="text-white">Köszönjük, megkaptuk a hirdetésed!</h2>
        <p className="mt-3 text-gray-300">
          Moderálás után jelenik meg a használt cipők között és a modell oldalán. Addig csak te látod.
        </p>
        {phase.failed.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/[0.08] p-4 text-amber-100">
            <p>Néhány képet nem sikerült feltölteni:</p>
            <ul className="text-meta mt-2 list-disc pl-5">{phase.failed.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <Link to={`/hasznalt/${phase.listingId}`}><Button>Megnézem a hirdetést</Button></Link>
          <Link to="/profil"><Button variant="secondary">Hirdetéseim</Button></Link>
        </div>
      </section>
    );
  }

  const sending = phase.step === "sending";
  const needSocial = ["instagram", "facebook", "messenger", "tiktok"].includes(form.preferred_contact);

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {/* 1. A cipő */}
      <Section title="A cipő">
        <label className="block sm:col-span-2">
          <span className="text-meta mb-1.5 block text-gray-400">Modell *</span>
          <select className={FIELD} value={form.boot_slug} onChange={set("boot_slug")} required>
            <option value="">Válaszd ki a katalógusból</option>
            {byBrand.map(([brand, list]) => (
              <optgroup key={brand} label={brand}>
                {list.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <Field label="Méret (EU) *">
          <select className={FIELD} value={form.eu_size} onChange={set("eu_size")} required>
            <option value="">Válassz</option>
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Állapot *">
          <select className={FIELD} value={form.condition_txt} onChange={set("condition_txt")} required>
            <option value="">Válassz</option>
            {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Ár (Ft) *">
          <input className={FIELD} inputMode="numeric" placeholder="pl. 25000" value={form.price_huf}
            onChange={(e) => setForm({ ...form, price_huf: e.target.value.replace(/\D/g, "") })} required />
        </Field>
        <Field label="Település">
          <input className={FIELD} placeholder="pl. Győr" maxLength={80} value={form.location} onChange={set("location")} />
        </Field>
      </Section>

      {/* 2. Leírás */}
      <Section title="Leírás">
        <label className="block sm:col-span-2">
          <span className="text-meta mb-1.5 block text-gray-400">
            Pontos leírás * – állapot, esetleges hibák, hányszor hordtad, miért adod el, van-e doboza
          </span>
          <textarea className={FIELD} rows={6} maxLength={MAX_DESC} value={form.description} onChange={set("description")}
            placeholder="pl. Két szezont használtam füves pályán, a stoplik épek, a bal orránál kicsit kopott…" required />
          <span className="text-meta mt-1 block text-right text-gray-600">{form.description.length} / {MAX_DESC}</span>
        </label>
        <label className="block sm:col-span-2">
          <span className="text-meta mb-1.5 block text-gray-400">Vinted-hirdetés (ha ott is fent van)</span>
          <input className={FIELD} inputMode="url" placeholder="https://www.vinted.hu/items/…" value={form.vinted_url} onChange={set("vinted_url")} />
        </label>
      </Section>

      {/* 3. Képek */}
      <Section title={`Képek (legfeljebb ${MAX_IMAGES})`}>
        <div className="sm:col-span-2">
          <p className="text-meta mb-3 text-gray-400">
            Az első kép lesz a borítókép. A feltöltés előtt kicsinyítjük őket, és eltávolítjuk a
            bennük tárolt helyadatokat.
          </p>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {files.map((f, i) => (
              <div key={f.url} className="relative aspect-square overflow-hidden rounded-xl border border-white/10">
                <img src={f.url} alt={`${i + 1}. kép`} className="h-full w-full object-cover" />
                {i === 0 && <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 text-[12px] text-white">Borító</span>}
                <button type="button" onClick={() => removeFile(i)} aria-label={`${i + 1}. kép törlése`}
                  className="absolute right-1.5 top-1.5 h-7 w-7 rounded-full bg-black/75 text-white hover:bg-rose-500">×</button>
              </div>
            ))}
            {files.length < MAX_IMAGES && (
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/20 text-center text-meta text-gray-400 hover:border-indigo-300 hover:text-white">
                <span className="text-2xl" aria-hidden="true">+</span>
                Kép hozzáadása
                <input type="file" accept="image/*" multiple className="sr-only" onChange={addFiles} />
              </label>
            )}
          </div>
        </div>
      </Section>

      {/* 4. Elérhetőség */}
      <Section title="Elérhetőség">
        <Field label="Név *">
          <input className={FIELD} maxLength={60} value={form.seller_name} onChange={set("seller_name")} required />
        </Field>
        <Field label="Telefonszám">
          <input className={FIELD} type="tel" placeholder="+36 30 123 4567" value={form.contact_phone} onChange={set("contact_phone")} />
        </Field>
        <Field label="E-mail">
          <input className={FIELD} type="email" value={form.contact_email} onChange={set("contact_email")} />
        </Field>
        <Field label="Közösségi média">
          <input className={FIELD} placeholder="@felhasznalonev vagy profil-link" value={form.contact_social} onChange={set("contact_social")} />
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="text-meta mb-2 text-gray-400">Hol keressenek legszívesebben? *</legend>
          <div className="flex flex-wrap gap-2">
            {PREFERRED.map((p) => (
              <label key={p.value} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-[15px] transition-colors ${
                form.preferred_contact === p.value ? "border-indigo-400/70 bg-indigo-500/20 text-indigo-100" : "border-white/10 text-gray-400 hover:border-white/30"
              }`}>
                <input type="radio" name="preferred" value={p.value} checked={form.preferred_contact === p.value}
                  onChange={set("preferred_contact")} className="sr-only" />
                {p.label}
              </label>
            ))}
          </div>
          {needSocial && !form.contact_social && (
            <p className="text-meta mt-2 text-amber-200/90">Add meg fent a felhasználóneved vagy a profilod linkjét.</p>
          )}
        </fieldset>
      </Section>

      <label className="flex items-start gap-3 text-gray-300">
        <input type="checkbox" checked={form.consent} onChange={set("consent")} className="mt-1 h-4 w-4 shrink-0 accent-indigo-400" />
        <span>
          Hozzájárulok, hogy a megadott elérhetőségeimet a bejelentkezett felhasználók lássák a
          hirdetés megjelenése alatt. Részletek az{" "}
          <Link to="/adatvedelem" className="text-indigo-300 hover:text-indigo-200">adatkezelési tájékoztatóban</Link>.
        </span>
      </label>

      {phase.error && <ErrorState>{phase.error}</ErrorState>}

      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={sending}>{sending ? "Küldés…" : "Hirdetés beküldése"}</Button>
        {phase.progress && <span role="status" className="text-meta text-gray-400">{phase.progress}</span>}
      </div>
    </form>
  );
}

function Section({ title, children }) {
  return (
    <section className="surface-raised p-5 sm:p-6">
      <h2 className="mb-4 text-[1.25rem] text-white">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="text-meta mb-1.5 block text-gray-400">{label}</span>
      {children}
    </label>
  );
}
