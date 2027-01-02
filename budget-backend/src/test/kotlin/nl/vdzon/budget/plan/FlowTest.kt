package nl.vdzon.budget.plan

import nl.vdzon.budget.ledger.Account
import nl.vdzon.budget.ledger.Budget
import nl.vdzon.budget.ledger.BudgetLine
import nl.vdzon.budget.ledger.Category
import nl.vdzon.budget.ledger.Post
import nl.vdzon.budget.ledger.Txn
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.LocalDate

class FlowTest {
    private val today = LocalDate.of(2027, 3, 10)
    private val categories = listOf(Category(1, "Salaris", "", "", "INCOME", 1, ""), Category(2, "Wonen", "", "", "EXPENSE", 2, ""))
    private val posts = listOf(Post(11, 1, "Loon"), Post(21, 2, "Huur"), Post(22, 2, "Dak"), Post(12, 1, "Teruggave"))
    private fun flat(post: Long, amount: Int) = BudgetLine(post, List(12) { BigDecimal(amount) })
    private fun once(post: Long, month: Int, amount: Int) = BudgetLine(post, List(12) { BigDecimal(if (it == month - 1) amount else 0) })
    private val budget = Budget(1, "Plan", 2027, true, null, 1, listOf(flat(11, 3000), flat(21, 3100), once(22, 5, 2000), once(12, 6, 900)))
    private val accounts = listOf("vast" to true, "spaar" to true, "dag" to true, "zaak" to false).map { (id, on) -> Account(id, "IBAN $id", id, "", on, BigDecimal.ONE, null) }
    private var count = 0
    private fun txn(account: String, amount: Int, date: LocalDate, who: String = "X", iban: String = "", post: Long? = null) =
        Txn("t${count++}", 1, account, date, BigDecimal(amount), who, iban, "", who, who, "", "", null, post, "RULE", null)
    private fun books(rows: List<Txn> = emptyList()) = Books(accounts, categories, posts, listOf(budget), rows)
    private fun place(id: String, kind: PlaceKind, amount: Int, on: LocalDate = today) = Place(0, id, id.replaceFirstChar(Char::uppercase), kind, BigDecimal(amount), on, null, null, null, null, null)
    private fun places(main: Int = 7000, saved: Int = 28000, daily: Int = 2100) = listOf(place("vast", PlaceKind.PAY, main), place("spaar", PlaceKind.RESERVE, saved), place("dag", PlaceKind.PAY, daily))
    private val settings = PlanSettings(minimum = BigDecimal(15000), mainAccount = "vast", dailyAccount = "dag")
    private fun same(expected: Int, actual: BigDecimal) = assertEquals(0, BigDecimal(expected).compareTo(actual)) { "verwacht $expected, was $actual" }
    private fun run(rows: List<Txn> = onPlan(), places: List<Place> = places(), day: LocalDate = today, expiring: List<Pair<String, LocalDate>> = emptyList()) =
        Planner.forecast(books(rows), settings, places, emptyList(), null, day, emptyList(), expiring)
    /** Januari en februari precies volgens het budget. */
    private fun onPlan(extra: Int = 0) = listOf(1, 2).flatMap { m -> listOf(txn("vast", 3000, LocalDate.of(2027, m, 25), "Baas", "", 11), txn("vast", -3100 - (if (m == 2) extra else 0), LocalDate.of(2027, m, 2), "Huis", "", 21)) }

    @Test
    fun `het schema vergelijkt dit jaar met het budget en telt alleen wat al anders ging`() {
        val f = run()
        same(0, f.schedule!!.ahead); assertEquals(PlanStatus.ON_TRACK, f.status) { f.actions.toString() }
        val p = f.schedule!!.points
        // Nu 37.100 en sinds januari 200 eraf: 37.300 op 1 januari.
        same(37300, f.schedule!!.start); assertEquals(12, p.size)
        same(37200, p[0].actual!!); same(37200, p[0].plan); same(37100, p[1].actual!!); same(37000, p[2].expected!!); same(37000, p[2].plan)
        same(34800, p[4].plan); same(37300 - 1200 - 2000 + 900, p[11].plan); same(37300 - 1200 - 2000 + 900, p[11].expected!!)
        val behind = run(onPlan(900))
        same(-900, behind.schedule!!.ahead); assertEquals(PlanStatus.BEHIND, behind.status); assertTrue(behind.actions.isEmpty())
        assertEquals(PlanStatus.ON_TRACK, run(onPlan(400)).status)
    }

    @Test
    fun `geld verschuiven tussen eigen rekeningen verandert niets aan het schema`() {
        val moved = onPlan() + listOf(txn("vast", -4000, today, "Wij", "IBAN spaar"), txn("spaar", 4000, today, "Wij", "IBAN vast"))
        val f = run(moved.map { if (it.merchantKey == "Wij") it.copy(postId = 99) else it }, places(1000, 34000))
        same(0, f.schedule!!.ahead); same(37300, f.schedule!!.start)
    }

    @Test
    fun `onder de grens op de dagelijkse rekening is er iets te doen en onder de buffer alleen op te letten`() {
        val low = run(places = places(daily = 840))
        assertEquals(PlanStatus.ACTION, low.status); assertEquals("daily-low", low.actions.single().key)
        assertTrue(low.actions.single().title.contains("1.200 over van Spaar naar Dag")) { low.actions.toString() }
        val watch = run(places = places(daily = 1400)); val account = watch.flow!!.accounts.last()
        assertEquals(FlowState.WATCH, account.state); assertTrue(account.note.contains("600 onder") && account.note.contains("105 per dag")) { account.note }
        assertTrue(watch.actions.isEmpty())
        assertEquals(FlowState.OK, run(places = places(daily = 1850)).flow!!.accounts.last().state)
    }

    @Test
    fun `blijft het salaris uit dan waarschuwt de vaste rekening voor de dag dat het misgaat`() {
        // Het is 2 april: het salaris van 25 maart is er niet, en de huur van 5 april komt eraan.
        val day = LocalDate.of(2027, 4, 2)
        fun rows(paid: Boolean) = listOf(1, 2, 3).flatMap { m -> listOfNotNull(txn("vast", 3000, LocalDate.of(2027, m, 25), "Baas").takeIf { m < 3 || paid }, txn("vast", -3100, LocalDate.of(2027, m, 5), "Huis")) }
        fun main(paid: Boolean, balance: Int) = FlowPlanner.flow(books(rows(paid)), settings, places(balance), day)!!
        val late = main(false, 3000)
        assertEquals("main-low", late.actions.single().key)
        assertTrue(late.actions.single().title.contains("vóór 5 april") && late.actions.single().title.contains("1.100")) { late.actions.toString() }
        assertTrue(main(true, 6000).actions.isEmpty()); assertTrue(main(false, 4000).actions.isEmpty())
        // Is de huur al afgeschreven, dan komt hij deze maand niet nog eens.
        val paid = FlowPlanner.flow(books(rows(true) + txn("vast", -3100, LocalDate.of(2027, 4, 1), "Huis")), settings, places(1000), day)!!
        assertTrue(paid.actions.isEmpty()) { paid.actions.toString() }
    }

    @Test
    fun `boodschappen zijn geen vaste betaling en het maximum telt mee`() {
        val shop = (0L..60L).map { txn("vast", -60, today.minusDays(it), "Winkel") }
        val low = FlowPlanner.lowest(shop, shop, { false }, BigDecimal(1000), BigDecimal.ZERO, today)
        same(1000, low.second)
        // Wat boven het maximum staat is weg voordat de grote betaling komt.
        val rows = listOf(1, 2).flatMap { listOf(txn("vast", 5000, LocalDate.of(2027, it, 20), "Baas"), txn("vast", -6000, LocalDate.of(2027, it, 28), "Groot")) }
        same(1000, FlowPlanner.lowest(rows, rows, { false }, BigDecimal(6000), BigDecimal(7000), today).second)
    }

    @Test
    fun `een overboeking die stopt valt op, maar pas als hij eerst liep`() {
        fun drops(last: LocalDate) = (0L..5L).map { txn("dag", 125, last.minusDays(it), "Wij", "IBAN spaar") }
        assertTrue(run(onPlan() + drops(today.minusDays(3))).actions.isEmpty())
        assertEquals("daily-stopped", run(onPlan() + drops(today.minusDays(6))).actions.single().key)
        assertTrue(run(places = places(main = 20000)).actions.isEmpty())
        val swept = onPlan() + txn("vast", -500, today.minusDays(20), "Wij", "IBAN spaar").copy(postId = 99)
        assertEquals("main-sweep", run(swept, places(main = 20000)).actions.single().key)
        // Vandaag pas binnengekomen: dan krijgt de bank de tijd.
        assertTrue(run(swept + txn("vast", 15000, today, "Iemand").copy(postId = 99), places(main = 20000)).actions.isEmpty())
    }

    @Test
    fun `een oude stand, een verlopen toestemming of te weinig geld samen vraagt om actie`() {
        val old = places().map { if (it.accountId == "dag") it.copy(balanceOn = today.minusDays(4)) else it }
        assertEquals("stale", run(places = old).actions.single().key)
        assertEquals("consent:Bank", run(expiring = listOf("Bank" to today.plusDays(10))).actions.single().key)
        assertTrue(run(expiring = listOf("Bank" to today.plusDays(20))).actions.isEmpty())
        val short = run(places = places(saved = 7000)).actions.single()
        // Nu 16.100, en in mei zakt het door het dak onder de 15.000.
        assertTrue(short.key == "minimum" && short.text.contains("Eind mei")) { short.toString() }
    }

    @Test
    fun `grote bedragen komen op de lijst en zonder budget voor dit jaar is het niet zeker`() {
        assertEquals(listOf("2027-05" to "Dak", "2027-06" to "Teruggave"), run().upcoming.filter { it.month < "2028" }.map { it.month to it.name })
        same(-2000, run().upcoming[0].amount)
        val other = Books(accounts, categories, posts, listOf(budget.copy(year = 2026)), emptyList())
        assertEquals(PlanStatus.UNKNOWN, Planner.forecast(other, settings, places(), emptyList(), null, today).status)
    }

    @Test
    fun `de mail zet de conclusie in het onderwerp en laat de gekozen uitgaven zien`() {
        val f = run(onPlan(900))
        val report = Planner.report(books(onPlan(900)), settings, java.time.YearMonth.of(2027, 2))
        val rows = listOf(WatchedRow(ReportRow("Kleding", "", false, BigDecimal(250), BigDecimal(310)), BigDecimal(500), BigDecimal(430)))
        val mail = MonthlyMail.render(MailData(report, f, today, today, "https://app", rows))
        assertEquals("Februari slechter dan budget, achter op schema, niets te doen", mail.subject)
        assertTrue(mail.html.contains("Kleding") && mail.html.contains("€\u00a060 te veel") && mail.html.contains("€\u00a0310 van €\u00a0250") && mail.html.contains("Sinds januari €\u00a070 minder dan budget")) { mail.html }
        assertTrue(mail.html.contains("€\u00a0900 meer uitgegeven dan begroot") && mail.html.contains("€\u00a0900 achter op het plan") && mail.html.contains("Op beide rekeningen blijft"))
        assertTrue(mail.html.contains("Alle categorieën") && mail.html.contains("Alles samen") && mail.html.contains("€\u00a04.000 van €\u00a03.100") && !mail.html.contains("Onze rekeningen"))
        // De grafieken zitten in de mail zelf; het voorbeeld in de app heeft ze in de pagina.
        assertEquals(setOf("verloop-main", "verloop-daily"), mail.images.keys)
        mail.images.forEach { (name, png) -> assertTrue(mail.html.contains("cid:$name")); assertEquals(1120, javax.imageio.ImageIO.read(png.inputStream()).width) }
        System.getenv("MAIL_SAMPLE")?.let { java.io.File(it).writeText(mail.standalone()) }
        assertTrue(!mail.standalone().contains("cid:") && mail.text.contains("laagste stand"))
        // Eerst waar ze op kunnen sturen, dan het verloop, wat eraan komt, alle categorieën en als laatste de facturen.
        fun bill(number: String, customer: String, due: LocalDate, amount: Int) = ExpectedInvoice(number, customer, due, BigDecimal(amount), due < today, null)
        val bills = listOf(bill("F3", "Klant & Co", today.plusDays(9), 300), bill("F2", "Klant B", today.minusDays(1), 200), bill("F1", "Klant A", today.minusDays(12), 100))
        val full = MonthlyMail.render(MailData(report, f.copy(invoices = bills), today, today, "https://app", rows))
        val order = listOf("Waar jullie zelf op kunnen sturen", "cid:verloop-", "Komt eraan", "Alle categorieën", "Facturen die te laat zijn", "Klant A", "F1 · 12 dagen te laat", "F2 · 1 dag te laat", "€\u00a0300", "Facturen die nog open staan", "Klant &amp; Co").map(full.html::indexOf)
        assertTrue(order.all { it > 0 } && order == order.sorted()) { order.toString() }
        assertTrue(full.text.contains("Klant & Co F3: €\u00a0300, betalen voor") && !mail.html.contains("Facturen die"))
        val failed = MonthlyMail.render(MailData(report, f.copy(warnings = listOf("${MonthlyMail.NO_INVOICES}; dit inkomen komt nu uit het budget.")), today, today, "https://app", rows))
        assertTrue(failed.html.contains("dus hier staat niet wat er nog open is"))
        System.getenv("MAIL_SAMPLE")?.let { java.io.File("$it.facturen.html").writeText(full.standalone()) }
        val urgent = MonthlyMail.urgent(run(places = places(daily = 840)).actions, "https://app")
        assertTrue(urgent.subject.startsWith("Actie: Maak")) { urgent.subject }
    }

    @Test
    fun `halverwege de maand telt wat er tot vandaag uitgegeven mag zijn`() {
        val cats = categories + listOf(Category(3, "Eten", "", "", "EXPENSE", 3, ""), Category(4, "Reis", "", "", "EXPENSE", 4, ""))
        val all = posts + listOf(Post(31, 3, "Overig", type = Post.OTHER), Post(41, 4, "Overig", type = Post.OTHER), Post(23, 2, "Nieuw"))
        val plan = budget.copy(lines = budget.lines + listOf(flat(31, 620), once(41, 3, 2400), flat(23, 50)))
        fun row(name: String, day: Int, vararg extra: Txn) = Planner.report(Books(accounts, cats, all, listOf(plan), onPlan() + extra), settings, java.time.YearMonth.of(2027, 3), LocalDate.of(2027, 3, day)).rows.first { it.name == name }
        same(40, row("Eten", 2).expected); same(620, row("Eten", 31).expected)
        // De huur ging vorige maand op de 2e af; een post zonder verleden telt vanaf de 15e.
        same(0, row("Wonen", 1).expected); same(3100, row("Wonen", 2).expected); same(3150, row("Wonen", 15).expected); assertTrue(row("Wonen", 1).fixed)
        // Een dag te vroeg afgeschreven is niet te veel.
        same(3100, row("Wonen", 1, txn("vast", -3100, LocalDate.of(2027, 3, 1), "Huis", "", 21)).expected)
        same(0, row("Reis", 14).expected); same(2400, row("Reis", 15).expected)
        same(800, row("Reis", 10, txn("vast", -800, LocalDate.of(2027, 3, 9), "Hotel", "", 41)).expected)
        val books = Books(accounts, cats, all, listOf(plan), onPlan() + listOf(txn("dag", -90, LocalDate.of(2027, 3, 2), "Winkel", "", 31), txn("vast", -3100, LocalDate.of(2027, 3, 2), "Huis", "", 21)))
        val report = Planner.report(books, settings, java.time.YearMonth.of(2027, 3), LocalDate.of(2027, 3, 2))
        val mail = MonthlyMail.render(MailData(report, run(day = LocalDate.of(2027, 3, 2)), today, LocalDate.of(2027, 3, 2), "https://app", listOf(WatchedRow(report.rows.first { it.name == "Eten" }, null, null))))
        assertTrue(mail.subject.startsWith("Maart tot nu toe slechter dan budget") || mail.subject.startsWith("Actie")) { mail.subject }
        assertTrue(mail.html.contains("€\u00a050 te veel") && mail.html.contains("€\u00a090 van €\u00a0620 · tot vandaag €\u00a040")) { mail.html }
        assertTrue(mail.html.contains("€\u00a050 meer uitgegeven dan normaal tot vandaag") && mail.html.contains("normaal nu €\u00a03.100 afgeschreven"))
        assertTrue(mail.html.contains("https://app/#/categorie/3?v=betalingen&amp;m=2027-03") && mail.html.contains("https://app/#/betalingen?m=2027-03"))
        System.getenv("MAIL_SAMPLE")?.let { java.io.File("$it.nu.html").writeText(mail.standalone()) }
    }

    @Test
    fun `de dagelijkse rekening waarschuwt op tijd als er meer uitgaat dan erbij komt`() {
        val spend = (1L..40L).map { txn("dag", -136, today.minusDays(it), "Winkel $it") } + (0L..39L).map { txn("dag", 125, today.minusDays(it), "Wij", "IBAN spaar") }
        val f = run(onPlan() + spend, places(daily = 1850))
        val o = f.outlook.last()
        same(1839, o.points[1].balance); assertEquals(today.plusMonths(4), o.points.last().date)
        val action = f.actions.single()
        // 1850 min 11 per dag: op dag 78 onder de 1000, na vier maanden 508; afgerond op honderd is dat 500 erbij.
        assertEquals("daily-ahead", action.key); assertTrue(!action.soon)
        assertTrue(action.title.contains("€\u00a0500 over van Spaar naar Dag") && action.text.contains("vóór 27 mei") && action.text.contains("€\u00a0136 per dag")) { action.toString() }
        assertTrue(run(onPlan() + spend, places(daily = 3000)).actions.isEmpty())
        // Een grote uitgave die eraan komt telt mee in het bedrag, en zonder genoeg spaargeld komt het van de vaste rekening.
        val trip = Books(accounts, categories + Category(3, "Wintersport", "", "", "EXPENSE", 3, ""), posts + Post(31, 3, "Overig", type = Post.OTHER), listOf(budget.copy(lines = budget.lines + once(31, 4, 9000))), onPlan())
        val now = Planner.forecast(trip, settings, places(main = 40000, saved = 4000, daily = 100), emptyList(), null, today).actions.first { it.key.startsWith("daily") }
        assertTrue(now.key == "daily-low" && now.title.contains("over van Vast naar Dag") && now.text.contains("ook voor Wintersport")) { now.toString() }
        // 100 + 36 dagen van 125 - 9000 = -4.400; met de grens van 1.000 is er 5.400 nodig.
        assertTrue(now.title.contains("€\u00a05.400")) { now.toString() }
        // Onder de grens van nu: één actie, niet twee over dezelfde rekening.
        assertEquals("daily-low", run(onPlan() + spend, places(daily = 900)).actions.single().key)
    }

    @Test
    fun `de vaste rekening volgt het budget, blijft onder het maximum en zakt bij een grote uitgave`() {
        val main = run(onPlan() + txn("vast", -3100, LocalDate.of(2027, 3, 2), "Huis", "", 21)).outlook.first()
        // De huur gaat op de 2e, het loon komt op de 25e en boven het maximum gaat eraf.
        fun on(month: Int, day: Int) = main.points.first { it.date == LocalDate.of(2027, month, day) }.balance
        same(7000, on(3, 25)); same(3900, on(4, 2)); same(6900, on(4, 25))
        // Het dak in mei zit alleen in het budget en komt rond de 20e.
        same(3800, on(5, 2)); same(1800, on(5, 20)); assertTrue(main.action == null)
        // Met minder erop is er in mei te weinig; dat kan wachten tot de maandmail.
        val short = run(places = places(main = 5000)).actions.single()
        assertTrue(short.key == "main-ahead" && !short.soon && short.title.contains("rond 17 mei")) { short.toString() }
        // Wat er nu te veel op staat, zou de grafiek onleesbaar maken.
        val full = run(places = places(main = 40000)).outlook.first()
        assertTrue(full.points.all { it.balance <= BigDecimal(7000) } && full.note.contains("Nu staat er €\u00a040.000")) { full.note }
    }
}
