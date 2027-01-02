package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.auth.AuthService
import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.LedgerService
import org.slf4j.LoggerFactory
import org.springframework.http.CacheControl
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.server.ResponseStatusException
import java.net.URI
import java.security.MessageDigest
import java.time.LocalDate

/** Hoe de bankkoppeling ervoor staat, voor het scherm Rekeningen. */
data class BankStatus(val direct: Boolean, val fetchedAt: String?, val warnings: List<String>, val accounts: List<BankStatusAccount>,
    /** De banken die je kunt koppelen. */
    val banks: List<BankOption> = Bank.entries.map { BankOption(it.name, it.label) })
data class BankOption(val key: String, val name: String)
data class BankStatusAccount(val iban: String, val name: String, val validUntil: String, val bank: String)

@RestController
@RequestMapping("/api/v1")
class BankController(private val auth: AuthService, private val links: BankLinks?, private val ledger: LedgerService,
    private val jdbc: JdbcTemplate, private val secrets: AppSecrets, private val mapper: ObjectMapper) {
    private val log = LoggerFactory.getLogger(javaClass)
    private fun <T> private(body: T) = ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body)
    private fun requireLinks() = links ?: throw ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "De bankkoppeling is niet ingesteld")

    @GetMapping("/bank/status")
    fun status(@RequestHeader("Authorization", required = false) h: String?): ResponseEntity<BankStatus> {
        auth.requireIdentity(h)
        val l = links ?: return private(BankStatus(false, null, emptyList(), emptyList()))
        val warnings = jdbc.query("select val from setting where name = 'bankWarnings'") { rs, _ -> rs.getString(1) }
            .firstOrNull().orEmpty().lines().filter { it.isNotBlank() }
        return private(BankStatus(true, l.fetchedAt()?.toString(), warnings,
            l.links().map { BankStatusAccount(it.iban, it.name, it.validUntil.toString(), it.bank.name) }))
    }

    /** Geeft het adres bij de bank waar je opnieuw toestemming geeft. */
    @PostMapping("/bank/connect")
    fun connect(@RequestHeader("Authorization", required = false) h: String?,
        @RequestBody(required = false) body: Map<String, String?>?): ResponseEntity<Map<String, String>> {
        auth.requireIdentity(h)
        // Zonder bank is het ABN AMRO: zo blijft een app die nog open stond gewoon werken.
        val at = body?.get("bank").let { if (it.isNullOrBlank()) Bank.ABN_AMRO else Bank.of(it) }
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Onbekende bank")
        val own = jdbc.query("select val from setting where name = 'ownIbans'") { rs, _ -> rs.getString(1) }
            .firstOrNull()?.split(",").orEmpty()
        return private(mapOf("url" to requireLinks().connect(own, at)))
    }

    /** Hier komt de bank terug na het geven van toestemming; daarna terug naar de app. */
    @GetMapping("/bank/callback")
    fun callback(@RequestParam(required = false) state: String?, @RequestParam(required = false) code: String?,
        @RequestParam(required = false) error: String?): ResponseEntity<Void> {
        val linked = runCatching { requireLinks().callback(state.orEmpty(), code, error) }
            .onFailure { log.warn("Banktoestemming verwerken mislukt: {}", it.message) }.getOrDefault(0)
        if (linked > 0) Thread { runCatching { links!!.fetch(); ledger.sync() }.onFailure { log.warn("Ophalen na koppelen mislukt: {}", it.message) } }.start()
        val target = if (linked > 0) "/#/meer/rekeningen?bank=gekoppeld" else "/#/meer/rekeningen?bank=mislukt"
        return ResponseEntity.status(HttpStatus.SEE_OTHER).header(HttpHeaders.LOCATION, URI.create(target).toString()).build()
    }

    // ---------------------------------------------------- voor robberts-assistent (alleen in het cluster)

    private fun service(header: String?) {
        val token = secrets.serviceToken
        val valid = token.length >= 32 && header != null && MessageDigest.isEqual(header.toByteArray(), token.toByteArray())
        if (!valid) throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid service token")
    }

    /** robberts-assistent (en daarmee facturatie) leest alleen boekingen van ABN AMRO; de andere banken blijven hier. */
    private fun shared() = requireLinks().links().filter { it.bank == Bank.ABN_AMRO }

    /** De rekeningen met hun toestemming. */
    @GetMapping("/internal/bank/accounts")
    fun internalAccounts(@RequestHeader("X-Service-Token", required = false) h: String?): ResponseEntity<Map<String, Any?>> {
        service(h)
        return private(mapOf("fetchedAt" to requireLinks().fetchedAt()?.toString(), "accounts" to shared().map {
            mapOf("id" to it.accountId, "uid" to it.uid, "iban" to it.iban, "name" to it.name, "sessionId" to it.sessionId,
                "validUntil" to it.validUntil.toString())
        }))
    }

    /** De boekingen van één rekening precies zoals de bank ze gaf, in de volgorde van de bank. */
    @GetMapping("/internal/bank/transactions")
    fun internalTransactions(@RequestHeader("X-Service-Token", required = false) h: String?, @RequestParam uid: String,
        @RequestParam from: String, @RequestParam to: String): ResponseEntity<Map<String, Any>> {
        service(h)
        val link = shared().firstOrNull { it.uid == uid } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Onbekende rekening")
        val rows = requireLinks().raw(link.accountId, LocalDate.parse(from), LocalDate.parse(to)).map { mapper.readTree(it.payload) }
        return private(mapOf("transactions" to rows))
    }

    @GetMapping("/internal/bank/balances")
    fun internalBalances(@RequestHeader("X-Service-Token", required = false) h: String?, @RequestParam uid: String): ResponseEntity<Map<String, Any>> {
        service(h)
        val link = shared().firstOrNull { it.uid == uid } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Onbekende rekening")
        return private(mapOf("balances" to (link.balances?.let { mapper.readTree(it) } ?: mapper.createArrayNode())))
    }
}

/**
 * Haalt vier keer per dag bij de bank op; vaker staat de bank niet toe als je er zelf niet bij bent.
 * Bij de eerste start worden de toestemmingen van robberts-assistent overgenomen.
 */
@Component
class BankScheduler(private val links: BankLinks?, private val ledger: LedgerService) {
    private val log = LoggerFactory.getLogger(javaClass)

    @Volatile private var started = false

    @Scheduled(initialDelay = 20_000, fixedDelay = 10 * 60_000L)
    fun start() {
        val l = links ?: return
        if (started) return
        // Tot er toestemmingen zijn (overgenomen of zelf gegeven) elke tien minuten opnieuw proberen.
        runCatching { if (l.adopt() > 0 || (l.fetchedAt() == null && l.links().isNotEmpty())) { l.fetch(); ledger.sync() } }
            .onFailure { log.warn("Bankkoppeling starten mislukt: {}", it.message) }
        started = l.links().isNotEmpty()
    }

    @Scheduled(cron = "0 15 5,11,17,22 * * *", zone = "Europe/Amsterdam")
    fun run() {
        val l = links ?: return
        runCatching { l.fetch(); ledger.sync() }.onFailure { log.warn("Ophalen bij de bank mislukt: {}", it.message) }
    }
}
