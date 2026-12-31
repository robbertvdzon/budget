package nl.vdzon.budget.insight

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import nl.vdzon.budget.alerts.AlertService
import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.LedgerRepository
import nl.vdzon.budget.ledger.LedgerService
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.RowMapper
import org.springframework.jdbc.support.GeneratedKeyHolder
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.math.RoundingMode
import java.sql.Timestamp
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.util.concurrent.Executors

/** Een analyse zoals de app hem krijgt; [content] en [decisions] zijn JSON. */
data class Analysis(val id: Long, val categoryId: Long, val period: String, val status: String, val requestedAt: Instant,
    val finishedAt: Instant?, val error: String?, val content: JsonNode?, val decisions: JsonNode)

/** Het profiel van het huishouden, in bandbreedtes. Bepaalt met welke huishoudens de AI vergelijkt. */
data class Household(val composition: String = "", val age: String = "", val income: String = "", val housing: String = "", val work: String = "",
    /** Het netto jaarinkomen samen (zonder giften), zoals het huishouden het zelf invult; leeg = uit het budget. */
    val incomeYear: String = "")

data class NoteRequest(val note: String = "")
data class MonthlyRequest(val on: Boolean = false)
data class DeductibleRequest(val percent: Int = 37)
/** Wat de gebruiker met een idee of vraag deed; [value] `null` maakt het ongedaan. */
data class DecisionRequest(val key: String = "", val value: JsonNode? = null)

@Component
class AnalysisRepository(private val jdbc: JdbcTemplate, private val mapper: ObjectMapper) {
    private val rowMapper = RowMapper { rs, _ ->
        Analysis(rs.getLong("id"), rs.getLong("category_id"), rs.getString("period"), rs.getString("status"),
            rs.getTimestamp("requested_at").toInstant(), rs.getTimestamp("finished_at")?.toInstant(), rs.getString("error"),
            rs.getString("content")?.let(mapper::readTree), mapper.readTree(rs.getString("decisions") ?: "{}"))
    }

    fun forCategory(categoryId: Long, limit: Int = 24): List<Analysis> =
        jdbc.query("select * from analysis where category_id = ? order by id desc limit ?", rowMapper, categoryId, limit)
    fun find(id: Long): Analysis? = jdbc.query("select * from analysis where id = ?", rowMapper, id).firstOrNull()
    fun running(): List<Analysis> = jdbc.query("select * from analysis where status = 'RUNNING'", rowMapper)
    fun hasPeriod(categoryId: Long, period: String): Boolean =
        (jdbc.queryForObject("select count(*) from analysis where category_id = ? and period = ? and status <> 'FAILED'", Int::class.java, categoryId, period) ?: 0) > 0

    fun insert(categoryId: Long, period: String, at: Instant): Long {
        val keys = GeneratedKeyHolder()
        jdbc.update({ con ->
            con.prepareStatement("insert into analysis (category_id, period, status, requested_at, decisions) values (?, ?, 'RUNNING', ?, '{}')", arrayOf("id")).apply {
                setLong(1, categoryId); setString(2, period); setTimestamp(3, Timestamp.from(at))
            }
        }, keys)
        return keys.key!!.toLong()
    }
    fun finish(id: Long, content: JsonNode) =
        jdbc.update("update analysis set status = 'DONE', finished_at = ?, content = ?, error = null where id = ?", Timestamp.from(Instant.now()), mapper.writeValueAsString(content), id)
    fun fail(id: Long, error: String) =
        jdbc.update("update analysis set status = 'FAILED', finished_at = ?, error = ? where id = ?", Timestamp.from(Instant.now()), error.take(500), id)
    fun putDecisions(id: Long, decisions: JsonNode) = jdbc.update("update analysis set decisions = ? where id = ?", mapper.writeValueAsString(decisions), id)
    fun deleteCategory(categoryId: Long) = jdbc.update("delete from analysis where category_id = ?", categoryId)
}

/**
 * AI-analyses per categorie: de app stuurt het jaar ervoor en het jaar daarvoor, de budgetten, de
 * toelichting en het profiel van het huishouden naar de Agent Runtime en bewaart wat terugkomt.
 */
@Service
class InsightService(
    private val repo: LedgerRepository,
    private val analyses: AnalysisRepository,
    private val ledger: LedgerService,
    private val alerts: AlertService,
    private val secrets: AppSecrets,
    private val mapper: ObjectMapper,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val zone = ZoneId.of("Europe/Amsterdam")
    /** Meerdere analyses tegelijk, zodat "Alles analyseren" niet uren duurt. */
    private val worker = Executors.newFixedThreadPool(6) { r -> Thread(r, "analyse").apply { isDaemon = true } }
    /** Wacht tot de analyses van "Alles analyseren" klaar zijn en start dan die van het geheel. */
    private val coordinator = Executors.newSingleThreadExecutor { r -> Thread(r, "analyse-alles").apply { isDaemon = true } }

    /** De lopende of laatste ronde van "Alles analyseren". */
    @Volatile private var batch: Batch? = null
    data class Batch(val startedAt: Instant, val ids: List<Long>, @Volatile var totalId: Long? = null, @Volatile var finished: Boolean = false)

    /** Echte analyses via de Agent Runtime; lokaal zonder token een proefanalyse; in productie zonder token niets. */
    private val runtime: AgentRuntime? = when {
        secrets.agentRuntimeToken.isNotBlank() -> HttpAgentRuntime(secrets.agentRuntimeUrl, secrets.agentRuntimeToken, secrets.aiVendor, secrets.aiModel, mapper)
        secrets.previewSkipGoogleAuth -> SampleAgentRuntime(mapper)
        else -> null
    }
    val sample get() = runtime is SampleAgentRuntime

    init {
        // Wat bij een herstart nog liep, komt niet meer terug.
        runCatching { analyses.running().forEach { analyses.fail(it.id, "Onderbroken door een herstart; probeer het opnieuw.") } }
    }

    fun overview(categoryId: Long): Map<String, Any?> = mapOf(
        "batch" to batchState(),
        "configured" to (runtime != null),
        "sample" to sample,
        "note" to (repo.setting(noteKey(categoryId)) ?: ""),
        "monthly" to (repo.setting(monthlyKey(categoryId)) == "true"),
        "household" to household(),
        "analyses" to analyses.forCategory(categoryId),
        "plan" to (if (categoryId == SAVINGS) planNumbers(YearMonth.now(zone).minusMonths(1)) else null),
    )

    /** Wat er terugkomt van aftrekbare kosten, in procenten (de rest betaal je echt). */
    fun deductibleShare(): Int = repo.setting(DEDUCTIBLE)?.toIntOrNull() ?: 37

    fun setDeductibleShare(percent: Int) {
        require(percent in 0..100) { "Kies een percentage van 0 tot 100" }
        repo.putSetting(DEDUCTIBLE, percent.toString())
    }

    /**
     * De cijfers boven het bezuinigingsplan, per maand: het netto inkomen, wat het actieve budget aan
     * uitgaven plant en het verschil (positief = tekort).
     */
    fun planNumbers(period: YearMonth): Map<String, Any?> {
        val kinds = repo.categories().associate { it.id to it.kind }
        val postCat = repo.posts().associate { it.id to it.categoryId }
        val budget = repo.budgets().firstOrNull { it.active }
        val expenses = budget?.lines?.filter { kinds[postCat[it.postId]] !in setOf("INCOME", "EXCLUDED", null) }
            ?.fold(BigDecimal.ZERO) { sum, l -> l.months.fold(sum, BigDecimal::add) } ?: BigDecimal.ZERO
        val income = netIncome(period)
        fun month(v: BigDecimal) = v.divide(BigDecimal(12), 0, RoundingMode.HALF_UP)
        return mapOf("budget" to budget?.name, "incomePerMonth" to month(income), "expensesPerMonth" to month(expenses),
            "deficitPerMonth" to month(expenses - income), "deductibleShare" to deductibleShare())
    }

    /** Alles voor het bezuinigingsplan: de posten op de lijst Bezuinigen uitgebreid, alle andere uitgaven kort. */
    fun savingsData(period: YearMonth): Map<String, Any?> {
        val categories = repo.categories().associateBy { it.id }
        val included = repo.accounts().filter { it.included }.map { it.id }.toSet()
        val posts = repo.posts().filter { categories[it.categoryId]?.kind?.let { k -> k != "INCOME" && k != "EXCLUDED" } == true }
        val first = period.minusMonths(11)
        val last12 = HashMap<Long, BigDecimal>()
        val yearly = HashMap<Pair<Long, Int>, BigDecimal>()
        val ids = posts.map { it.id }.toSet()
        repo.transactions().filter { it.accountId in included && it.postId in ids }.forEach { t ->
            val ym = YearMonth.from(t.booked)
            if (ym >= first && ym <= period) last12.merge(t.postId!!, t.net.negate(), BigDecimal::add)
            yearly.merge(t.postId!! to ym.year, t.net.negate(), BigDecimal::add)
        }
        val years = yearly.keys.map { it.second }.distinct().sorted()
        val budgets = repo.budgets()
        fun perMonth(v: BigDecimal?) = (v ?: BigDecimal.ZERO).divide(BigDecimal(12), 0, RoundingMode.HALF_UP)
        fun budgetsOf(postId: Long) = budgets.mapNotNull { b ->
            b.lines.firstOrNull { it.postId == postId }?.let { l -> b.name to perMonth(l.months.fold(BigDecimal.ZERO, BigDecimal::add)) }
        }.toMap()
        val previous = analyses.forCategory(SAVINGS, 5).firstOrNull { it.status == "DONE" }?.content?.path("items")
        return mapOf(
            "period" to period.toString(),
            "plan" to planNumbers(period),
            "household" to household(),
            "note" to (repo.setting(noteKey(SAVINGS)) ?: ""),
            "budgets" to budgets.map { mapOf("name" to it.name, "active" to it.active) },
            "marked" to posts.filter { it.saveCheck }.map { p ->
                mapOf("id" to p.id, "category" to categories[p.categoryId]?.name, "name" to if (p.type == "O") "Overig" else p.name,
                    "description" to p.description, "purpose" to p.saveNote, "deductible" to p.deductible,
                    "every" to p.every, "timesPerYear" to p.times,
                    "actualPerMonth" to perMonth(last12[p.id]),
                    "perCalendarYear" to years.associate { it.toString() to (yearly[p.id to it] ?: BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP) },
                    "budgetsPerMonth" to budgetsOf(p.id))
            },
            "otherPosts" to posts.filter { !it.saveCheck && (last12[it.id]?.signum() ?: 0) > 0 }.map { p ->
                mapOf("id" to p.id, "category" to categories[p.categoryId]?.name, "name" to if (p.type == "O") "Overig" else p.name,
                    "actualPerMonth" to perMonth(last12[p.id]), "deductible" to p.deductible,
                    "activeBudgetPerMonth" to budgets.firstOrNull { it.active }?.let { budgetsOf(p.id)[it.name] })
            },
            "choices" to choicesFor(null),
            "previousPlan" to previous,
        )
    }

    fun household(): Household = repo.setting(HOUSEHOLD)?.let { runCatching { mapper.readValue(it, Household::class.java) }.getOrNull() } ?: Household()

    fun saveHousehold(h: Household): Household {
        fun clean(v: String) = v.trim().take(80)
        val year = h.incomeYear.filter { it.isDigit() }.take(9)
        val value = Household(clean(h.composition), clean(h.age), clean(h.income), clean(h.housing), clean(h.work), year)
        repo.putSetting(HOUSEHOLD, mapper.writeValueAsString(value))
        return value
    }

    fun saveNote(categoryId: Long, note: String) {
        requireTarget(categoryId)
        require(note.length <= 4000) { "De toelichting is te lang (meer dan 4.000 tekens)" }
        repo.putSetting(noteKey(categoryId), note.trim())
    }

    fun setMonthly(categoryId: Long, on: Boolean) {
        requireTarget(categoryId)
        repo.putSetting(monthlyKey(categoryId), on.toString())
    }

    fun decide(analysisId: Long, key: String, value: JsonNode?): Analysis {
        require(Regex("(idea|question):[a-z0-9._-]{1,60}").matches(key)) { "Onbekend onderdeel" }
        val analysis = analyses.find(analysisId) ?: throw IllegalArgumentException("Deze analyse bestaat niet meer")
        val decisions = analysis.decisions.deepCopy<JsonNode>() as? ObjectNode ?: mapper.createObjectNode()
        if (value == null || value.isNull) decisions.remove(key)
        else {
            require(mapper.writeValueAsString(value).length <= 2000) { "Te lang" }
            decisions.set<JsonNode>(key, value)
        }
        analyses.putDecisions(analysisId, decisions)
        return analyses.find(analysisId)!!
    }

    /** Start een analyse over de laatste hele maand; de app haalt het resultaat op zodra het klaar is. */
    fun start(categoryId: Long, notify: Boolean = false, today: LocalDate = LocalDate.now(zone)): Analysis {
        requireTarget(categoryId)
        val runtime = runtime ?: throw IllegalArgumentException("De AI is nog niet gekoppeld (de Agent Runtime-sleutel ontbreekt).")
        require(analyses.forCategory(categoryId, 5).none { it.status == "RUNNING" }) { "Er loopt al een analyse voor deze categorie" }
        val period = YearMonth.from(today).minusMonths(1)
        val id = analyses.insert(categoryId, period.toString(), Instant.now())
        worker.submit { run(id, categoryId, period, notify, runtime) }
        return analyses.find(id)!!
    }

    private fun run(id: Long, categoryId: Long, period: YearMonth, notify: Boolean, runtime: AgentRuntime) {
        try {
            val total = categoryId == TOTAL
            val savings = categoryId == SAVINGS
            val instruction = when {
                savings -> InsightPrompt.savingsInstruction(mapper, savingsData(period))
                total -> InsightPrompt.totalInstruction(mapper, totalData(period))
                else -> InsightPrompt.instruction(mapper, data(categoryId, period))
            }
            val schema = if (savings) InsightPrompt.savingsSchema(mapper) else InsightPrompt.schema(mapper)
            val result = runtime.run("budget:analysis:$id:${java.util.UUID.randomUUID()}", instruction, schema)
            analyses.finish(id, result)
            if (!total && !savings) storeBenchmarks(categoryId, result)
            val name = when { savings -> "het bezuinigingsplan"; total -> "het geheel"; else -> repo.categories().firstOrNull { it.id == categoryId }?.name }
            if (notify && name != null) {
                alerts.send("ANALYSIS", "Analyse van $name staat klaar", result.path("summary").asText().take(180),
                    when { savings -> "#/meer/bezuinigen"; total -> "#/meer/analyse"; else -> "#/categorie/$categoryId?v=analyse" })
            }
            ledger.touch()
        } catch (e: Exception) {
            log.warn("Analyse {} mislukt: {}", id, e.message)
            analyses.fail(id, e.message ?: "Onbekende fout")
            ledger.touch()
        }
    }

    /** Wat een vergelijkbaar huishouden per maand aan één post uitgeeft, komt bij die post te staan. */
    private fun storeBenchmarks(categoryId: Long, result: JsonNode) {
        val posts = repo.posts().filter { it.categoryId == categoryId }.map { it.id }.toSet()
        val amounts = result.path("comparison").path("rows").mapNotNull { row ->
            val post = row.path("postId").takeIf { it.isIntegralNumber }?.asLong() ?: return@mapNotNull null
            val typical = row.path("typical").takeIf { it.isNumber }?.decimalValue() ?: return@mapNotNull null
            if (post in posts && typical.signum() > 0) post to typical else null
        }.toMap()
        if (amounts.isNotEmpty()) ledger.setHousehold(amounts, LocalDate.now(zone))
    }

    /** Alles wat de AI over deze categorie te zien krijgt. Geen rekeningnummers of namen van tegenpartijen buiten de posten. */
    fun data(categoryId: Long, period: YearMonth): Map<String, Any?> {
        val category = requireCategory(categoryId)
        val income = category.kind == "INCOME"
        val included = repo.accounts().filter { it.included }.map { it.id }.toSet()
        val posts = repo.posts().filter { it.categoryId == categoryId }
        val ids = posts.map { it.id }.toSet()
        val first = period.minusMonths(23)
        val months = (0 until 24).map { first.plusMonths(it.toLong()) }
        val sums = HashMap<Pair<Long, YearMonth>, BigDecimal>()
        repo.transactions().filter { it.accountId in included && it.postId in ids }.forEach { t ->
            val ym = YearMonth.from(t.booked)
            if (ym < first || ym > period) return@forEach
            val key = t.postId!! to ym
            sums[key] = (sums[key] ?: BigDecimal.ZERO) + if (income) t.net else t.net.negate()
        }
        fun series(post: Long, from: Int) = months.subList(from, from + 12).map { (sums[post to it] ?: BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP) }
        // Per kalenderjaar over alles wat er is, voor het langere beeld bij het budgetteren.
        val yearly = HashMap<Pair<Long, Int>, BigDecimal>()
        val own = repo.transactions().filter { it.accountId in included && it.postId in ids }
        own.forEach { t -> yearly.merge(t.postId!! to t.booked.year, if (income) t.net else t.net.negate(), BigDecimal::add) }
        val years = own.map { it.booked.year }.distinct().sorted()
        val budgets = repo.budgets()
        val (rejected, answers, previous) = history(categoryId)
        return mapOf(
            "period" to period.toString(),
            "months" to mapOf("thisYear" to months.subList(12, 24).map(YearMonth::toString), "lastYear" to months.subList(0, 12).map(YearMonth::toString)),
            "firstBooking" to repo.transactions().filter { it.accountId in included }.minOfOrNull { it.booked }?.toString(),
            "category" to mapOf("name" to category.name, "description" to category.description, "kind" to category.kind),
            "household" to household(),
            "netIncomePerYear" to netIncome(period),
            "note" to (repo.setting(noteKey(categoryId)) ?: ""),
            "choices" to choicesFor(category.name),
            "posts" to posts.map { p ->
                mapOf("id" to p.id, "name" to p.name, "description" to p.description,
                    "type" to p.type, "typeMeaning" to when (p.type) { "R" -> "terugkerend"; "E" -> "eenmalig"; else -> "overig (losse betalingen)" },
                    "level" to p.level, "every" to p.every, "timesPerYear" to p.times,
                    "wantToSave" to p.saveCheck, "saveNote" to p.saveNote,
                    "thisYear" to series(p.id, 12), "lastYear" to series(p.id, 0),
                    "perCalendarYear" to years.associate { it.toString() to (yearly[p.id to it] ?: BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP) },
                    "budgets" to budgets.mapNotNull { b -> b.lines.firstOrNull { it.postId == p.id }?.let { l -> mapOf("budget" to b.name, "months" to l.months) } })
            },
            "budgets" to budgets.map { mapOf("name" to it.name, "year" to it.year, "active" to it.active) },
            "rejectedIdeas" to rejected,
            "answers" to answers,
            "previousComparison" to previous,
        )
    }

    /** Afgewezen ideeën, antwoorden op vragen en de vorige vergelijking, uit eerdere analyses. */
    private fun history(categoryId: Long): Triple<List<String>, List<Map<String, String>>, JsonNode?> {
        val decisions = analyses.forCategory(categoryId, 24).filter { it.status == "DONE" }
        fun rejectedIn(a: Analysis, key: String) = a.decisions.path(key).path("state").asText() == "rejected"
        val rejected = decisions.flatMap { a ->
            a.content?.path("ideas")?.filter { rejectedIn(a, "idea:${it.path("id").asText()}") }?.map { it.path("title").asText() }.orEmpty() +
                a.content?.path("postAdvice")?.filter { rejectedIn(a, "idea:post-${it.path("postId").asLong()}") }
                    ?.map { "Advies voor post ${it.path("postId").asLong()}: ${it.path("title").asText()}" }.orEmpty()
        }.distinct()
        val answers = decisions.flatMap { a ->
            a.content?.path("questions")?.mapNotNull { q ->
                a.decisions.path("question:${q.path("id").asText()}").path("answer").asText("").takeIf { it.isNotBlank() }
                    ?.let { mapOf("question" to q.path("text").asText(), "answer" to it, "month" to a.period) }
            }.orEmpty()
        }
        val previous = decisions.firstOrNull { it.content?.path("comparison")?.isObject == true }?.content?.path("comparison")
        return Triple(rejected, answers, previous)
    }

    /**
     * Alles over het geheel: per categorie per kalenderjaar en per maand van de laatste twee jaar, de
     * budgetten per categorie, het inkomen en de giften, en wat de laatste analyse per categorie vond.
     */
    fun totalData(period: YearMonth): Map<String, Any?> {
        val categories = repo.categories().filter { it.kind != "EXCLUDED" }
        val postCat = repo.posts().associate { it.id to it.categoryId }
        val included = repo.accounts().filter { it.included }.map { it.id }.toSet()
        val first = period.minusMonths(23)
        val months = (0 until 24).map { first.plusMonths(it.toLong()) }
        val perMonth = HashMap<Pair<Long, YearMonth>, BigDecimal>()
        val perYear = HashMap<Pair<Long, Int>, BigDecimal>()
        val gifts = HashMap<Int, BigDecimal>()
        val txns = repo.transactions().filter { it.accountId in included }
        txns.forEach { t ->
            val ym = YearMonth.from(t.booked)
            if (t.gift.signum() > 0) gifts.merge(ym.year, t.gift, BigDecimal::add)
            val cat = postCat[t.postId] ?: return@forEach
            val kind = categories.firstOrNull { it.id == cat }?.kind ?: return@forEach
            val value = if (kind == "INCOME") t.net else t.net.negate()
            perYear.merge(cat to ym.year, value, BigDecimal::add)
            if (ym >= first && ym <= period) perMonth.merge(cat to ym, value, BigDecimal::add)
        }
        val years = txns.map { it.booked.year }.distinct().sorted()
        fun round(v: BigDecimal?) = (v ?: BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP)
        val budgets = repo.budgets()
        val (rejected, answers, previous) = history(TOTAL)
        return mapOf(
            "period" to period.toString(),
            "months" to mapOf("thisYear" to months.subList(12, 24).map(YearMonth::toString), "lastYear" to months.subList(0, 12).map(YearMonth::toString)),
            "firstBooking" to txns.minOfOrNull { it.booked }?.toString(),
            "household" to household(),
            "netIncomePerYear" to netIncome(period),
            "giftsPerYear" to years.associate { it.toString() to round(gifts[it]) },
            "choices" to choicesFor(null),
            "note" to (repo.setting(noteKey(TOTAL)) ?: ""),
            "budgets" to budgets.map { mapOf("name" to it.name, "year" to it.year, "active" to it.active) },
            "categories" to categories.map { c ->
                val latest = analyses.forCategory(c.id, 10).firstOrNull { it.status == "DONE" }
                val comparison = latest?.content?.path("comparison")?.takeIf { it.isObject }
                mapOf(
                    "id" to c.id, "name" to c.name, "kind" to c.kind, "description" to c.description,
                    "note" to (repo.setting(noteKey(c.id)) ?: ""),
                    "perCalendarYear" to years.associate { it.toString() to round(perYear[c.id to it]) },
                    "thisYear" to months.subList(12, 24).map { round(perMonth[c.id to it]) },
                    "lastYear" to months.subList(0, 12).map { round(perMonth[c.id to it]) },
                    "budgetsPerYear" to budgets.associate { b ->
                        b.name to round(b.lines.filter { postCat[it.postId] == c.id }.fold(BigDecimal.ZERO) { sum, l -> l.months.fold(sum, BigDecimal::add) })
                    },
                    "latestAnalysis" to latest?.let { a ->
                        mapOf("period" to a.period, "summary" to a.content?.path("summary")?.asText(),
                            "groups" to comparison?.path("groups"),
                            "comparisonTotal" to comparison?.path("rows")?.takeIf { it.isArray && it.size() > 0 }?.let { rows ->
                                mapOf("ours" to rows.sumOf { it.path("ours").asDouble() }.toInt(),
                                    "values" to (0 until 5).map { i -> rows.sumOf { it.path("values").path(i).asDouble() }.toInt() })
                            })
                    },
                )
            },
            "rejectedIdeas" to rejected,
            "answers" to answers,
            "previousComparison" to previous,
        )
    }

    /**
     * Start een analyse van elke categorie tegelijk en, als die allemaal klaar zijn, een van het geheel.
     * Categorieën waar al een analyse loopt, slaat hij over.
     */
    fun startAll(today: LocalDate = LocalDate.now(zone)): Map<String, Any?> {
        require(batch?.finished != false) { "Er loopt al een ronde Alles analyseren" }
        val runtime = runtime ?: throw IllegalArgumentException("De AI is nog niet gekoppeld (de Agent Runtime-sleutel ontbreekt).")
        val postCat = repo.posts().associate { it.id to it.categoryId }
        val since = today.minusMonths(13)
        val used = repo.transactions().filter { !it.booked.isBefore(since) }.mapNotNull { postCat[it.postId] }.toSet()
        val targets = repo.categories().filter { it.kind == "EXPENSE" && it.id in used }
            .filter { c -> analyses.forCategory(c.id, 5).none { it.status == "RUNNING" } }
        val ids = targets.map { start(it.id, today = today).id }
        val round = Batch(Instant.now(), ids)
        batch = round
        coordinator.submit {
            try {
                while (ids.any { analyses.find(it)?.status == "RUNNING" }) Thread.sleep(5_000)
                if (analyses.forCategory(TOTAL, 5).none { it.status == "RUNNING" }) {
                    val period = YearMonth.from(today).minusMonths(1)
                    val id = analyses.insert(TOTAL, period.toString(), Instant.now())
                    round.totalId = id
                    ledger.touch()
                    run(id, TOTAL, period, true, runtime)
                }
            } catch (e: Exception) {
                log.warn("Alles analyseren mislukt: {}", e.message)
            } finally {
                round.finished = true
                ledger.touch()
            }
        }
        return batchState() ?: emptyMap()
    }

    private fun batchState(): Map<String, Any?>? = batch?.let { b ->
        val statuses = b.ids.map { analyses.find(it)?.status }
        mapOf("startedAt" to b.startedAt, "categories" to b.ids.size, "done" to statuses.count { it != "RUNNING" },
            "failed" to statuses.count { it == "FAILED" }, "totalId" to b.totalId, "finished" to b.finished)
    }

    /** Het logboek van keuzes (bezuinigd of bewust gehouden), voor één categorie of voor alles. */
    private fun choicesFor(categoryName: String?) = repo.choices().filter { categoryName == null || it.categoryName == categoryName }.map { c ->
        mapOf("kind" to (if (c.kind == "SAVED") "bezuinigd" else "bewust gehouden"), "date" to c.onDate.toString(), "category" to c.categoryName,
            "post" to c.postName, "title" to c.title, "beforePerMonth" to c.beforeMonth, "afterPerMonth" to c.afterMonth, "note" to c.note)
    }

    /**
     * Het netto jaarinkomen: wat het actieve budget voor de inkomstencategorieën verwacht (twaalf
     * maanden opgeteld). Echte bijschrijvingen bevatten soms giften of eenmalige bedragen; het budget
     * is wat het huishouden zelf als inkomen ziet. Zonder budget voor inkomsten: de laatste 12 maanden.
     */
    fun netIncome(period: YearMonth): BigDecimal {
        household().incomeYear.toBigDecimalOrNull()?.takeIf { it.signum() > 0 }?.let { return it }
        val incomeCats = repo.categories().filter { it.kind == "INCOME" }.map { it.id }.toSet()
        val postCat = repo.posts().associate { it.id to it.categoryId }
        val budget = repo.budgets().firstOrNull { it.active }
        val planned = budget?.lines?.filter { postCat[it.postId] in incomeCats }
            ?.fold(BigDecimal.ZERO) { sum, l -> l.months.fold(sum, BigDecimal::add) } ?: BigDecimal.ZERO
        if (planned.signum() > 0) return planned.setScale(0, RoundingMode.HALF_UP)
        val included = repo.accounts().filter { it.included }.map { it.id }.toSet()
        val first = period.minusMonths(11)
        return repo.transactions().filter { t ->
            val ym = YearMonth.from(t.booked)
            t.accountId in included && ym >= first && ym <= period && postCat[t.postId] in incomeCats
        }.fold(BigDecimal.ZERO) { sum, t -> sum + t.net }.setScale(0, RoundingMode.HALF_UP)
    }

    /** Elke ochtend: categorieën met een maandelijkse analyse krijgen er een over de vorige maand. */
    fun monthly(today: LocalDate = LocalDate.now(zone)) {
        if (runtime == null || runtime is SampleAgentRuntime) return
        val period = YearMonth.from(today).minusMonths(1).toString()
        repo.categories().filter { repo.setting(monthlyKey(it.id)) == "true" }.forEach { c ->
            if (!analyses.hasPeriod(c.id, period)) runCatching { start(c.id, notify = true, today = today) }
                .onFailure { log.warn("Maandelijkse analyse van {} niet gestart: {}", c.name, it.message) }
        }
        if (repo.setting(monthlyKey(TOTAL)) == "true" && !analyses.hasPeriod(TOTAL, period)) runCatching { start(TOTAL, notify = true, today = today) }
    }

    private fun requireTarget(id: Long) { if (id != TOTAL && id != SAVINGS) requireCategory(id) }
    private fun requireCategory(id: Long) = repo.categories().firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")

    companion object {
        const val HOUSEHOLD = "household"
        /** Het "categorienummer" van de analyse van het geheel. */
        const val TOTAL = 0L
        /** Het bezuinigingsplan over alle posten op de lijst Bezuinigen. */
        const val SAVINGS = -1L
        const val DEDUCTIBLE = "savings:deductibleShare"
        fun noteKey(id: Long) = "analysis:note:$id"
        fun monthlyKey(id: Long) = "analysis:monthly:$id"
    }
}

@Component
class InsightScheduler(private val insights: InsightService) {
    @Scheduled(cron = "0 0 6 * * *", zone = "Europe/Amsterdam")
    fun run() = insights.monthly()
}
