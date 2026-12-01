// ============================================================
// BootsFinder – kérdőív alapú, MI-vel támogatott cipőajánló
// src/pages/BootsFinderPage.jsx
//
// Folyamat: 7 lépéses kérdőív → ajánlás (szabályalapú szűrés és
// pontozás, majd MI-rangsorolás és indoklás) → értékelés 1–5.
// ============================================================

import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { api } from "../lib/api";
import { Badge, Button, Price, ErrorState, StaggerList, StaggerItem } from "../components/ui";
import { BRAND_CONFIG, SURFACE_LABELS } from "../data/brandConfig";

// ------------------------------------------------------------
// A kérdőív lépései
// ------------------------------------------------------------
const STEPS = [
  {
    key: "style",
    title: "Mi jellemzi a játékodat?",
    hint: "A gyártók a modellcsaládjaikat játékstílus szerint pozicionálják (gyorsaság, kontroll, labdaérzet).",
    options: [
      { value: "speed", label: "Gyorsaság", desc: "Sprintek, mélységi futások, egy az egy elleni helyzetek" },
      { value: "control", label: "Labdakontroll", desc: "Cselezés, rövid passzok, labdavezetés" },
      { value: "power", label: "Erő és lövések", desc: "Lövések, hosszú passzok, párharcok" },
      { value: "classic", label: "Klasszikus érzet", desc: "Puha felsőrész, kényelem, stabilitás" },
      { value: "auto", label: "Nem tudom", desc: "Ez ne számítson az ajánlásnál" },
    ],
  },
  {
    key: "surface",
    title: "Milyen talpú cipőt keresel?",
    hint: "Ha nem vagy biztos benne, aszerint válassz, hol játszol a legtöbbet.",
    options: [
      { value: "FG", label: "Stoplis (FG)", desc: "Fix, műanyag stoplik – száraz, természetes füves pálya" },
      { value: "SG", label: "Fémstoplis (SG)", desc: "Cserélhető fémstoplik – puha, vizes füves pálya" },
      { value: "AG", label: "Műfüves (AG)", desc: "Hosszú szálú, nagypályás műfű" },
      { value: "MG", label: "Vegyes talpú (MG)", desc: "Füves pályán és műfüvön is" },
      { value: "TF", label: "Gumistoplis (TF)", desc: "Kispálya, rövid szálú műfű, salak" },
      { value: "IC", label: "Terem (IC)", desc: "Sportcsarnok, parketta" },
    ],
  },
  {
    key: "width",
    title: "Milyen széles a lábfejed?",
    hint: "Ha a legtöbb cipő oldalt szorít, valószínűleg széles.",
    options: [
      { value: "narrow", label: "Keskeny" },
      { value: "regular", label: "Átlagos" },
      { value: "wide", label: "Széles", desc: "A legtöbb cipő szorít" },
      { value: "unknown", label: "Nem tudom" },
    ],
  },
  {
    key: "brands",
    type: "multi",
    title: "Melyik márkák jöhetnek szóba?",
    hint: "Több is választható. Ha nincs kedvenced, nyomd meg a „Mindegy” gombot.",
    options: [
      { value: "nike", label: "Nike" },
      { value: "adidas", label: "Adidas" },
      { value: "puma", label: "Puma" },
    ],
  },
  {
    key: "tier",
    title: "Melyik kategóriában gondolkodsz?",
    hint: "A gyártók ugyanazt a modellt több kategóriában is kiadják: feljebb könnyebb anyagok és fejlettebb talp, lejjebb kedvezőbb ár.",
    options: [
      { value: "Club", label: "Club", desc: "Belépő modell alkalmi játékra", note: "kb. 20 ezer Ft" },
      { value: "Academy", label: "Academy", desc: "Rendszeres játékra, jó ár-érték arány", note: "kb. 30–40 ezer Ft" },
      { value: "Pro", label: "Pro", desc: "Haladóknak, prémium anyagok", note: "kb. 60–100 ezer Ft" },
      { value: "Elite", label: "Elite", desc: "Csúcsmodell, amit a profik is hordanak", note: "95 ezer Ft felett" },
      { value: "auto", label: "Nem tudom / mindegy", desc: "Ez ne számítson az ajánlásnál" },
    ],
  },
  {
    key: "budget",
    title: "Mennyit szánsz rá legfeljebb?",
    options: [
      { value: "25000", label: "25 000 Ft" },
      { value: "40000", label: "40 000 Ft" },
      { value: "70000", label: "70 000 Ft" },
      { value: "100000", label: "100 000 Ft" },
      { value: "none", label: "Nincs felső határ" },
    ],
  },
  {
    key: "text",
    type: "text",
    title: "Van még valami, amit tudnunk kell?",
    hint: "Nem kötelező. Például: „gyakran fáj a sarkam a stoplis cipőben”, „mindkét lábammal sokat lövök”, „esőben is játszom”.",
  },
];

const LABELS = Object.fromEntries(
  STEPS.filter((s) => s.options).map((s) => [s.key, Object.fromEntries(s.options.map((o) => [o.value, o.label]))])
);

const EMPTY = { style: null, surface: null, width: null, brands: null, tier: null, budget: null, text: "" };
const MAX_TEXT = 500;

function toPayload(a) {
  return {
    ...a,
    brands: a.brands || [],
    budget: a.budget && a.budget !== "none" ? Number(a.budget) : null,
  };
}

// ============================================================
// Oldal
// ============================================================
export default function BootsFinderPage() {
  const [phase, setPhase] = useState("quiz"); // quiz | loading | results | error
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(EMPTY);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const submit = async (finalAnswers) => {
    setPhase("loading");
    setError(null);
    try {
      const data = await api.finder(toPayload(finalAnswers));
      setResult(data);
      setPhase("results");
    } catch (err) {
      setError(err.message);
      setPhase("error");
    }
  };

  const restart = (keep) => {
    setAnswers(keep ? answers : EMPTY);
    setStep(0);
    setResult(null);
    setPhase("quiz");
  };

  return (
    <div className="mx-auto max-w-4xl px-4 pb-28 pt-12 sm:px-6">
      {/* ---------- Fejléc ---------- */}
      <header className="mb-8">
        <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">
          BootsFinder
        </p>
        <h1 className="mt-2 text-white">Találd meg a cipődet</h1>
        <p className="prose-narrow mt-3 text-gray-400">
          Hét rövid kérdés a játékodról, a pályáról, a lábfejedről és arról,
          mit keresel – utána a katalógusból a hozzád leginkább illő
          modelleket ajánljuk, a legkedvezőbb webshopárral.
        </p>
      </header>

      {phase === "quiz" && (
        <Quiz
          step={step}
          setStep={setStep}
          answers={answers}
          setAnswers={setAnswers}
          onSubmit={submit}
        />
      )}

      {phase === "loading" && <Loading />}

      {phase === "error" && (
        <ErrorState onRetry={() => submit(answers)}>
          Nem sikerült elkészíteni az ajánlást: {error}
        </ErrorState>
      )}

      {phase === "results" && result && (
        <Results result={result} answers={answers} onRestart={restart} />
      )}

      <p className="text-meta mt-10 text-gray-500">
        A BootsFinder a válaszaid alapján előbb szabályok szerint kiszűri és
        pontozza a szóba jöhető modelleket, majd egy mesterségesintelligencia-modell
        állítja sorba őket és írja meg az indoklást. Az MI tévedhet – vásárlás
        előtt nézd meg a modell részleteit.
      </p>
    </div>
  );
}

// ============================================================
// Kérdőív
// ============================================================
function Quiz({ step, setStep, answers, setAnswers, onSubmit }) {
  const reduced = useReducedMotion();
  const current = STEPS[step];
  const headingRef = useRef(null);
  const shownStep = useRef(step);

  // Lépésváltáskor a fókusz a kérdésre kerül (képernyőolvasóknak is).
  useEffect(() => {
    if (shownStep.current !== step) {
      shownStep.current = step;
      headingRef.current?.focus();
    }
  }, [step]);

  const choose = (value) => {
    setAnswers({ ...answers, [current.key]: value });
    setTimeout(() => setStep(step + 1), reduced ? 0 : 160);
  };

  const progress = ((step + 1) / STEPS.length) * 100;

  return (
    <section className="surface-raised p-6 sm:p-8" aria-labelledby="bf-question">
      {/* Előrehaladás */}
      <div className="mb-6">
        <div className="text-meta mb-2 flex justify-between text-gray-500">
          <span>
            {step + 1}. kérdés / {STEPS.length}
          </span>
          {step > 0 && (
            <button
              onClick={() => setStep(step - 1)}
              className="text-gray-400 transition-colors hover:text-white"
            >
              ← Vissza
            </button>
          )}
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={step + 1}
          aria-label="Előrehaladás"
        >
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-fuchsia-400"
            initial={false}
            animate={{ width: `${progress}%` }}
            transition={{ duration: reduced ? 0 : 0.35, ease: "easeOut" }}
          />
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current.key}
          initial={{ opacity: 0, x: reduced ? 0 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: reduced ? 0 : -24 }}
          transition={{ duration: reduced ? 0 : 0.22, ease: "easeOut" }}
        >
          <h2
            id="bf-question"
            ref={headingRef}
            tabIndex={-1}
            className="text-white focus:outline-none focus-visible:outline-none"
            style={{ fontSize: "clamp(1.75rem, 1.4rem + 1.4vw, 2.4rem)" }}
          >
            {current.title}
          </h2>
          {current.hint && <p className="mt-2 text-gray-400">{current.hint}</p>}

          {current.type === "text" ? (
            <FreeText answers={answers} setAnswers={setAnswers} onSubmit={onSubmit} />
          ) : current.type === "multi" ? (
            <MultiChoice
              step={current}
              answers={answers}
              setAnswers={setAnswers}
              onNext={() => setStep(step + 1)}
            />
          ) : (
            <div
              role="radiogroup"
              aria-labelledby="bf-question"
              className="mt-6 grid gap-3 sm:grid-cols-2"
            >
              {current.options.map((opt) => {
                const active = answers[current.key] === opt.value;
                return (
                  <button
                    key={opt.value}
                    role="radio"
                    aria-checked={active}
                    onClick={() => choose(opt.value)}
                    className={`group rounded-2xl border px-5 py-4 text-left transition-all duration-200 ${
                      active
                        ? "border-indigo-400/80 bg-indigo-500/15"
                        : "border-white/10 bg-white/[0.03] hover:-translate-y-0.5 hover:border-white/30 hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="text-[17px] font-semibold text-white">{opt.label}</span>
                    {opt.desc && (
                      <span className="text-meta mt-1 block text-gray-400">{opt.desc}</span>
                    )}
                    {opt.note && (
                      <span className="text-meta mt-1 block font-medium text-indigo-200/90">{opt.note}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

// Több választható opció (márkák): jelölőnégyzet-szerű gombok, majd „Tovább”.
function MultiChoice({ step, answers, setAnswers, onNext }) {
  const selected = answers[step.key] || [];

  const toggle = (value) => {
    const next = selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value];
    setAnswers({ ...answers, [step.key]: next });
  };

  const any = () => {
    setAnswers({ ...answers, [step.key]: [] });
    onNext();
  };

  return (
    <div className="mt-6">
      <div role="group" aria-labelledby="bf-question" className="grid gap-3 sm:grid-cols-3">
        {step.options.map((opt) => {
          const active = selected.includes(opt.value);
          return (
            <button
              key={opt.value}
              role="checkbox"
              aria-checked={active}
              onClick={() => toggle(opt.value)}
              className={`flex items-center gap-3 rounded-2xl border px-5 py-4 text-left transition-all duration-200 ${
                active
                  ? "border-indigo-400/80 bg-indigo-500/15"
                  : "border-white/10 bg-white/[0.03] hover:-translate-y-0.5 hover:border-white/30 hover:bg-white/[0.06]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[13px] ${
                  active ? "border-indigo-300 bg-indigo-400 text-black" : "border-white/30"
                }`}
              >
                {active ? "✓" : ""}
              </span>
              <span className="text-[17px] font-semibold text-white">{opt.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <Button disabled={selected.length === 0} onClick={onNext}>
          Tovább
        </Button>
        <Button variant="ghost" onClick={any}>
          Mindegy
        </Button>
      </div>
    </div>
  );
}

function FreeText({ answers, setAnswers, onSubmit }) {
  const text = answers.text || "";

  return (
    <div className="mt-6">
      <label htmlFor="bf-text" className="sr-only">
        Szöveges leírás
      </label>
      <textarea
        id="bf-text"
        rows={4}
        maxLength={MAX_TEXT}
        value={text}
        onChange={(e) => setAnswers({ ...answers, text: e.target.value })}
        placeholder="Írd le saját szavaiddal, mire figyeljünk…"
        className="w-full resize-y rounded-xl border border-white/12 bg-black/50 px-4 py-3 text-[16px] text-white placeholder-gray-600 transition-all duration-200 focus:border-indigo-400 focus:bg-black/70"
      />
      <div className="text-meta mt-2 flex flex-wrap justify-between gap-2 text-gray-500">
        <span>Ne írj ide személyes adatot – az ajánláshoz a szöveget egy külső MI-szolgáltató modellje dolgozza fel.</span>
        <span>
          {text.length} / {MAX_TEXT}
        </span>
      </div>

      <div className="mt-6 flex flex-wrap gap-3">
        <Button onClick={() => onSubmit(answers)}>Mutasd az ajánlásokat</Button>
        {text.trim() === "" && (
          <Button variant="ghost" onClick={() => onSubmit({ ...answers, text: "" })}>
            Kihagyom ezt a lépést
          </Button>
        )}
      </div>
    </div>
  );
}

// ============================================================
// Betöltés
// ============================================================
function Loading() {
  return (
    <section className="surface-raised p-6 sm:p-8">
      <p role="status" className="text-gray-300">
        Összevetjük a válaszaidat a katalógussal, és sorba rendezzük a
        legjobb jelölteket…
      </p>
      <div className="mt-6 space-y-4" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-base flex gap-4 p-5">
            <div className="skeleton h-20 w-20 shrink-0" />
            <div className="flex-1">
              <div className="skeleton h-4 w-32" />
              <div className="skeleton mt-3 h-6 w-56" />
              <div className="skeleton mt-4 h-4 w-full" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ============================================================
// Eredmények
// ============================================================
function Results({ result, answers, onRestart }) {
  const headingRef = useRef(null);
  useEffect(() => headingRef.current?.focus(), []);

  const brands = answers.brands?.length
    ? answers.brands.map((b) => LABELS.brands[b]).join(", ")
    : "bármely márka";

  const chips = [
    answers.style === "auto" ? "stílus: mindegy" : LABELS.style[answers.style],
    LABELS.surface[answers.surface],
    `lábfej: ${LABELS.width[answers.width].toLowerCase()}`,
    brands,
    answers.tier === "auto" ? "kategória: mindegy" : answers.tier,
    answers.budget && answers.budget !== "none" ? `max. ${LABELS.budget[answers.budget]}` : "nincs árkeret",
  ];

  return (
    <section aria-labelledby="bf-results">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="bf-results" ref={headingRef} tabIndex={-1} className="text-white focus:outline-none focus-visible:outline-none">
            Ezeket ajánljuk neked
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {chips.map((c) => (
              <span key={c} className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-meta text-gray-300">
                {c}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => onRestart(true)}>
            Módosítom a válaszaimat
          </Button>
          <Button variant="ghost" onClick={() => onRestart(false)}>
            Új keresés
          </Button>
        </div>
      </div>

      {/* Az ajánlás módja – átláthatóság */}
      <div className="surface-base mb-6 p-5">
        <div className="flex flex-wrap items-center gap-2">
          {result.ai_used ? (
            <Badge tone="indigo">MI-vel rangsorolva</Badge>
          ) : (
            <Badge>Szabályalapú ajánlás</Badge>
          )}
          <span className="text-meta text-gray-500">
            {result.stats.matching || result.stats.surfaceOk} szóba jöhető modell{" "}
            {article(result.stats.total)} {result.stats.total} közül
          </span>
        </div>
        {result.summary && <p className="mt-3 text-gray-200">{result.summary}</p>}
        {/* Csak akkor írjuk, hogy az MI nem volt elérhető, ha valóban MI-változat futott volna
            (összehasonlító módban a szabályalapú változat szándékos, nem hiba) */}
        {!result.ai_used && result.variant !== "rule" && (
          <p className="text-meta mt-2 text-gray-500">
            Az MI-alapú rangsorolás most nem volt elérhető, ezért a szabályalapú
            pontozás sorrendjét látod.
          </p>
        )}
        {!result.ai_used && result.variant === "rule" && (
          <p className="text-meta mt-2 text-gray-500">
            Ezt az ajánlást a válaszaid alapján a szabályalapú pontozás állította össze.
          </p>
        )}
      </div>

      {(result.relaxed_brand || result.relaxed_budget) && (
        <div className="mb-6 rounded-2xl border border-amber-400/30 bg-amber-400/[0.08] p-5 text-amber-100">
          {result.relaxed_brand && result.relaxed_budget
            ? "A választott márkáktól és a megadott kereten belül nincs ilyen talpú modell, ezért ezeket figyelmen kívül hagyva ajánlunk."
            : result.relaxed_brand
              ? `${brands} márkától nincs a feltételeknek megfelelő modell, ezért más márkák modelljeit is mutatjuk.`
              : "A megadott keretbe egyik megfelelő modell sem fér bele, ezért a keret figyelmen kívül hagyásával ajánlunk."}
        </div>
      )}

      {result.results.length === 0 ? (
        <div className="surface-base p-8 text-center">
          <h4 className="text-white">Nincs a feltételeknek megfelelő modell</h4>
          <p className="mx-auto mt-3 max-w-md text-gray-400">
            A katalógusban jelenleg nincs erre a pályatípusra való cipő. Próbálj
            másik pályatípust választani.
          </p>
          <Button variant="secondary" className="mt-5" onClick={() => onRestart(true)}>
            Módosítom a válaszaimat
          </Button>
        </div>
      ) : (
        <StaggerList className="space-y-4">
          {result.results.map((item, i) => (
            <StaggerItem key={item.id}>
              <ResultCard item={item} rank={i + 1} />
            </StaggerItem>
          ))}
        </StaggerList>
      )}

      {result.results.length > 0 && (
        <RatingPanel sessionId={result.session_id} token={result.token} />
      )}
    </section>
  );
}

// Névelő számok elé: „az 1”, „az 5”, „az 50”, „a 30”…
function article(n) {
  const s = String(n);
  return n === 1 || s[0] === "5" || (n >= 1000 && n < 2000) ? "az" : "a";
}

function lineImage(item) {
  return BRAND_CONFIG[item.brand_slug]?.lines.find((l) => l.name === item.line_name)?.image;
}

function ResultCard({ item, rank }) {
  const img = lineImage(item);

  return (
    <article className={`surface-base p-5 sm:p-6 ${rank === 1 ? "border-indigo-400/40" : ""}`}>
      <div className="flex gap-4">
        <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-white/5">
          {img && <img src={img} alt="" className="h-full w-full object-cover opacity-80" />}
          <span className="absolute left-1.5 top-1.5 rounded-md bg-black/75 px-1.5 text-[13px] font-semibold text-white">
            #{rank}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-meta text-gray-500">
            {item.brand_name} {item.line_name}
          </p>
          <h3 className="text-white">{item.name}</h3>
          <p className="text-meta mt-1.5 text-gray-400">
            {SURFACE_LABELS[item.surface] || item.surface} · {item.tier}
            {item.weight_grams ? ` · ${item.weight_grams} g` : ""}
          </p>
        </div>

        <MatchMeter score={item.score} />
      </div>

      {item.ai_reason && (
        <div className="mt-4 rounded-xl border border-indigo-400/20 bg-indigo-500/[0.07] p-4">
          <p className="text-meta mb-1 text-indigo-200">Miért ajánljuk? · MI által írt indoklás</p>
          <p className="text-gray-200">{item.ai_reason}</p>
        </div>
      )}

      {(item.reasons.length > 0 || item.cautions.length > 0) && (
        <ul className="mt-4 space-y-1.5">
          {item.reasons.map((r) => (
            <li key={r} className="flex gap-2 text-gray-300">
              <span aria-hidden="true" className="text-emerald-400">✓</span>
              <span>{r}</span>
            </li>
          ))}
          {item.cautions.map((c) => (
            <li key={c} className="flex gap-2 text-amber-200/90">
              <span aria-hidden="true">!</span>
              <span>
                <span className="sr-only">Figyelem: </span>
                {c}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-white/10 pt-4">
        <div className="whitespace-nowrap">
          <Price value={item.min_price_formatted} />
          <p className="text-meta mt-1.5 text-gray-500">
            legkedvezőbb ár, {item.partner_count} webshopnál
          </p>
        </div>
        <Link
          to={`/webshop/${item.brand_slug}/${item.slug}`}
          className="btn-shift rounded-xl bg-gradient-to-r from-indigo-400 via-indigo-500 to-indigo-500 px-5 py-2.5 font-medium text-white"
        >
          Árak és részletek
        </Link>
      </div>
    </article>
  );
}

function MatchMeter({ score }) {
  return (
    <div className="w-20 shrink-0 text-right" title="A szabályalapú pontozás szerinti illeszkedés">
      <p className="price text-[1.75rem] text-white">{score}%</p>
      <p className="text-meta text-gray-500">illeszkedés</p>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
        <div className="h-full rounded-full bg-indigo-400" style={{ width: `${score}%` }} />
      </div>
    </div>
  );
}

// ============================================================
// Értékelés (a felhasználói validációhoz)
// ============================================================
const RATING_LABELS = ["Egyáltalán nem", "Kevéssé", "Részben", "Nagyrészt", "Teljesen"];

function RatingPanel({ sessionId, token }) {
  const [rating, setRating] = useState(null);
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState("idle"); // idle | sending | done | error
  const [error, setError] = useState(null);

  const send = async () => {
    setStatus("sending");
    setError(null);
    try {
      await api.rateFinder(sessionId, token, rating, comment);
      setStatus("done");
    } catch (err) {
      setError(err.message);
      setStatus("error");
    }
  };

  if (status === "done") {
    return (
      <div className="surface-raised mt-8 p-6 text-center" role="status">
        <h4 className="text-white">Köszönjük a visszajelzést!</h4>
        <p className="mt-2 text-gray-400">Segít abban, hogy az ajánló egyre pontosabb legyen.</p>
      </div>
    );
  }

  return (
    <section className="surface-raised mt-8 p-6 sm:p-8" aria-labelledby="bf-rating">
      <h3 id="bf-rating" className="text-white">
        Mennyire illenek hozzád ezek az ajánlások?
      </h3>

      <div role="radiogroup" aria-labelledby="bf-rating" className="mt-5 grid grid-cols-5 gap-2">
        {RATING_LABELS.map((label, i) => {
          const value = i + 1;
          const active = rating === value;
          return (
            <button
              key={value}
              role="radio"
              aria-checked={active}
              onClick={() => setRating(value)}
              className={`rounded-xl border px-2 py-3 text-center transition-all duration-200 ${
                active
                  ? "border-indigo-400/80 bg-indigo-500/20"
                  : "border-white/10 bg-white/[0.03] hover:border-white/30"
              }`}
            >
              <span className="price block text-[1.6rem] text-white">{value}</span>
              <span className="text-meta hidden text-gray-400 sm:block">{label}</span>
              <span className="sr-only sm:hidden">{label}</span>
            </button>
          );
        })}
      </div>
      <p className="text-meta mt-2 flex justify-between text-gray-500 sm:hidden" aria-hidden="true">
        <span>1 = egyáltalán nem</span>
        <span>5 = teljesen</span>
      </p>

      <label className="mt-5 block">
        <span className="mb-2 block text-[15px] text-gray-400">
          Mit hiányoltál, vagy mi tetszett? (nem kötelező)
        </span>
        <textarea
          rows={3}
          maxLength={1000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="w-full resize-y rounded-xl border border-white/12 bg-black/50 px-4 py-3 text-[16px] text-white placeholder-gray-600 focus:border-indigo-400"
        />
      </label>

      {status === "error" && (
        <p role="alert" className="mt-3 text-rose-300">
          {error}
        </p>
      )}

      <Button className="mt-5" disabled={!rating || status === "sending"} onClick={send}>
        {status === "sending" ? "Küldés…" : "Elküldöm"}
      </Button>
    </section>
  );
}
