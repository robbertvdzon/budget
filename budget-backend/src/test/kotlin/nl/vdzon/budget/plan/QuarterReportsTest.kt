package nl.vdzon.budget.plan

import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.common.PDRectangle
import org.apache.pdfbox.pdmodel.font.PDType1Font
import org.apache.pdfbox.pdmodel.font.Standard14Fonts
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.time.LocalDate

/** Een verzonnen kwartaalrapport met dezelfde opbouw en plekken als dat van Brand New Day. Alle cijfers zijn verzonnen. */
object ExampleReport {
    fun pdf(quarter: Int, year: Int, begin: String, flow: String, end: String, result: String, percent: String = "1,00",
        kind: String = "Beleggingsrekening", account: String = "NL00BNDA******1234", fundEnd: String = end): ByteArray {
        val font = PDType1Font(Standard14Fonts.FontName.HELVETICA)
        val out = ByteArrayOutputStream()
        PDDocument().use { doc ->
            fun page(vararg cells: Triple<Int, Double, String>) {
                val page = PDPage(PDRectangle.A4).also(doc::addPage)
                PDPageContentStream(doc, page).use { s ->
                    cells.forEach { (x, y, text) ->
                        s.beginText(); s.setFont(font, 8f); s.newLineAtOffset(x.toFloat(), PDRectangle.A4.height - y.toFloat()); s.showText(text); s.endText()
                    }
                }
            }
            page(Triple(50, 167.5, "Overzicht ${quarter}e kwartaal $year"), Triple(50, 206.5, "$kind $account"), Triple(214, 292.0, "Aantal"), Triple(347, 292.0, "Koers"),
                Triple(55, 334.2, "Aandelenfondsen"),
                // Een fonds waar niets meer in zit.
                Triple(55, 355.7, "Wereldfonds"), Triple(55, 368.7, "Hedged"), Triple(188, 362.2, "0,00"), Triple(253, 362.2, "0,00"), Triple(311, 362.2, "€ 40,00"),
                Triple(378, 362.2, "€ 41,00"), Triple(448, 362.2, "€ 0,00"), Triple(515, 362.2, "€ 0,00"),
                // Een naam over drie regels; het bedrag past niet naast het euroteken en staat eronder.
                Triple(55, 390.2, "Wereldfonds"), Triple(55, 403.2, "Totaal"), Triple(176, 403.2, "1.000,00"), Triple(241, 403.2, "1.100,00"), Triple(311, 403.2, "€ 10,00"),
                Triple(378, 403.2, "€ 11,50"), Triple(459, 396.7, "€"), Triple(526, 396.7, "€"), Triple(55, 416.2, "Duurzaam"), Triple(437, 409.7, begin), Triple(504, 409.7, fundEnd),
                Triple(55, 449.5, "Totaal"), Triple(459, 443.0, "€"), Triple(526, 443.0, "€"), Triple(437, 456.0, begin), Triple(504, 456.0, end))
            page(Triple(50, 167.4, "Rendement"), Triple(55, 288.7, "Wereldfonds"), Triple(55, 301.7, "Totaal"), Triple(177, 301.7, "€ $begin"), Triple(259, 301.7, "€ $flow"),
                Triple(339, 301.7, "€ $end"), Triple(422, 301.7, "€ $result"), Triple(507, 301.7, "$percent %"), Triple(55, 314.7, "Duurzaam"),
                Triple(55, 347.1, "Totaal"), Triple(177, 347.1, "€ $begin"), Triple(259, 347.1, "€ $flow"), Triple(339, 347.1, "€ $end"), Triple(422, 347.1, "€ $result"), Triple(507, 347.1, "$percent %"))
            page(Triple(50, 167.4, "Kosten"), Triple(55, 265.4, "Servicekosten"), Triple(406, 265.4, "€ 10,00"), Triple(523, 265.4, "0,09 %"),
                Triple(55, 479.1, "Totale kosten"), Triple(404, 479.1, "€ 12,50"), Triple(523, 479.1, "0,12 %"))
            doc.save(out)
        }
        return out.toByteArray()
    }
}

class QuarterReportsTest {
    @Test
    fun `leest waarde, inleg, rendement, kosten en fondsen`() {
        val report = QuarterReports.read(ExampleReport.pdf(3, 2026, begin = "10.000,00", flow = "-500,00", end = "12.650,00", result = "3.150,00", percent = "31,50"))
        assertEquals("NL00BNDA******1234", report.account)
        assertEquals(PlaceKind.INVEST, report.kind)
        assertEquals(LocalDate.of(2026, 9, 30), report.until)
        assertEquals(listOf("10000.00", "-500.00", "3150.00", "12650.00", "31.50", "12.50").map(::BigDecimal), listOf(report.begin, report.flow, report.result, report.end, report.percent, report.costs))
        assertEquals(listOf(ReportFund("Wereldfonds Totaal Duurzaam", BigDecimal("1100.00"), BigDecimal("11.50"), BigDecimal("12650.00"))), report.funds)
    }

    @Test
    fun `herkent een pensioenrekening`() {
        val report = QuarterReports.read(ExampleReport.pdf(4, 2025, "1.000,00", "100,00", "1.090,00", "-10,00", kind = "Pensioenrekening-beleggen"))
        assertEquals(PlaceKind.PENSION, report.kind)
        assertEquals(LocalDate.of(2025, 12, 31), report.until)
    }

    @Test
    fun `weigert een rapport dat niet optelt en een andere pdf`() {
        fun refused(pdf: ByteArray) = assertThrows(IllegalArgumentException::class.java) { QuarterReports.read(pdf) }.message!!
        assert("tellen niet op" in refused(ExampleReport.pdf(1, 2026, "1.000,00", "0,00", "1.500,00", "10,00")))
        assert("tellen niet op" in refused(ExampleReport.pdf(1, 2026, "1.000,00", "0,00", "1.010,00", "10,00", fundEnd = "900,00")))
        assertEquals(QuarterReports.UNREADABLE, refused("geen pdf".toByteArray()))
        assertEquals(QuarterReports.UNREADABLE, refused(nl.vdzon.budget.cards.ExampleStatement.october()))
    }
}
