# Budget

Het huishoudboekje voor thuis: zien waar het geld heen gaat, per categorie een budget afspreken en
een melding op de telefoon krijgen als een budget bijna op is of overschreden wordt.

De app staat op `https://budget.vdzonsoftware.nl` en is een webapp die je op je telefoon op het
beginscherm zet (PWA). Iedereen die mag inloggen werkt in hetzelfde huishoudboekje.

## Hoe het werkt

- **Bankgegevens** komen uit [robberts-assistent](https://github.com/robbertvdzon/robberts-assistent).
  Die praat als enige met de bank. Deze app haalt elk halfuur de boekingen op via
  `GET /api/v1/internal/banking/ledger` (cluster-intern, alleen lezen, gedeeld geheim) en bewaart
  een eigen kopie. Er gaat niets terug.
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
- **Toelichting**: elke categorie heeft een korte tekst die zegt waar hij voor is. Die staat bij
  de budgetten, op het scherm van de categorie en bij het kiezen van een categorie, en is aan te passen.
- **De pagina van een categorie** laat zien waar het geld heen ging. Overzicht, Categorieën,
  Budgetten en Vaste lasten komen allemaal op dezelfde pagina uit. Je kiest *Laatste 12 maanden* of
  *Eén maand*; de staven per maand zijn zelf de keuze van de maand, en de stippellijn is het
  gemiddelde over de volle maanden (niet de lopende maand en niet de eerste, halve maand met
  gegevens). Eronder staan de tegenpartijen van de gekozen periode, de duurste bovenaan. Een
  tegenpartij klapt open voor de betalingen, hoe ze hier kwamen (eigen regel, herkend door de
  app, zelf gekozen) en *Andere categorie…*. Dat verhuist alles wat er van die tegenpartij in de
  categorie staat naar een andere: een eigen regel verhuist mee, een losse keuze blijft een
  losse keuze, en wat de app zelf herkende krijgt een regel die de rest van die tegenpartij met
  rust laat. Eén keer ongedaan maken zet alles terug. Bij één maand staat ook het budget van
  die maand, met een link naar Budgetten. Komt een tegenpartij vast terug, dan staat erbij of
  dat bedrag in het budget staat, met *Zet in het budget*.
- **Vaste lasten** leidt de app af uit de betalingen zelf: wat bij één tegenpartij elke maand, elk
  kwartaal, elk halfjaar of elk jaar terugkomt (`recurring.ts`). Pinbetalingen tellen niet mee. Soms is
  een ritme toeval (een bestelling die elke maand terugkomt): het kruisje achter een vaste last
  haalt hem weg, en onderaan het scherm staat wat is weggehaald, met *Terugzetten*. De keuze geldt
  per tegenpartij, categorie en reeks. Bij elke vaste last staat of hij in het budget staat, en
  anders een knop om hem erin te zetten. Op dezelfde manier herkent de app wat er vast binnenkomt
  (salaris, een uitkering, een toeslag); dat staat bij de inkomsten op het scherm Budgetten.
- **Terug** in de browser of op de telefoon brengt je terug op dezelfde plek in de lijst; een
  nieuwe pagina begint bovenaan.
- **Budget per maand** bestaat uit drie soorten bedragen: wat elke maand vast terugkomt (hypotheek,
  abonnement), wat in een bepaalde maand valt (een jaarpremie, een kwartaalnota, een vakantie) en
  een wisselend bedrag voor de rest. Alleen het wisselende bedrag vul je in; de vaste bedragen
  hebben een ritme (eenmalig, elke maand, elk kwartaal, halfjaar of jaar) en een eerste maand, en
  tellen mee in de maand waarin ze vallen. Het scherm Budgetten toont per categorie één regel,
  met een bereik en een gemiddelde als de maanden verschillen, gerekend over de komende twaalf
  maanden. Opengeklapt staan de vaste bedragen in twee groepen, *Vast, elke maand* en *Vast, niet
  elke maand*, elk met twee kolommen (wat er in werkelijkheid betaald wordt en wat er in het
  budget staat) en een eigen som per maand. Wat niet elke maand komt, heeft een label met het
  ritme (kwartaal, halfjaar, jaar, eenmalig), de maanden waarin het valt en wat het per maand is.
  Boven de lijst staat waar het gemiddelde uit bestaat: elke maand, periodiek en wisselend. Rekent
  het budget met veel meer dan er aan een tegenpartij betaald is (een jaarbedrag dat op *elke
  maand* staat), dan staat dat erbij, met *Zet op elk jaar in …* als één betaling bij het bedrag
  past. Daaronder staat wat de app herkent
  maar nog niet begroot is (*Zet in het budget*, of *Geen vaste last*). Het wisselende bedrag gaat
  bij overnemen evenveel omlaag, zodat niets dubbel telt. Een bedrag dat na een prijswijziging
  niet meer klopt, is met één tik gelijk te zetten; bij een bedrag dat niet meer wordt
  afgeschreven staat een waarschuwing met *Haal uit het budget* (alleen als de betalingen eerst
  in dat ritme kwamen; wie onregelmatig betaalt, is niet gestopt omdat het even stil is). Onder
  het wisselende bedrag staat *Niet bij Vast*: de tegenpartijen van de categorie die niet in de
  lijst Vast staan, met wat er gemiddeld per maand heen ging. Dat is het verschil tussen wat je
  uitgaf en wat er vast begroot is. Met *Zet bij Vast* maak je er een vast bedrag van; het venster
  is dan al ingevuld en het wisselende bedrag gaat evenveel omlaag. Het voorstel volgt de
  betalingen: bij een paar losse betalingen wordt elke betaling een eigen bedrag dat elk jaar in
  dezelfde maand terugkomt (de naam is per regel aan te passen, een regel is uit te vinken; wat aan de kassa is gepind staat
  al uit), bij
  betalingen in de meeste maanden is het één bedrag per maand; je kunt in het venster wisselen.
  Zo'n jaarbedrag toont in de lijst Vast de betaling uit zijn eigen maand. Herkent de app later
  één reeks in twee betalingen van dezelfde dag die elk apart begroot zijn, dan telt die als al
  begroot. Bij categorieën die vooral
  wisselen klapt die lijst pas uit als je erom vraagt. Onderaan staat aan wie het geld
  de laatste twaalf maanden ging, de vijf duurste tegenpartijen eerst. Het voorstel voor het
  wisselende bedrag gaat uit van hetzelfde gemiddelde als de stippellijn op de pagina van de
  categorie.
- **Jaaroverzicht** (in het menu onder Budgetten) zet per maand naast elkaar wat er volgens het
  budget binnenkomt en uitgaat, en zegt per maand en voor het hele jaar of dat uitkomt. De staven
  zijn de begrote uitgaven, het streepje de begrote inkomsten; voor maanden die al begonnen zijn
  staat erbij wat er in werkelijkheid is uitgegeven en binnengekomen. Ook de komende twee jaar
  zijn te bekijken. Wat niet elke maand komt, wijzig je bij Budgetten.
- **Inkomsten** hebben net zo'n budget als uitgaven: een vast bedrag per maand (salaris), een
  bedrag in een bepaalde maand (vakantiegeld), iets eenmaligs (een teruggave van de belasting) en
  een wisselend bedrag (omzet). Bovenaan Budgetten staat *Komen we uit?*: inkomsten min uitgaven
  over de komende twaalf maanden, per maand of per jaar. Meldingen gaan alleen over uitgaven.
- **Bezuinigingsplannen** zijn varianten van het budget (bovenaan Budgetten, *+ Plan*). In een plan
  zet je een vaste last op stoppen, tik je een bedrag aan om het te verlagen, of geef je een
  categorie een lager wisselend bedrag; per categorie staat erbij hoeveel dat per maand scheelt
  en bovenaan of je dan uitkomt. Het budget zelf verandert pas met *Doorvoeren*. Het
  jaaroverzicht zet het budget en alle plannen naast elkaar, per maand en per jaar. Na het
  doorvoeren houdt de app in de gaten waarmee gestopt is: schrijft de tegenpartij toch weer af,
  dan komt er een melding, en in de categorie staat het onder *Gestopt*.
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
| `BUDGET_SERVICE_TOKEN` | Gedeeld geheim met robberts-assistent (daar `RA_BUDGET_TOKEN`). |
| `BUDGET_VAPID_PUBLIC` / `BUDGET_VAPID_PRIVATE` | Sleutelpaar voor web push. Wisselen betekent: iedereen zet meldingen opnieuw aan. |
| `BUDGET_DB_NAME` / `BUDGET_DB_PASSWORD` | Database op de centrale PostgreSQL (`budget_prod`). |

## Op de telefoon zetten

- **iPhone**: open de site in Safari, kies Deel › *Zet op beginscherm*, open de app vanaf het
  beginscherm en zet daar onder *Meer › Meldingen* de meldingen aan. Op iOS werken meldingen alleen
  vanuit de app op het beginscherm.
- **Android**: open de site in Chrome, kies *App installeren* en zet onder *Meer › Meldingen* de
  meldingen aan.
