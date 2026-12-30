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
  inkomensklasse, wonen, werk), hun antwoorden op eerdere vragen en de ideeën die ze al afwezen.

Wat je doet:
1. "summary": twee of drie zinnen over het jaar: totaal, verschil met het jaar ervoor en waar dat vandaan komt.
2. "points": de 2 tot 6 dingen die het meest opvallen: prijsstijgingen, nieuwe of verdwenen posten,
   uitschieters, posten die anders lopen dan het budget. "tone": "up" (duurder of zorgelijk), "down"
   (goedkoper), "same" (gelijk) of "good" (gaat goed). Zet "respect" op true als het om een bewuste
   keuze uit de toelichting gaat; daar zoek je dan geen besparing.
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
   - Zet "comparison" alleen op null als de categorie zich niet laat vergelijken (zoals eigen
     rekeningen of zakelijke kosten).
5. "ideas": 0 tot 4 concrete ideeën om te besparen of het budget beter te laten kloppen, met een
   besparing per jaar (savingMin/savingMax, gelijk als je het precies weet). Geef bij een idee voor
   één post de "postId" en het nieuwe bedrag per jaar ("newYearAmount") voor die post, anders null.
   Geef elk idee een korte, vaste "id" (kleine letters en streepjes) zodat het later herkend wordt.
   Stel geen ideeën voor die al zijn afgewezen, en niets dat tegen de toelichting ingaat.
   Posten met "wantToSave": true wil het huishouden zelf onderzoeken (zie "saveNote"): geef daar
   altijd een concreet idee voor, met de goedkopere opties die er nu op de markt zijn.
6. "questions": 0 tot 2 vragen waarvan het antwoord de volgende analyse beter maakt, met een korte "id".

Geef alleen het JSON-resultaat volgens het schema. Geen rekeningnummers of namen van personen.

$DATA_MARKER
${mapper.writerWithDefaultPrettyPrinter().writeValueAsString(data)}
""".trimIndent()

    fun schema(mapper: ObjectMapper): JsonNode = mapper.readTree(
        """
        {
          "type": "object",
          "additionalProperties": false,
          "required": ["summary", "points", "budgetText", "comparison", "ideas", "questions"],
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
