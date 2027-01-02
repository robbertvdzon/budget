package nl.vdzon.budget.plan

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.sun.net.httpserver.HttpServer
import nl.vdzon.budget.ledger.LedgerService
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.client.TestRestTemplate
import org.springframework.http.HttpEntity
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.time.LocalDate
import java.util.concurrent.CopyOnWriteArrayList

/** De vooruitblik en de maandmail over de hele keten, met een nagebootste facturatie-app en mailserver. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = [
    "spring.datasource.url=jdbc:h2:mem:plantest;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
    "spring.datasource.username=sa", "spring.datasource.password=",
    "BUDGET_PREVIEW_SKIP_GOOGLE_AUTH=true", "BUDGET_ALLOWED_EMAILS=preview@budget.local,ander@budget.local", "BUDGET_ASSISTANT_BASE_URL=", "BUDGET_BANKING_APP_ID=",
    "BUDGET_BANKING_PRIVATE_KEY=", "BUDGET_VAPID_PUBLIC=", "BUDGET_VAPID_PRIVATE=", "BUDGET_AGENT_RUNTIME_TOKEN=",
    "BUDGET_MAIL_HOST=127.0.0.1", "BUDGET_MAIL_USER=", "BUDGET_MAIL_PASSWORD=", "BUDGET_MAIL_FROM=budget@budget.local",
])
class PlanApiTest {
    @Autowired lateinit var rest: TestRestTemplate
    @Autowired lateinit var mapper: ObjectMapper
    @Autowired lateinit var ledger: LedgerService
    @Autowired lateinit var mail: MailService
    @Autowired lateinit var plan: PlanService
    @Autowired lateinit var jdbc: org.springframework.jdbc.core.JdbcTemplate

    private fun call(method: HttpMethod, path: String, body: Any? = null): Pair<Int, JsonNode> {
        val headers = HttpHeaders().apply { contentType = MediaType.APPLICATION_JSON }
        val r = rest.exchange("/api/v1$path", method, HttpEntity(body?.let(mapper::writeValueAsString), headers), String::class.java)
        return r.statusCode.value() to mapper.readTree(r.body ?: "{}")
    }
    private fun get(path: String) = call(HttpMethod.GET, path).second
    private fun post(path: String, body: Any) = call(HttpMethod.POST, path, body)

    @BeforeEach fun fill() { ledger.sync(); smtp.mails.clear() }

    private fun upload(pdf: ByteArray): JsonNode {
        val form = org.springframework.util.LinkedMultiValueMap<String, Any>()
        form.add("file", object : org.springframework.core.io.ByteArrayResource(pdf) { override fun getFilename() = "rapport.pdf" })
        val r = rest.exchange("/api/v1/plan/investments/import", HttpMethod.POST, HttpEntity(form, HttpHeaders().apply { contentType = MediaType.MULTIPART_FORM_DATA }), String::class.java)
        return mapper.readTree(r.body)
    }

    @Test
    fun `kwartaalrapporten zetten de stand in de vooruitblik en tellen niet dubbel`() {
        fun place() = get("/plan").path("places").map { it.path("place") }.single { it.path("reportAccount").asText() == "NL00BNDA******1234" }
        val pay = get("/plan").path("forecast").path("pay")
        val second = ExampleReport.pdf(2, 2026, "1.000,00", "100,00", "1.150,00", "50,00")
        assertTrue(upload(second).path("ok").asBoolean())
        assertEquals("INVEST", place().path("kind").asText())
        assertEquals(1150.0, place().path("balance").asDouble(), 0.001)
        assertEquals("2026-06-30", place().path("balanceOn").asText())
        assertEquals(pay, get("/plan").path("forecast").path("pay"))

        // Nog een keer hetzelfde rapport, en een ouder: de stand blijft die van het nieuwste.
        assertEquals(1, upload(second).path("known").asInt())
        upload(ExampleReport.pdf(1, 2026, "900,00", "0,00", "1.000,00", "100,00"))
        val reports = get("/plan/investments").single { it.path("account").asText() == "NL00BNDA******1234" }.path("reports")
        assertEquals(listOf(1, 2), reports.map { it.path("quarter").asInt() })
        assertEquals(1, reports[1].path("funds").size())
        assertEquals(1150.0, place().path("balance").asDouble(), 0.001)

        // Een andere naam is geen nieuwe stand; een eigen bedrag wel, en dat blijft staan tot er een rapport van later is.
        val id = place().path("id").asLong()
        post("/plan/places", mapOf("id" to id, "name" to "Mijn beleggingen", "kind" to "INVEST", "balance" to 1150))
        assertEquals("2026-06-30", place().path("balanceOn").asText())
        post("/plan/places", mapOf("id" to id, "name" to "Mijn beleggingen", "kind" to "INVEST", "balance" to 1300))
        upload(second)
        assertEquals(1300.0, place().path("balance").asDouble(), 0.001)
        assertEquals("Mijn beleggingen", place().path("name").asText())

        assertFalse(upload("onzin".toByteArray()).path("ok").asBoolean())
        call(HttpMethod.DELETE, "/plan/places/$id")
        assertTrue(get("/plan/investments").none { it.path("account").asText() == "NL00BNDA******1234" })
    }

    @Test
    fun `plekken, extra's en facturen tellen mee in de vooruitblik`() {
        val before = get("/plan").path("forecast")
        assertEquals(12, before.path("months").size())
        val (_, withPlace) = post("/plan/places", mapOf("name" to "Spaarpot", "kind" to "RESERVE", "balance" to 1000, "rate" to 2.5))
        assertEquals(before.path("reserve").asDouble() + 1000, withPlace.path("forecast").path("reserve").asDouble(), 0.001)
        val (_, invest) = post("/plan/places", mapOf("name" to "Beleggen", "kind" to "INVEST", "balance" to 5000))
        assertEquals(withPlace.path("forecast").path("reserve"), invest.path("forecast").path("reserve"))
        val linked = invest.path("places").first { it.path("place").path("accountId").isTextual }.path("place")
        val (_, out) = post("/plan/places", mapOf("accountId" to linked.path("accountId").asText(), "kind" to "OUT"))
        assertEquals("OUT", out.path("places").first { it.path("place").path("accountId") == linked.path("accountId") }.path("place").path("kind").asText())
        val next = LocalDate.now().withDayOfMonth(1).plusMonths(1).toString().take(7)
        val (_, extra) = post("/plan/extras", mapOf("name" to "Pensioen", "amount" to -100, "every" to 1, "start" to next))
        assertEquals(0, (-100).toBigDecimal().compareTo(extra.path("forecast").path("months")[1].path("extras").decimalValue()))
        assertEquals(400, post("/plan/extras", mapOf("name" to "Fout", "amount" to -100, "every" to 5, "start" to next)).first)
        assertEquals(400, post("/plan/places", mapOf("name" to "", "kind" to "RESERVE", "balance" to 1)).first)

        val data = get("/ledger")
        val income = data.path("categories").first { it.path("sys").asText() == "INKOMEN" }.path("id").asLong()
        val job = data.path("posts").first { it.path("categoryId").asLong() == income }.path("id").asLong()
        val (status, plan) = post("/plan/settings", mapOf("minimum" to 12000, "invoiceOwner" to "ander@budget.local", "invoicePostId" to job))
        assertEquals(200, status)
        assertEquals(12000.0, plan.path("forecast").path("minimum").asDouble(), 0.001)
        assertEquals(listOf("F-1"), plan.path("forecast").path("invoices").map { it.path("number").asText() })
        assertEquals(400, post("/plan/settings", mapOf("invoiceOwner" to "vreemd@example.com")).first)
        assertEquals(400, post("/plan/settings", mapOf("mainAccount" to "bestaat-niet")).first)
        val payId = plan.path("places").map { it.path("place") }.first { it.path("accountId").isTextual && it.path("kind").asText() == "PAY" }.path("accountId").asText()
        val (_, withMain) = post("/plan/settings", mapOf("mainAccount" to payId, "mainMax" to 6000, "daily" to 25))
        assertEquals(3, withMain.path("forecast").path("flow").path("accounts").size())
        assertEquals(6000.0, withMain.path("settings").path("mainMax").asDouble(), 0.001)
        assertEquals(400, post("/plan/settings", mapOf("mainAccount" to payId, "dailyAccount" to payId)).first)
        assertEquals(400, post("/plan/settings", mapOf("dailyBuffer" to 500, "dailyAlarm" to 900)).first)
        post("/plan/settings", mapOf("minimum" to 12000, "invoiceOwner" to "ander@budget.local", "invoicePostId" to job))
    }

    @Test
    fun `een testmail gaat naar de aanvrager en de maandmail één keer naar iedereen`() {
        assertEquals("preview@budget.local", post("/mail/test", emptyMap<String, String>()).second.path("to").asText())
        assertEquals(listOf("preview@budget.local"), smtp.mails.map { it.first })
        assertTrue(jakarta.mail.internet.MimeUtility.decodeText(jakarta.mail.internet.MimeUtility.unfold(smtp.mails.single().second.substringAfter("Subject: ").substringBefore("\nMIME"))).startsWith("[Test] "))
        assertTrue(smtp.mails.single().second.contains("text/html"))
        smtp.mails.clear()

        mail.sendMonthly(mail.lastMonth())
        assertTrue(smtp.mails.isEmpty()) { "Uitgezet gaat er niets uit" }
        assertEquals(400, post("/mail", mapOf("on" to true, "to" to listOf("vreemd@example.com"))).first)
        assertEquals(400, post("/mail", mapOf("on" to true, "to" to emptyList<String>())).first)
        assertEquals(200, post("/mail", mapOf("on" to true, "to" to listOf("preview@budget.local", "ander@budget.local"))).first)
        smtp.refuse = "ander@budget.local"
        mail.sendMonthly(mail.lastMonth())
        assertEquals(listOf("preview@budget.local"), smtp.mails.map { it.first })
        assertFalse(get("/mail").path("lastError").isNull)
        smtp.refuse = ""
        repeat(2) { mail.sendMonthly(mail.lastMonth()) }
        assertEquals(listOf("preview@budget.local", "ander@budget.local"), smtp.mails.map { it.first })
        assertTrue(get("/mail").path("lastError").isNull)
    }

    @Test
    fun `de grafiek zit als plaatje in de verstuurde mail`() {
        val account = plan.places().first { it.accountId != null && it.kind == PlaceKind.PAY && it.balance != null }.accountId!!
        val before = plan.settings()
        try {
            plan.saveSettings(before.copy(mainAccount = account))
            post("/mail/test", emptyMap<String, String>())
            val message = smtp.mails.single().second
            assertTrue(message.contains("Content-ID: <verloop-main>") && message.contains("Content-Type: image/png")) { message.take(2000) }
            assertTrue(get("/mail/preview").path("html").asText().contains("data:image/png;base64,"))
        } finally { plan.saveSettings(before) }
    }

    @Test
    fun `een actie geeft één mail, na een week nog een, en niets als de mail uit staat`() {
        jdbc.update("insert into plan_extra (name, amount, every_months, start_month, end_month, pay_day) values ('Ramp', -9000000, 0, ?, '', 1)", LocalDate.now().plusMonths(2).toString().take(7))
        try {
            val day = LocalDate.now()
            post("/mail", mapOf("on" to false, "to" to listOf("preview@budget.local")))
            mail.sendUrgent(day)
            assertTrue(smtp.mails.isEmpty())
            post("/mail", mapOf("on" to true, "to" to listOf("preview@budget.local", "ander@budget.local")))
            smtp.refuse = "ander@budget.local"
            mail.sendUrgent(day)
            assertEquals(listOf("preview@budget.local"), smtp.mails.map { it.first })
            smtp.refuse = ""
            repeat(2) { mail.sendUrgent(day) }
            assertEquals(listOf("preview@budget.local", "ander@budget.local"), smtp.mails.map { it.first })
            mail.sendUrgent(day.plusDays(7))
            assertEquals(4, smtp.mails.size)
        } finally {
            jdbc.update("delete from plan_extra where name = 'Ramp'"); post("/mail", mapOf("on" to false, "to" to emptyList<String>()))
        }
    }

    @Test
    fun `je kiest zelf welke uitgaven in de mail staan`() {
        val all = get("/ledger").path("categories").filter { it.path("kind").asText() == "EXPENSE" }
        val chosen = all.last()
        val (_, saved) = post("/mail", mapOf("on" to false, "to" to emptyList<String>(), "watch" to listOf(chosen.path("id").asLong())))
        assertEquals(listOf(chosen.path("id").asLong()), saved.path("settings").path("watch").map { it.asLong() })
        assertTrue(get("/mail/preview").path("html").asText().contains("Waar jullie zelf op kunnen sturen"))
    }

    @Test
    fun `iedereen kan een eigen mailadres kiezen en leeg is weer het inlogadres`() {
        val me = "preview@budget.local"
        val (_, saved) = post("/mail/address", mapOf("person" to me, "address" to " ik@elders.example "))
        assertEquals("ik@elders.example", saved.path("addresses").path(me).asText())
        assertEquals("ander@budget.local", saved.path("addresses").path("ander@budget.local").asText())
        assertEquals("ik@elders.example", post("/mail/test", emptyMap<String, String>()).second.path("to").asText())
        assertEquals(listOf("ik@elders.example"), smtp.mails.map { it.first })
        listOf("geen adres", "a@b.nl,c@d.nl", "a@b.nl\r\nBcc: c@d.nl", "Naam <a@b.nl>", "a@b").forEach {
            assertEquals(400, post("/mail/address", mapOf("person" to me, "address" to it)).first) { it }
        }
        assertEquals(400, post("/mail/address", mapOf("person" to "vreemd@example.com", "address" to "a@b.nl")).first)
        assertEquals(me, post("/mail/address", mapOf("person" to me, "address" to "")).second.path("addresses").path(me).asText())
    }

    @Test
    fun `namen in de mail worden als tekst getoond`() {
        val next = LocalDate.now().withDayOfMonth(1).plusMonths(1).toString().take(7)
        post("/plan/extras", mapOf("name" to "<img src=x>", "amount" to -600, "every" to 0, "start" to next))
        val html = get("/mail/preview").path("html").asText()
        assertTrue(html.contains("&lt;img src=x&gt;") && !html.contains("<img src=x"))
    }

    companion object {
        private val smtp = FakeSmtp()
        private val invoices = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0).apply {
            createContext("/api/v1/internal/invoices/snapshot") { x ->
                val ok = x.requestHeaders.getFirst("X-Service-Token") == "t".repeat(32) && x.requestURI.query == "owner=ander@budget.local"
                val due = LocalDate.now().plusDays(10)
                val body = """{"invoices":[{"number":"F-1","customer":"Klant","date":"${due.minusDays(14)}","dueDate":"$due","totalExcl":100.00,"totalIncl":121.00,"status":"OPEN","paidOn":null}]}""".toByteArray()
                x.sendResponseHeaders(if (ok) 200 else 401, body.size.toLong()); x.responseBody.use { it.write(body) }
            }
            start()
        }

        @JvmStatic @DynamicPropertySource
        fun ports(registry: DynamicPropertyRegistry) {
            registry.add("BUDGET_MAIL_PORT") { smtp.port }
            registry.add("BUDGET_INVOICES_BASE_URL") { "http://127.0.0.1:${invoices.address.port}" }
            registry.add("BUDGET_INVOICES_TOKEN") { "t".repeat(32) }
        }
        @JvmStatic @AfterAll fun stop() { smtp.close(); invoices.stop(0) }
    }
}

/** Een mailserver die alles aanneemt en onthoudt: ontvanger en bericht. */
class FakeSmtp : AutoCloseable {
    private val socket = ServerSocket(0, 10, InetAddress.getLoopbackAddress())
    val port get() = socket.localPort
    val mails = CopyOnWriteArrayList<Pair<String, String>>()
    @Volatile var refuse = ""
    init {
        Thread { while (!socket.isClosed) runCatching { serve(socket.accept()) } }.apply { isDaemon = true }.start()
    }
    private fun serve(client: java.net.Socket) = client.use { c ->
        val input = c.getInputStream().bufferedReader()
        val out = c.getOutputStream()
        fun say(text: String) { out.write("$text\r\n".toByteArray()); out.flush() }
        var to = ""
        say("220 test")
        while (true) {
            val line = input.readLine() ?: return
            when {
                line.startsWith("RCPT", true) -> { to = line.substringAfter('<').substringBefore('>'); say(if (to == refuse) "550 nee" else "250 ok") }
                line.startsWith("DATA", true) -> {
                    say("354 ga door")
                    mails += to to generateSequence { input.readLine() }.takeWhile { it != "." }.joinToString("\n")
                    say("250 ok")
                }
                line.startsWith("QUIT", true) -> { say("221 dag"); return }
                else -> say("250 ok")
            }
        }
    }
    override fun close() = socket.close()
}
