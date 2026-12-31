package nl.vdzon.budget.insight

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper

/** De opdracht en het resultaatschema voor een analyse van één categorie. */
object InsightPrompt {
    const val DATA_MARKER = "=== GEGEVENS (JSON) ==="

    fun instruction(mapper: ObjectMapper, data: Map<String, Any?>): String = """
Je bent een nuchtere, vriendelijke budgetcoach voor een Nederlands huishouden. Je analyseert één
categorie uit hun huishoudboekje en schrijft in het Nederlands, kort en concreet, met "je" en "jullie".

Wat je krijgt (zie de JSON onderaan):
- de categorie en per post de bedragen per maand: "thisYear" = de 12 maanden tot en met de
  analysemaand, "lastYear" = de 12 maanden daarvoor (positief = uitgegeven);
- per post wat elk budget per maand verwacht; het actieve budget is het budget waar de meldingen op lopen;
- de toelichting van het huishouden over deze categorie, hun profiel (samenstelling, leeftijd,
  inkomensklasse, wonen, werk), hun antwoorden op eerdere vragen en de ideeën die ze al afwezen;
- "previousComparison": de vergelijking uit de vorige analyse van deze categorie (of null).

Wat het huishouden bewust zo wil, staat alleen in de toelichting ("note"), bij een post in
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
4. "comparison": dit is voor het huishouden het belangrijkste onderdeel. Laat zien wat huishoudens
   zoals dit huishouden (zelfde samenstelling, leeftijd, netto inkomen en woonsituatie uit
   "household") per maand uitgeven, zo concreet mogelijk:
   - Maak een regel voor elke post met een bedrag (behalve Overig, als die klein is). Gebruik dan
     "postId". Een regel mag ook een paar posten samen dekken ("postId" null), als er alleen voor
     het geheel cijfers zijn.
   - Zoek eerst bij het Nibud (referentiebedragen per huishoudtype en inkomen, en hun cijfers per
     onderwerp zoals energie, telefoon en internet, verzekeringen, boodschappen, vervoer). Gebruik
     daarna het CBS (Budgetonderzoek en bestedingen van huishoudens naar inkomen en leeftijd), en
     andere betrouwbare Nederlandse bronnen (zoals vergelijkingssites voor gemiddelde tarieven,
     brancheorganisaties of de Consumentenbond). Zoek actief op internet naar de nieuwste cijfers.
   - Kies het cijfer dat het best bij dit huishouden past. Is een cijfer van een eerder jaar, reken
     het om naar prijzen van nu met de CBS-inflatie en zet dat in de bron.
   - Is er geen cijfer precies voor deze post of groep, maak dan een onderbouwde schatting uit wat
     er wel is (bijvoorbeeld een algemeen cijfer aangepast voor inkomen of huishoudgrootte) en zet
     "estimate" op true. Laat een post alleen weg als er echt niets zinnigs over te zeggen is.
   - Geef per regel in "source" de bron met jaar, kort (bijvoorbeeld "Nibud 2025, paar") en zet in
     "group" voor wie de vergelijking geldt. Zet in "source" van de vergelijking de bronnen samen.
   - "text": drie tot vijf zinnen. Waar zitten jullie boven of onder huishoudens zoals jullie, wat
     verklaart dat (rekening houdend met de toelichting), en wat doen vergelijkbare huishoudens
     anders (bijvoorbeeld sim-only, een naturapolis, een goedkopere energieleverancier).
   - Houd de cijfers stabiel: staat een regel al in "previousComparison", neem dan dat cijfer over,
     tenzij je een betere of nieuwere bron vindt; zeg dan in "text" wat er veranderde en waarom.
   - Zijn alle regels schattingen, zeg dat dan eerlijk in de eerste zin van "text".
   - Zet "comparison" alleen op null als de categorie zich niet laat vergelijken (zoals eigen
     rekeningen of zakelijke kosten).
5. "postAdvice": precies één advies voor ELKE post met "wantToSave": true, in de volgorde van de
   posten (behalve posten waarvan het advies al is afgewezen, zie "rejectedIdeas"). Het huishouden
   wil die posten zelf onderzoeken; lees hun "saveNote". Per advies:
   - "title": kort wat je adviseert (bijvoorbeeld "Overstappen naar sim-only", "Opzeggen", "Houden").
   - "text": twee tot vier zinnen: wat ze nu betalen, de goedkopere opties die er nu op de markt zijn
     (met namen van aanbieders of abonnementsvormen en indicatieprijzen), en wat je adviseert.
     Is de post al scherp geprijsd, zeg dat dan gewoon en adviseer "Houden".
   - "newYearAmount": wat de post per jaar zou kosten als ze het advies volgen (0 bij opzeggen),
     en "savingPerYear": het verschil met wat ze de afgelopen 12 maanden betaalden (0 bij houden).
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

    fun schema(mapper: ObjectMapper): JsonNode = mapper.readTree(
        """
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["summary", "points", "budgetText", "comparison", "postAdvice", "ideas", "questions"],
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
            "comparison": {
              "type": ["object", "null"], "additionalProperties": false,
              "required": ["group", "source", "rows", "text"],
              "properties": {
                "group": {"type": "string"}, "source": {"type": "string"}, "text": {"type": "string"},
                "rows": {"type": "array", "maxItems": 20, "items": {
                  "type": "object", "additionalProperties": false,
                  "required": ["label", "postId", "ours", "typical", "source", "estimate"],
                  "properties": {
                    "label": {"type": "string"}, "postId": {"type": ["integer", "null"]},
                    "ours": {"type": "number"}, "typical": {"type": "number"},
                    "source": {"type": "string"}, "estimate": {"type": "boolean"}
                  }
                }}
              }
            },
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
