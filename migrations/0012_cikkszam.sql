-- ============================================================
-- FootballHu - gyártói cikkszám a feedtételeken
-- 0012_cikkszam.sql
--
-- A gyártó cikkszáma (Nike DJ4978-760, Adidas IF9464, Puma 107563-01)
-- azonosítja a színváltozatot: ugyanaz a kód két webshopban ugyanaz a
-- termék ugyanabban a színben. A modelloldal színváltozatai és az
-- automatikus rendezés is ebből dolgozik.
-- ============================================================

ALTER TABLE feed_items ADD COLUMN mfr_code TEXT;

CREATE INDEX IF NOT EXISTS idx_feed_items_mfr ON feed_items(mfr_code);
