-- ============================================================
-- FootballHu - partnerhivatkozások kattintásnaplója (F-35)
-- 0007_kattintasok.sql
--
-- Adattakarékos: sem IP-címet, sem böngészőazonosítót, sem
-- felhasználót nem tárolunk, csak azt, hogy melyik ajánlatra,
-- honnan (melyik oldalról) és mikor kattintottak.
-- ============================================================

CREATE TABLE offer_clicks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id    INTEGER,
  boot_id     INTEGER NOT NULL,
  partner_id  INTEGER NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'egyeb',
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (offer_id)   REFERENCES offers(id)   ON DELETE SET NULL,
  FOREIGN KEY (boot_id)    REFERENCES boots(id)    ON DELETE CASCADE,
  FOREIGN KEY (partner_id) REFERENCES partners(id) ON DELETE CASCADE
);

CREATE INDEX idx_offer_clicks_partner ON offer_clicks(partner_id, created_at);
CREATE INDEX idx_offer_clicks_boot    ON offer_clicks(boot_id, created_at);
