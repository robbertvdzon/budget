package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.nimbusds.jose.JOSEObjectType
import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.JWSHeader
import com.nimbusds.jose.crypto.RSASSASigner
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.SignedJWT
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.KeyFactory
import java.security.interfaces.RSAPrivateKey
import java.security.spec.PKCS8EncodedKeySpec
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.Base64
import java.util.Date
import java.util.UUID

class BankUnavailableException(val status: Int? = null) :
    RuntimeException("De bank is tijdelijk niet bereikbaar, of de toestemming moet worden vernieuwd" + (status?.let { " (status $it)" } ?: ""))

/** De banken die je kunt koppelen; [label] is precies de naam waaronder Enable Banking ze in Nederland kent. */
enum class Bank(val label: String) {
    ABN_AMRO("ABN AMRO"), REVOLUT("Revolut"), TRADE_REPUBLIC("Trade Republic");

    companion object {
        fun of(key: String?): Bank? = entries.firstOrNull { it.name == key }
    }
}

/**
 * De bank via Enable Banking: alleen rekeninginformatie lezen (AIS), geen betalingen. Dezelfde
 * Enable Banking-app als robberts-assistent eerder gebruikte, zodat de bestaande toestemmingen
 * blijven werken. Responsebody's worden nooit gelogd.
 */
open class EnableBanking(private val appId: String, privateKeyBase64: String, private val redirectUrl: String,
    private val mapper: ObjectMapper) {
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).followRedirects(HttpClient.Redirect.NEVER).build()
    private val key: RSAPrivateKey by lazy {
        val der = Base64.getDecoder().decode(privateKeyBase64.replace(Regex("-----[A-Z ]+-----"), "").replace(Regex("\\s"), ""))
        KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(der)) as RSAPrivateKey
    }

    private fun token(): String {
        val now = Instant.now()
        val jwt = SignedJWT(JWSHeader.Builder(JWSAlgorithm.RS256).type(JOSEObjectType.JWT).keyID(appId).build(),
            JWTClaimsSet.Builder().issuer("enablebanking.com").audience("api.enablebanking.com")
                .issueTime(Date.from(now)).expirationTime(Date.from(now.plusSeconds(300))).build())
        jwt.sign(RSASSASigner(key))
        return jwt.serialize()
    }

    protected open fun request(path: String, body: Any? = null): JsonNode {
        val builder = HttpRequest.newBuilder(URI.create("https://api.enablebanking.com$path"))
            .timeout(Duration.ofSeconds(60)).header("Authorization", "Bearer ${token()}").header("Accept", "application/json")
        if (body == null) builder.GET() else builder.header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
        val response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString())
        if (response.statusCode() !in 200..299) throw BankUnavailableException(response.statusCode())
        return mapper.readTree(response.body())
    }

    /**
     * Het adres waar je bij [bank] toestemming geeft; daarna komt de bank terug op [redirectUrl].
     * Zonder [ibans] kies je bij de bank zelf welke rekeningen je deelt.
     */
    fun start(bank: Bank, state: String, ibans: List<String>): String {
        val aspsp = request("/aspsps?country=NL").path("aspsps").firstOrNull { it.path("name").asText() == bank.label }
            ?: throw BankUnavailableException()
        val validity = aspsp.path("maximum_consent_validity").asLong()
        check(validity > 0)
        val url = request("/auth", mapOf(
            "access" to buildMap<String, Any> {
                put("valid_until", Instant.now().plusSeconds(validity).toString())
                put("transactions", true)
                put("balances", true)
                if (ibans.isNotEmpty()) put("accounts", ibans.map { mapOf("iban" to it) })
            },
            "aspsp" to mapOf("name" to bank.label, "country" to "NL"), "state" to state,
            "redirect_url" to redirectUrl, "psu_type" to "personal")).path("url").asText()
        val uri = URI.create(url)
        check(uri.scheme == "https" && (uri.host == "enablebanking.com" || uri.host.endsWith(".enablebanking.com")))
        return url
    }

    open fun session(code: String): JsonNode = request("/sessions", mapOf("code" to code))

    /**
     * Alle transacties van één rekening vanaf [from], alle pagina's: ook wat nog in behandeling is, en wat
     * de bank pas op de volgende werkdag boekt. Eén vraag voor alles samen, want de bank telt elke vraag.
     */
    open fun transactions(uid: String, from: LocalDate, today: LocalDate): List<JsonNode> {
        UUID.fromString(uid)
        return try { pages(uid, "date_from=$from") } catch (e: BankUnavailableException) {
            // Wil een bank dit niet zo, dan in elk geval de geboekte betalingen tot en met vandaag.
            if (e.status !in setOf(400, 422)) throw e
            pages(uid, "date_from=$from&date_to=$today&transaction_status=BOOK")
        }
    }

    private fun pages(uid: String, filter: String): List<JsonNode> {
        val rows = mutableListOf<JsonNode>()
        val seen = mutableSetOf<String>()
        var continuation = ""
        val deadline = System.nanoTime() + Duration.ofMinutes(5).toNanos()
        do {
            check(System.nanoTime() < deadline) { "Ophalen bij de bank duurt te lang" }
            val query = filter +
                if (continuation.isBlank()) "" else "&continuation_key=" + URLEncoder.encode(continuation, Charsets.UTF_8)
            val page = request("/accounts/$uid/transactions?$query")
            rows.addAll(page.path("transactions").toList())
            continuation = page.path("continuation_key").asText("")
            check(continuation.isBlank() || (seen.add(continuation) && seen.size < 1000)) { "Onvolledige paginering van de bank" }
        } while (continuation.isNotBlank())
        return rows
    }

    open fun balances(uid: String): JsonNode {
        UUID.fromString(uid)
        return request("/accounts/$uid/balances").path("balances")
    }
}
