package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.security.SecureRandom
import java.sql.Date
import java.sql.Timestamp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Base64
import java.util.UUID

/** De toestemming voor één rekening. */
data class BankLink(val accountId: String, val uid: String, val iban: String, val name: String, val sessionId: String,
    val validUntil: Instant, val balances: String?)

/** Een opgeslagen boeking: de JSON van de bank en de id die wij eraan gaven. */
data class RawBooking(val id: String, val accountId: String, val bookingDate: LocalDate, val payload: String)

/** Wat er bij het ophalen gebeurde, per rekening. */
data class FetchResult(val accounts: Int, val bookings: Int, val failed: List<String>)

/**
 * De rekeningen die de budget-app zelf bij de bank ophaalt, en de ruwe boekingen. De bank staat
 * zonder dat je erbij bent maar vier keer per dag toe; daarom haalt [fetch] alleen op als het
 * laatste ophalen lang genoeg geleden is, tenzij het gepland is.
 */
class BankLinks(private val jdbc: JdbcTemplate, private val tx: TransactionTemplate, private val mapper: ObjectMapper,
    private val bank: EnableBanking, private val adoptFrom: AssistantBankGateway?) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val zone = ZoneId.of("Europe/Amsterdam")
    private val lock = Any()

    fun links(): List<BankLink> = jdbc.query("select account_id, uid, iban, name, session_id, valid_until, balances from bank_link order by iban") { rs, _ ->
        BankLink(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
            rs.getTimestamp(6).toInstant(), rs.getString(7))
    }

    fun fetchedAt(): Instant? = setting("bankFetchedAt")?.let { runCatching { Instant.parse(it) }.getOrNull() }

    private fun setting(name: String): String? =
        jdbc.query("select val from setting where name = ?", { rs, _ -> rs.getString(1) }, name).firstOrNull()

    private fun putSetting(name: String, value: String) {
        if (jdbc.update("update setting set val = ? where name = ?", value, name) == 0)
            jdbc.update("insert into setting (name, val) values (?, ?)", name, value)
    }

    private fun saveLink(link: BankLink) {
        // Een nieuwe toestemming voor hetzelfde rekeningnummer vervangt de oude.
        jdbc.update("delete from bank_link where account_id = ? or (iban <> '' and iban = ?)", link.accountId, link.iban)
        jdbc.update("insert into bank_link (account_id, uid, iban, name, session_id, valid_until, balances) values (?, ?, ?, ?, ?, ?, ?)",
            link.accountId, link.uid, link.iban, link.name, link.sessionId, Timestamp.from(link.validUntil), link.balances)
    }

    /**
     * Neemt eenmalig de bestaande toestemmingen van robberts-assistent over: zelfde Enable
     * Banking-app, dus die blijven gewoon geldig. Zo hoef je nu niet opnieuw bij de bank in te loggen.
     */
    fun adopt(): Int {
        if (links().isNotEmpty() || adoptFrom == null) return 0
        val accounts = adoptFrom.handover()
        tx.executeWithoutResult { accounts.forEach(::saveLink) }
        if (accounts.isNotEmpty()) log.info("Bankkoppeling overgenomen van robberts-assistent: {} rekening(en)", accounts.size)
        return accounts.size
    }

    /** Haalt op als het laatste ophalen langer dan [minAgeMinutes] geleden is. */
    fun fetchIfStale(minAgeMinutes: Long): FetchResult? {
        val last = fetchedAt()
        if (last != null && last.isAfter(Instant.now().minusSeconds(minAgeMinutes * 60))) return null
        return fetch()
    }

    /** Haalt de boekingen van de laatste 89 dagen en de saldi van alle rekeningen op. */
    fun fetch(): FetchResult = synchronized(lock) {
        val today = LocalDate.now(zone)
        val from = today.minusDays(89)
        val failed = mutableListOf<String>()
        var count = 0
        val links = links()
        links.forEach { link ->
            if (link.validUntil <= Instant.now()) { failed += "${link.iban}: toestemming verlopen"; return@forEach }
            runCatching {
                val occurrences = mutableMapOf<String, Int>()
                val seen = LinkedHashMap<String, Pair<ParsedBooking, JsonNode>>()
                bank.transactions(link.uid, from, today).forEach { json ->
                    if (json.path("status").asText("BOOK") != "BOOK") return@forEach
                    val booking = parseBooking(link.accountId, json, occurrences)
                    // De bank kan boekingen buiten de gevraagde periode meesturen; die laten we liggen.
                    if (booking.date < from || booking.date > today) return@forEach
                    seen[booking.id] = booking to json
                }
                guard(link, seen.values.map { it.first })
                val balances = runCatching { mapper.writeValueAsString(bank.balances(link.uid)) }.getOrNull()
                val now = Timestamp.from(Instant.now())
                tx.executeWithoutResult {
                    seen.values.forEachIndexed { i, (booking, json) ->
                        val payload = mapper.writeValueAsString(json)
                        if (jdbc.update("update bank_raw set payload = ?, booking_date = ?, seq = ?, fetched_at = ? where id = ?",
                                payload, Date.valueOf(booking.date), i, now, booking.id) == 0)
                            jdbc.update("insert into bank_raw (id, account_id, booking_date, seq, payload, fetched_at) values (?, ?, ?, ?, ?, ?)",
                                booking.id, link.accountId, Date.valueOf(booking.date), i, payload, now)
                    }
                    if (balances != null) jdbc.update("update bank_link set balances = ? where account_id = ?", balances, link.accountId)
                }
                count += seen.size
            }.onFailure {
                log.warn("Ophalen bij de bank mislukt voor een rekening: {}", it.message)
                failed += "${link.iban}: ${it.message}"
            }
        }
        if (links.isNotEmpty() && failed.size < links.size) putSetting("bankFetchedAt", Instant.now().toString())
        putSetting("bankWarnings", failed.joinToString("\n"))
        log.info("Bij de bank opgehaald: {} boekingen van {} rekening(en), {} mislukt", count, links.size, failed.size)
        FetchResult(links.size, count, failed)
    }

    /**
     * Vangnet: wat robberts-assistent eerder doorgaf en wat de bank nu geeft, moet dezelfde id's
     * hebben. Ontbreken er veel oudere boekingen die we al wél kenden onder een andere id, dan
     * stoppen we liever dan dat alles dubbel binnenkomt.
     */
    private fun guard(link: BankLink, bookings: List<ParsedBooking>) {
        val latest = jdbc.queryForObject("select max(booked) from txn where account_id = ?", Date::class.java, link.accountId)?.toLocalDate()
            ?: return
        val settled = bookings.filter { it.date <= latest.minusDays(3) }
        if (settled.isEmpty()) return
        val known = jdbc.queryForList("select id from txn where account_id = ? and booked >= ?", String::class.java,
            link.accountId, Date.valueOf(settled.minOf { it.date })).toSet()
        val unknown = settled.count { it.id !in known }
        check(unknown <= maxOf(2, settled.size / 50)) {
            "$unknown van ${settled.size} oudere boekingen hebben een onbekende id; niets opgeslagen om dubbele boekingen te voorkomen"
        }
    }

    fun raw(accountId: String? = null, from: LocalDate? = null, to: LocalDate? = null): List<RawBooking> {
        val where = mutableListOf<String>()
        val args = mutableListOf<Any>()
        accountId?.let { where += "account_id = ?"; args += it }
        from?.let { where += "booking_date >= ?"; args += Date.valueOf(it) }
        to?.let { where += "booking_date <= ?"; args += Date.valueOf(it) }
        val sql = "select id, account_id, booking_date, payload from bank_raw" +
            (if (where.isEmpty()) "" else " where " + where.joinToString(" and ")) + " order by booking_date, seq, id"
        return jdbc.query(sql, { rs, _ -> RawBooking(rs.getString(1), rs.getString(2), rs.getDate(3).toLocalDate(), rs.getString(4)) }, *args.toTypedArray())
    }

    fun balanceOf(link: BankLink): Pair<BigDecimal, Instant>? =
        link.balances?.let { runCatching { bankBalance(mapper.readTree(it)) }.getOrNull() }

    // ------------------------------------------------------------ toestemming geven

    /** Begint een nieuwe toestemming bij ABN AMRO voor alle bekende eigen rekeningen. */
    fun connect(ownIbans: List<String>): String {
        val state = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) })
        jdbc.update("delete from bank_pending where expires_at < ?", Timestamp.from(Instant.now()))
        jdbc.update("insert into bank_pending (state, expires_at) values (?, ?)", state, Timestamp.from(Instant.now().plusSeconds(900)))
        val ibans = (links().map { it.iban } + ownIbans).map(::normalizeIban)
            .filter { it.matches(Regex("NL[0-9]{2}ABNA[0-9]{10}")) }.distinct()
        return bank.start(state, ibans)
    }

    /** De bank komt terug: bewaar de nieuwe toestemmingen. Geeft het aantal rekeningen. */
    fun callback(state: String, code: String?, error: String?): Int {
        if (state.length !in 40..100) return 0
        val valid = tx.execute {
            val pending = jdbc.query("select expires_at from bank_pending where state = ?", { rs, _ -> rs.getTimestamp(1).toInstant() }, state).firstOrNull()
            jdbc.update("delete from bank_pending where state = ?", state)
            pending != null && pending > Instant.now()
        } == true
        if (!valid || error != null || code.isNullOrBlank()) return 0
        val session = bank.session(code)
        val until = Instant.parse(session.path("access").path("valid_until").asText())
        val accounts = session.path("accounts").map { a ->
            val iban = normalizeIban(a.path("account_id").path("iban").asText())
            val hash = a.path("identification_hash").asText()
            require(iban.isNotBlank() || hash.isNotBlank())
            BankLink(bankAccountId(iban, hash), a.path("uid").asText().also { UUID.fromString(it) }, iban,
                a.path("name").asText("Betaalrekening"), session.path("session_id").asText(), until, null)
        }
        tx.executeWithoutResult { accounts.forEach(::saveLink) }
        log.info("Nieuwe banktoestemming voor {} rekening(en), geldig tot {}", accounts.size, until)
        return accounts.size
    }
}
