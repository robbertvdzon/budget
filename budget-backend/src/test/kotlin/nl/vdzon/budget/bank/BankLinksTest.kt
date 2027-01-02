package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.flywaydb.core.Flyway
import org.h2.jdbcx.JdbcDataSource
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DataSourceTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.sql.Date
import java.sql.Timestamp
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

/** Zelf bij de bank ophalen: dezelfde id's als robberts-assistent, het vangnet, en wat de app eruit leest. */
class BankLinksTest {
    private val mapper: ObjectMapper = jacksonObjectMapper()
    private lateinit var jdbc: JdbcTemplate
    private lateinit var tx: TransactionTemplate
    private val uid = UUID.randomUUID().toString()
    private val today = LocalDate.now(java.time.ZoneId.of("Europe/Amsterdam"))

    private class FakeBank(val rows: () -> List<JsonNode>, mapper: ObjectMapper, val session: JsonNode? = null) : EnableBanking("app", "", "https://x", mapper) {
        var auth: JsonNode? = null
        override fun session(code: String): JsonNode = session!!
        override fun request(path: String, body: Any?): JsonNode = when {
            path.startsWith("/aspsps") -> jacksonObjectMapper().readTree("""{"aspsps":[{"name":"ABN AMRO","maximum_consent_validity":100},{"name":"Revolut","maximum_consent_validity":100},{"name":"Trade Republic","maximum_consent_validity":100}]}""")
            path == "/auth" -> { auth = jacksonObjectMapper().valueToTree(body); jacksonObjectMapper().readTree("""{"url":"https://tilisy.enablebanking.com/x"}""") }
            else -> error(path)
        }
        override fun transactions(uid: String, from: LocalDate, today: LocalDate) = rows()
        override fun balances(uid: String): JsonNode = jacksonObjectMapper().readTree(
            """[{"balance_type":"ITAV","balance_amount":{"amount":"10.00","currency":"EUR"}},{"balance_type":"CLBD","balance_amount":{"amount":"123.45","currency":"EUR"}}]""")
    }

    private fun booking(date: LocalDate, amount: String, debit: Boolean, ref: String?, text: String, name: String = "") = mapper.readTree("""
        {"status":"BOOK","booking_date":"$date","credit_debit_indicator":"${if (debit) "DBIT" else "CRDT"}",
         "transaction_amount":{"amount":"$amount","currency":"EUR"},
         ${ref?.let { "\"entry_reference\":\"$it\"," } ?: ""}
         "${if (debit) "creditor" else "debtor"}":{"name":"$name"},
         "remittance_information":["$text"]}""")

    @BeforeEach
    fun setUp() {
        val ds = JdbcDataSource().apply { setURL("jdbc:h2:mem:bank${System.nanoTime()};MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"); user = "sa" }
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate()
        jdbc = JdbcTemplate(ds)
        tx = TransactionTemplate(DataSourceTransactionManager(ds))
        jdbc.update("insert into bank_link (account_id, uid, iban, name, session_id, valid_until) values (?, ?, ?, ?, ?, ?)",
            bankAccountId("NL91ABNA0417164300", ""), uid, "NL91ABNA0417164300", "Gezamenlijk", "s", Timestamp.from(Instant.now().plusSeconds(86400)))
    }

    private fun links(rows: List<JsonNode>) = BankLinks(jdbc, tx, mapper, FakeBank({ rows }, mapper), null)

    @Test
    fun `id is gelijk aan die van robberts-assistent`() {
        // Zelfde invoer als BankParseIdTest in robberts-assistent; de verwachte id's komen daar vandaan.
        val account = bankAccountId("NL91ABNA0417164300", "")
        val withRef = parseBooking(account, booking(LocalDate.parse("2026-11-26"), "12.50", true, "REF123", "Machtiging: AzG019", "ARTSEN ZONDER GRENZEN"), mutableMapOf())
        val occurrences = mutableMapOf<String, Int>()
        val card = "BEA, Google Pay Thomas Barbershop,PAS253 NR:02JZX2, 21.11.25/12:34 BEVERWIJK"
        val first = parseBooking(account, booking(LocalDate.parse("2025-11-21"), "45.00", true, null, card), occurrences)
        val second = parseBooking(account, booking(LocalDate.parse("2025-11-21"), "45.00", true, null, card), occurrences)
        assertEquals(EXPECTED_REF, withRef.id)
        assertEquals(EXPECTED_FIRST, first.id)
        assertEquals(EXPECTED_SECOND, second.id)
        assertEquals("Thomas Barbershop", first.counterparty)
        assertEquals(BigDecimal("-45.00"), first.amount)
    }

    @Test
    fun `ophalen bewaart de boekingen en het saldo, en de app leest ze terug`() {
        val rows = listOf(
            booking(today.minusDays(2), "12.50", true, "A1", "Iets", "Winkel"),
            booking(today.minusDays(1), "1000.00", false, "A2", "Salaris", "Werkgever"),
        )
        val result = links(rows).fetch()
        assertEquals(2, result.bookings)
        assertTrue(result.failed.isEmpty())
        val gateway = DirectBankGateway(links(rows), mapper, { listOf("NL02ABNA0123456789") }, null)
        val snapshot = gateway.snapshot(null)
        assertEquals(2, snapshot.transactions.size)
        assertEquals(BigDecimal("123.45"), snapshot.accounts.single().balance)
        assertTrue("NL02ABNA0123456789" in snapshot.ownIbans && "NL91ABNA0417164300" in snapshot.ownIbans)
        assertEquals(BigDecimal("1000.00"), snapshot.transactions.first { it.description == "Salaris" }.amount)
    }

    @Test
    fun `wijken de id's af van wat we al kenden, dan wordt er niets opgeslagen`() {
        val account = bankAccountId("NL91ABNA0417164300", "")
        // Oude boekingen die de app al kende onder andere id's, plus een recente.
        (10..20).forEach { d ->
            jdbc.update("insert into txn (id, account_id, booked, amount, counterparty, counterparty_iban, description, merchant_key, merchant_name, detail, hint, first_seen) values (?, ?, ?, ?, '', '', '', 'x', 'x', '', '', ?)",
                "oud$d", account, Date.valueOf(today.minusDays(d.toLong())), BigDecimal("-1.00"), Timestamp.from(Instant.now()))
        }
        jdbc.update("insert into txn (id, account_id, booked, amount, counterparty, counterparty_iban, description, merchant_key, merchant_name, detail, hint, first_seen) values ('nieuw', ?, ?, -1, '', '', '', 'x', 'x', '', '', ?)",
            account, Date.valueOf(today), Timestamp.from(Instant.now()))
        val rows = (10..20).map { d -> booking(today.minusDays(d.toLong()), "1.00", true, "R$d", "Oud") }
        val result = links(rows).fetch()
        assertEquals(1, result.failed.size)
        assertEquals(0, jdbc.queryForObject("select count(*) from bank_raw", Int::class.java))
    }

    @Test
    fun `een betaling van het weekend die de bank pas later boekt, staat meteen op de echte dag`() {
        val text = "BEA, Betaalpas Bakker,PAS261 NR:981S38, ${today.format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yy"))}/14:06 STAD"
        val rows = listOf(booking(today.plusDays(2), "2.25", true, "W1", text, "Bakker"), booking(today.plusDays(2), "7.00", true, "W2", "Overboeking", "Iemand"),
            booking(today.plusDays(30), "9.00", true, "W3", "Te ver weg", "Later"))
        val links = links(rows)
        repeat(2) { assertEquals(2, links.fetch().bookings) }
        val snapshot = DirectBankGateway(links, mapper, { emptyList() }, null).snapshot(null)
        assertEquals(listOf(today, today), snapshot.transactions.map { it.date })
        assertTrue(snapshot.transactions.none { it.pending })
        assertEquals(LocalDate.parse("2027-01-01"), paidOn(mapper.readTree("{}"), LocalDate.parse("2027-01-04"), "SEPA iDEAL Kenmerk: 01-01-2027 14:05 123", LocalDate.parse("2027-01-06")))
        assertEquals(LocalDate.parse("2027-01-04"), paidOn(mapper.readTree("{}"), LocalDate.parse("2027-01-04"), "Overboeking", LocalDate.parse("2027-01-06")))
    }

    @Test
    fun `wat in behandeling is staat erbij tot de bank het boekt`() {
        fun pending(amount: String, name: String) = (booking(today, amount, true, null, "", name) as com.fasterxml.jackson.databind.node.ObjectNode)
            .apply { put("status", "PDNG"); remove("booking_date") }
        var rows = listOf<JsonNode>(pending("51.03", "Supermarkt"), pending("3.00", "Koffie"), booking(today, "3.00", true, "K1", "", "Koffie"))
        val links = BankLinks(jdbc, tx, mapper, FakeBank({ rows }, mapper), null)
        val gateway = DirectBankGateway(links, mapper, { emptyList() }, null)
        repeat(2) { links.fetch() }
        assertEquals(listOf("Koffie" to false, "Supermarkt" to true), gateway.snapshot(null).transactions.map { it.counterparty to it.pending }.sortedBy { it.first })
        assertEquals(1, links.raw().size, "robberts-assistent krijgt alleen geboekte betalingen")
        rows = listOf(booking(today, "51.03", true, "S1", "", "Supermarkt"), rows.last())
        links.fetch()
        assertEquals(listOf("Koffie" to false, "Supermarkt" to false), gateway.snapshot(null).transactions.map { it.counterparty to it.pending }.sortedBy { it.first })
    }

    @Test
    fun `tegelijk op ophalen drukken haalt maar een keer op`() {
        val calls = java.util.concurrent.atomic.AtomicInteger()
        val links = BankLinks(jdbc, tx, mapper, FakeBank({ calls.incrementAndGet(); Thread.sleep(200); emptyList() }, mapper), null)
        (1..2).map { Thread { links.fetchIfStale(60) }.apply { start() } }.forEach { it.join() }
        assertEquals(1, calls.get())
    }

    private fun session(vararg accounts: String) = mapper.readTree(
        """{"session_id":"s2","access":{"valid_until":"${Instant.now().plusSeconds(86400)}"},"accounts":[${accounts.joinToString(",")}]}""")
    private fun account(iban: String, hash: String, currency: String, name: String = "") =
        """{"uid":"${UUID.randomUUID()}","account_id":{"iban":"$iban"},"identification_hash":"$hash","currency":"$currency","name":"$name"}"""

    @Test
    fun `een tweede bank koppelen laat de eerste staan en neemt alleen de eurorekeningen mee`() {
        val bank = FakeBank({ emptyList() }, mapper, session(account("LT601010012345678901", "h1", "EUR"), account("LT601010012345678901", "h2", "USD")))
        val links = BankLinks(jdbc, tx, mapper, bank, null)
        links.connect(listOf("NL02ABNA0123456789"), Bank.REVOLUT)
        assertEquals("Revolut", bank.auth!!.path("aspsp").path("name").asText())
        assertTrue(bank.auth!!.path("access").path("accounts").isMissingNode)
        val state = bank.auth!!.path("state").asText()
        assertEquals(1, links.callback(state, "code", null))
        assertEquals(0, links.callback(state, "code", null), "een state werkt maar één keer")
        assertEquals(listOf(Bank.ABN_AMRO, Bank.REVOLUT), links.links().map { it.bank })
        assertEquals("Revolut", links.links().last().name)
        assertEquals(bankAccountId("LT601010012345678901", ""), links.links().last().accountId)
    }

    @Test
    fun `rekeningen met hetzelfde nummer blijven allebei bestaan, ook na vernieuwen`() {
        val bank = FakeBank({ emptyList() }, mapper, session(account("LT601010012345678901", "h1", "EUR", "Hoofd"), account("LT601010012345678901", "h2", "EUR", "Potje")))
        val links = BankLinks(jdbc, tx, mapper, bank, null)
        repeat(2) {
            links.connect(emptyList(), Bank.REVOLUT)
            assertEquals(2, links.callback(bank.auth!!.path("state").asText(), "code", null))
        }
        assertEquals(listOf("Hoofd", "Potje"), links.links().filter { it.bank == Bank.REVOLUT }.map { it.name }.sorted())
    }

    @Test
    fun `bij ABN AMRO vraagt de app om de bekende rekeningen`() {
        val bank = FakeBank({ emptyList() }, mapper)
        BankLinks(jdbc, tx, mapper, bank, null).connect(listOf("NL02ABNA0123456789", "LT601010012345678901"))
        assertEquals("ABN AMRO", bank.auth!!.path("aspsp").path("name").asText())
        assertEquals(listOf("NL91ABNA0417164300", "NL02ABNA0123456789"), bank.auth!!.path("access").path("accounts").map { it.path("iban").asText() })
    }

    @Test
    fun `een boeking in vreemde valuta wordt gemeld en houdt de rest niet tegen`() {
        val dollars = mapper.readTree(booking(today, "20.00", true, "U1", "Hotel").toString().replace("EUR", "USD"))
        val result = links(listOf(booking(today, "5.00", true, "A1", "Koffie"), dollars)).fetch()
        assertEquals(1, result.bookings)
        assertTrue(result.failed.isEmpty())
        assertEquals(1, result.skipped.size)
        assertTrue("niet in euro's" in jdbc.queryForObject("select val from setting where name = 'bankWarnings'", String::class.java)!!)
    }

    companion object {
        const val EXPECTED_REF = "53feb1cb6f7caf84ef7294195e1293d8701e5cfb90654a12513b8ca94095ba66"
        const val EXPECTED_FIRST = "c2eec8e871aebc13986ef3985c08c275466cd7f6ea2353a230424155ae8c2d8a"
        const val EXPECTED_SECOND = "1fa665e6dce9766e2bb452f32b26f23f560089b0316acf31606a81c8acbfd297"
    }
}
