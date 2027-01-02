package nl.vdzon.budget.plan

import nl.vdzon.budget.bank.Bank
import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.Classifier
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.LedgerRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

data class PlaceInput(val id: Long = 0, val accountId: String? = null, val name: String = "", val kind: String = "", val balance: BigDecimal? = null,
    val rate: BigDecimal? = null, val rateLimit: BigDecimal? = null, val rateUntil: LocalDate? = null, val rateAfter: BigDecimal? = null)

/** Verzamelt wat de vooruitblik nodig heeft en bewaart de instellingen ervan. */
@Service
class PlanService(private val repo: LedgerRepository, private val plan: PlanRepository, private val invoices: InvoiceClient, private val secrets: AppSecrets) {
    private val log = LoggerFactory.getLogger(javaClass)
    val zone: ZoneId = ZoneId.of("Europe/Amsterdam")
    fun today(): LocalDate = LocalDate.now(zone)

    fun settings(): PlanSettings = repo.settings().let { s ->
        val default = PlanSettings()
        fun amount(key: String, other: BigDecimal) = s[key]?.toBigDecimalOrNull() ?: other
        PlanSettings(s["plan.budgetId"]?.toLongOrNull() ?: 0, s["plan.minimum"]?.toBigDecimalOrNull() ?: default.minimum,
            s["plan.invoiceOwner"].orEmpty(), s["plan.invoicePostId"]?.toLongOrNull() ?: 0,
            s["plan.mainAccount"].orEmpty(), amount("plan.mainMax", default.mainMax), amount("plan.mainAlarm", default.mainAlarm),
            s["plan.dailyAccount"].orEmpty(), amount("plan.daily", default.daily), amount("plan.dailyBuffer", default.dailyBuffer), amount("plan.dailyAlarm", default.dailyAlarm))
    }

    fun saveSettings(input: PlanSettings) {
        require(input.budgetId == 0L || repo.budgets().any { it.id == input.budgetId }) { "Dit budget bestaat niet meer" }
        require(input.minimum.signum() >= 0) { "Een bedrag kan niet negatief zijn" }
        require(input.minimum < LIMIT) { "Dat bedrag is te groot" }
        require(input.invoiceOwner.isBlank() || input.invoiceOwner in people()) { "Onbekende administratie" }
        require(input.invoicePostId == 0L || books().kindOf(input.invoicePostId) == Knowledge.INCOME) { "Kies een post bij de inkomsten" }
        val amounts = mapOf("plan.mainMax" to input.mainMax, "plan.mainAlarm" to input.mainAlarm, "plan.daily" to input.daily, "plan.dailyBuffer" to input.dailyBuffer, "plan.dailyAlarm" to input.dailyAlarm)
        amounts.values.forEach { require(it.signum() >= 0 && it < LIMIT) { "Dat bedrag klopt niet" } }
        require(input.dailyAlarm <= input.dailyBuffer) { "De waarschuwing hoort lager te liggen dan de buffer" }
        listOf(input.mainAccount, input.dailyAccount).filter { it.isNotBlank() }.forEach { id -> require(places().any { it.accountId == id && it.kind == PlaceKind.PAY }) { "Kies een betaalrekening" } }
        require(input.mainAccount.isBlank() || input.mainAccount != input.dailyAccount) { "Kies twee verschillende rekeningen" }
        repo.putSetting("plan.mainAccount", input.mainAccount)
        repo.putSetting("plan.dailyAccount", input.dailyAccount)
        amounts.forEach { (key, value) -> repo.putSetting(key, money(value)!!.toPlainString()) }
        repo.putSetting("plan.budgetId", input.budgetId.toString())
        repo.putSetting("plan.minimum", money(input.minimum)!!.toPlainString())
        repo.putSetting("plan.invoiceOwner", input.invoiceOwner)
        repo.putSetting("plan.invoicePostId", input.invoicePostId.toString())
    }

    /** Wie er mogen inloggen; alleen zij kunnen de mail krijgen of een administratie hebben. */
    fun people(): List<String> = secrets.allowedEmails.sorted().ifEmpty { if (secrets.previewSkipGoogleAuth) listOf(secrets.previewIdentity) else emptyList() }

    /** Alle gekoppelde rekeningen (zonder creditcards) met hun stand, en wat je zelf bijhoudt. */
    fun places(): List<Place> {
        val saved = plan.places()
        val byAccount = saved.filter { it.accountId != null }.associateBy { it.accountId }
        val banks = plan.banks()
        val linked = repo.accounts().filter { !it.id.startsWith(Classifier.CARD_ACCOUNT) }.map { a ->
            val own = byAccount[a.id]
            val kind = own?.kind ?: when {
                !a.included -> PlaceKind.OUT
                banks[a.id] == Bank.TRADE_REPUBLIC.name -> PlaceKind.RESERVE
                else -> PlaceKind.PAY
            }
            val at = a.balanceAt?.atZone(zone)?.toLocalDate()
            (own ?: Place(0, a.id, "", kind, null, null, null, null, null, null, null))
                .copy(name = a.label.ifBlank { a.name }.ifBlank { "Rekening" }, balance = a.balance, balanceOn = at)
        }
        return linked + saved.filter { it.accountId == null }
    }

    fun savePlace(input: PlaceInput) {
        val kind = PlaceKind.entries.firstOrNull { it.name == input.kind } ?: throw IllegalArgumentException("Kies waar het geld voor is")
        listOf(input.balance, input.rateLimit).forEach { require(it == null || (it.signum() >= 0 && it < LIMIT)) { "Dat bedrag klopt niet" } }
        listOf(input.rate, input.rateAfter).forEach { require(it == null || (it.signum() >= 0 && it <= BigDecimal(25))) { "De rente hoort tussen 0 en 25 procent te liggen" } }
        val existing = plan.places()
        val before = if (input.accountId != null) existing.firstOrNull { it.accountId == input.accountId }
            else if (input.id != 0L) existing.firstOrNull { it.id == input.id && it.accountId == null } ?: throw IllegalArgumentException("Deze plek bestaat niet meer") else null
        val name = input.name.trim().take(80)
        if (input.accountId != null) require(repo.accounts().any { it.id == input.accountId }) { "Onbekende rekening" }
        else {
            require(name.isNotEmpty()) { "Geef de rekening een naam" }
            requireNotNull(input.balance) { "Vul in hoeveel er staat" }
        }
        val manual = input.accountId == null
        // Een andere naam geven is geen nieuwe stand: dan blijft de datum van het kwartaalrapport staan.
        val sameBalance = before?.reportAccount != null && before.balance?.compareTo(money(input.balance)) == 0
        plan.savePlace(Place(before?.id ?: 0, input.accountId, if (manual) name else "", kind, if (manual) money(input.balance) else null,
            if (!manual) null else if (sameBalance) before?.balanceOn else today(), input.rate, money(input.rateLimit), input.rateUntil, input.rateAfter, if (input.rate == null) null else today()))
    }

    fun extras() = plan.extras()
    fun saveExtra(input: Extra) {
        val name = input.name.trim().take(80)
        require(name.isNotEmpty()) { "Geef het een naam" }
        require(input.amount.signum() != 0 && input.amount.abs() < LIMIT) { "Vul een bedrag in" }
        require(input.every in setOf(0, 1, 3, 6, 12)) { "Onbekende herhaling" }
        require(month.matches(input.start)) { "Kies een beginmaand" }
        require(input.end.isEmpty() || (month.matches(input.end) && input.end >= input.start)) { "De eindmaand ligt voor de beginmaand" }
        require(input.day in 1..31) { "Kies een dag van 1 tot en met 31" }
        require(input.id == 0L || plan.extras().any { it.id == input.id }) { "Dit bestaat niet meer" }
        plan.saveExtra(input.copy(name = name, amount = money(input.amount)!!))
    }
    fun deleteExtra(id: Long) = plan.deleteExtra(id)

    fun books(): Books {
        val accounts = repo.accounts()
        val included = accounts.filter { it.included }.map { it.id }.toSet()
        return Books(accounts, repo.categories(), repo.posts(), repo.budgets(), repo.transactions().filter { it.accountId in included })
    }

    fun forecast(books: Books = books()): Forecast {
        val settings = settings()
        val today = today()
        val warnings = mutableListOf<String>()
        var expected: List<ExpectedInvoice>? = null
        if (settings.invoicePostId != 0L && settings.invoiceOwner.isNotBlank()) {
            if (!invoices.configured && !invoices.sample) warnings += "De koppeling met de facturen is nog niet ingesteld; dit inkomen komt uit het budget."
            else runCatching { InvoiceOutlook.expected(invoices.invoices(settings.invoiceOwner, today), repo.transactions(), today) }
                .onSuccess { expected = it }
                .onFailure { log.warn("Facturen ophalen mislukt: {}", it.message); warnings += "De facturen konden niet worden opgehaald; dit inkomen komt nu uit het budget." }
        }
        val places = places()
        places.filter { it.kind == PlaceKind.PAY || it.kind == PlaceKind.RESERVE }.forEach { p ->
            if (p.balance == null) warnings += "${Planner.NO_BALANCE}${p.name} is geen stand bekend; die telt als nul."
            else if (p.balanceOn != null && p.balanceOn < today.minusDays(35)) warnings += "De stand van ${p.name} is van ${day(p.balanceOn)}."
        }
        if (places.none { it.kind == PlaceKind.PAY }) warnings += "Er is geen betaalrekening gekozen."
        if (books.budgetFor(today.year, settings.budgetId)?.lines.isNullOrEmpty()) warnings += "Het budget is nog leeg; de vooruitblik weet dus niet wat er bij komt en af gaat."
        return Planner.forecast(books, settings, places, plan.extras(), expected, today, warnings, expiring())
    }

    fun overview(): Map<String, Any?> {
        val today = today()
        return mapOf("forecast" to forecast(), "settings" to settings(), "people" to people(), "extras" to extras(),
            "places" to places().map { mapOf("place" to it, "yearly" to it.yearly(today)) },
            "invoiceLink" to if (invoices.configured) "ON" else if (invoices.sample) "SAMPLE" else "OFF")
    }

    fun report(month: YearMonth, books: Books = books()): MonthReport = Planner.report(books, settings(), month, today())
    /** Banken waarvan de toestemming binnen drie weken verloopt of al verlopen is. */
    fun expiring(): List<Pair<String, LocalDate>> = plan.consents().filter { it.second <= today().plusDays(21) }.map { (bank, until) -> (Bank.of(bank)?.label ?: bank) to until }
    fun lastBooked(): LocalDate? = repo.latestBooked()

    private fun money(v: BigDecimal?) = v?.setScale(2, RoundingMode.HALF_UP)
    private companion object {
        val LIMIT = BigDecimal(10_000_000)
        val month = Regex("20\\d\\d-(0[1-9]|1[0-2])")
    }
}
