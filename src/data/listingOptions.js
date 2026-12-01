// ============================================================
// Hirdetések – közös választéklisták a felülethez
// (a szerveroldali megfelelőjük: worker/listings.js)
// ============================================================

export const CONDITIONS = ["Új, címkés", "Újszerű", "Jó állapotú", "Használt", "Erősen használt"];

// EU-méretek 35 és 48 között, félméretekkel ("42,5")
export const SIZES = Array.from({ length: 27 }, (_, i) => {
  const v = 35 + i * 0.5;
  return Number.isInteger(v) ? String(v) : `${Math.floor(v)},5`;
});

export const PREFERRED = [
  { value: "telefon", label: "Telefon" },
  { value: "email", label: "E-mail" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "messenger", label: "Messenger" },
  { value: "tiktok", label: "TikTok" },
];

export const PREFERRED_LABEL = Object.fromEntries(PREFERRED.map((p) => [p.value, p.label]));

// @felhasználónév → profilhivatkozás a választott platformon
export function socialUrl(social, platform) {
  if (!social) return null;
  if (/^https:\/\//i.test(social)) return social;
  const handle = social.replace(/^@/, "");
  switch (platform) {
    case "facebook": return `https://www.facebook.com/${handle}`;
    case "messenger": return `https://m.me/${handle}`;
    case "tiktok": return `https://www.tiktok.com/@${handle}`;
    default: return `https://www.instagram.com/${handle}`;
  }
}

export const FIELD =
  "w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-[16px] text-white placeholder-gray-600 transition-colors focus:border-indigo-400";
