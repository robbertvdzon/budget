package nl.vdzon.budget.plan

import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth
import java.util.Base64

/** De html verwijst met `cid:<naam>` naar [images]; zo zitten de grafieken in de mail zelf en wordt er niets van buiten geladen. */
class MailContent(val subject: String, val html: String, val text: String, val images: Map<String, ByteArray> = emptyMap()) {
    /** Voor het voorbeeld in de app: een browser kent geen `cid:`. */
    fun standalone(): String = images.entries.fold(html.replaceFirst("<head>", "<head><base target=\"_top\">")) { page, (name, png) -> page.replace("\"cid:$name\"", "\"data:image/png;base64,${Base64.getEncoder().encodeToString(png)}\"") }
}
data class MailData(val report: MonthReport, val forecast: Forecast, val lastBooked: LocalDate?, val today: LocalDate, val appUrl: String,
    /** De categorieën waar jullie zelf de meeste invloed op hebben, met wat er sinds januari bij hoort. */
    val watched: List<WatchedRow>, val test: Boolean = false)
/** [yearBudget] en [year] zijn leeg als er over het jaar nog niets te zeggen valt. */
data class WatchedRow(val row: ReportRow, val yearBudget: BigDecimal?, val year: BigDecimal?)

/**
 * De mails: één keer per maand hoe het ging, en tussendoor alleen als er iets moet gebeuren. De conclusie staat al in
 * het onderwerp; details staan in de app. Mailprogramma's kennen weinig css; daarom tabellen en stijlen per element.
 * Rekeningnummers staan er bewust niet in.
 */
object MonthlyMail {
    const val NO_INVOICES = "De facturen konden niet worden opgehaald"
    private const val MUTED = "color:#5b6471;"
    private const val GOOD = "color:#08771a;"
    private const val BAD = "color:#b42a2b;"
    private const val GREEN = "#2fa84f"
    private const val RED = "#dc3c3d"
    private const val TRACK = "#e2e6ec"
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
        /** Een van de blokken bovenaan: waar het over gaat, het oordeel en een regel uitleg. */
        fun block(b: Block) {
            val (back, color, icon) = when (b.tone) {
                Tone.GOOD -> Triple("#e9f7ec", "#08771a", "✓ ")
                Tone.WATCH -> Triple("#fbecc8", "#8a5a00", "! ")
                Tone.BAD -> Triple("#f9d5d5", "#b42a2b", "! ")
            }
            html.append("<div style=\"margin:0 0 8px;padding:12px 14px;border-radius:10px;background:$back;\"><span style=\"font-size:13px;$MUTED\">${esc(b.label)}</span>" +
                "<br><strong style=\"font-size:18px;color:$color;\">$icon${esc(b.title)}</strong><br><span style=\"font-size:15px;line-height:1.45;\">${esc(b.text)}</span></div>")
        }
        fun chart(o: AccountOutlook) {
            heading(o.name); note(o.note)
            html.append("<img src=\"cid:${chartName(o)}\" width=\"${MailChart.WIDTH}\" alt=\"${esc(MailChart.describe(o))}\" style=\"display:block;width:100%;max-width:${MailChart.WIDTH}px;height:auto;margin:8px 0 0;border:0;\">")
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
        fun legend(running: Boolean) {
            fun box(color: String) = "<span style=\"color:$color;\">&#9632;</span>"
            html.append("<p style=\"margin:0 0 4px;font-size:13px;$MUTED\">${box(GREEN)} ${if (running) "zo ver mag je zijn" else "budget"} &nbsp; <strong style=\"color:#171a1f;\">|</strong> hier ${if (running) "staan" else "kwamen"} jullie${if (running) "" else " uit"} &nbsp; ${box(RED)} te veel</p>")
        }
        /** Een balk van tabelcellen: mailprogramma's kunnen niets over elkaar heen leggen. */
        fun bar(r: ReportRow, running: Boolean, link: String, extra: String = "") {
            val over = over(r).signum() > 0
            val scale = r.budget.max(r.actual).max(BigDecimal.ONE)
            fun at(v: BigDecimal) = (v.max(BigDecimal.ZERO).min(scale).toDouble() / scale.toDouble() * 99)
            val here = at(r.actual); val green = at(r.expected.min(r.budget))
            fun part(from: Double, to: Double, color: String) = if (to - from < 0.05) "" else
                "<td width=\"${"%.1f".format(java.util.Locale.ROOT, to - from)}%\" style=\"padding:4px 0;font-size:0;line-height:0;\"><div style=\"height:8px;background:$color;font-size:0;line-height:8px;\">&nbsp;</div></td>"
            val mark = "<td width=\"3\" style=\"width:3px;height:16px;padding:0;background:#171a1f;font-size:0;line-height:0;\">&nbsp;</td>"
            // Een klein verschil bij vaste lasten is geen overschrijding en krijgt dus geen rood.
            val cells = if (here > green) part(0.0, green, GREEN) + part(green, here, if (over) RED else GREEN) + mark + part(here, 99.0, TRACK)
                else part(0.0, here, GREEN) + mark + part(here, green, GREEN) + part(green, 99.0, TRACK)
            // De hele balk is een link naar de betalingen die erbij horen.
            html.append("<a href=\"${esc(link)}\" style=\"display:block;color:#171a1f;text-decoration:none;\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:10px 0 0;\"><tr><td style=\"padding:0 8px 2px 0;font-size:15px;\"><strong>${esc("${r.icon} ${r.name}".trim())}</strong></td>" +
                "<td align=\"right\" style=\"padding:0 0 2px;font-size:14px;white-space:nowrap;${if (over) BAD else GOOD}\">${esc(state(r, running))}</td></tr></table>" +
                "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;table-layout:fixed;\"><tr>$cells</tr></table>" +
                "<p style=\"margin:2px 0 0;font-size:13px;line-height:1.4;$MUTED\">${esc(detail(r, running))} · <span style=\"color:#1f6fd0;\">bekijk betalingen</span>${if (extra.isEmpty()) "" else "<br>${esc(extra)}"}</p></a>")
        }
        fun close(appUrl: String, foot: String): String {
            html.append("<p style=\"margin:24px 0 0;\"><a href=\"${esc(appUrl)}/#/meer/vooruitblik\" style=\"display:inline-block;padding:12px 18px;background:#1f6fd0;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;\">Bekijk in de app</a></p>")
            note(foot)
            return html.append("</td></tr></table></td></tr></table></body></html>").toString()
        }
    }

    private enum class Tone { GOOD, WATCH, BAD }
    private class Block(val label: String, val title: String, val text: String, val tone: Tone)
    private fun chartName(o: AccountOutlook) = "verloop-${o.role.name.lowercase()}"
    private fun signed(amount: BigDecimal) = (if (amount.signum() > 0) "+" else "") + euro(amount)
    private fun sign(amount: BigDecimal) = if (amount.signum() > 0) "meer" else "minder"

    fun render(d: MailData): MailContent {
        val r = d.report
        val f = d.forecast
        val name = "${monthName(r.month)}${if (r.month.year == d.today.year) "" else " ${r.month.year}"}${if (r.month == YearMonth.from(d.today)) " tot nu toe" else ""}"
        // De lopende maand wordt vergeleken met hoe ver je nu hoort te zijn, niet met het hele budget.
        val running = r.month == YearMonth.from(d.today)
        fun link(row: ReportRow) = "${d.appUrl}/#/categorie/${row.categoryId}?v=betalingen&m=${r.month}"
        val blocks = listOf(monthBlock(r, running), yearBlock(f, d.today), actionBlock(f))
        val subject = if (f.actions.isNotEmpty()) "Actie: ${f.actions.first().title.replaceFirstChar(Char::lowercase)}" + (if (f.actions.size > 1) " (en nog ${f.actions.size - 1})" else "") + " · $name"
            else "${name.replaceFirstChar(Char::uppercase)} ${blocks[0].title.replaceFirstChar(Char::lowercase).replace("het ", "")}, " +
                (if (blocks[1].tone == Tone.GOOD) "" else "${blocks[1].title.replaceFirstChar(Char::lowercase)}, ") + "niets te doen"
        val page = Page(subject, d.test)
        blocks.forEach(page::block)
        f.actions.forEach(page::action)

        if (d.watched.isNotEmpty()) {
            page.heading("Waar jullie zelf op kunnen sturen in $name")
            page.legend(running)
            d.watched.forEach { w ->
                val year = if (w.year == null || w.yearBudget == null) "" else (w.year - w.yearBudget).let { "Sinds januari ${if (it.abs() < BigDecimal.ONE) "precies op budget" else "${euro(it.abs())} ${sign(it)} dan budget"}" }
                page.bar(w.row, running, link(w.row), year)
            }
        }
        // De rekening waar iets mee moet eerst.
        val charts = f.outlook.sortedBy { if (it.low.balance < it.limit) 0 else 1 }
        charts.forEach(page::chart)
        val missing = if (charts.isNotEmpty() && charts.none { it.role == FlowRole.DAILY }) "Het verloop van de rekening voor dagelijkse betalingen komt erbij zodra die is gekozen, in de app bij Vooruitblik › Instellen." else null
        missing?.let(page::note)
        val soon = f.upcoming.filter { YearMonth.parse(it.month) <= YearMonth.from(d.today).plusMonths(3) }.take(4)
        if (soon.isNotEmpty()) {
            page.heading("Komt eraan")
            page.table(listOf("", ""), soon.map { listOf(esc("${monthName(YearMonth.parse(it.month)).replaceFirstChar(Char::uppercase)}: ${it.name}"), signed(it.amount)) })
        }
        val spent = r.rows.filter { !it.income }
        // Wat nog niet is ingedeeld hoort bij geen categorie, maar is wel uitgegeven.
        val total = ReportRow("Alles samen", "", false, r.expensesBudget, r.expenses, spent.map { it.expected }.fold(BigDecimal.ZERO, BigDecimal::add))
        if (spent.isNotEmpty()) {
            page.heading("Alle categorieën")
            if (d.watched.isEmpty()) page.legend(running)
            spent.forEach { page.bar(it, running, link(it)) }
            if (r.openAmount.signum() > 0) page.bar(ReportRow("Nog niet ingedeeld", "", false, BigDecimal.ZERO, r.openAmount), running, "${d.appUrl}/#/betalingen?c=open&m=${r.month}")
            page.heading("Totaal")
            page.bar(total, running, "${d.appUrl}/#/betalingen?m=${r.month}")
        }
        // Te laat eerst, de oudste bovenaan.
        val (late, open) = f.invoices.sortedBy { it.dueDate }.partition { it.overdue }
        fun term(i: ExpectedInvoice) = if (i.overdue) java.time.temporal.ChronoUnit.DAYS.between(i.dueDate, d.today).let { "$it ${if (it == 1L) "dag" else "dagen"} te laat" } else "betalen voor ${day(i.dueDate)}"
        val bills = listOf("Facturen die te laat zijn" to late, "Facturen die nog open staan" to open).filter { it.second.isNotEmpty() }
        bills.forEach { (title, list) ->
            page.heading(title)
            page.table(listOf("", ""), list.map { listOf("<strong>${esc(it.customer.ifBlank { "Onbekende klant" })}</strong><br><span style=\"font-size:13px;${if (it.overdue) BAD else MUTED}\">${esc(listOf(it.number, term(it)).filter(String::isNotBlank).joinToString(" · "))}</span>", euro(it.amount)) } +
                (if (list.size > 1) listOf(listOf("<strong>Samen</strong>", "<strong>${euro(list.sumOf { it.amount })}</strong>")) else emptyList()))
        }
        if (bills.isNotEmpty()) page.note("Bedragen zonder btw.")
        val extra = notes(d)
        extra.forEach(page::note)
        val html = page.close(d.appUrl, "Betalingen tot en met ${d.lastBooked?.let(::day) ?: "onbekend"}. Tussendoor krijg je alleen een mail als er iets moet gebeuren.")

        val plain = buildString {
            if (d.test) appendLine("Dit is een testmail.\n")
            blocks.forEach { appendLine("${it.label}: ${it.title}. ${it.text}") }
            f.actions.forEach { appendLine("- ${it.title}. ${it.text}") }
            if (d.watched.isNotEmpty()) { appendLine("\nWAAR JULLIE ZELF OP KUNNEN STUREN ($name)"); d.watched.forEach { appendLine("- ${plainBar(it.row, running)}") } }
            if (charts.isNotEmpty()) { appendLine("\nVERLOOP"); charts.forEach { appendLine("- ${MailChart.describe(it)}. ${it.note}") } }
            missing?.let(::appendLine)
            if (soon.isNotEmpty()) { appendLine("\nKOMT ERAAN"); soon.forEach { appendLine("- ${monthName(YearMonth.parse(it.month))}: ${it.name} ${signed(it.amount)}") } }
            if (spent.isNotEmpty()) { appendLine("\nALLE CATEGORIEËN"); spent.forEach { appendLine("- ${plainBar(it, running)}") }; appendLine(plainBar(total, running)) }
            bills.forEach { (title, list) -> appendLine("\n${title.uppercase()} (zonder btw)"); list.forEach { appendLine("- ${it.customer} ${it.number}: ${euro(it.amount)}, ${term(it)}") } }
            extra.forEach { appendLine("\n$it") }
            appendLine("\n${d.appUrl}/#/meer/vooruitblik")
        }
        return MailContent((if (d.test) "[Test] " else "") + subject, html, plain, charts.associate { chartName(it) to MailChart.png(it) })
    }

    private fun monthBlock(r: MonthReport, running: Boolean): Block {
        val label = monthName(r.month).replaceFirstChar(Char::uppercase) + if (running) " tot nu toe" else ""
        val over = r.expenses - r.rows.filter { !it.income }.map { it.expected }.fold(BigDecimal.ZERO, BigDecimal::add)
        val than = if (running) "normaal tot vandaag" else "begroot"
        return when {
            r.expensesBudget.signum() == 0 -> Block(label, "Geen budget om mee te vergelijken", "Er is ${euro(r.expenses)} uitgegeven.", Tone.WATCH)
            over.abs() < BigDecimal(50) -> Block(label, "Volgens het budget", "Er is ${euro(r.expenses)} uitgegeven.", Tone.GOOD)
            over.signum() < 0 -> Block(label, "Beter dan het budget", "${euro(-over)} minder uitgegeven dan $than.", Tone.GOOD)
            else -> Block(label, "Slechter dan het budget", "${euro(over)} meer uitgegeven dan $than.", Tone.WATCH)
        }
    }

    /** Bij vaste lasten is een paar euro verschil afronding. */
    private fun over(r: ReportRow): BigDecimal = (r.actual - r.expected).let { if (it <= (if (r.fixed) r.expected * BigDecimal("0.01") + BigDecimal.ONE else BigDecimal("0.5"))) BigDecimal.ZERO else it }
    private fun state(r: ReportRow, running: Boolean): String = when {
        over(r).signum() > 0 -> "${euro(over(r))} te veel"
        r.fixed && running -> (r.budget - r.actual).let { if (it < BigDecimal.ONE + r.budget * BigDecimal("0.01")) "afgeschreven" else "nog ${euro(it)} te gaan" }
        (r.expected - r.actual).abs() < BigDecimal.ONE -> if (running) "op schema" else "op budget"
        else -> "${euro((r.expected - r.actual).max(BigDecimal.ZERO))} ${if (running) "ruimte" else "over"}"
    }
    private fun detail(r: ReportRow, running: Boolean) = "${euro(r.actual)} van ${euro(r.budget)}" +
        if (!running) "" else if (r.fixed) " · normaal nu ${euro(r.expected)} afgeschreven" else " · tot vandaag ${euro(r.expected)}"
    private fun plainBar(r: ReportRow, running: Boolean) = "${r.name}: ${detail(r, running)} (${state(r, running)})"

    private fun yearBlock(f: Forecast, today: LocalDate): Block {
        val label = "Jaarplan ${today.year}"
        val ahead = f.schedule?.ahead
        val unsure = f.warnings.firstOrNull { it.startsWith(Planner.NO_BALANCE) }
        if (ahead == null || unsure != null) return Block(label, "Jaarplan niet zeker", "De app kan nu niet zien of jullie op schema liggen. " + (unsure ?: f.warnings.firstOrNull() ?: "Er is nog geen budget voor dit jaar."), Tone.WATCH)
        val distance = if (ahead.abs() < BigDecimal(50)) "Precies volgens het plan." else "${euro(ahead.abs())} ${if (ahead.signum() < 0) "achter op" else "voor op"} het plan."
        return if (ahead < -FlowPlanner.TOLERANCE) Block(label, "Achter op schema", distance, Tone.WATCH) else Block(label, "Op schema", distance, Tone.GOOD)
    }

    private fun actionBlock(f: Forecast): Block = when {
        f.actions.size == 1 -> Block("Actie", "Eén ding te doen", "Hieronder staat wat.", Tone.BAD)
        f.actions.isNotEmpty() -> Block("Actie", "${f.actions.size} dingen te doen", "Hieronder staat wat.", Tone.BAD)
        else -> Block("Actie", "Niets te doen", when (f.outlook.size) {
            0 -> "Jullie hoeven nu niets te regelen."
            1 -> "Op ${f.outlook.single().name} blijft de komende 4 maanden genoeg staan."
            else -> "Op beide rekeningen blijft de komende 4 maanden genoeg staan."
        }, Tone.GOOD)
    }

    private fun notes(d: MailData): List<String> = buildList {
        // Zonder deze regel lijkt het alsof er geen facturen open staan.
        d.forecast.warnings.firstOrNull { it.startsWith(NO_INVOICES) }?.let { add("$NO_INVOICES, dus hier staat niet wat er nog open is.") }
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
