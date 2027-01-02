package nl.vdzon.budget.plan

import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.Txn
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import java.io.IOException
import java.math.BigDecimal
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

data class Invoice(val number: String, val customer: String, val date: LocalDate, val dueDate: LocalDate, val totalExcl: BigDecimal,
    val totalIncl: BigDecimal, val status: String, val paidOn: LocalDate?)

/** Een factuur waarvan het geld nog komt. [expectedOn] `null`: te lang open om op te rekenen. */
data class ExpectedInvoice(val number: String, val customer: String, val dueDate: LocalDate, val amount: BigDecimal, val overdue: Boolean,
    val expectedOn: LocalDate?)

/** Wanneer het geld van openstaande facturen te verwachten is. Rekent zonder btw: die moet nog worden afgedragen. */
object InvoiceOutlook {
    private const val GIVE_UP_DAYS = 60L
    private val open = setOf("OPEN", "OVERDUE")

    fun expected(invoices: List<Invoice>, transactions: List<Txn>, today: LocalDate): List<ExpectedInvoice> {
        val delays = invoices.filter { it.paidOn != null }.groupBy { it.customer }
            .mapValues { (_, paid) -> paid.map { ChronoUnit.DAYS.between(it.dueDate, it.paidOn).coerceIn(0, GIVE_UP_DAYS) }.average().toLong() }
        return invoices.filter { it.status in open && it.totalExcl.signum() > 0 && !received(it, transactions) }.map { i ->
            val late = ChronoUnit.DAYS.between(i.dueDate, today)
            val usual = i.dueDate.plusDays(delays[i.customer] ?: 0)
            // Een klant die al te laat is, betaalt op zijn vroegst over een week.
            val on = if (late > GIVE_UP_DAYS) null else if (usual <= today) today.plusDays(7) else usual
            ExpectedInvoice(i.number, i.customer, i.dueDate, i.totalExcl, late > 0, on)
        }.sortedWith(compareBy({ it.expectedOn ?: LocalDate.MAX }, { it.dueDate }))
    }

    /** De betaalstatus in de facturatie-app loopt achter tot iemand hem opent; de betaling zelf staat hier al. */
    private fun received(i: Invoice, transactions: List<Txn>): Boolean {
        if (i.number.isBlank()) return false
        val number = Regex("(?<![0-9A-Za-z])${Regex.escape(i.number)}(?![0-9A-Za-z])", RegexOption.IGNORE_CASE)
        return transactions.any { it.amount.compareTo(i.totalIncl) == 0 && it.booked >= i.date && number.containsMatchIn(it.description) }
    }
}

/** De facturen uit de facturatie-app (alleen lezen), via het interne adres met een gedeeld geheim. */
@Component
class InvoiceClient(private val secrets: AppSecrets, private val mapper: ObjectMapper) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()
    private data class Cached(val owner: String, val at: Instant, val invoices: List<Invoice>)
    @Volatile private var cached: Cached? = null

    val configured get() = secrets.invoicesBaseUrl.isNotBlank() && secrets.invoicesToken.length >= 32
    /** Lokaal zonder koppeling: verzonnen facturen, zodat het scherm iets toont. */
    val sample get() = !configured && secrets.previewSkipGoogleAuth

    fun invoices(owner: String, today: LocalDate): List<Invoice> {
        if (!configured) return if (sample) samples(today) else emptyList()
        cached?.takeIf { it.owner == owner && it.at > Instant.now().minusSeconds(600) }?.let { return it.invoices }
        val uri = URI.create("${secrets.invoicesBaseUrl}/api/v1/internal/invoices/snapshot?owner=${URLEncoder.encode(owner, Charsets.UTF_8)}")
        val response = http.send(HttpRequest.newBuilder(uri).header("X-Service-Token", secrets.invoicesToken).timeout(Duration.ofSeconds(10)).GET().build(),
            HttpResponse.BodyHandlers.ofString())
        if (response.statusCode() != 200) {
            log.warn("Facturen ophalen gaf HTTP {}", response.statusCode())
            throw IOException("HTTP ${response.statusCode()}")
        }
        val rows = mapper.readTree(response.body()).path("invoices").map { i ->
            Invoice(i.path("number").asText(""), i.path("customer").asText(""), LocalDate.parse(i.path("date").asText()), LocalDate.parse(i.path("dueDate").asText()),
                i.path("totalExcl").decimalValue(), i.path("totalIncl").decimalValue(), i.path("status").asText(),
                i.path("paidOn").takeIf { it.isTextual }?.let { LocalDate.parse(it.asText()) })
        }
        cached = Cached(owner, Instant.now(), rows)
        return rows
    }

    private fun samples(today: LocalDate): List<Invoice> {
        fun row(n: Int, customer: String, due: LocalDate, excl: Int, status: String, paid: LocalDate? = null) =
            Invoice("VB-$n", customer, due.minusDays(30), due, BigDecimal(excl), BigDecimal(excl) * BigDecimal("1.21"), status, paid)
        return listOf(
            row(101, "Studio Voorbeeld", today.minusDays(50), 900, "PAID", today.minusDays(40)),
            row(102, "Praktijk De Proef", today.minusDays(12), 480, "OVERDUE"),
            row(103, "Studio Voorbeeld", today.plusDays(14), 1250, "OPEN"),
        )
    }
}
