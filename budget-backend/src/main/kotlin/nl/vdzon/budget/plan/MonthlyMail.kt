package nl.vdzon.budget.plan

import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth
import java.util.Base64

/** De html verwijst met `cid:<naam>` naar [images]; zo zitten de grafieken in de mail zelf en wordt er niets van buiten geladen. */
class MailContent(val subject: String, val html: String, val text: String, val images: Map<String, ByteArray> = emptyMap()) {
    /** Voor het voorbeeld in de app: een browser kent geen `cid:`. */
    fun standalone(): String = images.entries.fold(html) { page, (name, png) -> page.replace("\"cid:$name\"", "\"data:image/png;base64,${Base64.getEncoder().encodeToString(png)}\"") }
}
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
        val name = "${monthName(r.month)}${if (r.month.year == d.today.year) "" else " ${r.month.year}"}"
        val blocks = listOf(monthBlock(r), yearBlock(f, d.today), actionBlock(f))
        val subject = if (f.actions.isNotEmpty()) "Actie: ${f.actions.first().title.replaceFirstChar(Char::lowercase)}" + (if (f.actions.size > 1) " (en nog ${f.actions.size - 1})" else "") + " · $name"
            else "${name.replaceFirstChar(Char::uppercase)} ${blocks[0].title.replaceFirstChar(Char::lowercase).replace("het ", "")}, " +
                (if (blocks[1].tone == Tone.GOOD) "" else "${blocks[1].title.replaceFirstChar(Char::lowercase)}, ") + "niets te doen"
        val page = Page(subject, d.test)
        blocks.forEach(page::block)
        f.actions.forEach(page::action)
        // De rekening waar iets mee moet eerst.
        val charts = f.outlook.sortedBy { if (it.low.balance < it.limit) 0 else 1 }
        charts.forEach(page::chart)
        val missing = if (charts.isNotEmpty() && charts.none { it.role == FlowRole.DAILY }) "Het verloop van de rekening voor dagelijkse betalingen komt erbij zodra die is gekozen, in de app bij Vooruitblik › Instellen." else null
        missing?.let(page::note)

        if (d.watched.isNotEmpty()) {
            page.heading("Waar jullie zelf op kunnen sturen")
            page.table(listOf("In $name", "Uitgegeven", "Budget", "Verschil"), d.watched.map { w ->
                val over = w.actual - w.budget
                val year = if (w.year == null || w.yearBudget == null) "" else (w.year - w.yearBudget).let { "<br><span style=\"font-size:13px;$MUTED\">Sinds januari ${if (it.abs() < BigDecimal.ONE) "precies op budget" else "${euro(it.abs())} ${sign(it)} dan budget"}</span>" }
                listOf("${esc("${w.icon} ${w.name}".trim())}$year", euro(w.actual), euro(w.budget), "<span style=\"${if (over.signum() > 0) BAD else GOOD}\">${signed(over)}</span>")
            } + listOf(d.watched.sumOf { it.actual }.let { actual -> d.watched.sumOf { it.budget }.let { budget ->
                listOf("<strong>Samen</strong>", "<strong>${euro(actual)}</strong>", "<strong>${euro(budget)}</strong>", "<strong style=\"${if (actual > budget) BAD else GOOD}\">${signed(actual - budget)}</strong>") } }))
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
            blocks.forEach { appendLine("${it.label}: ${it.title}. ${it.text}") }
            f.actions.forEach { appendLine("- ${it.title}. ${it.text}") }
            if (charts.isNotEmpty()) { appendLine("\nVERLOOP"); charts.forEach { appendLine("- ${MailChart.describe(it)}. ${it.note}") } }
            missing?.let(::appendLine)
            if (d.watched.isNotEmpty()) { appendLine("\nWAAR JULLIE ZELF OP KUNNEN STUREN ($name)"); d.watched.forEach { appendLine("- ${it.name}: ${euro(it.actual)} van ${euro(it.budget)}") } }
            if (soon.isNotEmpty()) { appendLine("\nKOMT ERAAN"); soon.forEach { appendLine("- ${monthName(YearMonth.parse(it.month))}: ${it.name} ${signed(it.amount)}") } }
            extra.forEach { appendLine("\n$it") }
            appendLine("\n${d.appUrl}/#/meer/vooruitblik")
        }
        return MailContent((if (d.test) "[Test] " else "") + subject, html, plain, charts.associate { chartName(it) to MailChart.png(it) })
    }

    private fun monthBlock(r: MonthReport): Block {
        val label = monthName(r.month).replaceFirstChar(Char::uppercase)
        val over = r.expenses - r.expensesBudget
        return when {
            r.expensesBudget.signum() == 0 -> Block(label, "Geen budget om mee te vergelijken", "Er is ${euro(r.expenses)} uitgegeven.", Tone.WATCH)
            over.abs() < BigDecimal(50) -> Block(label, "Volgens het budget", "Er is ${euro(r.expenses)} uitgegeven.", Tone.GOOD)
            over.signum() < 0 -> Block(label, "Beter dan het budget", "${euro(-over)} minder uitgegeven dan begroot.", Tone.GOOD)
            else -> Block(label, "Slechter dan het budget", "${euro(over)} meer uitgegeven dan begroot.", Tone.WATCH)
        }
    }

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
