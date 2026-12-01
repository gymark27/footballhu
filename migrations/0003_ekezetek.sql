-- ============================================================
-- FootballHu - ékezetes szövegek javítása
-- 0003_ekezetek.sql
--
-- A 0002-es seed ékezet nélkül töltötte fel a szövegeket.
-- Ez a migráció UPDATE-tel javítja őket, az adatokhoz (árak,
-- kapcsolatok, azonosítók) nem nyúl.
-- ============================================================

-- ---------- Modellcsaládok ----------
UPDATE model_lines SET description = 'A sebesség szimbóluma: vékony felsőrész, robbanékony indulások.' WHERE id = 1;
UPDATE model_lines SET description = 'Precíziós irányítás, puhább felsőrész technikás játékhoz.' WHERE id = 2;
UPDATE model_lines SET description = 'Kényelmes, bőr felsőrészű modell stabilitással és kontrollal.' WHERE id = 3;
UPDATE model_lines SET description = 'Erős lövésekhez és kontrollhoz tervezett modell.' WHERE id = 4;
UPDATE model_lines SET description = 'Sebességorientált cipő könnyű felsőrésszel.' WHERE id = 5;
UPDATE model_lines SET description = 'Klasszikus bőr felsőrész, maximális érzet a labdával.' WHERE id = 6;
UPDATE model_lines SET description = 'Könnyű speed cipő, agresszív talpkialakítással.' WHERE id = 7;
UPDATE model_lines SET description = 'Rugalmas felsőrész, kiváló illeszkedés kreatív játékosoknak.' WHERE id = 8;
UPDATE model_lines SET description = 'Modernizált klasszikus, tiszta labdaérzet és komfort.' WHERE id = 9;

-- ---------- Cipők ----------
UPDATE boots SET
  tagline = 'Irányítóknak, technikás játékhoz.',
  upper = 'Gripknit felsőrész, nagy érintési felület',
  studs = 'Kombinált stoplik – tapadás és fordulékonyság',
  playstyle_txt = 'Középpályásoknak, irányítóknak, akik sokat passzolnak.',
  players_txt = 'De Bruyne, Gavi típusú játékosok profiljához áll közel.'
WHERE id = 1;

UPDATE boots SET
  tagline = 'Szélsőknek, akik sebességből élnek.',
  upper = 'Engineered mesh + NikeSkin bevonat',
  studs = 'Pengés és kerek stoplik sprinthez optimalizálva',
  playstyle_txt = 'Akik sebességből verik meg a védelmet.',
  players_txt = 'Mbappé, Vinícius Jr. típusú játékosok stílusához hasonló.'
WHERE id = 2;

UPDATE boots SET
  tagline = 'Klasszikus bőrös érzés, modern technikával.',
  upper = 'Prémium bőr + modern belső szerkezet',
  studs = 'Kerek stoplik – stabilitás és komfort',
  playstyle_txt = 'Akiknek a stabilitás és a kiszámítható érintés a legfontosabb.',
  players_txt = 'Klasszikus, nyugodt stílusú védők, mélységi irányítók.'
WHERE id = 3;

UPDATE boots SET
  tagline = 'Műfűre optimalizált, könnyű kontroll.',
  upper = 'Műszálas felsőrész tapadós zónákkal',
  studs = 'Kontrollra és forgékonyságra hangolva',
  playstyle_txt = 'Akiknek fontos, hogy a labda jól üljön a lábon.',
  players_txt = 'Irányító középpályások, technikás támadók.'
WHERE id = 4;

UPDATE boots SET
  tagline = 'Kontrollra hangolva irányítóknak és lövőspecialistáknak.',
  upper = 'Gumipaneles felsőrész (HybridTouch)',
  studs = 'FG stoplik – stabil támasz lövésnél',
  playstyle_txt = 'Akik pontos hosszú passzokat és erős lövéseket keresnek.',
  players_txt = 'Bellingham, Alexander-Arnold típusú játékosok.'
WHERE id = 5;

UPDATE boots SET
  tagline = 'Tapadás és erő, elérhetőbb áron.',
  upper = 'Szintetikus felsőrész texturált zónákkal',
  studs = 'FG stoplik',
  playstyle_txt = 'Félprofi és hobbijátékosoknak, akik kontrollt keresnek.',
  players_txt = 'Amatőr szinten népszerű választás.'
WHERE id = 6;

UPDATE boots SET
  tagline = 'Extrém könnyű speed csuka szélsőknek, csatároknak.',
  upper = 'Aerocage + ultrakönnyű felsőrész',
  studs = 'Sprinthez tervezett stoplikiosztás',
  playstyle_txt = 'Robbanékony indulásokhoz, egy az egy elleni helyzetekhez.',
  players_txt = 'Gyors szélsők, mélységbe futó csatárok.'
WHERE id = 7;

UPDATE boots SET
  tagline = 'Puha bőrös érzet, klasszikus kontroll.',
  upper = 'Puha bőr felsőrész',
  studs = 'Kerek stoplik – komfort és stabilitás',
  playstyle_txt = 'Akik a maximális labdaérzetet keresik.',
  players_txt = 'Technikás középpályások, klasszikus védők.'
WHERE id = 8;

UPDATE boots SET
  tagline = 'Villámgyors speed csuka a széleken futóknak.',
  upper = 'ULTRAWEAVE felsőrész',
  studs = 'SPEEDUNIT talp sprinthez',
  playstyle_txt = 'Tiszta sebesség – szélsőknek és mélységbe futóknak.',
  players_txt = 'Gyors szélsők, kontratámadásokra építő csapatok játékosai.'
WHERE id = 9;

UPDATE boots SET
  tagline = 'Könnyű, agresszív talpmintával – elérhetőbb áron.',
  upper = 'Szintetikus könnyű felsőrész',
  studs = 'FG stoplik gyors irányváltásokhoz',
  playstyle_txt = 'Hobbi- és félprofi szinten sebességet kereső játékosoknak.',
  players_txt = 'Amatőr szélsők, gyors középpályások.'
WHERE id = 10;

UPDATE boots SET
  tagline = 'Rugalmas felsőrész, fűzőmentes érzet – technikás játékosoknak.',
  upper = 'FUZIONFIT+ adaptív felsőrész',
  studs = 'DYNAMIC MOTION SYSTEM talp',
  playstyle_txt = 'Kreatív játékosoknak, akik sokat cseleznek.',
  players_txt = 'Neymar, Griezmann típusú játékosok stílusa.'
WHERE id = 11;

UPDATE boots SET
  tagline = 'Modernizált klasszikus – tiszta labdaérzet és komfort.',
  upper = 'Prémium K-bőr felsőrész',
  studs = 'Kerek stoplik',
  playstyle_txt = 'Akik a klasszikus bőrös érzést keresik modern talppal.',
  players_txt = 'Klasszikus irányítók, védők.'
WHERE id = 12;

-- ---------- Ajánlatok megjegyzései ----------
UPDATE offers SET note = 'Legjobb ár, gyors szállítás'      WHERE note = 'Legjobb ar, gyors szallitas';
UPDATE offers SET note = 'Legtöbb eladás'                   WHERE note = 'Legtobb eladas';
UPDATE offers SET note = 'Új modell a kínálatban'           WHERE note = 'Uj modell a kinalatban';
UPDATE offers SET note = 'Jelenleg a legolcsóbb'            WHERE note = 'Jelenleg a legolcsobb';
UPDATE offers SET note = 'Gyorsszállítási vonal'            WHERE note = 'Fast-shipping vonal';
UPDATE offers SET note = 'Akció – kb. −10 000 Ft'           WHERE note = 'Akcio - kb. -10 000 Ft';
UPDATE offers SET note = 'Stabil, megbízható ár'            WHERE note = 'Stabil, megbizhato ar';
UPDATE offers SET note = 'Új verzió érkezett'               WHERE note = 'Uj verzio erkezett';
UPDATE offers SET note = 'AG-re a legjobb ár'               WHERE note = 'AG-re a legjobb ar';
UPDATE offers SET note = 'Népszerű a műfüves pályákon'      WHERE note = 'Nepszeru a mufuves palyakon';
UPDATE offers SET note = 'AG akció – limitált ideig'        WHERE note = 'AG akcio - limitalt ideig';
UPDATE offers SET note = 'Jó ár-érték arány'                WHERE note = 'Jo ar-ertek arany';
UPDATE offers SET note = 'Új modell, friss készlet'         WHERE note = 'Uj modell, friss keszlet';
UPDATE offers SET note = 'Leggyorsabb szállítás'            WHERE note = 'Leggyorsabb szallitas';
UPDATE offers SET note = 'Népszerű választás'               WHERE note = 'Nepszeru valasztas';
UPDATE offers SET note = 'Akció – kb. −5 000 Ft'            WHERE note = 'Akcio - kb. -5 000 Ft';
UPDATE offers SET note = 'Klasszikus vonal kedvező áron'    WHERE note = 'Klasszikus vonal kedvezo aron';
UPDATE offers SET note = 'Új széria érkezett'               WHERE note = 'Uj szeria erkezett';
UPDATE offers SET note = 'Akciós ár'                        WHERE note = 'Akcios ar';
UPDATE offers SET note = 'Friss készlet'                    WHERE note = 'Friss keszlet';
UPDATE offers SET note = 'Stabil ár'                        WHERE note = 'Stabil ar';

-- ---------- Közösségi posztok ----------
UPDATE posts SET
  title = 'Art of Predator – első videó kint',
  body = 'Megérkezett az első rövid videó a Predatorról. Nézd meg, hogyan dolgozik a cipő éles szituációkban.',
  cta_label = 'Videó megnyitása TikTokon',
  tags = '#Predator,#control,#újvideó'
WHERE id = 1;

UPDATE posts SET
  title = 'Mercurial fókuszban – készül a következő anyag',
  body = 'Úton a következő Mercurial-videó, közben gyűjtjük a tapasztalatokat különböző pályatípusokról.',
  cta_label = 'Kövesd TikTokon',
  tags = '#Mercurial,#speed,#következő'
WHERE id = 2;

UPDATE posts SET
  title = 'Közösségi teszt – melyik pályára viszed először az új csukát?',
  body = 'Hamarosan érkezik egy szavazás: műfű, füves pálya vagy ketrec? Figyeld a sztorikat.',
  cta_label = 'Szavazz majd a sztoriban',
  tags = '#poll,#community,#boots'
WHERE id = 3;
