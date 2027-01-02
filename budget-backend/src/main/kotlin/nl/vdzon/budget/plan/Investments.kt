package nl.vdzon.budget.plan

import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import java.sql.Date
import java.time.LocalDate

/** Wat er met één ingestuurd rapport is gebeurd; dezelfde vorm als bij een creditcardafschrift. */
data class ReportImport(val file: String, val ok: Boolean, val message: String, val date: String? = null, val added: Int = 0, val known: Int = 0)

/** Een rekening met alle ingelezen kwartalen, van oud naar nieuw. */
data class Investment(val account: String, val placeId: Long, val name: String, val kind: PlaceKind, val reports: List<QuarterReport>)

/** Beleggingen en pensioen: leest kwartaalrapporten in en houdt de stand ervan bij in de vooruitblik. */
@Service
class InvestmentService(private val jdbc: JdbcTemplate, private val tx: TransactionTemplate, private val plan: PlanRepository) {
    private val log = LoggerFactory.getLogger(javaClass)

    fun investments(): List<Investment> {
        val funds = jdbc.query("select report_id, name, units, price, end_value from investment_fund order by report_id, seq") { rs, _ ->
            rs.getLong(1) to ReportFund(rs.getString(2), rs.getBigDecimal(3), rs.getBigDecimal(4), rs.getBigDecimal(5)) }.groupBy({ it.first }, { it.second })
        val reports = { account: String, kind: PlaceKind ->
            jdbc.query("select * from investment_report where account = ? order by report_year, report_quarter", { rs, _ ->
                QuarterReport(account, kind, rs.getInt("report_year"), rs.getInt("report_quarter"), rs.getBigDecimal("begin_value"), rs.getBigDecimal("flow"),
                    rs.getBigDecimal("result"), rs.getBigDecimal("end_value"), rs.getBigDecimal("percent"), rs.getBigDecimal("costs"), funds[rs.getLong("id")].orEmpty())
            }, account)
        }
        return plan.places().filter { it.reportAccount != null }.map { Investment(it.reportAccount!!, it.id, it.name, it.kind, reports(it.reportAccount, it.kind)) }
    }

    fun import(file: String, pdf: ByteArray): ReportImport {
        val name = file.substringAfterLast('/').substringAfterLast('\\').take(100)
        val report = try { QuarterReports.read(pdf) } catch (e: IllegalArgumentException) {
            return ReportImport(name, false, e.message ?: QuarterReports.UNREADABLE)
        } catch (e: Exception) {
            log.warn("Kwartaalrapport lezen mislukt: {}", e.javaClass.simpleName)
            return ReportImport(name, false, QuarterReports.UNREADABLE)
        }
        val known = save(report)
        val what = if (report.kind == PlaceKind.PENSION) "pensioen" else "beleggingen"
        return ReportImport(name, true, "${report.quarter}e kwartaal ${report.year} van je $what ${if (known) "was al ingelezen" else "ingelezen"}.", null, if (known) 0 else 1, if (known) 1 else 0)
    }

    /** Geeft terug of dit kwartaal er al in stond; dan vervangt het nieuwe rapport het oude. */
    @Synchronized
    private fun save(r: QuarterReport): Boolean = tx.execute {
        val known = jdbc.update("delete from investment_report where account = ? and report_year = ? and report_quarter = ?", r.account, r.year, r.quarter) > 0
        jdbc.update("insert into investment_report (account, report_year, report_quarter, begin_value, flow, result, end_value, percent, costs) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            r.account, r.year, r.quarter, r.begin, r.flow, r.result, r.end, r.percent, r.costs)
        val id = jdbc.queryForObject("select id from investment_report where account = ? and report_year = ? and report_quarter = ?", Long::class.java, r.account, r.year, r.quarter)
        r.funds.forEachIndexed { i, f -> jdbc.update("insert into investment_fund (report_id, seq, name, units, price, end_value) values (?, ?, ?, ?, ?, ?)", id, i, f.name.take(120), f.units, f.price, f.value) }
        place(r)
        known
    }!!

    /** De stand in de vooruitblik volgt het nieuwste rapport, tenzij je daarna zelf iets hebt ingevuld. */
    private fun place(r: QuarterReport) {
        val place = plan.places().firstOrNull { it.reportAccount == r.account }
        val on: LocalDate? = place?.balanceOn
        if (place == null) jdbc.update("insert into money_place (name, kind, balance, balance_on, report_account) values (?, ?, ?, ?, ?)",
            if (r.kind == PlaceKind.PENSION) "Pensioen Brand New Day" else "Beleggingen Brand New Day", r.kind.name, r.end, Date.valueOf(r.until), r.account)
        else if (on == null || r.until >= on) jdbc.update("update money_place set balance = ?, balance_on = ? where id = ?", r.end, Date.valueOf(r.until), place.id)
    }

    /** Haalt een plek weg, met de rapporten die erbij horen. */
    fun deletePlace(id: Long) {
        tx.executeWithoutResult {
            plan.places().firstOrNull { it.id == id && it.accountId == null }?.reportAccount?.let { jdbc.update("delete from investment_report where account = ?", it) }
            plan.deletePlace(id)
        }
    }
}
