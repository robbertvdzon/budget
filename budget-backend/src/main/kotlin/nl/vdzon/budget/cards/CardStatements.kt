package nl.vdzon.budget.cards

import org.apache.pdfbox.Loader
import org.apache.pdfbox.text.PDFTextStripper
import org.apache.pdfbox.text.TextPosition
import java.math.BigDecimal
import java.time.LocalDate

/** Eén woord op een pagina van het afschrift, met de plek waar het staat (in punten vanaf linksboven). */
data class Word(val page: Int, val x: Float, val y: Float, val text: String)

/** Eén regel van een creditcardafschrift: een aankoop ([amount] negatief) of geld terug (positief). */
data class CardLine(val card: String, val date: LocalDate, val booked: LocalDate, val merchant: String, val place: String,
    val country: String, val foreign: String, val amount: BigDecimal)

/**
 * Een ingelezen afschrift. [balance] is het nieuwe openstaande saldo: het bedrag dat de
 * kaartmaatschappij na dit afschrift van de bankrekening afschrijft.
 */
data class CardStatement(val date: LocalDate, val number: String, val balance: BigDecimal, val lines: List<CardLine>)

/**
 * Leest een afschrift van International Card Services (ICS) uit de pdf die je bij ICS downloadt.
 *
 * Het afschrift is een tabel met vaste kolommen. De pdf zelf kent geen tabel, alleen losse woorden
 * op een plek; daarom lezen we de woorden met hun plek, zetten wat op dezelfde hoogte staat op één
 * regel, en verdelen de regel over de kolommen: twee datums, omschrijving, plaats, land, eventueel
 * het bedrag in vreemde valuta, en het bedrag in euro's met Af of Bij.
 */
object CardStatements {
    private val monthsShort = listOf("jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec")
    private val monthsLong = listOf("januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december")
    private val money = Regex("^\\d{1,3}(?:\\.\\d{3})*,\\d{2}$")
    private val day = Regex("^\\d{1,2}$")
    private val currency = Regex("^[A-Z]{3}$")
    private val header = Regex("(?i)^(\\d{1,2}) (${monthsLong.joinToString("|")}) (\\d{4}) \\d+ (\\d+) \\d+ van \\d+$")
    private val cardHeader = Regex("(?i)laatste vier cijfers (\\d{4})")
    private val euro = Regex("€ ?(\\d{1,3}(?:\\.\\d{3})*,\\d{2})")
    // De plaats en het land hebben geen kopje; ze staan op een vaste afstand achter de omschrijving.
    private const val PLACE_OFFSET = 126f
    private const val COUNTRY_OFFSET = 211f
    const val UNREADABLE = "Dit bestand kan de app niet lezen. Het moet een afschrift van ICS zijn, als pdf gedownload bij ICS."

    fun read(pdf: ByteArray): CardStatement = parse(words(pdf))

    /** Alle woorden van de pdf met hun plek. */
    fun words(pdf: ByteArray): List<Word> {
        val found = mutableListOf<Word>()
        val document = try { Loader.loadPDF(pdf) } catch (e: Exception) { throw IllegalArgumentException(UNREADABLE) }
        document.use { doc ->
            require(doc.numberOfPages in 1..40) { UNREADABLE }
            val stripper = object : PDFTextStripper() {
                // De pdf levert tekst in stukken van wisselende grootte: soms een woord, soms een hele cel
                // ("06 sep."). Daarom knippen we zelf op de spaties, zodat elk woord zijn eigen plek heeft.
                override fun writeString(text: String, positions: List<TextPosition>) {
                    val word = StringBuilder()
                    var x = 0f
                    var y = 0f
                    fun flush() {
                        if (word.isNotEmpty()) found += Word(currentPageNo, x, y, word.toString())
                        word.clear()
                    }
                    for (position in positions) {
                        val glyph = position.unicode ?: continue
                        if (glyph.isBlank()) { flush(); continue }
                        if (word.isEmpty()) { x = position.xDirAdj; y = position.yDirAdj }
                        word.append(glyph)
                    }
                    flush()
                }
            }
            stripper.sortByPosition = true
            stripper.getText(doc)
        }
        return found
    }

    private fun amount(text: String) = BigDecimal(text.replace(".", "").replace(',', '.'))
    private fun month(text: String) = monthsShort.indexOf(text.lowercase().trimEnd('.')) + 1

    /** Het jaar staat niet bij een regel: het is het jaar van het afschrift, of het jaar ervoor (december op het afschrift van januari). */
    private fun dated(dayOfMonth: Int, month: Int, statement: LocalDate): LocalDate {
        val guess = runCatching { LocalDate.of(statement.year, month, dayOfMonth) }.getOrElse { throw IllegalArgumentException(UNREADABLE) }
        return if (guess.isAfter(statement.plusDays(10))) guess.minusYears(1) else guess
    }

    fun parse(words: List<Word>): CardStatement {
        // Wat op dezelfde hoogte staat, hoort bij dezelfde regel.
        val rows = mutableListOf<MutableList<Word>>()
        for (word in words.sortedWith(compareBy<Word> { it.page }.thenBy { it.y }.thenBy { it.x })) {
            val last = rows.lastOrNull()
            if (last != null && last[0].page == word.page && word.y - last[0].y <= 2.5f) last += word else rows += mutableListOf(word)
        }
        var date: LocalDate? = null
        var number = ""
        var totals: List<BigDecimal>? = null
        var owed = true
        var descriptionAt: Float? = null
        var card = ""
        val lines = mutableListOf<CardLine>()
        for (row in rows) {
            row.sortBy { it.x }
            val text = row.joinToString(" ") { it.text }
            row.firstOrNull { it.text == "Omschrijving" }?.let { descriptionAt = it.x }
            header.find(text)?.let { m ->
                if (date == null) {
                    date = LocalDate.of(m.groupValues[3].toInt(), monthsLong.indexOf(m.groupValues[2].lowercase()) + 1, m.groupValues[1].toInt())
                    number = m.groupValues[4]
                }
            }
            if (totals == null) euro.findAll(text).map { amount(it.groupValues[1]) }.toList().takeIf { it.size == 4 }?.let {
                totals = it
                owed = row.last().text != "Bij"
            }
            cardHeader.find(text)?.let { card = it.groupValues[1] }

            // Een regel van de tabel: dag maand dag maand ... bedrag Af|Bij.
            val isLine = row.size >= 7 && day.matches(row[0].text) && month(row[1].text) > 0 && day.matches(row[2].text) && month(row[3].text) > 0 &&
                row.last().text in setOf("Af", "Bij") && money.matches(row[row.size - 2].text)
            if (!isLine) continue
            val statement = date ?: throw IllegalArgumentException(UNREADABLE)
            var middle = row.subList(4, row.size - 2).toList()
            var foreign = ""
            if (middle.size >= 2 && currency.matches(middle.last().text) && money.matches(middle[middle.size - 2].text)) {
                foreign = "${middle[middle.size - 2].text} ${middle.last().text}"
                middle = middle.dropLast(2)
            }
            val start = descriptionAt ?: middle.firstOrNull()?.x ?: 0f
            val merchant = middle.filter { it.x < start + PLACE_OFFSET }.joinToString(" ") { it.text }
            // De betaling van het vorige saldo is geen aankoop en geen inkomen.
            if (merchant.startsWith("GEINCASSEERD", ignoreCase = true)) continue
            if (card.isEmpty()) throw IllegalArgumentException(UNREADABLE)
            val value = amount(row[row.size - 2].text)
            lines += CardLine(card,
                date = dated(row[0].text.toInt(), month(row[1].text), statement),
                booked = dated(row[2].text.toInt(), month(row[3].text), statement),
                merchant = merchant,
                place = middle.filter { it.x >= start + PLACE_OFFSET && it.x < start + COUNTRY_OFFSET }.joinToString(" ") { it.text },
                country = middle.filter { it.x >= start + COUNTRY_OFFSET }.joinToString(" ") { it.text },
                foreign = foreign,
                amount = if (row.last().text == "Af") value.negate() else value)
        }
        val statement = date ?: throw IllegalArgumentException(UNREADABLE)
        val (_, _, spent, balance) = totals ?: throw IllegalArgumentException(UNREADABLE)
        // De som van de aankopen moet kloppen met het totaal op het afschrift; anders is er een regel gemist.
        // Geld terug staat bij het ene afschrift apart en is bij het andere al van de uitgaven af.
        val bought = lines.filter { it.amount.signum() < 0 }.fold(BigDecimal.ZERO) { sum, line -> sum - line.amount }
        val net = lines.fold(BigDecimal.ZERO) { sum, line -> sum - line.amount }
        require(bought.compareTo(spent) == 0 || net.compareTo(spent) == 0) { "De app kon niet alle regels van dit afschrift lezen; er is niets ingelezen." }
        return CardStatement(statement, number, if (owed) balance else balance.negate(), lines)
    }
}
