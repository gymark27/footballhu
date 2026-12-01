// ============================================================
// Regisztrációs és bejelentkezési adatok ellenőrzése,
// jelszópróbálgatás elleni korlát
// worker/credentials.js
// ============================================================

// RFC 5321: egy e-mail cím legfeljebb 254 karakter
export const MAX_EMAIL = 254;
export const MIN_PASSWORD = 8;
// Felső korlát: a nagyon hosszú jelszó ne terhelje feleslegesen a szervert
export const MAX_PASSWORD = 128;
export const MIN_NAME = 2;
export const MAX_NAME = 60;

// Jelszópróbálgatás: ennyi hibás kísérlet után ennyi percre tiltjuk a fiókot
export const LOGIN_MAX_FAILS = 10;
export const LOGIN_WINDOW_MIN = 15;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Vezérlőkarakterek (sortörés, tabulátor, nullbájt stb.) a névben nem kellenek
const CONTROL_RE = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\ufeff]", "g");

export function normalizeEmail(raw) {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return null;
  return email;
}

export function checkPassword(raw) {
  if (typeof raw !== "string") return "A jelszó szöveg legyen.";
  if (raw.length < MIN_PASSWORD) return `A jelszó legalább ${MIN_PASSWORD} karakter legyen.`;
  if (raw.length > MAX_PASSWORD) return `A jelszó legfeljebb ${MAX_PASSWORD} karakter lehet.`;
  if (!raw.trim()) return "A jelszó nem állhat csak szóközökből.";
  return null;
}

export function normalizeName(raw) {
  if (typeof raw !== "string") return null;
  const name = raw.replace(CONTROL_RE, "").replace(/\s+/g, " ").trim();
  if (name.length < MIN_NAME || name.length > MAX_NAME) return null;
  return name;
}

// { ok, data } | { ok: false, error }
export function validateRegistration(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Érvénytelen kérés." };
  const { email, password, display_name } = body;
  if (!email || !password || !display_name) return { ok: false, error: "Minden mező kitöltése kötelező." };
  const e = normalizeEmail(email);
  if (!e) return { ok: false, error: "Érvénytelen e-mail cím." };
  const pwErr = checkPassword(password);
  if (pwErr) return { ok: false, error: pwErr };
  const name = normalizeName(display_name);
  if (!name) return { ok: false, error: `A név ${MIN_NAME}–${MAX_NAME} karakter legyen.` };
  return { ok: true, data: { email: e, password, display_name: name } };
}

export function validateLogin(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Érvénytelen kérés." };
  const { email, password } = body;
  if (!email || !password) return { ok: false, error: "Add meg az e-mail címet és a jelszót." };
  if (typeof email !== "string" || typeof password !== "string") return { ok: false, error: "Érvénytelen kérés." };
  if (email.length > MAX_EMAIL || password.length > MAX_PASSWORD) return { ok: false, error: "Hibás e-mail cím vagy jelszó." };
  return { ok: true, data: { email: email.trim().toLowerCase(), password } };
}

// ------------------------------------------------------------
// Jelszópróbálgatás elleni korlát (login_attempts tábla)
// Csak az e-mail címet és az időpontot tároljuk – IP-címet nem.
// A nem létező fiókra tett kísérlet is számít, így a válasz nem
// árulja el, hogy létezik-e a fiók.
// ------------------------------------------------------------
export async function loginBlocked(db, email) {
  const row = await db.prepare(`
    SELECT COUNT(*) AS n, MIN(created_at) AS first FROM login_attempts
    WHERE email = ? AND created_at > datetime('now', ?)
  `).bind(email, `-${LOGIN_WINDOW_MIN} minutes`).first();
  if ((row?.n ?? 0) < LOGIN_MAX_FAILS) return null;
  // Hátralévő idő a legrégebbi számított kísérlet kieséséig
  const first = row.first ? Date.parse(row.first.replace(" ", "T") + "Z") : Date.now();
  const retry = Math.max(60, Math.ceil((first + LOGIN_WINDOW_MIN * 60_000 - Date.now()) / 1000));
  return { retryAfter: retry };
}

export function recordFailedLogin(db, email) {
  return db.prepare("INSERT INTO login_attempts (email) VALUES (?)").bind(email).run();
}

export function clearFailedLogins(db, email) {
  return db.prepare("DELETE FROM login_attempts WHERE email = ?").bind(email).run();
}
