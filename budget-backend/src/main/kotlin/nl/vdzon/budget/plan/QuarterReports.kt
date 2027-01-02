package nl.vdzon.budget.plan

import nl.vdzon.budget.cards.CardStatements
import nl.vdzon.budget.cards.Word
import java.math.BigDecimal
import java.time.LocalDate
import java.time.YearMonth

/** Een fonds zoals het er aan het eind van het kwartaal voor stond. */
data class ReportFund(val name: String, val units: BigDecimal, val price: BigDecimal, val value: BigDecimal)

/**
 * Eén kwartaalrapport. [flow] is wat er per saldo is ingelegd (negatief = opgenomen), [result] het
 * rendement na alle kosten. Altijd geldt: [begin] + [flow] + [result] = [end].
 */
data class QuarterReport(val account: String, val kind: PlaceKind, val year: Int, val quarter: Int, val begin: BigDecimal, val flow: BigDecimal,
    val result: BigDecimal, val end: BigDecimal, val percent: BigDecimal, val costs: BigDecimal, val funds: List<ReportFund>) {
    val until: LocalDate get() = YearMonth.of(year, quarter * 3).atEndOfMonth()
}

/**
 * Leest het "Kwartaaloverzicht" dat je bij Brand New Day als pdf downloadt.
 *
 * In de tabellen staat links een naam over één tot drie regels, en rechts daarvan de getallen, soms
 * net iets hoger of lager dan de naam. Daarom zoeken we per pagina de naamblokken, en horen bij een
 * blok de getallen die op die hoogte staan, van links naar rechts.
 */
object QuarterReports {
    private val title = Regex("(?i)overzicht ([1-4])e kwartaal (20\\d\\d)")
    private val account = Regex("NL\\d{2}BNDA\\*+\\d{4}")
    private val number = Regex("^-?\\d{1,3}(?:\\.\\d{3})*,\\d{2}$")
    /** Links hiervan staan namen, rechts de getallen. */
    private const val NAME_END = 170f
    /** Regels van één naam staan 13 punten uit elkaar, de volgende naam begint ruim 21 punten lager. */
    private const val LINE = 15f
    const val UNREADABLE = "Dit bestand kan de app niet lezen. Het moet een kwartaalrapport van Brand New Day zijn, als pdf gedownload bij Mijn documenten."
    private const val INCOMPLETE = "De bedragen op dit rapport tellen niet op zoals de app ze leest; er is niets ingelezen."

    private class Block(val name: String, val numbers: List<BigDecimal>)

    fun read(pdf: ByteArray): QuarterReport = parse(try { CardStatements.words(pdf) } catch (e: IllegalArgumentException) { throw IllegalArgumentException(UNREADABLE) })

    fun parse(words: List<Word>): QuarterReport {
        val text = words.joinToString(" ") { it.text }
        val (quarter, year) = title.find(text)?.destructured ?: throw IllegalArgumentException(UNREADABLE)
        val number = account.find(text)?.value ?: throw IllegalArgumentException(UNREADABLE)
        // Voor het rekeningnummer staat wat voor rekening het is.
        val kind = if (text.substringBefore(number).trimEnd().substringAfterLast(' ').startsWith("Pensioen", ignoreCase = true)) PlaceKind.PENSION else PlaceKind.INVEST

        val blocks = words.groupBy { it.page }.toSortedMap().values.flatMap(::blocks)
        // De tabel met rendement: begin, inleg en onttrekkingen, einde, netto rendement in euro's en in procenten.
        val results = blocks.filter { it.numbers.size == 5 }
        val total = results.lastOrNull { it.name == "Totaal" }?.numbers ?: throw IllegalArgumentException(UNREADABLE)
        val (begin, flow, end, result, percent) = total
        // De tabel met de samenstelling: aantal, koers en waarde, elk aan het begin en aan het eind.
        val funds = blocks.filter { it.numbers.size == 6 }.map { ReportFund(it.name, it.numbers[1], it.numbers[3], it.numbers[5]) }.filter { it.value.signum() != 0 }
        val costs = blocks.firstOrNull { it.name == "Totale kosten" && it.numbers.size == 2 }?.numbers?.first() ?: throw IllegalArgumentException(UNREADABLE)
        require(near(begin + flow + result, end) && near(funds.fold(BigDecimal.ZERO) { sum, f -> sum + f.value }, end)) { INCOMPLETE }
        return QuarterReport(number, kind, year.toInt(), quarter.toInt(), begin, flow, result, end, percent, costs, funds)
    }

    private fun blocks(page: List<Word>): List<Block> {
        val names = mutableListOf<MutableList<Word>>()
        for (word in page.filter { it.x < NAME_END }.sortedBy { it.y }) {
            val last = names.lastOrNull()
            if (last != null && word.y - last.last().y <= LINE) last += word else names += mutableListOf(word)
        }
        val numbers = page.filter { it.x >= NAME_END && number.matches(it.text) }
        return names.map { block ->
            val height = block.first().y - LINE / 2..block.last().y + LINE / 2
            Block(block.sortedWith(compareBy<Word> { it.y }.thenBy { it.x }).joinToString(" ") { it.text },
                numbers.filter { it.y in height }.sortedBy { it.x }.map { BigDecimal(it.text.replace(".", "").replace(',', '.')) })
        }
    }

    /** Het rapport rondt per fonds af; een paar cent verschil mag. */
    private fun near(a: BigDecimal, b: BigDecimal) = (a - b).abs() <= BigDecimal("0.10")
}
