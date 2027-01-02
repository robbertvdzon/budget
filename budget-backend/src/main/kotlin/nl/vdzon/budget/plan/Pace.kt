package nl.vdzon.budget.plan

import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.Post
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.YearMonth

/**
 * Hoeveel er in de lopende maand tot en met vandaag uitgegeven mag zijn. `expectedBy` in store.ts rekent hetzelfde.
 *
 * - Wisselende uitgaven: naar de dagen van de maand.
 * - Vaste lasten: wat er de vorige keer op deze dag van de maand al was afgeschreven. Eerder afgeschreven is niet te veel.
 * - Iets groots dat niet elke maand komt: vanaf de vijftiende, of zodra het is betaald.
 */
object Pace {
    private const val LARGE_DAY = 15
    private val LARGE = BigDecimal(500)
    private val ZERO = BigDecimal.ZERO
    private fun Iterable<BigDecimal>.total() = fold(ZERO, BigDecimal::add)

    /** Terugkerende en eenmalige posten samen minstens zo groot als Overig. */
    fun fixed(books: Books, year: Int, chosen: Long, categoryId: Long): Boolean {
        val lines = books.budgetFor(year, chosen)?.lines.orEmpty().filter { books.post[it.postId]?.categoryId == categoryId }
        val (other, own) = lines.partition { books.post.getValue(it.postId).type == Post.OTHER }.let { (a, b) -> a.flatMap { it.months }.total() to b.flatMap { it.months }.total() }
        return own.signum() > 0 && own >= other
    }

    /** [planned] is wat het budget in [month] per post reserveert. */
    fun expected(books: Books, chosen: Long, month: YearMonth, today: LocalDate, categoryId: Long, planned: Map<Long, BigDecimal>): BigDecimal {
        val posts = planned.filterKeys { books.post[it]?.categoryId == categoryId }
        val budget = posts.values.total()
        if (month != YearMonth.from(today) || today.dayOfMonth == month.lengthOfMonth()) return budget
        val spent = books.transactions.filter { it.postId != null && YearMonth.from(it.booked) == month && books.post[it.postId]?.categoryId == categoryId && it.booked <= today }
            .groupBy { it.postId!! }.mapValues { (_, l) -> -l.map { it.net }.total() }
        val average = books.budgetFor(month.year, chosen)?.lines.orEmpty().associate { it.postId to it.months.total().divide(BigDecimal(12), 6, RoundingMode.HALF_UP) }
        val fixed = fixed(books, month.year, chosen, categoryId)
        val due = posts.map { (id, amount) ->
            val earlier = if (fixed) share(books, id, month, today.dayOfMonth) else null
            when {
                earlier != null -> amount * earlier
                fixed || (amount >= LARGE && amount > (average[id] ?: ZERO) * BigDecimal("1.5")) ->
                    if (today.dayOfMonth >= LARGE_DAY) amount else (spent[id] ?: ZERO).max(ZERO).min(amount)
                else -> (amount * BigDecimal(today.dayOfMonth)).divide(BigDecimal(month.lengthOfMonth()), 2, RoundingMode.HALF_UP)
            }
        }.total()
        return (if (fixed) due.max(spent.values.total()) else due).min(budget).setScale(2, RoundingMode.HALF_UP)
    }

    /** Welk deel er de vorige keer op [day] al af was; `null` als de post nog nooit is betaald. */
    private fun share(books: Books, postId: Long, month: YearMonth, day: Int): BigDecimal? {
        val before = books.transactions.filter { it.postId == postId && YearMonth.from(it.booked) < month }.groupBy { YearMonth.from(it.booked) }
        val last = before.entries.filter { (_, l) -> l.map { it.net }.total().signum() < 0 }.maxByOrNull { it.key }?.value ?: return null
        return last.filter { it.booked.dayOfMonth <= day }.map { it.net }.total().divide(last.map { it.net }.total(), 6, RoundingMode.HALF_UP).max(ZERO).min(BigDecimal.ONE)
    }
}
