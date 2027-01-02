package nl.vdzon.budget.plan

import nl.vdzon.budget.ledger.Classifier
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.Post
import nl.vdzon.budget.ledger.Txn
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth

enum class FlowRole { MAIN, SAVINGS, DAILY }
enum class FlowState { OK, WATCH, ACTION, UNKNOWN }
/** [UNKNOWN]: de cijfers zijn te oud of er is geen budget voor dit jaar; dan zegt de app niets over het schema. */
enum class PlanStatus { ON_TRACK, BEHIND, ACTION, UNKNOWN }

/** Een van de drie rekeningen waar het geld langs gaat. */
data class FlowAccount(val role: FlowRole, val name: String, val balance: BigDecimal, val state: FlowState, val note: String)

/** Een maandeinde in het jaarplan: volgens het budget, en zoals het was ([actual]) of zoals de app het verwacht ([expected]). */
data class YearPoint(val month: String, val plan: BigDecimal, val actual: BigDecimal?, val expected: BigDecimal?)
data class Schedule(
    /** Hoeveel er eind deze maand meer (of minder) is dan volgens het budget, als de rest van de maand volgens budget gaat. */
    val ahead: BigDecimal, val start: BigDecimal, val points: List<YearPoint>)

/** Een grote betaling of ontvangst die niet elke maand komt; [amount] is negatief als het eraf gaat. */
data class Upcoming(val month: String, val name: String, val amount: BigDecimal)

/** Iets wat iemand moet doen. Met [key] weet de app of hierover al een mail is verstuurd. */
data class Action(val key: String, val title: String, val text: String,
    /** Kan het niet wachten tot de maandmail? Alleen dan komt er tussendoor een melding. */
    val soon: Boolean = true)

data class Flow(val accounts: List<FlowAccount>, val actions: List<Action>)

/**
 * Het geld gaat langs drie rekeningen: het inkomen komt op de vaste rekening, wat daar boven het maximum staat gaat
 * naar het spaargeld, en vandaar gaat elke dag een vast bedrag naar de rekening om mee te betalen. De bank doet de
 * overboekingen; de app kijkt alleen of het goed blijft gaan.
 */
object FlowPlanner {
    private val ZERO = BigDecimal.ZERO
    private val hundred = BigDecimal(100)
    private val LARGE = BigDecimal(500)
    /** Zoveel mag het afwijken voordat het achterlopen heet. */
    val TOLERANCE: BigDecimal = BigDecimal(500)
    private const val LOOK_AHEAD = 30L
    private fun Iterable<BigDecimal>.total() = fold(ZERO, BigDecimal::add)
    internal fun up(amount: BigDecimal) = amount.divide(hundred, 0, RoundingMode.UP) * hundred
    internal fun short(date: LocalDate) = "${date.dayOfMonth} ${monthName(YearMonth.from(date))}"

    /** Herkent overboekingen tussen eigen rekeningen; niet elke bank noemt het nummer van de andere kant. */
    internal fun internal(books: Books): (Txn) -> Boolean {
        val included = books.accounts.filter { it.included }.map { Classifier.squash(it.iban) }.filter { it.isNotEmpty() }.toSet()
        return { t -> t.source == Classifier.INTERNAL || Classifier.squash(t.counterpartyIban) in included }
    }

    fun flow(books: Books, settings: PlanSettings, places: List<Place>, today: LocalDate): Flow? {
        fun pay(id: String) = places.firstOrNull { id.isNotBlank() && it.accountId == id && it.kind == PlaceKind.PAY }
        val main = pay(settings.mainAccount) ?: return null
        val daily = pay(settings.dailyAccount)
        val reserves = places.filter { it.kind == PlaceKind.RESERVE }
        val saved = reserves.map { it.amount }.total()
        val savings = reserves.maxByOrNull { it.amount }?.name ?: "de spaarrekening"
        val own = books.accounts.associate { it.id to Classifier.squash(it.iban) }
        val internal = internal(books)
        val actions = mutableListOf<Action>()
        val accounts = mutableListOf<FlowAccount>()

        // De vaste rekening.
        val onMain = books.transactions.filter { it.accountId == main.accountId }
        val low = lowest(onMain, books.transactions, internal, main.amount, settings.mainMax, today)
        val sinceLastMove = onMain.filter { t -> t.amount.signum() < 0 && Classifier.squash(t.counterpartyIban) in reserves.mapNotNull { own[it.accountId] }.filter { it.isNotEmpty() } }
            .maxOfOrNull { it.booked }?.takeIf { it > today.minusDays(60) }
        // De stand aan het eind van elk van de afgelopen dagen: terugrekenen vanaf nu.
        val stuck = settings.mainMax.signum() > 0 && sinceLastMove != null && (0L..4L).all { back ->
            main.amount - onMain.filter { it.booked > today.minusDays(back) }.map { it.amount }.total() > settings.mainMax + BigDecimal(50)
        }
        accounts += if (main.balance == null) FlowAccount(FlowRole.MAIN, main.name, ZERO, FlowState.UNKNOWN, "Geen stand bekend")
        else if (low.second < settings.mainAlarm) {
            val amount = up(settings.mainAlarm + BigDecimal(500) - low.second)
            val whenText = if (low.first <= today) "Er staat nu" else "Op ${short(low.first)} staat er anders naar verwachting"
            val by = if (low.first <= today) "nu" else "vóór ${short(low.first)}"
            actions += Action("main-low", "Maak $by ${euro(amount)} over van $savings naar ${main.name}", "$whenText ${euro(low.second)}. Kijk ook of al het inkomen binnen is.")
            FlowAccount(FlowRole.MAIN, main.name, main.amount, FlowState.ACTION, if (low.first <= today) "Te weinig voor de automatische betalingen" else "Zonder actie op ${short(low.first)}: ${euro(low.second)}")
        } else if (stuck) {
            actions += Action("main-sweep", "Kijk of de overboeking van ${main.name} naar $savings nog werkt", "Er staat al een paar dagen meer dan ${euro(settings.mainMax)} op. Nu is dat ${euro(main.amount)}.")
            FlowAccount(FlowRole.MAIN, main.name, main.amount, FlowState.ACTION, "Het teveel gaat niet meer naar $savings")
        } else FlowAccount(FlowRole.MAIN, main.name, main.amount, FlowState.OK, "Genoeg voor de komende maand" + when {
            settings.mainMax.signum() == 0 -> ""
            sinceLastMove == null && main.amount > settings.mainMax -> ". Alles boven ${euro(settings.mainMax)} kan naar $savings"
            else -> ". Meer dan ${euro(settings.mainMax)} gaat naar $savings"
        })

        // Het spaargeld.
        accounts += FlowAccount(FlowRole.SAVINGS, if (reserves.size == 1) savings else "Spaargeld", saved, if (reserves.isEmpty()) FlowState.UNKNOWN else FlowState.OK,
            if (reserves.isEmpty()) "Nog geen spaarrekening gekozen" else if (daily != null && settings.daily.signum() > 0) "Elke dag ${euro(settings.daily)} naar ${daily.name}" else "Hier gaat alles heen wat niet nodig is")

        // De rekening om mee te betalen.
        if (daily == null) accounts += FlowAccount(FlowRole.DAILY, "Dagelijkse betalingen", ZERO, FlowState.UNKNOWN, "Nog niet gekoppeld")
        else {
            val drops = books.transactions.filter { it.accountId == daily.accountId && settings.daily.signum() > 0 && it.amount.compareTo(settings.daily) == 0 && it.booked > today.minusDays(60) }
            val last = drops.maxOfOrNull { it.booked }?.takeIf { drops.size >= 3 }
            val under = settings.dailyBuffer - daily.amount
            accounts += if (daily.balance == null) FlowAccount(FlowRole.DAILY, daily.name, ZERO, FlowState.UNKNOWN, "Geen stand bekend")
            else if (daily.amount < settings.dailyAlarm) {
                actions += Action("daily-low", "Maak ${euro(up(under))} over van $savings naar ${daily.name}", "Er staat nog ${euro(daily.amount)}. Daarna zitten jullie weer op de buffer van ${euro(settings.dailyBuffer)}.")
                FlowAccount(FlowRole.DAILY, daily.name, daily.amount, FlowState.ACTION, "Onder de grens van ${euro(settings.dailyAlarm)}")
            } else if (last != null && last < today.minusDays(4)) {
                actions += Action("daily-stopped", "Kijk of de dagelijkse overboeking naar ${daily.name} nog werkt", "De laatste ${euro(settings.daily)} kwam op ${short(last)} binnen.")
                FlowAccount(FlowRole.DAILY, daily.name, daily.amount, FlowState.ACTION, "Sinds ${short(last)} komt er niets meer bij")
            } else if (under > settings.dailyBuffer.divide(BigDecimal(10), 2, RoundingMode.HALF_UP)) {
                // Zo is te zien wat het inhalen per dag kost.
                val perDay = settings.daily - under.divide(BigDecimal(30), 0, RoundingMode.UP)
                FlowAccount(FlowRole.DAILY, daily.name, daily.amount, FlowState.WATCH, "${euro(under)} onder de buffer." +
                    if (perDay.signum() > 0) " Met ${euro(perDay)} per dag is dat in een maand ingehaald" else " Inhalen duurt langer dan een maand")
            } else FlowAccount(FlowRole.DAILY, daily.name, daily.amount, FlowState.OK,
                if (under.signum() > 0) "Op de buffer van ongeveer ${euro(settings.dailyBuffer)}" else "${euro(-under)} boven de buffer van ${euro(settings.dailyBuffer)}")
        }
        return Flow(accounts, actions)
    }

    /**
     * De laagste stand van de komende dertig dagen, met de dag erbij. Wat vorige maand en de maand ervoor rond dezelfde
     * dag voor ongeveer hetzelfde bedrag kwam of ging, komt weer. Inkomen dat te laat is telt niet mee: dan is juist
     * de vraag of er genoeg staat als het wegblijft.
     */
    internal fun lowest(rows: List<Txn>, all: List<Txn>, internal: (Txn) -> Boolean, balance: BigDecimal, max: BigDecimal, today: LocalDate): Pair<LocalDate, BigDecimal> {
        val expected = recurring(rows, all, internal, today).filter { it.second <= today.plusDays(LOOK_AHEAD) }.map { (t, on) -> on to t.amount }.sortedWith(compareBy({ it.first }, { it.second }))
        var running = balance
        var low = today to balance
        expected.forEach { (on, amount) ->
            running += amount
            if (running < low.second) low = on to running
            if (max.signum() > 0 && running > max) running = max
        }
        return low
    }

    /** Wat elke maand terugkomt, met de eerstvolgende dag waarop het te verwachten is. */
    internal fun recurring(rows: List<Txn>, all: List<Txn>, internal: (Txn) -> Boolean, today: LocalDate): List<Pair<Txn, LocalDate>> {
        fun like(a: Txn, b: Txn) = a.merchantKey == b.merchantKey && a.amount.signum() == b.amount.signum() &&
            (a.amount - b.amount).abs() <= a.amount.abs() * BigDecimal("0.2")
        fun near(t: Txn, on: LocalDate) = t.booked >= on.minusDays(6) && t.booked <= on.plusDays(6)
        val recent = rows.filter { it.booked > today.minusMonths(1).minusDays(6) && !internal(it) }
        // Waar je vaak komt (de supermarkt) is geen vaste betaling.
        val often = recent.filter { it.booked <= today }.groupBy { it.merchantKey to it.amount.signum() }.filterValues { it.size > 8 }.keys
        val seen = mutableSetOf<String>()
        return recent.sortedBy { it.booked }.mapNotNull { t ->
            val next = t.booked.plusMonths(1)
            if ((t.merchantKey to t.amount.signum()) in often) return@mapNotNull null
            if (all.none { like(t, it) && near(it, t.booked.minusMonths(1)) }) return@mapNotNull null
            val arrived = rows.firstOrNull { it.id !in seen && like(t, it) && near(it, next) }
            if (arrived != null) { seen += arrived.id; return@mapNotNull null }
            if (next > today) t to next else if (t.amount.signum() < 0) t to today.plusDays(1) else null
        }
    }

    fun schedule(books: Books, settings: PlanSettings, months: List<ForecastMonth>, total: BigDecimal, today: LocalDate): Schedule? {
        val now = YearMonth.from(today)
        if (books.budgetFor(now.year, settings.budgetId)?.takeIf { it.year == now.year }?.lines.isNullOrEmpty()) return null
        val reports = (1..now.monthValue).map { Planner.report(books, settings, YearMonth.of(now.year, it)) }
        val current = reports.last()
        val start = total - current.year
        var plan = start + current.yearBudget
        val first = months.first()
        val ahead = current.year + first.income - first.expenses - current.yearBudget
        val points = reports.dropLast(1).map { YearPoint(it.month.toString(), start + it.yearBudget, start + it.year, null) } +
            months.filter { YearMonth.parse(it.month).year == now.year }.mapIndexed { i, m ->
                val month = YearMonth.parse(m.month)
                if (i > 0) plan += books.budgetFor(month.year, settings.budgetId)?.let { books.planned(it, month) }.orEmpty().map { (id, v) ->
                    when (books.kindOf(id)) { Knowledge.INCOME -> v; Knowledge.EXPENSE -> -v; else -> ZERO } }.total()
                plan += m.extras
                YearPoint(m.month, plan, null, m.total)
            }
        return Schedule(ahead, start, points)
    }

    /** Posten die in een maand veel groter zijn dan gemiddeld, en eenmalige dingen buiten het budget. */
    fun upcoming(books: Books, settings: PlanSettings, extras: List<Extra>, months: List<ForecastMonth>, today: LocalDate): List<Upcoming> = months.flatMapIndexed { offset, m ->
        val month = YearMonth.parse(m.month)
        val budget = books.budgetFor(month.year, settings.budgetId)
        val average = budget?.lines.orEmpty().associate { it.postId to it.months.total().divide(BigDecimal(12), 2, RoundingMode.HALF_UP) }
        val done = if (offset > 0) emptyMap() else books.transactions.filter { it.postId != null && YearMonth.from(it.booked) == month }.groupBy { it.postId }.mapValues { (_, l) -> l.map { it.net }.total() }
        val fromBudget = budget?.let { books.planned(it, month) }.orEmpty().filter { (id, amount) -> amount >= LARGE && amount > average.getValue(id) * BigDecimal("1.5") }.mapNotNull { (id, amount) ->
            val sign = when (books.kindOf(id)) { Knowledge.INCOME -> BigDecimal.ONE; Knowledge.EXPENSE -> -BigDecimal.ONE; else -> return@mapNotNull null }
            val post = books.post.getValue(id)
            val category = books.categories.firstOrNull { it.id == post.categoryId }?.name ?: post.name
            val left = amount - (done[id] ?: ZERO) * sign
            Upcoming(m.month, if (post.type == Post.OTHER) category else post.name, left * sign).takeIf { left >= LARGE }
        }
        fromBudget + extras.filter { it.every != 1 && it.amount.abs() >= LARGE && it.inMonth(month) && (offset > 0 || it.day > today.dayOfMonth) }.map { Upcoming(m.month, it.name, it.amount) }
    }
}
