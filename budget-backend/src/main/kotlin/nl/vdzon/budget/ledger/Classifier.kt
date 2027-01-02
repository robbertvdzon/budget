package nl.vdzon.budget.ledger

/** Uitkomst van het indelen van één betaling: de post, of `null` als hij nog niet is ingedeeld. */
data class Outcome(val postId: Long?, val source: String, val ruleId: Long?)

/**
 * Bepaalt per betaling de post (en daarmee de categorie). De volgorde is vast en bewust eenvoudig:
 *
 * 1. `MANUAL`   - een eigen keuze voor precies deze betaling;
 *    daarna `INTERNAL` voor een overboeking zonder naam waarvan de andere kant op een eigen rekening staat (zie [transfers]);
 * 2. `RULE`     - de meest specifieke regel die past;
 * 3. `INTERNAL` - een overboeking naar een eigen rekening;
 * 4. `RULE`     - een regel voor een hele rekening ("alles wat op de zakelijke rekening binnenkomt");
 * 5. `SUGGEST`  - herkend door de ingebouwde herkenning of door robberts-assistent: de post Overig van die categorie;
 * 6. `NONE`     - onbekend: de betaling heeft nog geen post en telt als "nog niet ingedeeld".
 *
 * Alleen 6 vraagt om een keuze van de gebruiker; 5 telt als ingedeeld en is in de app te controleren.
 * Een regel voor een hele rekening noemt geen tegenpartij en geen tekst. Die komt daarom na de
 * regels die dat wel doen, en na de eigen rekeningen: geld dat je zelf naar die rekening
 * overboekt is geen omzet.
 * Regels hebben geen handmatige volgorde: een regel met meer voorwaarden wint van een regel met
 * minder, en bij gelijke stand wint de langste tekst en daarna de nieuwste regel.
 */
class Classifier(
    categories: List<Category>,
    posts: List<Post>,
    rules: List<Rule>,
    private val mixed: Set<String>,
    ownIbans: Collection<String>,
    /** Tegenpartijen van wie meer geld komt dan er naartoe gaat (zie [payers]). */
    private val payers: Set<String> = emptySet(),
    /** De afrekeningen van creditcardafschriften waarvan de losse aankopen zijn ingelezen. */
    private val settlements: List<Settlement> = emptyList(),
    /** Betalingen zonder naam die een overboeking tussen eigen rekeningen zijn (zie [transfers]). */
    private val transfers: Set<String> = emptySet(),
) {
    private val postIds = posts.map { it.id }.toSet()
    private val postCategory = posts.associate { it.id to it.categoryId }
    private val expense = categories.filter { it.kind == "EXPENSE" }.map { it.id }.toSet()
    /** Per ingebouwde categorie de post Overig: daar komt wat de app zelf herkent. */
    private val bySys = categories.filter { it.sys.isNotBlank() }.mapNotNull { c ->
        posts.firstOrNull { it.categoryId == c.id && it.type == Post.OTHER }?.let { c.sys to it.id }
    }.toMap()
    private fun none() = Outcome(null, NONE, null)
    private val own = ownIbans.map(::squash).filter { it.isNotBlank() }.toSet()

    private class Prepared(val rule: Rule) {
        val needle = squash(rule.contains)
        val score = (if (rule.merchantKey.isNotBlank()) 1 else 0) + (if (needle.isNotEmpty()) 2 else 0) +
            (if (rule.direction.isNotBlank()) 1 else 0) + (if (rule.amountMin != null || rule.amountMax != null) 1 else 0) +
            (if (rule.account.isNotBlank()) 1 else 0)
        /** Een regel voor een hele rekening: geen tegenpartij en geen tekst. */
        val wholeAccount = rule.merchantKey.isBlank() && needle.isEmpty()
    }
    private val prepared = rules.filter { it.postId in postIds }.map(::Prepared)
        .sortedWith(compareByDescending<Prepared> { it.score }.thenByDescending { it.needle.length }.thenByDescending { it.rule.id })
    private val forMerchant = prepared.filter { it.rule.merchantKey.isNotBlank() }.groupBy { it.rule.merchantKey }
    private val general = prepared.filter { it.rule.merchantKey.isBlank() && !it.wholeAccount }
    private val wholeAccount = prepared.filter { it.wholeAccount && it.rule.account.isNotBlank() }

    fun classify(t: Txn): Outcome {
        if (t.manualPostId != null && t.manualPostId in postIds) return Outcome(t.manualPostId, MANUAL, null)
        // Voor de regels: een regel voor "Onbekend" zegt niets over een overboeking waarvan de andere kant bekend is.
        if (t.id in transfers) bySys["INTERN"]?.let { return Outcome(it, INTERNAL, null) }
        // De aankopen van dit afschrift staan er los in; de afrekening zelf zou ze nog eens tellen.
        if (settlesCard(t)) bySys["INTERN"]?.let { return Outcome(it, INTERNAL, null) }
        val haystack by lazy(LazyThreadSafetyMode.NONE) { searchText(t.merchantName, t.counterparty, t.description) }
        // Beide lijsten staan al op voorrang; de beste van de twee koppen wint.
        val candidates = (forMerchant[t.merchantKey].orEmpty().asSequence() + general.asSequence())
            .filter { p -> matches(p, t) { haystack } }
        val best = candidates.maxWithOrNull(compareBy<Prepared> { it.score }.thenBy { it.needle.length }.thenBy { it.rule.id })
        if (best != null) return Outcome(best.rule.postId, RULE, best.rule.id)
        if (t.counterpartyIban.isNotBlank() && squash(t.counterpartyIban) in own) bySys["INTERN"]?.let { return Outcome(it, INTERNAL, null) }
        wholeAccount.firstOrNull { p -> matches(p, t) { haystack } }?.let { return Outcome(it.rule.postId, RULE, it.rule.id) }
        val isMixed = t.merchantKey in mixed
        val sys = (if (isMixed) "" else Knowledge.suggest(t.merchantKey, t.description, t.amount)).ifBlank { t.hint }
        val suggestion = bySys[sys] ?: return none()
        // Geld terug van een winkel is een terugbetaling en hoort bij dezelfde uitgaven. Maar betaalt iemand
        // meer dan je er uitgeeft (een klant waar je ook boodschappen doet), dan is het geen terugbetaling.
        if (t.amount.signum() > 0 && postCategory[suggestion] in expense && t.merchantKey in payers) return none()
        return Outcome(suggestion, SUGGEST, null)
    }

    private fun settlesCard(t: Txn): Boolean {
        if (settlements.isEmpty() || t.amount.signum() >= 0 || t.accountId.startsWith(CARD_ACCOUNT)) return false
        val paid = t.amount.negate()
        return settlements.any { it.amount.compareTo(paid) == 0 && !t.booked.isBefore(it.from) && !t.booked.isAfter(it.to) } &&
            Knowledge.suggest(t.merchantKey, t.description, t.amount) == "CREDITCARD"
    }

    private inline fun matches(p: Prepared, t: Txn, haystack: () -> String): Boolean {
        val r = p.rule
        // Bij een wisselende tegenpartij zegt de naam alleen niets; daar tellen alleen regels met meer voorwaarden.
        if (r.merchantOnly && t.merchantKey in mixed) return false
        if (r.account.isNotBlank() && !t.accountId.startsWith(r.account)) return false
        if (r.direction == "AF" && t.amount.signum() >= 0) return false
        if (r.direction == "BIJ" && t.amount.signum() <= 0) return false
        val size = t.amount.abs()
        if (r.amountMin != null && size < r.amountMin) return false
        if (r.amountMax != null && size > r.amountMax) return false
        return p.needle.isEmpty() || haystack().contains(p.needle)
    }

    /**
     * De afschrijving van de kaartmaatschappij die bij een ingelezen afschrift hoort: het nieuwe saldo
     * van het afschrift, afgeschreven tussen [from] en [to].
     */
    data class Settlement(val amount: java.math.BigDecimal, val from: java.time.LocalDate, val to: java.time.LocalDate)

    companion object {
        /** Zo begint het nummer van een rekening die een ingelezen creditcard is. */
        const val CARD_ACCOUNT = "cc-"
        const val MANUAL = "MANUAL"
        const val RULE = "RULE"
        const val INTERNAL = "INTERNAL"
        const val SUGGEST = "SUGGEST"
        const val NONE = "NONE"

        /** De bank breekt omschrijvingen op vaste breedte af ("Bet aalverzoek"); daarom tellen spaties en hoofdletters niet. */
        fun squash(value: String): String = value.lowercase().filterNot(Char::isWhitespace)
        fun searchText(merchantName: String, counterparty: String, description: String) = squash("$merchantName $counterparty $description")

        private const val TRANSFER_DAYS = 3L

        /**
         * Sommige banken noemen bij een overboeking geen naam en geen rekeningnummer. Staat hetzelfde bedrag in dezelfde
         * dagen met het omgekeerde teken op een andere eigen rekening, dan is het eigen geld. De andere kant mag zelf ook
         * naamloos zijn, of het nummer van deze rekening noemen; een betaling met een andere tegenpartij telt niet.
         * [ibans]: de eigen rekeningen die meetellen, met hun nummer. Elke betaling hoort bij hooguit één andere.
         */
        fun transfers(transactions: List<Txn>, ibans: Map<String, String>): Set<String> {
            fun nameless(t: Txn) = t.counterpartyIban.isBlank() && t.merchantKey == Knowledge.UNKNOWN
            val own = ibans.mapValues { squash(it.value) }
            val rows = transactions.filter { it.accountId in own && it.amount.signum() != 0 }.groupBy { it.amount.abs().stripTrailingZeros() }
            val found = mutableSetOf<String>()
            for (same in rows.values) {
                if (same.size < 2 || same.none(::nameless)) continue
                fun names(p: Txn, t: Txn) = own.getValue(t.accountId).let { it.isNotEmpty() && squash(p.counterpartyIban) == it }
                val pairs = same.filter(::nameless).flatMap { t ->
                    same.filter { p -> p.accountId != t.accountId && p.amount.signum() != t.amount.signum() && (nameless(p) || names(p, t)) &&
                        Math.abs(java.time.temporal.ChronoUnit.DAYS.between(p.booked, t.booked)) <= TRANSFER_DAYS }.map { t to it }
                }.sortedWith(compareBy({ (t, p) -> if (names(p, t)) 0 else 1 }, { (t, p) -> Math.abs(java.time.temporal.ChronoUnit.DAYS.between(p.booked, t.booked)) }, { (t, _) -> t.booked }, { (t, _) -> t.id }))
                val used = mutableSetOf<String>()
                for ((t, p) in pairs) if (t.id !in used && p.id !in used) { used += t.id; used += p.id; found += t.id; if (nameless(p)) found += p.id }
            }
            return found
        }

        /** De tegenpartijen van wie per saldo geld binnenkomt, terwijl er ook naartoe betaald wordt. */
        fun payers(transactions: List<Txn>): Set<String> {
            val received = HashMap<String, java.math.BigDecimal>()
            val paid = HashMap<String, java.math.BigDecimal>()
            for (t in transactions) {
                val into = if (t.amount.signum() > 0) received else paid
                into.merge(t.merchantKey, t.amount.abs(), java.math.BigDecimal::add)
            }
            return received.filter { (key, total) -> paid[key]?.let { total > it } == true }.keys
        }
    }
}
