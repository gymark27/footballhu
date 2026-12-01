# Valós webshopadatok betöltése

A FootballHu a zárt tesztidőszakban a hazai webshopok **nyilvános termékoldalairól**
tölti fel az árakat. A konzulenssel egyeztetve ez addig történik így, amíg az oldal
nem nyilvános; élesítés előtt a webshopokkal termékfeedes megállapodás a cél.

```
saját gép                                   Cloudflare (zárt oldal)
──────────────────────────────              ─────────────────────────────────────
scripts/webshop-gyujto.mjs                  Admin → Webshopok és termékimport
  robots.txt → oldaltérkép → termékoldal      Kézi feltöltés (részletekben)
  JSON-LD / microdata kinyerése       CSV       → párosítás a katalógussal
  szűrés, változatok összevonása   ───────▶     → ellenőrzési sor, „Új modell”
  adatok/<bolt>.csv                             → ajánlatok, árelőzmény
```

## 1. Egyszeri előkészítés

1. Migráció: `npx wrangler d1 migrations apply footballhu-db --local` és `--remote`.
   A `0009_valos_adatok.sql` elrejti az öt kitalált demópartnert, a `0010_valos_webshopok.sql`
   felveszi a gyűjtött boltokat (URL-név = a `boltok.json` kulcsa = a CSV fájlneve).
2. Build és deploy: `npm run build`, majd `npx wrangler deploy`.
3. Új bolt később: **Profil → Webshopok és termékimport → Webshopok → Új webshop**, az
   *URL-név* mezőbe a `boltok.json` kulcsát írd (például `sportano`).

Mindez egy lépésben: `scripts\gyujtes.bat` (migráció, build, deploy, gyűjtés – lásd lent).

## 2. Gyűjtés a saját gépen

Windowson a legegyszerűbb: `scripts\gyujtes.bat` (alapból boltonként 60 oldal), vagy
`scripts\gyujtes-teljes.bat` a teljes kínálathoz. A `scripts\gyujtes-frissites.bat` minden
oldalt újratölt (akkor kell, ha a szkript új adatot is kiolvas, például a képcímet és a
leírásból vett jelzést). Kézzel:

```bash
# 1) felmérés: robots.txt, oldaltérkép, 3 próbaoldal boltonként – nem ír CSV-t
node scripts/webshop-gyujto.mjs --felderites

# 2) kis próbafutás: boltonként legfeljebb 20 oldal
node scripts/webshop-gyujto.mjs --limit 20

# 3) teljes futás (több részletben is lehet; a mentett oldalakat nem kéri le újra)
node scripts/webshop-gyujto.mjs --limit 300
node scripts/webshop-gyujto.mjs --bolt sportano,unisport --limit 300
```

- A kimenet boltonként `adatok/<bolt>.csv` (az `adatok/` mappa nem kerül a GitHubra).
- Ctrl+C-vel bármikor megszakítható; a következő futás onnan folytatja.
- A boltok párhuzamosan futnak, egy bolton belül egymás után, legalább 2,5 mp szünettel
  (vagy a robots.txt `Crawl-delay` értékével, ha az nagyobb). 300 oldal ≈ 15 perc.
- Árfrissítés: 20 óránál régebbi oldalt tölt le újra (`--max-kor`), a CSV-be a
  7 napnál frissebb adatok kerülnek. `--frissites`: mindent újratölt.
- A CSV `image_link` oszlopa a termékkép címe; a `tier_hint` és `surface_hint` a
  termékleírásból kiolvasott kategória és talp, csak ha a leírás egyértelmű (egyetlen
  kategória, egyetlen talp) – a névben szereplő jelölés mindig erősebb.

### Mit csinál a szkript – és mit nem

| Igen | Nem |
|---|---|
| betartja a robots.txt tiltásait és a Crawl-delay-t | nem kerüli meg a robotvédelmet (403, CAPTCHA, Cloudflare-ellenőrzés esetén leáll) |
| megnevezi magát: `FootballHuBot` (+ link a `bot.html` oldalra) | nem tölti le a képet és nem tárolja a leírást, értékelést (a képnek csak a címét) |
| csak futballcipő-oldalakat tölt le (a cím alapján szűr) | nem használ belső API-t vagy keresőt |
| 429/503 esetén vár, ismétlődésnél leáll | nem fut folyamatosan – kézzel indítod |

### Boltok (scripts/boltok.json)

Ellenőrizve 2026. november 6-án (robots.txt, oldaltérkép, termékadat):

| Bolt | Forrás | Megjegyzés |
|---|---|---|
| Sportano | oldaltérkép + JSON-LD | sok egyéb sporttermék, a szűrő kiválogatja |
| Unisport | oldaltérkép + JSON-LD (AggregateOffer) | méretlistával |
| Keepersport | oldaltérkép + JSON-LD (méretváltozatok) | akciós árral |
| Raktársportbolt | oldaltérkép + JSON-LD (WooCommerce) | sok régebbi modell |
| KirálySportBolt, Focicipőbolt | oldaltérkép + JSON-LD (OpenCart) | közös kínálat, eltérő árak |
| Futballcipo.hu | oldaltérkép + microdata | nincs JSON-LD, a tartalék olvassa |
| 11teamsports | oldaltérkép (átirányít) | Cloudflare mögött – felderítéssel ellenőrizd |
| Szizo Sport | oldaltérkép | felderítéssel ellenőrizd |
| Focivilág (Absolute Teamsport) | **kézi linklista** | nincs oldaltérkép, lásd lent |
| Csapatsport.com | – | kikapcsolva: szinte nincs futballcipő |

Új bolt: másold le egy blokkot a `boltok.json`-ban (`kulcs`, `nev`, `webcim`), és futtasd
`--felderites --bolt <kulcs>` kapcsolóval.

**Focivilág:** a kategóriaoldal JavaScripttel tölti be a termékeket, ezért a linkeket a
böngészőből kell kimásolni – a lépések a `scripts/urlek/focivilag.txt` fájl elején vannak.

## 3. Feltöltés és párosítás

1. **Kézi feltöltés:** jelöld ki egyszerre az `adatok` mappa összes CSV-jét (Ctrl+A a
   fájlválasztóban); a fájlnév alapján mindegyik a saját webshopjához kerül. Egy fájlnál a
   webshop a listából is választható.
   A nagy CSV-t a felület 80 soros részletekben küldi (az ingyenes Workers-csomag
   kérésenként ~10 ms processzoridőt enged); az ajánlatok az utolsó részlet után frissülnek.
2. **Automatikus rendezés** (az admin oldal tetején, egy gomb – minden feltöltés után):
   duplikátumok összevonása → minden nem kézzel eldöntött tétel modellhez rendelése
   (`src/lib/autoResolve.js`) → a hiányzó modellek felvétele → beírás → webshopárak.
   Döntés csak ott születik, ahol a márka, a modellcsalád, a kategória, a talp és a
   generáció egyértelmű: a névből, a termékleírásból vett jelzésből, vagy egy másik
   webshop **azonos gyártói kódú** termékéből (Nike `DJ4978-760`, Adidas `IF9464`,
   Puma `107563-01` – az azonosítóban, a címben vagy a termékoldal címében). A generáció
   nélküli név a számozott modelleknél kimarad (Nike „Phantom GX” – I. vagy II.?), a nem
   számozottaknál (Adidas „Predator Elite”, ha a boltok legalább 2/3-a így nevezi) nem.
   Új modellcsalád csak akkor jön létre, ha legalább két webshop így nevezi. A
   kimaradó tétel `review` állapotban, indokkal („Automatikus rendezés: nem derül ki a
   kategória”) várakozik, és nem jelenik meg az oldalon; a `HIDE_EMPTY_BOOTS = "1"`
   kapcsolóval az ajánlat nélküli modell sem (a `?all=1` lekérdezés mindet adja). A kézi
   döntést nem írja felül; a saját korábbi döntéseit a következő futás újraértékeli.
   Helyi próba a 2026. 11. 07-i gyűjtéssel (9 bolt, 4740 sor): ~90% dönthető el
   automatikusan, kb. 680 modellbe; kimarad ~480 (generáció ~270, kategória ~200).
3. **Generációk:** a generáció külön modell („Mercurial Vapor 16 Elite FG” ≠ „… 15 …”;
   a „II” és a „2” ugyanaz). Ha a terméknév generációt mond, de csak generáció nélküli
   modell van a katalógusban, a tétel ideiglenesen azon ül, és a *Javasolt új modellek*
   felajánlja a generációs modellt; felvétele után az újrapárosítás átteszi. Eltérő
   generációra soha nem párosít; generáció nélküli névnél a generáció nélküli modell nyer,
   ha nincs ilyen, a tétel ellenőrzésre vár (képpel eldönthető).
4. **1. Duplikált modellek összevonása:** ugyanaz a modell több néven is bekerülhetett
   (különkiadás: Mbappé, MDS, LV8, LE…; „SG-PRO” és „SG”; „FG/MG” és „FG”), ilyenkor a
   párosító döntetlent kap. A kulcs: márka, család, modellszavak, generáció, kategória,
   talptípus – **eltérő talptípus, kategória vagy generáció sosem kerül össze**. A
   legtisztább nevű modell marad meg; a többi tételei, vonalkódjai, hirdetései és kattintásai
   átkerülnek. Utána a felület frissíti a webshopárakat és újrapárosít. Nem vonható vissza.
5. **2. Javasolt új modellek** (tömeges katalógusbővítés): a böngésző a nyitott tételekből
   (és a generáció nélküli modellen ülő generációs tételekből) modelljavaslatokat készít és
   csoportosítja őket (alapból a legalább 2 webshopban kapható modellek vannak kijelölve).
   A *Kijelöltek felvétele* után az újrapárosítás automatikusan lefut. A stílus, a
   szélesség és a tömeg ilyenkor a modellcsalád meglévő modelljeiből becsült érték. Helyi
   próba a 2026. 11. 06-i teljes gyűjtéssel (9 bolt, 4679 sor): 30 modellel 27% párosult,
   232 javasolt modell felvétele után 59% (még generáció nélküli kulccsal).
6. **3. Csoportos jóváhagyás:** az ellenőrzésre váró tételek a legjobb javaslatuk szerint,
   modellenként csoportosítva, a tétel és a modell képével. Alapbeállítás: legalább 80%-os
   egyezés, csak ismert talptípussal, döntetlen nélkül, csak azonos generációval. A
   jóváhagyás kézi döntésként marad meg.
7. **Ellenőrzésre vár / Nem párosított** (egyenként):
   - javaslatra kattintva párosítasz;
   - **Új modell a katalógusba:** a terméknévből előtöltött űrlap (modellcsalád, név,
     kategória, talp, stílus); új modellcsalád is felvehető (pl. F50);
   - **Nem kell:** a tétel a következő importnál sem jön elő.
8. **Újrapárosítás:** a nyitott és az automatikusan párosított tételeket is újraértékeli
   (a kézi döntések maradnak), a feedből tanult vonalkódokat újraírja, a végén
   webshoponként frissíti az árakat.

Ha a Wrangler `7403`-as hibát ad („The given account is not valid or is not authorized”),
a Cloudflare-bejelentkezés járt le: `scripts\bejelentkezes.bat`, utána a megszakadt lépés
újraindítható.

**Színváltozatok és gyártói cikkszám:** a gyűjtő a termékoldalból a gyártói cikkszámot is
kiolvassa (`mpn` oszlop; `worker/feed/codes.js`): a rejtett adatból (mpn, sku), az oldal
címéből (Sportano: „… (FQ8374-700)”), a „cikkszám”-szerű címkék mellől, vagy ha egy kód
egyértelműen a leggyakoribb az oldalon (a kapcsolódó termékek kódjai nem zavarnak be). Az
importáló a `feed_items.mfr_code` oszlopba írja (`0012_cikkszam.sql`). A modelloldal
**Színváltozatok** része (`worker/variants.js`) az azonos cikkszámú tételeket – több
webshopból is – egy kártyára teszi, saját képpel, színnévvel (a cím talpjelölés utáni
része) és webshoponként a saját termékoldalra mutató, naplózott linkkel
(`/api/go/i/:tételId?src=szinvaltozat`). Cikkszám nélkül minden tétel külön változat.
A „Webshopárak” boltonként a legolcsóbb színt mutatja, alatta a szín nevével.
A sípcsontvédő („… guard - xs”) és a ruhaméretes tétel nem cipő; az automatikus rendezés
az ilyet akkor is kiveszi, ha korábban bekerült.

**Képek (zárt bemutató):** modellenként egy kép látszik a webshop szerveréről, a webshop
nevével („Kép: …”), csak aktív webshop párosított termékéből. Kapcsoló: `SHOW_SHOP_IMAGES`
a `wrangler.toml` `[vars]` részében (`"1"` be, `"0"` ki, utána deploy). A képet nem
töltjük le és nem tároljuk; a böngésző hivatkozó fejléc nélkül kéri le.

Csak Nike, Adidas és Puma kerül a CSV-be (a katalógus márkái). Új márkához migráció kell
(`brands` tábla + `normalize.js` szótár), és a `boltok.json` `markak` listája.

## 4. Zárt oldal: Cloudflare Access

A gyűjtött árak csak meghívottaknak látszanak. **Beállítva 2026. 11. 07-én** (Zero Trust Free,
csapatnév: `fancy-sea-bfa5`):

| Access-alkalmazás | Címek | Szabály |
|---|---|---|
| footballhu.com | `footballhu.com`, `www.footballhu.com`, `footballhu-demo.gyarmati-mark0927.workers.dev` | *Csak a fejleszto*: Allow, e-mail = a fejlesztő címe |
| footballhu.com (bot) | `footballhu.com/bot.html`, `/bot`, ugyanez `www`-vel | *Bot-oldal nyilvanos*: Bypass, Everyone |

A `/bot.html` címet a Workers statikus kiszolgálása `/bot`-ra irányítja, ezért mindkét útvonal
kell a kivételhez. Új tesztelő (például a konzulens): Zero Trust → Access controls → Policies →
*Csak a fejleszto* → Include → Emails, új cím hozzáadása.

A domain a Workerhez a `wrangler.toml` `routes` beállításával kötődik (custom domain).

Eredeti lépések (ha újra kellene, a felület feliratai eltérhetnek):

1. Cloudflare → **Zero Trust** (első alkalommal csapatnév és az ingyenes csomag, 50 főig).
2. **Access → Applications → Add an application → Self-hosted**
   - név: *FootballHu – zárt teszt*; domain: `footballhu.com` (és `www.footballhu.com`);
   - **Policy:** Action *Allow*, Include → *Emails*: a saját és a konzulens e-mail-címe
     (később a tesztelőké);
   - bejelentkezés: *One-time PIN* (e-mailben kapott kód) – ez az alapértelmezett.
3. A `workers.dev` cím is legyen zárt: **Workers & Pages → footballhu-demo → Settings →
   Domains & Routes → workers.dev → Cloudflare Access bekapcsolása** (vagy kapcsold ki a
   workers.dev címet, ha a saját domain már működik).
4. **A webshopok elérjék a bemutatkozó oldalt:** új Self-hosted alkalmazás a
   `footballhu.com/bot.html` útvonalra, Policy Action: *Bypass*, Include: *Everyone*.
5. Ellenőrzés: inkognitóablakban a főoldal bejelentkezést kér, a `/bot.html` nem.

Az ütemezett feladat (cron) és az adminfelület hívásai továbbra is működnek: a felület
ugyanarról a címről hívja az API-t, az Access sütije ezt engedi.

Kiegészítő védelem (már benne van): `public/robots.txt` (`Disallow: /`), `public/_headers`
(`X-Robots-Tag: noindex`), `<meta name="robots" content="noindex">`, és az API
válaszaiban is `X-Robots-Tag: noindex`.

## 5. Élesítés előtt

- [ ] a webshopokkal megállapodás (termékfeed) – a gyűjtött boltokat egyenként feedre
      cserélni, vagy elrejteni (*Webshopok → Elrejtés*);
- [ ] képek: a webshopok engedélye a termékképekhez, vagy `SHOW_SHOP_IMAGES = "0"`;
- [ ] `public/robots.txt`, `public/_headers`, `index.html` noindex törlése, és az API
      `X-Robots-Tag` köztes rétegének törlése (`worker/index.js`);
- [ ] a Cloudflare Access alkalmazás kikapcsolása;
- [ ] az impresszum „Honnan származnak az árak?” részének frissítése.

Ha egy webshop kéri: **Webshopok → Elrejtés** (azonnal eltűnnek az árai), és a
`boltok.json`-ban `"aktiv": false`.
