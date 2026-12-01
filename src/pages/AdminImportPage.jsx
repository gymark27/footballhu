// ============================================================
// Termékfeed-import – adminisztrátori felület
// src/pages/AdminImportPage.jsx
//
// Források (feedek) kezelése és futtatása, kézi feltöltés,
// futásnapló és a kézi ellenőrzési sor (F-28 … F-33).
// ============================================================

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";

import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { chunkCsv, looksLikeCsv } from "../lib/csvChunks";
import { buildProposals } from "../lib/proposals";
import { planAutoResolve, HOLD_REASONS } from "../lib/autoResolve";
import { generationOf } from "../../worker/feed/normalize.js";
import { Badge, Button, ErrorState, TabBar } from "../components/ui";

// ------------------------------------------------------------
// Feliratok
// ------------------------------------------------------------
const KIND_LABELS = {
  google_xml: "Google Shopping XML",
  arukereso_xml: "Árukereső XML",
  csv: "CSV-táblázat",
  product_pages: "Termékoldalak (schema.org)",
  auto: "Automatikus felismerés",
};
const FEED_KINDS = ["google_xml", "arukereso_xml", "csv", "product_pages"];

const RUN_STATUS = {
  ok: ["Sikeres", "emerald"],
  partial: ["Részleges", "amber"],
  error: ["Hiba", "rose"],
  running: ["Fut", "indigo"],
};
const TRIGGERS = { cron: "ütemezett", manual: "kézi indítás", upload: "feltöltés" };

const ITEM_TABS = [
  ["review", "Ellenőrzésre vár"],
  ["unmatched", "Nem párosított"],
  ["matched", "Párosítva"],
  ["skipped", "Kihagyva"],
  ["ignored", "Figyelmen kívül"],
];
const METHODS = { gtin: "vonalkód", key: "névkulcs", similarity: "szöveghasonlóság", manual: "kézi döntés" };

const FIELD =
  "w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-[15px] text-white placeholder-gray-600 transition-colors focus:border-indigo-400";

const partnerLabel = (p) => `${p.name}${p.is_demo ? " (demó)" : !p.is_active ? " (rejtett)" : ""}`;

// Ennyi CSV-sor megy egy kérésben (a Workers ingyenes csomagjának processzoridő-korlátja miatt)
const CHUNK_ROWS = 80;

const fmtFt = (n) => (n == null ? "–" : `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} Ft`);
const fmtTime = (s) => (s ? new Date(s.replace(" ", "T") + "Z").toLocaleString("hu-HU", { dateStyle: "short", timeStyle: "short" }) : "–");

// ============================================================
// Oldal
// ============================================================
export default function AdminImportPage() {
  const { user, loading } = useAuth();

  if (loading) return <Shell><p className="text-gray-400">Betöltés…</p></Shell>;
  if (!user) return <Navigate to="/belepes" replace />;
  if (user.role !== "admin") {
    return (
      <Shell>
        <ErrorState>Ez az oldal csak adminisztrátoroknak érhető el.</ErrorState>
      </Shell>
    );
  }
  return (
    <Shell>
      <Dashboard />
    </Shell>
  );
}

function Shell({ children }) {
  return <div className="mx-auto max-w-6xl px-4 pb-28 pt-12 sm:px-6">{children}</div>;
}

// ============================================================
// Vezérlőpult
// ============================================================
function Dashboard() {
  const [feeds, setFeeds] = useState([]);
  const [partners, setPartners] = useState([]);
  const [runs, setRuns] = useState([]);
  const [summary, setSummary] = useState([]);
  const [error, setError] = useState(null);
  const [lastResult, setLastResult] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [version, setVersion] = useState(0); // a tételek újratöltéséhez

  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.importFeeds(), api.importPartners(), api.importRuns(), api.importSummary()])
      .then(([f, p, r, s]) => {
        if (cancelled) return;
        setFeeds(f);
        setPartners(p);
        setRuns(r);
        setSummary(s);
        setError(null);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [reloadKey]);

  const afterRun = (result) => {
    setLastResult(result);
    setVersion((v) => v + 1);
    load();
  };

  const counts = useMemo(() => {
    const c = {};
    for (const row of summary) c[row.status] = (c[row.status] || 0) + row.n;
    return c;
  }, [summary]);

  return (
    <>
      <header className="mb-8">
        <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">
          Adminisztráció
        </p>
        <h1 className="mt-2 text-white">Webshopok és termékimport</h1>
        <p className="prose-narrow mt-3 text-gray-400">
          A webshopok termékadatait (feed vagy a gyűjtőszkript CSV-je) itt lehet beolvasni.
          A rendszer a tételeket a katalógus modelljeihez párosítja; amit nem tud biztosan
          eldönteni, az az ellenőrzési sorba kerül. A nyilvános oldalon csak az aktív webshopok
          árai látszanak.
        </p>
        <p className="text-meta mt-3">
          <Link to="/profil" className="text-gray-400 hover:text-white">← Vissza a profilhoz</Link>
        </p>
      </header>

      {error && <div className="mb-6"><ErrorState onRetry={load}>{error}</ErrorState></div>}

      <SummaryStrip counts={counts} />

      {lastResult && <RunResult result={lastResult} onClose={() => setLastResult(null)} />}

      <PartnersPanel version={reloadKey} onChanged={load} />

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <FeedsPanel feeds={feeds} partners={partners} onRun={afterRun} onSaved={load} />
        <UploadPanel partners={partners} onDone={afterRun} />
      </div>

      <RunsPanel runs={runs} />

      <AutoResolvePanel partners={partners} onChanged={load} />
      <ProfilesPanel />

      <DuplicatesPanel partners={partners} onChanged={load} />

      <CatalogProposals partners={partners} onChanged={load} />

      <GroupApproval partners={partners} onChanged={load} />

      <ReviewQueue partners={partners} counts={counts} version={version} onChanged={load} />
    </>
  );
}

// ------------------------------------------------------------
// Összesítő
// ------------------------------------------------------------
function SummaryStrip({ counts }) {
  const items = [
    ["matched", "párosítva", "text-emerald-300"],
    ["review", "ellenőrzésre vár", "text-amber-300"],
    ["unmatched", "nem párosított", "text-rose-300"],
    ["skipped", "kihagyva", "text-gray-300"],
  ];
  return (
    <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([key, label, color]) => (
        <div key={key} className="surface-base p-4">
          <dt className="text-meta text-gray-500">{label}</dt>
          <dd className={`price mt-1 text-[1.8rem] ${color}`}>{counts[key] || 0}</dd>
        </div>
      ))}
    </dl>
  );
}

// ------------------------------------------------------------
// Egy futás eredménye (a gomb megnyomása után)
// ------------------------------------------------------------
function RunResult({ result, onClose }) {
  const [label, tone] = RUN_STATUS[result.status] || RUN_STATUS.error;
  return (
    <section className="surface-raised mb-6 p-5" role="status">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tone}>{label}</Badge>
          <span className="text-gray-300">
            #{result.run_id} futás · {result.rows_total} tétel · {result.duration_ms} ms
          </span>
        </div>
        <Button variant="ghost" onClick={onClose}>Bezárás</Button>
      </div>
      <RunNumbers run={result} />
      <Messages list={result.messages} />
    </section>
  );
}

function RunNumbers({ run }) {
  const rows = [
    ["Párosítva", run.rows_matched],
    ["Ellenőrzésre", run.rows_review],
    ["Nem párosított", run.rows_unmatched],
    ["Kihagyva", run.rows_skipped],
    ["Új ajánlat", run.offers_new],
    ["Árváltozás", run.offers_changed],
    ["Változatlan", run.offers_unchanged],
    ["Lezárt ajánlat", run.offers_closed],
  ];
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 border-b border-white/5 pb-1.5">
          <dt className="text-meta text-gray-500">{k}</dt>
          <dd className="text-meta font-semibold text-white">{v ?? 0}</dd>
        </div>
      ))}
    </dl>
  );
}

function Messages({ list }) {
  if (!list?.length) return null;
  return (
    <ul className="mt-4 space-y-1">
      {list.slice(0, 8).map((m, i) => (
        <li key={i} className="text-meta flex gap-2 text-amber-200/90">
          <span aria-hidden="true">!</span>
          <span>{m}</span>
        </li>
      ))}
      {list.length > 8 && <li className="text-meta text-gray-500">… és még {list.length - 8} üzenet</li>}
    </ul>
  );
}

// ============================================================
// Források
// ============================================================
function FeedsPanel({ feeds, partners, onRun, onSaved }) {
  const [adding, setAdding] = useState(false);

  return (
    <section className="surface-raised p-5 sm:p-6" aria-labelledby="imp-feeds">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="imp-feeds" className="text-[1.35rem] text-white">Források</h2>
        <Button variant="secondary" onClick={() => setAdding((a) => !a)}>
          {adding ? "Mégse" : "Új forrás"}
        </Button>
      </div>

      {adding && (
        <FeedForm
          partners={partners}
          onCancel={() => setAdding(false)}
          onSave={async (data) => {
            await api.createFeed(data);
            setAdding(false);
            onSaved();
          }}
        />
      )}

      {feeds.length === 0 ? (
        <p className="text-gray-400">Még nincs beállított forrás.</p>
      ) : (
        <ul className="space-y-3">
          {feeds.map((f) => (
            <FeedRow key={f.id} feed={f} partners={partners} onRun={onRun} onSaved={onSaved} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FeedRow({ feed, partners, onRun, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const pages = feed.settings_json?.urls?.length || 0;
  const runnable = feed.kind === "product_pages" ? pages > 0 : Boolean(feed.url);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      onRun(await api.runFeed(feed.id));
    } catch (err) {
      if (err.data?.run_id) onRun(err.data);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const last = feed.last_run;
  const [label, tone] = last ? RUN_STATUS[last.status] || RUN_STATUS.error : [];

  return (
    <li className="surface-base p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-white">
            {feed.label}
            {!feed.is_active && <span className="text-meta ml-2 text-gray-500">(kikapcsolva)</span>}
          </p>
          <p className="text-meta mt-1 text-gray-400">
            {feed.partner_name} · {KIND_LABELS[feed.kind] || feed.kind}
          </p>
          <p className="text-meta mt-1 break-all text-gray-500">
            {feed.kind === "product_pages"
              ? `${pages} termékoldal`
              : feed.url || "Nincs megadva feedcím – addig kézi feltöltéssel tölthető."}
          </p>
          {last && (
            <p className="text-meta mt-2 flex flex-wrap items-center gap-2 text-gray-400">
              <Badge tone={tone}>{label}</Badge>
              <span>
                {fmtTime(last.started_at)} · {last.rows_matched} párosítva, {last.rows_review} ellenőrzésre,{" "}
                {last.rows_unmatched} nem párosított
              </span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button onClick={run} disabled={!runnable || busy}>{busy ? "Fut…" : "Futtatás"}</Button>
          <Button variant="secondary" onClick={() => setEditing((e) => !e)}>
            {editing ? "Mégse" : "Szerkesztés"}
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="text-meta mt-3 text-rose-300">{error}</p>}
      {editing && (
        <div className="mt-4 border-t border-white/10 pt-4">
          <FeedForm
            feed={feed}
            partners={partners}
            onCancel={() => setEditing(false)}
            onSave={async (data) => {
              await api.updateFeed(feed.id, data);
              setEditing(false);
              onSaved();
            }}
          />
        </div>
      )}
    </li>
  );
}

function FeedForm({ feed, partners, onSave, onCancel }) {
  const [form, setForm] = useState(() => ({
    partner_id: feed?.partner_id ?? partners[0]?.id ?? "",
    label: feed?.label ?? "",
    kind: feed?.kind ?? "google_xml",
    url: feed?.url ?? "",
    urls: (feed?.settings_json?.urls || []).join("\n"),
    is_active: feed ? Boolean(feed.is_active) : true,
  }));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const pages = form.kind === "product_pages";
    const settings = { ...(feed?.settings_json || {}) };
    if (pages) settings.urls = form.urls.split(/\s+/).map((u) => u.trim()).filter(Boolean);
    try {
      await onSave({
        partner_id: Number(form.partner_id),
        label: form.label,
        kind: form.kind,
        url: pages ? null : form.url.trim() || null,
        settings,
        is_active: form.is_active,
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-4 grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Partner</span>
        <select className={FIELD} value={form.partner_id} onChange={set("partner_id")} disabled={Boolean(feed)}>
          {partners.map((p) => <option key={p.id} value={p.id}>{partnerLabel(p)}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Megnevezés</span>
        <input className={FIELD} value={form.label} onChange={set("label")} placeholder="pl. BootStore – Google-feed" required />
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Formátum</span>
        <select className={FIELD} value={form.kind} onChange={set("kind")}>
          {FEED_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
      </label>
      {form.kind === "product_pages" ? (
        <label className="block sm:col-span-2">
          <span className="text-meta mb-1.5 block text-gray-400">
            Termékoldalak címe, soronként egy (a robots.txt tiltását betartjuk, oldalanként 1,5 mp szünettel)
          </span>
          <textarea className={FIELD} rows={3} value={form.urls} onChange={set("urls")} placeholder="https://…" />
        </label>
      ) : (
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Feed címe (https)</span>
          <input className={FIELD} value={form.url} onChange={set("url")} placeholder="https://…/feed.xml" inputMode="url" />
        </label>
      )}
      <label className="flex items-center gap-2 text-gray-300 sm:col-span-2">
        <input type="checkbox" checked={form.is_active} onChange={set("is_active")} className="h-4 w-4 accent-indigo-400" />
        Az ütemezett futtatás is olvassa be
      </label>
      {error && <p role="alert" className="text-meta text-rose-300 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>{busy ? "Mentés…" : "Mentés"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Mégse</Button>
      </div>
    </form>
  );
}

// ============================================================
// Kézi feltöltés
// ============================================================
function UploadPanel({ partners, onDone }) {
  const [chosenPartner, setPartnerId] = useState("");
  const [kind, setKind] = useState("auto");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [summary, setSummary] = useState(null);
  const partnerId = chosenPartner || String(partners[0]?.id ?? "");
  const multi = files.length > 1;

  // Több fájlnál a webshop a fájlnévből jön: adatok/sportano.csv → „sportano” URL-nevű webshop
  const partnerFor = (file) => {
    const key = file.name.replace(/\.[^.]+$/, "").toLowerCase();
    return partners.find((p) => p.slug === key) || null;
  };
  const unknown = multi ? files.filter((f) => !partnerFor(f)).map((f) => f.name) : [];

  const uploadOne = async (file, pid, label) => {
    const content = await readText(file);
    const chunks = looksLikeCsv(content, kind) ? chunkCsv(content, CHUNK_ROWS) : [];
    if (chunks.length <= 1) return api.uploadFeed(pid, kind, content);
    // Nagy CSV: részletekben, ugyanabba a futásba; az ajánlatok az utolsó után frissülnek.
    let runId = null;
    let result = null;
    for (let i = 0; i < chunks.length; i++) {
      setProgress(`${label}${i + 1}/${chunks.length}. részlet feldolgozása…`);
      result = await api.uploadFeedChunk(pid, kind === "auto" ? "csv" : kind, chunks[i], runId, i === chunks.length - 1);
      runId = result.run_id;
    }
    return result;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!files.length || unknown.length) return;
    const form = e.target;
    setBusy(true);
    setError(null);
    setSummary(null);
    const done = [];
    try {
      for (const [i, file] of files.entries()) {
        const p = multi ? partnerFor(file) : partners.find((x) => String(x.id) === partnerId);
        const label = multi ? `${p.name} (${i + 1}/${files.length}): ` : "";
        try {
          const r = await uploadOne(file, p.id, label);
          done.push({ name: p.name, ok: true, r });
          if (!multi) onDone(r);
        } catch (err) {
          if (!multi) throw err;
          done.push({ name: p.name, ok: false, error: err.message, r: err.data });
        }
      }
      if (multi) {
        setSummary(done);
        const last = [...done].reverse().find((d) => d.r?.run_id);
        if (last) onDone(last.r);
      }
      setFiles([]);
      form.reset();
    } catch (err) {
      if (err.data?.run_id) onDone(err.data);
      else setError(err.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <section className="surface-raised p-5 sm:p-6" aria-labelledby="imp-upload">
      <h2 id="imp-upload" className="mb-1 text-[1.35rem] text-white">Kézi feltöltés</h2>
      <p className="text-meta mb-4 text-gray-400">
        A webshop feedje vagy a gyűjtőszkript CSV-je (adatok/&lt;bolt&gt;.csv). Több fájl is kijelölhető
        egyszerre: ilyenkor a fájlnév választja ki a webshopot (sportano.csv → „sportano”). Fájlonként
        legfeljebb 5 MB; a nagy CSV-t a felület részletekben küldi.
      </p>
      <form onSubmit={submit} className="space-y-3">
        {!multi && (
          <label className="block">
            <span className="text-meta mb-1.5 block text-gray-400">Webshop</span>
            <select className={FIELD} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              {partners.map((p) => <option key={p.id} value={p.id}>{partnerLabel(p)}</option>)}
            </select>
          </label>
        )}
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Formátum</span>
          <select className={FIELD} value={kind} onChange={(e) => setKind(e.target.value)}>
            {["auto", ...FEED_KINDS].map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">Fájl(ok)</span>
          <input
            type="file"
            multiple
            accept=".xml,.csv,.txt,.html,.htm"
            onChange={(e) => { setFiles([...(e.target.files || [])]); setSummary(null); }}
            className="block w-full text-[15px] text-gray-300 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-white hover:file:bg-white/15"
          />
        </label>
        {multi && (
          <ul className="text-meta space-y-1">
            {files.map((f) => {
              const p = partnerFor(f);
              return (
                <li key={f.name} className={p ? "text-gray-300" : "text-rose-300"}>
                  {f.name} → {p ? partnerLabel(p) : "nincs ilyen URL-nevű webshop"}
                </li>
              );
            })}
          </ul>
        )}
        {unknown.length > 0 && (
          <p role="alert" className="text-meta text-rose-300">
            Előbb vedd fel ezeket a webshopokat (URL-név = fájlnév): {unknown.join(", ")}
          </p>
        )}
        {error && <p role="alert" className="text-meta text-rose-300">{error}</p>}
        {progress && <p role="status" className="text-meta text-indigo-200">{progress}</p>}
        {summary && (
          <ul className="text-meta space-y-1" role="status">
            {summary.map((d) => (
              <li key={d.name} className={d.ok ? "text-emerald-200" : "text-rose-300"}>
                {d.name}: {d.ok ? `${d.r.rows_matched}/${d.r.rows_total} párosítva, ${d.r.rows_review} ellenőrzésre, ${d.r.offers_new} új ajánlat` : d.error}
              </li>
            ))}
          </ul>
        )}
        <Button type="submit" disabled={!files.length || busy || unknown.length > 0}>
          {busy ? "Feldolgozás…" : multi ? `${files.length} fájl importálása` : "Importálás"}
        </Button>
      </form>
    </section>
  );
}

// A magyar Excel a CSV-t gyakran Windows-1250 kódolással menti: ha a
// fájl nem érvényes UTF-8, azzal olvassuk be, különben az ő és ű elveszne.
async function readText(file) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1250").decode(buf);
  }
}

// ============================================================
// Futásnapló (F-33)
// ============================================================
function RunsPanel({ runs }) {
  const [open, setOpen] = useState(null);
  return (
    <section className="surface-raised mt-6 p-5 sm:p-6" aria-labelledby="imp-runs">
      <h2 id="imp-runs" className="mb-4 text-[1.35rem] text-white">Futásnapló</h2>
      {runs.length === 0 ? (
        <p className="text-gray-400">Még nem volt importálás.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {runs.map((r) => {
            const [label, tone] = RUN_STATUS[r.status] || RUN_STATUS.error;
            const expanded = open === r.id;
            return (
              <li key={r.id} className="py-3">
                <button
                  className="w-full text-left"
                  onClick={() => setOpen(expanded ? null : r.id)}
                  aria-expanded={expanded}
                >
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-meta text-gray-500">#{r.id}</span>
                    <Badge tone={tone}>{label}</Badge>
                    <span className="font-medium text-gray-200">{r.partner_name}</span>
                    <span className="text-meta ml-auto whitespace-nowrap text-gray-400">
                      {r.rows_matched}/{r.rows_total} párosítva · {r.duration_ms ?? "–"} ms
                    </span>
                  </span>
                  <span className="text-meta mt-1 block text-gray-500">
                    {r.feed_label || "kézi feltöltés"} · {TRIGGERS[r.trigger_type]} · {fmtTime(r.started_at)}
                  </span>
                </button>
                {expanded && (
                  <div className="mt-2">
                    <RunNumbers run={r} />
                    <Messages list={r.messages_json} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ============================================================
// Kézi ellenőrzési sor
// ============================================================
function ReviewQueue({ partners, counts, version, onChanged }) {
  const [status, setStatus] = useState("review");
  const [partnerId, setPartnerId] = useState("");
  const [items, setItems] = useState(null);
  const [boots, setBoots] = useState([]);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    api.importItems(status, partnerId || undefined)
      .then((list) => { if (!cancelled) { setItems(list); setError(null); } })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [status, partnerId, version, reloadKey]);

  useEffect(() => { api.allBoots().then(setBoots).catch(() => setBoots([])); }, []);

  const decide = async (item, action, bootId) => {
    await api.decideItem(item.id, action, bootId);
    load();
    onChanged();
  };

  const afterNewBoot = () => {
    api.allBoots().then(setBoots).catch(() => {});
    load();
    onChanged();
  };

  // Újrapárosítás: a nyitott tételeket a bővített katalógussal újra párosítja (részletekben).
  const [rematch, setRematch] = useState(null);
  const runRematch = async () => {
    setRematch({ busy: true, processed: 0, changed: 0 });
    let last = { processed: 0, changed: 0 };
    try {
      const r = await rematchAll((p) => { last = p; setRematch({ busy: true, ...p }); });
      setRematch({ busy: false, ...r });
      load();
      onChanged();
    } catch (err) {
      setRematch({ busy: false, ...last, error: err.message });
    }
  };

  const tabs = ITEM_TABS.map(([k, l]) => [k, counts[k] ? `${l} (${counts[k]})` : l]);

  return (
    <section className="surface-raised mt-6 p-5 sm:p-6" aria-labelledby="imp-items">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="imp-items" className="text-[1.35rem] text-white">Feedtételek</h2>
          <p className="text-meta mt-1 text-gray-400">
            A kézi döntés a következő importnál is megmarad; a vonalkódot a rendszer megjegyzi.
            Új modell felvétele után az <em>Újrapárosítás</em> a többi tételt is a helyére teszi.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={rematch?.busy} onClick={runRematch}>
            {rematch?.busy ? "Újrapárosítás…" : "Újrapárosítás"}
          </Button>
          <select className={`${FIELD} w-auto`} value={partnerId} onChange={(e) => setPartnerId(e.target.value)} aria-label="Webshop szűrése">
            <option value="">Minden webshop</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{partnerLabel(p)}</option>)}
          </select>
        </div>
      </div>

      {rematch && (
        <p role="status" className={`text-meta mb-4 ${rematch.error ? "text-rose-300" : "text-indigo-200"}`}>
          {rematch.error
            ? `Hiba az újrapárosításnál: ${rematch.error}`
            : rematch.phase === "resync" && rematch.busy
              ? `Webshopárak frissítése… ${rematch.i}/${rematch.n}`
              : `${rematch.processed} tétel átnézve, ebből ${rematch.changed} új helyre került${rematch.busy ? "…" : "."}`}
        </p>
      )}

      <div className="-mx-1 mb-5 overflow-x-auto px-1 pb-1">
        <TabBar tabs={tabs} value={status} onChange={setStatus} idPrefix="imp-status" />
      </div>

      {error && <ErrorState onRetry={load}>{error}</ErrorState>}
      {items === null && !error && <p className="text-gray-400">Betöltés…</p>}
      {items?.length === 0 && <p className="text-gray-400">Ebben a csoportban nincs tétel.</p>}

      <ul className="space-y-3">
        {items?.map((it) => <ItemCard key={it.id} item={it} boots={boots} onDecide={decide} onCreated={afterNewBoot} />)}
      </ul>
    </section>
  );
}

function ItemCard({ item, boots, onDecide, onCreated }) {
  const [choice, setChoice] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const act = async (action, bootId) => {
    setBusy(true);
    setError(null);
    try {
      await onDecide(item, action, bootId);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const a = item.attrs_json || {};
  const attrs = [
    a.brand, a.line, a.tier, a.surface && [a.surface, ...(a.surface_alt || [])].join("/"),
    a.generation && `${a.generation}. generáció`,
  ].filter(Boolean);
  const open = item.match_status === "review" || item.match_status === "unmatched";
  const price = item.sale_price_huf ?? item.price_huf;

  return (
    <li className="surface-base p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Thumb url={item.image_url} alt={item.title} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white">{item.title}</p>
          <p className="text-meta mt-1 text-gray-400">
            {item.partner_name} · {fmtFt(price)}
            {item.sale_price_huf ? " (akciós)" : ""}
            {item.eu_size ? ` · EU ${item.eu_size}` : ""}
            {item.colors ? ` · ${item.colors.replaceAll(",", ", ")}` : ""}
            {item.gtin ? ` · GTIN ${item.gtin}` : ""}
            {!item.in_stock ? " · nincs készleten" : ""}
          </p>
          {attrs.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-1.5">
              <span className="text-meta text-gray-500">A névből kinyerve:</span>
              {attrs.map((t) => (
                <span key={t} className="text-meta rounded-md bg-white/[0.06] px-2 py-0.5 text-gray-300">{t}</span>
              ))}
            </p>
          )}
          {item.skip_reason && <p className="text-meta mt-2 text-amber-200/90">Ok: {item.skip_reason}</p>}
          {item.match_status === "matched" && (
            <p className="text-meta mt-2 text-emerald-200">
              → {item.boot_name} · {METHODS[item.match_method] || item.match_method}
              {item.match_method !== "manual" && item.match_score != null ? ` · ${Math.round(item.match_score * 100)}%` : ""}
            </p>
          )}
        </div>
        {item.product_url && (
          <a href={item.product_url} target="_blank" rel="noreferrer" className="text-meta shrink-0 text-indigo-300 hover:text-indigo-200">
            Termékoldal ↗
          </a>
        )}
      </div>

      {open && (
        <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
          {item.suggestions_json?.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta text-gray-500">Javaslat:</span>
              {item.suggestions_json.map((s) => (
                <button
                  key={s.boot_id}
                  disabled={busy}
                  onClick={() => act("match", s.boot_id)}
                  className="text-meta rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-3 py-1.5 text-indigo-100 transition-colors hover:border-indigo-300/60 hover:bg-indigo-500/20 disabled:opacity-50"
                >
                  {s.name} · {Math.round(s.score * 100)}%
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <select className={`${FIELD} min-w-0 flex-1 sm:max-w-sm`} value={choice} onChange={(e) => setChoice(e.target.value)} aria-label="Katalógusmodell kiválasztása">
              <option value="">Másik modell a katalógusból…</option>
              {boots.map((b) => <option key={b.id} value={b.id}>{b.brand_name} {b.name}</option>)}
            </select>
            <Button variant="secondary" disabled={!choice || busy} onClick={() => act("match", Number(choice))}>
              Párosítás
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
              {creating ? "Mégse" : "Új modell a katalógusba"}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => act("ignore")}>
              Nem kell
            </Button>
          </div>
          {creating && (
            <NewBootForm
              item={item}
              onCancel={() => setCreating(false)}
              onCreated={() => { setCreating(false); onCreated(); }}
            />
          )}
        </div>
      )}

      {(item.match_status === "ignored" || item.match_method === "manual") && (
        <div className="mt-3">
          <Button variant="ghost" disabled={busy} onClick={() => act("reset")}>
            Kézi döntés visszavonása
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-meta mt-2 text-rose-300">{error}</p>}
    </li>
  );
}

// ============================================================
// Új modell a katalógusba egy feedtételből
// ============================================================
const TIER_OPTIONS = ["Elite", "Pro", "Academy", "Club"];
const SURFACE_OPTIONS = [
  ["FG", "FG – füves pálya"], ["SG", "SG – fémstoplis"], ["MG", "MG – vegyes talaj"],
  ["AG", "AG – műfű"], ["TF", "TF – salak, kispálya"], ["IC", "IC – terem"],
];
const STYLE_OPTIONS = [["speed", "gyorsaság"], ["control", "labdakontroll"], ["power", "erő, lövés"], ["classic", "kényelem, klasszikus"]];
const WIDTH_OPTIONS = [["narrow", "keskeny"], ["regular", "normál"], ["wide", "széles"]];

function NewBootForm({ item, onCancel, onCreated }) {
  const [form, setForm] = useState(null);
  const [lines, setLines] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.suggestBoot(item.id)
      .then(({ suggestion, lines: ls }) => {
        if (cancelled) return;
        setLines(ls);
        setForm({
          ...suggestion,
          line_choice: suggestion.line_id ? String(suggestion.line_id) : "new",
          new_line_name: suggestion.new_line_name || "",
          weight_grams: suggestion.weight_grams ?? "",
        });
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [item.id]);

  if (error && !form) return <p role="alert" className="text-meta text-rose-300">{error}</p>;
  if (!form) return <p className="text-meta text-gray-400">Javaslat készítése…</p>;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const brandLines = lines.filter((l) => l.brand_slug === form.brand_slug);
  const brands = [...new Map(lines.map((l) => [l.brand_slug, l.brand_name])).entries()];

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const isNew = form.line_choice === "new";
    try {
      await api.createBootFromItem(item.id, {
        name: form.name,
        slug: form.slug,
        tier: form.tier,
        surface: form.surface,
        play_style: form.play_style || null,
        width_fit: form.width_fit || null,
        weight_grams: form.weight_grams === "" ? null : Number(form.weight_grams),
        line_id: isNew ? null : Number(form.line_choice),
        new_line_name: isNew ? form.new_line_name : null,
        brand_slug: form.brand_slug,
      });
      onCreated();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="surface-raised grid gap-3 p-4 sm:grid-cols-2" aria-label="Új katalógusmodell">
      <p className="text-meta text-gray-400 sm:col-span-2">
        A javaslat a terméknévből készült; generációszám és szín nélkül, ahogy a katalógus többi modellje.
        Mentés után ez a tétel ehhez a modellhez párosul.
      </p>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Márka</span>
        <select className={FIELD} value={form.brand_slug || ""} onChange={(e) => setForm({ ...form, brand_slug: e.target.value, line_choice: "new" })} required>
          <option value="" disabled>Válassz…</option>
          {brands.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Modellcsalád</span>
        <select className={FIELD} value={form.line_choice} onChange={set("line_choice")}>
          {brandLines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          <option value="new">Új modellcsalád…</option>
        </select>
      </label>
      {form.line_choice === "new" && (
        <label className="block sm:col-span-2">
          <span className="text-meta mb-1.5 block text-gray-400">Új modellcsalád neve</span>
          <input className={FIELD} value={form.new_line_name} onChange={set("new_line_name")} placeholder="pl. F50" required />
        </label>
      )}
      <label className="block sm:col-span-2">
        <span className="text-meta mb-1.5 block text-gray-400">Modell neve</span>
        <input className={FIELD} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: "" })} required maxLength={80} />
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Kategória</span>
        <select className={FIELD} value={form.tier} onChange={set("tier")} required>
          <option value="" disabled>Válassz…</option>
          {TIER_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Talp</span>
        <select className={FIELD} value={form.surface} onChange={set("surface")} required>
          <option value="" disabled>Válassz…</option>
          {SURFACE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Játékstílus (BootsFinder)</span>
        <select className={FIELD} value={form.play_style} onChange={set("play_style")}>
          <option value="">Nincs megadva</option>
          {STYLE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Szélesség</span>
        <select className={FIELD} value={form.width_fit} onChange={set("width_fit")}>
          <option value="">Nincs megadva</option>
          {WIDTH_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Tömeg (g, ha ismert)</span>
        <input className={FIELD} type="number" min={120} max={450} value={form.weight_grams} onChange={set("weight_grams")} />
      </label>
      {error && <p role="alert" className="text-meta text-rose-300 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>{busy ? "Mentés…" : "Felvétel és párosítás"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Mégse</Button>
      </div>
    </form>
  );
}

// ============================================================
// Webshopok (partnerek)
// ============================================================
const SOURCE_LABELS = {
  public_pages: "nyilvános termékoldalak",
  feed: "termékfeed (megállapodással)",
  manual: "kézi rögzítés",
  demo: "demóadat",
};

function PartnersPanel({ version, onChanged }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    api.adminPartners()
      .then((l) => { if (!cancelled) { setList(l); setError(null); } })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; };
  }, [version, reloadKey]);

  const changed = () => { reload(); onChanged(); };
  const real = list?.filter((p) => !p.is_demo) || [];
  const demo = list?.filter((p) => p.is_demo) || [];

  return (
    <section className="surface-raised mb-6 p-5 sm:p-6" aria-labelledby="imp-partners">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="imp-partners" className="text-[1.35rem] text-white">Webshopok</h2>
          <p className="text-meta mt-1 text-gray-400">
            Rejtett webshop árai nem jelennek meg a nyilvános oldalon (az adatai megmaradnak).
          </p>
        </div>
        <Button variant="secondary" onClick={() => setAdding((a) => !a)}>{adding ? "Mégse" : "Új webshop"}</Button>
      </div>
      {error && <ErrorState onRetry={reload}>{error}</ErrorState>}
      {adding && (
        <PartnerForm
          onCancel={() => setAdding(false)}
          onSave={async (data) => { await api.createPartner(data); setAdding(false); changed(); }}
        />
      )}
      {list === null && !error && <p className="text-gray-400">Betöltés…</p>}
      {list && real.length === 0 && (
        <p className="text-gray-400">Még nincs valós webshop felvéve. Az „Új webshop” gombbal add hozzá azokat, amelyeknek a CSV-jét feltöltöd.</p>
      )}
      <ul className="space-y-3">
        {real.map((p) => <PartnerRow key={p.id} partner={p} onChanged={changed} />)}
      </ul>
      {demo.length > 0 && (
        <details className="mt-4">
          <summary className="text-meta cursor-pointer text-gray-400 hover:text-white">
            Demópartnerek ({demo.length}) – fejlesztési adatok, a tesztek használják
          </summary>
          <ul className="mt-3 space-y-3">
            {demo.map((p) => <PartnerRow key={p.id} partner={p} onChanged={changed} />)}
          </ul>
        </details>
      )}
    </section>
  );
}

function PartnerRow({ partner: p, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updatePartner(p.id, { is_active: !p.is_active });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="surface-base p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-white">
            {p.name}
            {p.is_active ? <Badge tone="emerald">Látható</Badge> : <Badge>Rejtett</Badge>}
            {p.is_demo && <Badge tone="amber">Demó</Badge>}
          </p>
          <p className="text-meta mt-1 break-all text-gray-400">
            {p.slug} · {p.website_url || "nincs webcím"} · {SOURCE_LABELS[p.data_source] || p.data_source}
          </p>
          <p className="text-meta mt-1 text-gray-500">
            {p.current_offers} aktuális ajánlat · {p.matched_items}/{p.feed_items} tétel párosítva
            {p.last_import_at ? ` · utolsó import: ${fmtTime(p.last_import_at)}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="secondary" disabled={busy} onClick={toggle}>{p.is_active ? "Elrejtés" : "Megjelenítés"}</Button>
          {!p.is_demo && (
            <Button variant="ghost" onClick={() => setEditing((e) => !e)}>{editing ? "Mégse" : "Szerkesztés"}</Button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="text-meta mt-2 text-rose-300">{error}</p>}
      {editing && (
        <div className="mt-4 border-t border-white/10 pt-4">
          <PartnerForm
            partner={p}
            onCancel={() => setEditing(false)}
            onSave={async (data) => { await api.updatePartner(p.id, data); setEditing(false); onChanged(); }}
          />
        </div>
      )}
    </li>
  );
}

function PartnerForm({ partner, onSave, onCancel }) {
  const [form, setForm] = useState(() => ({
    name: partner?.name ?? "",
    website_url: partner?.website_url ?? "",
    slug: "",
    data_source: partner?.data_source && partner.data_source !== "demo" ? partner.data_source : "public_pages",
    is_active: partner ? Boolean(partner.is_active) : true,
  }));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { slug, ...rest } = form;
      await onSave({ ...rest, website_url: form.website_url.trim(), ...(slug.trim() ? { slug: slug.trim() } : {}) });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-4 grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Webshop neve</span>
        <input className={FIELD} value={form.name} onChange={set("name")} required maxLength={80} placeholder="pl. Focivilág" />
      </label>
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Webcím</span>
        <input className={FIELD} value={form.website_url} onChange={set("website_url")} inputMode="url" placeholder="https://…" />
      </label>
      {!partner && (
        <label className="block">
          <span className="text-meta mb-1.5 block text-gray-400">URL-név (a CSV fájlneve, pl. sportano)</span>
          <input className={FIELD} value={form.slug} onChange={set("slug")} placeholder="a névből készül" maxLength={60} />
        </label>
      )}
      <label className="block">
        <span className="text-meta mb-1.5 block text-gray-400">Adatforrás</span>
        <select className={FIELD} value={form.data_source} onChange={set("data_source")}>
          {["public_pages", "feed", "manual"].map((k) => <option key={k} value={k}>{SOURCE_LABELS[k]}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 self-end pb-2.5 text-gray-300">
        <input type="checkbox" checked={form.is_active} onChange={set("is_active")} className="h-4 w-4 accent-indigo-400" />
        Árai látszanak a nyilvános oldalon
      </label>
      {error && <p role="alert" className="text-meta text-rose-300 sm:col-span-2">{error}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>{busy ? "Mentés…" : "Mentés"}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Mégse</Button>
      </div>
    </form>
  );
}

// ============================================================
// Javasolt új modellek – tömeges katalógusbővítés
// A nyitott tételekből a böngésző készít modelljavaslatokat, és az
// azonos javaslatokat csoportosítja. A kijelöltek felvétele után az
// újrapárosítás a tételeket automatikusan a helyükre teszi.
// ============================================================
// Teljes újraértékelés: a nyitott és az automatikusan párosított tételek is
// (új modell, új generáció vagy összevonás után); a kézi döntések maradnak.
// A webshopárak frissítése a végén, webshoponként egyszer.
async function rematchAll(onProgress) {
  let after = 0, processed = 0, changed = 0;
  const touched = new Set();
  for (;;) {
    const r = await api.rematch(after, { all: true, resync: false });
    processed += r.processed;
    changed += r.changed;
    for (const p of r.partner_ids || []) touched.add(p);
    onProgress?.({ processed, changed, phase: "match" });
    if (r.done || !r.next_after_id) break;
    after = r.next_after_id;
  }
  const list = [...touched];
  for (let i = 0; i < list.length; i++) {
    onProgress?.({ processed, changed, phase: "resync", i: i + 1, n: list.length });
    await api.resyncPartner(list[i]);
  }
  return { processed, changed, phase: "done" };
}

const rematchText = (p) => p.phase === "resync"
  ? `webshopárak frissítése… ${p.i}/${p.n}`
  : `újrapárosítás: ${p.processed} tétel átnézve, ${p.changed} új helyre került…`;

function CatalogProposals({ partners, onChanged }) {
  const [groups, setGroups] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [names, setNames] = useState({});
  const [minShops, setMinShops] = useState(2);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    setStatus("Nyitott tételek betöltése…");
    try {
      const [lines, boots, items] = await Promise.all([
        api.catalogLines(),
        api.allBoots(),
        loadOpenItems((n) => setStatus(`Tételek betöltése… ${n}`), true),
      ]);
      const partnerNames = Object.fromEntries(partners.map((p) => [p.id, p.name]));
      const g = buildProposals(items, lines, boots, partnerNames).filter((x) => x.complete && !x.exists);
      setGroups(g);
      setNames({});
      setSelected(new Set(g.filter((x) => x.shopCount >= 2).map((x) => x.key)));
      setStatus(`${items.length} nyitott tételből ${g.length} modelljavaslat.`);
    } catch (err) {
      setError(err.message);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const visible = (groups || []).filter((g) => g.shopCount >= minShops);
  const chosen = visible.filter((g) => selected.has(g.key));
  const toggle = (key) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSelected(next);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    let created = 0, existed = 0, failed = 0;
    try {
      const payload = chosen.map((g) => {
        const s = g.suggestion;
        return {
          brand_slug: s.brand_slug, line_id: s.line_id, new_line_name: s.line_id ? null : s.new_line_name,
          name: names[g.key] ?? s.name, tier: s.tier, surface: s.surface,
          play_style: s.play_style || null, width_fit: s.width_fit || null, weight_grams: s.weight_grams ?? null,
        };
      });
      for (let i = 0; i < payload.length; i += 15) {
        setStatus(`Modellek felvétele… ${Math.min(i + 15, payload.length)}/${payload.length}`);
        const r = await api.bulkBoots(payload.slice(i, i + 15));
        for (const x of r.results) {
          if (x.status === "created") created++;
          else if (x.status === "exists") existed++;
          else failed++;
        }
      }
      setStatus(`${created} új modell felvéve${existed ? `, ${existed} már megvolt` : ""}${failed ? `, ${failed} hibás` : ""}. Újrapárosítás…`);
      const rm = await rematchAll((p) => setStatus(`${created} új modell felvéve; ${rematchText(p)}`));
      setStatus(`Kész: ${created} új modell, az újrapárosítás ${rm.changed} tételt tett új helyre.`);
      setGroups(null);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-raised mb-6 p-5 sm:p-6" aria-labelledby="imp-proposals">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="imp-proposals" className="text-[1.35rem] text-white">2. Javasolt új modellek</h2>
          <p className="text-meta mt-1 text-gray-400">
            A katalógusban még nem szereplő modellek (generációval együtt, például „Vapor 16”) a
            webshopok terméknevei alapján, csoportosítva. Ide kerülnek azok a tételek is, amelyek
            eddig generáció nélküli modellen ültek. A stílus, a szélesség és a tömeg a modellcsalád
            meglévő modelljeiből becsült érték.
          </p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={load}>{groups ? "Újratöltés" : "Javaslatok betöltése"}</Button>
      </div>
      {error && <p role="alert" className="text-meta mb-3 text-rose-300">{error}</p>}
      {status && <p role="status" className="text-meta mb-3 text-indigo-200">{status}</p>}
      {groups && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <label className="text-meta flex items-center gap-2 text-gray-300">
              Legalább
              <select className={`${FIELD} w-auto py-1.5`} value={minShops} onChange={(e) => setMinShops(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              webshopban
            </label>
            <Button variant="ghost" onClick={() => setSelected(new Set(visible.map((g) => g.key)))}>Mind</Button>
            <Button variant="ghost" onClick={() => setSelected(new Set())}>Egyik sem</Button>
            <Button disabled={busy || !chosen.length} onClick={create}>
              {busy ? "Folyamatban…" : `Kijelöltek felvétele (${chosen.length})`}
            </Button>
          </div>
          <ul className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
            {visible.map((g) => {
              const s = g.suggestion;
              return (
                <li key={g.key} className="surface-base flex items-start gap-3 p-3">
                  <input
                    type="checkbox"
                    checked={selected.has(g.key)}
                    onChange={() => toggle(g.key)}
                    aria-label={`${s.name} kijelölése`}
                    className="mt-2 h-4 w-4 shrink-0 accent-indigo-400"
                  />
                  <Thumb url={g.image} alt={s.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-meta uppercase text-gray-500">{s.brand_slug}</span>
                      <input
                        className={`${FIELD} min-w-0 flex-1 py-1.5`}
                        value={names[g.key] ?? s.name}
                        onChange={(e) => setNames({ ...names, [g.key]: e.target.value })}
                        aria-label="Modell neve"
                      />
                    </div>
                    <p className="text-meta mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-gray-400">
                      <span>{s.tier} · {s.surface}</span>
                      {!s.line_id && <Badge tone="amber">új család: {s.new_line_name}</Badge>}
                      <span>{g.count} tétel · {g.shopCount} webshop</span>
                      {g.minPrice && <span>{fmtFt(g.minPrice)}{g.maxPrice > g.minPrice ? ` – ${fmtFt(g.maxPrice)}` : ""}</span>}
                    </p>
                    <p className="text-meta mt-1 truncate text-gray-500" title={g.samples.join("\n")}>{g.samples[0]}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------
// Kis termékkép az adminban (a webshop szerveréről, nem tároljuk)
// ------------------------------------------------------------
function Thumb({ url, alt, label }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return null;
  return (
    <figure className="m-0 shrink-0">
      <div className="h-16 w-20 overflow-hidden rounded-lg bg-white">
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain p-1"
        />
      </div>
      {label && <figcaption className="mt-0.5 text-center text-[11px] text-gray-500">{label}</figcaption>}
    </figure>
  );
}

// Az összes nyitott (ellenőrzésre váró vagy nem párosított) tétel lapozva
async function loadOpenItems(onProgress, withGeneration = false) {
  const items = [];
  let after = 0;
  for (;;) {
    const r = await api.openItems(after, withGeneration);
    items.push(...r.items);
    onProgress?.(items.length);
    if (!r.next_after_id) break;
    after = r.next_after_id;
  }
  return items;
}

// ------------------------------------------------------------
// Duplikált modellek összevonása
//
// Ugyanaz a modell (márka, család, modellszavak, kategória, talptípus)
// több néven is bekerülhetett; ezek miatt döntetlen a párosítás. A
// különböző talptípusú modellek sosem kerülnek egy csoportba.
// ------------------------------------------------------------
function DuplicatesPanel({ partners, onChanged }) {
  const [groups, setGroups] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.catalogDuplicates();
      setGroups(r.groups);
      setStatus(r.groups.length ? null : "Nincs duplikált modell.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const merge = async () => {
    setBusy(true);
    setError(null);
    try {
      let merged = 0;
      for (;;) {
        const r = await api.mergeDuplicates();
        merged += r.merged;
        setStatus(`Összevonás… ${merged} modell összevonva, ${r.remaining} van hátra`);
        if (!r.remaining || !r.merged) break;
      }
      for (let i = 0; i < partners.length; i++) {
        setStatus(`${merged} modell összevonva. Webshopárak frissítése… ${i + 1}/${partners.length}`);
        await api.resyncPartner(partners[i].id);
      }
      const rm = await rematchAll((p) => setStatus(`${merged} modell összevonva; ${rematchText(p)}`));
      setStatus(`Kész: ${merged} modell összevonva, az újrapárosítás ${rm.changed} tételt tett új helyre.`);
      setGroups(null);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const dupCount = (groups || []).reduce((n, g) => n + g.duplicates.length, 0);

  return (
    <section className="surface-raised mb-6 p-5 sm:p-6" aria-labelledby="imp-dups">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="imp-dups" className="text-[1.35rem] text-white">1. Duplikált modellek összevonása</h2>
          <p className="text-meta mt-1 text-gray-400">
            Ugyanaz a modell több néven (például „SG-PRO” és „SG”, vagy különkiadás) többször is
            bekerülhetett, ezért a párosító nem tud dönteni közöttük. Az összevonás a régebbi modellt
            tartja meg. Eltérő talptípus vagy kategória sosem kerül össze.
          </p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={load}>{groups ? "Újratöltés" : "Duplikátumok keresése"}</Button>
      </div>
      {error && <p role="alert" className="text-meta mb-3 text-rose-300">{error}</p>}
      {status && <p role="status" className="text-meta mb-3 text-indigo-200">{status}</p>}
      {groups && groups.length > 0 && (
        <>
          <div className="mb-3">
            <Button disabled={busy} onClick={merge}>
              {busy ? "Folyamatban…" : `Összevonás (${dupCount} modell ${groups.length} csoportban)`}
            </Button>
          </div>
          <ul className="max-h-[24rem] space-y-2 overflow-y-auto pr-1">
            {groups.map((g) => (
              <li key={g.keep.id} className="surface-base p-3">
                <p className="text-white">
                  {g.keep.name} <span className="text-meta text-gray-500">· {g.keep.tier} · {g.keep.surface} · marad</span>
                </p>
                <p className="text-meta mt-1 text-gray-400">
                  beolvad: {g.duplicates.map((d) => `${d.name} (${d.items} tétel)`).join(", ")}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------
// Csoportos jóváhagyás
//
// Az ellenőrzésre váró tételek a legjobb javaslatuk szerint
// csoportosítva; egy kattintás egy egész csoportot párosít.
// ------------------------------------------------------------
const SCORE_OPTIONS = [
  [0.8, "80% (csak egy jellemző hiányzik)"],
  [0.7, "70%"],
  [0.6, "60%"],
];

function GroupApproval({ partners, onChanged }) {
  const [items, setItems] = useState(null);
  const [boots, setBoots] = useState([]);
  const [minScore, setMinScore] = useState(0.8);
  const [onlyClear, setOnlyClear] = useState(true);
  const [needSurface, setNeedSurface] = useState(true);
  const [excluded, setExcluded] = useState(new Set());
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    setStatus("Nyitott tételek betöltése…");
    try {
      const [list, allBoots] = await Promise.all([
        loadOpenItems((n) => setStatus(`Nyitott tételek betöltése… ${n}`)),
        api.allBoots(),
      ]);
      setItems(list);
      setBoots(allBoots);
      setExcluded(new Set());
      setStatus(null);
    } catch (err) {
      setError(err.message);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(() => {
    if (!items) return [];
    const bootById = new Map(boots.map((b) => [b.id, b]));
    const bootGen = new Map(boots.map((b) => [b.id, generationOf(b.name, b.brand_slug)]));
    const partnerNames = Object.fromEntries(partners.map((p) => [p.id, p.name]));
    const map = new Map();
    for (const it of items) {
      if (it.match_status !== "review" || !it.top_boot_id || it.top_score == null) continue;
      // Más (vagy csak az egyik oldalon ismert) generáció: egyenként, képpel kell eldönteni
      if ((it.generation ?? null) !== (bootGen.get(it.top_boot_id) ?? null)) continue;
      if (it.top_score < minScore) continue;
      if (onlyClear && it.second_score != null && it.top_score - it.second_score < 0.05) continue;
      if (needSurface && !it.surface) continue;
      if (!map.has(it.top_boot_id)) {
        map.set(it.top_boot_id, {
          bootId: it.top_boot_id, boot: bootById.get(it.top_boot_id) || null, name: it.top_name,
          ids: [], partners: new Set(), samples: [], image: null, minScore: 1,
        });
      }
      const g = map.get(it.top_boot_id);
      g.ids.push(it.id);
      g.partners.add(partnerNames[it.partner_id] || `#${it.partner_id}`);
      if (g.samples.length < 3) g.samples.push(it.title);
      if (!g.image && it.image_url) g.image = it.image_url;
      g.minScore = Math.min(g.minScore, it.top_score);
    }
    return [...map.values()].sort((a, b) => b.ids.length - a.ids.length);
  }, [items, boots, partners, minScore, onlyClear, needSurface]);

  const chosen = groups.filter((g) => !excluded.has(g.bootId));
  const chosenItems = chosen.reduce((n, g) => n + g.ids.length, 0);
  const toggle = (id) => {
    const next = new Set(excluded);
    if (next.has(id)) next.delete(id); else next.add(id);
    setExcluded(next);
  };

  const approve = async () => {
    setBusy(true);
    setError(null);
    const touched = new Set();
    let done = 0;
    try {
      for (const g of chosen) {
        for (let i = 0; i < g.ids.length; i += 200) {
          const r = await api.bulkDecide(g.ids.slice(i, i + 200), g.bootId, false);
          for (const p of r.partner_ids || []) touched.add(p);
          done += Math.min(200, g.ids.length - i);
          setStatus(`Jóváhagyás… ${done}/${chosenItems} tétel`);
        }
      }
      const list = [...touched];
      for (let i = 0; i < list.length; i++) {
        setStatus(`${done} tétel párosítva. Webshopárak frissítése… ${i + 1}/${list.length}`);
        await api.resyncPartner(list[i]);
      }
      setStatus(`Kész: ${done} tétel párosítva ${chosen.length} modellhez.`);
      setItems(null);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-raised mb-6 p-5 sm:p-6" aria-labelledby="imp-groups">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="imp-groups" className="text-[1.35rem] text-white">3. Csoportos jóváhagyás</h2>
          <p className="text-meta mt-1 text-gray-400">
            Az ellenőrzésre váró tételek a legjobb javaslatuk szerint csoportosítva, csak azonos
            generáció esetén. A képek a webshopok oldaláról jönnek; a csoportból kivett modellek
            tételei a sorban maradnak.
          </p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={load}>{items ? "Újratöltés" : "Csoportok betöltése"}</Button>
      </div>
      {error && <p role="alert" className="text-meta mb-3 text-rose-300">{error}</p>}
      {status && <p role="status" className="text-meta mb-3 text-indigo-200">{status}</p>}
      {items && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="text-meta flex items-center gap-2 text-gray-300">
              Egyezés legalább
              <select className={`${FIELD} w-auto py-1.5`} value={minScore} onChange={(e) => { setMinScore(Number(e.target.value)); setExcluded(new Set()); }}>
                {SCORE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="text-meta flex items-center gap-2 text-gray-300">
              <input type="checkbox" className="h-4 w-4 accent-indigo-400" checked={needSurface} onChange={(e) => setNeedSurface(e.target.checked)} />
              csak ismert talptípussal
            </label>
            <label className="text-meta flex items-center gap-2 text-gray-300">
              <input type="checkbox" className="h-4 w-4 accent-indigo-400" checked={onlyClear} onChange={(e) => setOnlyClear(e.target.checked)} />
              döntetlen nélkül
            </label>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Button variant="ghost" onClick={() => setExcluded(new Set())}>Mind</Button>
            <Button variant="ghost" onClick={() => setExcluded(new Set(groups.map((g) => g.bootId)))}>Egyik sem</Button>
            <Button disabled={busy || !chosen.length} onClick={approve}>
              {busy ? "Folyamatban…" : `Jóváhagyás (${chosenItems} tétel, ${chosen.length} modell)`}
            </Button>
          </div>
          {groups.length === 0 ? (
            <p className="text-meta text-gray-500">Ezekkel a beállításokkal nincs csoport.</p>
          ) : (
            <ul className="max-h-[36rem] space-y-2 overflow-y-auto pr-1">
              {groups.map((g) => (
                <li key={g.bootId} className="surface-base flex items-start gap-3 p-3">
                  <input
                    type="checkbox"
                    checked={!excluded.has(g.bootId)}
                    onChange={() => toggle(g.bootId)}
                    aria-label={`${g.name} csoport kijelölése`}
                    className="mt-2 h-4 w-4 shrink-0 accent-indigo-400"
                  />
                  <Thumb url={g.image} alt={g.samples[0]} label="tétel" />
                  {g.boot?.shop_image?.url && <Thumb url={g.boot.shop_image.url} alt={g.name} label="modell" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-white">
                      → {g.boot ? `${g.boot.brand_name} ${g.boot.name}` : g.name}
                      {g.boot && <span className="text-meta text-gray-500"> · {g.boot.tier} · {g.boot.surface}</span>}
                    </p>
                    <p className="text-meta mt-1 text-gray-400">
                      {g.ids.length} tétel · {[...g.partners].sort().join(", ")} · legalább {Math.round(g.minScore * 100)}%
                    </p>
                    <p className="text-meta mt-1 truncate text-gray-500" title={g.samples.join("\n")}>{g.samples.join(" · ")}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------
// Automatikus rendezés (egy kattintás)
//
// 1. duplikált modellek összevonása, 2. terv: minden nem kézzel eldöntött
// tétel modellhez rendelése a név, a leírásból vett jelzés és a gyártói kód
// alapján (src/lib/autoResolve.js), 3. az új modellek felvétele, 4. a tételek
// beírása, a nem eldönthetők félretétele, 5. a webshopárak frissítése.
// A félretett tétel nem jelenik meg az oldalon; az ajánlat nélküli modell sem.
// ------------------------------------------------------------
// Egy átmeneti hibánál (például túlterhelt szerver) még kétszer próbálkozik
async function retry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

async function loadAutoItems(onProgress) {
  const items = [];
  let after = 0;
  for (;;) {
    const r = await api.autoItems(after);
    items.push(...r.items);
    onProgress?.(items.length);
    if (!r.next_after_id) break;
    after = r.next_after_id;
  }
  return items;
}

async function makePlan(partners, setStatus) {
  const partnerNames = Object.fromEntries(partners.map((p) => [p.id, p.name]));
  const [lines, boots, items] = await Promise.all([
    api.catalogLines(),
    api.allBoots(),
    loadAutoItems((n) => setStatus(`Tételek betöltése… ${n}`)),
  ]);
  return planAutoResolve(items, lines, boots, partnerNames);
}

// A cipőprofilok ráírása az összes modellre (lapozva); visszaadja az összesítést
async function applyAllProfiles(setStatus, dryRun = false) {
  const sum = { checked: 0, updated: 0, would_update: 0, by_rule: {}, unmatched: [] };
  let after = 0;
  for (;;) {
    setStatus?.(`Cipőjellemzők frissítése… ${sum.checked} modell`);
    const r = await retry(() => api.applyProfiles(after, dryRun));
    sum.checked += r.checked;
    sum.updated += r.updated;
    sum.would_update += r.would_update;
    for (const [k, v] of Object.entries(r.by_rule)) sum.by_rule[k] = (sum.by_rule[k] || 0) + v;
    sum.unmatched.push(...r.unmatched);
    if (r.next_after_id == null) break;
    after = r.next_after_id;
  }
  return sum;
}

function ProfilesPanel() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const go = async (dryRun) => {
    setBusy(true);
    setError(null);
    try {
      setRes({ ...(await applyAllProfiles(setStatus, dryRun)), dryRun });
    } catch (err) {
      setError(err.message);
    } finally {
      setStatus(null);
      setBusy(false);
    }
  };
  const withData = res ? res.checked - (res.by_rule.nincs || 0) : 0;
  return (
    <section className="surface-raised mb-6 p-5 sm:p-6" aria-labelledby="imp-profiles">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="imp-profiles" className="text-[1.15rem] text-white">Cipőjellemzők (BootsFinder)</h2>
          <p className="text-meta mt-1 text-gray-400">
            A játékstílus, a szabás és a tömeg almodellenként, forrással alátámasztott szabályokból
            (docs/CIPOPROFILOK.md). Ahol nincs megbízható adat, az érték üres, és a BootsFinder az adott
            szempontot semlegesnek veszi. Az automatikus rendezés a végén magától is lefuttatja.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => go(true)}>Előnézet</Button>
          <Button disabled={busy} onClick={() => go(false)}>Cipőjellemzők frissítése</Button>
        </div>
      </div>
      {error && <p role="alert" className="text-meta text-rose-300">{error}</p>}
      {status && <p role="status" className="text-meta text-indigo-200">{status}</p>}
      {res && (
        <div className="text-meta space-y-2 text-gray-300" role="status">
          <p className="text-emerald-300">
            {res.checked} modell: {withData} forrásolt adattal, {res.by_rule.nincs || 0} adat nélkül (semleges);{" "}
            {res.dryRun ? `${res.would_update} változna.` : `${res.updated} frissítve.`}
          </p>
          <p>{Object.entries(res.by_rule).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(" · ")}</p>
          {res.unmatched.length > 0 && <p className="text-gray-400">Adat nélkül (minta): {res.unmatched.slice(0, 15).join(", ")}</p>}
        </div>
      )}
    </section>
  );
}

function AutoResolvePanel({ partners, onChanged }) {
  const [plan, setPlan] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const preview = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setPlan(await makePlan(partners, setStatus));
      setStatus(null);
    } catch (err) {
      setError(err.message);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      // 1. Duplikátumok
      let merged = 0;
      for (;;) {
        const r = await api.mergeDuplicates();
        merged += r.merged;
        setStatus(`Duplikált modellek összevonása… ${merged}`);
        if (!r.remaining || !r.merged) break;
      }
      // 2. Friss terv az összevonás utáni katalógussal
      const p = await makePlan(partners, setStatus);
      // 3. Új modellek
      const bootByKey = new Map();
      let created = 0;
      for (let i = 0; i < p.newModels.length; i += 8) {
        setStatus(`Új modellek felvétele… ${Math.min(i + 8, p.newModels.length)}/${p.newModels.length}`);
        const chunk = p.newModels.slice(i, i + 8);
        const r = await retry(() => api.bulkBoots(chunk.map(({ suggestion: s }) => ({
          brand_slug: s.brand_slug, line_id: s.line_id, new_line_name: s.line_id ? null : s.new_line_name,
          name: s.name, tier: s.tier, surface: s.surface,
          play_style: s.play_style || null, width_fit: s.width_fit || null, weight_grams: s.weight_grams ?? null,
        }))));
        r.results.forEach((x, j) => {
          if (x.boot_id) bootByKey.set(chunk[j].key, x.boot_id);
          if (x.status === "created") created++;
        });
      }
      // 4. Beírás 300-as részletekben
      const jobs = [];
      for (const a of p.assign) {
        const bootId = a.boot_id ?? bootByKey.get(a.key);
        if (!bootId) continue;
        for (let i = 0; i < a.item_ids.length; i += 300) jobs.push({ assign: { boot_id: bootId, item_ids: a.item_ids.slice(i, i + 300) } });
      }
      const holdByReason = new Map();
      for (const h of p.hold) {
        const note = HOLD_REASONS[h.reason] || h.reason;
        if (!holdByReason.has(note)) holdByReason.set(note, []);
        holdByReason.get(note).push(h.id);
      }
      for (const [reason, list] of holdByReason) {
        for (let i = 0; i < list.length; i += 300) jobs.push({ hold: { reason, item_ids: list.slice(i, i + 300) } });
      }
      // Kis feladatokat egy kérésbe csomagolunk (legfeljebb 300 tétel, 40 modell)
      const batches = [];
      let cur = { assign: [], hold: [], n: 0 };
      for (const j of jobs) {
        const n = (j.assign || j.hold).item_ids.length;
        if (cur.n + n > 300 || cur.assign.length + cur.hold.length >= 40) { batches.push(cur); cur = { assign: [], hold: [], n: 0 }; }
        if (j.assign) cur.assign.push(j.assign); else cur.hold.push(j.hold);
        cur.n += n;
      }
      if (cur.n) batches.push(cur);
      const touched = new Set();
      for (let i = 0; i < batches.length; i++) {
        setStatus(`Döntések beírása… ${i + 1}/${batches.length}`);
        const r = await retry(() => api.autoApply(batches[i].assign, batches[i].hold));
        (r.partner_ids || []).forEach((x) => touched.add(x));
      }
      // 5. Webshopárak
      const list = [...touched];
      for (let i = 0; i < list.length; i++) {
        setStatus(`Webshopárak frissítése… ${i + 1}/${list.length}`);
        await retry(() => api.resyncPartner(list[i]));
      }
      // 6. Cipőjellemzők (stílus, szabás, tömeg) a forrásolt szabályokból – az új modellekre is
      await applyAllProfiles(setStatus);
      setDone({ merged, created, decided: p.decided, held: p.held, models: p.models, total: p.total });
      setStatus(null);
      setPlan(null);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reasonText = (r) => HOLD_REASONS[r] || r;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  return (
    <section className="surface-raised mb-6 border border-indigo-400/30 p-5 sm:p-6" aria-labelledby="imp-auto">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="imp-auto" className="text-[1.35rem] text-white">Automatikus rendezés</h2>
          <p className="text-meta mt-1 text-gray-400">
            Ha megszakad, nyugodtan indítsd újra: ott folytatja, ahol abbahagyta.{" "}
            Egy lépésben: duplikátumok összevonása, a hiányzó modellek felvétele, a tételek modellhez
            rendelése. Döntés csak ott születik, ahol a márka, a modellcsalád, a kategória, a talp és a
            generáció a névből, a termékleírásból vagy egy másik webshop azonos gyártói kódú termékéből
            egyértelmű. A többi tétel egyelőre kimarad az oldalról (a lenti sorban megtalálod), és az
            ajánlat nélküli modellek sem jelennek meg. A kézi döntéseidet nem írja felül; minden új
            feltöltés után érdemes újra lefuttatni.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={preview}>{plan ? "Terv frissítése" : "Terv megtekintése"}</Button>
          <Button disabled={busy} onClick={run}>{busy && !plan ? "Folyamatban…" : "Automatikus rendezés indítása"}</Button>
        </div>
      </div>
      {error && <p role="alert" className="text-meta mb-3 text-rose-300">{error}</p>}
      {status && <p role="status" className="text-meta mb-3 text-indigo-200">{status}</p>}
      {done && (
        <p role="status" className="text-meta mb-3 text-emerald-300">
          Kész: {done.decided} tétel ({pct(done.decided, done.total)}%) {done.models} modellhez rendelve,
          ebből {done.created} új modell; {done.merged} duplikátum összevonva; {done.held} tétel egyelőre kimaradt.
        </p>
      )}
      {plan && (
        <div className="space-y-4">
          <p className="text-white">
            {plan.total} tételből <strong>{plan.decided}</strong> ({pct(plan.decided, plan.total)}%) dönthető el
            automatikusan, {plan.models} modellbe ({plan.newModels.length} új). Kimarad {plan.held}:{" "}
            {Object.entries(plan.reasons).map(([r, n]) => `${reasonText(r)} (${n})`).join(", ")}.
            {plan.filledByCode > 0 && ` A gyártói kód ${plan.filledByCode} tételnél pótolta a hiányzó adatot.`}
          </p>
          <details className="surface-base p-3">
            <summary className="cursor-pointer text-gray-200">Új modellek ({plan.newModels.length})</summary>
            <ul className="mt-3 max-h-[28rem] space-y-2 overflow-y-auto pr-1">
              {plan.newModels.slice(0, 300).map((m) => (
                <li key={m.key} className="flex items-center gap-3">
                  <Thumb url={m.image} alt={m.suggestion.name} />
                  <div className="min-w-0">
                    <p className="text-white">
                      <span className="text-meta uppercase text-gray-500">{m.suggestion.brand_slug} </span>
                      {m.suggestion.name}
                    </p>
                    <p className="text-meta text-gray-400">{m.count} tétel · {m.partners.join(", ")}</p>
                  </div>
                </li>
              ))}
            </ul>
          </details>
          <details className="surface-base p-3">
            <summary className="cursor-pointer text-gray-200">Kimaradó tételek (minták)</summary>
            <ul className="mt-3 max-h-[28rem] space-y-2 overflow-y-auto pr-1">
              {plan.holdSamples.slice(0, 200).map((h) => (
                <li key={h.id} className="flex items-center gap-3">
                  <Thumb url={h.image} alt={h.title} />
                  <div className="min-w-0">
                    <p className="truncate text-white" title={h.title}>{h.title}</p>
                    <p className="text-meta text-gray-400">{reasonText(h.reason)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </section>
  );
}
