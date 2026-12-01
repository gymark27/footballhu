-- ============================================================
-- FootballHu - részletes használtcipő-hirdetések
-- 0008_hirdetesek_bovitese.sql
--
-- Eladó neve, elérhetőségek (telefon, e-mail, közösségi média),
-- preferált kapcsolatfelvételi csatorna, részletes leírás,
-- Vinted-hivatkozás és fényképek.
-- Az elérhetőségeket a szerver csak bejelentkezett
-- felhasználónak adja ki (lásd worker/listings-routes.js).
-- ============================================================

ALTER TABLE listings ADD COLUMN seller_name TEXT;
ALTER TABLE listings ADD COLUMN description TEXT;
ALTER TABLE listings ADD COLUMN contact_phone TEXT;
ALTER TABLE listings ADD COLUMN contact_email TEXT;
ALTER TABLE listings ADD COLUMN contact_social TEXT;
ALTER TABLE listings ADD COLUMN preferred_contact TEXT;
ALTER TABLE listings ADD COLUMN vinted_url TEXT;
ALTER TABLE listings ADD COLUMN updated_at TEXT;

-- Képek: a tárolóbeli kulcs a meglévő r2_key oszlopba kerül
-- (Cloudflare KV vagy R2 – a Worker a beállított kötés alapján dönt).
ALTER TABLE listing_images ADD COLUMN content_type TEXT;
ALTER TABLE listing_images ADD COLUMN bytes INTEGER;
ALTER TABLE listing_images ADD COLUMN created_at TEXT;

CREATE INDEX idx_listings_status_created ON listings(status, created_at);
CREATE INDEX idx_listing_images_listing  ON listing_images(listing_id, sort_order);
