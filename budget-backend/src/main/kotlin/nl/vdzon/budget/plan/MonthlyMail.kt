package nl.vdzon.budget.plan

import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth

data class MailContent(val subject: String, val html: String, val text: String)
data class MailData(val report: MonthReport, val forecast: Forecast, val lastBooked: LocalDate?, val today: LocalDate, val appUrl: String,
    /** De categorieën waar jullie zelf de meeste invloed op hebben, met wat er sinds januari bij hoort. */
    val watched: List<WatchedRow>, val test: Boolean = false)
/** [yearBudget] en [year] zijn leeg als er over het jaar nog niets te zeggen valt. */
data class WatchedRow(val name: String, val icon: String, val budget: BigDecimal, val actual: BigDecimal, val yearBudget: BigDecimal?, val year: BigDecimal?)

/**
 * De mails: één keer per maand hoe het ging, en tussendoor alleen als er iets moet gebeuren. De conclusie staat al in
 * het onderwerp; details staan in de app. Mailprogramma's kennen weinig css; daarom tabellen en stijlen per element.
 * Rekeningnummers staan er bewust niet in.
 */
object MonthlyMail {
    private const val MUTED = "color:#5b6471;"
    private const val GOOD = "color:#08771a;"
    private const val BAD = "color:#b42a2b;"
    private fun esc(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    private class Page(title: String, test: Boolean) {
        val html = StringBuilder("<!DOCTYPE html><html lang=\"nl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>${esc(title)}</title></head>" +
            "<body style=\"margin:0;background:#f4f6f8;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\"><tr><td align=\"center\" style=\"padding:16px 8px;\">" +
            "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;background:#ffffff;border-radius:14px;\"><tr>" +
            "<td style=\"padding:24px 20px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#171a1f;\">")
        init { if (test) html.append("<p style=\"margin:0 0 16px;padding:8px 12px;background:#e4effc;border-radius:8px;font-size:14px;\">Dit is een testmail.</p>") }

        fun banner(title: String, text: String, back: String, color: String) {
            html.append("<div style=\"margin:0 0 8px;padding:14px 16px;border-radius:10px;background:$back;\"><strong style=\"font-size:20px;color:$color;\">${esc(title)}</strong>" +
                "<br><span style=\"font-size:16px;line-height:1.45;\">${esc(text)}</span></div>")
        }
        fun heading(text: String) { html.append("<h2 style=\"font-size:18px;margin:24px 0 8px;color:#171a1f;\">${esc(text)}</h2>") }
        fun note(text: String) { html.append("<p style=\"margin:8px 0 0;font-size:14px;line-height:1.45;$MUTED\">${esc(text)}</p>") }
        fun action(a: Action) {
            html.append("<div style=\"margin:0 0 10px;padding:12px 14px;border-left:4px solid #dc3c3d;background:#f4f6f8;\"><strong style=\"font-size:16px;\">${esc(a.title)}</strong>" +
                "<br><span style=\"font-size:15px;line-height:1.45;\">${esc(a.text)}</span></div>")
        }
        /** De cellen zijn al html; de koppen niet. */
        fun table(head: List<String>, rows: List<List<String>>) {
            html.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;font-size:15px;\">")
            fun side(i: Int, width: String) = if (i == 0) "$width 8px $width 0" else "$width 0 $width 8px"
            if (head.any { it.isNotEmpty() }) {
                html.append("<tr>")
                head.forEachIndexed { i, h -> html.append("<td style=\"padding:${side(i, "6px")};font-size:13px;$MUTED;text-align:${if (i == 0) "left" else "right"};\">${esc(h)}</td>") }
                html.append("</tr>")
            }
            rows.forEach { row ->
                html.append("<tr>")
                row.forEachIndexed { i, cell -> html.append("<td style=\"padding:${side(i, "8px")};border-top:1px solid #e2e6ec;vertical-align:top;text-align:${if (i == 0) "left" else "right"};${if (i == 0) "" else "white-space:nowrap;"}\">$cell</td>") }
                html.append("</tr>")
            }
            html.append("</table>")
        }
        fun close(appUrl: String, foot: String): String {
            html.append("<p style=\"margin:24px 0 0;\"><a href=\"${esc(appUrl)}/#/meer/vooruitblik\" style=\"display:inline-block;padding:12px 18px;background:#1f6fd0;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;\">Bekijk in de app</a></p>")
            note(foot)
            return html.append("</td></tr></table></td></tr></table></body></html>").toString()
        }
    }

    private fun word(state: FlowState) = when (state) {
        FlowState.OK -> "<span style=\"$GOOD\">✓</span> "
        FlowState.WATCH -> "<span style=\"color:#8a5a00;\">Let op</span> "
        FlowState.ACTION -> "<span style=\"$BAD\">Actie</span> "
        FlowState.UNKNOWN -> ""
    }
    private fun signed(amount: BigDecimal) = (if (amount.signum() > 0) "+" else "") + euro(amount)
    private fun sign(amount: BigDecimal) = if (amount.signum() > 0) "meer" else "minder"

    fun render(d: MailData): MailContent {
        val r = d.report
        val f = d.forecast
        val name = "${monthName(r.month)}${if (r.month.year == d.today.year) "" else " ${r.month.year}"}"
        val ahead = f.schedule?.ahead
        val distance = when {
            ahead == null -> ""
            ahead.abs() < BigDecimal(50) -> "Precies volgens het plan van dit jaar."
            else -> "${euro(ahead.abs())} ${if (ahead.signum() < 0) "achter op" else "voor op"} het plan van dit jaar."
        }
        val (verdict, text) = when (f.status) {
            PlanStatus.ON_TRACK -> "Op schema" to distance
            PlanStatus.BEHIND -> "Achter op schema" to distance
            PlanStatus.ACTION -> (if (f.actions.size == 1) "Eén ding te doen" else "${f.actions.size} dingen te doen") to "Hieronder staat wat. $distance".trim()
            PlanStatus.UNKNOWN -> "Niet zeker" to "De app kan nu niet zien of jullie op schema liggen. " + (f.warnings.firstOrNull() ?: "Er is nog geen budget voor dit jaar.")
        }
        val subject = (when (f.status) {
            PlanStatus.BEHIND -> "Achter op schema: ${euro(ahead!!.abs())}"
            PlanStatus.ACTION -> "Actie nodig"
            else -> verdict
        }) + " · $name"
        val page = Page(subject, d.test)
        val (back, color) = when (f.status) {
            PlanStatus.ON_TRACK -> "#e9f7ec" to "#08771a"
            PlanStatus.ACTION -> "#f9d5d5" to "#b42a2b"
            else -> "#fbecc8" to "#8a5a00"
        }
        page.banner(verdict, text, back, color)
        if (f.actions.isEmpty()) page.note("Jullie hoeven niets te doen.") else { page.heading("Om te doen"); f.actions.forEach(page::action) }

        if (d.watched.isNotEmpty()) {
            page.heading("Waar jullie zelf op kunnen sturen")
            page.table(listOf("In $name", "Uitgegeven", "Budget", "Verschil"), d.watched.map { w ->
                val over = w.actual - w.budget
                val year = if (w.year == null || w.yearBudget == null) "" else (w.year - w.yearBudget).let { "<br><span style=\"font-size:13px;$MUTED\">Sinds januari ${if (it.abs() < BigDecimal.ONE) "precies op budget" else "${euro(it.abs())} ${sign(it)} dan budget"}</span>" }
                listOf("${esc("${w.icon} ${w.name}".trim())}$year", euro(w.actual), euro(w.budget), "<span style=\"${if (over.signum() > 0) BAD else GOOD}\">${signed(over)}</span>")
            } + listOf(d.watched.sumOf { it.actual }.let { actual -> d.watched.sumOf { it.budget }.let { budget ->
                listOf("<strong>Samen</strong>", "<strong>${euro(actual)}</strong>", "<strong>${euro(budget)}</strong>", "<strong style=\"${if (actual > budget) BAD else GOOD}\">${signed(actual - budget)}</strong>") } }))
        }
        val rest = worstOther(d)
        page.heading("De hele maand")
        page.table(listOf("In $name", "Echt", "Budget"), listOf(listOf("Binnengekomen", euro(r.income), euro(r.incomeBudget)), listOf("Uitgegeven", euro(r.expenses), euro(r.expensesBudget))))
        rest?.let { page.note(it) }

        f.flow?.let { flow ->
            page.heading("Onze rekeningen")
            page.table(listOf("", ""), flow.accounts.map { listOf("${esc(it.name)}<br><span style=\"font-size:13px;$MUTED\">${word(it.state)}${esc(it.note)}</span>", if (it.state == FlowState.UNKNOWN) "–" else euro(it.balance)) })
        }
        val soon = f.upcoming.filter { YearMonth.parse(it.month) <= YearMonth.from(d.today).plusMonths(3) }.take(4)
        if (soon.isNotEmpty()) {
            page.heading("Komt eraan")
            page.table(listOf("", ""), soon.map { listOf(esc("${monthName(YearMonth.parse(it.month)).replaceFirstChar(Char::uppercase)}: ${it.name}"), signed(it.amount)) })
        }
        val extra = notes(d)
        extra.forEach(page::note)
        val html = page.close(d.appUrl, "Betalingen tot en met ${d.lastBooked?.let(::day) ?: "onbekend"}. Tussendoor krijg je alleen een mail als er iets moet gebeuren.")

        val plain = buildString {
            if (d.test) appendLine("Dit is een testmail.\n")
            appendLine("${verdict.uppercase()}\n$text\n")
            if (f.actions.isEmpty()) appendLine("Jullie hoeven niets te doen.") else f.actions.forEach { appendLine("- ${it.title}. ${it.text}") }
            if (d.watched.isNotEmpty()) { appendLine("\nWAAR JULLIE ZELF OP KUNNEN STUREN ($name)"); d.watched.forEach { appendLine("- ${it.name}: ${euro(it.actual)} van ${euro(it.budget)}") } }
            appendLine("\nBinnengekomen: ${euro(r.income)} (budget ${euro(r.incomeBudget)})\nUitgegeven: ${euro(r.expenses)} (budget ${euro(r.expensesBudget)})")
            rest?.let(::appendLine)
            f.flow?.let { flow -> appendLine("\nONZE REKENINGEN"); flow.accounts.forEach { appendLine("- ${it.name}: ${if (it.state == FlowState.UNKNOWN) "" else "${euro(it.balance)}. "}${it.note}") } }
            if (soon.isNotEmpty()) { appendLine("\nKOMT ERAAN"); soon.forEach { appendLine("- ${monthName(YearMonth.parse(it.month))}: ${it.name} ${signed(it.amount)}") } }
            extra.forEach { appendLine("\n$it") }
            appendLine("\n${d.appUrl}/#/meer/vooruitblik")
        }
        return MailContent((if (d.test) "[Test] " else "") + subject, html, plain)
    }

    /** Buiten de categorieën hierboven: waar het het meest boven het budget ging. */
    private fun worstOther(d: MailData): String? {
        val shown = d.watched.map { it.name }.toSet()
        val worst = d.report.rows.filter { !it.income && it.name !in shown }.maxByOrNull { it.actual - it.budget } ?: return null
        val over = worst.actual - worst.budget
        return if (d.report.expensesBudget.signum() == 0 || over < BigDecimal(100)) null else "Verder het meest boven het budget: ${worst.name}, ${euro(over)}."
    }

    private fun notes(d: MailData): List<String> = buildList {
        val late = d.forecast.invoices.filter { it.overdue }
        if (late.isNotEmpty()) add("${if (late.size == 1) "Eén factuur is" else "${late.size} facturen zijn"} nog niet betaald en te laat: samen ${euro(late.sumOf { it.amount })} zonder btw.")
        if (d.report.open > 0) add("${if (d.report.open == 1) "Eén betaling is" else "${d.report.open} betalingen zijn"} nog niet ingedeeld (${euro(d.report.openAmount)}).")
    }

    /** De mail tussendoor: alleen wat er moet gebeuren. */
    fun urgent(actions: List<Action>, appUrl: String): MailContent {
        val subject = "Actie: ${actions.first().title}" + if (actions.size > 1) " (en nog ${actions.size - 1})" else ""
        val page = Page(subject, false)
        page.banner(if (actions.size == 1) "Eén ding te doen" else "${actions.size} dingen te doen", "Dit kan niet wachten tot de maandmail.", "#f9d5d5", "#b42a2b")
        actions.forEach(page::action)
        val foot = "Is het over een week nog niet opgelost, dan krijg je opnieuw een mail."
        return MailContent(subject, page.close(appUrl, foot), actions.joinToString("\n\n") { "${it.title}\n${it.text}" } + "\n\n$foot\n$appUrl/#/meer/vooruitblik\n")
    }
}
