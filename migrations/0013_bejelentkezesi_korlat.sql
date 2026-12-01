-- Jelszópróbálgatás elleni korlát (H-12): a hibás bejelentkezési kísérletek
-- e-mail címenként. IP-címet nem tárolunk; a sorokat a sikeres bejelentkezés
-- és a napi takarítás (cron) törli.
CREATE TABLE IF NOT EXISTS login_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts (email, created_at);
