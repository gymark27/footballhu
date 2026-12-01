-- Cipőprofilok (BootsFinder): melyik forrásolt szabályból kapta a modell a
-- játékstílust, a szabást és a tömeget (worker/feed/profiles.js).
-- "nincs" = nincs megbízható adat (az értékek üresek, a pontozás semleges);
-- "kezi" = kézzel megadott érték, a szabályok nem írják felül.
ALTER TABLE boots ADD COLUMN profile_source TEXT;
