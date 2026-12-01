// ============================================================
// Jogi oldalak: adatkezelési tájékoztató és impresszum
// src/pages/LegalPages.jsx
//
// VÁZLAT – jogi szakember nem ellenőrizte. Az üzemeltető adatait
// az OPERATOR objektumban kell kitölteni; az üres mezők nem
// jelennek meg az oldalon.
// ============================================================

import React from "react";
import { Link } from "react-router-dom";

const OPERATOR = {
  name: "Gyarmati Márk",
  address: "", // postai cím – KITÖLTENDŐ (pl. "9026 Győr, …")
  email: "info@footballhu.com",
  effectiveDate: "2026. október 22.",
};

const HOST = "Cloudflare, Inc., 101 Townsend St, San Francisco, CA 94107, USA (cloudflare.com)";

function LegalLayout({ kicker, title, children }) {
  return (
    <article className="mx-auto max-w-3xl px-4 pb-28 pt-12 sm:px-6">
      <p className="text-meta font-semibold uppercase tracking-[0.2em] text-indigo-300/80">{kicker}</p>
      <h1 className="mt-2 text-white">{title}</h1>
      <div className="legal mt-8 space-y-8 text-[16px] leading-relaxed text-gray-300">{children}</div>
    </article>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <h2 className="mb-3 text-[1.3rem] text-white">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Row({ label, children }) {
  return (
    <div className="grid gap-1 border-b border-white/5 py-2 sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-gray-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const mail = <a className="text-indigo-300 hover:text-indigo-200" href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>;

// ------------------------------------------------------------
// Adatkezelési tájékoztató
// ------------------------------------------------------------
export function PrivacyPage() {
  return (
    <LegalLayout kicker="Adatvédelem" title="Adatkezelési tájékoztató">
      <p>
        Ez a tájékoztató azt írja le, milyen személyes adatokat kezel a FootballHu, mire használja
        őket, és milyen jogaid vannak. Hatályos: {OPERATOR.effectiveDate}
      </p>

      <Section title="1. Ki kezeli az adataidat?">
        <dl>
          <Row label="Adatkezelő">{OPERATOR.name}</Row>
          {OPERATOR.address && <Row label="Postai cím">{OPERATOR.address}</Row>}
          <Row label="Kapcsolat">{mail}</Row>
        </dl>
        <p>
          A FootballHu egyetemi szakdolgozati projekt (Széchenyi István Egyetem, gazdaságinformatika
          szak). Adatvédelmi kérdésben a fenti e-mail címen lehet minket elérni.
        </p>
      </Section>

      <Section title="2. Milyen adatokat, mire és meddig kezelünk?">
        <dl>
          <Row label="Felhasználói fiók">
            E-mail cím, megjelenített név és a jelszó (csak visszafejthetetlen, sózott hash formában).
            Cél: regisztráció, belépés, hirdetésfeladás. Jogalap: a szolgáltatás nyújtása
            (GDPR 6. cikk (1) b)). Megőrzés: a fiók törléséig.
          </Row>
          <Row label="Használtcipő-hirdetés">
            A hirdetett modell, méret, állapot, ár, település, leírás, fényképek, az esetleges
            Vinted-hivatkozás, valamint a megadott név és elérhetőségek (telefon, e-mail, közösségi
            média, preferált csatorna). A név, a leírás és a képek mindenki számára láthatók, az
            elérhetőségeket csak bejelentkezett felhasználók láthatják, és csak a hirdetés
            megjelenése alatt. A feltöltés előtt a képekből eltávolítjuk a helyadatokat (EXIF).
            Cél: a hirdetés moderálása, közzététele és a vevők kapcsolatfelvétele. Jogalap: a
            szolgáltatás nyújtása (GDPR 6. cikk (1) b)), az elérhetőségek megjelenítésénél a
            hozzájárulásod (a)), amelyet a hirdetés törlésével bármikor visszavonhatsz. Megőrzés: a
            hirdetés vagy a fiók törléséig; a hirdetés törlésekor a képeket is töröljük.
          </Row>
          <Row label="BootsFinder">
            A kérdőívre adott válaszaid, a nem kötelező szöveges leírás, valamint ha értékeled az
            ajánlást, az értékelés és a megjegyzés. Ha be vagy jelentkezve, a kitöltés a fiókodhoz
            kapcsolódik. Cél: az ajánlás elkészítése, illetve az ajánló értékelése és fejlesztése.
            Jogalap: a szolgáltatás nyújtása (b) és az ajánló fejlesztéséhez fűződő jogos érdek
            (GDPR 6. cikk (1) f)). Megőrzés: legfeljebb 12 hónapig, utána töröljük vagy
            anonimizáljuk.
          </Row>
          <Row label="Kapcsolatfelvétel">
            Ha e-mailt írsz nekünk, a leveled tartalmát és az e-mail címedet a megválaszoláshoz
            használjuk. Jogalap: jogos érdek (f). Megőrzés: az ügy lezárásáig.
          </Row>
          <Row label="Kattintásstatisztika">
            Azt számoljuk, hány kattintás érkezik egy-egy webshopajánlatra. Ehhez nem tárolunk
            IP-címet, böngészőazonosítót vagy felhasználót, így ez nem személyes adat.
          </Row>
          <Row label="Technikai naplók">
            A tárhelyszolgáltató (Cloudflare) a biztonságos működéshez ideiglenesen kezelheti a
            kérések technikai adatait (például IP-cím).
          </Row>
        </dl>
      </Section>

      <Section title="3. Mesterséges intelligencia a BootsFinderben">
        <p>
          Az ajánlás elkészítéséhez a válaszaidat és a szöveges leírásodat egy külső
          mesterségesintelligencia-szolgáltatás dolgozza fel: elsődlegesen az Anthropic Claude
          modellje, ha az nem érhető el, a Cloudflare Workers AI. A modell csak a válaszaidat és a
          katalógus adatait kapja meg, a nevedet és az e-mail címedet nem. Kérjük, a szöveges
          mezőbe ne írj személyes adatot. Az MI által írt indoklás tévedhet; az oldalon mindig
          jelöljük, ha egy szöveget MI írt.
        </p>
      </Section>

      <Section title="4. Kik férnek hozzá az adatokhoz? (adatfeldolgozók)">
        <dl>
          <Row label="Cloudflare, Inc. (USA)">Tárhely, adatbázis, e-mail-továbbítás, Workers AI.</Row>
          <Row label="Anthropic PBC (USA)">A BootsFinder MI-alapú rangsorolása (Claude API).</Row>
          <Row label="Google LLC (USA)">Az {OPERATOR.email} címre érkező levelek kezelése (Gmail).</Row>
        </dl>
        <p>
          Ezek a szolgáltatók az Európai Unión kívül (az Egyesült Államokban) is kezelhetik az
          adatokat. A továbbítás az általuk alkalmazott garanciák (például az EU–USA adatvédelmi
          keret vagy általános szerződési feltételek) alapján történik. Az adatokat nem adjuk el,
          és hirdetési célra nem használjuk.
        </p>
      </Section>

      <Section title="5. Sütik">
        <p>
          Egyetlen sütit használunk: a bejelentkezéshez szükséges <code>token</code> sütit
          (HttpOnly, legfeljebb 7 napig érvényes). Ez a működéshez feltétlenül szükséges, ezért nem
          kér hozzájárulást. Analitikai vagy hirdetési sütit nem használunk.
        </p>
      </Section>

      <Section title="6. Milyen jogaid vannak?">
        <p>
          Kérheted, hogy tájékoztassunk az adataidról, és hogy helyesbítsük, töröljük vagy
          korlátozzuk azok kezelését. Kérheted az adataid géppel olvasható formában történő
          kiadását, és tiltakozhatsz a jogos érdeken alapuló adatkezelés ellen. Kérésedet a {mail}{" "}
          címre küldd; legkésőbb egy hónapon belül válaszolunk.
        </p>
        <p>
          Ha úgy érzed, hogy megsértettük a jogaidat, panaszt tehetsz a Nemzeti Adatvédelmi és
          Információszabadság Hatóságnál (NAIH, 1055 Budapest, Falk Miksa utca 9–11.,{" "}
          <a className="text-indigo-300 hover:text-indigo-200" href="https://naih.hu" target="_blank" rel="noreferrer">naih.hu</a>
          ), vagy bírósághoz fordulhatsz.
        </p>
      </Section>
    </LegalLayout>
  );
}

// ------------------------------------------------------------
// Impresszum
// ------------------------------------------------------------
export function ImprintPage() {
  return (
    <LegalLayout kicker="Jogi információk" title="Impresszum">
      <dl>
        <Row label="Üzemeltető">{OPERATOR.name} (magánszemély)</Row>
        {OPERATOR.address && <Row label="Postai cím">{OPERATOR.address}</Row>}
        <Row label="E-mail">{mail}</Row>
        <Row label="Tárhelyszolgáltató">{HOST}</Row>
      </dl>

      <Section title="A szolgáltatásról">
        <p>
          A FootballHu futballcipőkre szakosodott ár-összehasonlító és ajánló oldal, a Széchenyi
          István Egyetem gazdaságinformatika szakos szakdolgozati projektje. Az oldal nem webáruház:
          a vásárlás minden esetben a webshopban történik, annak feltételei szerint.
        </p>
        <p>
          Az árak és a készletinformációk tájékoztató jellegűek, a legutóbbi frissítés időpontjában
          érvényesek; a pontos árat és készletet mindig a webshopban érdemes ellenőrizni.
        </p>
      </Section>

      <Section title="Honnan származnak az árak?">
        <p>
          Az árakat két úton gyűjtjük: a webshop által küldött termékfeedből, vagy a webshop
          nyilvános termékoldalairól. Utóbbi esetben csak tényadatot veszünk át (terméknév, ár,
          készlet, méret, a termékoldal címe), valamint a termékkép címét. A termékleírásból
          legfeljebb a kategória- és talpjelölést olvassuk ki; a leírás szövegét, az értékeléseket
          és más szerzői tartalmat nem tároljuk. A gyűjtés a webshop robots.txt fájljának
          szabályait betartja, kis gyakorisággal fut, és a gyűjtő megnevezi magát (FootballHuBot).
        </p>
        <p>
          A modellek képe a webshop oldaláról töltődik be, a webshop megnevezésével; a képet mi
          nem tároljuk. A képek felhasználási joga a webshopé, illetve a gyártóé.
        </p>
        <p>
          Ha webshopként nem szeretnéd, hogy az adataid itt megjelenjenek, írj a {mail} címre:
          a webshopot egy napon belül elrejtjük, és a gyűjtést leállítjuk. A webshopok számára
          szívesen biztosítunk termékfeedes együttműködést is.
        </p>
        <p>
          A webshopokra mutató hivatkozások egy része partnerhivatkozás lehet: ha ezeken keresztül
          vásárolsz, a FootballHu jutalékot kaphat. Ez az árat nem befolyásolja.
        </p>
      </Section>

      <p className="text-meta text-gray-500">
        Az adatkezelésről az <Link className="text-indigo-300 hover:text-indigo-200" to="/adatvedelem">adatkezelési tájékoztatóban</Link> olvashatsz.
      </p>
    </LegalLayout>
  );
}
