package nl.vdzon.budget.ledger

import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.RowMapper
import org.springframework.jdbc.support.GeneratedKeyHolder
import org.springframework.stereotype.Repository
import java.math.BigDecimal
import java.sql.Date
import java.sql.Statement
import java.sql.Timestamp
import java.sql.Types
import java.time.Instant
import java.time.LocalDate

data class Account(val id: String, val iban: String, val name: String, val label: String, val included: Boolean,
    val balance: BigDecimal?, val balanceAt: Instant?)

data class Category(val id: Long, val name: String, val icon: String, val color: String, val kind: String, val sort: Int, val sys: String,
    /** Waar de categorie voor bedoeld is. */
    val description: String = "")

/**
 * Een regel deelt betalingen in bij een post. [categoryId] volgt uit de post; hij staat er voor het gemak bij
 * (en zodat de kolom in de database gevuld blijft).
 */
data class Rule(val id: Long, val postId: Long, val categoryId: Long = 0, val merchantKey: String = "", val contains: String = "",
    val direction: String = "", val amountMin: BigDecimal? = null, val amountMax: BigDecimal? = null,
    val createdBy: String = "", val createdAt: Instant = Instant.now(),
    /** De korte code van de rekening waarvoor de regel geldt; leeg = alle rekeningen. */
    val account: String = "") {
    /** Alleen "tegenpartij is ..."; de regel die ontstaat als je een tegenpartij indeelt. */
    val merchantOnly get() = merchantKey.isNotBlank() && contains.isBlank() && direction.isBlank() && amountMin == null && amountMax == null && account.isBlank()
}

/**
 * Een post: één soort kosten (of inkomsten) binnen een categorie. Elke categorie heeft precies één post
 * "Overig" ([type] O) voor alles wat nergens anders bij hoort. Verder terugkerend (R, om de [every]
 * maanden, 0 = elke maand een ander bedrag) of eenmalig (E). Een terugkerende post zonder vaste maanden
 * heeft [times]: zoveel keer per jaar (de kapper, 10 keer), op wisselende momenten; 0 = niet van toepassing.
 */
data class Post(val id: Long, val categoryId: Long, val name: String, val description: String = "", val type: String = RECURRING,
    /** Verplicht, basis, comfort, luxe of zeer luxe; leeg = niet ingevuld. */
    val level: String = "",
    /** AUTO = automatische afschrijving, MANUAL = zelf betalen; leeg = niet ingevuld. */
    val payment: String = "",
    val every: Int = 1, val start: String = "", val end: String = "", val sort: Int = 0,
    /** Wat een modaal gezin hieraan kwijt is, per maand, met de datum waarop dat is bepaald. */
    val householdAmount: BigDecimal? = null, val householdAt: LocalDate? = null,
    /** Tot wanneer betalingen na het einde al gemeld zijn. */
    val notifiedOn: LocalDate? = null,
    val times: Int = 0,
    /** Uitzoeken of hier op te besparen valt, met wat je wilt uitzoeken. */
    val saveCheck: Boolean = false, val saveNote: String = "",
    ) {
    companion object {
        const val RECURRING = "R"
        const val ONCE = "E"
        const val OTHER = "O"
        val LEVELS = setOf("", "VERPLICHT", "BASIS", "COMFORT", "LUXE", "ZEER_LUXE")
    }
}

/** Wat een budget per maand voor een post reserveert: [months] zijn januari tot en met december. */
data class BudgetLine(val postId: Long, val months: List<BigDecimal>)
/** Een budget: een verwachting per post per maand. Het actieve budget is het budget voor de meldingen. */
data class Budget(val id: Long, val name: String, val year: Int, val active: Boolean, val basedOn: Long?, val sort: Int, val lines: List<BudgetLine>)

data class Txn(val id: String, val n: Long, val accountId: String, val booked: LocalDate, val amount: BigDecimal,
    val counterparty: String, val counterpartyIban: String, val description: String, val merchantKey: String,
    val merchantName: String, val detail: String, val hint: String, val manualPostId: Long?, val postId: Long?,
    val source: String, val ruleId: Long?, val gift: BigDecimal = BigDecimal.ZERO,
    /** De bank heeft deze betaling nog niet definitief geboekt. */
    val pending: Boolean = false) {
    /** Het bedrag zonder het deel dat een gift is: wat meetelt voor inkomsten en uitgaven. */
    val net: BigDecimal get() = amount - gift
}

/**
 * Een reeks die de app als terugkerend herkende, maar die het niet is: hij verschijnt dan niet meer
 * als voorstel. Een leeg [label] geldt voor alles van die tegenpartij in die categorie.
 */
data class NotFixed(val merchantKey: String = "", val categoryId: Long = 0, val label: String = "")

/**
 * Een keuze uit het logboek: een doorgevoerde bezuiniging ([kind] SAVED) of iets dat bewust zo blijft
 * (KEPT). Bedragen per maand in euro's; de namen blijven staan als de post of categorie verdwijnt.
 */
data class Choice(val id: Long, val kind: String, val onDate: LocalDate, val categoryName: String, val postId: Long?, val postName: String,
    val title: String, val beforeMonth: BigDecimal?, val afterMonth: BigDecimal?, val note: String, val createdBy: String, val createdAt: Instant)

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
            rs.getInt("sort"), rs.getString("sys"), rs.getString("description").orEmpty())
    }
    fun categories(): List<Category> = jdbc.query("select * from category order by sort, id", categoryMapper)
    fun insertCategory(c: Category): Long {
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into category (name, icon, color, kind, sort, sys, description) values (?, ?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setString(1, c.name); setString(2, c.icon); setString(3, c.color); setString(4, c.kind); setInt(5, c.sort)
                setString(6, c.sys); setString(7, c.description)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateCategory(c: Category) = jdbc.update("update category set name = ?, icon = ?, color = ?, kind = ?, sort = ?, description = ? where id = ?",
        c.name, c.icon, c.color, c.kind, c.sort, c.description, c.id)
    /** Zet de standaardtoelichting bij ingebouwde categorieën die er nog nooit een hadden; een eigen of leeggemaakte tekst blijft staan. */
    fun fillDescriptions(bySys: Map<String, String>) {
        bySys.forEach { (sys, text) -> jdbc.update("update category set description = ? where sys = ? and description is null", text, sys) }
        jdbc.update("update category set description = '' where description is null")
    }
    fun deleteCategory(id: Long) = jdbc.update("delete from category where id = ?", id)

    // ---- posten
    private val postMapper = RowMapper { rs, _ ->
        Post(rs.getLong("id"), rs.getLong("category_id"), rs.getString("name"), rs.getString("description"), rs.getString("post_type"),
            rs.getString("post_level"), rs.getString("payment"), rs.getInt("every_months"), rs.getString("start_month"), rs.getString("end_month"),
            rs.getInt("sort"), rs.getBigDecimal("household_amount"), rs.getDate("household_at")?.toLocalDate(), rs.getDate("notified_on")?.toLocalDate(), rs.getInt("times_per_year"),
            rs.getBoolean("save_check"), rs.getString("save_note") ?: "")
    }
    fun posts(): List<Post> = jdbc.query("select * from post order by category_id, sort, id", postMapper)
    /** Met [Post.id] 0 krijgt de post een nieuw nummer; anders komt hij met zijn oude nummer terug (ongedaan maken). */
    fun insertPost(p: Post): Long {
        val columns = "category_id, name, description, post_type, post_level, payment, every_months, start_month, end_month, sort, household_amount, household_at, notified_on, times_per_year, save_check, save_note"
        val values = arrayOf<Any?>(p.categoryId, p.name, p.description, p.type, p.level, p.payment, p.every, p.start, p.end, p.sort,
            p.householdAmount, p.householdAt?.let(Date::valueOf), p.notifiedOn?.let(Date::valueOf), p.times, p.saveCheck, p.saveNote)
        if (p.id != 0L) {
            jdbc.update("insert into post (id, $columns) values (?, ${values.joinToString(", ") { "?" }})", p.id, *values)
            return p.id
        }
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into post ($columns) values (${values.joinToString(", ") { "?" }})", arrayOf("id")).apply {
                values.forEachIndexed { i, v -> setObject(i + 1, v) }
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updatePost(p: Post) = jdbc.update(
        "update post set category_id = ?, name = ?, description = ?, post_type = ?, post_level = ?, payment = ?, every_months = ?, start_month = ?, end_month = ?, sort = ?, household_amount = ?, household_at = ?, notified_on = ?, times_per_year = ? where id = ?",
        p.categoryId, p.name, p.description, p.type, p.level, p.payment, p.every, p.start, p.end, p.sort, p.householdAmount,
        p.householdAt?.let(Date::valueOf), p.notifiedOn?.let(Date::valueOf), p.times, p.id)
    fun setSaving(id: Long, check: Boolean, note: String) =
        jdbc.update("update post set save_check = ?, save_note = ? where id = ?", check, note, id)
    fun deletePost(id: Long) {
        jdbc.update("delete from budget_line where post_id = ?", id)
        jdbc.update("delete from post where id = ?", id)
    }

    // ---- regels
    private val ruleMapper = RowMapper { rs, _ ->
        Rule(rs.getLong("id"), rs.getLong("post_id"), rs.getLong("category_id"), rs.getString("merchant_key"), rs.getString("contains"), rs.getString("direction"),
            rs.getBigDecimal("amount_min"), rs.getBigDecimal("amount_max"), rs.getString("created_by"), rs.getTimestamp("created_at").toInstant(),
            rs.getString("account"))
    }
    /** De categorie van een regel komt van zijn post. */
    fun rules(): List<Rule> = jdbc.query("select r.id, r.post_id, p.category_id, r.merchant_key, r.contains, r.direction, r.amount_min, r.amount_max, r.created_by, r.created_at, r.account " +
        "from rule r join post p on p.id = r.post_id order by r.id", ruleMapper)
    private fun categoryOf(postId: Long): Long = jdbc.queryForObject("select category_id from post where id = ?", Long::class.java, postId)!!
    /** Met [Rule.id] 0 krijgt de regel een nieuw nummer; anders komt hij met zijn oude nummer terug (ongedaan maken). */
    fun insertRule(r: Rule): Long {
        val category = categoryOf(r.postId)
        if (r.id != 0L) {
            jdbc.update("insert into rule (id, post_id, category_id, merchant_key, contains, direction, amount_min, amount_max, created_by, created_at, account) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                r.id, r.postId, category, r.merchantKey, r.contains, r.direction, r.amountMin, r.amountMax, r.createdBy, Timestamp.from(r.createdAt), r.account)
            return r.id
        }
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into rule (post_id, category_id, merchant_key, contains, direction, amount_min, amount_max, created_by, created_at, account) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setLong(1, r.postId); setLong(2, category); setString(3, r.merchantKey); setString(4, r.contains); setString(5, r.direction)
                setBigDecimal(6, r.amountMin); setBigDecimal(7, r.amountMax); setString(8, r.createdBy); setTimestamp(9, Timestamp.from(r.createdAt))
                setString(10, r.account)
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateRule(r: Rule) = jdbc.update("update rule set post_id = ?, category_id = ?, merchant_key = ?, contains = ?, direction = ?, amount_min = ?, amount_max = ?, account = ? where id = ?",
        r.postId, categoryOf(r.postId), r.merchantKey, r.contains, r.direction, r.amountMin, r.amountMax, r.account, r.id)
    fun deleteRule(id: Long) = jdbc.update("delete from rule where id = ?", id)
    /** Regels en eigen keuzes van één post naar een andere ([to] null: regels weg, keuzes vervallen). */
    fun movePostUse(from: Long, to: Long?) {
        if (to == null) jdbc.update("delete from rule where post_id = ?", from)
        else jdbc.update("update rule set post_id = ?, category_id = ? where post_id = ?", to, categoryOf(to), from)
        jdbc.update("update txn set manual_post_id = ? where manual_post_id = ?", to, from)
    }
    /** Houdt de categorie bij de regels gelijk aan die van hun post, na het verhuizen van een post. */
    fun syncRuleCategories() = jdbc.update("update rule set category_id = (select p.category_id from post p where p.id = rule.post_id)")

    // ---- budgetten
    fun budgets(): List<Budget> {
        val lines = jdbc.query("select * from budget_line order by budget_id, post_id") { rs, _ ->
            rs.getLong("budget_id") to BudgetLine(rs.getLong("post_id"), (1..12).map { rs.getBigDecimal("m$it") })
        }.groupBy({ it.first }, { it.second })
        return jdbc.query("select * from budget order by sort, id") { rs, _ ->
            val id = rs.getLong("id")
            Budget(id, rs.getString("name"), rs.getInt("budget_year"), rs.getBoolean("active"), rs.longOrNull("based_on"), rs.getInt("sort"), lines[id].orEmpty())
        }
    }
    /** Bewaart een budget met al zijn regels; met [Budget.id] 0 krijgt het een nieuw nummer, anders komt het met zijn oude nummer terug. */
    fun insertBudget(b: Budget): Long {
        val id = if (b.id != 0L) b.id.also {
            jdbc.update("insert into budget (id, name, budget_year, active, based_on, sort, created_at) values (?, ?, ?, ?, ?, ?, ?)",
                it, b.name, b.year, b.active, b.basedOn, b.sort, Timestamp.from(Instant.now()))
        } else GeneratedKeyHolder().also { keys ->
            jdbc.update({ con ->
                con.prepareStatement("insert into budget (name, budget_year, active, based_on, sort, created_at) values (?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                    setString(1, b.name); setInt(2, b.year); setBoolean(3, b.active); setObject(4, b.basedOn); setInt(5, b.sort)
                    setTimestamp(6, Timestamp.from(Instant.now()))
                }
            }, keys)
        }.key!!.toLong()
        b.lines.forEach { putLine(id, it.postId, it.months) }
        return id
    }
    fun updateBudget(id: Long, name: String, year: Int) = jdbc.update("update budget set name = ?, budget_year = ? where id = ?", name, year, id)
    fun activateBudget(id: Long) = jdbc.update("update budget set active = (id = ?)", id)
    fun deleteBudget(id: Long) {
        jdbc.update("delete from budget_line where budget_id = ?", id)
        jdbc.update("update budget set based_on = null where based_on = ?", id)
        jdbc.update("delete from budget where id = ?", id)
    }
    /** Zet de twaalf maandbedragen van een post in een budget; zonder [months] (of allemaal 0) staat de post er niet in. */
    fun putLine(budgetId: Long, postId: Long, months: List<BigDecimal>?) {
        jdbc.update("delete from budget_line where budget_id = ? and post_id = ?", budgetId, postId)
        if (months == null || months.none { it.signum() != 0 }) return
        jdbc.update("insert into budget_line (budget_id, post_id, ${(1..12).joinToString(", ") { "m$it" }}) values (?, ?, ${(1..12).joinToString(", ") { "?" }})",
            budgetId, postId, *months.toTypedArray())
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

    // ---- geen vaste last
    private val choiceMapper = RowMapper { rs, _ ->
        Choice(rs.getLong("id"), rs.getString("kind"), rs.getDate("on_date").toLocalDate(), rs.getString("category_name"), rs.longOrNull("post_id"),
            rs.getString("post_name"), rs.getString("title"), rs.getBigDecimal("before_month"), rs.getBigDecimal("after_month"), rs.getString("note"),
            rs.getString("created_by"), rs.getTimestamp("created_at").toInstant())
    }
    fun choices(): List<Choice> = jdbc.query("select * from choice order by on_date desc, id desc", choiceMapper)
    fun insertChoice(c: Choice): Long {
        val keys = org.springframework.jdbc.support.GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into choice (kind, on_date, category_name, post_id, post_name, title, before_month, after_month, note, created_by, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", arrayOf("id")).apply {
                setString(1, c.kind); setDate(2, Date.valueOf(c.onDate)); setString(3, c.categoryName); setObject(4, c.postId); setString(5, c.postName)
                setString(6, c.title); setBigDecimal(7, c.beforeMonth); setBigDecimal(8, c.afterMonth); setString(9, c.note); setString(10, c.createdBy)
                setTimestamp(11, Timestamp.from(c.createdAt))
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun updateChoice(c: Choice) = jdbc.update(
        "update choice set kind = ?, on_date = ?, category_name = ?, post_id = ?, post_name = ?, title = ?, before_month = ?, after_month = ?, note = ? where id = ?",
        c.kind, Date.valueOf(c.onDate), c.categoryName, c.postId, c.postName, c.title, c.beforeMonth, c.afterMonth, c.note, c.id)
    fun deleteChoice(id: Long) = jdbc.update("delete from choice where id = ?", id)
    fun restoreChoice(c: Choice) = jdbc.update(
        "insert into choice (id, kind, on_date, category_name, post_id, post_name, title, before_month, after_month, note, created_by, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        c.id, c.kind, Date.valueOf(c.onDate), c.categoryName, c.postId, c.postName, c.title, c.beforeMonth, c.afterMonth, c.note, c.createdBy, Timestamp.from(c.createdAt))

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
            rs.getString("merchant_name"), rs.getString("detail"), rs.getString("hint"), rs.longOrNull("manual_post_id"),
            rs.longOrNull("post_id"), rs.getString("source"), rs.longOrNull("rule_id"), rs.getBigDecimal("gift"), rs.getBoolean("pending"))
    }
    fun transactions(): List<Txn> = jdbc.query("select * from txn order by booked, n", txnMapper)
    fun transactionCount(): Int = jdbc.queryForObject("select count(*) from txn", Int::class.java) ?: 0
    fun latestBooked(): LocalDate? = jdbc.queryForObject("select max(booked) from txn", Date::class.java)?.toLocalDate()
    fun insertTxn(t: Txn, firstSeen: Instant) = jdbc.update(
        "insert into txn (id, account_id, booked, amount, counterparty, counterparty_iban, description, merchant_key, merchant_name, detail, hint, first_seen, pending) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        t.id, t.accountId, Date.valueOf(t.booked), t.amount, t.counterparty, t.counterpartyIban, t.description, t.merchantKey, t.merchantName,
        t.detail, t.hint, Timestamp.from(firstSeen), t.pending)
    fun deleteTxn(id: String) = jdbc.update("delete from txn where id = ?", id)
    fun setManual(id: String, postId: Long) = jdbc.update("update txn set manual_post_id = ? where id = ?", postId, id)
    fun setGift(id: String, gift: BigDecimal) = jdbc.update("update txn set gift = ? where id = ?", gift, id)
    fun updateTxnFacts(t: Txn) = jdbc.update(
        "update txn set account_id = ?, booked = ?, amount = ?, counterparty = ?, counterparty_iban = ?, description = ?, merchant_key = ?, merchant_name = ?, detail = ?, hint = ?, pending = ? where id = ?",
        t.accountId, Date.valueOf(t.booked), t.amount, t.counterparty, t.counterpartyIban, t.description, t.merchantKey, t.merchantName, t.detail, t.hint, t.pending, t.id)
    fun updateOutcomes(rows: List<Txn>) {
        if (rows.isEmpty()) return
        jdbc.batchUpdate("update txn set post_id = ?, source = ?, rule_id = ? where id = ?", rows, 500) { ps, t ->
            if (t.postId == null) ps.setNull(1, Types.BIGINT) else ps.setLong(1, t.postId)
            ps.setString(2, t.source)
            if (t.ruleId == null) ps.setNull(3, Types.BIGINT) else ps.setLong(3, t.ruleId)
            ps.setString(4, t.id)
        }
    }
    fun setManual(ns: Collection<Long>, postId: Long?) {
        if (ns.isEmpty()) return
        jdbc.batchUpdate("update txn set manual_post_id = ? where n = ?", ns.toList(), 500) { ps, n ->
            if (postId == null) ps.setNull(1, Types.BIGINT) else ps.setLong(1, postId)
            ps.setLong(2, n)
        }
    }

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
