-- ============================================================
-- FootballHu - a gyűjtött webshopok felvétele
-- 0010_valos_webshopok.sql
--
-- A slug megegyezik a scripts/boltok.json "kulcs" mezőjével és a
-- gyűjtő CSV-jének fájlnevével (adatok/<slug>.csv), így az admin-
-- felületen több fájl egyszerre feltölthető. Az adatforrás
-- „public_pages”: a webshop nyilvános termékoldalairól gyűjtve
-- (lásd docs/ADATGYUJTES.md). Elrejteni az adminfelületen lehet.
-- A webcímeket 2026. 11. 06-án ellenőriztük.
-- ============================================================

INSERT OR IGNORE INTO partners (slug, name, website_url, feed_format, is_active, is_demo, data_source, updated_at) VALUES
  ('sportano',        'Sportano',             'https://sportano.hu',            'manual', 1, 0, 'public_pages', datetime('now')),
  ('unisport',        'Unisport',             'https://www.unisportstore.hu',   'manual', 1, 0, 'public_pages', datetime('now')),
  ('keepersport',     'Keepersport',          'https://www.keepersport.hu',     'manual', 1, 0, 'public_pages', datetime('now')),
  ('raktarsportbolt', 'Raktársportbolt',      'https://raktarsportbolt.hu',     'manual', 1, 0, 'public_pages', datetime('now')),
  ('kiralysportbolt', 'KirálySportBolt',      'https://kiralysportbolt.hu',     'manual', 1, 0, 'public_pages', datetime('now')),
  ('focicipobolt',    'Focicipőbolt',         'https://focicipobolt.hu',        'manual', 1, 0, 'public_pages', datetime('now')),
  ('futballcipo',     'Futballcipo.hu',       'https://futballcipo.hu',         'manual', 1, 0, 'public_pages', datetime('now')),
  ('11teamsports',    '11teamsports',         'https://www.11teamsports.hu',    'manual', 1, 0, 'public_pages', datetime('now')),
  ('szizosport',      'Szizo Sport',          'https://szizosport.hu',          'manual', 1, 0, 'public_pages', datetime('now')),
  ('focivilag',       'Focivilág',            'https://focivilag.hu',           'manual', 1, 0, 'public_pages', datetime('now'));
