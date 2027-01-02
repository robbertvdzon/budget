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
    val validUntil: Instant, val balances: String?, val bank: Bank = Bank.ABN_AMRO)

/** Een opgeslagen boeking: de JSON van de bank en de id die wij eraan gaven. */
data class RawBooking(val id: String, val accountId: String, val bookingDate: LocalDate, val payload: String,
    /** De dag waarop echt is betaald; leeg bij boekingen van voor 2 januari 2027. */
    val paidOn: LocalDate? = null, val pending: Boolean = false)

/** Wat er bij het ophalen gebeurde, per rekening; [skipped] zijn boekingen in een andere valuta dan de euro. */
data class FetchResult(val accounts: Int, val bookings: Int, val failed: List<String>, val skipped: List<String> = emptyList())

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

    private companion object {
        /** Zoveel dagen na vandaag mag een boekdatum liggen: een lang weekend met feestdagen. */
        const val AHEAD = 7L
        val PENDING = setOf("PDNG", "HOLD")
    }

    fun links(): List<BankLink> = jdbc.query("select account_id, uid, iban, name, session_id, valid_until, balances, bank from bank_link order by bank, iban, account_id") { rs, _ ->
        BankLink(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
            rs.getTimestamp(6).toInstant(), rs.getString(7), Bank.of(rs.getString(8)) ?: Bank.ABN_AMRO)
    }

    fun fetchedAt(): Instant? = setting("bankFetchedAt")?.let { runCatching { Instant.parse(it) }.getOrNull() }

    private fun setting(name: String): String? =
        jdbc.query("select val from setting where name = ?", { rs, _ -> rs.getString(1) }, name).firstOrNull()

    private fun putSetting(name: String, value: String) {
        if (jdbc.update("update setting set val = ? where name = ?", value, name) == 0)
            jdbc.update("insert into setting (name, val) values (?, ?)", name, value)
    }

    private fun saveLinks(links: List<BankLink>) {
        // Een nieuwe toestemming voor hetzelfde rekeningnummer vervangt de oude. Eerst alles weg, dan pas
        // erbij: binnen één toestemming kunnen meer rekeningen hetzelfde nummer hebben.
        links.forEach { jdbc.update("delete from bank_link where account_id = ? or (iban <> '' and iban = ?)", it.accountId, it.iban) }
        links.forEach { link ->
            jdbc.update("insert into bank_link (account_id, uid, iban, name, session_id, valid_until, balances, bank) values (?, ?, ?, ?, ?, ?, ?, ?)",
                link.accountId, link.uid, link.iban, link.name, link.sessionId, Timestamp.from(link.validUntil), link.balances, link.bank.name)
        }
    }

    /**
     * Neemt eenmalig de bestaande toestemmingen van robberts-assistent over: zelfde Enable
     * Banking-app, dus die blijven gewoon geldig. Zo hoef je nu niet opnieuw bij de bank in te loggen.
     */
    fun adopt(): Int {
        if (links().isNotEmpty() || adoptFrom == null) return 0
        val accounts = adoptFrom.handover()
        tx.executeWithoutResult { saveLinks(accounts) }
        if (accounts.isNotEmpty()) log.info("Bankkoppeling overgenomen van robberts-assistent: {} rekening(en)", accounts.size)
        return accounts.size
    }

    /** Haalt op als het laatste ophalen langer dan [minAgeMinutes] geleden is. */
    fun fetchIfStale(minAgeMinutes: Long): FetchResult? = synchronized(lock) {
        // Binnen het slot: drukken twee mensen tegelijk, dan wacht de tweede en ziet hij dat het al is gedaan.
        val last = fetchedAt()
        if (last != null && last.isAfter(Instant.now().minusSeconds(minAgeMinutes * 60))) null else fetch()
    }

    /** Haalt de boekingen van de laatste 89 dagen en de saldi van alle rekeningen op. */
    fun fetch(): FetchResult = synchronized(lock) {
        val today = LocalDate.now(zone)
        val from = today.minusDays(89)
        val failed = mutableListOf<String>()
        val skipped = mutableListOf<String>()
        var count = 0
        val links = links()
        links.forEach { link ->
            if (link.validUntil <= Instant.now()) { failed += "${link.iban}: toestemming verlopen"; return@forEach }
            runCatching {
                val occurrences = mutableMapOf<String, Int>()
                val openOccurrences = mutableMapOf<String, Int>()
                val open = LinkedHashMap<String, Pair<ParsedBooking, JsonNode>>()
                val statuses = sortedMapOf<String, Int>()
                val seen = LinkedHashMap<String, Pair<ParsedBooking, JsonNode>>()
                var foreign = 0
                bank.transactions(link.uid, from, today).forEach { json ->
                    val status = json.path("status").asText("").ifBlank { "BOOK" }
                    statuses.merge(status, 1, Int::plus)
                    if (status in PENDING) {
                        // Lukt het lezen niet, dan wachten we gewoon tot de bank haar boekt.
                        if (json.path("transaction_amount").path("currency").asText() == "EUR")
                            runCatching { parsePending(link.accountId, json, openOccurrences, today) }.getOrNull()
                                ?.takeIf { it.date >= from && it.date <= today.plusDays(AHEAD) }?.let { open[it.id] = it to json }
                        return@forEach
                    }
                    if (status != "BOOK") return@forEach
                    // Het huishoudboekje rekent alleen in euro's; zo'n boeking slaan we over, maar we zeggen het wel.
                    if (json.path("transaction_amount").path("currency").asText() != "EUR") { foreign++; return@forEach }
                    val booking = parseBooking(link.accountId, json, occurrences)
                    // De bank kan boekingen buiten de gevraagde periode meesturen; die laten we liggen. Een datum kort
                    // na vandaag hoort er wel bij: zo boekt ABN AMRO betalingen van een weekend of feestdag.
                    if (booking.date < from || booking.date > today.plusDays(AHEAD)) return@forEach
                    seen[booking.id] = booking to json
                }
                guard(link, seen.values.map { it.first })
                val balances = runCatching { mapper.writeValueAsString(bank.balances(link.uid)) }.getOrNull()
                val now = Timestamp.from(Instant.now())
                // Sommige banken geven een betaling even dubbel: al geboekt en nog in behandeling.
                val left = seen.values.map { (b, json) -> Triple(b.amount, b.counterparty.lowercase(), paidOn(json, b.date, b.description, today)) }.toMutableList()
                open.values.removeIf { (p, json) ->
                    val on = paidOn(json, p.date, p.description, today)
                    left.firstOrNull { it.first == p.amount && it.second == p.counterparty.lowercase() && it.third >= on && it.third <= on.plusDays(6) }
                        ?.let { left.remove(it) } ?: false
                }
                tx.executeWithoutResult {
                    val known = jdbc.query("select id, paid_on from bank_raw where account_id = ? and pending", { rs, _ -> rs.getString(1) to rs.getDate(2) }, link.accountId).toMap()
                    jdbc.update("delete from bank_raw where account_id = ? and pending", link.accountId)
                    open.values.forEachIndexed { i, (p, json) ->
                        val on = known[p.id] ?: Date.valueOf(paidOn(json, p.date, p.description, today))
                        jdbc.update("insert into bank_raw (id, account_id, booking_date, seq, payload, fetched_at, paid_on, pending) values (?, ?, ?, ?, ?, ?, ?, true)",
                            p.id, link.accountId, Date.valueOf(p.date), seen.size + i, mapper.writeValueAsString(json), now, on)
                    }
                    seen.values.forEachIndexed { i, (booking, json) ->
                        val payload = mapper.writeValueAsString(json)
                        if (jdbc.update("update bank_raw set payload = ?, booking_date = ?, seq = ?, fetched_at = ? where id = ?",
                                payload, Date.valueOf(booking.date), i, now, booking.id) == 0)
                            jdbc.update("insert into bank_raw (id, account_id, booking_date, seq, payload, fetched_at, paid_on) values (?, ?, ?, ?, ?, ?, ?)",
                                booking.id, link.accountId, Date.valueOf(booking.date), i, payload, now,
                                Date.valueOf(paidOn(json, booking.date, booking.description, today)))
                    }
                    if (balances != null) jdbc.update("update bank_link set balances = ? where account_id = ?", balances, link.accountId)
                }
                count += seen.size
                log.info("{}: {} ({} met een datum na vandaag, {} in behandeling bewaard)", link.bank.label, statuses, seen.values.count { it.first.date > today }, open.size)
                if (foreign > 0) skipped += "${link.bank.label} ${link.iban}: $foreign ${if (foreign == 1) "boeking" else "boekingen"} niet in euro's overgeslagen"
            }.onFailure {
                log.warn("Ophalen bij de bank mislukt voor een rekening: {}", it.message)
                failed += "${link.iban}: ${it.message}"
            }
        }
        if (links.isNotEmpty() && failed.size < links.size) putSetting("bankFetchedAt", Instant.now().toString())
        putSetting("bankWarnings", (failed + skipped).joinToString("\n"))
        log.info("Bij de bank opgehaald: {} boekingen van {} rekening(en), {} mislukt", count, links.size, failed.size)
        FetchResult(links.size, count, failed, skipped)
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
            link.accountId, Date.valueOf(settled.minOf { it.date }.minusDays(7))).toSet()
        val unknown = settled.count { it.id !in known }
        check(unknown <= maxOf(2, settled.size / 50)) {
            "$unknown van ${settled.size} oudere boekingen hebben een onbekende id; niets opgeslagen om dubbele boekingen te voorkomen"
        }
    }

    /** De bewaarde boekingen; wat nog in behandeling is alleen met [pending]. */
    fun raw(accountId: String? = null, from: LocalDate? = null, to: LocalDate? = null, pending: Boolean = false): List<RawBooking> {
        val where = mutableListOf<String>()
        if (!pending) where += "not pending"
        val args = mutableListOf<Any>()
        accountId?.let { where += "account_id = ?"; args += it }
        from?.let { where += "booking_date >= ?"; args += Date.valueOf(it) }
        to?.let { where += "booking_date <= ?"; args += Date.valueOf(it) }
        val sql = "select id, account_id, booking_date, payload, paid_on, pending from bank_raw" +
            (if (where.isEmpty()) "" else " where " + where.joinToString(" and ")) + " order by booking_date, seq, id"
        return jdbc.query(sql, { rs, _ -> RawBooking(rs.getString(1), rs.getString(2), rs.getDate(3).toLocalDate(), rs.getString(4),
            rs.getDate(5)?.toLocalDate(), rs.getBoolean(6)) }, *args.toTypedArray())
    }

    fun balanceOf(link: BankLink): Pair<BigDecimal, Instant>? =
        link.balances?.let { runCatching { bankBalance(mapper.readTree(it)) }.getOrNull() }

    // ------------------------------------------------------------ toestemming geven

    /**
     * Begint een nieuwe toestemming bij [at]. Bij ABN AMRO vragen we om alle bekende eigen rekeningen;
     * bij de andere banken kies je daar zelf wat je deelt.
     */
    fun connect(ownIbans: List<String>, at: Bank = Bank.ABN_AMRO): String {
        val state = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) })
        jdbc.update("delete from bank_pending where expires_at < ?", Timestamp.from(Instant.now()))
        jdbc.update("insert into bank_pending (state, expires_at, bank) values (?, ?, ?)", state, Timestamp.from(Instant.now().plusSeconds(900)), at.name)
        val ibans = if (at != Bank.ABN_AMRO) emptyList() else (links().map { it.iban } + ownIbans).map(::normalizeIban)
            .filter { it.matches(Regex("NL[0-9]{2}ABNA[0-9]{10}")) }.distinct()
        return bank.start(at, state, ibans)
    }

    /** De bank komt terug: bewaar de nieuwe toestemmingen. Geeft het aantal rekeningen. */
    fun callback(state: String, code: String?, error: String?): Int {
        if (state.length !in 40..100) return 0
        val at = tx.execute {
            val pending = jdbc.query("select expires_at, bank from bank_pending where state = ?",
                { rs, _ -> rs.getTimestamp(1).toInstant() to Bank.of(rs.getString(2)) }, state).firstOrNull()
            jdbc.update("delete from bank_pending where state = ?", state)
            pending?.takeIf { (until) -> until > Instant.now() }?.second
        }
        if (at == null || error != null || code.isNullOrBlank()) return 0
        val session = bank.session(code)
        val until = Instant.parse(session.path("access").path("valid_until").asText())
        // Revolut geeft per valuta een rekening, soms met hetzelfde rekeningnummer; alleen de euro's doen mee.
        val euro = session.path("accounts").filter { it.path("currency").asText("").ifBlank { "EUR" } in setOf("EUR", "XXX") }
        fun ibanOf(a: JsonNode) = normalizeIban(a.path("account_id").path("iban").asText(""))
        val shared = euro.groupingBy(::ibanOf).eachCount().filterValues { it > 1 }.keys
        val accounts = euro.map { a ->
            val iban = ibanOf(a)
            val hash = a.path("identification_hash").asText()
            require(iban.isNotBlank() || hash.isNotBlank())
            // Delen twee rekeningen een nummer, dan houdt de hash van de bank ze uit elkaar.
            BankLink(bankAccountId(if (iban in shared && hash.isNotBlank()) "" else iban, hash), a.path("uid").asText().also { UUID.fromString(it) }, iban,
                a.path("name").asText("").ifBlank { if (at == Bank.ABN_AMRO) "Betaalrekening" else at.label },
                session.path("session_id").asText(), until, null, at)
        }
        tx.executeWithoutResult { saveLinks(accounts) }
        log.info("Nieuwe banktoestemming bij {} voor {} rekening(en), geldig tot {}", at.label, accounts.size, until)
        return accounts.size
    }
}
