package nl.vdzon.budget.plan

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
    /** Wat er altijd als reserve moet overblijven. */
    val reserve: BigDecimal = BigDecimal(10_000),
    /** Wat er minstens op de betaalrekeningen samen moet staan. */
    val minPay: BigDecimal = BigDecimal(2_500),
    /** Van welke administratie de facturen komen, en voor welke post ze in de plaats komen; leeg/0 = niet gebruiken. */
    val invoiceOwner: String = "", val invoicePostId: Long = 0,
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
    /** De laagste stand samen in de komende twaalf maanden. */
    val lowest: BigDecimal, val lowestMonth: String,
    /** Wat er nu nodig is om nooit onder [minimum] te komen, en wat er nu boven zit (negatief = tekort). */
    val needed: BigDecimal, val free: BigDecimal, val tips: List<Tip>, val invoices: List<ExpectedInvoice>, val warnings: List<String>)

data class ReportRow(val name: String, val icon: String, val income: Boolean, val budget: BigDecimal, val actual: BigDecimal)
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
    private val ZERO = BigDecimal.ZERO
    private val hundred = BigDecimal(100)
    private fun Iterable<BigDecimal>.total() = fold(ZERO, BigDecimal::add)

    /** Wat er van een begroting nog komt als er al [done] is geweest; werkt ook voor een negatief budget. */
    private fun left(planned: BigDecimal, done: BigDecimal): BigDecimal =
        if (planned.signum() >= 0) (planned - done).max(ZERO) else (planned - done).min(ZERO)

    fun forecast(books: Books, settings: PlanSettings, places: List<Place>, extras: List<Extra>, invoices: List<ExpectedInvoice>?,
        today: LocalDate, warnings: List<String> = emptyList()): Forecast {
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
        val liquid = pay + saved
        val lowest = months.minBy { it.total }
        val dip = (liquid - lowest.total).max(ZERO)
        val needed = settings.reserve + dip
        return Forecast(books.budgetFor(now.year, settings.budgetId)?.name.orEmpty(), months, pay, saved, settings.reserve, lowest.total, lowest.month,
            needed, liquid - needed, tips(settings, places, months, pay, liquid - needed, today), invoices.orEmpty(), warnings)
    }

    private fun tips(settings: PlanSettings, places: List<Place>, months: List<ForecastMonth>, pay: BigDecimal, free: BigDecimal, today: LocalDate): List<Tip> {
        val tips = mutableListOf<Tip>()
        val reserves = places.filter { it.kind == PlaceKind.RESERVE }
        val soon = months.take(3)
        val low = soon.minOf { it.pay }
        if (low < settings.minPay) {
            val first = soon.first { it.pay < settings.minPay }
            val short = (settings.minPay - low).divide(hundred, 0, RoundingMode.UP) * hundred
            // Haal het weg waar het de minste rente kost.
            val from = reserves.filter { it.amount >= short }.minByOrNull { it.rateFor(it.amount, today) ?: ZERO }
            val saved = reserves.map { it.amount }.total()
            tips += Tip("WARN", "Boek ${euro(short)} naar de betaalrekening",
                "Anders staat daar eind ${monthName(YearMonth.parse(first.month))} nog maar ${euro(first.pay)}. " + when {
                    from != null -> "Het kan van ${from.name}."
                    saved >= short -> "Het kan uit jullie spaargeld samen; op één plek staat niet genoeg."
                    else -> "Let op: in de spaarbuffer staat maar ${euro(saved)}."
                })
        } else {
            val spare = (minOf(low, pay) - settings.minPay).divide(hundred, 0, RoundingMode.DOWN) * hundred
            if (spare >= BigDecimal(1000)) {
                val best = reserves.mapNotNull { p -> p.rateFor(p.amount, today)?.let { p to it } }.filter { it.second.signum() > 0 }.maxByOrNull { it.second }
                tips += Tip("INFO", "Er staat ${euro(spare)} te veel op de betaalrekeningen",
                    if (best == null) "Dat heb je de komende drie maanden daar niet nodig. Op een spaarrekening levert het rente op."
                    else {
                        val (place, rate) = best
                        val move = place.room(today)?.min(spare) ?: spare
                        "Dat heb je de komende drie maanden daar niet nodig. Op ${place.name} krijg je nu ${percent(rate)}" +
                            (if (move < spare) " over de eerste ${euro(move)} die je erbij zet." else ": ongeveer ${euro(move * rate / hundred)} per jaar.")
                    })
            }
        }
        if (free.signum() < 0) tips += Tip("WARN", "De buffer is ${euro(-free)} te klein",
            "In het komende jaar zakt jullie geld samen onder de ${euro(settings.reserve)} die je achter de hand wilt houden.")
        places.filter { it.kind == PlaceKind.PAY || it.kind == PlaceKind.RESERVE }.forEach { p ->
            val until = p.rateUntil ?: return@forEach
            if (until < today && p.rateAfter == null) tips += Tip("WARN", "Nieuwe rente invullen voor ${p.name}", "De ingevulde rente gold tot ${day(until)}.")
            else if (until >= today && until <= today.plusDays(45)) tips += Tip("INFO", "De rente op ${p.name} verandert na ${day(until)}",
                "Van ${percent(p.rate ?: ZERO)} naar ${p.rateAfter?.let(::percent) ?: "een nog onbekend tarief"}. Kijk of het geld daar nog goed staat.")
        }
        return tips
    }

    fun report(books: Books, settings: PlanSettings, month: YearMonth): MonthReport {
        fun plannedIn(m: YearMonth) = books.budgetFor(m.year, settings.budgetId)?.let { books.planned(it, m) }.orEmpty()
        val planned = plannedIn(month)
        val rows = books.transactions.filter { YearMonth.from(it.booked) == month }
        val list = books.categories.filter { it.kind == Knowledge.EXPENSE || it.kind == Knowledge.INCOME }.map { c ->
            val income = c.kind == Knowledge.INCOME
            val actual = rows.filter { books.post[it.postId]?.categoryId == c.id }.map { it.net }.total()
            ReportRow(c.name, c.icon, income, planned.filterKeys { books.post[it]?.categoryId == c.id }.values.total(), if (income) actual else -actual)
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
