// ============================================================
// Használtcipő-hirdetések – ellenőrzés és képkezelés
// worker/listings.js
//
// Tiszta függvények (Node.js-ben tesztelhetők), illetve egy
// vékony réteg a képtároló fölött, amely Cloudflare KV-val és
// R2-vel is működik (a kötés neve mindkét esetben IMAGES).
// ============================================================

export const CONDITIONS = ["Új, címkés", "Újszerű", "Jó állapotú", "Használt", "Erősen használt"];
export const PREFERRED = ["telefon", "email", "instagram", "facebook", "messenger", "tiktok", "egyeb"];
export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

// Megengedett állapotátmenetek (moderáció és eladó)
export const LISTING_TRANSITIONS = {
  pending: ["approved", "rejected"],
  approved: ["sold", "rejected"],
  rejected: ["pending", "approved"],
  sold: [],
};

const PHONE_RE = /^\+?[0-9][0-9 ()/-]{6,19}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const SIZE_RE = /^\d{2}(?:[.,]5)?$/;
// Felnőtt és gyerek focicipő-méretek (EU 16–52); a felület 35–48-at kínál
export const MIN_EU_SIZE = 16;
export const MAX_EU_SIZE = 52;
export function isEuSize(v) {
  const s = String(v ?? "").trim().replace(".", ",");
  if (!SIZE_RE.test(s)) return false;
  const n = Number(s.replace(",", "."));
  return n >= MIN_EU_SIZE && n <= MAX_EU_SIZE;
}
const VINTED_HOST_RE = /(^|\.)vinted\.[a-z.]{2,6}$/i;
const SOCIAL_HOST_RE = /(^|\.)(instagram\.com|facebook\.com|fb\.com|m\.me|messenger\.com|tiktok\.com)$/i;

function str(v) {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

export function isHttpsUrl(value, hostRe) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && (!hostRe || hostRe.test(u.hostname));
  } catch {
    return false;
  }
}

// Közösségi elérhetőség: @felhasználónév vagy https-hivatkozás ismert oldalra
export function normalizeSocial(value) {
  const v = str(value);
  if (!v) return "";
  if (/^@?[a-z0-9._]{2,40}$/i.test(v)) return v.startsWith("@") ? v : `@${v}`;
  if (isHttpsUrl(v, SOCIAL_HOST_RE)) return v;
  return null; // érvénytelen
}

// ------------------------------------------------------------
// Új hirdetés ellenőrzése
// ------------------------------------------------------------
export function validateListing(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Hiányzó adatok." };

  const boot_id = Number(raw.boot_id);
  if (!Number.isInteger(boot_id) || boot_id <= 0) return { ok: false, error: "Válaszd ki a modellt." };

  const eu_size = str(raw.eu_size).replace(".", ",");
  if (!isEuSize(eu_size)) return { ok: false, error: "Érvénytelen méret (pl. 42 vagy 42,5)." };

  const condition_txt = str(raw.condition_txt);
  if (!CONDITIONS.includes(condition_txt)) return { ok: false, error: "Válaszd ki a cipő állapotát." };

  const price = Number(String(raw.price_huf ?? "").replace(/\s/g, ""));
  if (!Number.isInteger(price) || price < 1000 || price > 2000000) {
    return { ok: false, error: "Az ár 1 000 és 2 000 000 Ft között lehet." };
  }

  const description = str(raw.description);
  if (description.length < 20) return { ok: false, error: "Írj legalább 20 karakteres leírást a cipőről (állapot, hibák, miért adod el)." };
  if (description.length > 2000) return { ok: false, error: "A leírás legfeljebb 2000 karakter lehet." };

  const seller_name = str(raw.seller_name);
  if (seller_name.length < 2 || seller_name.length > 60) return { ok: false, error: "Add meg a neved (2–60 karakter)." };

  const location = str(raw.location);
  if (location.length > 80) return { ok: false, error: "A település legfeljebb 80 karakter lehet." };

  const contact_phone = str(raw.contact_phone);
  if (contact_phone && !PHONE_RE.test(contact_phone)) return { ok: false, error: "Érvénytelen telefonszám." };

  const contact_email = str(raw.contact_email);
  if (contact_email && (!EMAIL_RE.test(contact_email) || contact_email.length > 200)) {
    return { ok: false, error: "Érvénytelen e-mail cím." };
  }

  const contact_social = normalizeSocial(raw.contact_social);
  if (contact_social === null) {
    return { ok: false, error: "A közösségi elérhetőség @felhasználónév vagy Instagram-, Facebook-, Messenger- vagy TikTok-hivatkozás lehet." };
  }

  if (!contact_phone && !contact_email && !contact_social) {
    return { ok: false, error: "Adj meg legalább egy elérhetőséget (telefon, e-mail vagy közösségi média)." };
  }

  const preferred_contact = str(raw.preferred_contact) || (contact_phone ? "telefon" : contact_email ? "email" : "egyeb");
  if (!PREFERRED.includes(preferred_contact)) return { ok: false, error: "Érvénytelen kapcsolattartási mód." };
  const needs = { telefon: contact_phone, email: contact_email };
  if (preferred_contact in needs && !needs[preferred_contact]) {
    return { ok: false, error: "A preferált elérhetőséghez add meg az adatot is." };
  }
  if (["instagram", "facebook", "messenger", "tiktok"].includes(preferred_contact) && !contact_social) {
    return { ok: false, error: "A preferált közösségi elérhetőséghez add meg a felhasználóneved vagy a hivatkozást." };
  }

  const vinted_url = str(raw.vinted_url);
  if (vinted_url && !isHttpsUrl(vinted_url, VINTED_HOST_RE)) {
    return { ok: false, error: "A Vinted-hivatkozás https://www.vinted.hu/… formájú legyen." };
  }

  if (raw.consent !== true) {
    return { ok: false, error: "A feladáshoz el kell fogadnod, hogy az elérhetőségeidet a bejelentkezett felhasználók lássák." };
  }

  return {
    ok: true,
    data: {
      boot_id, eu_size, condition_txt, price_huf: price, description, seller_name,
      location: location || null,
      contact_phone: contact_phone || null,
      contact_email: contact_email || null,
      contact_social: contact_social || null,
      preferred_contact,
      vinted_url: vinted_url || null,
    },
  };
}

// ------------------------------------------------------------
// Képek
// ------------------------------------------------------------
// A tartalom első bájtjai alapján döntünk, nem a fejléc alapján.
export function sniffImageType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") {
    return "image/webp";
  }
  return null;
}

// Képtároló: R2-vödör (van head() metódusa) vagy KV-névtér.
export function imageStore(env) {
  const b = env?.IMAGES;
  if (!b) return null;
  if (typeof b.head === "function") {
    return {
      kind: "r2",
      put: (key, data, type) => b.put(key, data, { httpMetadata: { contentType: type } }),
      get: async (key) => {
        const o = await b.get(key);
        return o ? { body: o.body, type: o.httpMetadata?.contentType } : null;
      },
      delete: (key) => b.delete(key),
    };
  }
  return {
    kind: "kv",
    put: (key, data, type) => b.put(key, data, { metadata: { type } }),
    get: async (key) => {
      const { value, metadata } = await b.getWithMetadata(key, { type: "stream" });
      return value ? { body: value, type: metadata?.type } : null;
    },
    delete: (key) => b.delete(key),
  };
}

// Kép láthatósága: jóváhagyott (vagy eladott) hirdetésnél bárkinek,
// egyébként csak a feladónak és az adminnak.
export function canSeeListing(listing, user) {
  if (!listing) return false;
  if (listing.status === "approved" || listing.status === "sold") return true;
  return Boolean(user && (user.role === "admin" || user.id === listing.user_id));
}
