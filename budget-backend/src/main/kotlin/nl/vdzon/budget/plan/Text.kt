package nl.vdzon.budget.plan

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale

private val monthNames = listOf("januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december")
private val dutch = DecimalFormatSymbols(Locale.forLanguageTag("nl-NL"))

// DecimalFormat is niet geschikt voor gelijktijdig gebruik; daarom per keer een eigen.
internal fun euro(amount: BigDecimal): String {
    val rounded = amount.setScale(0, RoundingMode.HALF_UP)
    return (if (rounded.signum() < 0) "−" else "") + "€\u00a0" + DecimalFormat("#,##0", dutch).format(rounded.abs())
}
internal fun percent(rate: BigDecimal) = DecimalFormat("0.00", dutch).format(rate) + "%"
internal fun monthName(month: YearMonth) = monthNames[month.monthValue - 1]
internal fun day(date: LocalDate) = "${date.dayOfMonth} ${monthNames[date.monthValue - 1]} ${date.year}"
