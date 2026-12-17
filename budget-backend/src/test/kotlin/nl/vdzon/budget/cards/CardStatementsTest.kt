package nl.vdzon.budget.cards

import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.common.PDRectangle
import org.apache.pdfbox.pdmodel.font.PDType1Font
import org.apache.pdfbox.pdmodel.font.Standard14Fonts
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.time.LocalDate

/**
 * Een verzonnen afschrift met dezelfde opbouw als dat van ICS: dezelfde kopjes en dezelfde plek
 * van de kolommen. Alle namen, nummers en bedragen zijn verzonnen.
 */
object ExampleStatement {
    /** Eén regel van de tabel: datums, omschrijving, plaats, land, vreemde valuta, bedrag en Af of Bij. */
    data class Row(val date: String, val booked: String, val merchant: String, val place: String = "", val country: String = "",
        val foreign: String = "", val amount: String, val sign: String = "Af")

    fun pdf(date: String, previous: String, spent: String, balance: String, card: String, pages: List<List<Row>>, collected: Row? = null): ByteArray {
        val font = PDType1Font(Standard14Fonts.FontName.HELVETICA)
        val out = ByteArrayOutputStream()
        PDDocument().use { doc ->
            pages.forEachIndexed { index, rows ->
                val page = PDPage(PDRectangle.A4).also(doc::addPage)
                PDPageContentStream(doc, page).use { stream ->
                    fun put(x: Float, y: Float, text: String) {
                        stream.beginText(); stream.setFont(font, 8f); stream.newLineAtOffset(x, PDRectangle.A4.height - y); stream.showText(text); stream.endText()
                    }
                    fun right(xEnd: Float, y: Float, text: String) = put(xEnd - font.getStringWidth(text) / 1000 * 8f, y, text)
                    put(59f, 117f, "Datum"); put(176f, 117f, "ICS-klantnummer"); put(293f, 117f, "Volgnummer"); put(410f, 117f, "Bladnummer")
                    put(59f, 128f, date); put(176f, 128f, "12345678901"); put(293f, 128f, "10"); put(410f, 128f, "${index + 1} van ${pages.size}")
                    put(59f, 141f, "Vorig openstaand saldo"); put(176f, 141f, "Totaal ontvangen betalingen"); put(293f, 141f, "Totaal nieuwe uitgaven"); put(410f, 141f, "Nieuw openstaand saldo")
                    put(59f, 152f, "€ $previous"); put(157f, 152f, "Af"); put(176f, 152f, "€ $previous"); put(273f, 152f, "Bij")
                    put(293f, 152f, "€ $spent"); put(391f, 152f, "Af"); put(410f, 152f, "€ $balance"); put(508f, 152f, "Af")
                    put(60f, 190f, "Datum"); put(104f, 190f, "Datum"); put(152f, 190f, "Omschrijving"); put(401f, 190f, "Bedrag in"); put(478f, 190f, "Bedrag")
                    put(60f, 199f, "transactie"); put(104f, 199f, "boeking"); put(401f, 199f, "vreemde valuta"); put(478f, 199f, "in euro's")
                    var y = 214f
                    fun line(row: Row) {
                        put(60f, y, row.date); put(104f, y, row.booked); put(152f, y, row.merchant)
                        if (row.place.isNotEmpty()) put(284f, y, row.place)
                        if (row.country.isNotEmpty()) put(369f, y, row.country)
                        if (row.foreign.isNotEmpty()) put(401f, y, row.foreign)
                        right(515f, y, row.amount); put(535f, y, row.sign)
                        y += 12f
                        if (row.foreign.isNotEmpty()) { put(152f, y, "Wisselkoers ${row.foreign.takeLast(3)}"); put(284f, y, "1,11421"); y += 12f }
                    }
                    if (index == 0) {
                        collected?.let(::line)
                        put(60f, y, "Uw Card met als laatste vier cijfers $card"); y += 12f
                        put(60f, y, "J. JANSEN"); y += 15f
                    }
                    rows.forEach(::line)
                    put(60f, y + 20f, "Het totale saldo van € $balance wordt rond de zesde van uw rekening afgeschreven.")
                }
            }
            doc.save(out)
        }
        return out.toByteArray()
    }

    /** Het afschrift van oktober 2026: zes regels op twee pagina's, samen 180,45 aan aankopen. */
    fun october(): ByteArray = pdf("1 oktober 2026", previous = "250,00", spent = "180,45", balance = "180,45", card = "9999",
        collected = Row("06 sep.", "07 sep.", "GEINCASSEERD VORIG SALDO", amount = "250,00", sign = "Bij"),
        pages = listOf(
            listOf(
                Row("28 aug.", "01 sep.", "PROEFWINKEL*BESTELLING 12", "AMSTERDAM", "NLD", amount = "12,50"),
                Row("03 sep.", "04 sep.", "VOORBEELD CLOUD", "SAN FRANCISCO", "USA", foreign = "20,00 USD", amount = "17,95"),
                Row("10 sep.", "11 sep.", "PROEFWINKEL", "AMSTERDAM", "NLD", amount = "5,00", sign = "Bij"),
                Row("15 sep.", "16 sep.", "KOFFIEBAR TEST", "UTRECHT", "NLD", amount = "3,50"),
                Row("15 sep.", "16 sep.", "KOFFIEBAR TEST", "UTRECHT", "NLD", amount = "3,50"),
            ),
            listOf(Row("29 sep.", "30 sep.", "LANGE NAAM VAN EEN WINKEL", "ROTTERDAM", "NLD", amount = "1.143,00").copy(amount = "143,00")),
        ))
}

class CardStatementsTest {
    @Test
    fun `leest de regels van een afschrift met hun kolommen`() {
        val statement = CardStatements.read(ExampleStatement.october())
        assertEquals(LocalDate.of(2026, 10, 1), statement.date)
        assertEquals("10", statement.number)
        assertEquals(BigDecimal("180.45"), statement.balance)
        // De betaling van het vorige saldo is geen aankoop; de regels van pagina twee horen erbij.
        assertEquals(listOf("PROEFWINKEL*BESTELLING 12", "VOORBEELD CLOUD", "PROEFWINKEL", "KOFFIEBAR TEST", "KOFFIEBAR TEST", "LANGE NAAM VAN EEN WINKEL"), statement.lines.map { it.merchant })
        assertEquals(listOf("AMSTERDAM", "SAN FRANCISCO", "AMSTERDAM", "UTRECHT", "UTRECHT", "ROTTERDAM"), statement.lines.map { it.place })
        assertEquals(listOf("NLD", "USA", "NLD", "NLD", "NLD", "NLD"), statement.lines.map { it.country })
        assertEquals(listOf("-12.50", "-17.95", "5.00", "-3.50", "-3.50", "-143.00"), statement.lines.map { it.amount.toPlainString() })
        assertEquals("20,00 USD", statement.lines[1].foreign)
        assertEquals(LocalDate.of(2026, 8, 28), statement.lines[0].date)
        assertEquals(LocalDate.of(2026, 9, 1), statement.lines[0].booked)
        assertTrue(statement.lines.all { it.card == "9999" })
    }

    @Test
    fun `een aankoop in december op het afschrift van januari hoort bij het jaar ervoor`() {
        val pdf = ExampleStatement.pdf("4 januari 2027", previous = "0,00", spent = "30,00", balance = "30,00", card = "9999", pages = listOf(listOf(
            ExampleStatement.Row("28 dec.", "29 dec.", "PROEFWINKEL", "AMSTERDAM", "NLD", amount = "10,00"),
            ExampleStatement.Row("02 jan.", "03 jan.", "PROEFWINKEL", "AMSTERDAM", "NLD", amount = "20,00"))))
        assertEquals(listOf(LocalDate.of(2026, 12, 28), LocalDate.of(2027, 1, 2)), CardStatements.read(pdf).lines.map { it.date })
    }

    @Test
    fun `weigert een afschrift waarvan de regels niet optellen tot het totaal`() {
        val pdf = ExampleStatement.pdf("1 oktober 2026", previous = "0,00", spent = "99,00", balance = "99,00", card = "9999", pages = listOf(listOf(
            ExampleStatement.Row("28 sep.", "29 sep.", "PROEFWINKEL", "AMSTERDAM", "NLD", amount = "10,00"))))
        val error = assertThrows(IllegalArgumentException::class.java) { CardStatements.read(pdf) }
        assertTrue(error.message!!.contains("niet alle regels"))
    }

    @Test
    fun `weigert een bestand dat geen afschrift is`() {
        assertEquals(CardStatements.UNREADABLE, assertThrows(IllegalArgumentException::class.java) { CardStatements.read("geen pdf".toByteArray()) }.message)
        val other = ByteArrayOutputStream().also { out -> PDDocument().use { doc -> doc.addPage(PDPage()); doc.save(out) } }.toByteArray()
        assertEquals(CardStatements.UNREADABLE, assertThrows(IllegalArgumentException::class.java) { CardStatements.read(other) }.message)
    }
}
