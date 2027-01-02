package nl.vdzon.budget.plan

import nl.vdzon.budget.ledger.Classifier
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.Post
import nl.vdzon.budget.ledger.Txn
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

data class OutlookPoint(val date: LocalDate, val balance: BigDecimal)

/** Het verwachte verloop van één rekening, dag voor dag. [limit] is de stand waar hij niet onder hoort te komen. */
data class AccountOutlook(val role: FlowRole, val name: String, val points: List<OutlookPoint>, val limit: BigDecimal,
    /** Waar de verwachting op rust, in gewone taal. */
    val note: String,
    /** Wat er moet gebeuren om boven [limit] te blijven; `null` = niets. */
    val action: Action?) {
    val low: OutlookPoint get() = points.minBy { it.balance }
}

/**
 * Het verloop van de vaste rekening en de rekening om mee te betalen voor de komende vier maanden.
 *
 * Vaste rekening: inkomen en vaste lasten volgens het budget. Wat elke maand terugkomt valt op zijn eigen dag, de rest van
 * het budget rond de twintigste, dus voor het salaris. Dagelijkse rekening: elke dag het vaste bedrag erbij en de
 * uitgaven eraf, naar het tempo van de laatste dertig dagen of anders volgens het budget.
 */
object OutlookPlanner {
    private const val MONTHS = 4L
    private const val PAYDAY = 25
    private const val OTHER_COSTS_DAY = 20
    private const val LARGE_DAY = 15
    private const val PACE_DAYS = 30L
    private val ZERO = BigDecimal.ZERO
    private val LARGE = BigDecimal(500)
    private val dailySys = setOf("BOODSCHAPPEN", "VERVOER", "ZORG", "VERZORGING", "KLEDING", "HUISTUIN", "WINKELEN", "UITETEN", "VRIJETIJD", "VAKANTIE", "CADEAU")
    /** Zelfgemaakte categorieën hebben geen vaste code. */
    private val dailyName = Regex("boodschap|verzorging|kleding|klussen|luxe|uit eten|vakantie|wintersport|cadeau|vrije tijd", RegexOption.IGNORE_CASE)
    private fun Iterable<BigDecimal>.total() = fold(ZERO, BigDecimal::add)
    private fun left(planned: BigDecimal, done: BigDecimal) = if (planned.signum() >= 0) (planned - done).max(ZERO) else ZERO
    private fun per(amount: BigDecimal, days: Long) = amount.divide(BigDecimal(days), 6, RoundingMode.HALF_UP)
    private fun YearMonth.day(day: Int): LocalDate = atDay(minOf(day, lengthOfMonth()))
    private fun list(names: List<String>) = if (names.size < 2) names.joinToString("") else names.dropLast(1).joinToString(", ") + " en " + names.last()

    private class Large(val on: LocalDate, val name: String, val amount: BigDecimal)

    fun outlook(books: Books, settings: PlanSettings, places: List<Place>, extras: List<Extra>, months: List<ForecastMonth>, today: LocalDate): List<AccountOutlook> {
        fun pay(id: String) = places.firstOrNull { id.isNotBlank() && it.accountId == id && it.kind == PlaceKind.PAY && it.balance != null }
        val main = pay(settings.mainAccount)
        val daily = pay(settings.dailyAccount)
        val saved = places.filter { it.kind == PlaceKind.RESERVE }.maxByOrNull { it.amount }
        val savings = saved?.name ?: "de spaarrekening"
        val end = today.plusMonths(MONTHS)
        val horizon = generateSequence(YearMonth.from(today)) { it.plusMonths(1) }.takeWhile { it <= YearMonth.from(end) }.toList()
        val internal = FlowPlanner.internal(books)
        val category = books.categories.associateBy { it.id }
        fun paidDaily(postId: Long): Boolean {
            val post = books.post[postId] ?: return false
            val c = category[post.categoryId] ?: return false
            return c.kind == Knowledge.EXPENSE && post.payment != "AUTO" && (c.sys in dailySys || dailyName.containsMatchIn(c.name))
        }
        fun planned(month: YearMonth) = books.budgetFor(month.year, settings.budgetId)?.let { books.planned(it, month) }.orEmpty()
        val done = books.transactions.filter { it.postId != null && YearMonth.from(it.booked) == horizon.first() }

        /** Wat er in een maand nog van de gekozen posten komt, per categorie: een andere post van dezelfde categorie telt ook. */
        fun remaining(month: YearMonth, kind: String, chosen: (Long) -> Boolean): Map<Long, BigDecimal> {
            val plan = planned(month).filterKeys { books.kindOf(it) == kind && chosen(it) }.entries.groupBy { books.post.getValue(it.key).categoryId }.mapValues { (_, l) -> l.map { it.value }.total() }
            if (month != horizon.first()) return plan
            val sign = if (kind == Knowledge.INCOME) BigDecimal.ONE else -BigDecimal.ONE
            val actual = done.filter { chosen(it.postId!!) }.groupBy { books.post[it.postId]?.categoryId }.mapValues { (_, l) -> l.map { it.net * sign }.total() }
            return plan.mapValues { (id, amount) -> left(amount, actual[id] ?: ZERO) }
        }
        fun walk(start: BigDecimal, changes: Map<LocalDate, BigDecimal>, max: BigDecimal): List<OutlookPoint> {
            var running = start
            return generateSequence(today) { it.plusDays(1) }.takeWhile { it <= end }.map { day ->
                running += if (day > today) changes[day] ?: ZERO else ZERO
                if (max.signum() > 0 && running > max) running = max
                OutlookPoint(day, running.setScale(2, RoundingMode.HALF_UP))
            }.toList()
        }

        val result = mutableListOf<AccountOutlook>()
        if (main != null) {
            // Vaste betalingen die nog van een andere betaalrekening gaan tellen mee: die horen hierheen te verhuizen.
            val others = places.filter { it.kind == PlaceKind.PAY && it.accountId != null && it.accountId != main.accountId && it.accountId != daily?.accountId }.map { it.accountId }.toSet()
            val rows = books.transactions.filter { it.accountId == main.accountId || (it.accountId in others && it.amount.signum() < 0 && !(it.postId != null && paidDaily(it.postId))) }
            val changes = mutableMapOf<LocalDate, BigDecimal>()
            fun add(on: LocalDate, amount: BigDecimal) { changes.merge(on, amount, BigDecimal::add) }
            val hasBudget = horizon.any { planned(it).isNotEmpty() }
            val costs = mutableMapOf<YearMonth, BigDecimal>()
            FlowPlanner.recurring(rows, books.transactions, internal, today).filter { (t, _) -> t.amount.signum() < 0 || !hasBudget }.forEach { (t, next) ->
                generateSequence(0L) { it + 1 }.map { if (it == 0L) next else t.booked.plusMonths(it + 1) }
                    .takeWhile { it <= end }.forEach { on ->
                        add(on, t.amount)
                        if (t.amount.signum() < 0) costs.merge(YearMonth.from(on), -t.amount, BigDecimal::add)
                    }
            }
            val payday = books.transactions.filter { it.postId != null && it.amount.signum() > 0 && it.booked > today.minusDays(45) && books.kindOf(it.postId) == Knowledge.INCOME }
                .groupBy { books.post.getValue(it.postId!!).categoryId }.mapValues { (_, l) -> l.maxBy { it.amount }.booked.dayOfMonth }
            val invoicePost = settings.invoicePostId.takeIf { it != 0L && books.kindOf(it) == Knowledge.INCOME }
            horizon.forEach { month ->
                // Inkomen waarvan de dag al voorbij is, telt niet: dan is juist de vraag of het nog komt.
                remaining(month, Knowledge.INCOME) { it != invoicePost }.forEach { (id, amount) -> add(month.day(payday[id] ?: PAYDAY), amount) }
                months.firstOrNull { it.month == month.toString() }?.let { add(month.day(PAYDAY), it.invoices) }
                val rest = (remaining(month, Knowledge.EXPENSE) { !paidDaily(it) }.values.total() - (costs[month] ?: ZERO)).max(ZERO)
                add(maxOf(month.day(OTHER_COSTS_DAY), today.plusDays(1)), -rest)
                extras.filter { it.inMonth(month) }.forEach { add(month.day(it.day), it.amount) }
            }
            val max = settings.mainMax
            val points = walk(main.amount, changes, max)
            val limit = settings.mainAlarm
            val short = points.firstOrNull { it.balance < limit }?.takeIf { it.date > today }
            val note = "Verwacht verloop, $MONTHS maanden vooruit." + (if (max.signum() > 0) " Alles boven ${euro(max)} gaat naar $savings." else "") +
                if (max.signum() > 0 && main.amount > max + BigDecimal(50)) " Nu staat er ${euro(main.amount)}; de grafiek rekent zonder het teveel." else ""
            result += AccountOutlook(FlowRole.MAIN, main.name, points, limit, note, short?.let {
                val amount = FlowPlanner.up(limit - points.minOf { p -> p.balance })
                Action("main-ahead", "Maak rond ${FlowPlanner.short(maxOf(today, it.date.minusDays(3)))} ${euro(amount)} over van $savings naar ${main.name}",
                    "Op ${FlowPlanner.short(it.date)} zakt de rekening anders naar verwachting onder ${euro(limit)}." + if (max.signum() > 0) " Doe het niet veel eerder: wat boven ${euro(max)} komt, gaat weer weg." else "", soon = false)
            })
        }

        if (daily != null) {
            val changes = mutableMapOf<LocalDate, BigDecimal>()
            fun add(on: LocalDate, amount: BigDecimal) { changes.merge(on, amount, BigDecimal::add) }
            val own = books.transactions.filter { it.accountId == daily.accountId }
            // Vandaag telt niet: die dag is nog niet om.
            val pace = if (own.none { it.booked <= today.minusDays(PACE_DAYS) }) null
                else per(-own.filter { it.booked >= today.minusDays(PACE_DAYS) && it.booked < today && !internal(it) && it.amount.compareTo(settings.daily) != 0 && it.amount.abs() < LARGE }.map { it.amount }.total(), PACE_DAYS).max(ZERO)
            val large = mutableListOf<Large>()
            var budgetDays = 0L
            var budgetTotal = ZERO
            horizon.forEach { month ->
                val average = books.budgetFor(month.year, settings.budgetId)?.lines.orEmpty().associate { it.postId to per(it.months.total(), 12) }
                val big = planned(month).filter { (id, amount) -> paidDaily(id) && amount >= LARGE && amount > average.getValue(id) * BigDecimal("1.5") }
                val from = maxOf(today.plusDays(1), month.atDay(1))
                val days = ChronoUnit.DAYS.between(from, month.atEndOfMonth()) + 1
                big.forEach { (id, amount) ->
                    val post = books.post.getValue(id)
                    val left = if (month == horizon.first()) left(amount, done.filter { it.postId == id }.map { -it.net }.total()) else amount
                    val on = if (month == horizon.first()) from.plusDays(days / 2) else month.day(LARGE_DAY)
                    if (left >= LARGE && on <= end) large += Large(on, if (post.type == Post.OTHER) category.getValue(post.categoryId).name else post.name, left)
                }
                if (days > 0) {
                    val rest = remaining(month, Knowledge.EXPENSE) { paidDaily(it) && it !in big }.values.total()
                    budgetDays += days; budgetTotal += rest
                    val spend = pace ?: per(rest, days)
                    (0 until days).forEach { add(from.plusDays(it), settings.daily - spend) }
                }
            }
            large.forEach { add(it.on, -it.amount) }
            val points = walk(daily.amount, changes, ZERO)
            val limit = settings.dailyAlarm
            val spend = pace ?: if (budgetDays == 0L) ZERO else per(budgetTotal, budgetDays)
            val note = (if (pace != null) "Als jullie blijven uitgeven zoals de laatste 30 dagen: ${euro(pace)} per dag." else "Als jullie volgens het budget uitgeven.") +
                " Er komt ${euro(settings.daily)} per dag bij." + large.groupBy { it.name }.map { (name, l) -> " De daling in ${list(l.map { monthName(YearMonth.from(it.on)) }.distinct())} is voor $name." }.joinToString("")
            val short = points.firstOrNull { it.balance < limit }
            result += AccountOutlook(FlowRole.DAILY, daily.name, points, limit, note, short?.let {
                val now = it.date <= today
                val needed = limit - points.minOf { p -> p.balance }
                val amount = FlowPlanner.up(if (now) needed.max(settings.dailyBuffer - daily.amount) else needed)
                // Staat het teveel nog op de vaste rekening en is er te weinig gespaard, dan komt het daarvandaan.
                val from = if (saved != null && saved.amount >= amount) saved.name else if (main != null && main.amount - settings.mainMax >= amount) main.name else savings
                val title = "Maak ${euro(amount)} over van $from naar ${daily.name}"
                val enough = "Met ${euro(amount)} erbij is het tot ${FlowPlanner.short(end)} genoeg" + (if (large.isEmpty()) "." else ", ook voor ${list(large.map { l -> l.name }.distinct())}.")
                if (now) Action("daily-low", title, "Er staat nog ${euro(daily.amount)}. $enough")
                else Action("daily-ahead", title, "Doe dat vóór ${FlowPlanner.short(it.date)}. Zonder actie zakt de rekening dan onder ${euro(limit)}. Er gaat ongeveer ${euro(spend)} per dag af en er komt ${euro(settings.daily)} per dag bij. $enough",
                    soon = it.date <= today.plusDays(PACE_DAYS))
            })
        }
        return result
    }
}
