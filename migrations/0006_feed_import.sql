-- ============================================================
-- FootballHu - termékfeed-importáló
-- 0006_feed_import.sql
--
-- F-28  XML és CSV termékfeed beolvasása
-- F-29  ütemezett feldolgozás
-- F-30  attribútumok kinyerése a terméknévből
-- F-31  párosítás GTIN, illetve normalizált kulcs alapján
-- F-32  árelőzmény: csak a megváltozott ár kerül új sorba
-- F-33  az importálás naplózása
-- ============================================================

-- ---------- Forrásbeállítások ----------
-- Egy partnernek több forrása is lehet (például Google Shopping-feed
-- és néhány termékoldal), ezért külön táblában vannak.
CREATE TABLE partner_feeds (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id     INTEGER NOT NULL,
  label          TEXT    NOT NULL,
  kind           TEXT    NOT NULL CHECK (kind IN ('google_xml','arukereso_xml','csv','product_pages','auto')),
  url            TEXT,                     -- feed címe (product_pages esetén üres)
  settings_json  TEXT    NOT NULL DEFAULT '{}', -- oszlopmegfeleltetés, oldalcímek, szűrők
  is_active      INTEGER NOT NULL DEFAULT 1,
  last_run_at    TEXT,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (partner_id) REFERENCES partners(id) ON DELETE CASCADE
);
CREATE INDEX idx_partner_feeds_partner ON partner_feeds(partner_id);

-- ---------- Futásnapló (F-33) ----------
CREATE TABLE import_runs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id       INTEGER NOT NULL,
  feed_id          INTEGER,                -- kézi feltöltésnél üres
  trigger_type     TEXT    NOT NULL CHECK (trigger_type IN ('cron','manual','upload')),
  source_kind      TEXT,
  status           TEXT    NOT NULL DEFAULT 'running'
                   CHECK (status IN ('running','ok','partial','error')),
  started_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  finished_at      TEXT,
  duration_ms      INTEGER,
  rows_total       INTEGER NOT NULL DEFAULT 0,
  rows_skipped     INTEGER NOT NULL DEFAULT 0,  -- nem futballcipő, gyerekméret, hibás sor
  rows_matched     INTEGER NOT NULL DEFAULT 0,
  rows_review      INTEGER NOT NULL DEFAULT 0,
  rows_unmatched   INTEGER NOT NULL DEFAULT 0,
  offers_new       INTEGER NOT NULL DEFAULT 0,
  offers_changed   INTEGER NOT NULL DEFAULT 0,
  offers_unchanged INTEGER NOT NULL DEFAULT 0,
  offers_closed    INTEGER NOT NULL DEFAULT 0,
  messages_json    TEXT    NOT NULL DEFAULT '[]',   -- figyelmeztetések, hibák (legfeljebb 50)
  FOREIGN KEY (partner_id) REFERENCES partners(id) ON DELETE CASCADE,
  FOREIGN KEY (feed_id)    REFERENCES partner_feeds(id) ON DELETE SET NULL
);
CREATE INDEX idx_import_runs_partner ON import_runs(partner_id, started_at);

-- ---------- Feedtételek és kézi ellenőrzési sor ----------
-- Minden partnernél egy sor tartozik egy feedbeli tételhez (méret-
-- és színváltozat). A párosítás eredménye itt marad meg, így a kézi
-- döntés a következő importnál is érvényes.
CREATE TABLE feed_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id       INTEGER NOT NULL,
  external_id      TEXT    NOT NULL,
  title            TEXT    NOT NULL,
  gtin             TEXT,
  price_huf        INTEGER,
  sale_price_huf   INTEGER,
  in_stock         INTEGER NOT NULL DEFAULT 1,
  product_url      TEXT,
  eu_size          TEXT,
  colors           TEXT,                   -- vesszővel elválasztva, egységes magyar nevekkel
  attrs_json       TEXT    NOT NULL DEFAULT '{}',  -- a névből kinyert attribútumok
  match_status     TEXT    NOT NULL DEFAULT 'unmatched'
                   CHECK (match_status IN ('matched','review','unmatched','skipped','ignored')),
  match_method     TEXT    CHECK (match_method IN ('gtin','key','similarity','manual')),
  match_score      REAL,
  boot_id          INTEGER,
  suggestions_json TEXT    NOT NULL DEFAULT '[]',
  skip_reason      TEXT,
  last_run_id      INTEGER,
  first_seen_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (partner_id) REFERENCES partners(id) ON DELETE CASCADE,
  FOREIGN KEY (boot_id)    REFERENCES boots(id)    ON DELETE SET NULL,
  UNIQUE (partner_id, external_id)
);
CREATE INDEX idx_feed_items_status ON feed_items(match_status, partner_id);
CREATE INDEX idx_feed_items_boot   ON feed_items(boot_id);

-- ---------- Ismert vonalkódok (F-31) ----------
-- Ha egy tételt név alapján vagy kézzel párosítottunk, és van
-- vonalkódja, azt megjegyezzük: a következő alkalommal (bármelyik
-- partnernél) a vonalkód alapján azonnal párosítható.
CREATE TABLE boot_gtins (
  gtin        TEXT    PRIMARY KEY,
  boot_id     INTEGER NOT NULL,
  source      TEXT    NOT NULL CHECK (source IN ('feed','manual')),
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (boot_id) REFERENCES boots(id) ON DELETE CASCADE
);

-- ---------- Ajánlatok kiegészítése ----------
ALTER TABLE offers ADD COLUMN sizes TEXT;            -- elérhető EU-méretek, vesszővel elválasztva
ALTER TABLE offers ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'; -- manual | feed
CREATE INDEX idx_offers_partner ON offers(partner_id, is_current);

-- ---------- Demófeedek a három első partnerhez ----------
-- Valódi feedcím a partner hozzájárulása után kerülhet ide; addig a
-- kézi feltöltés (admin felület) használható.
INSERT INTO partner_feeds (partner_id, label, kind, url) VALUES
  (1, 'BootStore – Google Shopping-feed', 'google_xml', NULL),
  (2, 'PartnerSport – Árukereső-feed',   'arukereso_xml', NULL),
  (3, 'CsukaShop – CSV-export',          'csv', NULL);
