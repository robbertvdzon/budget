# Budget

Het huishoudboekje voor thuis: zien waar het geld heen gaat, per categorie een budget afspreken en
een melding op de telefoon krijgen als een budget bijna op is of overschreden wordt.

De app staat op `https://budget.vdzonsoftware.nl` en is een webapp die je op je telefoon op het
beginscherm zet (PWA). Iedereen die mag inloggen werkt in hetzelfde huishoudboekje.

## Hoe het werkt

- **Bankgegevens** haalt de app zelf op via Enable Banking (alleen lezen, vier keer per dag; `bank/`):
  bij ABN AMRO, Revolut en Trade Republic (`Bank` in `EnableBanking.kt`). Koppelen en toestemming
  vernieuwen gaat per bank onder *Meer › Rekeningen*; bij de bank kies je welke rekeningen je deelt.
  Wat nog in behandeling is staat er met een label bij en telt al mee; zodra de bank het boekt, vervangt de boeking die regel.
  ABN AMRO boekt een betaling van een weekend of feestdag pas op de volgende werkdag; de app toont de dag van de betaling zelf.
  De app rekent in euro's: een boeking in een andere valuta slaat hij over en meldt hij op dat scherm.
  [robberts-assistent](https://github.com/robbertvdzon/robberts-assistent) haalt zijn boekingen hier op
  (`/api/v1/internal/bank/*`) en krijgt alleen de rekeningen van ABN AMRO.
- **Creditcard**: de bank geeft van een creditcard alleen de afrekening per maand door. De losse
  aankopen lees je zelf in onder *Meer › Rekeningen › Creditcard*: kies het afschrift (pdf) dat je
  bij ICS downloadt, één of meer tegelijk. Elke aankoop staat daarna als gewone betaling onder een
  eigen rekening voor de kaart en wordt net zo herkend en ingedeeld als de rest. De afschrijving
  van precies dat afschrift op de bankrekening valt dan onder *Eigen rekeningen*, zodat niets
  dubbel telt; van maanden zonder ingelezen afschrift blijft de afrekening gewoon in *Creditcard*
  staan. Een afschrift nog eens inlezen voegt niets toe, en een bestand waarvan de regels niet
  optellen tot het totaal op het afschrift wordt geweigerd (`CardStatements.kt`).
- **Herkennen**: de ingebouwde herkenning (`Knowledge.kt`) en de indeling van robberts-assistent geven
  de meeste betalingen vanzelf een categorie. Dat telt meteen als ingedeeld; in de app is het per
  categorie te controleren en te verplaatsen, maar bevestigen hoeft niet.
- **Indelen** hoeft alleen voor wat de app niet herkent. Zulke uitgaven staan in de categorie
  *Nog te beoordelen* (met een eigen budget als je dat wilt). Kies je voor een tegenpartij een
  categorie, dan maakt de app een regel en vallen alle betalingen van die tegenpartij, ook
  toekomstige, in die categorie. Tegenpartijen waar het doel per keer verschilt (Tikkie, PayPal)
  deel je per betaling in.
- **Regels** hebben geen volgorde: de meest specifieke regel wint (tegenpartij, tekst, af/bij,
  rekening, bedrag). Een eigen keuze voor één betaling gaat altijd voor, en elke regel gaat voor de
  ingebouwde herkenning.
- **Eén categorie voor een hele rekening**: een regel met alleen een rekening vangt alles wat
  daar binnenkomt of afgaat, bijvoorbeeld de omzet op een zakelijke rekening. In te stellen bij
  Rekeningen. Overboekingen tussen eigen rekeningen en regels voor een bepaalde tegenpartij gaan voor.
- **Toelichting**: elke categorie heeft een korte tekst die zegt waar hij voor is. Die staat op
  de pagina van de categorie en bij het kiezen van een categorie, en is aan te passen.
- **Categorieën** is één tabel met alle categorieën (`screens/Categories.tsx`, de rekenlaag staat
  in `outlook.ts`). Per categorie staan vier bedragen naast elkaar, per maand of per jaar:
  *Uitgegeven* (het gemiddelde over de volle maanden van de laatste twaalf maanden of van een
  kalenderjaar; per jaar het totaal), *Als je niets doet* (wat terugkomt tegen de prijs van nu,
  plus het gemiddelde van al het andere), *Budget* en het gekozen *besparingsplan* (beide het
  gemiddelde over de komende twaalf maanden). De laatste kolom zegt wat het plan, of zonder plan
  het budget, scheelt met niets doen. Onderaan staan de uitgaven samen en *Over of tekort*. Een
  categorie zonder budget staat er als *geen* en telt in de besparing niet mee. Onder de tabel
  staan het gekozen plan (doorvoeren, naam wijzigen, kopie, verwijderen) en de komende twaalf
  maanden als staven, met een streep voor de inkomsten; een maand aanwijzen toont wat er dan
  bij komt. Met *Volgorde* zet je de categorieën met pijlen in een andere volgorde, met
  *+ Categorie* maak je er een bij. Op een telefoon blijven de kolommen budget en plan over.
- **De pagina van een categorie** (`screens/CategoryPage.tsx`) is één hele pagina met bovenaan
  dezelfde vier bedragen en daaronder drie tabbladen. Het tabblad, de maand en de tegenpartij
  staan in het adres.
  - *Overzicht*: waar ging het geld heen? Je kiest *Laatste 12 maanden* of *Eén maand*; de staven
    per maand zijn zelf de keuze van de maand, en de stippellijn is het gemiddelde over de volle
    maanden (niet de lopende maand en niet de eerste, halve maand met gegevens). Eronder staan de
    tegenpartijen van de gekozen periode, de duurste bovenaan. Een tegenpartij klapt open voor de
    laatste betalingen, hoe ze hier kwamen en *Andere categorie…*.
  - *Budget en besparing*: één tabel met alles wat terugkomt, in twee groepen: *Terugkerend, elke
    maand* en *Terugkerend, niet elke maand*. Wat niet elke maand komt, heeft een label met het
    ritme (kwartaal, halfjaar, jaar, eenmalig), de maanden waarin het valt, het bedrag per keer
    ("per jaar") en wat dat per maand is. Per regel staan wat er betaald wordt, wat dat per maand
    is, een invulvak voor het budget en een invulvak voor het plan; een bedrag bewaart zodra je het
    vak verlaat. In het plan vul je een lager bedrag in of kies je *stop*; een leeg vak volgt het
    budget. Een reeks die de app herkent maar die nog niet in het budget staat, heeft *+ Neem
    over* of *Geen vaste last*. Daaronder staat één regel *Al het andere* met de tegenpartijen
    zonder vast ritme, een budget per maand of per jaar en een bedrag voor het plan; met
    *+ Maak terugkerend* wordt zo'n tegenpartij een eigen regel (bij een paar losse betalingen
    elk een eigen jaarbedrag in de maand waarin het werd betaald). De regels tellen op tot *Als je
    niets doet*: elke betaling telt één keer, en een reeks die is opgehouden telt niet meer mee.
    Waarschuwingen blijven: een prijs die is veranderd (*Zet het budget op …*), een bedrag dat
    niet meer wordt afgeschreven (*Haal uit het budget*) en een jaarbedrag dat op *elke maand*
    staat (*Zet op elk jaar in …*). Boven de tabel staan de komende twaalf maanden als de
    maanden van elkaar verschillen. Onderaan staat wat *Gestopt* is en wat je als *Geen vaste
    last* hebt weggehaald, met *Terugzetten*.
  - *Betalingen*: alles wat in de categorie zit, met zoeken en een keuze voor maand en
    tegenpartij. Vink betalingen aan en kies *Verplaats naar…*: alleen die betalingen, of
    voortaan alles van die tegenpartij. Bij "altijd" verhuist een eigen regel mee, blijft een
    losse keuze een losse keuze en krijgt de rest een regel die andere categorieën met rust
    laat. Eén keer ongedaan maken zet alles terug.
- **Terugkerende bedragen** leidt de app af uit de betalingen zelf: wat bij één tegenpartij elke
  maand, elk kwartaal, elk halfjaar of elk jaar terugkomt (`recurring.ts`). Pinbetalingen tellen
  niet mee. Op dezelfde manier herkent de app wat er vast binnenkomt (salaris, een uitkering, een
  toeslag).
- **Terug** in de browser of op de telefoon brengt je terug op dezelfde plek in de lijst; een
  nieuwe pagina begint bovenaan.
- **Budget per maand** bestaat uit drie soorten bedragen: wat elke maand terugkomt (hypotheek,
  abonnement), wat in een bepaalde maand valt (een jaarpremie, een kwartaalnota, een vakantie) en
  een bedrag voor al het andere. De terugkerende bedragen hebben een ritme (eenmalig, elke maand,
  elk kwartaal, halfjaar of jaar) en een eerste maand, en tellen mee in de maand waarin ze vallen.
- **Inkomsten** hebben net zo'n budget als uitgaven: een bedrag per maand (salaris), een bedrag in
  een bepaalde maand (vakantiegeld), iets eenmaligs (een teruggave van de belasting) en een
  bedrag voor al het andere (omzet). Meldingen gaan alleen over uitgaven.
- **Besparingsplannen** zijn varianten van het budget (*+ Besparingsplan* boven de tabel). Je vult
  een plan per categorie in, op het tabblad *Budget en besparing*. Het budget zelf verandert pas
  met *Doorvoeren in het budget*. Daarna houdt de app in de gaten waarmee gestopt is: schrijft de
  tegenpartij toch weer af, dan komt er een melding, en in de categorie staat het onder *Gestopt*.
- **Oude adressen** (`#/vast`, `#/jaar`, `#/meer/budgetten`, `#/meer/categorieen`) komen uit op de
  tabel of op de pagina van de categorie.
- **Vast of wisselend**: een categorie telt als vaste lasten als wat er vast in het budget staat
  minstens zo groot is als het wisselende bedrag, of als je dat zelf zo instelt. Het overzicht
  houdt de twee uit elkaar: het grote getal is wat er in de wisselende budgetten nog te besteden
  is; bij vaste lasten staat wat er al is afgeschreven.
- **Meldingen** gaan als web push naar elk toestel waarop ze zijn aangezet: bij de
  waarschuwingsgrens (standaard 80%), bij overschrijding, en als de app een aantal betalingen
  niet kan indelen. Bij vaste lasten is "bijna op" geen nieuws; daar komt alleen een bericht als
  het meer wordt dan begroot. Alleen een nieuwe boeking geeft een bericht, een eigen wijziging niet.
  Ook een afschrijving van iets waarmee je via een bezuinigingsplan gestopt bent, geeft een bericht.
  Een melding over een budget opent de categorie op de maand waar ze over gaat.
- **Ons geld** (*Meer › Ons geld*): alle rekeningen in groepen (betaalrekeningen, spaargeld en beleggingen; pensioen staat los onderaan en telt niet in het totaal) met een
  totaal per groep. Hier geef je een rekening een eigen naam en kies je waar het geld voor is.
- **Vooruitblik** (*Meer › Vooruitblik*, `plan/`): de stand per maand voor het komende jaar. Begint bij wat er
  nu op de betaalrekeningen en spaarrekeningen staat en telt het budget erbij op; in de lopende maand alleen wat
  nog moet komen. Wat niet in het budget staat (pensioeninleg, minder salaris in de zomer) vul je apart in.
  Kies je een vaste rekening, dan telt het minimum ook het spaargeld mee.
  Je stelt één bedrag in: wat er op het *laagste punt* van dat jaar nog op de betaalrekeningen samen moet staan
  (standaard € 15.000). Spaargeld, beleggingen en pensioen tellen daar niet in mee. De app zegt hoeveel je kunt
  missen of hoeveel erbij moet. De grafiek toont de stand als lijn, met inkomsten en uitgaven als staven. Rentes vul je zelf in.
- **Beleggingen en pensioen** (*Meer › Beleggingen*, `plan/QuarterReports.kt` en `plan/Investments.kt`): leest de
  kwartaalrapporten van Brand New Day uit de pdf (kiezen bij *Rekeningen* of op de pagina zelf). Per rekening zie je
  waarde, inleg, rendement en kosten per kwartaal. Een rapport telt alleen mee als begin + inleg + rendement het
  eindbedrag geeft. De rekening komt vanzelf in de vooruitblik met de stand van het nieuwste rapport; vul je zelf
  een nieuwere stand in, dan blijft die staan tot er een later rapport is. De pdf zelf wordt niet bewaard.
- **Op schema of niet** (`plan/Flow.kt`): met een vaste rekening ingesteld volgt de app het geld langs drie
  rekeningen: inkomen naar de vaste rekening, alles boven het maximum naar het spaargeld, en vandaar elke dag een
  vast bedrag naar de rekening om mee te betalen. De bank doet de overboekingen; de app kijkt alleen mee. "Op
  schema" vergelijkt inkomsten en uitgaven sinds januari met het budget, dus verschuiven tussen rekeningen telt niet.
- **Acties**: elk uur overdag kijkt de app of er iets moet gebeuren (te weinig op een rekening, een overboeking die
  stopt, een oude stand, een toestemming die verloopt). Elke actie geeft één mail en pushbericht, en na een week
  opnieuw als hij er nog is. Wat pas over meer dan een maand speelt,
  staat alleen in de maandmail.
- **Facturen** in de vooruitblik komen alleen-lezen uit de facturatie-app. Een openstaande factuur telt zonder
  btw mee rond de dag waarop die klant meestal betaalt; na zestig dagen te laat telt hij niet meer. Zonder
  factuur geldt het bedrag uit het budget, als schatting.
- **Maandmail** (*Meer › Maandmail*): op de 3e van de maand, of uiterlijk de 10e als het eerder niet lukte, naar
  wie je kiest uit de mensen die mogen inloggen, op een mailadres naar keuze. Er staat een voorbeeld in beeld, en je stuurt er jezelf een
  testmail mee. Bovenaan staat of de maand beter of slechter ging dan het budget, hoe het jaarplan ervoor staat en of
  er iets moet gebeuren. Elke categorie heeft een balk: groen tot waar je mag zijn, een streep waar je bent, rood wat te
  veel is; het Overzicht toont dezelfde balken. Een tik op een balk opent de betalingen van die categorie in die maand. In de lopende maand gaat groen bij wisselende uitgaven naar de dagen, en
  bij vaste lasten naar wat er de vorige keer op die dag al af was (`plan/Pace.kt` en `expectedBy` in `store.ts` rekenen
  hetzelfde). Het voorbeeld en de testmail kunnen ook over de lopende maand gaan; de echte mail gaat over de vorige.
  De volgorde is: oordelen en acties, waar jullie op kunnen sturen, het verloop, wat eraan komt, alle categorieën, en onderaan
  de facturen die te laat zijn of nog open staan.
  Verder het verwachte verloop van de vaste en de dagelijkse rekening voor vier maanden
  (`plan/Outlook.kt`), als png in de mail (`plan/MailChart.kt`). Versturen kan pas met `BUDGET_MAIL_*` in `secrets.env` (zie `secrets.example.env`).

## Opbouw

| Map | Wat |
|---|---|
| `budget-backend/` | Kotlin, Spring Boot, JdbcTemplate + Flyway. PostgreSQL in het cluster, lokaal een H2-bestand. |
| `budget-web/` | TypeScript + React + Vite. Geen UI-bibliotheek; één stylesheet, licht en donker. |
| `deploy/` | Kustomize-manifesten voor OpenShift en `seal-secrets.sh`. |

De app haalt het hele grootboek in één keer op (`GET /api/v1/ledger`) en rekent overzichten,
zoeken en de nakijklijst zelf uit. Elke wijziging geeft de gewijzigde betalingen terug plus een
code om haar ongedaan te maken.

## Lokaal draaien

Zonder instellingen draait alles met voorbeeldgegevens en zonder Google-login:

```bash
cd budget-backend && BUDGET_PREVIEW_SKIP_GOOGLE_AUTH=true PORT=8792 mvn spring-boot:run
```

```bash
cd budget-web && npm install && npm run dev
```

De app staat dan op `http://127.0.0.1:8091` en stuurt `/api` door naar de backend op poort 8792.

Met echte gegevens: zet `BUDGET_SERVICE_TOKEN` in `secrets.env` (sjabloon: `secrets.example.env`)
en wijs `BUDGET_ASSISTANT_BASE_URL` naar een robberts-assistent-backend. De lokale database
(`budget-backend/data/`) bevat dan echte bankgegevens en staat daarom in `.gitignore`.

## Testen

```bash
cd budget-backend && mvn test
```

```bash
cd budget-web && npm test && npm run build
```

`BudgetApiTest` draait standaard op H2. Tegen een echte, lege PostgreSQL:
`TEST_DB_URL=jdbc:postgresql://127.0.0.1:5432/budget_test TEST_DB_USER=… TEST_DB_PASSWORD=… mvn test -Dtest=BudgetApiTest`.

## Uitrollen

Een push naar `main` bouwt de images (GitHub Actions), zet de nieuwe tag in
`deploy/base/kustomization.yaml` en ArgoCD rolt die uit in de namespace `budget`. Reken op vijf tot
tien minuten.

Geheimen staan lokaal in `secrets.env` en versleuteld in `deploy/base/sealed-*.yaml`. Na een
wijziging: `./deploy/seal-secrets.sh` en de gewijzigde bestanden committen.

| Sleutel | Waarvoor |
|---|---|
| `BUDGET_GOOGLE_CLIENT_ID` | OAuth-web-client "Robberts applicaties". De origin van de site moet daar bij *Authorized JavaScript origins* staan. |
| `BUDGET_ALLOWED_EMAILS` | Google-accounts die mogen inloggen. |
| `BUDGET_REMEMBER_SECRET` | Ondertekent de eigen sessie (90 dagen). |
| `BUDGET_SERVICE_TOKEN` | Gedeeld geheim met robberts-assistent (daar `RA_BUDGET_TOKEN`), beide richtingen. |
| `BUDGET_BANKING_APP_ID` / `BUDGET_BANKING_PRIVATE_KEY` | Enable Banking-app (dezelfde als robberts-assistent); de sleutel als PKCS#8-base64 op één regel. De terugkeer-URL `https://budget.vdzonsoftware.nl/api/v1/bank/callback` moet in de Enable Banking-app staan. |
| `BUDGET_VAPID_PUBLIC` / `BUDGET_VAPID_PRIVATE` | Sleutelpaar voor web push. Wisselen betekent: iedereen zet meldingen opnieuw aan. |
| `BUDGET_DB_NAME` / `BUDGET_DB_PASSWORD` | Database op de centrale PostgreSQL (`budget_prod`). |

## Op de telefoon zetten

- **iPhone**: open de site in Safari, kies Deel › *Zet op beginscherm*, open de app vanaf het
  beginscherm en zet daar onder *Meer › Meldingen* de meldingen aan. Op iOS werken meldingen alleen
  vanuit de app op het beginscherm.
- **Android**: open de site in Chrome, kies *App installeren* en zet onder *Meer › Meldingen* de
  meldingen aan.
