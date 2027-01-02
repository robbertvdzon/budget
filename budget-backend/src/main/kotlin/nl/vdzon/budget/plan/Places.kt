package nl.vdzon.budget.plan

import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Repository
import java.math.BigDecimal
import java.math.RoundingMode
import java.sql.Date
import java.time.LocalDate
import java.time.YearMonth

/** Waar geld op een plek voor bedoeld is. */
enum class PlaceKind {
    /** Hier gaan de betalingen vanaf en komt het inkomen binnen. */
    PAY,
    /** Spaargeld dat je direct kunt gebruiken; telt niet mee voor het minimum op de betaalrekeningen. */
    RESERVE,
    /** Beleggingen: vermogen, maar niet direct te gebruiken. */
    INVEST,
    /** Pensioen: staat vast. */
    PENSION,
    /** Telt nergens mee. */
    OUT,
}

/** Een plek met geld: een gekoppelde rekening ([accountId]) of een die je zelf bijhoudt. */
data class Place(val id: Long, val accountId: String?, val name: String, val kind: PlaceKind, val balance: BigDecimal?,
    val balanceOn: LocalDate?, val rate: BigDecimal?,
    /** Tot dit bedrag geldt [rate]. */
    val rateLimit: BigDecimal?,
    /** Tot en met deze dag geldt [rate]. */
    val rateUntil: LocalDate?,
    /** De rente na [rateUntil], en over het geld boven [rateLimit]. */
    val rateAfter: BigDecimal?, val rateChecked: LocalDate?,
    /** Het rekeningnummer op de kwartaalrapporten waar de stand uit komt; zie [InvestmentService]. */
    val reportAccount: String? = null) {

    val amount: BigDecimal get() = balance ?: BigDecimal.ZERO

    /** De rente op [day] over de eerstvolgende euro als er [at] staat; `null` = onbekend. */
    fun rateFor(at: BigDecimal, day: LocalDate): BigDecimal? = when {
        rate == null -> null
        rateUntil != null && day > rateUntil -> rateAfter
        rateLimit != null && at >= rateLimit -> rateAfter
        else -> rate
    }

    /** Hoeveel er nog bij kan tegen de rente van nu; `null` = onbeperkt. */
    fun room(day: LocalDate): BigDecimal? =
        if (rateLimit == null || (rateUntil != null && day > rateUntil)) null else (rateLimit - amount).max(BigDecimal.ZERO)

    /** Wat dit bij de stand en de rente van [day] per jaar oplevert. */
    fun yearly(day: LocalDate): BigDecimal? {
        if (rate == null) return null
        val expired = rateUntil != null && day > rateUntil
        val first = if (expired) BigDecimal.ZERO else rateLimit?.min(amount) ?: amount
        return (first * rate + (amount - first) * (rateAfter ?: BigDecimal.ZERO)).divide(BigDecimal(100), 2, RoundingMode.HALF_UP)
    }
}

/** Iets dat buiten het budget om bij komt of af gaat; [amount] is negatief als het af gaat. */
data class Extra(val id: Long = 0, val name: String = "", val amount: BigDecimal = BigDecimal.ZERO,
    /** Om de hoeveel maanden; 0 = eenmalig. */
    val every: Int = 1, val start: String = "", val end: String = "", val day: Int = 1) {
    fun inMonth(month: YearMonth): Boolean {
        val first = YearMonth.parse(start)
        if (month < first || (end.isNotEmpty() && month > YearMonth.parse(end))) return false
        val distance = (month.year - first.year) * 12 + month.monthValue - first.monthValue
        return if (every == 0) distance == 0 else distance % every == 0
    }
}

@Repository
class PlanRepository(private val jdbc: JdbcTemplate) {
    fun places(): List<Place> = jdbc.query("select * from money_place order by id") { rs, _ ->
        Place(rs.getLong("id"), rs.getString("account_id"), rs.getString("name"), PlaceKind.valueOf(rs.getString("kind")), rs.getBigDecimal("balance"),
            rs.getDate("balance_on")?.toLocalDate(), rs.getBigDecimal("rate"), rs.getBigDecimal("rate_limit"), rs.getDate("rate_until")?.toLocalDate(),
            rs.getBigDecimal("rate_after"), rs.getDate("rate_checked")?.toLocalDate(), rs.getString("report_account"))
    }

    fun savePlace(p: Place) {
        val values = arrayOf<Any?>(p.accountId, p.name, p.kind.name, p.balance, p.balanceOn?.let(Date::valueOf), p.rate, p.rateLimit,
            p.rateUntil?.let(Date::valueOf), p.rateAfter, p.rateChecked?.let(Date::valueOf))
        if (p.id == 0L) jdbc.update("insert into money_place (account_id, name, kind, balance, balance_on, rate, rate_limit, rate_until, rate_after, rate_checked) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", *values)
        else jdbc.update("update money_place set account_id = ?, name = ?, kind = ?, balance = ?, balance_on = ?, rate = ?, rate_limit = ?, rate_until = ?, rate_after = ?, rate_checked = ? where id = ?", *values, p.id)
    }
    fun deletePlace(id: Long) = jdbc.update("delete from money_place where id = ? and account_id is null", id)

    /** Bij welke bank een gekoppelde rekening hoort. */
    fun banks(): Map<String, String> = jdbc.query("select account_id, bank from bank_link") { rs, _ -> rs.getString(1) to rs.getString(2) }.toMap()
    fun consents(): List<Pair<String, LocalDate>> = jdbc.query("select bank, min(valid_until) from bank_link group by bank") { rs, _ ->
        rs.getString(1) to rs.getTimestamp(2).toLocalDateTime().toLocalDate() }

    fun extras(): List<Extra> = jdbc.query("select * from plan_extra order by start_month, id") { rs, _ ->
        Extra(rs.getLong("id"), rs.getString("name"), rs.getBigDecimal("amount"), rs.getInt("every_months"), rs.getString("start_month"),
            rs.getString("end_month"), rs.getInt("pay_day"))
    }
    fun saveExtra(e: Extra) {
        if (e.id == 0L) jdbc.update("insert into plan_extra (name, amount, every_months, start_month, end_month, pay_day) values (?, ?, ?, ?, ?, ?)",
            e.name, e.amount, e.every, e.start, e.end, e.day)
        else jdbc.update("update plan_extra set name = ?, amount = ?, every_months = ?, start_month = ?, end_month = ?, pay_day = ? where id = ?",
            e.name, e.amount, e.every, e.start, e.end, e.day, e.id)
    }
    fun deleteExtra(id: Long) = jdbc.update("delete from plan_extra where id = ?", id)
}
