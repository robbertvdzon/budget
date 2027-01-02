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
    "BUDGET_PREVIEW_SKIP_GOOGLE_AUTH=true", "BUDGET_ASSISTANT_BASE_URL=", "BUDGET_BANKING_APP_ID=", "BUDGET_BANKING_PRIVATE_KEY=", "BUDGET_VAPID_PUBLIC=", "BUDGET_VAPID_PRIVATE=", "BUDGET_AGENT_RUNTIME_TOKEN=",
])
@TestMethodOrder(MethodOrderer.OrderAnnotation::class)
class BudgetApiTest {
    @Autowired lateinit var rest: TestRestTemplate
    @Autowired lateinit var mapper: ObjectMapper
    @Autowired lateinit var alerts: AlertService
    @Autowired lateinit var repo: LedgerRepository
    @Autowired lateinit var service: nl.vdzon.budget.ledger.LedgerService

    private fun get(path: String): JsonNode = mapper.readTree(rest.getForObject("/api/v1$path", String::class.java))
    private fun post(path: String, body: Any): JsonNode {
        val headers = HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }
        val response = rest.exchange("/api/v1$path", HttpMethod.POST, HttpEntity(mapper.writeValueAsString(body), headers), String::class.java)
        assertTrue(response.statusCode.is2xxSuccessful) { "POST $path: ${response.statusCode} ${response.body}" }
        return mapper.readTree(response.body)
    }

    private fun postStatus(path: String, body: Any): Int {
        val headers = HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }
        return rest.exchange("/api/v1$path", HttpMethod.POST, HttpEntity(mapper.writeValueAsString(body), headers), String::class.java).statusCode.value()
    }

    // Kolommen van een rij, zoals in LedgerService.row.
    private val MERCHANT = 4; private val POST = 9; private val SOURCE = 10
    private fun JsonNode.category(sys: String) = path("categories").first { it.path("sys").asText() == sys }.path("id").asLong()
    /** Bij een ledger of de meta van een wijziging: per post de categorie. */
    private fun JsonNode.postCats(): Map<Long, Long> = path("posts").associate { it.path("id").asLong() to it.path("categoryId").asLong() }
    private fun JsonNode.other(category: Long) = path("posts").first { it.path("categoryId").asLong() == category && it.path("type").asText() == "O" }.path("id").asLong()
    private fun JsonNode.activeBudget() = path("budgets").first { it.path("active").asBoolean() }.path("id").asLong()
    /** De categorie van een betaling, via zijn post; `null` als hij nog niet is ingedeeld. */
    private fun JsonNode.cat(posts: Map<Long, Long>): Long? = this[POST].takeUnless { it.isNull }?.let { posts[it.asLong()] }
    private fun months(vararg values: Number) = if (values.size == 1) List(12) { values[0] } else values.toList()
    private fun JsonNode.of(merchant: String) = path("transactions").filter { it[MERCHANT].asText() == merchant }

    @Test @Order(1)
    fun `ophalen vult het huishoudboekje met voorstellen`() {
        post("/sync", emptyMap<String, String>())
        val ledger = get("/ledger")
        assertTrue(ledger.path("demo").asBoolean())
        assertTrue(ledger.path("transactions").size() > 500)
        assertEquals(25, ledger.path("categories").size())
        assertEquals(25, ledger.path("posts").count { it.path("type").asText() == "O" })
        assertEquals(1, ledger.path("budgets").count { it.path("active").asBoolean() })
        val p = ledger.postCats()
        assertEquals(3, ledger.path("accounts").size())
        val sources = ledger.path("transactions").groupingBy { it[SOURCE].asText() }.eachCount()
        // Zonder regels is er nog niets nagekeken behalve de overboekingen tussen eigen rekeningen.
        assertEquals(setOf("S", "N", "I"), sources.keys)
        assertTrue(sources.getValue("S") > sources.getValue("N")) { "De meeste betalingen horen een voorstel te hebben: $sources" }
        assertTrue(ledger.of("ALBERT HEIJN").all { it.cat(p) == ledger.category("BOODSCHAPPEN") && it[POST].asLong() == ledger.other(ledger.category("BOODSCHAPPEN")) })
        // Wat de app niet kent, heeft nog geen post: niet ingedeeld.
        val unknown = ledger.path("transactions").filter { it[SOURCE].asText() == "N" }
        assertTrue(unknown.any { it[3].asLong() < 0 } && unknown.all { it[POST].isNull })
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
        assertTrue(result.path("rows").all { it[SOURCE].asText() == "R" && it.cat(result.path("meta").postCats()) == uiteten })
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
        val p = get("/ledger").postCats()
        val after = get("/ledger").of("BELASTINGDIENST")
        assertTrue(after.isNotEmpty() && after.all { it[SOURCE].asText() == "R" })
        assertTrue(after.any { it.cat(p) == vervoer } && after.any { it.cat(p) == belasting })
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
        post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to ledger.activeBudget(), "postId" to ledger.other(boodschappen), "months" to months(1)))))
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

        // Overig hoort bij de categorie en kan niet weg; een categorie die niet bestaat is niet te kiezen.
        fun status(method: HttpMethod, path: String, body: Any? = null) = rest.exchange("/api/v1$path", method,
            body?.let { HttpEntity(mapper.writeValueAsString(it), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }) }, String::class.java).statusCode.value()
        assertEquals(400, status(HttpMethod.DELETE, "/posts/${start.other(winkelen)}"))
        assertEquals(400, status(HttpMethod.POST, "/assign", mapOf("items" to listOf(mapOf("merchantKey" to "ALBERT HEIJN", "categoryId" to 999_999)))))
        assertEquals(400, status(HttpMethod.POST, "/rules", mapOf("postId" to 999_999, "contains" to "zomaar")))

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
    fun `posten en budgetregels, de maanden waarin een post valt tellen mee`() {
        val ledger = get("/ledger")
        val wonen = ledger.category("WONEN")
        val vakantie = ledger.category("VAKANTIE")
        val budget = ledger.activeBudget()
        val month = java.time.YearMonth.now()
        fun status(method: HttpMethod, path: String, body: Any? = null) = rest.exchange("/api/v1$path", method,
            body?.let { HttpEntity(mapper.writeValueAsString(it), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }) }, String::class.java).statusCode.value()
        fun JsonNode.post(name: String) = path("posts").firstOrNull { it.path("name").asText() == name }
        fun JsonNode.line(post: Long) = path("budgets").first { it.path("id").asLong() == budget }.path("lines").firstOrNull { it.path("postId").asLong() == post }
        val inMonth = MutableList<Number>(12) { 0 }.also { it[month.monthValue - 1] = 1000 }
        val elsewhere = MutableList<Number>(12) { 0 }.also { it[(month.monthValue + 5) % 12] = 3000 }

        // Een eenmalige post in een andere maand verandert het budget van deze maand niet.
        val planned = post("/posts", mapOf("categoryId" to vakantie, "name" to " Zomervakantie ", "type" to "E", "start" to month.plusMonths(6).toString(),
            "level" to "LUXE", "lines" to listOf(mapOf("budgetId" to budget, "months" to elsewhere)))).path("meta")
        val holiday = planned.post("Zomervakantie")!!
        assertEquals("E", holiday.path("type").asText())
        assertEquals("LUXE", holiday.path("level").asText())
        assertEquals(3000, planned.line(holiday.path("id").asLong())!!.path("months").sumOf { it.asInt() })
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertTrue(repo.notifications().none { it.title.contains("Vakantie") })

        // Een terugkerende post met een bedrag in deze maand is het budget van de categorie; de hypotheek gaat daar ruim overheen.
        val saved = post("/posts", mapOf("categoryId" to wonen, "name" to "Hypotheek", "type" to "R", "every" to 1, "payment" to "AUTO", "level" to "VERPLICHT",
            "lines" to listOf(mapOf("budgetId" to budget, "months" to inMonth))))
        val hypotheek = saved.path("meta").post("Hypotheek")!!.path("id").asLong()
        repo.clearAlert(month.toString(), wonen, 100)
        repo.clearAlert(month.toString(), wonen, 90)
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(1, repo.notifications().count { it.kind == "OVER" && it.title.contains("Wonen") })

        // Ongedaan maken haalt de post en zijn budgetregel samen weg.
        val undone = post("/undo", mapOf("token" to saved.path("undo").asText())).path("meta")
        assertEquals(null, undone.post("Hypotheek"))
        assertEquals(null, undone.line(hypotheek))

        // Budgetregels wijzigen; zonder maanden gaat de post uit het budget, en dat is ongedaan te maken.
        val id = holiday.path("id").asLong()
        val changed = post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to budget, "postId" to id, "months" to months(250))))).path("meta")
        assertEquals(3000, changed.line(id)!!.path("months").sumOf { it.asInt() })
        val out = post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to budget, "postId" to id, "months" to null))))
        assertEquals(null, out.path("meta").line(id))
        assertEquals(3000, post("/undo", mapOf("token" to out.path("undo").asText())).path("meta").line(id)!!.path("months").sumOf { it.asInt() })
        assertEquals(400, status(HttpMethod.POST, "/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to budget, "postId" to id, "months" to listOf(1, 2))))))

        // Wijzigen, en wat niet mag.
        val renamed = post("/posts", mapOf("id" to id, "categoryId" to vakantie, "name" to "Zomervakantie Italië", "type" to "E", "start" to month.toString(),
            "end" to month.toString())).path("meta").post("Zomervakantie Italië")!!
        assertEquals(month.toString(), renamed.path("end").asText())
        assertEquals(400, status(HttpMethod.POST, "/posts", mapOf("categoryId" to vakantie, "name" to "", "type" to "R")))
        assertEquals(400, status(HttpMethod.POST, "/posts", mapOf("categoryId" to vakantie, "name" to "Fout ritme", "type" to "R", "every" to 5)))
        assertEquals(400, status(HttpMethod.POST, "/posts", mapOf("categoryId" to vakantie, "name" to "Geen maand", "type" to "R", "start" to "volgend jaar")))
        assertEquals(400, status(HttpMethod.POST, "/posts", mapOf("categoryId" to vakantie, "name" to "Nog een Overig", "type" to "O")))

        // Zoveel keer per jaar op wisselende momenten; bij eenmalig telt dat niet.
        val kapper = post("/posts", mapOf("categoryId" to vakantie, "name" to "Kapper", "type" to "R", "every" to 0, "times" to 10))
            .path("meta").post("Kapper")!!
        assertEquals(10, kapper.path("times").asInt())
        val once = post("/posts", mapOf("id" to kapper.path("id").asLong(), "categoryId" to vakantie, "name" to "Kapper", "type" to "E", "times" to 10,
            "start" to month.toString(), "end" to month.toString())).path("meta").post("Kapper")!!
        assertEquals(0, once.path("times").asInt())
        assertEquals(400, status(HttpMethod.POST, "/posts", mapOf("categoryId" to vakantie, "name" to "Te vaak", "type" to "R", "times" to 53)))
        rest.exchange("/api/v1/posts/${kapper.path("id").asLong()}", HttpMethod.DELETE, null, String::class.java)

        // Een post met een regel krijgt zijn betalingen; weghalen zet regel en betalingen terug op Overig.
        val boodschappen = ledger.category("BOODSCHAPPEN")
        val ah = post("/posts", mapOf("categoryId" to boodschappen, "name" to "Supermarkt", "type" to "R",
            "rules" to listOf(mapOf("merchantKey" to "ALBERT HEIJN", "direction" to "AF"))))
        val supermarkt = ah.path("meta").post("Supermarkt")!!.path("id").asLong()
        val p = get("/ledger")
        assertTrue(p.of("ALBERT HEIJN").filter { it[3].asLong() < 0 }.all { it[POST].asLong() == supermarkt })
        val removed = rest.exchange("/api/v1/posts/$supermarkt", HttpMethod.DELETE, null, String::class.java)
        assertTrue(removed.statusCode.is2xxSuccessful) { removed.body.orEmpty() }
        val gone = mapper.readTree(removed.body).path("meta")
        assertEquals(null, gone.post("Supermarkt"))
        val rule = gone.path("rules").first { it.path("merchantKey").asText() == "ALBERT HEIJN" && it.path("direction").asText() == "AF" }
        assertEquals(gone.other(boodschappen), rule.path("postId").asLong())
        rest.exchange("/api/v1/rules/${rule.path("id").asLong()}", HttpMethod.DELETE, null, String::class.java)
        assertTrue(get("/ledger").of("ALBERT HEIJN").all { it[SOURCE].asText() == "S" })

        // Ook inkomsten hebben posten; een inkomstenbudget geeft geen melding.
        val salaris = ledger.category("SALARIS")
        post("/posts", mapOf("categoryId" to salaris, "name" to "Loon", "type" to "R", "lines" to listOf(mapOf("budgetId" to budget, "months" to months(4000)))))
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertTrue(repo.notifications().none { it.title.contains("Salaris") })
        listOf("Loon", "Zomervakantie Italië").forEach { name ->
            rest.exchange("/api/v1/posts/${get("/ledger").post(name)!!.path("id").asLong()}", HttpMethod.DELETE, null, String::class.java)
        }
        assertEquals(25, get("/ledger").path("posts").size())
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
        val basis = mapOf("id" to boodschappen, "name" to "Boodschappen", "icon" to "🛒", "color" to "#3d9a50", "kind" to "EXPENSE")
        val described = post("/categories", basis + mapOf("description" to "  Eten en   drinken voor thuis ")).byId(boodschappen)
        assertEquals("Eten en drinken voor thuis", described.path("description").asText())
        // Wie de toelichting weglaat, laat hem staan; leegmaken kan ook, en blijft leeg.
        assertEquals("Eten en drinken voor thuis", post("/categories", basis).byId(boodschappen).path("description").asText())
        assertEquals("", post("/categories", basis + mapOf("description" to "")).byId(boodschappen).path("description").asText())
        assertEquals(400, status("/categories", basis + mapOf("kind" to "X")))

        // Bij vaste lasten (de terugkerende posten zijn het grootste deel van het budget) is "bijna op" geen nieuws; bij wisselende uitgaven wel.
        val month = java.time.YearMonth.now()
        val p = ledger.postCats()
        val spent = ledger.path("transactions").filter { it.cat(p) == boodschappen && it[2].asText().startsWith(month.toString()) }
            .sumOf { -it[3].asDouble() / 100 }
        assertTrue(spent > 10) { "Geen boodschappen deze maand in de voorbeeldgegevens: $spent" }
        // Een budget waarvan nu ruim 95% is gebruikt: voorbij de grens (hierboven op 90% gezet), maar nog niet op.
        val roomy = Math.ceil(spent / 0.96)
        fun warnings() = repo.notifications().count { it.kind == "WARN" && it.title.contains("Boodschappen") }
        val budget = ledger.activeBudget()
        val pakket = post("/posts", mapOf("categoryId" to boodschappen, "name" to "Boodschappenpakket", "type" to "R",
            "lines" to listOf(mapOf("budgetId" to budget, "months" to months(roomy))))).path("meta")
            .path("posts").first { it.path("name").asText() == "Boodschappenpakket" }.path("id").asLong()
        post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to budget, "postId" to ledger.other(boodschappen), "months" to null))))
        listOf(90, 100).forEach { repo.clearAlert(month.toString(), boodschappen, it) }
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(0, warnings())
        post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to budget, "postId" to pakket, "months" to null),
            mapOf("budgetId" to budget, "postId" to ledger.other(boodschappen), "months" to months(roomy)))))
        // De eigen wijziging heeft de stand al vastgelegd; pas een nieuwe boeking geeft een bericht.
        listOf(90, 100).forEach { repo.clearAlert(month.toString(), boodschappen, it) }
        alerts.evaluate(notify = true, added = 1, today = LocalDate.now())
        assertEquals(1, warnings())
        rest.exchange("/api/v1/posts/$pakket", HttpMethod.DELETE, null, String::class.java)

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
        val p = ledger.postCats()
        val road = ledger.of("BELASTINGDIENST").filter { it.cat(p) == vervoer }
        val other = ledger.of("BELASTINGDIENST").filter { it.cat(p) == belasting }
        assertTrue(road.isNotEmpty() && other.isNotEmpty())
        // Eén betaling van de rest kreeg ooit een eigen keuze; ook die gaat mee.
        val loose = other.first()[0].asLong()
        post("/assign", mapOf("items" to listOf(mapOf("txns" to listOf(loose), "categoryId" to vervoer))))

        val moved = post("/assign", mapOf(
            "moves" to listOf(mapOf("id" to rule.path("id").asLong(), "categoryId" to zakelijk)),
            "items" to listOf(mapOf("txns" to listOf(loose), "categoryId" to zakelijk)),
        ))
        val after = get("/ledger").of("BELASTINGDIENST")
        assertEquals(road.size + 1, after.count { it.cat(p) == zakelijk })
        assertEquals(0, after.count { it.cat(p) == vervoer })
        // De andere regel van dezelfde tegenpartij blijft waar hij was, en er komt geen regel bij.
        assertEquals(other.size - 1, after.count { it.cat(p) == belasting })
        assertEquals(ledger.path("rules").size(), moved.path("meta").path("rules").size())

        // Eén keer ongedaan maken zet de regel en de losse keuze allebei terug.
        post("/undo", mapOf("token" to moved.path("undo").asText()))
        val back = get("/ledger")
        assertEquals(road.size + 1, back.of("BELASTINGDIENST").count { it.cat(p) == vervoer })
        assertEquals(vervoer, back.path("rules").first { it.path("id").asLong() == rule.path("id").asLong() }.path("categoryId").asLong())

        fun status(body: Any) = rest.exchange("/api/v1/assign", HttpMethod.POST,
            HttpEntity(mapper.writeValueAsString(body), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }), String::class.java).statusCode.value()
        assertEquals(400, status(mapOf("moves" to listOf(mapOf("id" to 999_999, "categoryId" to zakelijk)))))
        assertEquals(400, status(mapOf("moves" to listOf(mapOf("id" to rule.path("id").asLong(), "categoryId" to 999_999)))))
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

    @Test @Order(30)
    fun `budgetten naast elkaar, een actief budget, en een melding als een beeindigde post toch weer afschrijft`() {
        val ledger = get("/ledger")
        val abonnementen = ledger.category("ABONNEMENT")
        val month = java.time.YearMonth.now()
        fun status(method: HttpMethod, path: String, body: Any? = null) = rest.exchange("/api/v1$path", method,
            body?.let { HttpEntity(mapper.writeValueAsString(it), HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }) }, String::class.java).statusCode.value()
        fun JsonNode.budget(name: String) = path("budgets").first { it.path("name").asText() == name }
        val main = ledger.activeBudget()

        val krant = post("/posts", mapOf("categoryId" to abonnementen, "name" to "Proefkrant", "type" to "R", "every" to 1,
            "lines" to listOf(mapOf("budgetId" to main, "months" to months(38))), "rules" to listOf(mapOf("merchantKey" to "PROEFKRANT"))))
            .path("meta").path("posts").first { it.path("name").asText() == "Proefkrant" }.path("id").asLong()

        // Een kopie heeft dezelfde budgetregels en is los te veranderen; de naam is uniek.
        val copy = post("/budgets", mapOf("name" to " Besparing ", "year" to 2027, "copyOf" to main)).path("meta").budget("Besparing")
        assertEquals(main, copy.path("basedOn").asLong())
        assertEquals(ledger.path("budgets").first { it.path("id").asLong() == main }.path("lines").size() + 1, copy.path("lines").size())
        assertEquals(400, status(HttpMethod.POST, "/budgets", mapOf("name" to "besparing", "year" to 2027)))
        assertEquals(400, status(HttpMethod.POST, "/budgets", mapOf("name" to "", "year" to 2027)))
        val saving = copy.path("id").asLong()
        val lowered = post("/budget-lines", mapOf("lines" to listOf(mapOf("budgetId" to saving, "postId" to krant, "months" to null)))).path("meta")
        assertTrue(lowered.budget("Besparing").path("lines").none { it.path("postId").asLong() == krant })
        assertTrue(lowered.path("budgets").first { it.path("id").asLong() == main }.path("lines").any { it.path("postId").asLong() == krant })
        val renamed = post("/budgets", mapOf("id" to saving, "name" to "Besparing 2027", "year" to 2027)).path("meta")
        assertEquals(2, renamed.path("budgets").size())

        // Eén budget is actief; het actieve budget kan niet weg, een ander wel (en terug).
        assertEquals(saving, post("/budgets/$saving/activate", emptyMap<String, String>()).path("meta").activeBudget())
        assertEquals(400, status(HttpMethod.DELETE, "/budgets/$saving"))
        post("/budgets/$main/activate", emptyMap<String, String>())
        val removed = mapper.readTree(rest.exchange("/api/v1/budgets/$saving", HttpMethod.DELETE, null, String::class.java).body)
        assertEquals(1, removed.path("meta").path("budgets").size())
        assertEquals(2, post("/undo", mapOf("token" to removed.path("undo").asText())).path("meta").path("budgets").size())

        // De krant loopt tot vorige maand; schrijft hij daarna toch weer af, dan volgt precies één melding per afschrijving.
        post("/posts", mapOf("id" to krant, "categoryId" to abonnementen, "name" to "Proefkrant", "type" to "R", "every" to 1, "end" to month.minusMonths(1).toString()))
        val account = repo.accounts().first { it.included }.id
        val tomorrow = LocalDate.now().plusDays(1)
        repo.insertTxn(nl.vdzon.budget.ledger.Txn("proefkrant-1", 0, account, tomorrow, java.math.BigDecimal("-38.00"), "Proefkrant", "", "Abonnement", "PROEFKRANT",
            "Proefkrant", "Abonnement", "", null, null, "", null), java.time.Instant.now())
        post("/assign", mapOf("items" to listOf(mapOf("merchantKey" to "PROEFKRANT", "postId" to krant))))
        fun warnings() = repo.notifications().count { it.kind == "STOPPED" && it.title.contains("Proefkrant") }
        alerts.evaluate(notify = false, today = tomorrow)
        assertEquals(0, warnings())
        alerts.evaluate(notify = true, added = 1, today = tomorrow)
        alerts.evaluate(notify = true, added = 1, today = tomorrow)
        assertEquals(1, warnings())
    }

    @Test @Order(31)
    fun `een creditcardafschrift inlezen zet de aankopen erin en telt de afrekening niet nog eens`() {
        fun upload(name: String, bytes: ByteArray): JsonNode {
            val form = org.springframework.util.LinkedMultiValueMap<String, Any>()
            form.add("file", object : org.springframework.core.io.ByteArrayResource(bytes) { override fun getFilename() = name })
            val response = rest.exchange("/api/v1/cards/import", HttpMethod.POST,
                HttpEntity(form, HttpHeaders().apply { contentType = MediaType.MULTIPART_FORM_DATA }), String::class.java)
            assertTrue(response.statusCode.is2xxSuccessful) { "inlezen: ${response.statusCode} ${response.body}" }
            return mapper.readTree(response.body)
        }
        // De kaartmaatschappij schrijft het nieuwe saldo van het afschrift een paar dagen later van de bankrekening af.
        val bank = repo.accounts().first { it.included }.id
        val debit = nl.vdzon.budget.ledger.Merchants.of("INT CARD SERVICES", "")
        repo.insertTxn(nl.vdzon.budget.ledger.Txn("proef-afrekening", 0, bank, LocalDate.of(2026, 10, 6), java.math.BigDecimal("-180.45"), "INT CARD SERVICES", "",
            "", debit.key, debit.name, debit.detail, "", null, null, "", null), java.time.Instant.now())
        // Een even groot bedrag aan iemand anders is geen afrekening van de kaart.
        repo.insertTxn(nl.vdzon.budget.ledger.Txn("proef-toeval", 0, bank, LocalDate.of(2026, 10, 7), java.math.BigDecimal("-180.45"), "Proefgarage", "",
            "", "PROEFGARAGE", "Proefgarage", "", "", null, null, "", null), java.time.Instant.now())

        val first = upload("afschrift-2026-10.pdf", nl.vdzon.budget.cards.ExampleStatement.october())
        assertTrue(first.path("ok").asBoolean()) { first.toString() }
        assertEquals(6, first.path("added").asInt())
        assertEquals("2026-10-01", first.path("date").asText())

        val ledger = get("/ledger")
        val account = ledger.path("accounts").single { it.path("id").asText() == "cc-9999" }
        assertEquals("Creditcard ····9999", account.path("name").asText())
        val card = ledger.path("transactions").filter { it[1].asText() == "cc-9999" }
        assertEquals(6, card.size)
        assertEquals(listOf(-1250L, -1795L, 500L, -350L, -350L, -14300L), card.sortedBy { it[0].asLong() }.map { it[3].asLong() })
        assertEquals("2026-08-28", card.minOf { it[2].asText() })
        // De winkel is de tegenpartij, zonder de plaats erin; de plaats staat in de toelichting.
        assertEquals(2, card.count { it[MERCHANT].asText() == "KOFFIEBAR TEST" })
        assertEquals("Creditcard, Utrecht NLD", card.first { it[MERCHANT].asText() == "KOFFIEBAR TEST" }[6].asText())
        // "PROEFWINKEL*BESTELLING 12" is dezelfde winkel als "PROEFWINKEL".
        assertEquals(2, card.count { it[MERCHANT].asText() == "PROEFWINKEL" })
        // Na een verbetering van de naamherkenning houdt een creditcardaankoop zijn naam.
        fun names() = repo.transactions().filter { it.id.startsWith("cc-") }.associate { it.id to Triple(it.merchantKey, it.merchantName, it.detail) }
        val before = names()
        repo.putSetting("merchantVersion", "oud")
        service.init()
        assertEquals(before, names())
        // De afrekening bij de bank telt niet meer mee; het toevallig even grote bedrag wel.
        fun row(merchant: String) = ledger.path("transactions").first { it[MERCHANT].asText() == merchant && it[2].asText().startsWith("2026-10-0") && it[3].asLong() == -18045L }
        val p = ledger.postCats()
        assertEquals(ledger.category("INTERN"), row(debit.key).cat(p))
        assertEquals("I", row(debit.key)[SOURCE].asText())
        assertNotEquals(ledger.category("INTERN"), row("PROEFGARAGE").cat(p))
        assertEquals(listOf("2026-10-01"), ledger.path("cardStatements").map { it.path("date").asText() })

        // Telt de kaart niet mee, dan is de afrekening weer gewoon een uitgave aan de creditcard.
        post("/accounts/cc-9999", mapOf("label" to "", "included" to false))
        val without = get("/ledger")
        assertEquals(without.category("CREDITCARD"), without.path("transactions").first { it[MERCHANT].asText() == debit.key && it[3].asLong() == -18045L }.cat(p))
        post("/accounts/cc-9999", mapOf("label" to "", "included" to true))
        val back = get("/ledger")
        assertEquals(back.category("INTERN"), back.path("transactions").first { it[MERCHANT].asText() == debit.key && it[3].asLong() == -18045L }.cat(p))

        // Nog een keer hetzelfde afschrift voegt niets toe.
        val again = upload("afschrift-2026-10.pdf", nl.vdzon.budget.cards.ExampleStatement.october())
        assertEquals(0, again.path("added").asInt())
        assertEquals(6, get("/ledger").path("transactions").count { it[1].asText() == "cc-9999" })
        assertEquals(1, get("/ledger").path("cardStatements").size())

        // Iets anders dan een afschrift wordt geweigerd, met uitleg.
        val wrong = upload("vakantiefoto.pdf", "geen pdf".toByteArray())
        assertEquals(false, wrong.path("ok").asBoolean())
        assertTrue(wrong.path("message").asText().contains("ICS"))
    }

    @Test @Order(40)
    fun `analyse per categorie met toelichting, profiel en besluiten`() {
        val ledger = get("/ledger")
        val category = ledger.path("categories").first { it.path("kind").asText() == "EXPENSE" && ledger.path("posts").count { p -> p.path("categoryId").asLong() == it.path("id").asLong() } > 1 }.path("id").asLong()
        val empty = get("/analysis/$category")
        assertEquals(true, empty.path("configured").asBoolean())
        assertEquals(true, empty.path("sample").asBoolean())
        assertEquals(0, empty.path("analyses").size())

        post("/household", mapOf("composition" to "Paar", "age" to "45 – 55 jaar", "income" to "€ 5.000 – 6.000", "housing" to "Koophuis", "work" to "Loondienst"))
        assertEquals("Paar", post("/analysis/$category/note", mapOf("note" to "Sport vinden we belangrijk.")).path("household").path("composition").asText())
        assertEquals(true, post("/analysis/$category/monthly", mapOf("on" to true)).path("monthly").asBoolean())

        val started = post("/analysis/$category/run", emptyMap<String, Any>())
        assertEquals("RUNNING", started.path("status").asText())
        var done: JsonNode = started
        repeat(100) { if (done.path("status").asText() == "RUNNING") { Thread.sleep(100); done = get("/analysis/$category").path("analyses")[0] } }
        assertEquals("DONE", done.path("status").asText()) { done.toString() }
        assertTrue(done.path("content").path("summary").asText().startsWith("Proefanalyse"))
        assertEquals("Sport vinden we belangrijk.", get("/analysis/$category").path("note").asText())

        val idea = done.path("content").path("ideas")[0].path("id").asText()
        val decided = post("/analysis/item/${done.path("id").asLong()}/decision", mapOf("key" to "idea:$idea", "value" to mapOf("state" to "rejected")))
        assertEquals("rejected", decided.path("decisions").path("idea:$idea").path("state").asText())
        val cleared = post("/analysis/item/${done.path("id").asLong()}/decision", mapOf("key" to "idea:$idea", "value" to null))
        assertEquals(0, cleared.path("decisions").size())
    }

    @Test @Order(41)
    fun `een post op de lijst bezuinigen zetten en terug`() {
        val ledger = get("/ledger")
        val post = ledger.path("posts").first { it.path("type").asText() == "R" }
        val id = post.path("id").asLong()
        assertEquals(false, post.path("saveCheck").asBoolean())
        val on = post("/posts/$id/saving", mapOf("check" to true, "note" to "  sim-only   bekijken "))
        val after = on.path("meta").path("posts").first { it.path("id").asLong() == id }
        assertEquals(true, after.path("saveCheck").asBoolean())
        assertEquals("sim-only bekijken", after.path("saveNote").asText())
        // Gewoon de post wijzigen laat het vinkje staan.
        post("/posts", mapOf("id" to id, "categoryId" to post.path("categoryId").asLong(), "name" to post.path("name").asText(), "type" to "R"))
        assertEquals(true, get("/ledger").path("posts").first { it.path("id").asLong() == id }.path("saveCheck").asBoolean())
        post("/undo", mapOf("token" to post("/posts/$id/saving", mapOf("check" to false, "note" to "")).path("undo").asText()))
        assertEquals(true, get("/ledger").path("posts").first { it.path("id").asLong() == id }.path("saveCheck").asBoolean())
    }

    @Test @Order(42)
    fun `een deel van een bijschrijving als gift aanmerken`() {
        val row = get("/ledger").path("transactions").first { it[3].asLong() > 1000 }
        val n = row[0].asLong()
        val total = row[3].asLong()
        val gift = (total / 2) / 100
        val changed = post("/transactions/$n/gift", mapOf("amount" to gift))
        val after = changed.path("rows").first { it[0].asLong() == n }
        assertEquals(gift * 100, after[12].asLong())
        assertEquals(total - gift * 100, after[3].asLong())
        // Meer dan het bedrag kan niet; ongedaan maken zet de gift terug op 0.
        assertEquals(400, postStatus("/transactions/$n/gift", mapOf("amount" to total)))
        post("/undo", mapOf("token" to changed.path("undo").asText()))
        val back = get("/ledger").path("transactions").first { it[0].asLong() == n }
        assertEquals(0, back[12].asLong())
        assertEquals(total, back[3].asLong())
    }

    @Test @Order(43)
    fun `alles analyseren en daarna het geheel`() {
        val started = post("/analysis/all/run", emptyMap<String, Any>())
        assertTrue(started.path("categories").asInt() > 0) { started.toString() }
        var state = get("/analysis/0").path("batch")
        repeat(200) { if (!state.path("finished").asBoolean()) { Thread.sleep(100); state = get("/analysis/0").path("batch") } }
        assertEquals(true, state.path("finished").asBoolean()) { state.toString() }
        assertEquals(state.path("categories").asInt(), state.path("done").asInt())
        val total = get("/analysis/0").path("analyses")[0]
        assertEquals("DONE", total.path("status").asText()) { total.toString() }
        assertEquals(0, total.path("categoryId").asLong())
    }

    @Test @Order(44)
    fun `een bezuiniging in het logboek blijft staan als de post weg is`() {
        val ledger = get("/ledger")
        val postNode = ledger.path("posts").first { it.path("type").asText() == "R" }
        val postId = postNode.path("id").asLong()
        val saved = post("/choices", mapOf("kind" to "SAVED", "date" to "2026-12-01", "postId" to postId, "title" to "Ander abonnement",
            "beforeMonth" to 118, "afterMonth" to 75, "note" to "contract tot 2028"))
        val choice = saved.path("meta").path("choices").first()
        assertEquals("Ander abonnement", choice.path("title").asText())
        assertEquals(postNode.path("name").asText(), choice.path("postName").asText())
        assertEquals(0, java.math.BigDecimal("75").compareTo(choice.path("afterMonth").decimalValue()))
        post("/choices", mapOf("kind" to "KEPT", "date" to "2026-12-02", "title" to "Sportschool houden we"))
        assertEquals(400, postStatus("/choices", mapOf("kind" to "SAVED", "date" to "2026-12-02", "title" to "")))
        assertEquals(400, postStatus("/choices", mapOf("kind" to "ANDERS", "date" to "2026-12-02", "title" to "x")))
        val id = choice.path("id").asLong()
        assertTrue(rest.exchange("/api/v1/choices/$id", HttpMethod.DELETE, null, String::class.java).statusCode.is2xxSuccessful)
        assertEquals(1, get("/ledger").path("choices").size())
    }

    @Test @Order(45)
    fun `een bezuinigingsplan over de posten op de lijst`() {
        val postNode = get("/ledger").path("posts").first { it.path("type").asText() == "R" }
        val postId = postNode.path("id").asLong()
        post("/posts/$postId/saving", mapOf("check" to true, "note" to "tv voor sport"))
        post("/analysis/-1/run", emptyMap<String, Any>())
        var latest = get("/analysis/-1").path("analyses")[0]
        repeat(100) { if (latest.path("status").asText() == "RUNNING") { Thread.sleep(100); latest = get("/analysis/-1").path("analyses")[0] } }
        assertEquals("DONE", latest.path("status").asText()) { latest.toString() }
        assertTrue(latest.path("content").path("items").any { item -> item.path("postIds").any { it.asLong() == postId } })
    }

    @Autowired lateinit var manager: org.springframework.transaction.PlatformTransactionManager

    @Test @Order(Int.MAX_VALUE)
    fun `een eigen indeling blijft staan als de bank een betaling in behandeling boekt`() {
        fun row(id: String, pending: Boolean) = nl.vdzon.budget.bank.BankTxnRow(id, "demo-samen", LocalDate.now(), java.math.BigDecimal("-51.03"), "Proefwinkel", "", "", pending = pending)
        var rows = listOf(row("open-1", true))
        val gateway = object : nl.vdzon.budget.bank.BankGateway {
            override val demo = true
            override fun snapshot(from: LocalDate?) = nl.vdzon.budget.bank.BankSnapshot(emptyList(), emptyList(), null, rows)
        }
        val ledger = nl.vdzon.budget.ledger.LedgerService(repo, gateway, alerts, manager)
        ledger.sync()
        assertTrue(repo.transactions().single { it.id == "open-1" }.pending)
        val post = repo.posts().first().id
        repo.setManual("open-1", post)
        rows = listOf(row("geboekt-1", false))
        ledger.sync()
        assertTrue(repo.transactions().none { it.id == "open-1" })
        assertEquals(post, repo.transactions().single { it.id == "geboekt-1" }.let { assertTrue(!it.pending); it.postId })
    }
}
