# Terheléses teszt és skálázhatóság (2026. 11. 08.)

Futtatás: `scripts\terheles.bat`. Ez mesterséges adatot tölt a helyi adatbázisba, elindítja a helyi szervert, lefuttatja a mérést, a végén pedig törli az adatot.
Szkriptek: `tests/terheles-adat.mjs`, `tests/terheles.mjs`.
Eredmények: `tests/terheles-eredmenyek-gyorsitotar-nelkul.json` és `tests/terheles-eredmenyek-gyorsitotarral.json`.

## Módszer

- **Adat:** a valós gyűjtéssel (2026. 11. 08.) azonos méretű mesterséges adathalmaz. Determinisztikus véletlennel készül, így a mérés megismételhető.

  | Elem | Mennyiség |
  |---|---|
  | Webshop | 10 |
  | Modell (a listában 679 látszik) | 710 |
  | Webshoptétel (párosítva, képpel) | 4829 |
  | Aktuális ajánlat | 3252 |
  | Ajánlat összesen (árelőzménnyel) | 9678 |

  A valós adat helyett azért mesterséges, mert a webshopadat nem adható ki, és így a mérés bárhol megismételhető.
- **Forgatókönyv:** minden virtuális felhasználó egy látogatót utánoz. Két kérés között 0–200 ms szünetet tart, ezért egy virtuális felhasználó kb. 8 kérést küld másodpercenként. A kérések megoszlása:

  | Kérés | Arány |
  |---|---|
  | Teljes modellista | 30% |
  | Termékoldal | 25% |
  | Szűrt lista | 15% |
  | Ártörténet | 8% |
  | Márkák | 7% |
  | Méretszűrő | 5% |
  | Népszerű / Újdonság / Akció fül | 5% |
  | BootsFinder (szabályalapú mód, hogy a külső MI-szolgáltató ne torzítson és ne kerüljön pénzbe) | 5% |
- **Lépcsők:** 1, 5, 10, 25, 50 és 100 párhuzamos felhasználó, lépcsőnként 30 másodperc.
- **Környezet:** helyi `wrangler dev` (workerd + helyi D1/SQLite), 2 processzormagos felhőgép. A terhelést generáló program ugyanazon a gépen fut. Ez a legrosszabb eset: egy folyamat, egy adatbázisfájl, megosztott processzor. Az éles Cloudflare-hálózat kéréseket párhuzamosan, sok példányban szolgál ki, ezért az abszolút számok ott jobbak. A mérés a szűk keresztmetszetet és a változtatás hatását mutatja.

## Eredmény

Hibaarány: **0%** minden lépcsőben, mindkét változatban (több mint 33 000 kérés).

**1. Gyorsítótár nélkül**

| Párhuzamos felhasználó | Kérés | Kérés/mp | Medián (ms) | p95 (ms) | p99 (ms) |
|---|---|---|---|---|---|
| 1 | 247 | 8,2 | 20,1 | 35,6 | 41,9 |
| 5 | 1185 | 39,4 | 23,1 | 60,5 | 85,4 |
| 10 | 1965 | 65,1 | 46,7 | 127,6 | 169,5 |
| 25 | 2691 | 88,9 | 170,9 | 326,5 | 404,3 |
| 50 | 2965 | 97,3 | 404,0 | 624,6 | 693,0 |
| 100 | 3092 | 100,7 | 896,1 | 1202,1 | 1282,8 |

A rendszer kb. **100 kérés/mp-nél telítődik**; innen a több felhasználó már csak a várakozási időt növeli. A legdrágább kérés a teljes modellista: 263 KB JSON, egyedül futtatva 18 ms. Ez D1-ben kb. **23 000 olvasott sort** jelent, mert minden modellhez kiszámolja a legkisebb árat, a webshopok számát és a webshopképet. Összehasonlításként néhány kérés olvasott sorai:

| Kérés | Olvasott sor |
|---|---|
| Szűrt lista (Nike + FG) | 1 729 |
| Méretszűrő | 24 840 |
| Népszerű fül | 28 798 |

**2. Rövid gyorsítótárral (Cloudflare Cache API)**

A nyilvános, mindenkinek azonos válaszok (modellista, szűrt listák, márkák, termékoldal, ártörténet) a Cloudflare adatközpontjának gyorsítótárából jönnek, `API_CACHE_SEC` másodpercig. Az admin- és a `?all=1` kérés sosem gyorsítótárazott; a tesztek `API_CACHE_SEC:0` beállítással futnak.

| Párhuzamos felhasználó | Kérés | Kérés/mp | Medián (ms) | p95 (ms) | p99 (ms) |
|---|---|---|---|---|---|
| 1 | 258 | 8,6 | 12,0 | 26,3 | 53,5 |
| 5 | 1318 | 43,8 | 12,2 | 27,5 | 43,3 |
| 10 | 2596 | 86,2 | 12,7 | 35,9 | 53,4 |
| 25 | 5388 | 178,5 | 32,1 | 96,3 | 165,9 |
| 50 | 7074 | 233,8 | 104,1 | 210,5 | 295,4 |
| 100 | 8057 | 265,7 | 256,0 | 473,4 | 614,4 |

**Hatás 100 párhuzamos felhasználónál:**
- áteresztőképesség: 100,7 → 265,7 kérés/mp (**2,6×**);
- p95 válaszidő: 1202 → 473 ms (**−61%**);
- a teljes lista egyedi válaszideje: 18 → 4 ms.

A megmaradó terhelést a gyorsítótárazhatatlan kérések adják (BootsFinder, gyorsítótár-lejárat), és a helyi gép processzora.

## Skálázhatóság élesben – a szűk keresztmetszet a D1-keret

A Workers ingyenes csomagja napi 100 000 kérést enged, a D1 napi **5 millió olvasott sort**. Fizetős csomagban (Workers Paid) havi 25 milliárd sor szerepel, utána millió soronként 0,001 USD [Cloudflare D1 Pricing].

- **Gyorsítótár nélkül:** 5 000 000 / 23 000 ≈ **217 teljes listakérés naponta**. Ez nyilvános indulásnál néhány tucat látogatóval elfogyna.
- **Gyorsítótárral:** egy adott URL-re adatközpontonként legfeljebb egyszer kérdez az adatbázisba lejáratonként. Az `API_CACHE_SEC = 300` értékkel ez napi legfeljebb 288 lekérdezés URL-enként, a teljes listára kb. 6,6 millió sor, ha egész nap folyamatosan kérik. A látogatók számától ez már nem függ. A zárt teszt forgalmánál ez bőven belefér, nyilvános indulásnál viszont kevés.
- **Ár:** a frissítés legfeljebb 5 perc késéssel látszik. Webshopáraknál, amelyek 6 óránként frissülnek, ez elfogadható.

**Továbbfejlesztés nyilvános induláshoz (a valószínű sorrendben):**
1. **Előre kiszámolt összesítő tábla** modellenként (legkisebb ár, webshopszám, kép, akció), amelyet az import és a webshop elrejtése frissít. A listakérés így 23 000 helyett kb. 1–2 ezer sort olvasna, ami nagyságrendi javulás.
2. **Workers Paid csomag** (havi 5 USD), amely a D1-keretet havi 25 milliárd sorra emeli.
3. **Lapozás** a modellistában (most egyben jön a 263 KB).

## Éles mérés (opcionális)

`node tests/terheles.mjs --eles` legfeljebb 10 párhuzamos felhasználóval, lépcsőnként 20 másodpercig mér. Ez néhány ezer kérés, ami a napi kereten belül marad. A Cloudflare Access miatt szolgáltatási token kell hozzá (Zero Trust → Access → Service Auth), és az Access-alkalmazásban egy „Service Auth” szabály. A tokent környezeti változóban kell megadni, a kódba nem kerülhet. A Worker processzoridejét (CPU-idő) a Cloudflare irányítópultján lehet leolvasni (Workers → footballhu-demo → Metrics).

[Cloudflare D1 Pricing]: https://developers.cloudflare.com/d1/platform/pricing/ (letöltve: 2026. 11. 08.)
