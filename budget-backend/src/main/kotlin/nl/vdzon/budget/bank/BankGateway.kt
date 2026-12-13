package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.config.AppSecrets
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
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
    val assistantCategory: String = "", val assistantSource: String = "")

data class BankSnapshot(val accounts: List<BankAccountRow>, val ownIbans: List<String>, val lastSync: Instant?,
    val transactions: List<BankTxnRow>)

/**
 * Bankgegevens komen niet rechtstreeks van de bank, maar uit de bestaande bankkoppeling van
 * robberts-assistent. De budget-app leest alleen; er wordt niets teruggeschreven.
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

@Configuration
class BankConfig {
    @Bean
    fun bankGateway(secrets: AppSecrets, mapper: ObjectMapper): BankGateway =
        if (secrets.bankConfigured) AssistantBankGateway(secrets.assistantBaseUrl, secrets.serviceToken, mapper)
        else DemoBankGateway()
}
