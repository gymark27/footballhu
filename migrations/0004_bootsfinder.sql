-- ============================================================
-- FootballHu - BootsFinder kiegészítések
-- 0004_bootsfinder.sql
--
-- token:   véletlen azonosító; csak az értékelheti a kitöltést,
--          aki megkapta (a sorszám kitalálható lenne)
-- comment: a felhasználói validáció szöveges visszajelzése
-- ============================================================

ALTER TABLE finder_sessions ADD COLUMN token TEXT;
ALTER TABLE finder_sessions ADD COLUMN comment TEXT;

CREATE INDEX IF NOT EXISTS idx_finder_sessions_user ON finder_sessions(user_id);
