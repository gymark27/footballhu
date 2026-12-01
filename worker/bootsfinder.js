// ============================================================
// BootsFinder – szabályalapú jelöltkeresés és pontozás
// worker/bootsfinder.js
//
// Csak tiszta függvények: nincs benne adatbázis- vagy hálózati
// hívás, ezért Node.js-ben önállóan tesztelhető
// (tests/bootsfinder.test.mjs).
//
// Működés:
//   1. kemény szűrés: a talajhoz nem való modellek kiesnek, a
//      választott márkák és a költségkeret szűr (ha ezek után
//      semmi nem marad, előbb a márkát, majd a keretet lazítjuk);
//   2. súlyozott pontozás: Pont(v) = Σ w_k · i(v, k), Σ w_k = 100;
//   3. indoklás: a legtöbbet hozzátevő szempontokból.
// ============================================================

// ---------- Súlyok (összesen 100) ----------
export const WEIGHTS = { surface: 30, style: 25, width: 20, tier: 15, weight: 10 };

// ---------- Válaszlehetőségek ----------
export const STYLES = ["speed", "control", "power", "classic", "auto"];
export const SURFACES = ["FG", "SG", "AG", "MG", "TF", "IC"]; // stoplis, fémstoplis, műfüves, vegyes, gumistoplis, terem
export const WIDTHS = ["narrow", "regular", "wide", "unknown"];
export const BRANDS = ["nike", "adidas", "puma"];
export const TIERS = ["Club", "Academy", "Pro", "Elite", "auto"];
export const MAX_TEXT = 500;
export const LIGHT_GRAMS = 215; // ez alatt nevezzük a cipőt könnyűnek

// ---------- Szakterületi szabályok ----------

// Talaj: sor = amilyen pályára a felhasználó cipőt keres,
// oszlop = a cipő talpa. 0 = nem ajánlott (kizáró feltétel),
// 1 = pontosan erre készült. A gyártók a fémstoplis (SG) talpat
// száraz, kemény pályára nem javasolják, ezért ott csak
// kompromisszumként jön szóba.
export const SURFACE_FIT = {
  FG: { FG: 1, MG: 0.8, AG: 0.5, SG: 0.3, TF: 0, IC: 0 },
  SG: { SG: 1, FG: 0.5, MG: 0.4, AG: 0, TF: 0, IC: 0 },
  AG: { AG: 1, MG: 0.8, FG: 0.5, TF: 0.4, SG: 0, IC: 0 },
  MG: { MG: 1, FG: 0.7, AG: 0.7, TF: 0.3, SG: 0, IC: 0 },
  TF: { TF: 1, MG: 0.5, AG: 0.5, IC: 0.3, FG: 0, SG: 0 },
  IC: { IC: 1, TF: 0.4, FG: 0, AG: 0, SG: 0, MG: 0 },
};

// Játékstílusok hasonlósága (szimmetrikus). A cipők stílusát a
// gyártók pozicionálása adja (pl. Nike Shoe Guide: Mercurial –
// gyorsaság, Phantom – precíz technikás játék, Tiempo – labdaérzet).
export const STYLE_SIM = {
  speed:   { speed: 1,   control: 0.4, power: 0.4, classic: 0.1 },
  control: { speed: 0.4, control: 1,   power: 0.5, classic: 0.6 },
  power:   { speed: 0.4, control: 0.5, power: 1,   classic: 0.4 },
  classic: { speed: 0.1, control: 0.6, power: 0.4, classic: 1 },
};
const NEUTRAL = 0.7; // „Nem tudom” válasznál minden modell ugyanannyit kap

// Lábfej: sor = a felhasználó lába, oszlop = a cipő szabása.
export const WIDTH_FIT = {
  narrow:  { narrow: 1,    regular: 0.6, wide: 0.2 },
  regular: { narrow: 0.6,  regular: 1,   wide: 0.7 },
  wide:    { narrow: 0.05, regular: 0.5, wide: 1 },
  unknown: { narrow: NEUTRAL, regular: NEUTRAL, wide: NEUTRAL },
};

// Kategóriák sorrendje (a távolság számításához).
export const TIER_ORDER = { Club: 0, Academy: 1, Pro: 2, Elite: 3 };

// ---------- Feliratok az indokláshoz ----------
const BOOT_SURFACE_TEXT = {
  FG: "száraz füves pályára, fix stoplival (FG)", AG: "műfűre (AG)", SG: "puha, vizes füvre, cserélhető fémstoplival (SG)",
  TF: "gumistoplis, kispályás talppal (TF)", IC: "teremre (IC)", MG: "vegyes talajra (MG)",
};
const USER_SURFACE_TEXT = {
  FG: "száraz füves pályán", SG: "puha, vizes füvön", AG: "műfüvön", MG: "füvön és műfüvön vegyesen",
  TF: "kispályán, rövid szálú műfüvön", IC: "teremben",
};
const STYLE_TEXT = {
  speed: "gyorsaságra", control: "labdakontrollra",
  power: "erős lövésekhez és stabilitáshoz", classic: "klasszikus, puha labdaérzetre",
};

// ============================================================
// Válaszok ellenőrzése
// ============================================================
export function validateAnswers(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Hiányoznak a válaszok." };

  const { style, surface, width } = raw;
  const tier = raw.tier ?? "auto";
  if (!STYLES.includes(style)) return { ok: false, error: "Válaszd ki a játékstílusodat." };
  if (!SURFACES.includes(surface)) return { ok: false, error: "Válaszd ki, milyen talajra keresel cipőt." };
  if (!WIDTHS.includes(width)) return { ok: false, error: "Válaszd ki a lábfejed szélességét." };
  if (!TIERS.includes(tier)) return { ok: false, error: "Válaszd ki a kategóriát." };

  let brands = [];
  if (raw.brands !== undefined && raw.brands !== null) {
    if (!Array.isArray(raw.brands) || !raw.brands.every((b) => BRANDS.includes(b))) {
      return { ok: false, error: "Érvénytelen márkaválasztás." };
    }
    brands = [...new Set(raw.brands)];
    if (brands.length === BRANDS.length) brands = []; // mind = mindegy
  }

  let budget = null;
  if (raw.budget !== null && raw.budget !== undefined && raw.budget !== "") {
    budget = Number(raw.budget);
    if (!Number.isInteger(budget) || budget < 5000 || budget > 1000000) {
      return { ok: false, error: "A költségkeret 5 000 és 1 000 000 Ft közötti egész szám legyen." };
    }
  }

  let text = "";
  if (raw.text !== undefined && raw.text !== null) {
    if (typeof raw.text !== "string") return { ok: false, error: "A szöveges leírás érvénytelen." };
    text = raw.text.trim();
    if (text.length > MAX_TEXT) {
      return { ok: false, error: `A szöveges leírás legfeljebb ${MAX_TEXT} karakter lehet.` };
    }
  }

  return { ok: true, answers: { style, surface, width, brands, tier, budget, text } };
}

// ============================================================
// Pontozás
// ============================================================
// Ha a modell stílusa ismeretlen (nincs forrásolt adat, lásd worker/feed/profiles.js),
// középértéket kap – ugyanúgy, mint az ismeretlen szabás (0,5) és tömeg (0,5).
export const UNKNOWN_ATTR = 0.5;
function styleFit(answers, bootStyle) {
  if (answers.style === "auto") return NEUTRAL;
  if (!bootStyle) return UNKNOWN_ATTR;
  return STYLE_SIM[answers.style][bootStyle] ?? UNKNOWN_ATTR;
}

// Gyorsaságra épít-e a felhasználó (ekkor a tömeg többet számít).
export function isSpeedFocused(answers) {
  return answers.style === "speed";
}

// A modell kategóriájának távolsága a választott kategóriától
// (pozitív: olcsóbb kategória, negatív: drágább kategória).
function tierDistance(wanted, tier) {
  if (wanted === "auto") return 0;
  const t = TIER_ORDER[tier];
  if (t === undefined) return 1;
  return TIER_ORDER[wanted] - t;
}

function tierFit(wanted, tier) {
  if (wanted === "auto") return NEUTRAL;
  const d = Math.abs(tierDistance(wanted, tier));
  return d === 0 ? 1 : d === 1 ? 0.5 : 0.15;
}

export function scoreBoot(boot, answers, ctx) {
  const parts = {
    surface: SURFACE_FIT[answers.surface][boot.surface] ?? 0,
    style: styleFit(answers, boot.play_style),
    width: WIDTH_FIT[answers.width][boot.width_fit] ?? UNKNOWN_ATTR,
    tier: tierFit(answers.tier, boot.tier),
    weight: 0.5,
  };

  if (boot.weight_grams && ctx.maxW > ctx.minW) {
    const lightness = (ctx.maxW - boot.weight_grams) / (ctx.maxW - ctx.minW);
    parts.weight = ctx.speed ? lightness : 0.5 + 0.5 * lightness;
  }

  let total = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) total += w * parts[k];
  const score = Math.round(total); // Σ w = 100, így ez rögtön 0–100

  return { score, parts };
}

// ============================================================
// Indoklás
// ============================================================
export function explain(boot, answers, parts) {
  const reasons = []; // [hozzájárulás, szöveg]
  const cautions = [];

  // Talaj
  if (parts.surface === 1) {
    reasons.push([WEIGHTS.surface, `${cap(BOOT_SURFACE_TEXT[boot.surface])} készült`]);
  } else if (parts.surface >= 0.7) {
    reasons.push([WEIGHTS.surface * parts.surface,
      `${cap(BOOT_SURFACE_TEXT[boot.surface])} készült, ${USER_SURFACE_TEXT[answers.surface]} is jól használható`]);
  } else if (parts.surface > 0) {
    cautions.push(`${cap(BOOT_SURFACE_TEXT[boot.surface])} készült – ${USER_SURFACE_TEXT[answers.surface]} csak kompromisszummal használható`);
  }

  // Stílus
  if (answers.style !== "auto") {
    if (parts.style >= 0.8) {
      reasons.push([WEIGHTS.style * parts.style, `${cap(STYLE_TEXT[boot.play_style])} tervezett modell`]);
    } else if (parts.style <= 0.2) {
      cautions.push(`Inkább ${STYLE_TEXT[boot.play_style]} tervezték, mint a te játékstílusodhoz`);
    }
  }

  // Lábfej
  if (parts.width === 1 && answers.width !== "unknown") {
    const t = { wide: "Széles lábfejre is kényelmes", narrow: "Keskeny, feszes szabás – keskeny lábfejhez ideális", regular: "Átlagos szélességű lábfejhez illik" };
    reasons.push([WEIGHTS.width, t[answers.width]]);
  } else if (parts.width <= 0.2) {
    cautions.push(answers.width === "wide"
      ? "Keskeny szabású – széles lábfejjel szoros lehet"
      : "Bő szabású – keskeny lábfejen lötyöghet");
  }

  // Kategória
  if (answers.tier !== "auto") {
    const d = tierDistance(answers.tier, boot.tier);
    if (d === 0) {
      reasons.push([WEIGHTS.tier, `A választott ${boot.tier} kategóriából`]);
    } else if (d < 0) {
      cautions.push(`${boot.tier} kategória – magasabb, mint a választott ${answers.tier}`);
    } else {
      cautions.push(`${boot.tier} kategória – alacsonyabb, mint a választott ${answers.tier}`);
    }
  }

  // Tömeg (abszolút küszöb is kell: egy nehéz mezőnyben a legkönnyebb sem feltétlenül könnyű)
  if (parts.weight >= 0.85 && boot.weight_grams && boot.weight_grams <= LIGHT_GRAMS) {
    reasons.push([WEIGHTS.weight * parts.weight, `Könnyű (${boot.weight_grams} g)`]);
  }

  reasons.sort((a, b) => b[0] - a[0]);
  return { reasons: reasons.slice(0, 3).map((r) => r[1]), cautions: cautions.slice(0, 2) };
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ============================================================
// Ajánlás
// ============================================================
export function recommend(answers, boots, { limit = 5 } = {}) {
  const priced = boots.filter((b) => b.min_price !== null && b.min_price !== undefined);
  const surfaceOk = priced.filter((b) => (SURFACE_FIT[answers.surface][b.surface] ?? 0) > 0);

  const byBrand = (list) => (answers.brands.length ? list.filter((b) => answers.brands.includes(b.brand_slug)) : list);
  const byBudget = (list) => (answers.budget ? list.filter((b) => b.min_price <= answers.budget) : list);

  const brandOk = byBrand(surfaceOk);
  const strict = byBudget(brandOk);

  // Ha a feltételek együtt semmit nem hagynak, előbb a márkát, majd a keretet
  // lazítjuk – és ezt a felületen jelezzük.
  let pool = strict;
  let relaxedBrand = false;
  let relaxedBudget = false;
  if (!pool.length && surfaceOk.length) {
    const noBrand = byBudget(surfaceOk);
    if (answers.brands.length && noBrand.length) {
      pool = noBrand;
      relaxedBrand = true;
    } else if (brandOk.length) {
      pool = brandOk;
      relaxedBudget = true;
    } else {
      pool = surfaceOk;
      relaxedBrand = answers.brands.length > 0;
      relaxedBudget = Boolean(answers.budget);
    }
  }

  const weights = pool.map((b) => b.weight_grams).filter(Boolean);
  const ctx = {
    minW: weights.length ? Math.min(...weights) : 0,
    maxW: weights.length ? Math.max(...weights) : 0,
    speed: isSpeedFocused(answers),
  };

  const candidates = pool
    .map((boot) => {
      const { score, parts } = scoreBoot(boot, answers, ctx);
      const { reasons, cautions } = explain(boot, answers, parts);
      return {
        id: boot.id,
        slug: boot.slug,
        name: boot.name,
        tagline: boot.tagline ?? null,
        brand_slug: boot.brand_slug,
        brand_name: boot.brand_name,
        line_name: boot.line_name,
        tier: boot.tier,
        surface: boot.surface,
        play_style: boot.play_style,
        width_fit: boot.width_fit,
        weight_grams: boot.weight_grams,
        playstyle_txt: boot.playstyle_txt ?? null,
        min_price: boot.min_price,
        partner_count: boot.partner_count,
        score,
        parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 100) / 100])),
        reasons,
        cautions,
      };
    })
    .sort((a, b) => b.score - a.score || a.min_price - b.min_price);

  return {
    results: candidates.slice(0, limit),
    candidates,
    relaxedBrand,
    relaxedBudget,
    stats: {
      total: boots.length,
      surfaceOk: surfaceOk.length,
      matching: strict.length,
    },
  };
}

// ============================================================
// Kiértékelés (K2): az értékelések összesítése
// ============================================================
function summarize(ratings) {
  const n = ratings.length;
  const dist = [1, 2, 3, 4, 5].map((r) => ratings.filter((x) => x === r).length);
  const avg = n ? ratings.reduce((a, b) => a + b, 0) / n : null;
  const share45 = n ? (dist[3] + dist[4]) / n : null;
  return {
    rated: n,
    avg: avg === null ? null : Math.round(avg * 100) / 100,
    share_4_5: share45 === null ? null : Math.round(share45 * 1000) / 1000,
    distribution: { 1: dist[0], 2: dist[1], 3: dist[2], 4: dist[3], 5: dist[4] },
  };
}

export function summarizeSessions(rows) {
  const parsed = rows.map((r) => {
    let answers = {}, results = {};
    try { answers = JSON.parse(r.answers_json); } catch { /* sérült sor */ }
    try { results = JSON.parse(r.results_json); } catch { /* sérült sor */ }
    return { answers, results, rating: r.rating };
  });

  const rated = parsed.filter((p) => Number.isInteger(p.rating));
  const group = (keyFn) => {
    const out = {};
    for (const p of parsed) {
      const k = keyFn(p) ?? "ismeretlen";
      out[k] ??= { sessions: 0, ratings: [] };
      out[k].sessions++;
      if (Number.isInteger(p.rating)) out[k].ratings.push(p.rating);
    }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { sessions: v.sessions, ...summarize(v.ratings) }]));
  };

  return {
    sessions: parsed.length,
    ...summarize(rated.map((p) => p.rating)),
    // amit a felhasználó ténylegesen kapott (MI-hiba esetén a szabályalapú eredményt)
    by_variant: group((p) => (p.results.ai_used ? "ai" : "rule")),
    // a kisorsolt változat (ab mód); az eltérés a kettő között az MI-tartalékra váltások száma
    by_assigned: group((p) => p.results.variant || (p.results.ai_used ? "ai" : "rule")),
    by_provider: group((p) => p.results.ai_provider || "szabályalapú"),
    by_surface: group((p) => p.answers.surface),
    by_style: group((p) => p.answers.style),
    // Előre rögzített sikerkritérium: átlag ≥ 3,5 és a 4–5-ös értékelések aránya ≥ 60%
    criterion: { min_avg: 3.5, min_share_4_5: 0.6 },
  };
}
