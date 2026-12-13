package nl.vdzon.budget.ledger

/** Uitkomst van het indelen van één betaling. */
data class Outcome(val categoryId: Long?, val source: String, val ruleId: Long?)

/**
 * Bepaalt per betaling de categorie. De volgorde is vast en bewust eenvoudig:
 *
 * 1. `MANUAL`   - een eigen keuze voor precies deze betaling;
 * 2. `RULE`     - de meest specifieke regel die past;
 * 3. `INTERNAL` - een overboeking naar een eigen rekening;
 * 4. `SUGGEST`  - herkend door de ingebouwde herkenning of door robberts-assistent;
 * 5. `NONE`     - onbekend: een uitgave komt in de restpost "Nog te beoordelen", een bijschrijving blijft zonder categorie.
 *
 * Alleen 5 vraagt om een keuze van de gebruiker; 4 telt als ingedeeld en is in de app te controleren.
 * Regels hebben geen handmatige volgorde: een regel met meer voorwaarden wint van een regel met
 * minder, en bij gelijke stand wint de langste tekst en daarna de nieuwste regel.
 */
class Classifier(
    categories: List<Category>,
    rules: List<Rule>,
    private val mixed: Set<String>,
    ownIbans: Collection<String>,
    /** Tegenpartijen van wie meer geld komt dan er naartoe gaat (zie [payers]). */
    private val payers: Set<String> = emptySet(),
) {
    private val categoryIds = categories.map { it.id }.toSet()
    private val expense = categories.filter { it.kind == "EXPENSE" }.map { it.id }.toSet()
    private val bySys = categories.filter { it.sys.isNotBlank() }.associate { it.sys to it.id }
    private val unknown = bySys[Knowledge.UNKNOWN]
    /** Onbekend. Geld dat binnenkomt hoort niet in een uitgavenpost: dat zou het budget juist verlagen. */
    private fun none(t: Txn) = Outcome(unknown.takeIf { t.amount.signum() < 0 }, NONE, null)
    private val own = ownIbans.map(::squash).filter { it.isNotBlank() }.toSet()

    private class Prepared(val rule: Rule) {
        val needle = squash(rule.contains)
        val score = (if (rule.merchantKey.isNotBlank()) 1 else 0) + (if (needle.isNotEmpty()) 2 else 0) +
            (if (rule.direction.isNotBlank()) 1 else 0) + (if (rule.amountMin != null || rule.amountMax != null) 1 else 0)
    }
    private val prepared = rules.filter { it.categoryId in categoryIds && it.categoryId != unknown }.map(::Prepared)
        .sortedWith(compareByDescending<Prepared> { it.score }.thenByDescending { it.needle.length }.thenByDescending { it.rule.id })
    private val forMerchant = prepared.filter { it.rule.merchantKey.isNotBlank() }.groupBy { it.rule.merchantKey }
    private val general = prepared.filter { it.rule.merchantKey.isBlank() }

    fun classify(t: Txn): Outcome {
        if (t.manualCategoryId != null && t.manualCategoryId in categoryIds && t.manualCategoryId != unknown) return Outcome(t.manualCategoryId, MANUAL, null)
        val haystack by lazy(LazyThreadSafetyMode.NONE) { searchText(t.merchantName, t.counterparty, t.description) }
        // Beide lijsten staan al op voorrang; de beste van de twee koppen wint.
        val candidates = (forMerchant[t.merchantKey].orEmpty().asSequence() + general.asSequence())
            .filter { p -> matches(p, t) { haystack } }
        val best = candidates.maxWithOrNull(compareBy<Prepared> { it.score }.thenBy { it.needle.length }.thenBy { it.rule.id })
        if (best != null) return Outcome(best.rule.categoryId, RULE, best.rule.id)
        if (t.counterpartyIban.isNotBlank() && squash(t.counterpartyIban) in own) bySys["INTERN"]?.let { return Outcome(it, INTERNAL, null) }
        val isMixed = t.merchantKey in mixed
        val sys = (if (isMixed) "" else Knowledge.suggest(t.merchantKey, t.description, t.amount)).ifBlank { t.hint }
        val suggestion = bySys[sys]?.takeIf { it != unknown } ?: return none(t)
        // Geld terug van een winkel is een terugbetaling en hoort bij dezelfde uitgaven. Maar betaalt iemand
        // meer dan je er uitgeeft (een klant waar je ook boodschappen doet), dan is het geen terugbetaling.
        if (t.amount.signum() > 0 && suggestion in expense && t.merchantKey in payers) return none(t)
        return Outcome(suggestion, SUGGEST, null)
    }

    private inline fun matches(p: Prepared, t: Txn, haystack: () -> String): Boolean {
        val r = p.rule
        // Bij een wisselende tegenpartij zegt de naam alleen niets; daar tellen alleen regels met meer voorwaarden.
        if (r.merchantOnly && t.merchantKey in mixed) return false
        if (r.direction == "AF" && t.amount.signum() >= 0) return false
        if (r.direction == "BIJ" && t.amount.signum() <= 0) return false
        val size = t.amount.abs()
        if (r.amountMin != null && size < r.amountMin) return false
        if (r.amountMax != null && size > r.amountMax) return false
        return p.needle.isEmpty() || haystack().contains(p.needle)
    }

    companion object {
        const val MANUAL = "MANUAL"
        const val RULE = "RULE"
        const val INTERNAL = "INTERNAL"
        const val SUGGEST = "SUGGEST"
        const val NONE = "NONE"

        /** De bank breekt omschrijvingen op vaste breedte af ("Bet aalverzoek"); daarom tellen spaties en hoofdletters niet. */
        fun squash(value: String): String = value.lowercase().filterNot(Char::isWhitespace)
        fun searchText(merchantName: String, counterparty: String, description: String) = squash("$merchantName $counterparty $description")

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
