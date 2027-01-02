package nl.vdzon.budget.ledger

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.LocalDate

class ClassifierTest {
    private val categories = Knowledge.defaults.mapIndexed { i, d -> Category(i + 1L, d.name, d.icon, d.color, d.kind, i, d.sys) }
    /** Elke categorie heeft een post Overig; hier met hetzelfde nummer als de categorie, zodat de tests leesbaar blijven. */
    private val posts = categories.map { Post(it.id, it.id, "Overig", type = Post.OTHER) }
    private fun id(sys: String) = categories.first { it.sys == sys }.id

    private fun txn(merchant: String, amount: String = "-10", description: String = "", iban: String = "", manual: Long? = null, hint: String = "",
        account: String = "acc") =
        Txn("t", 1, account, LocalDate.of(2026, 5, 1), BigDecimal(amount), merchant, iban, description, merchant.uppercase(), merchant, "", hint, manual, null, "NONE", null)

    private fun classifier(vararg rules: Rule, mixed: Set<String> = emptySet(), own: List<String> = listOf("NL11 BANK 0000 0000 01")) =
        Classifier(categories, posts, rules.toList(), mixed, own)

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
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(txn("Tikkie", description = "Etentje")))
        assertEquals(2L, c.classify(txn("Tikkie", description = "Cadeau Luc")).ruleId)
        // Het voorstel uit robberts-assistent blijft per betaling bruikbaar.
        assertEquals(Outcome(id("UITETEN"), Classifier.SUGGEST, null), c.classify(txn("Tikkie", description = "Etentje", hint = "UITETEN")))
    }

    @Test
    fun `wat de app niet kent, krijgt nog geen post`() {
        val c = classifier()
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(txn("Zomaar een winkel")))
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(txn("Zomaar een winkel", amount = "40")))
        // Een eigen keuze voor een post die niet (meer) bestaat, telt niet.
        assertEquals(Classifier.NONE, c.classify(txn("Zomaar een winkel", manual = 999)).source)
    }

    @Test
    fun `een regel wijst naar een post, ook als dat niet Overig is`() {
        val netflix = Post(500, id("ABONNEMENT"), "Streaming")
        val c = Classifier(categories, posts + netflix, listOf(Rule(1, 500, merchantKey = "NETFLIX")), emptySet(), emptyList())
        assertEquals(Outcome(500, Classifier.RULE, 1), c.classify(txn("Netflix")))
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
        val c = Classifier(categories, posts, emptyList(), emptySet(), emptyList(), payers)
        assertEquals(Outcome(id("BOODSCHAPPEN"), Classifier.SUGGEST, null), c.classify(bakker[0]))
        assertEquals(Outcome(null, Classifier.NONE, null), c.classify(bakker[2]))
        // Een retour bij een winkel blijft gewoon bij de uitgaven staan.
        assertEquals(Outcome(id("KLEDING"), Classifier.SUGGEST, null), c.classify(winkel[1]))
    }

    @Test
    fun `een overboeking zonder naam is eigen geld als de andere kant ook op een eigen rekening staat`() {
        fun row(id: String, account: String, amount: String, day: Int, iban: String = "", name: String = "Onbekend") =
            txn(name, amount, iban = iban, account = account).copy(id = id, booked = LocalDate.of(2026, 5, day))
        val ibans = mapOf("a" to "NL00 A", "b" to "NL00 B", "bank" to "NL00 C")
        val rows = listOf(
            row("van-bank", "bank", "-4000.00", 1, "NL00A", "Wij"), row("op-a", "a", "4000", 1),
            row("a-af", "a", "-4000", 2), row("op-b", "b", "4000.00", 2),
            row("winkel", "a", "-25", 3), row("salaris", "b", "25", 3, "NL99X", "Baas"),
            row("te-laat-af", "a", "-60", 3), row("te-laat-bij", "b", "60", 9),
            row("alleen", "a", "-10", 4), row("zelfde-rekening", "a", "10", 4), row("zakelijk", "buiten", "10", 4),
        )
        val found = Classifier.transfers(rows, ibans)
        assertEquals(setOf("op-a", "a-af", "op-b"), found)
        // Ook als er een regel voor "Onbekend" is; een eigen keuze blijft staan.
        val c = Classifier(categories, posts, listOf(Rule(1, id("WINKELEN"), merchantKey = "ONBEKEND")), emptySet(), emptyList(), transfers = found)
        assertEquals(Outcome(id("INTERN"), Classifier.INTERNAL, null), c.classify(rows[2]))
        assertEquals(1L, c.classify(rows[4]).ruleId)
        assertEquals(Classifier.MANUAL, c.classify(rows[2].copy(manualPostId = id("CADEAU"))).source)
    }
}
