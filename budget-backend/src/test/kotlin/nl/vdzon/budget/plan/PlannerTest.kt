package nl.vdzon.budget.plan

import nl.vdzon.budget.ledger.Budget
import nl.vdzon.budget.ledger.BudgetLine
import nl.vdzon.budget.ledger.Category
import nl.vdzon.budget.ledger.Post
import nl.vdzon.budget.ledger.Txn
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth

class PlannerTest {
    private val today = LocalDate.of(2027, 1, 10)
    private val categories = listOf(Category(1, "Salaris", "", "", "INCOME", 1, ""), Category(2, "Wonen", "", "", "EXPENSE", 2, ""), Category(3, "Sparen", "", "", "EXCLUDED", 3, ""))
    private val posts = listOf(Post(11, 1, "Loon"), Post(12, 1, "Opdrachten"), Post(21, 2, "Huur"), Post(22, 2, "Dak", type = Post.ONCE), Post(31, 3, "Spaarpot"))
    private fun flat(post: Long, amount: Int) = BudgetLine(post, List(12) { BigDecimal(amount) })
    private val budget = Budget(1, "Plan", 2027, true, null, 1, listOf(flat(11, 3000), flat(12, 500), flat(21, 3600),
        BudgetLine(22, List(12) { BigDecimal(if (it == 1) 2000 else 0) }), flat(31, 400)))
    private fun txn(post: Long?, amount: Int, date: LocalDate = today, description: String = "") =
        Txn("$post$amount$date", 1, "a", date, BigDecimal(amount), "", "", description, "", "", "", "", null, post, "RULE", null)
    private fun books(vararg rows: Txn) = Books(emptyList(), categories, posts, listOf(budget), rows.toList())
    private fun place(kind: PlaceKind, amount: Int, name: String = kind.name, rate: String? = null, limit: Int? = null, until: LocalDate? = null, after: String? = null) =
        Place(0, null, name, kind, BigDecimal(amount), today, rate?.toBigDecimal(), limit?.toBigDecimal(), until, after?.toBigDecimal(), null)
    private fun same(expected: Int, actual: BigDecimal) = assertEquals(0, BigDecimal(expected).compareTo(actual)) { "verwacht $expected, was $actual" }
    private fun invoice(amount: Int, on: LocalDate?) = ExpectedInvoice("1", "Klant", today, BigDecimal(amount), false, on)

    @Test
    fun `de lopende maand telt alleen wat nog moet komen en de rest het hele budget`() {
        val f = Planner.forecast(books(txn(21, -1000), txn(11, 3000)), PlanSettings(), listOf(place(PlaceKind.PAY, 5000)), emptyList(), null, today)
        same(500, f.months[0].income); same(2600, f.months[0].expenses); same(2900, f.months[0].pay)
        // Februari heeft het dak; sparen telt niet als uitgave.
        same(5600, f.months[1].expenses); same(3500, f.months[1].income)
        assertEquals(12, f.months.size)
    }

    @Test
    fun `eenmalige en gestopte posten komen het jaar erna niet terug`() {
        val f = Planner.forecast(books(), PlanSettings(), emptyList(), emptyList(), null, LocalDate.of(2027, 6, 1))
        same(3600, f.months.first { it.month == "2028-02" }.expenses)
        val stopped = Books(emptyList(), categories, posts.map { if (it.id == 21L) it.copy(end = "2027-03") else it }, listOf(budget), emptyList())
        same(0, Planner.forecast(stopped, PlanSettings(), emptyList(), emptyList(), null, today).months[3].expenses)
    }

    @Test
    fun `het laagste punt gaat over de betaalrekeningen samen en spaargeld en beleggingen tellen niet mee`() {
        val f = Planner.forecast(books(), PlanSettings(), listOf(place(PlaceKind.PAY, 15000), place(PlaceKind.PAY, 5000), place(PlaceKind.RESERVE, 20000), place(PlaceKind.INVEST, 90000)), emptyList(), null, today)
        // Elke maand 100 tekort en in februari 2000 extra: 3200 in een jaar.
        same(16800, f.lowest); assertEquals("2027-12", f.lowestMonth); same(15000, f.minimum); same(1800, f.free)
        // Komt er alleen maar geld bij, dan is de stand van nu het laagste punt.
        val up = Planner.forecast(books(), PlanSettings(), listOf(place(PlaceKind.PAY, 14000)), listOf(Extra(1, "Erbij", BigDecimal(5000), 1, "2027-01", "", 20)), null, today)
        same(14000, up.lowest); assertEquals(null, up.lowestMonth); same(-1000, up.free); assertEquals("WARN", up.tips.first().level)
    }

    @Test
    fun `extra's vallen in hun eigen maanden en de lopende maand alleen als de dag nog komt`() {
        val extras = listOf(Extra(1, "Pensioen", BigDecimal(-1000), 1, "2026-01", "", 5), Extra(2, "Zomer", BigDecimal(-800), 1, "2027-07", "2027-08"),
            Extra(3, "Bonus", BigDecimal(300), 0, "2027-03"), Extra(4, "Kwartaal", BigDecimal(-50), 3, "2026-11"))
        val f = Planner.forecast(books(), PlanSettings(), emptyList(), extras, null, today)
        same(0, f.months[0].extras); same(-1050, f.months[1].extras); same(-700, f.months[2].extras); same(-1800, f.months[6].extras)
    }

    @Test
    fun `facturen gaan voor op de schatting`() {
        val settings = PlanSettings(invoicePostId = 12)
        fun run(list: List<ExpectedInvoice>?) = Planner.forecast(books(), settings, emptyList(), emptyList(), list, today).months
        val sent = run(listOf(invoice(200, LocalDate.of(2027, 2, 3)), invoice(100, LocalDate.of(2027, 4, 3)), invoice(900, LocalDate.of(2027, 5, 3)), invoice(700, null)))
        same(200, sent[1].invoices); assertFalse(sent[1].invoicesEstimated)
        // Zonder factuur, of ver weg met pas een deel, geldt het budget.
        same(500, sent[2].invoices); assertTrue(sent[2].invoicesEstimated)
        same(500, sent[3].invoices); same(900, sent[4].invoices)
        same(500, run(null)[1].invoices)
    }

    @Test
    fun `tekort op de betaalrekening vraagt om een overboeking en te veel levert een spaartip op`() {
        val saving = place(PlaceKind.RESERVE, 19500, "Spaar", "4", 20000, LocalDate.of(2027, 2, 15), "2.75")
        val settings = PlanSettings(minimum = BigDecimal(2500))
        val low = Planner.forecast(books(), settings, listOf(place(PlaceKind.PAY, 3000), saving), emptyList(), null, today).tips
        // December eindigt op 3000 - 3200 = -200; tot 2500 is dat 2700. Februari zakt er al onder.
        assertTrue(low.first().level == "WARN" && low.first().title.contains("2.700") && low.first().text.contains("Eind februari") && low.first().text.contains("Spaar")) { low.toString() }
        assertTrue(low.any { it.title.contains("verandert na 15 februari 2027") })
        val high = Planner.forecast(books(), settings, listOf(place(PlaceKind.PAY, 10000), saving), emptyList(), null, today).tips
        assertTrue(high.any { it.title.contains("4.300 missen") && it.text.contains("eerste €\u00a0500") }) { high.toString() }
        // Pas later in het jaar te weinig: wel melden, nog geen haast.
        val later = Planner.forecast(books(), settings, listOf(place(PlaceKind.PAY, 5000)), emptyList(), null, today).tips.first()
        assertTrue(later.level == "INFO" && later.title.contains("700 bij")) { later.toString() }
    }

    @Test
    fun `rente kent een grens en een einddatum`() {
        val p = place(PlaceKind.RESERVE, 30000, "Spaar", "4", 20000, LocalDate.of(2027, 2, 28), "2")
        same(1000, p.yearly(today)!!); same(600, p.yearly(LocalDate.of(2027, 3, 1))!!)
        same(4, p.rateFor(BigDecimal.ZERO, today)!!); same(2, p.rateFor(BigDecimal(20000), today)!!)
    }

    @Test
    fun `openstaande facturen rekenen met het betaalgedrag van de klant`() {
        fun inv(n: String, customer: String, due: LocalDate, status: String, paid: LocalDate? = null) = Invoice(n, customer, due.minusDays(30), due, BigDecimal(100), BigDecimal(121), status, paid)
        val list = listOf(inv("2026-1", "Traag", LocalDate.of(2026, 11, 1), "PAID", LocalDate.of(2026, 11, 21)), inv("2027-1", "Traag", LocalDate.of(2027, 1, 20), "OPEN"),
            inv("2027-2", "Vlot", LocalDate.of(2027, 1, 5), "OVERDUE"), inv("2027-3", "Vlot", LocalDate.of(2026, 10, 1), "OVERDUE"),
            inv("2027-4", "Vlot", LocalDate.of(2027, 1, 9), "OVERDUE"), inv("2027-5", "Vlot", LocalDate.of(2027, 1, 20), "CREDITED"))
        val result = InvoiceOutlook.expected(list, listOf(txn(null, 121, today, "factuur 2027-4 bedankt"), txn(null, 121, today, "factuur 2027-10")), today).associateBy { it.number }
        assertEquals(setOf("2027-1", "2027-2", "2027-3"), result.keys)
        assertEquals(LocalDate.of(2027, 2, 9), result.getValue("2027-1").expectedOn)
        assertEquals(LocalDate.of(2027, 1, 17), result.getValue("2027-2").expectedOn)
        assertEquals(null, result.getValue("2027-3").expectedOn)
        same(100, result.getValue("2027-1").amount)
    }

    @Test
    fun `het maandverslag telt ook wat nog niet is ingedeeld`() {
        val r = Planner.report(books(txn(21, -3700), txn(11, 3000), txn(null, -50), txn(31, -400)), PlanSettings(), YearMonth.of(2027, 1))
        same(3000, r.income); same(3750, r.expenses); same(3600, r.expensesBudget); assertEquals(1, r.open); same(50, r.openAmount)
        same(-750, r.year); same(-100, r.yearBudget)
    }

    @Test
    fun `op de vaste rekening blijft genoeg voor het hele jaar en de rest gaat één keer naar het spaargeld`() {
        val main = place(PlaceKind.PAY, 12500, "Vast").copy(accountId = "vast")
        val settings = PlanSettings(minimum = BigDecimal(2500), mainAccount = "vast", mainBuffer = BigDecimal(1000), mainDaily = BigDecimal(50))
        val places = listOf(main, place(PlaceKind.PAY, 300), place(PlaceKind.RESERVE, 2000, "Spaar", "3"))
        val extras = listOf(Extra(1, "Auto", BigDecimal(-900), 0, "2027-04", "", 5))
        fun run(balance: Int = 12500, day: LocalDate = today) = Planner.forecast(books(), settings, listOf(main.copy(balance = BigDecimal(balance))) + places.drop(1), extras, null, day)
        val f = run(); val plan = f.main!!
        // Elf maanden 100 tekort, het dak en de auto, en dan december zelf (3600) voordat het salaris er is: 1100 + 2000 + 900 + 3600 + 1000 buffer.
        same(8600, plan.needed); same(3900, plan.transfer); same(5900, plan.savings)
        val m = plan.months
        same(1050, m[0].daily); same(2550, m[0].automatic); same(8600, m[0].start); same(5000, m[0].lowest)
        same(8500, m[1].start); assertEquals(listOf("Dak"), m[1].large.map { it.name }); assertEquals(listOf("Auto"), m[3].large.map { it.name })
        same(1000, m.last().lowest); assertEquals("2027-12", m.last().month)
        // De komende maanden is er zonder bijstorten steeds minstens de buffer.
        assertTrue(m.all { it.lowest >= BigDecimal(1000) })
        // Het minimum gaat over de betaalrekeningen en het spaargeld samen.
        same(14800 - 1200 - 2000 - 900, f.lowest); same(8200, f.free)
        assertTrue(f.tips[0].title.contains("één keer") && f.tips[0].title.contains("3.900") && f.tips[0].title.contains("naar Spaar")) { f.tips.toString() }
        // Een klein verschil vangt de buffer op; pas als die voor meer dan de helft op gaat is het een waarschuwing.
        assertTrue(run(8200).tips.none { it.title.contains("Vast") }); assertTrue(run(9500).tips.none { it.title.contains("Vast") })
        val short = run(7950); same(-700, short.main!!.transfer); assertEquals("WARN", short.tips.first().level)
        // In de loop van het jaar blijft december het einde; in december zelf gaat het over het jaar erna.
        assertEquals(3, run(day = LocalDate.of(2027, 10, 5)).main!!.months.size); assertEquals(12, run(day = LocalDate.of(2027, 12, 5)).main!!.months.size)
        assertEquals(null, Planner.forecast(books(), PlanSettings(), places, emptyList(), null, today).main)
    }
}
