package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.config.AppSecrets
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant
import java.time.LocalDate

data class BankAccountRow(val id: String, val iban: String, val name: String, val balance: BigDecimal?, val balanceAt: Instant?)

/** Een boeking zoals robberts-assistent die van de bank heeft opgehaald, met zijn eigen indeling als voorstel. */
data class BankTxnRow(val id: String, val accountId: String, val date: LocalDate, val amount: BigDecimal,
    val counterparty: String, val counterpartyIban: String, val description: String,
    val assistantCategory: String = "", val assistantSource: String = "", val pending: Boolean = false)

data class BankSnapshot(val accounts: List<BankAccountRow>, val ownIbans: List<String>, val lastSync: Instant?,
    val transactions: List<BankTxnRow>)

/**
 * Waar de boekingen vandaan komen. Sinds 31 dec 2026 haalt de budget-app ze zelf bij de bank op
 * ([DirectBankGateway]); zonder eigen bankkoppeling nog uit robberts-assistent of voorbeeldgegevens.
 */
interface BankGateway {
    /** Voorbeeldgegevens in plaats van echte rekeningen. */
    val demo: Boolean
    /** Alle boekingen vanaf [from]; zonder [from] alles wat robberts-assistent heeft. */
    fun snapshot(from: LocalDate?): BankSnapshot
}

class AssistantBankGateway(private val baseUrl: String, private val token: String, private val mapper: ObjectMapper) : BankGateway {
    override val demo = false
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()

    /** Alleen de indeling die robberts-assistent zelf maakte, per boeking-id; als voorstel. */
    fun hints(from: LocalDate?): Map<String, Pair<String, String>> =
        snapshot(from).transactions.associate { it.id to (it.assistantCategory to it.assistantSource) }

    /** De toestemmingen die robberts-assistent had, om eenmalig over te nemen. */
    fun handover(): List<BankLink> {
        val request = HttpRequest.newBuilder(URI.create("$baseUrl/api/v1/internal/banking/ledger?from=2999-01-01"))
            .timeout(Duration.ofSeconds(90)).header("X-Service-Token", token).GET().build()
        val response = http.send(request, HttpResponse.BodyHandlers.ofString())
        check(response.statusCode() == 200) { "robberts-assistent gaf status ${response.statusCode()}" }
        return mapper.readTree(response.body()).path("accounts").mapNotNull {
            val uid = it.path("uid").asText("")
            val until = it.path("validUntil").asText("")
            if (uid.isBlank() || until.isBlank()) null
            else BankLink(it.path("id").asText(), uid, it.path("iban").asText(), it.path("name").asText(),
                it.path("sessionId").asText(""), Instant.parse(until), null)
        }
    }

    override fun snapshot(from: LocalDate?): BankSnapshot {
        val query = from?.let { "?from=$it" }.orEmpty()
        val request = HttpRequest.newBuilder(URI.create("$baseUrl/api/v1/internal/banking/ledger$query"))
            .timeout(Duration.ofSeconds(90)).header("X-Service-Token", token).GET().build()
        val response = http.send(request, HttpResponse.BodyHandlers.ofString())
        check(response.statusCode() == 200) { "robberts-assistent gaf status ${response.statusCode()}" }
        val json = mapper.readTree(response.body())
        fun instant(text: String?) = text?.takeIf { it.isNotBlank() && it != "null" }?.let { runCatching { Instant.parse(it) }.getOrNull() }
        return BankSnapshot(
            accounts = json.path("accounts").map {
                BankAccountRow(it.path("id").asText(), it.path("iban").asText(), it.path("name").asText(),
                    it.path("balance").takeIf { b -> b.isNumber }?.decimalValue(), instant(it.path("balanceAt").asText(null)))
            },
            ownIbans = json.path("ownIbans").map { it.asText() },
            lastSync = instant(json.path("lastSync").asText(null)),
            transactions = json.path("transactions").map {
                BankTxnRow(it.path("id").asText(), it.path("accountId").asText(), LocalDate.parse(it.path("date").asText()),
                    BigDecimal(it.path("amount").asText("0")), it.path("counterparty").asText(), it.path("counterpartyIban").asText(),
                    it.path("description").asText(), it.path("category").asText(), it.path("source").asText())
            },
        )
    }
}

/**
 * De boekingen uit onze eigen bankkoppeling. Het voorstel van robberts-assistent (zijn eigen
 * indeling) gaat nog mee als hint, zolang dat lukt; dat is een aanvulling, geen voorwaarde.
 */
class DirectBankGateway(private val links: BankLinks, private val mapper: ObjectMapper,
    private val ownIbans: () -> List<String>, private val assistant: AssistantBankGateway?) : BankGateway {
    override val demo = false
    private val log = org.slf4j.LoggerFactory.getLogger(javaClass)

    override fun snapshot(from: LocalDate?): BankSnapshot {
        val linked = links.links()
        val hints = assistant?.let { a -> runCatching { a.hints(from) }.onFailure { log.info("Geen voorstel van robberts-assistent: {}", it.message) }.getOrNull() }.orEmpty()
        val rows = links.raw(from = from, pending = true).map { raw ->
            // De id is bij het ophalen al vastgelegd; hier alleen de gegevens opnieuw uit de JSON lezen.
            val json = mapper.readTree(raw.payload)
            val b = if (raw.pending) parsePending(raw.accountId, json, mutableMapOf(), raw.bookingDate) else parseBooking(raw.accountId, json, mutableMapOf())
            val hint = hints[raw.id]
            BankTxnRow(raw.id, raw.accountId, raw.paidOn ?: b.date, b.amount, b.counterparty, b.counterpartyIban, b.description,
                hint?.first.orEmpty(), hint?.second.orEmpty(), raw.pending)
        }
        return BankSnapshot(
            accounts = linked.map { l -> links.balanceOf(l).let { BankAccountRow(l.accountId, l.iban, l.name, it?.first, it?.second) } },
            ownIbans = (ownIbans() + linked.map { it.iban }).map(::normalizeIban).filter { it.isNotBlank() }.distinct(),
            lastSync = links.fetchedAt(),
            transactions = rows,
        )
    }
}

@Configuration
class BankConfig {
    @Bean
    fun assistantBankGateway(secrets: AppSecrets, mapper: ObjectMapper): AssistantBankGateway? =
        if (secrets.bankConfigured) AssistantBankGateway(secrets.assistantBaseUrl, secrets.serviceToken, mapper) else null

    @Bean
    fun bankLinks(secrets: AppSecrets, mapper: ObjectMapper, jdbc: JdbcTemplate, tx: TransactionTemplate,
        assistant: AssistantBankGateway?): BankLinks? =
        if (!secrets.bankingConfigured) null
        else BankLinks(jdbc, tx, mapper, EnableBanking(secrets.bankingAppId, secrets.bankingPrivateKey, secrets.bankingRedirectUrl, mapper), assistant)

    @Bean
    @org.springframework.context.annotation.Primary
    fun bankGateway(secrets: AppSecrets, mapper: ObjectMapper, jdbc: JdbcTemplate, links: BankLinks?, assistant: AssistantBankGateway?): BankGateway = when {
        links != null -> DirectBankGateway(links, mapper, {
            jdbc.query("select val from setting where name = 'ownIbans'") { rs, _ -> rs.getString(1) }.firstOrNull()
                ?.split(",")?.map { it.trim() }?.filter { it.isNotBlank() }.orEmpty()
        }, assistant)
        assistant != null -> assistant
        else -> DemoBankGateway()
    }
}
