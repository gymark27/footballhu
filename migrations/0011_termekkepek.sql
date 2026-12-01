-- ============================================================
-- FootballHu - termékképek a zárt bemutatóhoz
-- 0011_termekkepek.sql
--
-- A webshop termékoldalán szereplő kép CÍMÉT tároljuk (a képet nem
-- töltjük le). Modellenként egy kép jelenik meg, a webshop szerveréről,
-- forrásmegjelöléssel, és csak ha a SHOW_SHOP_IMAGES kapcsoló be van
-- kapcsolva (wrangler.toml [vars]). Nyilvános indulás előtt a webshop
-- engedélye kell, vagy a kapcsolót ki kell kapcsolni.
-- ============================================================

ALTER TABLE feed_items ADD COLUMN image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_feed_items_boot ON feed_items(boot_id, match_status);
