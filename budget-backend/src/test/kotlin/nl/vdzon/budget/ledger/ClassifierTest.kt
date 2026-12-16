package nl.vdzon.budget.ledger

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.LocalDate

class ClassifierTest {
    private val categories = Knowledge.defaults.mapIndexed { i, d -> Category(i + 1L, d.name, d.icon, d.color, d.kind, i, null, d.period, d.sys) }
    private fun id(sys: String) = categories.first { it.sys == sys }.id

    private fun txn(merchant: String, amount: String = "-10", description: String = "", iban: String = "", manual: Long? = null, hint: String = "",
        account: String = "acc") =
        Txn("t", 1, account, LocalDate.of(2026, 5, 1), BigDecimal(amount), merchant, iban, description, merchant.uppercase(), merchant, "", hint, manual, null, "NONE", null)

    private fun classifier(vararg rules: Rule, mixed: Set<String> = emptySet(), own: List<String> = listOf("NL11 BANK 0000 0000 01")) =
        Classifier(categories, rules.toList(), mixed, own)

    @Test
    fun `eigen keuze gaat voor een regel en een regel voor een voorstel`() {
        val rule = Rule(1, id("UITETEN"), merchantKey = "JUMBO")
        assertEquals(Outcome(id("BOODSCHAPPEN"), Classifier.SUGGEST, null), classifier().classify(txn("Jumbo")))
        assertEquals(Outcome(id("UITETEN"), Classifier.RULE, 1), classifier(rule).classify(txn("Jumbo")))
        assertEquals(Outcome(id("CADEAU"), Classifier.MANUAL, null), classifier(rule).classify(txn("Jumbo", manual = id("CADEAU"))))
    }

    @Test
    fun `de meest specifieke regel wint, ongeacht de volgorde`() {
        val algemeen = Rule(1, id("BELASTING"), merchantKey = "BELASTINGDIENST")
        val auto = Rule(2, id("VERVOER"), merchantKey = "BELASTINGDIENST", contains = "AB-123-C")
        val terug = Rule(3, id("INKOMEN"), merchantKey = "BELASTINGDIENST", direction = "BIJ")
        val c = classifier(auto, algemeen, terug)
        // De bank breekt het kenteken af; spaties en hoofdletters tellen niet mee bij het zoeken.
        assertEquals(2L, c.classify(txn("Belastingdienst", description = "Omschrijving: ab-12 3-C 01-10-2026")).ruleId)
        assertEquals(1L, c.classify(txn("Belastingdienst", description = "Betalingskenmerk 12")).ruleId)
        assertEquals(3L, c.classify(txn("Belastingdienst", amount = "250")).ruleId)
    }

    @Test
    fun `een regel voor een hele rekening vangt wat daar binnenkomt`() {
        // De regel kent alleen de korte code van de rekening; de rekening zelf heeft een langere.
        val omzet = Rule(1, id("INKOMEN"), direction = "BIJ", account = "zakelijk-1")
        val klant = Rule(2, id("SALARIS"), merchantKey = "VASTE KLANT")
        val c = classifier(omzet, klant)
        val zakelijk = "zakelijk-1-en-de-rest"
        assertEquals(Outcome(id("INKOMEN"), Classifier.RULE, 1), c.classify(txn("Een klant", amount = "1210", account = zakelijk)))
        // Wat er afgaat, en wat op een andere rekening binnenkomt, valt er niet onder.
        assertEquals(Classifier.NONE, c.classify(txn("Een leverancier", amount = "-50", account = zakelijk)).source)
        assertEquals(Classifier.NONE, c.classify(txn("Een klant", amount = "1210")).source)
        // Een regel die de tegenpartij noemt gaat voor, en eigen geld dat je erheen boekt is geen omzet.
        assertEquals(2L, c.classify(txn("Vaste klant", amount = "500", account = zakelijk)).ruleId)
        assertEquals(Classifier.INTERNAL, c.classify(txn("Eigen rekening", amount = "300", iban = "NL11BANK0000000001", account = zakelijk)).source)
        // Ook wat de app zelf zou herkennen, volgt op die rekening de regel.
        assertEquals(1L, c.classify(txn("Belastingdienst", amount = "80", description = "teruggaaf", account = zakelijk)).ruleId)
    }

    @Test
    fun `regel op tekst en bedrag zonder tegenpartij`() {
        val groot = Rule(1, id("VAKANTIE"), contains = "hotel", amountMin = BigDecimal("100"))
        val c = classifier(groot)
        assertEquals(1L, c.classify(txn("Onbekend", amount = "-250", description = "Hotel Zee")).ruleId)
        assertEquals(null, c.classify(txn("Onbekend", amount = "-25", description = "Hotel Zee")).ruleId)
    }

    @Test
    fun `bij een wisselende tegenpartij telt een regel op alleen de naam niet`() {
        val naam = Rule(1, id("UITETEN"), merchantKey = "TIKKIE")
        val tekst = Rule(2, id("CADEAU"), merchantKey = "TIKKIE", contains = "cadeau")
        val c = classifier(naam, tekst, mixed = setOf("TIKKIE"))
        assertEquals(Outcome(id("ONBEKEND"), Classifier.NONE, null), c.classify(txn("Tikkie", description = "Etentje")))
        assertEquals(2L, c.classify(txn("Tikkie", description = "Cadeau Luc")).ruleId)
        // Het voorstel uit robberts-assistent blijft per betaling bruikbaar.
        assertEquals(Outcome(id("UITETEN"), Classifier.SUGGEST, null), c.classify(txn("Tikkie", description = "Etentje", hint = "UITETEN")))
    }

    @Test
    fun `wat de app niet kent komt in de restpost, behalve geld dat binnenkomt`() {
        val c = classifier(Rule(1, id("ONBEKEND"), merchantKey = "SLAGER"))
        assertEquals(Outcome(id("ONBEKEND"), Classifier.NONE, null), c.classify(txn("Zomaar een winkel")))
        // Een bijschrijving in een uitgavenpost zou het budget verlagen; die blijft zonder categorie.
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(txn("Zomaar een winkel", amount = "40")))
        // De restpost vult de app zelf: een regel of eigen keuze ervoor telt niet als ingedeeld.
        assertEquals(Classifier.NONE, c.classify(txn("Slager")).source)
        assertEquals(Classifier.NONE, c.classify(txn("Zomaar een winkel", manual = id("ONBEKEND"))).source)
    }

    @Test
    fun `overboeking naar een eigen rekening is intern, tenzij een regel anders zegt`() {
        val own = txn("R van der Zon", iban = "nl11bank0000000001")
        assertEquals(Outcome(id("INTERN"), Classifier.INTERNAL, null), classifier().classify(own))
        assertEquals(Classifier.RULE, classifier(Rule(1, id("SPAREN"), merchantKey = "R VAN DER ZON")).classify(own).source)
        assertEquals(Classifier.NONE, classifier(own = emptyList()).classify(own).source)
    }

    @Test
    fun `geld van een klant waar je ook boodschappen doet is geen terugbetaling`() {
        val bakker = listOf(txn("Bakkerij", "-4", hint = "BOODSCHAPPEN"), txn("Bakkerij", "-6", hint = "BOODSCHAPPEN"), txn("Bakkerij", "250", hint = "BOODSCHAPPEN"))
        val winkel = listOf(txn("Kledingzaak", "-80", hint = "KLEDING"), txn("Kledingzaak", "30", hint = "KLEDING"))
        val payers = Classifier.payers(bakker + winkel)
        assertEquals(setOf("BAKKERIJ"), payers)
        val c = Classifier(categories, emptyList(), emptySet(), emptyList(), payers)
        assertEquals(Outcome(id("BOODSCHAPPEN"), Classifier.SUGGEST, null), c.classify(bakker[0]))
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(bakker[2]))
        // Een retour bij een winkel blijft gewoon bij de uitgaven staan.
        assertEquals(Outcome(id("KLEDING"), Classifier.SUGGEST, null), c.classify(winkel[1]))
    }
}
