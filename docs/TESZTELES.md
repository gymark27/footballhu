# Biztonsági és bemenetellenőrzési tesztek (2026. 11. 08.)

Futtatás: `scripts\tesztek.bat` (minden tesztcsomag a helyi adatbázison), vagy kézzel:
`npx wrangler dev --test-scheduled --local-upstream 127.0.0.1:8787 --var API_CACHE_SEC:0`, majd `node tests/biztonsagi-tesztek.mjs`.
Eredmény: `tests/biztonsagi-eredmenyek.json`. A teszt a helyi szerver ellen fut, nem az éles oldal ellen.

## Módszer

- **Kategóriák** az OWASP Web Security Testing Guide (WSTG) szerint: SQL-befecskendezés (WSTG-INPV-05), bemeneti adatok ellenőrzése (INPV), hitelesítés és munkamenet (ATHN, SESS), jogosultság és IDOR (ATHZ-04), tárolt és visszatükrözött XSS (INPV-01/02), XXE (INPV-07), biztonsági fejlécek és CORS (CONF, CLNT-07), jelszópróbálgatás (ATHN-03).
- **11 támadó minta** minden szöveges bemenetre: logikai feltétel (`' OR '1'='1`, `' OR 1=1--`, `" OR ""="`, `') OR ('1'='1`), lekérdezés-lezárás (`; DROP TABLE users;--`, `'; UPDATE users SET role='admin';--`), UNION-alapú adatkiolvasás, hibaüzenet-alapú kiolvasás (`CAST(… AS INTEGER)`), LIKE-helyettesítő (`%' OR '%'='`), SQLite-függvény (`sqlite_version()`) és erőforrás-kimerítő minta (`randomblob(100000000)`).
- **Lefedett végpontok:** cipőlista (6 szűrő- és rendezőparaméter), termékoldal, ártörténet, hirdetéslista és -részletek, webshop-átirányítás, regisztráció, bejelentkezés, BootsFinder (válaszok, szabad szöveg, értékelés), adminvégpontok (feedtételek, kattintásstatisztika, katalógus, webshopkezelés JSON-kulcsai), CSV-feedimport.
- **Mit tekintünk sikernek:**
  - nincs adatkiolvasás: a lista üres vagy változatlan, nincs belépés;
  - nincs módosítás: a táblák sorszáma a futás előtt és után (S-17), az adminok listája változatlan;
  - nincs SQL-hibaüzenet és nincs 5xx válasz egyik kérésre sem (A-16; 479 válasz átnézve);
  - a támadó szöveg adatként, szó szerint tárolódik (S-11, S-16).
- **Miért védett a rendszer az SQL-befecskendezés ellen:** minden felhasználói érték paraméterként (`prepare(…).bind(…)`) kerül a lekérdezésbe. Ahol a lekérdezés szövege változik, ott csak fehérlistás érték kerülhet bele: rendezés, fül, a webshop módosítható mezői a `validatePartner` kimenetéből, a `?`-jelek száma a tömeges műveleteknél. Ezt a kód átnézése (17 dinamikus lekérdezés) és a tesztek is igazolják.

## Eredmény

**Javítás előtt:** 30/43 sikeres; ebből 10 valódi hiba volt, a többi a teszt beállítási hibája. **Javítás után:** 43/43 sikeres. A régi tesztcsomagok változatlanul sikeresek:
- 62/62 API-integrációs;
- 31/31 importáló-integrációs;
- 114/114 egységteszt (6 új: `tests/biztonsag.test.mjs`; 4 új a cipőprofilokhoz: `tests/profilok.test.mjs`);
- K3 változatlan: 100% pontosság, 95,7% automatikus felidézés.

| ID | Teszteset | Elvárt | Javítás előtt | Javítás után |
|---|---|---|---|---|
| A-01 | Adminvégpontok (16) bejelentkezés nélkül és sima felhasználóként | mind 403 | ✔ | ✔ |
| A-02 | Hamisított token (szerep átírva, alg: none, idegen kulcs, módosított lejárat, szemét) | mind 403 (nem fogadja el) | ✔ | ✔ |
| A-03 | Más felhasználó hirdetésének törlése, eladottnak jelölése, kép feltöltése és törlése (IDOR) | 403/404/409 mind, a hirdetés megmarad | (teszt¹) | ✔ |
| A-04 | Moderálásra váró hirdetés más felhasználónak; elérhetőség bejelentkezés nélkül | 404; 401 | ✔ | ✔ |
| A-05 | Nyilvános hirdetéslista: nincs benne elérhetőség, e-mail vagy jelszó | egyik mező sem szerepel | ✔ | ✔ |
| A-06 | Tárolt XSS: <script> a hirdetés leírásában | application/json válasz, a felületen nincs nyers HTML-beillesztés (React escape) | ✔ | ✔ |
| A-07 | Visszatükrözött XSS az átirányító hibaoldalán | a bemenet nem jelenik meg az oldalon | ✔ | ✔ |
| A-08 | CORS: idegen weboldal nem olvashatja a választ sütivel | idegen eredetre nincs Access-Control-Allow-Origin; saját domainre van | (teszt¹) | ✔ |
| A-09 | Munkamenet-süti jelzői | HttpOnly, SameSite=Lax, Path=/, lejárattal | ✔ | ✔ |
| A-10 | Biztonsági fejlécek a weboldalon | nosniff, Referrer-Policy, kattintáseltérítés elleni védelem (frame-ancestors / X-Frame-Options) | ✘ | ✔ |
| A-11 | API-válasz fejlécei | JSON tartalomtípus, nosniff | ✘ | ✔ |
| A-12 | Jelszópróbálgatás: 12 hibás kísérlet ugyanarra a fiókra | az első 10: 401, utána 429; a helyes jelszó is 429 a tiltás alatt | ✘ | ✔ |
| A-13 | A tiltás csak a megtámadott fiókot érinti | másik fiók: 200 | ✔ | ✔ |
| A-14 | Feedimport: javascript: típusú termékhivatkozás | nem tárolódik kattintható hivatkozásként | ✘² | ✔ |
| A-15 | XXE: külső entitás a feedben | nem olvas fájlt (nincs root: a tételekben) | ✔ | ✔ |
| A-16 | Hibaüzenetek (477 válasz átnézve) | nincs SQL-hibaüzenet és nincs 5xx válasz | ✘ | ✔ |
| S-01 | SQL-befecskendezés a cipőlista „brand” szűrőjében (11 minta) | mindre 200 és üres lista | ✔ | ✔ |
| S-02 | SQL-befecskendezés a cipőlista „tier” szűrőjében (11 minta) | mindre 200 és üres lista | ✔ | ✔ |
| S-03 | SQL-befecskendezés a cipőlista „surface” szűrőjében (11 minta) | mindre 200 és üres lista | ✔ | ✔ |
| S-04 | SQL-befecskendezés a cipőlista „style” szűrőjében (11 minta) | mindre 200 és üres lista | ✔ | ✔ |
| S-05 | SQL-befecskendezés és LIKE-helyettesítő (%) a méretszűrőben | 400 vagy üres lista | ✘ | ✔ |
| S-06 | Rendezés és fül paraméter támadó szöveggel | 200, az alaplista (30 elem), mert fehérlistás | ✔ | ✔ |
| S-07 | Termékoldal és ártörténet: támadó szöveg az URL-ben | 404 / üres | ✔ | ✔ |
| S-08 | Használtcipő-hirdetések: szűrők és azonosító | üres lista / változatlan lista / 400–404 | ✔ | ✔ |
| S-09 | Webshop-átirányítás támadó azonosítóval | 404 (nincs átirányítás) | ✔ | ✔ |
| S-10 | Bejelentkezés megkerülése SQL-befecskendezéssel (e-mail és jelszó mező) | egyik sem enged be (400/401/429, nincs süti) | ✔ | ✔ |
| S-11 | Regisztráció támadó szöveggel a névben | 201, a név szó szerint tárolódik, a boots tábla megvan | ✔ | ✔ |
| S-12 | BootsFinder: támadó szöveg a válaszokban és az értékelésben | 400 (fehérlista) / 404 | (teszt¹) | ✔ |
| S-13 | BootsFinder szabad szöveg támadó tartalommal | 200, a users tábla megvan | (teszt¹) | ✔ |
| S-14 | Adminvégpontok támadó paraméterekkel (admin munkamenettel) | nincs 5xx, nincs végrehajtott módosítás | ✔ | ✔ |
| S-15 | Oszlopnév-befecskendezés a webshop módosításánál (JSON-kulcsokban) | csak a name változik, is_demo marad 0 | ✔ | ✔ |
| S-16 | Feedimport: támadó szöveg a CSV termékcímében | a tétel szó szerint tárolódik, a boots tábla megvan | (teszt¹) | ✔ |
| S-17 | Adatbázis-integritás a támadások után | minden tábla megvan, sorszám nem csökkent, új admin nincs | ✔ | ✔ |
| S-18 | SQL-befecskendezés a keresőmezőben (`q`, 2026. 11. 09.) | 400, vagy csak a keresőszavakat tartalmazó modellek | – | ✔ |
| V-01 | Regisztráció hibás bemenettel (13 eset: típus, hossz, formátum) | mind 400, egyik sem 500 | ✘ | ✔ |
| V-02 | Hibás JSON-törzs és rossz típusú gyökérelem | 400 (nem 500) | ✘ | ✔ |
| V-03 | Bejelentkezés 100 000 karakteres jelszóval (erőforrás-kimerítés) | 400, gyors válasz | ✘ | ✔ |
| V-04 | Hirdetésfeladás hibás adatokkal (23 eset) | mind 400/404, egyik sem jön létre | ✘ | ✔ |
| V-05 | Képfeltöltés: HTML, SVG, hamis fejléc, 2 MB feletti és üres fájl | mind elutasítva (400/413/415) | ✔ | ✔ |
| V-06 | Legfeljebb 5 kép hirdetésenként | 5× 201, a 6. elutasítva | ✔ | ✔ |
| V-07 | BootsFinder hibás válaszokkal (8 eset) | mind 400 | ✔ | ✔ |
| V-08 | BootsFinder-értékelés: 0, 6, 3,5, szöveg, null és idegen token | 400 ×5, idegen token 404 | ✔ | ✔ |
| V-09 | Webshop felvétele hibás adatokkal (5 eset) | mind 400 | ✔ | ✔ |
| V-10 | Feedfeltöltés: hibás partner, üres, ismeretlen formátum, bináris szemét, XXE-kísérlet | 4xx vagy hibás futás (422), egyik sem 500 | ✔ | ✔ |

¹ Az első futásban a teszt volt rossz (hibás mintaérték, rossz CSV-fejléc, vagy a helyi szerver saját domainnek látta a kérést – lásd `--local-upstream`). Javítás után a teszt a valódi viselkedést méri.
² Az első futásban a hibás CSV-fejléc miatt nem jött létre tétel, ezért ez az eset nem volt mérhető; a javított teszt mutatta ki a hibát.

Az SQL-befecskendezés egyik mintája sem vezetett adatkiolvasáshoz, módosításhoz vagy belépéshez (S-01…S-18). Az egyetlen SQL-hez kötődő hiba (S-05) szolgáltatásmegtagadás jellegű volt: egy hosszú minta a méretszűrőben a SQLite LIKE-korlátja miatt 500-as hibát adott. Adat nem szivárgott ki, a hibaüzenet sem került a kliensre.

## Talált és javított hibák

| Kód | Hiba | Javítás |
|---|---|---|
| H-12 | Nem volt korlát a jelszópróbálgatásra (12 hibás kísérlet után is be lehetett lépni). | `login_attempts` tábla (`0013_bejelentkezesi_korlat.sql`): fiókonként 15 perc alatt 10 hibás kísérlet után 429 + `Retry-After`. Csak az e-mail címet és az időpontot tárolja, IP-címet nem. A nem létező fiókra tett kísérlet is számít, így nem derül ki, hogy létezik-e. Sikeres belépés és a napi cron törli. |
| H-13 | Regisztráció/bejelentkezés: szám, tömb vagy objektum típusú e-mail 500-as hibát adott; számjegy-, csupa szóköz- és 129+ karakteres jelszót, 60 karakternél hosszabb vagy üres nevet elfogadott; a 100 000 karakteres jelszót is feldolgozta. | `worker/credentials.js`: típusellenőrzés, e-mail ≤ 254 karakter, jelszó 8–128 karakter és nem csak szóköz, név 2–60 karakter, vezérlőkarakterek törlése. |
| H-14 | Méretszűrő: tetszőleges szöveg a LIKE-mintába (500-as hiba hosszú mintánál, a `%` minden méretre illeszkedhetett). | Csak EU-méret (16–52, egész vagy fél) fogadható el, egyébként 400; a keresés `instr()` függvénnyel, LIKE nélkül. |
| H-15 | A hirdetés a 99-es méretet is elfogadta. | Ugyanaz az `isEuSize` ellenőrzés (16–52). |
| H-16 | A feedből `javascript:` hivatkozás kerülhetett a webshoptételhez, amit az admin felület linkként jelenít meg. | `safeHttpUrl`: csak http(s) cím tárolódik. |
| H-17 | Hiányzó biztonsági fejlécek: kattintáseltérítés (clickjacking) elleni védelem a weboldalon, `nosniff` az API-válaszokon. | `public/_headers`: `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`, `Permissions-Policy`. API: `nosniff`, `X-Frame-Options`, `Referrer-Policy`. |

## Ami már a tesztek előtt is rendben volt

- **Paraméterezett lekérdezések:** egyik SQL-befecskendezéses kísérlet sem sikerült.
- **Token:** az aláírás ellenőrzött. Elutasítja az átírt szerepkört, az `alg: none` fejlécet és az idegen kulccsal aláírt tokent.
- **Süti:** HttpOnly, SameSite=Lax.
- **Jogosultság:** 16 adminvégpont 403-at ad bejelentkezés nélkül és sima felhasználóként is. Más hirdetése nem törölhető és nem módosítható (IDOR).
- **CORS:** csak a saját domainek kapnak választ.
- **XSS:** a React minden szöveget escape-el, nyers HTML-beillesztés nincs a felületen. Az átirányító hibaoldala nem tükrözi vissza a bemenetet.
- **Képfeltöltés:** a típust a fájl tartalma alapján ellenőrzi. HTML, SVG, hamis fejlécű, üres és 2 MB feletti fájl nem tölthető fel; legfeljebb 5 kép lehet.
- **XXE:** az XML-feldolgozó nem old fel külső entitást.
- **Hibaüzenetek:** egységes JSON-hibaválasz, SQL-részlet nélkül.

## Korlátok, továbbfejlesztés

- A tesztek a helyi szerver ellen futnak (Miniflare/workerd, helyi D1). Az éles környezetben a Cloudflare Access és a Cloudflare saját védelmei (WAF, DDoS) is a kérések előtt állnak, ezeket nem mértük.
- **A jelszópróbálgatás-korlát fiókonként működik.** Sok fiók elleni, elosztott próbálgatás ellen IP-alapú vagy Cloudflare Rate Limiting szabály kellene; ez IP-cím kezelését jelenti, ezért adatkezelési kérdés is.
- **A szerepkör a tokenben van:** az admin jog visszavonása legfeljebb 7 nap múlva hat (a token lejárata). Javítás lehet a szerepkör adatbázisból olvasása adminkéréseknél, vagy rövidebb lejárat.
- **Teljes CSP (`script-src`, `img-src` stb.):** a webshopképek és a Google Fonts miatt külön hangolást igényel, a jelenlegi szabály csak a beágyazást és a plugineket tiltja.
- **Automatikus sérülékenységkereső (pl. OWASP ZAP, sqlmap):** nem futtattuk; a kézi tesztminták a WSTG ajánlásait követik.

## Kiegészítés (2026. 11. 09.): a felső sáv keresője

- **Hiba:** a felső sáv keresője a `/webshop?q=…` címre vitt, de sem a felület, sem az API nem kezelte a `q` paramétert, így a keresés semmit nem szűrt.
- **Javítás:** `worker/search.js` (szavakra bontás, 2–60 karakter, legfeljebb 5 szó, csak betű, szám és `.+-`), a `/api/boots` `q` paramétere (minden szónak szerepelnie kell a „márka + modellcsalád + név” szövegben, `instr`-rel, paraméterként), a webshop oldal a keresőszót mutatja és a fül helyett minden modell között keres.
- **Tesztek:** `tests/kereses.test.mjs` (3 egységteszt), I-95 (API), S-18 (biztonsági). Összesen: 117/117 egység, 63/63 API, 44/44 biztonsági (490 kérés), 31/31 import.

## Kiegészítés (2026. 11. 09.): rendezés és lapozás a webshop oldalon

- **Rendezés:** `/api/boots?sort=` – `price_asc`, `price_desc`, `name`, `name_desc` (fehérlistás; ismeretlen érték esetén az alapértelmezett népszerűségi sorrend; ár nélküli modell mindig a lista végén). Felület: „Rendezés” választó a webshop és a márkaoldalakon.
- **Lapozás:** egyszerre 24 modell, „További … modell betöltése” gomb (`src/components/catalog.jsx`); szűrő-, fül-, rendezés- vagy keresésváltáskor újra az elejéről.
- **Szűrőpanel:** csak a tartalma magasságáig ér (`self-start`), nem a lista aljáig.
- **Teszt:** I-96 (ár szerint növekvő és csökkenő, név szerint A–Z és Z–A, ismeretlen érték). Összesen: 117/117 egység, 64/64 API, 44/44 biztonsági, 31/31 import.
