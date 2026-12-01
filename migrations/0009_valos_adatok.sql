-- ============================================================
-- FootballHu - áttérés valós webshopadatokra
-- 0009_valos_adatok.sql
--
-- A fejlesztés alatt öt kitalált partner (BootStore, PartnerSport,
-- CsukaShop, SpeedBoots, ClassicBoots) demóárai töltötték fel az
-- oldalt. A valós adatok betöltése előtt ezeket elrejtjük, de nem
-- töröljük: a tesztek és a szakdolgozati mérések (K3) továbbra is
-- használják őket a helyi adatbázisban.
--
-- A nyilvános lekérdezések csak az is_active = 1 partnerek
-- ajánlatait mutatják (worker/index.js).
-- ============================================================

-- Demópartner jelölése: a felületen külön látszik, és a tesztek
-- ezzel a jelzővel kapcsolják vissza a saját futásuk idejére.
ALTER TABLE partners ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;

-- Honnan származnak a partner árai (a jogi szövegekhez és az
-- adminfelülethez): feed = a webshop által küldött termékfeed,
-- public_pages = a nyilvános termékoldalakról gyűjtött adat,
-- manual = kézi rögzítés, demo = kitalált fejlesztési adat.
ALTER TABLE partners ADD COLUMN data_source TEXT NOT NULL DEFAULT 'manual'
  CHECK (data_source IN ('feed', 'public_pages', 'manual', 'demo'));

ALTER TABLE partners ADD COLUMN updated_at TEXT;

UPDATE partners
SET is_demo = 1, is_active = 0, data_source = 'demo', updated_at = datetime('now')
WHERE slug IN ('bootstore', 'partnersport', 'csukashop', 'speedboots', 'classicboots');

-- A demópartnerek forrásait az ütemezett futás se olvassa.
UPDATE partner_feeds SET is_active = 0
WHERE partner_id IN (SELECT id FROM partners WHERE is_demo = 1);

CREATE INDEX IF NOT EXISTS idx_partners_active ON partners(is_active);
