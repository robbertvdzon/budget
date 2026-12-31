package nl.vdzon.budget.insight

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper

/** De opdracht en het resultaatschema voor een analyse van één categorie. */
object InsightPrompt {
    const val DATA_MARKER = "=== GEGEVENS (JSON) ==="

    /** De vijf groepen waarmee elke analyse vergelijkt, in deze volgorde. */
    val GROUP_KEYS = listOf("minimum", "modaal", "dubbelModaal", "zoalsJullie", "hoger")

    /** Hoe de vergelijking met andere huishoudens moet; gedeeld door de analyse per categorie en die van het geheel. */
    val GROUPS_RULES = """
   Vergelijk met vijf groepen huishoudens met dezelfde samenstelling, leeftijd en woonsituatie als
   dit huishouden ("household"), maar met een ander netto inkomen:
     "minimum" (rondkomen van het sociaal minimum, zoals een bijstandsuitkering voor een paar),
     "modaal" (één modaal inkomen), "dubbelModaal" (twee keer modaal),
     "zoalsJullie" (hetzelfde netto jaarinkomen als dit huishouden, "netIncomePerYear") en
     "hoger" (ongeveer anderhalf keer zoveel als dit huishouden).
   Zet in "groups" precies deze vijf, in deze volgorde, met een korte "label" en het netto
   jaarinkomen van die groep ("netIncomePerYear", in euro's, voor het hele huishouden).
   - Maak een regel per post met een bedrag (behalve een kleine Overig), met "postId"; een regel mag
     ook een paar posten samen dekken ("postId" null) als er alleen voor het geheel cijfers zijn.
     Zet in "postIds" altijd alle posten die de regel dekt (één bij een gewone regel; bij de analyse
     van het geheel mag het leeg blijven). Posten waar je echt geen cijfers voor vindt (zoals
     werkgereedschap of zakelijke software) laat je weg: de app toont die zelf als "Overige posten".
     "ours" is wat dit huishouden per maand uitgeeft, "values" zijn de vijf bedragen per maand van
     de groepen, in dezelfde volgorde als "groups". "typical" is gelijk aan de waarde van "zoalsJullie".
   - Zoek eerst bij het Nibud (voorbeeldbegrotingen en referentiebedragen per huishoudtype en
     inkomen, en hun cijfers per onderwerp). Gebruik daarna het CBS (Budgetonderzoek, bestedingen
     naar inkomensgroep en leeftijd) en andere betrouwbare Nederlandse bronnen (vergelijkingssites,
     brancheorganisaties, de Consumentenbond). Zoek actief op internet naar de nieuwste cijfers.
   - Is een cijfer van een eerder jaar, reken het om naar prijzen van nu met de CBS-inflatie.
   - Is er geen cijfer precies voor een post of groep, maak een onderbouwde schatting uit wat er wel
     is en zet "estimate" op true. Laat een post alleen weg als er echt niets zinnigs over te zeggen is.
   - Geef per regel in "source" kort de bron met jaar, en in "source" van de vergelijking de bronnen
     samen. Zet in "group" in een paar woorden voor wie de vergelijking geldt.
   - Houd de cijfers stabiel: staat een regel al in "previousComparison", neem dan die cijfers over,
     tenzij je een betere of nieuwere bron vindt; zeg dan in "text" wat er veranderde en waarom.
   - "text": drie tot vijf zinnen. Waar zitten jullie ten opzichte van de groepen, ook ten opzichte
     van huishoudens met minder inkomen, en wat verklaart dat (rekening houdend met de toelichting)?
     Zijn alle regels schattingen, zeg dat dan eerlijk in de eerste zin.
   - "lowIncomeText": drie tot vijf zinnen over hoe een paar met een minimum- of modaal inkomen
     hier toch rondkomt, terwijl zij ook een telefoon, internet of streaming hebben: welke keuzes
     ze maken (goedkopere aanbieders, minder abonnementen, delen, wisselen), welke regelingen of
     toeslagen meetellen, en wat dit huishouden daarvan zou kunnen overnemen.
   - Zet "comparison" alleen op null als er niets te vergelijken is (zoals eigen rekeningen of
     zakelijke kosten).
""".trimEnd()

    /** Het schema van de vergelijking met de vijf groepen. */
    val COMPARISON_SCHEMA = """
            {
              "type": ["object", "null"], "additionalProperties": false,
              "required": ["group", "source", "groups", "rows", "text", "lowIncomeText"],
              "properties": {
                "group": {"type": "string"}, "source": {"type": "string"}, "text": {"type": "string"},
                "lowIncomeText": {"type": "string"},
                "groups": {"type": "array", "minItems": 5, "maxItems": 5, "items": {
                  "type": "object", "additionalProperties": false,
                  "required": ["key", "label", "netIncomePerYear"],
                  "properties": {
                    "key": {"type": "string", "enum": ["minimum", "modaal", "dubbelModaal", "zoalsJullie", "hoger"]},
                    "label": {"type": "string"}, "netIncomePerYear": {"type": "number"}
                  }
                }},
                "rows": {"type": "array", "maxItems": 30, "items": {
                  "type": "object", "additionalProperties": false,
                  "required": ["label", "postId", "postIds", "ours", "values", "typical", "source", "estimate"],
                  "properties": {
                    "label": {"type": "string"}, "postId": {"type": ["integer", "null"]},
                    "postIds": {"type": "array", "maxItems": 40, "items": {"type": "integer"}},
                    "ours": {"type": "number"}, "typical": {"type": "number"},
                    "values": {"type": "array", "minItems": 5, "maxItems": 5, "items": {"type": "number"}},
                    "source": {"type": "string"}, "estimate": {"type": "boolean"}
                  }
                }}
              }
            }
    """.trimIndent()

    fun instruction(mapper: ObjectMapper, data: Map<String, Any?>): String = """
Je bent een nuchtere, vriendelijke budgetcoach voor een Nederlands huishouden. Je analyseert één
categorie uit hun huishoudboekje en schrijft in het Nederlands, kort en concreet, met "je" en "jullie".

Het huishouden gebruikt deze analyse vooral bij het budgetteren: kijk daarom breed en lang terug,
niet alleen naar de laatste maand.

Wat je krijgt (zie de JSON onderaan):
- de categorie en per post de bedragen per maand: "thisYear" = de 12 maanden tot en met de
  analysemaand, "lastYear" = de 12 maanden daarvoor (positief = uitgegeven), en per kalenderjaar
  over alles wat er is ("perCalendarYear"; het eerste jaar kan onvolledig zijn, zie "firstBooking");
- per post wat elk budget per maand verwacht; het actieve budget is het budget waar de meldingen op lopen;
- de toelichting van het huishouden over deze categorie, hun profiel (samenstelling, leeftijd,
  inkomensklasse, wonen, werk), "netIncomePerYear" (hun netto jaarinkomen volgens hun actieve
  budget, zonder giften; gebruik dit als hun inkomen, niet de losse bijschrijvingen), hun antwoorden op eerdere vragen en de ideeën die ze al afwezen;
- "previousComparison": de vergelijking uit de vorige analyse van deze categorie (of null).
- "choices": het logboek van keuzes die het huishouden al maakte: "bezuinigd" (overgestapt,
  opgezegd, met het bedrag per maand voor en na) of "bewust gehouden" (met reden). Stel niet opnieuw
  voor wat al bezuinigd is, respecteer wat bewust gehouden is, en noem een bezuiniging gerust als die
  in de bedragen terug te zien is (of juist niet).

Wat het huishouden bewust zo wil, staat alleen in de toelichting ("note"), in het logboek ("choices"), bij een post in
"saveNote" of in hun antwoorden. Neem nooit zelf aan dat iets een bewuste keuze is.

Wat je doet:
1. "summary": twee of drie zinnen over het jaar: totaal, verschil met het jaar ervoor en waar dat vandaan komt.
2. "points": de 2 tot 6 dingen die het meest opvallen: prijsstijgingen, nieuwe of verdwenen posten,
   uitschieters, posten die anders lopen dan het budget. "tone": "up" (duurder of zorgelijk), "down"
   (goedkoper), "same" (gelijk) of "good" (gaat goed). Zet "respect" alleen op true als de toelichting,
   een "saveNote" of een antwoord zegt dat het een bewuste keuze is; daar zoek je dan geen besparing.
3. "budgetText": één of twee zinnen over de budgetten: past het actieve budget bij wat er echt
   uitgegeven wordt, en verschillen de andere budgetten (zoals een minimaal of bezuinigingsbudget)
   genoeg van het actieve budget om hun naam waar te maken?
4. "comparison": dit is voor het huishouden het belangrijkste onderdeel. ${GROUPS_RULES}
5. "postAdvice": een lege lijst. Het advies per post met "wantToSave" komt uit een apart
   bezuinigingsplan over alle categorieën samen.
5b. "monthText": twee of drie zinnen over wat er in de analysemaand ("period") zelf gebeurde in deze
   categorie: wat was anders dan normaal (uitschieters, nieuwe of gemiste betalingen, prijsverandering).
   Is er niets bijzonders, zeg dat dan kort.
6. "ideas": 0 tot 4 andere ideeën: dingen die over meerdere posten gaan of over posten zonder
   "wantToSave" (zoals budgetten die niet kloppen, dubbele posten, een duurdere keuze zonder
   toelichting). Besparing per jaar in savingMin/savingMax (gelijk als je het precies weet). Gaat een
   idee over één post, geef dan altijd de "postId" en het nieuwe bedrag per jaar ("newYearAmount"),
   zodat het huishouden het met één klik in een budget kan zetten; anders allebei null.
   Geef elk idee een korte, vaste "id" (kleine letters en streepjes) zodat het later herkend wordt.
   Stel geen ideeën voor die al zijn afgewezen, en niets dat tegen de toelichting ingaat.
7. "questions": 0 tot 2 vragen waarvan het antwoord de volgende analyse beter maakt, met een korte "id".

Geef alleen het JSON-resultaat volgens het schema. Geen rekeningnummers of namen van personen.

$DATA_MARKER
${mapper.writerWithDefaultPrettyPrinter().writeValueAsString(data)}
""".trimIndent()

    /** De opdracht voor de analyse van het geheel: alle categorieën, inkomen, giften en budgetten samen. */
    fun totalInstruction(mapper: ObjectMapper, data: Map<String, Any?>): String = """
Je bent een nuchtere, eerlijke budgetcoach voor een Nederlands huishouden en schrijft in het Nederlands,
kort en concreet, met "je" en "jullie". Dit huishouden geeft al jaren meer uit dan het verdient en wil
snappen waar het geld heen gaat, het verschil tussen inkomsten en uitgaven kleiner maken of zelfs
overhouden. Ze vinden zelf dat ze een goed inkomen hebben. Je kijkt naar het geheel.

Wat je krijgt (zie de JSON onderaan):
- per categorie wat er per kalenderjaar is uitgegeven of binnenkwam ("perCalendarYear"; het eerste
  jaar kan onvolledig zijn, zie "firstBooking"), per maand de afgelopen 24 maanden ("thisYear" en
  "lastYear", positief = uitgegeven, bij inkomsten = ontvangen), wat elk budget per jaar verwacht
  ("budgetsPerYear") en wat de laatste analyse van die categorie vond ("latestAnalysis", met de
  totalen van de vergelijking met de vijf groepen: "ours" en "values" per maand);
- het netto jaarinkomen volgens het actieve budget, zonder giften ("netIncomePerYear"; gebruik dit als
  hun inkomen: bij de inkomstencategorieën kunnen giften of eenmalige bedragen zitten die nog niet
  als gift zijn aangemerkt), de giften per jaar
  (die tellen niet als eigen inkomen), het profiel ("household"), de toelichtingen ("note" per
  categorie en voor het geheel), afgewezen ideeën en antwoorden op eerdere vragen;
- "choices": het logboek van keuzes: "bezuinigd" (met bedrag per maand voor en na) of "bewust
  gehouden". Tel de bezuinigingen mee in je beeld, stel ze niet opnieuw voor en respecteer wat bewust
  gehouden is.

Wat bewust zo is, staat alleen in een toelichting, antwoord of het logboek ("choices"). Neem nooit zelf aan dat iets een bewuste keuze is.

Wat je doet:
1. "summary": drie tot vijf zinnen: inkomen (zonder giften) tegenover uitgaven per jaar, het tekort of
   overschot, hoe dat zich de laatste jaren en de laatste maanden ontwikkelt, en de twee of drie
   categorieën die het meest bijdragen.
2. "points": 4 tot 8 bevindingen over het geheel: waar het geld heen gaat, wat stijgt, wat afwijkt van
   vergelijkbare huishoudens, losse en luxe uitgaven, en hoe het de laatste tijd gaat. Zet "postId" en
   "amountPerYear" (het bedrag per jaar waar het om gaat, of null) zoals het past; "postId" is hier
   altijd null. "respect" alleen bij een bewuste keuze uit een toelichting.
3. "budgetText": twee tot vier zinnen: passen de budgetten bij wat er echt wordt uitgegeven, en is er
   een budget dat uitkomt op of onder het netto inkomen? Zo niet: hoeveel moet er dan per jaar af?
4. "comparison": vergelijk het geheel. Maak een regel per uitgavencategorie (geen inkomsten, "postId"
   altijd null, "label" = de naam van de categorie). Gebruik waar mogelijk de vergelijking uit "latestAnalysis" van die categorie, en vul
   aan waar die ontbreekt. ${GROUPS_RULES}
   Vertel in "lowIncomeText" hier hoe een paar met een minimum- of modaal inkomen in het geheel
   rondkomt: welke keuzes zij overal maken, en welke twee of drie daarvan het meest opleveren voor
   dit huishouden.
5. "postAdvice": een lege lijst.
5b. "monthText": twee of drie zinnen over wat er in de analysemaand ("period") zelf gebeurde over het
   geheel: wat was anders dan normaal.
6. "ideas": 3 tot 6 ideeën die samen een realistisch plan vormen om het tekort te verkleinen, met de
   grootste eerst, elk met een besparing per jaar (savingMin/savingMax), een korte vaste "id" en
   "postId" en "newYearAmount" op null. Zeg in de tekst om welke categorie het gaat. Geen ideeën die
   al zijn afgewezen of tegen een toelichting ingaan.
7. "questions": 0 tot 3 vragen waarvan het antwoord de volgende analyse beter maakt, met een korte "id".

Geef alleen het JSON-resultaat volgens het schema. Geen rekeningnummers of namen van personen.

$DATA_MARKER
${mapper.writerWithDefaultPrettyPrinter().writeValueAsString(data)}
""".trimIndent()

    /**
     * De opdracht voor het bezuinigingsplan: de posten die het huishouden wil onderzoeken, met wat ze
     * ervoor gebruiken, alle andere uitgaven kort, het tekort volgens het actieve budget en het logboek.
     */
    fun savingsInstruction(mapper: ObjectMapper, data: Map<String, Any?>): String = """
Je bent een nuchtere, eerlijke budgetcoach voor een Nederlands huishouden en schrijft in het Nederlands,
kort en concreet, met "je" en "jullie". Dit huishouden geeft meer uit dan het verdient en maakt een
bezuinigingsplan. Alle bedragen in je antwoord zijn in euro's PER MAAND.

Wat je krijgt (zie de JSON onderaan):
- "plan": het netto inkomen per maand, de geplande uitgaven per maand volgens het actieve budget, en
  het tekort per maand ("deficitPerMonth", positief = tekort);
- "marked": de posten die het huishouden wil onderzoeken, met "purpose" (waarvoor ze de post gebruiken
  of wat ze willen uitzoeken), "deductible" (zakelijk aftrekbaar bij Karen; de echte kosten zijn dan
  ongeveer "deductibleShare" procent lager), wat ze de laatste 12 maanden gemiddeld per maand betaalden
  ("actualPerMonth"), per kalenderjaar ("perCalendarYear") en wat elk budget per maand verwacht;
- "otherPosts": alle andere uitgavenposten kort (categorie, naam, werkelijk en budget per maand);
- "choices": het logboek: wat al bezuinigd is en wat bewust gehouden wordt;
- het profiel ("household"), een toelichting ("note") en het vorige plan ("previousPlan").

Maak een plan:
1. "summary": drie tot vijf zinnen. Hoeveel van het tekort het redelijke en het uiterste plan dichten,
   waar het meeste te halen valt (opbrengst tegen moeite), en wat het huishouden het eerst moet doen.
2. "items": precies één regel voor ELKE post in "marked". Posten die bij elkaar horen (zoals twee
   simkaarten of meerdere streamingdiensten) mag je bundelen in één regel; zet dan alle "postIds" erin.
   Per regel:
   - "label": de naam (bij een bundel een korte groepsnaam);
   - "nowPerMonth": wat het nu gemiddeld per maand kost (som van de posten);
   - "reasonablePerMonth": wat redelijk is: een goedkopere aanbieder of vorm, met behoud van wat ze
     ermee willen ("purpose");
   - "extremePerMonth": wat in het uiterste geval kan: opzeggen, het goedkoopste alternatief, delen;
   - "reasonableText" en "extremeText": elk één zin wat ze daarvoor moeten doen, met namen van
     aanbieders of abonnementsvormen en indicatieprijzen waar dat helpt; zoek actuele prijzen op;
   - "effort": "laag", "midden" of "hoog";
   - "keep": true als de post volgens "purpose", het logboek of de toelichting bewust zo blijft; zet
     dan alle drie de bedragen gelijk.
   Is een post zakelijk aftrekbaar, zeg dat in de tekst en laat zien wat hij na aftrek echt kost.
   Is een post werkgereedschap of zakelijk, noem dan ook de mogelijkheid om hem zakelijk te laten lopen.
   Houd de bedragen stabiel ten opzichte van "previousPlan", tenzij er een reden is om te veranderen.
3. "extra": 0 tot 5 andere posten uit "otherPosts" waar volgens jou veel te halen valt, met "postId",
   "label", "text" (één of twee zinnen) en "savingPerMonth". Niet wat al in "marked" of in het logboek staat.

Geef alleen het JSON-resultaat volgens het schema. Geen rekeningnummers of namen van personen buiten Karen.

$DATA_MARKER
${mapper.writerWithDefaultPrettyPrinter().writeValueAsString(data)}
""".trimIndent()

    fun savingsSchema(mapper: ObjectMapper): JsonNode = mapper.readTree(
        """
        {
          "type": "object", "additionalProperties": false,
          "required": ["summary", "items", "extra"],
          "properties": {
            "summary": {"type": "string"},
            "items": {"type": "array", "maxItems": 80, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["postIds", "label", "nowPerMonth", "reasonablePerMonth", "extremePerMonth", "reasonableText", "extremeText", "effort", "keep"],
              "properties": {
                "postIds": {"type": "array", "minItems": 1, "maxItems": 20, "items": {"type": "integer"}},
                "label": {"type": "string"},
                "nowPerMonth": {"type": "number"}, "reasonablePerMonth": {"type": "number"}, "extremePerMonth": {"type": "number"},
                "reasonableText": {"type": "string"}, "extremeText": {"type": "string"},
                "effort": {"type": "string", "enum": ["laag", "midden", "hoog"]},
                "keep": {"type": "boolean"}
              }
            }},
            "extra": {"type": "array", "maxItems": 5, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["postId", "label", "text", "savingPerMonth"],
              "properties": {
                "postId": {"type": "integer"}, "label": {"type": "string"}, "text": {"type": "string"},
                "savingPerMonth": {"type": "number"}
              }
            }}
          }
        }
        """.trimIndent(),
    )

    fun schema(mapper: ObjectMapper): JsonNode = mapper.readTree(
        """
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["summary", "points", "budgetText", "comparison", "postAdvice", "monthText", "ideas", "questions"],
          "properties": {
            "summary": {"type": "string"},
            "points": {"type": "array", "maxItems": 8, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["tone", "title", "text", "postId", "amountPerYear", "respect"],
              "properties": {
                "tone": {"type": "string", "enum": ["up", "down", "same", "good"]},
                "title": {"type": "string"}, "text": {"type": "string"},
                "postId": {"type": ["integer", "null"]},
                "amountPerYear": {"type": ["number", "null"]},
                "respect": {"type": "boolean"}
              }
            }},
            "budgetText": {"type": "string"},
            "monthText": {"type": "string"},
            "comparison": $COMPARISON_SCHEMA,
            "postAdvice": {"type": "array", "maxItems": 60, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["postId", "title", "text", "newYearAmount", "savingPerYear"],
              "properties": {
                "postId": {"type": "integer"}, "title": {"type": "string"}, "text": {"type": "string"},
                "newYearAmount": {"type": "number"}, "savingPerYear": {"type": "number"}
              }
            }},
            "ideas": {"type": "array", "maxItems": 6, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["id", "title", "text", "savingMin", "savingMax", "postId", "newYearAmount"],
              "properties": {
                "id": {"type": "string"}, "title": {"type": "string"}, "text": {"type": "string"},
                "savingMin": {"type": "number"}, "savingMax": {"type": "number"},
                "postId": {"type": ["integer", "null"]},
                "newYearAmount": {"type": ["number", "null"]}
              }
            }},
            "questions": {"type": "array", "maxItems": 3, "items": {
              "type": "object", "additionalProperties": false,
              "required": ["id", "text"],
              "properties": {"id": {"type": "string"}, "text": {"type": "string"}}
            }}
          }
        }
        """.trimIndent(),
    )
}
