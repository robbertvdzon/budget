package nl.vdzon.budget.plan

import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth

data class MailContent(val subject: String, val html: String, val text: String)
data class MailData(val report: MonthReport, val forecast: Forecast, val places: List<Place>, val expiring: List<Pair<String, LocalDate>>,
    val lastBooked: LocalDate?, val today: LocalDate, val appUrl: String, val test: Boolean = false, val sampleInvoices: Boolean = false)

/**
 * De maandmail: hoe ging het, wat moet er gebeuren en wat komt eraan. Mailprogramma's kennen weinig css;
 * daarom tabellen en stijlen per element. Rekeningnummers staan er bewust niet in.
 */
object MonthlyMail {
    private const val MUTED = "color:#5b6471;"
    private const val GOOD = "color:#08771a;"
    private const val BAD = "color:#b42a2b;"
    private fun esc(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    fun render(d: MailData): MailContent {
        val r = d.report
        val f = d.forecast
        val name = monthName(r.month)
        val result = r.income - r.expenses
        val over = r.expenses - r.expensesBudget
        val headline = if (r.expensesBudget.signum() == 0) "Jullie gaven ${euro(r.expenses)} uit." else
            "Jullie gaven ${euro(r.expenses)} uit: ${euro(over.abs())} ${if (over.signum() > 0) "meer" else "minder"} dan het budget."
        val tips = tips(d)
        // Zonder ingevuld budget is alles "erover"; dan zeggen die lijsten niets.
        val compare = r.expensesBudget.signum() != 0
        val worst = r.rows.filter { compare && !it.income && it.actual - it.budget >= BigDecimal(25) }.sortedByDescending { it.actual - it.budget }.take(6)
        val best = r.rows.filter { compare && !it.income && it.budget - it.actual >= BigDecimal(25) }.sortedByDescending { it.budget - it.actual }.take(4)
        val ahead = r.year - r.yearBudget

        val html = StringBuilder()
        fun section(title: String, body: () -> Unit) {
            html.append("<h2 style=\"font-size:18px;margin:28px 0 10px;color:#171a1f;\">${esc(title)}</h2>"); body()
        }
        fun table(head: List<String>, rows: List<List<String>>) {
            html.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;font-size:15px;\"><tr>")
            head.forEachIndexed { i, h -> html.append("<td style=\"padding:6px ${if (i == 0) "8px 6px 0" else "0 6px 8px"};font-size:13px;$MUTED;text-align:${if (i == 0) "left" else "right"};\">${esc(h)}</td>") }
            html.append("</tr>")
            rows.forEach { row ->
                html.append("<tr>")
                row.forEachIndexed { i, cell -> html.append("<td style=\"padding:8px ${if (i == 0) "8px 8px 0" else "0 8px 8px"};border-top:1px solid #e2e6ec;text-align:${if (i == 0) "left" else "right"};${if (i == 0) "" else "white-space:nowrap;"}\">$cell</td>") }
                html.append("</tr>")
            }
            html.append("</table>")
        }
        fun note(text: String) { html.append("<p style=\"margin:8px 0 0;font-size:14px;line-height:1.45;$MUTED\">${esc(text)}</p>") }
        fun p(text: String) { html.append("<p style=\"margin:0 0 8px;font-size:16px;line-height:1.5;\">${esc(text)}</p>") }

        html.append("<!DOCTYPE html><html lang=\"nl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Maandbericht</title></head>" +
            "<body style=\"margin:0;background:#f4f6f8;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td align=\"center\" style=\"padding:16px 8px;\">" +
            "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;background:#ffffff;border-radius:14px;\"><tr>" +
            "<td style=\"padding:24px 20px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#171a1f;\">")
        if (d.test) html.append("<p style=\"margin:0 0 16px;padding:8px 12px;background:#e4effc;border-radius:8px;font-size:14px;\">Dit is een testmail.</p>")
        html.append("<h1 style=\"font-size:24px;margin:0 0 10px;\">Jullie geld in $name ${r.month.year}</h1>")
        p(headline)

        section("Om te doen") {
            if (tips.isEmpty()) p("Niets. Alles staat goed.")
            tips.forEach { t ->
                html.append("<div style=\"margin:0 0 10px;padding:12px 14px;border-left:4px solid ${if (t.level == "WARN") "#e79a00" else "#1f6fd0"};background:#f4f6f8;\">" +
                    "<strong style=\"font-size:16px;\">${esc(t.title)}</strong><br><span style=\"font-size:15px;line-height:1.45;\">${esc(t.text)}</span></div>")
            }
        }
        section("Hoe ging $name?") {
            table(listOf("", "Budget", "Echt"), listOf(
                listOf("Binnengekomen", euro(r.incomeBudget), euro(r.income)), listOf("Uitgegeven", euro(r.expensesBudget), euro(r.expenses)),
                listOf("<strong>Over of tekort</strong>", euro(r.incomeBudget - r.expensesBudget), "<strong style=\"${if (result.signum() < 0) BAD else GOOD}\">${euro(result)}</strong>")))
            if (r.budget.isNotEmpty()) note("Vergeleken met ${r.budget}." + if (r.month.monthValue == 1 || !r.sameYear) "" else
                " Sinds januari: ${euro(r.year)}, volgens het budget ${euro(r.yearBudget)}. Dat is ${euro(ahead.abs())} ${if (ahead.signum() < 0) "achter op" else "voor op"} het plan.")
        }
        fun rows(list: List<ReportRow>, bad: Boolean) = table(listOf("", "Budget", "Echt", "Verschil"), list.map {
            listOf("${esc(it.icon)} ${esc(it.name)}", euro(it.budget), euro(it.actual), "<span style=\"${if (bad) BAD else GOOD}\">${if (bad) "+" else "−"}${euro((it.actual - it.budget).abs())}</span>") })
        if (worst.isNotEmpty()) section("Hier ging het over het budget") { rows(worst, true) }
        if (best.isNotEmpty()) section("Hier bleef geld over") { rows(best, false) }

        section("De komende maanden") {
            // Vier kolommen: meer past niet op een telefoon.
            table(listOf("", "Verschil", "Betaalrek.", "Met spaargeld"), f.months.take(6).map { m ->
                listOf(monthName(YearMonth.parse(m.month)) + if (m.invoicesEstimated) " *" else "", euro(m.net),
                    "<span style=\"${if (m.pay.signum() < 0) BAD else ""}\">${euro(m.pay)}</span>", euro(m.total)) })
            note("Stand aan het eind van de maand, als er niets wordt overgeboekt. In ${monthName(YearMonth.parse(f.months.first().month))} telt alleen wat nog moet komen.")
            if (f.months.take(6).any { it.invoicesEstimated }) note("* Nog geen factuur: het inkomen uit opdrachten is een schatting uit het budget.")
        }
        val lowestAt = f.lowestMonth?.let { "eind ${monthName(YearMonth.parse(it))} ${it.take(4)}" } ?: "nu"
        val measured = if (f.main == null) "betaalrekeningen" else "betaalrekeningen en het spaargeld samen"
        section("Het laagste punt") {
            table(listOf("", ""), listOf(
                listOf("Laagste stand op de $measured ($lowestAt)", euro(f.lowest)), listOf("Jullie minimum", euro(f.minimum)),
                listOf("<strong>${if (f.free.signum() < 0) "Tekort" else "Te missen"}</strong>", "<strong style=\"${if (f.free.signum() < 0) BAD else GOOD}\">${euro(f.free.abs())}</strong>")))
            note("Dit gaat over het komende jaar en alle betaalrekeningen samen." + if (f.main != null) " Het spaargeld (${euro(f.reserve)}) telt mee, want wat niet nodig is gaat daarheen." else if (f.reserve.signum() > 0) " Het spaargeld (${euro(f.reserve)}) telt hier niet in mee." else "")
        }
        if (f.invoices.isNotEmpty()) section("Openstaande facturen") {
            table(listOf("", "Verwacht", "Bedrag"), f.invoices.take(10).map {
                listOf(esc("${it.customer} (${it.number})") + if (it.overdue) " <span style=\"$BAD\">te laat</span>" else "", it.expectedOn?.let { on -> "${on.dayOfMonth} ${monthName(YearMonth.from(on))}" } ?: "onzeker", euro(it.amount)) })
            note("Zonder btw, want die moet nog worden afgedragen." + if (d.sampleInvoices) " Dit zijn voorbeeldfacturen." else "")
        }
        val rated = d.places.filter { it.kind == PlaceKind.RESERVE || (it.kind == PlaceKind.PAY && it.rate != null) }
        if (rated.isNotEmpty()) section("Rente") {
            table(listOf("", "Stand", "Rente", "Per jaar"), rated.map { listOf(esc(it.name), euro(it.amount),
                it.rateFor(BigDecimal.ZERO, d.today)?.let(::percent) ?: "onbekend", it.yearly(d.today)?.let(::euro) ?: "–") })
            val checked = rated.mapNotNull { it.rateChecked }.minOrNull()
            note("De rente vul je zelf in de app in" + (checked?.let { "; voor het laatst nagekeken op ${day(it)}." } ?: "."))
        }
        if (f.warnings.isNotEmpty()) section("Let op bij deze cijfers") { f.warnings.forEach(::note) }
        html.append("<p style=\"margin:28px 0 0;\"><a href=\"${esc(d.appUrl)}/#/meer/vooruitblik\" style=\"display:inline-block;padding:12px 18px;background:#1f6fd0;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;\">Open de app</a></p>")
        note("Gebaseerd op betalingen tot en met ${d.lastBooked?.let(::day) ?: "onbekend"}. De mail zet je aan of uit in de app, bij Maandmail.")
        html.append("</td></tr></table></td></tr></table></body></html>")

        val text = buildString {
            if (d.test) appendLine("Dit is een testmail.\n")
            appendLine("Jullie geld in $name ${r.month.year}\n\n$headline\n\nOM TE DOEN")
            if (tips.isEmpty()) appendLine("- Niets. Alles staat goed.") else tips.forEach { appendLine("- ${it.title}. ${it.text}") }
            appendLine("\nBinnengekomen: ${euro(r.income)} (budget ${euro(r.incomeBudget)})\nUitgegeven: ${euro(r.expenses)} (budget ${euro(r.expensesBudget)})")
            if (worst.isNotEmpty()) { appendLine("\nOVER HET BUDGET"); worst.forEach { appendLine("- ${it.name}: ${euro(it.actual)} van ${euro(it.budget)}") } }
            appendLine("\nEIND VAN DE MAAND OP DE BETAALREKENING"); f.months.take(6).forEach { appendLine("- ${monthName(YearMonth.parse(it.month))}: ${euro(it.pay)}, met spaargeld ${euro(it.total)}") }
            appendLine("\nLaagste stand komend jaar ($lowestAt): ${euro(f.lowest)}. Minimum: ${euro(f.minimum)}.")
            f.warnings.forEach { appendLine("Let op: $it") }
            appendLine("\n${d.appUrl}/#/meer/vooruitblik")
        }
        return MailContent((if (d.test) "[Test] " else "") + "Jullie geld in $name ${r.month.year}", html.toString(), text)
    }

    private fun tips(d: MailData): List<Tip> = buildList {
        addAll(d.forecast.tips.filter { it.level == "WARN" })
        d.expiring.forEach { (bank, until) -> add(Tip("WARN", "Geef $bank opnieuw toestemming", if (until < d.today) "De toestemming is verlopen; er komen geen nieuwe betalingen binnen." else "De toestemming loopt tot ${day(until)}. Dat doe je in de app bij Rekeningen.")) }
        val late = d.forecast.invoices.filter { it.overdue }
        if (late.isNotEmpty()) add(Tip("WARN", if (late.size == 1) "Eén factuur is te laat" else "${late.size} facturen zijn te laat", "Samen ${euro(late.fold(BigDecimal.ZERO) { s, i -> s + i.amount })} zonder btw. Misschien tijd voor een herinnering."))
        if (d.report.open > 0) add(Tip("INFO", "Deel ${d.report.open} ${if (d.report.open == 1) "betaling" else "betalingen"} in", "De app weet niet waar ${if (d.report.open == 1) "die" else "ze"} bij ${if (d.report.open == 1) "hoort" else "horen"}. Er ging ${euro(d.report.openAmount)} af."))
        addAll(d.forecast.tips.filter { it.level != "WARN" })
    }
}
