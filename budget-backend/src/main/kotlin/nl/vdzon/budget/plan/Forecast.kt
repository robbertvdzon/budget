package nl.vdzon.budget.plan

import com.fasterxml.jackson.annotation.JsonIgnore
import nl.vdzon.budget.ledger.Account
import nl.vdzon.budget.ledger.Budget
import nl.vdzon.budget.ledger.Category
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.Post
import nl.vdzon.budget.ledger.Txn
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth

data class PlanSettings(
    /** Met welk budget de vooruitblik rekent; 0 = het actieve budget. */
    val budgetId: Long = 0,
    /** Wat er op het laagste punt van het komende jaar nog op de betaalrekeningen samen moet staan. */
    val minimum: BigDecimal = BigDecimal(15_000),
    /** Van welke administratie de facturen komen, en voor welke post ze in de plaats komen; leeg/0 = niet gebruiken. */
    val invoiceOwner: String = "", val invoicePostId: Long = 0,
    /** De rekening waar alle automatische betalingen vanaf gaan; leeg = geen geldplan. */
    val mainAccount: String = "",
    /** Wat daar boven staat, gaat naar het spaargeld; 0 = geen maximum. */
    val mainMax: BigDecimal = BigDecimal(7_000),
    /** Dreigt het daar onder te komen, dan moet er geld bij. */
    val mainAlarm: BigDecimal = BigDecimal(500),
    /** De rekening om mee te betalen, en wat er elke dag vanaf het spaargeld bij komt. */
    val dailyAccount: String = "", val daily: BigDecimal = BigDecimal(125),
    /** Wat er op die rekening als buffer hoort te staan, en vanaf wanneer er geld bij moet. */
    val dailyBuffer: BigDecimal = BigDecimal(2_000), val dailyAlarm: BigDecimal = BigDecimal(1_000),
)

data class ForecastMonth(val month: String, val income: BigDecimal, val expenses: BigDecimal, val extras: BigDecimal,
    /** Het deel van [income] dat van de facturen komt, en of dat echte facturen zijn of een schatting uit het budget. */
    val invoices: BigDecimal, val invoicesEstimated: Boolean,
    val net: BigDecimal,
    /** Wat er aan het eind op de betaalrekeningen staat als je niets overboekt, en samen met de spaarbuffer. */
    val pay: BigDecimal, val total: BigDecimal)

/** Iets om te doen. [level]: WARN = nu regelen, INFO = handig. */
data class Tip(val level: String, val title: String, val text: String)

data class Forecast(val budget: String, val months: List<ForecastMonth>, val pay: BigDecimal, val reserve: BigDecimal, val minimum: BigDecimal,
    /** De laagste stand op de betaalrekeningen in de komende twaalf maanden; zonder maand is dat de stand van nu. */
    val lowest: BigDecimal, val lowestMonth: String?,
    /** Wat er op het laagste punt boven [minimum] zit (negatief = tekort). */
    val free: BigDecimal, val tips: List<Tip>, val invoices: List<ExpectedInvoice>, val warnings: List<String>,
    /** Met een geldplan gaat wat niet nodig is naar het spaargeld; dan gaan [lowest] en [minimum] over beide samen. */
    val flow: Flow? = null, val schedule: Schedule? = null, val status: PlanStatus = PlanStatus.UNKNOWN,
    /** Wat er nu moet gebeuren, ook zonder geldplan. */
    val actions: List<Action> = emptyList(), val upcoming: List<Upcoming> = emptyList(),
    /** Het verloop van de rekeningen per dag, voor de maandmail. */
    @get:JsonIgnore val outlook: List<AccountOutlook> = emptyList())

data class ReportRow(val name: String, val icon: String, val income: Boolean, val budget: BigDecimal, val actual: BigDecimal,
    /** Wat er tot en met vandaag uitgegeven mag zijn; na afloop van de maand het hele budget. */
    val expected: BigDecimal = budget,
    val fixed: Boolean = false, val categoryId: Long = 0)
data class MonthReport(val month: YearMonth, val budget: String, val rows: List<ReportRow>, val incomeBudget: BigDecimal, val income: BigDecimal,
    val expensesBudget: BigDecimal, val expenses: BigDecimal,
    /** Betalingen zonder categorie: aantal en het bedrag dat eraf ging. Dat bedrag zit ook in [expenses]. */
    val open: Int, val openAmount: BigDecimal,
    /** Over of tekort sinds januari: volgens het budget en in het echt. */
    val yearBudget: BigDecimal, val year: BigDecimal,
    /** Is het budget voor dit jaar gemaakt? Anders zegt een vergelijking over het hele jaar niets. */
    val sameYear: Boolean)

/** De gegevens van het huishoudboekje waar de sommen mee werken; [transactions] zijn alleen die van rekeningen die meetellen. */
class Books(val accounts: List<Account>, val categories: List<Category>, val posts: List<Post>, val budgets: List<Budget>, val transactions: List<Txn>) {
    private val kind = categories.associate { it.id to it.kind }
    val post = posts.associateBy { it.id }
    fun kindOf(postId: Long?): String? = post[postId]?.let { kind[it.categoryId] }

    /** Het gekozen budget, of een budget voor precies dit jaar als het gekozen budget voor een ander jaar is. */
    fun budgetFor(year: Int, chosen: Long): Budget? {
        val base = budgets.firstOrNull { it.id == chosen } ?: budgets.firstOrNull { it.active } ?: return null
        return if (base.year == year) base else budgets.filter { it.year == year }.maxByOrNull { it.id } ?: base
    }

    /** Wat [budget] in [month] voor elke post reserveert. */
    fun planned(budget: Budget, month: YearMonth): Map<Long, BigDecimal> = budget.lines.filter { line ->
        val p = post[line.postId] ?: return@filter false
        // Een eenmalige post valt alleen in het jaar van het budget zelf; een beëindigde post komt niet terug.
        (p.end.isEmpty() || month <= YearMonth.parse(p.end)) && (p.type != Post.ONCE || month.year == budget.year)
    }.associate { it.postId to it.months[month.monthValue - 1] }
}

object Planner {
    const val HORIZON = 12
    const val NO_BALANCE = "Van "
    private val ZERO = BigDecimal.ZERO
    private val hundred = BigDecimal(100)
    private fun Iterable<BigDecimal>.total() = fold(ZERO, BigDecimal::add)

    /** Wat er van een begroting nog komt als er al [done] is geweest; werkt ook voor een negatief budget. */
    private fun left(planned: BigDecimal, done: BigDecimal): BigDecimal =
        if (planned.signum() >= 0) (planned - done).max(ZERO) else (planned - done).min(ZERO)

    fun forecast(books: Books, settings: PlanSettings, places: List<Place>, extras: List<Extra>, invoices: List<ExpectedInvoice>?,
        today: LocalDate, warnings: List<String> = emptyList(), expiring: List<Pair<String, LocalDate>> = emptyList()): Forecast {
        val now = YearMonth.from(today)
        val invoicePost = settings.invoicePostId.takeIf { it != 0L && books.kindOf(it) == Knowledge.INCOME }
        val pay = places.filter { it.kind == PlaceKind.PAY }.map { it.amount }.total()
        val saved = places.filter { it.kind == PlaceKind.RESERVE }.map { it.amount }.total()
        val done = books.transactions.filter { YearMonth.from(it.booked) == now && it.postId != null }

        var cumulative = ZERO
        val months = (0 until HORIZON).map { offset ->
            val month = now.plusMonths(offset.toLong())
            val planned = books.budgetFor(month.year, settings.budgetId)?.let { books.planned(it, month) }.orEmpty()
            /** Per categorie, zodat een uitgave op een andere post van dezelfde categorie ook meetelt. */
            fun sum(kind: String): BigDecimal {
                val plan = planned.filterKeys { books.kindOf(it) == kind && it != invoicePost }.entries.groupBy { books.post.getValue(it.key).categoryId }
                    .mapValues { (_, list) -> list.map { it.value }.total() }
                if (offset > 0) return plan.values.total()
                val sign = if (kind == Knowledge.INCOME) BigDecimal.ONE else BigDecimal.ONE.negate()
                val actual = done.filter { it.postId != invoicePost }.groupBy { books.post[it.postId]?.categoryId }
                    .mapValues { (_, list) -> list.map { it.net * sign }.total() }
                return plan.map { (category, amount) -> left(amount, actual[category] ?: ZERO) }.total()
            }
            // Facturen gaan voor op de schatting. Verder weg kunnen er nog facturen bij komen; dan geldt het hoogste van de twee.
            val sent = invoices.orEmpty().filter { it.expectedOn != null && YearMonth.from(it.expectedOn) == month }.map { it.amount }.total()
            val estimate = invoicePost?.let { id ->
                val amount = planned[id] ?: ZERO
                if (offset > 0) amount else left(amount, done.filter { it.postId == id }.map { it.net }.total())
            } ?: ZERO
            val useSent = invoicePost != null && sent.signum() > 0 && (offset <= 1 || sent >= estimate)
            val fromInvoices = if (useSent) sent else estimate
            val income = sum(Knowledge.INCOME) + fromInvoices
            val expenses = sum(Knowledge.EXPENSE)
            val extra = extras.filter { it.inMonth(month) && (offset > 0 || it.day > today.dayOfMonth) }.map { it.amount }.total()
            val net = income - expenses + extra
            cumulative += net
            ForecastMonth(month.toString(), income, expenses, extra, fromInvoices, invoicePost != null && !useSent, net, pay + cumulative, pay + saved + cumulative)
        }
        val flow = FlowPlanner.flow(books, settings, places, today)
        fun level(m: ForecastMonth) = if (flow == null) m.pay else m.total
        val start = if (flow == null) pay else pay + saved
        val low = months.minBy(::level).takeIf { level(it) < start }
        val lowest = low?.let(::level) ?: start
        val free = lowest - settings.minimum
        val schedule = FlowPlanner.schedule(books, settings, months, pay + saved, today)
        val tips = (if (flow == null) balanceTips(settings, places, months, pay, free, today) else emptyList()) + rateTips(places, today)

        // Een stand van dagen geleden of een verlopen toestemming: dan klopt "op schema" misschien niet.
        val old = places.filter { it.accountId != null && (it.kind == PlaceKind.PAY || it.kind == PlaceKind.RESERVE) && (it.balanceOn == null || it.balanceOn < today.minusDays(3)) }
        val outlook = if (flow == null) emptyList() else OutlookPlanner.outlook(books, settings, places, extras, months, today)
        // Is er op een rekening nu al iets te doen, dan eerst dat; het bedrag komt uit het verloop, want dat telt ook wat eraan komt.
        val urgent = flow?.actions.orEmpty().map { a -> outlook.firstOrNull { it.action?.key == a.key }?.action ?: a }
        val ahead = outlook.mapNotNull { o -> o.action?.takeIf { a -> flow!!.actions.none { it.key.substringBefore('-') == a.key.substringBefore('-') } } }
        val actions = urgent + ahead + tips.filter { it.level == "WARN" }.map { Action("tip:${it.title.filterNot(Char::isDigit)}", it.title, it.text) } +
            (if (flow != null) shortage(settings, months, start, now) else emptyList()) +
            expiring.filter { it.second <= today.plusDays(14) }.map { (bank, until) -> Action("consent:$bank", "Geef $bank opnieuw toestemming",
                (if (until < today) "De toestemming is verlopen; er komen geen nieuwe betalingen binnen." else "De toestemming loopt tot ${day(until)}.") + " Dat doe je in de app bij Rekeningen.") } +
            (if (old.isEmpty() || expiring.any { it.second < today }) emptyList() else listOf(Action("stale", "De app krijgt geen nieuwe stand van ${names(old.map { it.name }.distinct())}",
                "Kijk in de app bij Rekeningen of de koppeling nog werkt. Tot die tijd is niet zeker of alles op schema ligt.")))
        val status = when {
            actions.isNotEmpty() -> PlanStatus.ACTION
            schedule == null || warnings.any { it.startsWith(NO_BALANCE) } -> PlanStatus.UNKNOWN
            schedule.ahead < -FlowPlanner.TOLERANCE -> PlanStatus.BEHIND
            else -> PlanStatus.ON_TRACK
        }
        return Forecast(books.budgetFor(now.year, settings.budgetId)?.name.orEmpty(), months, pay, saved, settings.minimum, lowest, low?.month,
            free, tips, invoices.orEmpty(), warnings, flow, schedule, status, actions, FlowPlanner.upcoming(books, settings, extras, months, today), outlook)
    }

    private fun names(list: List<String>) = if (list.size < 3) list.joinToString(" en ") else "${list.size} rekeningen"

    /** Alleen over dit jaar, want daar gaat het budget over; in december kijkt het alvast verder. */
    private fun shortage(settings: PlanSettings, months: List<ForecastMonth>, start: BigDecimal, now: YearMonth): List<Action> {
        val year = if (now.monthValue == 12) months else months.filter { YearMonth.parse(it.month).year == now.year }
        val low = minOf(start, year.minOf { it.total })
        if (low >= settings.minimum) return emptyList()
        val first = year.firstOrNull { it.total < settings.minimum }
        return listOf(Action("minimum", "Jullie komen ${euro(settings.minimum - low)} tekort",
            (if (first == null || start < settings.minimum) "Er is nu" else "Eind ${monthName(YearMonth.parse(first.month))} is er") + " op alle rekeningen samen minder dan jullie minimum van ${euro(settings.minimum)}."))
    }

    private fun balanceTips(settings: PlanSettings, places: List<Place>, months: List<ForecastMonth>, pay: BigDecimal, free: BigDecimal, today: LocalDate): List<Tip> {
        val tips = mutableListOf<Tip>()
        val reserves = places.filter { it.kind == PlaceKind.RESERVE }
        if (free.signum() < 0) {
            val first = months.firstOrNull { it.pay < settings.minimum }
            val short = (-free).divide(hundred, 0, RoundingMode.UP) * hundred
            // Haal het weg waar het de minste rente kost.
            val from = reserves.filter { it.amount >= short }.minByOrNull { it.rateFor(it.amount, today) ?: ZERO }
            val saved = reserves.map { it.amount }.total()
            tips += Tip(if (months.take(3).contains(first) || pay < settings.minimum) "WARN" else "INFO", "Er moet ${euro(short)} bij op de betaalrekeningen",
                (if (first != null) "Eind ${monthName(YearMonth.parse(first.month))} zakt de stand onder jullie minimum van ${euro(settings.minimum)}. "
                else "De stand is nu lager dan jullie minimum van ${euro(settings.minimum)}. ") + when {
                    from != null -> "Het kan van ${from.name}."
                    saved >= short -> "Het kan uit jullie spaargeld samen; op één plek staat niet genoeg."
                    else -> "Let op: aan spaargeld is er maar ${euro(saved)}."
                })
        } else {
            val spare = free.divide(hundred, 0, RoundingMode.DOWN) * hundred
            if (spare >= BigDecimal(1000)) {
                val best = reserves.mapNotNull { p -> p.rateFor(p.amount, today)?.let { p to it } }.filter { it.second.signum() > 0 }.maxByOrNull { it.second }
                val why = "Ook op het laagste punt blijft er dan nog ${euro(settings.minimum)} over. "
                tips += Tip("INFO", "Je kunt ${euro(spare)} missen van de betaalrekeningen",
                    why + if (best == null) "Op een spaarrekening levert het rente op."
                    else {
                        val (place, rate) = best
                        val move = place.room(today)?.min(spare) ?: spare
                        "Op ${place.name} krijg je nu ${percent(rate)}" +
                            (if (move < spare) " over de eerste ${euro(move)} die je erbij zet." else ": ongeveer ${euro(move * rate / hundred)} per jaar.")
                    })
            }
        }
        return tips
    }

    private fun rateTips(places: List<Place>, today: LocalDate): List<Tip> {
        val tips = mutableListOf<Tip>()
        places.filter { it.kind == PlaceKind.PAY || it.kind == PlaceKind.RESERVE }.forEach { p ->
            val until = p.rateUntil ?: return@forEach
            if (until < today && p.rateAfter == null) tips += Tip("WARN", "Nieuwe rente invullen voor ${p.name}", "De ingevulde rente gold tot ${day(until)}.")
            else if (until >= today && until <= today.plusDays(45)) tips += Tip("INFO", "De rente op ${p.name} verandert na ${day(until)}",
                "Van ${percent(p.rate ?: ZERO)} naar ${p.rateAfter?.let(::percent) ?: "een nog onbekend tarief"}. Kijk of het geld daar nog goed staat.")
        }
        return tips
    }

    /** Met [today] staat bij een lopende maand ook hoe ver je nu hoort te zijn. */
    fun report(books: Books, settings: PlanSettings, month: YearMonth, today: LocalDate? = null): MonthReport {
        fun plannedIn(m: YearMonth) = books.budgetFor(m.year, settings.budgetId)?.let { books.planned(it, m) }.orEmpty()
        val planned = plannedIn(month)
        val rows = books.transactions.filter { YearMonth.from(it.booked) == month }
        val list = books.categories.filter { it.kind == Knowledge.EXPENSE || it.kind == Knowledge.INCOME }.map { c ->
            val income = c.kind == Knowledge.INCOME
            val actual = rows.filter { books.post[it.postId]?.categoryId == c.id }.map { it.net }.total()
            val budget = planned.filterKeys { books.post[it]?.categoryId == c.id }.values.total()
            ReportRow(c.name, c.icon, income, budget, if (income) actual else -actual,
                if (income || today == null) budget else Pace.expected(books, settings.budgetId, month, today, c.id, planned), !income && Pace.fixed(books, month.year, settings.budgetId, c.id), c.id)
        }.filter { it.budget.signum() != 0 || it.actual.signum() != 0 }
        val open = rows.filter { it.postId == null }
        val openOut = open.filter { it.net.signum() < 0 }.map { -it.net }.total()
        val openIn = open.filter { it.net.signum() > 0 }.map { it.net }.total()
        fun balance(values: Map<Long, BigDecimal>) = values.map { (id, v) -> when (books.kindOf(id)) { Knowledge.INCOME -> v; Knowledge.EXPENSE -> -v; else -> ZERO } }.total()
        val year = books.transactions.filter { it.booked.year == month.year && YearMonth.from(it.booked) <= month &&
            (it.postId == null || books.kindOf(it.postId) in setOf(Knowledge.INCOME, Knowledge.EXPENSE)) }.map { it.net }.total()
        return MonthReport(month, books.budgetFor(month.year, settings.budgetId)?.name.orEmpty(), list,
            list.filter { it.income }.map { it.budget }.total(), list.filter { it.income }.map { it.actual }.total() + openIn,
            list.filter { !it.income }.map { it.budget }.total(), list.filter { !it.income }.map { it.actual }.total() + openOut,
            open.size, openOut, (1..month.monthValue).map { balance(plannedIn(YearMonth.of(month.year, it))) }.total(), year,
            books.budgetFor(month.year, settings.budgetId)?.year == month.year)
    }
}
