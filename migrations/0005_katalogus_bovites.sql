-- ============================================================
-- FootballHu - a demókatalógus bővítése
-- 0005_katalogus_bovites.sql
--
-- Az eredeti 12 cipő szinte mind Elite/Pro kategóriájú, füves
-- pályás (FG) modell volt. A BootsFinder kipróbálásához és a
-- felhasználói validációhoz belépő (Academy, Club) kategóriás,
-- műfüves, kispályás, termes és vegyes talajú modellek kellenek.
-- Az árak demóadatok, a 2026. októberi hazai listaárakhoz
-- igazítva.
-- ============================================================

INSERT INTO boots (id, line_id, slug, name, tagline, tier, surface, play_style,
                   weight_grams, width_fit, upper, studs, playstyle_txt, players_txt,
                   is_new, is_bestseller) VALUES
  -- Nike
  (13, 1, 'mercurial-vapor-academy-mg', 'Mercurial Vapor Academy MG',
   'Gyorsasági modell belépő áron, füvön és műfüvön is.', 'Academy', 'MG', 'speed',
   225, 'regular', 'Szintetikus felsőrész', 'Vegyes talajra tervezett stoplik',
   'Gyors játékosoknak, akik füves pályán és műfüvön is játszanak.', 'Amatőr szélsők és csatárok.', 0, 1),
  (14, 1, 'mercurial-vapor-club-tf', 'Mercurial Vapor Club TF',
   'Kispályás gyorsasági modell a legkedvezőbb áron.', 'Club', 'TF', 'speed',
   240, 'regular', 'Szintetikus felsőrész', 'Gumistoplis talp rövid szálú műfűre',
   'Kispályán játszó, gyors játékosoknak.', 'Hobbi játékosok, kezdők.', 0, 0),
  (15, 2, 'phantom-gx-academy-tf', 'Phantom GX Academy TF',
   'Labdakontroll kispályán, tartós kivitelben.', 'Academy', 'TF', 'control',
   245, 'wide', 'Tapadós bevonatú szintetikus felsőrész', 'Gumistoplis talp kispályára',
   'Technikás kispályás játékosoknak.', 'Irányító típusú amatőr játékosok.', 1, 0),
  (16, 3, 'tiempo-legend-academy-ag', 'Tiempo Legend Academy AG',
   'Kényelmes, klasszikus érzet műfüves pályára.', 'Academy', 'AG', 'classic',
   235, 'wide', 'Puha, bőrhatású szintetikus felsőrész', 'Műfűre optimalizált, rövidebb stoplik',
   'Akik a kényelmet és a stabil érzetet keresik műfüvön.', 'Védők, irányítók amatőr szinten.', 0, 0),
  (17, 3, 'tiempo-legend-club-ic', 'Tiempo Legend Club IC',
   'Teremcipő klasszikus kényelemmel.', 'Club', 'IC', 'classic',
   250, 'wide', 'Szintetikus felsőrész', 'Lapos, csúszásgátló gumitalp',
   'Teremben játszóknak, akik a kényelmet helyezik előtérbe.', 'Hobbi teremfocisták.', 0, 0),
  (18, 1, 'mercurial-vapor-pro-ag', 'Mercurial Vapor Pro AG',
   'Könnyű gyorsasági modell műfüves pályára.', 'Pro', 'AG', 'speed',
   205, 'narrow', 'Vékony szintetikus felsőrész', 'Műfűre tervezett, üreges stoplik',
   'Műfüvön játszó, sebességre építő játékosoknak.', 'Versenyző szélsők és csatárok.', 1, 0),

  -- Adidas
  (19, 4, 'predator-league-mg', 'Predator League MG',
   'Erő és kontroll vegyes talajra, elérhető áron.', 'Academy', 'MG', 'power',
   240, 'regular', 'Szintetikus felsőrész tapadós zónákkal', 'Vegyes talajra tervezett stoplik',
   'Akik erős lövésekre és párharcokra építenek.', 'Amatőr középpályások és védők.', 0, 1),
  (20, 4, 'predator-club-tf', 'Predator Club TF',
   'Kispályás modell erős lövésekhez.', 'Club', 'TF', 'power',
   255, 'wide', 'Szintetikus felsőrész', 'Gumistoplis talp',
   'Kispályán játszóknak, akik sokat lőnek kapura.', 'Hobbi játékosok.', 0, 0),
  (21, 5, 'x-crazyfast-league-fg', 'X Crazyfast League FG',
   'Gyorsasági modell füves pályára, belépő kategóriában.', 'Academy', 'FG', 'speed',
   215, 'narrow', 'Könnyű szintetikus felsőrész', 'FG stoplik gyors irányváltásokhoz',
   'Sprintekre építő játékosoknak.', 'Amatőr szélsők.', 0, 0),
  (22, 4, 'predator-elite-sg', 'Predator Elite SG',
   'Fémstoplis változat puha, csúszós talajra.', 'Elite', 'SG', 'power',
   225, 'regular', 'Gumipaneles felsőrész', 'Cserélhető fémstoplik',
   'Esős időben, puha pályán játszott mérkőzésekre.', 'Versenyszerűen játszó középpályások és védők.', 0, 0),
  (23, 6, 'copa-pure-league-tf', 'Copa Pure League TF',
   'Klasszikus érzet kispályára.', 'Academy', 'TF', 'classic',
   260, 'wide', 'Bőrhatású szintetikus felsőrész', 'Gumistoplis talp',
   'Akik kispályán is a puha labdaérzetet keresik.', 'Technikás amatőr játékosok.', 0, 0),
  (24, 6, 'copa-pure-league-in', 'Copa Pure League IN',
   'Teremcipő puha érzettel.', 'Academy', 'IC', 'classic',
   250, 'wide', 'Bőrhatású szintetikus felsőrész', 'Lapos teremtalp',
   'Teremben játszó, technikás játékosoknak.', 'Futsalosok, teremfocisták.', 1, 0),

  -- Puma
  (25, 7, 'ultra-match-mg', 'Ultra Match MG',
   'Gyorsasági modell vegyes talajra.', 'Academy', 'MG', 'speed',
   220, 'regular', 'Könnyű szintetikus felsőrész', 'Vegyes talajra tervezett stoplik',
   'Gyors játékosoknak, akik többféle pályán játszanak.', 'Amatőr szélsők és csatárok.', 0, 0),
  (26, 7, 'ultra-play-tt', 'Ultra Play TT',
   'Belépő szintű kispályás gyorsasági modell.', 'Club', 'TF', 'speed',
   245, 'regular', 'Szintetikus felsőrész', 'Gumistoplis talp',
   'Kezdő, gyors kispályás játékosoknak.', 'Hobbi játékosok, gyerekek.', 0, 0),
  (27, 8, 'future-pro-fg', 'Future Pro FG',
   'Kreatív játékhoz, rugalmas felsőrésszel.', 'Pro', 'FG', 'control',
   225, 'wide', 'Adaptív, kötött felsőrész', 'FG stoplik',
   'Technikás, cselező játékosoknak.', 'Versenyző középpályások.', 1, 0),
  (28, 8, 'future-match-tt', 'Future Match TT',
   'Labdakontroll kispályán.', 'Academy', 'TF', 'control',
   255, 'wide', 'Szintetikus kötött felsőrész', 'Gumistoplis talp',
   'Kispályán cselező játékosoknak.', 'Amatőr irányítók.', 0, 0),
  (29, 9, 'king-match-it', 'King Match IT',
   'Klasszikus teremcipő.', 'Academy', 'IC', 'classic',
   245, 'wide', 'Bőrhatású szintetikus felsőrész', 'Lapos teremtalp',
   'Teremben játszóknak, akik a kényelmet keresik.', 'Futsalosok.', 0, 0),
  (30, 9, 'king-pro-fg', 'King Pro FG',
   'Klasszikus bőrös érzet elérhetőbb áron.', 'Pro', 'FG', 'classic',
   230, 'wide', 'Bőrbetétes felsőrész', 'Kerek stoplik',
   'Akik versenyszinten is a klasszikus érzetet keresik.', 'Védők, irányítók.', 0, 0);

-- ---------- MÉRETEK ----------
-- Belépő kategóriák: 38–46, felső kategóriák: 40–45
-- (A D1 korlátozza a UNION-tagok számát, ezért rekurzív lekérdezés állítja elő a méretsort.)
INSERT INTO boot_sizes (boot_id, eu_size)
WITH RECURSIVE s(eu) AS (SELECT 38 UNION ALL SELECT eu + 1 FROM s WHERE eu < 46)
SELECT b.id, CAST(s.eu AS TEXT) FROM boots b, s
WHERE b.id BETWEEN 13 AND 30
  AND (b.tier IN ('Academy', 'Club') OR s.eu BETWEEN 40 AND 45);

-- ---------- AJÁNLATOK ----------
INSERT INTO offers (boot_id, partner_id, price_huf, is_sale, note) VALUES
  (13, 1, 36990, 0, 'Raktáron'),
  (13, 2, 38990, 0, 'Ingyenes szállítás'),
  (13, 4, 34990, 1, 'Akció – korlátozott ideig'),
  (14, 3, 21990, 0, 'A legkedvezőbb belépő modell'),
  (14, 1, 22990, 0, 'Raktáron'),
  (15, 1, 34990, 0, 'Raktáron'),
  (15, 2, 33990, 1, 'Akció'),
  (16, 5, 36990, 0, 'Raktáron'),
  (16, 1, 37990, 0, 'Gyors szállítás'),
  (17, 3, 19990, 0, 'Teremre'),
  (17, 5, 20990, 0, 'Raktáron'),
  (18, 4, 64990, 0, 'Műfüves kínálat'),
  (18, 2, 66990, 0, 'Raktáron'),
  (19, 2, 38990, 0, 'Raktáron'),
  (19, 1, 39990, 0, 'Ingyenes szállítás'),
  (19, 3, 36990, 1, 'Akció'),
  (20, 1, 22990, 0, 'Raktáron'),
  (20, 3, 23990, 0, 'Kispályára'),
  (21, 4, 37990, 0, 'Raktáron'),
  (21, 2, 38990, 0, 'Gyors szállítás'),
  (22, 1, 119990, 0, 'Fémstoplis'),
  (22, 5, 121990, 0, 'Raktáron'),
  (23, 5, 34990, 0, 'Raktáron'),
  (23, 2, 35990, 0, 'Kispályára'),
  (24, 3, 32990, 0, 'Teremre'),
  (24, 1, 33990, 0, 'Raktáron'),
  (25, 4, 32990, 0, 'Raktáron'),
  (25, 2, 31990, 1, 'Akció'),
  (26, 3, 18990, 0, 'A legkedvezőbb kispályás modell'),
  (26, 4, 19990, 0, 'Raktáron'),
  (27, 2, 62990, 0, 'Raktáron'),
  (27, 5, 64990, 0, 'Ingyenes szállítás'),
  (28, 1, 31990, 0, 'Raktáron'),
  (28, 3, 32990, 0, 'Kispályára'),
  (29, 5, 29990, 0, 'Teremre'),
  (29, 2, 30990, 0, 'Raktáron'),
  (30, 5, 59990, 0, 'Raktáron'),
  (30, 1, 61990, 0, 'Gyors szállítás');
