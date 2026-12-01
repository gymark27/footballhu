# Cipőprofilok a BootsFinderhez (2026. 11. 08.)

A BootsFinder pontszámának 55%-a a modellek három jellemzőjén múlik:
- **játékstílus** – 25%;
- **szabás**, azaz lábfej-szélesség – 20%;
- **tömeg** – 10%.

Ezek eddig a 30 demócipőből öröklődtek a valós modellekre; a szabás és a tömeg demóadat volt. Most almodellenként, forrással alátámasztott szabályokból jönnek (`worker/feed/profiles.js`).

## Elvek

1. **Csak forrással alátámasztott érték** kerül a modellre. Ahol nincs megbízható adat, az érték üres, és a BootsFinder az adott szempontot semlegesnek veszi. Rossz adatnál ez jobb.
2. **A stílus és a szabás almodellenként azonos minden kategóriában** (Elite, Pro, Academy, Club), mert a kategóriák közös formát és koncepciót használnak, csak az anyag és a talp más. *Ez feltételezés: a források a csúcsmodelleket írják le.*
3. **Tömeget a források csak a csúcsmodellekhez adnak**, és az generációnként is változik. Ezért tömeg csak a megnevezett generáció csúcsmodelljénél van, a többinél üres.
4. Az első illeszkedő szabály érvényes; a szűkebb almodell (pl. Superfly) a tágabb (Mercurial) előtt áll.
5. Minden modell `profile_source` mezőjében ott a szabály azonosítója:
   - `nincs`: nincs adat;
   - `kezi`: kézzel megadott érték, ezt a szabályok nem írják felül.

## Futtatás

- **Admin → Import → „Cipőjellemzők (BootsFinder)”:** az *Előnézet* megmutatja, mi változna; a *Cipőjellemzők frissítése* ráírja.
- Az **Automatikus rendezés** a végén magától is lefuttatja, így az új modellek is megkapják.
- Végpontok: `GET /api/admin/catalog/profiles`, `POST /api/admin/catalog/apply-profiles`. Lapozva, 150 modellenként; egy kérés egy SELECT és egy batch. Csak a változott sorokat írja.
- Migráció: `0014_cipoprofilok.sql`.

## Szabálytábla

| Szabály | Márka | Almodell | Játékstílus | Szabás | Tömeg (forrással) | Indoklás | Forrás |
|---|---|---|---|---|---|---|---|
| nike-superfly | Nike | Mercurial Superfly | gyorsaság | keskeny | 195 g – Superfly 10 Elite (S1) | Szélsők, csatárok; standard–keskeny láb („suits players with standard to narrow feet”). | S1 |
| nike-vapor | Nike | Mercurial Vapor (és a többi Mercurial) | gyorsaság | keskeny | 185 g – Vapor 16 Elite (S1) | Szélsők, csatárok; a lábfejen a Superflyjal azonos szabás („standard to narrow”). | S1, S7 |
| nike-phantom-6 | Nike | Phantom 6 | kontroll | normál | 205 g – Phantom 6 Elite (S1) | Csatárok, támadó középpályások, befejezők; „true to size, medium forefoot”. | S1 |
| nike-phantom-gx | Nike | Phantom GX, GX 2 | kontroll | széles | – | Kreatív, irányító játékosok; „a great option for those with wider feet” (GX 2). | S3, S7 |
| nike-phantom | Nike | Phantom egyéb (pl. Luna) | kontroll | – (nincs adat) | – | Phantom-család (pl. Luna): kontrollra tervezett; a szabásra nincs megbízható forrás. | S1, S3 |
| nike-tiempo | Nike | Tiempo Legend | klasszikus | normál | – | Védők, középpályások; „slightly wider forefoot than the Nike Mercurial line”. | S1, S7 |
| adidas-f50 | Adidas | F50 | gyorsaság | keskeny | 130 g – F50 Hyperfast Evo (S2); 185 g – F50 Messi Elite (S1) | Gyorsasági cipő; „very tight”, „aggressive fit may not suit every player”. | S1, S2 |
| adidas-x | Adidas | X (Crazyfast, Speedportal, Speedflow) | gyorsaság | normál | – | Gyorsasági cipő, de „fit a little wider than conventional speed boots”. | S4 |
| adidas-predator | Adidas | Predator (minden generáció) | kontroll | normál | 210 g – Predator Elite, 2024 utáni generáció (S1) | Irányító középpályások, kontrollra; „runs narrower than the adidas Copa line”. | S1, S2, S7 |
| adidas-copa | Adidas | Copa (Pure, Icon, Mundial, Gloro…) | klasszikus | széles | 225 g – Copa Icon 2 (S1) | Bőr felsőrész, érintésre; „accommodates wider feet” (Copa Icon 2, Copa Pure IV), „generous through the midfoot” (Copa Pure 3). | S1, S2, S7 |
| puma-ultra | Puma | Ultra | gyorsaság | keskeny | 170 g – Ultra 6 Ultimate (S1) | Csatárok, szélsők, a tömeg a fő szempont; „narrow midfoot”. | S1, S7 |
| puma-future | Puma | Future | kontroll | normál | 255 g – Future 8 Ultimate (S6) | Labdavezetés, cselezés, kreatív játék; „true to size with decent forefoot room”. | S1, S6 |
| puma-king | Puma | King | kontroll | – (nincs adat) | – | „Best suited for a modern playmaker”; a szélességről a forrás ellentmondásos, ezért üres. | S5 |

## Források

- **S1** – Unisport: Best Football Boots for 2026 – Top 14 models ranked. https://www.unisportstore.com/guides/best-football-boots-for-2026-top-14-models-ranked (letöltve: 2026. 11. 08.)
- **S2** – Unisport: Top 10 Best adidas Football Boots 2026. https://www.unisportstore.com/guides/top-10-best-adidas-football-boots-2026/ (letöltve: 2026. 11. 08.)
- **S3** – FourFourTwo: Nike Phantom GX 2 Elite review. https://fourfourtwo.com/reviews/nike-phantom-gx-2-elite-review-an-improvement-on-the-best-football-boot-of-2023 (letöltve: 2026. 11. 08.)
- **S4** – FourFourTwo: Adidas X Crazyfast+ review. https://www.fourfourtwo.com/reviews/adidas-x-crazyfast-review-a-super-lightweight-speed-boot-offering-a-barefoot-sensation (letöltve: 2026. 11. 08.)
- **S5** – FourFourTwo: Puma King Ultimate review. https://fourfourtwo.com/reviews/puma-king-ultimate-review-is-this-reimagining-of-a-cult-classic-worth-the-upgrade (letöltve: 2026. 11. 08.)
- **S6** – Unisport: Puma Future 8 Ultimate FG termékoldal. https://www.unisportstore.com/football-boots/future-8-ultimate-launch-fg-puma-white-puma-black-lime-squeeze-green-glare/358430/ (letöltve: 2026. 11. 08.)
- **S7** – Just Football Gear: Best Football Boots 2026 – Every Budget, Every Position. https://justfootballgear.com/guides/best-football-boots-2026 (letöltve: 2026. 11. 08.)

## Ismert korlátok (a dolgozatba)

- A források kereskedői útmutatók és szaklapok tesztjei (Unisport, FourFourTwo, Just Football Gear), nem gyártói műszaki adatlapok. A gyártók szabás- és tömegadatot ritkán közölnek.
- A tömeg a források szerint jellemzően UK 9-es (EU 43) méretre vonatkozik.
- A Phantom Luna és a Puma King szabására nem találtam egybehangzó forrást, ezért ezeknél üres.
- A 2026-os új generációkra (Mercurial Vapor 17, Superfly 11) még nincs tömegadat; a stílusuk és a szabásuk a családé.
- Ismeretlen modellcsalád (pl. Nike Premier, Puma Attacanto) adat nélkül marad. Ha a webshopadatok között ilyen gyakori, új szabály vehető fel.
