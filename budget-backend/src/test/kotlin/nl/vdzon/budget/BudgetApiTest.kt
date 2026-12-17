package nl.vdzon.budget

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.alerts.AlertService
import nl.vdzon.budget.ledger.LedgerRepository
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.MethodOrderer
import org.junit.jupiter.api.Order
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestMethodOrder
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.client.TestRestTemplate
import org.springframework.http.HttpEntity
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import java.time.LocalDate

/**
 * De hele backend met de voorbeeldgegevens: ophalen, nakijken, regels, ongedaan maken, budgetten
 * en de melding bij een overschrijding.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = [
    // Standaard een H2-database in het geheugen; met TEST_DB_URL draait dezelfde test tegen een echte (lege) PostgreSQL.
    "spring.datasource.url=\${TEST_DB_URL:jdbc:h2:mem:budgettest;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1}",
    "spring.datasource.username=\${TEST_DB_USER:sa}", "spring.datasource.password=\${TEST_DB_PASSWORD:}",
    "BUDGET_PREVIEW_SKIP_GOOGLE_AUTH=true", "BUDGET_ASSISTANT_BASE_URL=", "BUDGET_VAPID_PUBLIC=", "BUDGET_VAPID_PRIVATE=",
])
@TestMethodOrder(MethodOrderer.OrderAnnotation::class)
class BudgetApiTest {
    @Autowired lateinit var rest: TestRestTemplate
    @Autowired lateinit var mapper: ObjectMapper
    @Autowired lateinit var alerts: AlertService
    @Autowired lateinit var repo: LedgerRepository

    private fun get(path: String): JsonNode = mapper.readTree(rest.getForObject("/api/v1$path", String::class.java))
    private fun post(path: String, body: Any): JsonNode {
        val headers = HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }
        val response = rest.exchange("/api/v1$path", HttpMethod.POST, HttpEntity(mapper.writeValueAsString(body), headers), String::class.java)
        assertTrue(response.statusCode.is2xxSuccessful) { "POST $path: ${response.statusCode} ${response.body}" }
        return mapper.readTree(response.body)
    }

    // Kolommen van een rij, zoals in LedgerService.row.
    private val MERCHANT = 4; private val CATEGORY = 9; private val SOURCE = 10
    private fun JsonNode.category(sys: String) = path("categories").first { it.path("sys").asText() == sys }.path("id").asLong()
    private fun JsonNode.of(merchant: String) = path("transactions").filter { it[MERCHANT].asText() == merchant }

    @Test @Order(1)
    fun `ophalen vult het huishoudboekje met voorstellen`() {
        post("/sync", emptyMap<String, String>())
        val ledger = get("/ledger")
        assertTrue(ledger.path("demo").asBoolean())
        assertTrue(ledger.path("transactions").size() > 500)
        assertEquals(26, ledger.path("categories").size())
        assertEquals(3, ledger.path("accounts").size())
        val sources = ledger.path("transactions").groupingBy { it[SOURCE].asText() }.eachCount()
        // Zonder regels is er nog niets nagekeken behalve de overboekingen tussen eigen rekeningen.
        assertEquals(setOf("S", "N", "I"), sources.keys)
        assertTrue(sources.getValue("S") > sources.getValue("N")) { "De meeste betalingen horen een voorstel te hebben: $sources" }
        assertTrue(ledger.of("ALBERT HEIJN").all { it[CATEGORY].asLong() == ledger.category("BOODSCHAPPEN") })
        // Wat de app niet kent: een uitgave staat in de restpost, een bijschrijving heeft geen categorie.
        val unknown = ledger.path("transactions").filter { it[SOURCE].asText() == "N" }
        assertTrue(unknown.any { it[3].asLong() < 0 } && unknown.filter { it[3].asLong() < 0 }.all { it[CATEGORY].asLong() == ledger.category("ONBEKEND") })
        assertTrue(unknown.filter { it[3].asLong() > 0 }.all { it[CATEGORY].isNull })
        // Een tweede keer ophalen voegt niets toe.
        assertEquals(0, post("/sync", emptyMap<String, String>()).path("added").asInt())
    }

    @Test @Order(2)
    fun `een tegenpartij indelen maakt een regel en is ongedaan te maken`() {
        val before = get("/ledger")
        val count = before.of("ALBERT HEIJN").size
        val uiteten = before.category("UITETEN")
        val result = post("/assign", mapOf("items" to listOf(mapOf("merchantKey" to "ALBERT HEIJN", "categoryId" to uiteten))))
        assertEquals(count, result.path("rows").size())
        assertTrue(result.path("rows").all { it[SOURCE].asText() == "R" && it[CATEGORY].asLong() == uiteten })
        assertEquals(1, result.path("meta").path("rules").size())
        assertNotEquals(before.path("version").asLong(), get("/version").path("version").asLong())

        val undone = post("/undo", mapOf("token" to result.path("undo").asText()))
        assertEquals(0, undone.path("meta").path("rules").size())
        assertTrue(undone.path("rows").all { it[SOURCE].asText() == "S" })
    }

    @Test @Order(3)
    fun `een regel met tekst wint van de regel op alleen de tegenpartij`() {
        val ledger = get("/ledger")
        val belasting = ledger.category("BELASTING")
        val vervoer = ledger.category("VERVOER")
        post("/assign", mapOf("items" to listOf(mapOf("merchantKey" to "BELASTINGDIENST", "categoryId" to belasting))))
        val result = post("/rules", mapOf("categoryId" to vervoer, "merchantKey" to "BELASTINGDIENST", "contains" to "motorrijtuigen"))
        val after = get("/ledger").of("BELASTINGDIENST")
        assertTrue(after.isNotEmpty() && after.all { it[SOURCE].asText() == "R" })
        assertTrue(after.any { it[CATEGORY].asLong() == vervoer } && after.any { it[CATEGORY].asLong() == belasting })
        assertEquals(2, result.path("meta").path("rules").size())
    }

    @Test @Order(4)
    fun `losse betalingen bij een wisselende tegenpartij`() {
        val ledger = get("/ledger")
        val key = ledger.path("mixed").map { it.asText() }.first { ledger.of(it).isNotEmpty() }
        val tikkie = ledger.of(key)
        val cadeau = ledger.category("CADEAU")
        val n = tikkie.first()[0].asLong()
        val result = post("/assign", mapOf("items" to listOf(mapOf("txns" to listOf(n), "categoryId" to cadeau))))
        assertEquals(1, result.path("rows").size())
        assertEquals("M", result.path("rows")[0][SOURCE].asText())
        // De keuze weer weghalen zet de betaling terug in de lijst om na te kijken.
        val cleared = post("/assign", mapOf("items" to listOf(mapOf("txns" to listOf(n), "categoryId" to null))))
        assertNotEquals("M", cleared.path("rows")[0][SOURCE].asText())
    }

    @Test @Order(5)
    fun `een overschreden budget geeft precies een melding`() {
        val ledger = get("/ledger")
        val boodschappen = ledger.category("BOODSCHAPPEN")
        post("/budgets", mapOf("budgets" to listOf(mapOf("id" to boodschappen, "budget" to 1, "period" to "M"))))
        // Een eigen wijziging legt alleen de stand vast; pas een nieuwe boeking geeft een bericht.
        assertEquals(0, repo.notifications().count { it.kind == "OVER" })
        repo.clearAlert(java.time.YearMonth.now().toString(), boodschappen, 100)
        repo.clearAlert(java.time.YearMonth.now().toString(), boodschappen, 80)
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        val messages = repo.notifications().filter { it.kind == "OVER" }
        assertEquals(1, messages.size) { messages.toString() }
        assertTrue(messages[0].title.contains("Boodschappen")) { messages[0].title }
        assertEquals(1, get("/ledger").path("notifications").count { it.path("kind").asText() == "OVER" })
    }

    @Test @Order(6)
    fun `categorieen, rekeningen, instellingen en de aanmelding voor meldingen`() {
        val start = get("/ledger")
        // Een eigen categorie maken, er een regel aan hangen en haar daarna opheffen naar een andere.
        val created = post("/categories", mapOf("name" to "Huisdier", "icon" to "🐶", "color" to "#a0703a", "kind" to "EXPENSE"))
        val huisdier = created.path("meta").path("categories").first { it.path("name").asText() == "Huisdier" }.path("id").asLong()
        val winkelen = start.category("WINKELEN")
        post("/rules", mapOf("categoryId" to huisdier, "contains" to "dierenwinkel", "amountMin" to 5, "amountMax" to null))
        val ids = created.path("meta").path("categories").map { it.path("id").asLong() }
        assertEquals(huisdier, post("/categories/order", mapOf("ids" to listOf(huisdier) + ids.filter { it != huisdier })).path("meta").path("categories")[0].path("id").asLong())
        val removed = rest.exchange("/api/v1/categories/$huisdier?moveTo=$winkelen", HttpMethod.DELETE, null, String::class.java)
        assertTrue(removed.statusCode.is2xxSuccessful) { removed.body.orEmpty() }
        val after = mapper.readTree(removed.body).path("meta")
        assertTrue(after.path("categories").none { it.path("id").asLong() == huisdier })
        val moved = after.path("rules").first { it.path("contains").asText() == "dierenwinkel" }
        assertEquals(winkelen, moved.path("categoryId").asLong())
        assertTrue(rest.exchange("/api/v1/rules/${moved.path("id").asLong()}", HttpMethod.DELETE, null, String::class.java).statusCode.is2xxSuccessful)

        // De restpost vult de app zelf: er is niet voor te kiezen en hij kan niet weg, maar wel een budget krijgen.
        val onbekend = start.category("ONBEKEND")
        fun status(method: HttpMethod, path: String, body: Any? = null) = rest.exchange("/api/v1$path", method,
            body?.let { HttpEntity(mapper.writeValueAsString(it), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }) }, String::class.java).statusCode.value()
        assertEquals(400, status(HttpMethod.POST, "/assign", mapOf("items" to listOf(mapOf("merchantKey" to "ALBERT HEIJN", "categoryId" to onbekend)))))
        assertEquals(400, status(HttpMethod.POST, "/rules", mapOf("categoryId" to onbekend, "contains" to "zomaar")))
        assertEquals(400, status(HttpMethod.DELETE, "/categories/$onbekend"))
        val budgeted = post("/budgets", mapOf("budgets" to listOf(mapOf("id" to onbekend, "budget" to 150, "period" to "M")))).path("meta").path("categories")
        assertEquals(150, budgeted.first { it.path("id").asLong() == onbekend }.path("budget").asInt())

        // Een rekening die niet meetelt, en een eigen naam.
        val account = start.path("accounts")[0].path("id").asText()
        val accounts = post("/accounts/$account", mapOf("label" to "Gezamenlijk", "included" to false)).path("meta").path("accounts")
        assertEquals("Gezamenlijk", accounts.first { it.path("id").asText() == account }.path("label").asText())
        assertEquals(false, accounts.first { it.path("id").asText() == account }.path("included").asBoolean())
        post("/accounts/$account", mapOf("label" to "", "included" to true))

        val settings = post("/settings", mapOf("warnAt" to 90, "notifyReview" to false)).path("meta").path("settings")
        assertEquals(90, settings.path("warnAt").asInt())
        assertEquals(false, settings.path("notifyReview").asBoolean())

        post("/notifications/read", mapOf("upTo" to 5))
        assertEquals(5, get("/ledger").path("readUpTo").asLong())

        val device = mapOf("endpoint" to "https://push.example.test/abc", "p256dh" to "B".repeat(87), "auth" to "a".repeat(22), "device" to "test")
        assertTrue(post("/push/subscribe", device).path("ok").asBoolean())
        assertTrue(post("/push/subscribe", device).path("ok").asBoolean())
        assertEquals(1, repo.subscriptions().count { it.endpoint == "https://push.example.test/abc" })
        assertTrue(post("/push/unsubscribe", device).path("ok").asBoolean())
        assertEquals(0, repo.subscriptions().size)
    }
    @Test @Order(7)
    fun `posten in het budget tellen mee in de maanden waarin ze vallen`() {
        val ledger = get("/ledger")
        val wonen = ledger.category("WONEN")
        val vakantie = ledger.category("VAKANTIE")
        val month = java.time.YearMonth.now()
        fun status(body: Any) = rest.exchange("/api/v1/items", HttpMethod.POST,
            HttpEntity(mapper.writeValueAsString(body), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }), String::class.java).statusCode.value()
        fun item(category: Long, name: String, amount: Number, every: Int, start: String) =
            mapOf("categoryId" to category, "name" to name, "amount" to amount, "every" to every, "start" to start)

        // Een eenmalige post in een andere maand verandert het budget van deze maand niet.
        val planned = post("/items", mapOf("items" to listOf(item(vakantie, "Zomervakantie", 3000, 0, month.plusMonths(7).toString()))))
        val holiday = planned.path("meta").path("items").single()
        assertEquals("Zomervakantie", holiday.path("name").asText())
        assertEquals(0, holiday.path("every").asInt())
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertTrue(repo.notifications().none { it.title.contains("Vakantie") })

        // Een maandelijkse post is het budget van de categorie, ook zonder vast maandbedrag; de hypotheek gaat daar ruim overheen.
        val saved = post("/items", mapOf(
            "items" to listOf(item(wonen, "  Hypotheek  ", 1000, 1, month.minusMonths(2).toString())),
            "budgets" to listOf(mapOf("id" to vakantie, "budget" to 500, "period" to "Y"))))
        assertEquals(2, saved.path("meta").path("items").size())
        assertEquals("Hypotheek", saved.path("meta").path("items").first { it.path("categoryId").asLong() == wonen }.path("name").asText())
        assertEquals(500, saved.path("meta").path("categories").first { it.path("id").asLong() == vakantie }.path("budget").asInt())
        repo.clearAlert(month.toString(), wonen, 100)
        repo.clearAlert(month.toString(), wonen, 90)
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(1, repo.notifications().count { it.kind == "OVER" && it.title.contains("Wonen") })

        // Ongedaan maken draait de post en het aangepaste budget samen terug.
        val undone = post("/undo", mapOf("token" to saved.path("undo").asText())).path("meta")
        assertEquals(1, undone.path("items").size())
        assertTrue(undone.path("categories").first { it.path("id").asLong() == vakantie }.path("budget").isNull)

        // Wijzigen en verwijderen.
        val id = holiday.path("id").asLong()
        val changed = post("/items", mapOf("items" to listOf(item(vakantie, "Zomervakantie", 3500, 12, month.toString()) + mapOf("id" to id)))).path("meta").path("items").single()
        assertEquals(3500, changed.path("amount").asInt())
        assertEquals(12, changed.path("every").asInt())
        assertEquals(400, status(mapOf("items" to listOf(item(vakantie, "", 10, 1, month.toString())))))
        assertEquals(400, status(mapOf("items" to listOf(item(vakantie, "Fout ritme", 10, 5, month.toString())))))
        assertEquals(400, status(mapOf("items" to listOf(item(vakantie, "Geen maand", 10, 1, "volgend jaar")))))
        assertEquals(400, status(mapOf("items" to listOf(item(ledger.category("INTERN"), "Telt niet mee", 10, 1, month.toString())))))

        // Ook inkomsten hebben een budget: een vast bedrag per maand, iets eenmaligs en een wisselend bedrag.
        val salaris = ledger.category("SALARIS")
        val inkomen = ledger.category("INKOMEN")
        val income = post("/items", mapOf(
            "items" to listOf(item(salaris, "Loon", 4000, 1, month.toString()), item(inkomen, "Teruggave", 900, 0, month.plusMonths(4).toString())),
            "budgets" to listOf(mapOf("id" to inkomen, "budget" to 50, "period" to "M")))).path("meta")
        val incomeItems = income.path("items").filter { it.path("categoryId").asLong() in setOf(salaris, inkomen) }
        assertEquals(setOf("Loon", "Teruggave"), incomeItems.map { it.path("name").asText() }.toSet())
        assertEquals(50, income.path("categories").first { it.path("id").asLong() == inkomen }.path("budget").asInt())
        // Een inkomstenbudget geeft geen melding, en de categorie wijzigen laat het budget staan.
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertTrue(repo.notifications().none { it.title.contains("Salaris") || it.title.contains("Overige inkomsten") })
        val edited = post("/categories", mapOf("id" to inkomen, "name" to "Overige inkomsten", "icon" to "💰", "color" to "#4caf7d", "kind" to "INCOME",
            "budget" to 50, "period" to "M")).path("meta").path("categories").first { it.path("id").asLong() == inkomen }
        assertEquals(50, edited.path("budget").asInt())
        incomeItems.forEach { rest.exchange("/api/v1/items/${it.path("id").asLong()}", HttpMethod.DELETE, null, String::class.java) }
        post("/budgets", mapOf("budgets" to listOf(mapOf("id" to inkomen, "budget" to null, "period" to "M"))))
        val removed = rest.exchange("/api/v1/items/$id", HttpMethod.DELETE, null, String::class.java)
        assertTrue(removed.statusCode.is2xxSuccessful) { removed.body.orEmpty() }
        assertEquals(0, mapper.readTree(removed.body).path("meta").path("items").size())
        assertEquals(0, get("/ledger").path("items").size())
    }

    @Test @Order(8)
    fun `toelichting, vaste lasten en een regel voor een hele rekening`() {
        val ledger = get("/ledger")
        fun status(path: String, body: Any) = rest.exchange("/api/v1$path", HttpMethod.POST,
            HttpEntity(mapper.writeValueAsString(body), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }), String::class.java).statusCode.value()
        fun JsonNode.byId(id: Long) = path("meta").path("categories").first { it.path("id").asLong() == id }

        // Elke ingebouwde categorie zegt waar hij voor is; de tekst en de soort uitgaven zijn aan te passen.
        val overig = ledger.path("categories").first { it.path("sys").asText() == "OVERIG" }
        assertTrue(overig.path("description").asText().startsWith("Kleine dingen")) { overig.toString() }
        assertTrue(ledger.path("categories").all { it.path("sys").asText().isEmpty() || it.path("description").asText().isNotBlank() })
        val boodschappen = ledger.category("BOODSCHAPPEN")
        val basis = mapOf("id" to boodschappen, "name" to "Boodschappen", "icon" to "🛒", "color" to "#3d9a50", "kind" to "EXPENSE", "period" to "M")
        val described = post("/categories", basis + mapOf("budget" to 1, "description" to "  Eten en   drinken voor thuis ", "nature" to "F")).byId(boodschappen)
        assertEquals("Eten en drinken voor thuis", described.path("description").asText())
        assertEquals("F", described.path("nature").asText())
        // Wie de toelichting weglaat, laat hem staan; leegmaken kan ook, en blijft leeg.
        assertEquals("Eten en drinken voor thuis", post("/categories", basis + mapOf("budget" to 1)).byId(boodschappen).path("description").asText())
        assertEquals(400, status("/categories", basis + mapOf("nature" to "X")))

        // Bij vaste lasten is "bijna op" geen nieuws; bij wisselende uitgaven wel.
        val month = java.time.YearMonth.now()
        val spent = ledger.path("transactions").filter { it[CATEGORY].asLong() == boodschappen && it[2].asText().startsWith(month.toString()) }
            .sumOf { -it[3].asDouble() / 100 }
        assertTrue(spent > 10) { "Geen boodschappen deze maand in de voorbeeldgegevens: $spent" }
        // Een budget waarvan nu ruim 95% is gebruikt: voorbij de grens (hierboven op 90% gezet), maar nog niet op.
        val roomy = mapOf("budget" to Math.ceil(spent / 0.96), "description" to "")
        fun warnings() = repo.notifications().count { it.kind == "WARN" && it.title.contains("Boodschappen") }
        listOf(90, 100).forEach { repo.clearAlert(month.toString(), boodschappen, it) }
        assertEquals("", post("/categories", basis + roomy + mapOf("nature" to "F")).byId(boodschappen).path("description").asText())
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(0, warnings())
        post("/categories", basis + roomy + mapOf("nature" to "V"))
        // De eigen wijziging heeft de stand al vastgelegd; pas een nieuwe boeking geeft een bericht.
        listOf(90, 100).forEach { repo.clearAlert(month.toString(), boodschappen, it) }
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(1, warnings())

        // Een regel voor een hele rekening: alles wat daar binnenkomt, behalve wat een eigen rekening of een preciezere regel al opeist.
        val income = ledger.category("INKOMEN")
        val incoming = ledger.path("transactions").filter { it[3].asDouble() > 0 }.groupBy { it[1].asText() }
        val account = incoming.maxByOrNull { it.value.size }!!.key
        val saved = post("/rules", mapOf("categoryId" to income, "direction" to "BIJ", "account" to account))
        val rule = saved.path("meta").path("rules").first { it.path("account").asText() == account }.path("id").asLong()
        val after = get("/ledger").path("transactions")
        val onAccount = after.filter { it[1].asText() == account && it[3].asDouble() > 0 }
        assertTrue(onAccount.any { it[11].asLong() == rule })
        assertTrue(onAccount.all { it[SOURCE].asText() in setOf("R", "I", "M") }) { onAccount.filter { it[SOURCE].asText() !in setOf("R", "I", "M") }.take(3).toString() }
        assertTrue(after.none { it[11].asLong() == rule && (it[1].asText() != account || it[3].asDouble() <= 0) })
        post("/undo", mapOf("token" to saved.path("undo").asText()))
        assertTrue(get("/ledger").path("transactions").none { it[11].asLong() == rule })
        assertEquals(400, status("/rules", mapOf("categoryId" to income, "direction" to "BIJ", "account" to "bestaat-niet")))
        assertEquals(400, status("/rules", mapOf("categoryId" to income, "direction" to "BIJ")))
    }

    @Test @Order(9)
    fun `een tegenpartij met eigen regels en losse keuzes verhuist in een keer`() {
        val ledger = get("/ledger")
        val vervoer = ledger.category("VERVOER")
        val zakelijk = ledger.category("ZAKELIJK")
        val belasting = ledger.category("BELASTING")
        // Sinds de derde test: de wegenbelasting staat via een eigen regel bij Vervoer, de rest bij Belastingen.
        val rule = ledger.path("rules").first { it.path("merchantKey").asText() == "BELASTINGDIENST" && it.path("contains").asText().isNotEmpty() }
        assertEquals(vervoer, rule.path("categoryId").asLong())
        val road = ledger.of("BELASTINGDIENST").filter { it[CATEGORY].asLong() == vervoer }
        val other = ledger.of("BELASTINGDIENST").filter { it[CATEGORY].asLong() == belasting }
        assertTrue(road.isNotEmpty() && other.isNotEmpty())
        // Eén betaling van de rest kreeg ooit een eigen keuze; ook die gaat mee.
        val loose = other.first()[0].asLong()
        post("/assign", mapOf("items" to listOf(mapOf("txns" to listOf(loose), "categoryId" to vervoer))))

        val moved = post("/assign", mapOf(
            "moves" to listOf(mapOf("id" to rule.path("id").asLong(), "categoryId" to zakelijk)),
            "items" to listOf(mapOf("txns" to listOf(loose), "categoryId" to zakelijk)),
        ))
        val after = get("/ledger").of("BELASTINGDIENST")
        assertEquals(road.size + 1, after.count { it[CATEGORY].asLong() == zakelijk })
        assertEquals(0, after.count { it[CATEGORY].asLong() == vervoer })
        // De andere regel van dezelfde tegenpartij blijft waar hij was, en er komt geen regel bij.
        assertEquals(other.size - 1, after.count { it[CATEGORY].asLong() == belasting })
        assertEquals(ledger.path("rules").size(), moved.path("meta").path("rules").size())

        // Eén keer ongedaan maken zet de regel en de losse keuze allebei terug.
        post("/undo", mapOf("token" to moved.path("undo").asText()))
        val back = get("/ledger")
        assertEquals(road.size + 1, back.of("BELASTINGDIENST").count { it[CATEGORY].asLong() == vervoer })
        assertEquals(vervoer, back.path("rules").first { it.path("id").asLong() == rule.path("id").asLong() }.path("categoryId").asLong())

        fun status(body: Any) = rest.exchange("/api/v1/assign", HttpMethod.POST,
            HttpEntity(mapper.writeValueAsString(body), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }), String::class.java).statusCode.value()
        assertEquals(400, status(mapOf("moves" to listOf(mapOf("id" to 999_999, "categoryId" to zakelijk)))))
        assertEquals(400, status(mapOf("moves" to listOf(mapOf("id" to rule.path("id").asLong(), "categoryId" to ledger.category("ONBEKEND"))))))
    }

    @Test @Order(10)
    fun `wat geen vaste last is, onthoudt de server`() {
        val ledger = get("/ledger")
        val winkelen = ledger.category("WINKELEN")
        val vervoer = ledger.category("VERVOER")
        assertEquals(0, ledger.path("notFixed").size())
        fun body(key: String, category: Long, label: String = "", skip: Boolean = true) =
            mapOf("merchantKey" to key, "categoryId" to category, "label" to label, "skip" to skip)
        fun JsonNode.rows() = path("meta").path("notFixed").map { Triple(it.path("merchantKey").asText(), it.path("categoryId").asLong(), it.path("label").asText()) }

        // Een webwinkel waar toevallig elke maand iets besteld wordt.
        val first = post("/not-fixed", body("WEBWINKEL", winkelen))
        assertEquals(listOf(Triple("WEBWINKEL", winkelen, "")), first.rows())
        assertTrue(first.path("undo").isTextual)
        // Nog een keer, of een reeks die er al onder valt, verandert niets.
        assertTrue(post("/not-fixed", body("WEBWINKEL", winkelen)).path("undo").isNull)
        assertEquals(1, post("/not-fixed", body("WEBWINKEL", winkelen, "Bestelling")).rows().size)
        // Bij een tegenpartij met meer reeksen gaat het om één reeks.
        assertEquals(2, post("/not-fixed", body("AUTOCLUB", vervoer, "AB-123-C")).rows().size)
        assertEquals(2, post("/not-fixed", body("AUTOCLUB", vervoer, "XY-999-Z", skip = false)).rows().size)
        assertEquals(2, get("/ledger").path("notFixed").size())

        // Terugzetten haalt ook de keuze voor de hele tegenpartij weg; ongedaan maken zet haar terug.
        val restored = post("/not-fixed", body("WEBWINKEL", winkelen, "Bestelling", skip = false))
        assertEquals(listOf(Triple("AUTOCLUB", vervoer, "AB-123-C")), restored.rows())
        assertEquals(2, post("/undo", mapOf("token" to restored.path("undo").asText())).rows().size)

        // Verdwijnt de categorie, dan gaat de keuze mee naar de nieuwe, of vervalt.
        fun category(name: String) = post("/categories", mapOf("name" to name, "icon" to "🧪", "color" to "#888888", "kind" to "EXPENSE"))
            .path("meta").path("categories").first { it.path("name").asText() == name }.path("id").asLong()
        val moving = category("Proef een")
        post("/not-fixed", body("WEBWINKEL", moving))
        post("/not-fixed", body("BUURMAN", moving))
        val merged = mapper.readTree(rest.exchange("/api/v1/categories/$moving?moveTo=$winkelen", HttpMethod.DELETE, null, String::class.java).body)
        assertEquals(setOf(Triple("AUTOCLUB", vervoer, "AB-123-C"), Triple("BUURMAN", winkelen, ""), Triple("WEBWINKEL", winkelen, "")), merged.rows().toSet())
        val leaving = category("Proef twee")
        post("/not-fixed", body("BUURMAN", leaving))
        val gone = mapper.readTree(rest.exchange("/api/v1/categories/$leaving", HttpMethod.DELETE, null, String::class.java).body)
        assertEquals(3, gone.rows().size)

        fun status(body: Any) = rest.exchange("/api/v1/not-fixed", HttpMethod.POST,
            HttpEntity(mapper.writeValueAsString(body), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }), String::class.java).statusCode.value()
        assertEquals(400, status(body("", winkelen)))
        assertEquals(400, status(body("WEBWINKEL", 999_999)))
        // Opruimen, zodat volgende tests met een schone lijst beginnen.
        merged.rows().forEach { (key, category, label) -> post("/not-fixed", body(key, category, label, skip = false)) }
        assertEquals(0, get("/ledger").path("notFixed").size())
    }
}
