package nl.vdzon.budget.ledger

import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.RowMapper
import org.springframework.jdbc.support.GeneratedKeyHolder
import org.springframework.stereotype.Repository
import java.math.BigDecimal
import java.math.RoundingMode
import java.sql.Date
import java.sql.Statement
import java.sql.Timestamp
import java.sql.Types
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

data class Account(val id: String, val iban: String, val name: String, val label: String, val included: Boolean,
    val balance: BigDecimal?, val balanceAt: Instant?)

data class Category(val id: Long, val name: String, val icon: String, val color: String, val kind: String, val sort: Int,
    val budget: BigDecimal?, val period: String, val sys: String,
    /** Waar de categorie voor bedoeld is. */
    val description: String = "",
    /** F = vaste lasten, V = wisselend, leeg = afgeleid uit het budget (zie [isFixed]). */
    val nature: String = "")

data class Rule(val id: Long, val categoryId: Long, val merchantKey: String = "", val contains: String = "",
    val direction: String = "", val amountMin: BigDecimal? = null, val amountMax: BigDecimal? = null,
    val createdBy: String = "", val createdAt: Instant = Instant.now(),
    /** De korte code van de rekening waarvoor de regel geldt; leeg = alle rekeningen. */
    val account: String = "") {
    /** Alleen "tegenpartij is ..."; de regel die ontstaat als je een tegenpartij indeelt. */
    val merchantOnly get() = merchantKey.isNotBlank() && contains.isBlank() && direction.isBlank() && amountMin == null && amountMax == null && account.isBlank()
}

/**
 * Of een categorie uit vaste lasten bestaat. Zelf gekozen met [Category.nature]; anders afgeleid:
 * vast als de terugkerende posten samen minstens zo groot zijn als het losse bedrag. Bij vaste lasten is
 * "bijna op" geen nieuws: het hele bedrag wordt gewoon afgeschreven.
 */
fun isFixed(c: Category, items: List<BudgetItem>): Boolean = when (c.nature) {
    "F" -> true
    "V" -> false
    else -> {
        val posts = items.filter { it.every > 0 }.fold(BigDecimal.ZERO) { sum, i -> sum + i.amount.divide(BigDecimal(i.every), 4, RoundingMode.HALF_UP) }
        val base = (c.budget ?: BigDecimal.ZERO).let { if (c.period == "Y") it.divide(BigDecimal(12), 4, RoundingMode.HALF_UP) else it }
        posts.signum() > 0 && posts >= base
    }
}

data class Txn(val id: String, val n: Long, val accountId: String, val booked: LocalDate, val amount: BigDecimal,
    val counterparty: String, val counterpartyIban: String, val description: String, val merchantKey: String,
    val merchantName: String, val detail: String, val hint: String, val manualCategoryId: Long?, val categoryId: Long?,
    val source: String, val ruleId: Long?)

/** Een post in het budget: [amount] in de maanden waarin hij valt, bovenop het maandbedrag van de categorie. */
data class BudgetItem(val id: Long, val categoryId: Long, val name: String, val amount: BigDecimal, val every: Int,
    val start: String, val merchantKey: String = "") {
    /** Valt deze post in [month]? Eenmalig ([every] 0) alleen in de startmaand, anders om de [every] maanden vanaf de start. */
    fun due(month: YearMonth): Boolean {
        val first = YearMonth.parse(start)
        return if (every == 0) month == first else !month.isBefore(first) && ChronoUnit.MONTHS.between(first, month) % every == 0L
    }
}

/**
 * Een reeks die de app als vaste last herkende, maar die het niet is. Een leeg [label] geldt voor
 * alles van die tegenpartij in die categorie.
 */
data class NotFixed(val merchantKey: String = "", val categoryId: Long = 0, val label: String = "")

/** Wat een bezuinigingsplan aan een vast bedrag verandert: [amount] 0 is stoppen, anders het lagere bedrag per keer. */
data class PlanItem(val itemId: Long = 0, val amount: BigDecimal = BigDecimal.ZERO)
/** Het wisselende bedrag van een categorie in een plan. */
data class PlanCategory(val categoryId: Long = 0, val budget: BigDecimal = BigDecimal.ZERO, val period: String = "M")
/** Een bezuinigingsplan: een variant van het budget, die pas iets verandert als hij wordt doorgevoerd. */
data class Plan(val id: Long, val name: String, val createdAt: Instant, val items: List<PlanItem>, val categories: List<PlanCategory>)
/** Een vaste last waarmee gestopt is; komt er na [stoppedAt] toch weer een afschrijving, dan meldt de app dat. */
data class Stopped(val id: Long, val merchantKey: String, val categoryId: Long, val name: String, val amount: BigDecimal,
    val stoppedAt: LocalDate, val notifiedOn: LocalDate? = null)

/** Een ingelezen creditcardafschrift: [balance] is wat de kaartmaatschappij daarna van de bankrekening afschrijft. */
data class CardStatementRow(val card: String, val date: LocalDate, val balance: BigDecimal, val lines: Int)

data class PushSubscription(val endpoint: String, val p256dh: String, val auth: String, val userEmail: String, val device: String)
data class Notification(val id: Long, val createdAt: Instant, val kind: String, val title: String, val body: String, val link: String)

@Repository
class LedgerRepository(private val jdbc: JdbcTemplate) {
    private fun java.sql.ResultSet.longOrNull(column: String): Long? = getLong(column).takeUnless { wasNull() }

    // ---- rekeningen
    private val accountMapper = RowMapper { rs, _ ->
        Account(rs.getString("id"), rs.getString("iban"), rs.getString("name"), rs.getString("label"), rs.getBoolean("included"),
            rs.getBigDecimal("balance"), rs.getTimestamp("balance_at")?.toInstant())
    }
    fun accounts(): List<Account> = jdbc.query("select * from account order by name, id", accountMapper)
    fun upsertAccount(id: String, iban: String, name: String, balance: BigDecimal?, balanceAt: Instant?) {
        val updated = jdbc.update("update account set iban = ?, name = ?, balance = coalesce(?, balance), balance_at = coalesce(?, balance_at) where id = ?",
            iban, name, balance, balanceAt?.let(Timestamp::from), id)
        if (updated == 0) jdbc.update("insert into account (id, iban, name, balance, balance_at) values (?, ?, ?, ?, ?)",
            id, iban, name, balance, balanceAt?.let(Timestamp::from))
    }
    fun updateAccount(id: String, label: String, included: Boolean) =
        jdbc.update("update account set label = ?, included = ? where id = ?", label, included, id)

    // ---- categorieën
    private val categoryMapper = RowMapper { rs, _ ->
        Category(rs.getLong("id"), rs.getString("name"), rs.getString("icon"), rs.getString("color"), rs.getString("kind"),
            rs.getInt("sort"), rs.getBigDecimal("budget"), rs.getString("period"), rs.getString("sys"),
            rs.getString("description").orEmpty(), rs.getString("nature"))
    }
    fun categories(): List<Category> = jdbc.query("select * from category order by sort, id", categoryMapper)
    fun insertCategory(c: Category): Long {
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into category (name, icon, color, kind, sort, budget, period, sys, description, nature) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setString(1, c.name); setString(2, c.icon); setString(3, c.color); setString(4, c.kind); setInt(5, c.sort)
                setBigDecimal(6, c.budget); setString(7, c.period); setString(8, c.sys); setString(9, c.description); setString(10, c.nature)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateCategory(c: Category) = jdbc.update("update category set name = ?, icon = ?, color = ?, kind = ?, sort = ?, budget = ?, period = ?, description = ?, nature = ? where id = ?",
        c.name, c.icon, c.color, c.kind, c.sort, c.budget, c.period, c.description, c.nature, c.id)
    /** Zet de standaardtoelichting bij ingebouwde categorieën die er nog nooit een hadden; een eigen of leeggemaakte tekst blijft staan. */
    fun fillDescriptions(bySys: Map<String, String>) {
        bySys.forEach { (sys, text) -> jdbc.update("update category set description = ? where sys = ? and description is null", text, sys) }
        jdbc.update("update category set description = '' where description is null")
    }
    fun deleteCategory(id: Long) = jdbc.update("delete from category where id = ?", id)

    // ---- regels
    private val ruleMapper = RowMapper { rs, _ ->
        Rule(rs.getLong("id"), rs.getLong("category_id"), rs.getString("merchant_key"), rs.getString("contains"), rs.getString("direction"),
            rs.getBigDecimal("amount_min"), rs.getBigDecimal("amount_max"), rs.getString("created_by"), rs.getTimestamp("created_at").toInstant(),
            rs.getString("account"))
    }
    fun rules(): List<Rule> = jdbc.query("select * from rule order by id", ruleMapper)
    /** Met [Rule.id] 0 krijgt de regel een nieuw nummer; anders komt hij met zijn oude nummer terug (ongedaan maken). */
    fun insertRule(r: Rule): Long {
        if (r.id != 0L) {
            jdbc.update("insert into rule (id, category_id, merchant_key, contains, direction, amount_min, amount_max, created_by, created_at, account) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                r.id, r.categoryId, r.merchantKey, r.contains, r.direction, r.amountMin, r.amountMax, r.createdBy, Timestamp.from(r.createdAt), r.account)
            return r.id
        }
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into rule (category_id, merchant_key, contains, direction, amount_min, amount_max, created_by, created_at, account) values (?, ?, ?, ?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setLong(1, r.categoryId); setString(2, r.merchantKey); setString(3, r.contains); setString(4, r.direction)
                setBigDecimal(5, r.amountMin); setBigDecimal(6, r.amountMax); setString(7, r.createdBy); setTimestamp(8, Timestamp.from(r.createdAt))
                setString(9, r.account)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateRule(r: Rule) = jdbc.update("update rule set category_id = ?, merchant_key = ?, contains = ?, direction = ?, amount_min = ?, amount_max = ?, account = ? where id = ?",
        r.categoryId, r.merchantKey, r.contains, r.direction, r.amountMin, r.amountMax, r.account, r.id)
    fun deleteRule(id: Long) = jdbc.update("delete from rule where id = ?", id)

    // ---- posten in het budget
    private val itemMapper = RowMapper { rs, _ ->
        BudgetItem(rs.getLong("id"), rs.getLong("category_id"), rs.getString("name"), rs.getBigDecimal("amount"), rs.getInt("every_months"),
            rs.getString("start_month"), rs.getString("merchant_key"))
    }
    fun items(): List<BudgetItem> = jdbc.query("select * from budget_item order by category_id, start_month, id", itemMapper)
    /** Met [BudgetItem.id] 0 krijgt de post een nieuw nummer; anders komt hij met zijn oude nummer terug (ongedaan maken). */
    fun insertItem(i: BudgetItem): Long {
        if (i.id != 0L) {
            jdbc.update("insert into budget_item (id, category_id, name, amount, every_months, start_month, merchant_key) values (?, ?, ?, ?, ?, ?, ?)",
                i.id, i.categoryId, i.name, i.amount, i.every, i.start, i.merchantKey)
            return i.id
        }
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into budget_item (category_id, name, amount, every_months, start_month, merchant_key) values (?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setLong(1, i.categoryId); setString(2, i.name); setBigDecimal(3, i.amount); setInt(4, i.every); setString(5, i.start); setString(6, i.merchantKey)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateItem(i: BudgetItem) = jdbc.update("update budget_item set category_id = ?, name = ?, amount = ?, every_months = ?, start_month = ?, merchant_key = ? where id = ?",
        i.categoryId, i.name, i.amount, i.every, i.start, i.merchantKey, i.id)
    fun deleteItem(id: Long) = jdbc.update("delete from budget_item where id = ?", id)
    fun moveItems(from: Long, to: Long?) =
        if (to == null) jdbc.update("delete from budget_item where category_id = ?", from)
        else jdbc.update("update budget_item set category_id = ? where category_id = ?", to, from)

    // ---- bezuinigingsplannen
    fun plans(): List<Plan> {
        val items = jdbc.query("select * from plan_item order by plan_id, item_id") { rs, _ -> rs.getLong("plan_id") to PlanItem(rs.getLong("item_id"), rs.getBigDecimal("amount")) }
            .groupBy({ it.first }, { it.second })
        val categories = jdbc.query("select * from plan_category order by plan_id, category_id") { rs, _ ->
            rs.getLong("plan_id") to PlanCategory(rs.getLong("category_id"), rs.getBigDecimal("budget"), rs.getString("period"))
        }.groupBy({ it.first }, { it.second })
        return jdbc.query("select * from plan order by created_at, id") { rs, _ ->
            val id = rs.getLong("id")
            Plan(id, rs.getString("name"), rs.getTimestamp("created_at").toInstant(), items[id].orEmpty(), categories[id].orEmpty())
        }
    }
    /** Bewaart een plan met alles wat erin staat; met [Plan.id] 0 krijgt het een nieuw nummer, anders komt het met zijn oude nummer terug. */
    fun insertPlan(p: Plan): Long {
        val id = if (p.id != 0L) p.id.also { jdbc.update("insert into plan (id, name, created_at) values (?, ?, ?)", it, p.name, Timestamp.from(p.createdAt)) }
        else GeneratedKeyHolder().also { keys ->
            jdbc.update({ con ->
                con.prepareStatement("insert into plan (name, created_at) values (?, ?)", arrayOf("id")).apply { setString(1, p.name); setTimestamp(2, Timestamp.from(p.createdAt)) }
            }, keys)
        }.key!!.toLong()
        p.items.forEach { putPlanItem(id, it.itemId, it.amount) }
        p.categories.forEach { putPlanCategory(id, it.categoryId, it.budget, it.period) }
        return id
    }
    fun renamePlan(id: Long, name: String) = jdbc.update("update plan set name = ? where id = ?", name, id)
    fun deletePlan(id: Long) {
        jdbc.update("delete from plan_item where plan_id = ?", id)
        jdbc.update("delete from plan_category where plan_id = ?", id)
        jdbc.update("delete from plan where id = ?", id)
    }
    /** Zet wat het plan met een vast bedrag doet; zonder [amount] geldt weer het bedrag uit het budget. */
    fun putPlanItem(planId: Long, itemId: Long, amount: BigDecimal?) {
        jdbc.update("delete from plan_item where plan_id = ? and item_id = ?", planId, itemId)
        if (amount != null) jdbc.update("insert into plan_item (plan_id, item_id, amount) values (?, ?, ?)", planId, itemId, amount)
    }
    fun putPlanCategory(planId: Long, categoryId: Long, budget: BigDecimal?, period: String) {
        jdbc.update("delete from plan_category where plan_id = ? and category_id = ?", planId, categoryId)
        if (budget != null) jdbc.update("insert into plan_category (plan_id, category_id, budget, period) values (?, ?, ?, ?)", planId, categoryId, budget, period)
    }
    /** Ruimt op wat in een plan naar iets verwijst dat niet meer bestaat: een vast bedrag dat weg is, een categorie die geen uitgaven meer heeft. */
    fun cleanPlans() {
        jdbc.update("delete from plan_item where item_id not in (select id from budget_item)")
        jdbc.update("delete from plan_category where category_id not in (select id from category where kind = 'EXPENSE')")
    }

    // ---- creditcardafschriften
    /** Bewaart dat een afschrift is ingelezen; nog een keer inlezen werkt het bij. */
    fun putCardStatement(card: String, date: LocalDate, number: String, balance: BigDecimal, lines: Int, importedAt: Instant) {
        jdbc.update("delete from card_statement where card = ? and statement_date = ?", card, Date.valueOf(date))
        jdbc.update("insert into card_statement (card, statement_date, number, balance, lines, imported_at) values (?, ?, ?, ?, ?, ?)",
            card, Date.valueOf(date), number, balance, lines, Timestamp.from(importedAt))
    }
    fun cardStatements(): List<CardStatementRow> = jdbc.query("select * from card_statement order by statement_date desc, card") { rs, _ ->
        CardStatementRow(rs.getString("card"), rs.getDate("statement_date").toLocalDate(), rs.getBigDecimal("balance"), rs.getInt("lines"))
    }

    // ---- gestopte vaste lasten
    fun stopped(): List<Stopped> = jdbc.query("select * from stopped order by stopped_at, id") { rs, _ ->
        Stopped(rs.getLong("id"), rs.getString("merchant_key"), rs.getLong("category_id"), rs.getString("name"), rs.getBigDecimal("amount"),
            rs.getDate("stopped_at").toLocalDate(), rs.getDate("notified_on")?.toLocalDate())
    }
    /** Met [Stopped.id] 0 krijgt de regel een nieuw nummer; anders komt hij met zijn oude nummer terug (ongedaan maken). */
    fun insertStopped(row: Stopped): Long {
        if (row.id != 0L) {
            jdbc.update("insert into stopped (id, merchant_key, category_id, name, amount, stopped_at, notified_on) values (?, ?, ?, ?, ?, ?, ?)",
                row.id, row.merchantKey, row.categoryId, row.name, row.amount, Date.valueOf(row.stoppedAt), row.notifiedOn?.let(Date::valueOf))
            return row.id
        }
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into stopped (merchant_key, category_id, name, amount, stopped_at) values (?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setString(1, row.merchantKey); setLong(2, row.categoryId); setString(3, row.name); setBigDecimal(4, row.amount); setDate(5, Date.valueOf(row.stoppedAt))
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun deleteStopped(id: Long) = jdbc.update("delete from stopped where id = ?", id)
    fun markStopped(id: Long, notifiedOn: LocalDate) = jdbc.update("update stopped set notified_on = ? where id = ?", Date.valueOf(notifiedOn), id)

    // ---- geen vaste last
    fun notFixed(): List<NotFixed> = jdbc.query("select * from not_fixed order by merchant_key, category_id, label") { rs, _ ->
        NotFixed(rs.getString("merchant_key"), rs.getLong("category_id"), rs.getString("label"))
    }
    fun insertNotFixed(n: NotFixed) = jdbc.update("insert into not_fixed (merchant_key, category_id, label) values (?, ?, ?)", n.merchantKey, n.categoryId, n.label)
    fun deleteNotFixed(n: NotFixed) = jdbc.update("delete from not_fixed where merchant_key = ? and category_id = ? and label = ?", n.merchantKey, n.categoryId, n.label)
    /** Bij het opheffen van een categorie: mee naar [to], of weg. Wat daar al staat, blijft staan. */
    fun moveNotFixed(from: Long, to: Long?) {
        val all = notFixed()
        val taken = all.filter { it.categoryId == to }.map { it.merchantKey to it.label }.toSet()
        all.filter { it.categoryId == from }.forEach { row ->
            deleteNotFixed(row)
            if (to != null && (row.merchantKey to row.label) !in taken) insertNotFixed(row.copy(categoryId = to))
        }
    }

    // ---- wisselende tegenpartijen
    fun mixed(): Set<String> = jdbc.queryForList("select merchant_key from merchant where mixed", String::class.java).toSet()
    fun knownMerchants(): Set<String> = jdbc.queryForList("select merchant_key from merchant", String::class.java).toSet()
    fun setMixed(key: String, mixed: Boolean) {
        if (jdbc.update("update merchant set mixed = ? where merchant_key = ?", mixed, key) == 0)
            jdbc.update("insert into merchant (merchant_key, mixed) values (?, ?)", key, mixed)
    }

    // ---- transacties
    private val txnMapper = RowMapper { rs, _ ->
        Txn(rs.getString("id"), rs.getLong("n"), rs.getString("account_id"), rs.getDate("booked").toLocalDate(), rs.getBigDecimal("amount"),
            rs.getString("counterparty"), rs.getString("counterparty_iban"), rs.getString("description"), rs.getString("merchant_key"),
            rs.getString("merchant_name"), rs.getString("detail"), rs.getString("hint"), rs.longOrNull("manual_category_id"),
            rs.longOrNull("category_id"), rs.getString("source"), rs.longOrNull("rule_id"))
    }
    fun transactions(): List<Txn> = jdbc.query("select * from txn order by booked, n", txnMapper)
    fun transactionCount(): Int = jdbc.queryForObject("select count(*) from txn", Int::class.java) ?: 0
    fun latestBooked(): LocalDate? = jdbc.queryForObject("select max(booked) from txn", Date::class.java)?.toLocalDate()
    fun insertTxn(t: Txn, firstSeen: Instant) = jdbc.update(
        "insert into txn (id, account_id, booked, amount, counterparty, counterparty_iban, description, merchant_key, merchant_name, detail, hint, first_seen) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        t.id, t.accountId, Date.valueOf(t.booked), t.amount, t.counterparty, t.counterpartyIban, t.description, t.merchantKey, t.merchantName,
        t.detail, t.hint, Timestamp.from(firstSeen))
    fun updateTxnFacts(t: Txn) = jdbc.update(
        "update txn set account_id = ?, booked = ?, amount = ?, counterparty = ?, counterparty_iban = ?, description = ?, merchant_key = ?, merchant_name = ?, detail = ?, hint = ? where id = ?",
        t.accountId, Date.valueOf(t.booked), t.amount, t.counterparty, t.counterpartyIban, t.description, t.merchantKey, t.merchantName, t.detail, t.hint, t.id)
    fun updateOutcomes(rows: List<Txn>) {
        if (rows.isEmpty()) return
        jdbc.batchUpdate("update txn set category_id = ?, source = ?, rule_id = ? where id = ?", rows, 500) { ps, t ->
            if (t.categoryId == null) ps.setNull(1, Types.BIGINT) else ps.setLong(1, t.categoryId)
            ps.setString(2, t.source)
            if (t.ruleId == null) ps.setNull(3, Types.BIGINT) else ps.setLong(3, t.ruleId)
            ps.setString(4, t.id)
        }
    }
    fun setManual(ns: Collection<Long>, categoryId: Long?) {
        if (ns.isEmpty()) return
        jdbc.batchUpdate("update txn set manual_category_id = ? where n = ?", ns.toList(), 500) { ps, n ->
            if (categoryId == null) ps.setNull(1, Types.BIGINT) else ps.setLong(1, categoryId)
            ps.setLong(2, n)
        }
    }
    fun moveManual(from: Long, to: Long?) = jdbc.update("update txn set manual_category_id = ? where manual_category_id = ?", to, from)
    fun moveRules(from: Long, to: Long?) =
        if (to == null) jdbc.update("delete from rule where category_id = ?", from)
        else jdbc.update("update rule set category_id = ? where category_id = ?", to, from)

    // ---- instellingen
    fun settings(): Map<String, String> = jdbc.query("select name, val from setting") { rs, _ -> rs.getString(1) to rs.getString(2) }.toMap()
    fun setting(name: String): String? = jdbc.query("select val from setting where name = ?", { rs, _ -> rs.getString(1) }, name).firstOrNull()
    fun putSetting(name: String, value: String) {
        if (jdbc.update("update setting set val = ? where name = ?", value, name) == 0)
            jdbc.update("insert into setting (name, val) values (?, ?)", name, value)
    }

    // ---- meldingen
    private val notificationMapper = RowMapper { rs, _ ->
        Notification(rs.getLong("id"), rs.getTimestamp("created_at").toInstant(), rs.getString("kind"), rs.getString("title"),
            rs.getString("body"), rs.getString("link"))
    }
    fun notifications(limit: Int = 50): List<Notification> =
        jdbc.query("select * from notification order by id desc limit ?", notificationMapper, limit)
    fun insertNotification(kind: String, title: String, body: String, link: String, at: Instant): Long {
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into notification (created_at, kind, title, body, link) values (?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setTimestamp(1, Timestamp.from(at)); setString(2, kind); setString(3, title); setString(4, body); setString(5, link)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    /** Legt vast dat deze grens gemeld is; false als dat al zo was. */
    fun markAlert(periodKey: String, categoryId: Long, level: Int): Boolean {
        val exists = (jdbc.queryForObject("select count(*) from alert_state where period_key = ? and category_id = ? and level = ?",
            Int::class.java, periodKey, categoryId, level) ?: 0) > 0
        if (!exists) jdbc.update("insert into alert_state (period_key, category_id, level) values (?, ?, ?)", periodKey, categoryId, level)
        return !exists
    }
    fun clearAlert(periodKey: String, categoryId: Long, level: Int) =
        jdbc.update("delete from alert_state where period_key = ? and category_id = ? and level = ?", periodKey, categoryId, level)

    fun subscriptions(): List<PushSubscription> = jdbc.query("select * from push_subscription") { rs, _ ->
        PushSubscription(rs.getString("endpoint"), rs.getString("p256dh"), rs.getString("auth"), rs.getString("user_email"), rs.getString("device"))
    }
    fun saveSubscription(s: PushSubscription, at: Instant) {
        if (jdbc.update("update push_subscription set p256dh = ?, auth = ?, user_email = ?, device = ?, failures = 0 where endpoint = ?",
                s.p256dh, s.auth, s.userEmail, s.device, s.endpoint) == 0)
            jdbc.update("insert into push_subscription (endpoint, p256dh, auth, user_email, device, created_at) values (?, ?, ?, ?, ?, ?)",
                s.endpoint, s.p256dh, s.auth, s.userEmail, s.device, Timestamp.from(at))
    }
    fun deleteSubscription(endpoint: String) = jdbc.update("delete from push_subscription where endpoint = ?", endpoint)
    fun subscriptionFailed(endpoint: String) = jdbc.update("update push_subscription set failures = failures + 1 where endpoint = ?", endpoint)
}
