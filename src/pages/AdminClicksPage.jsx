// ============================================================
// Partnerhivatkozások kattintási statisztikája (F-35)
// src/pages/AdminClicksPage.jsx
// ============================================================

import React, { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";

import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ErrorState, TabBar } from "../components/ui";

const SOURCE_LABEL = { termekoldal: "Termékoldal", bootsfinder: "BootsFinder", lista: "Terméklista", egyeb: "Egyéb" };

export default function AdminClicksPage() {
  const { user, loading } = useAuth();
  if (loading) return <Shell><p className="text-gray-400">Betöltés…</p></Shell>;
  if (!user) return <Navigate to="/belepes" replace />;
  if (user.role !== "admin") {
    return <Shell><ErrorState>Ez az oldal csak adminisztrátoroknak érhető el.</ErrorState></Shell>;
  }
  return <Shell><Stats /></Shell>;
}

function Shell({ children }) {
  return <div className="mx-auto max-w-5xl px-4 pb-28 pt-12 sm:px-6">{children}</div>;
}

function Stats() {
  const [days, setDays] = useState("30");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.clickStats(Number(days))
      .then((d) => { if (!cancelled) { setData(d); setError(null); } })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [days]);

  return (
    <>
      <header className="mb-8">
        <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">Adminisztráció</p>
        <h1 className="mt-2 text-white">Kattintások a webshopokba</h1>
        <p className="prose-narrow mt-3 text-gray-400">
          Hányszor kattintottak a látogatók egy partnerajánlatra. Személyes adatot nem tárolunk,
          a keresőrobotok kattintásait nem számoljuk.
        </p>
        <p className="text-meta mt-3">
          <Link to="/profil" className="text-gray-400 hover:text-white">← Vissza a profilhoz</Link>
        </p>
      </header>

      <div className="mb-6">
        <TabBar tabs={[["7", "7 nap"], ["30", "30 nap"], ["90", "90 nap"]]} value={days} onChange={setDays} idPrefix="clicks-days" />
      </div>

      {error && <ErrorState>{error}</ErrorState>}
      {!data && !error && <p className="text-gray-400">Betöltés…</p>}

      {data && (
        <>
          <div className="surface-base mb-6 p-5">
            <p className="text-meta text-gray-500">Összes kattintás az elmúlt {data.days} napban</p>
            <p className="price mt-1 text-[2.2rem] text-white">{data.total}</p>
          </div>

          {data.total === 0 ? (
            <p className="text-gray-400">Ebben az időszakban még nem volt kattintás.</p>
          ) : (
            <div className="grid gap-6 md:grid-cols-2">
              <CountTable title="Partnerenként" rows={data.by_partner} />
              <CountTable title="Honnan kattintottak" rows={data.by_source} label={(k) => SOURCE_LABEL[k] || k} />
              <CountTable title="Legtöbbet kattintott modellek" rows={data.by_boot} />
              <CountTable title="Naponta" rows={data.daily.map((d) => ({ key: d.day, n: d.n }))} />
            </div>
          )}
        </>
      )}
    </>
  );
}

function CountTable({ title, rows, label = (k) => k }) {
  return (
    <section className="surface-raised p-5">
      <h2 className="mb-3 text-[1.15rem] text-white">{title}</h2>
      <table className="w-full text-left">
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-white/5 last:border-0">
              <td className="py-2 pr-3 text-gray-300">{label(r.key)}</td>
              <td className="py-2 text-right font-semibold text-white">{r.n}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
