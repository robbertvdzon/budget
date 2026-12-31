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
data class Household(val composition: String = "", val age: String = "", val income: String = "", val housing: String = "", val work: String = "")

data class NoteRequest(val note: String = "")
data class MonthlyRequest(val on: Boolean = false)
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
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "analyse").apply { isDaemon = true } }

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
        "configured" to (runtime != null),
        "sample" to sample,
        "note" to (repo.setting(noteKey(categoryId)) ?: ""),
        "monthly" to (repo.setting(monthlyKey(categoryId)) == "true"),
        "household" to household(),
        "analyses" to analyses.forCategory(categoryId),
    )

    fun household(): Household = repo.setting(HOUSEHOLD)?.let { runCatching { mapper.readValue(it, Household::class.java) }.getOrNull() } ?: Household()

    fun saveHousehold(h: Household): Household {
        fun clean(v: String) = v.trim().take(80)
        val value = Household(clean(h.composition), clean(h.age), clean(h.income), clean(h.housing), clean(h.work))
        repo.putSetting(HOUSEHOLD, mapper.writeValueAsString(value))
        return value
    }

    fun saveNote(categoryId: Long, note: String) {
        requireCategory(categoryId)
        require(note.length <= 4000) { "De toelichting is te lang (meer dan 4.000 tekens)" }
        repo.putSetting(noteKey(categoryId), note.trim())
    }

    fun setMonthly(categoryId: Long, on: Boolean) {
        requireCategory(categoryId)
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
        requireCategory(categoryId)
        val runtime = runtime ?: throw IllegalArgumentException("De AI is nog niet gekoppeld (de Agent Runtime-sleutel ontbreekt).")
        require(analyses.forCategory(categoryId, 5).none { it.status == "RUNNING" }) { "Er loopt al een analyse voor deze categorie" }
        val period = YearMonth.from(today).minusMonths(1)
        val id = analyses.insert(categoryId, period.toString(), Instant.now())
        worker.submit { run(id, categoryId, period, notify, runtime) }
        return analyses.find(id)!!
    }

    private fun run(id: Long, categoryId: Long, period: YearMonth, notify: Boolean, runtime: AgentRuntime) {
        try {
            val data = data(categoryId, period)
            val result = runtime.run("budget:analysis:$id:${java.util.UUID.randomUUID()}", InsightPrompt.instruction(mapper, data), InsightPrompt.schema(mapper))
            analyses.finish(id, result)
            storeBenchmarks(categoryId, result)
            val category = repo.categories().firstOrNull { it.id == categoryId }
            if (notify && category != null) {
                alerts.send("ANALYSIS", "Analyse van ${category.name} staat klaar", result.path("summary").asText().take(180), "#/categorie/$categoryId?v=analyse")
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
            sums[key] = (sums[key] ?: BigDecimal.ZERO) + if (income) t.amount else t.amount.negate()
        }
        fun series(post: Long, from: Int) = months.subList(from, from + 12).map { (sums[post to it] ?: BigDecimal.ZERO).setScale(0, RoundingMode.HALF_UP) }
        val budgets = repo.budgets()
        val decisions = analyses.forCategory(categoryId, 24).filter { it.status == "DONE" }
        fun rejectedIn(a: Analysis, key: String) = a.decisions.path(key).path("state").asText() == "rejected"
        val rejected = decisions.flatMap { a ->
            a.content?.path("ideas")?.filter { rejectedIn(a, "idea:${it.path("id").asText()}") }?.map { it.path("title").asText() }.orEmpty() +
                a.content?.path("postAdvice")?.filter { rejectedIn(a, "idea:post-${it.path("postId").asLong()}") }
                    ?.map { "Advies voor post ${it.path("postId").asLong()}: ${it.path("title").asText()}" }.orEmpty()
        }.distinct()
        val previous = decisions.firstOrNull { it.content?.path("comparison")?.isObject == true }?.content?.path("comparison")
        val answers = decisions.flatMap { a ->
            a.content?.path("questions")?.mapNotNull { q ->
                a.decisions.path("question:${q.path("id").asText()}").path("answer").asText("").takeIf { it.isNotBlank() }
                    ?.let { mapOf("question" to q.path("text").asText(), "answer" to it, "month" to a.period) }
            }.orEmpty()
        }
        return mapOf(
            "period" to period.toString(),
            "months" to mapOf("thisYear" to months.subList(12, 24).map(YearMonth::toString), "lastYear" to months.subList(0, 12).map(YearMonth::toString)),
            "category" to mapOf("name" to category.name, "description" to category.description, "kind" to category.kind),
            "household" to household(),
            "note" to (repo.setting(noteKey(categoryId)) ?: ""),
            "posts" to posts.map { p ->
                mapOf("id" to p.id, "name" to p.name, "description" to p.description,
                    "type" to p.type, "typeMeaning" to when (p.type) { "R" -> "terugkerend"; "E" -> "eenmalig"; else -> "overig (losse betalingen)" },
                    "level" to p.level, "every" to p.every, "timesPerYear" to p.times,
                    "wantToSave" to p.saveCheck, "saveNote" to p.saveNote,
                    "thisYear" to series(p.id, 12), "lastYear" to series(p.id, 0),
                    "budgets" to budgets.mapNotNull { b -> b.lines.firstOrNull { it.postId == p.id }?.let { l -> mapOf("budget" to b.name, "months" to l.months) } })
            },
            "budgets" to budgets.map { mapOf("name" to it.name, "year" to it.year, "active" to it.active) },
            "rejectedIdeas" to rejected,
            "answers" to answers,
            "previousComparison" to previous,
        )
    }

    /** Elke ochtend: categorieën met een maandelijkse analyse krijgen er een over de vorige maand. */
    fun monthly(today: LocalDate = LocalDate.now(zone)) {
        if (runtime == null || runtime is SampleAgentRuntime) return
        val period = YearMonth.from(today).minusMonths(1).toString()
        repo.categories().filter { repo.setting(monthlyKey(it.id)) == "true" }.forEach { c ->
            if (!analyses.hasPeriod(c.id, period)) runCatching { start(c.id, notify = true, today = today) }
                .onFailure { log.warn("Maandelijkse analyse van {} niet gestart: {}", c.name, it.message) }
        }
    }

    private fun requireCategory(id: Long) = repo.categories().firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")

    companion object {
        const val HOUSEHOLD = "household"
        fun noteKey(id: Long) = "analysis:note:$id"
        fun monthlyKey(id: Long) = "analysis:monthly:$id"
    }
}

@Component
class InsightScheduler(private val insights: InsightService) {
    @Scheduled(cron = "0 0 6 * * *", zone = "Europe/Amsterdam")
    fun run() = insights.monthly()
}
