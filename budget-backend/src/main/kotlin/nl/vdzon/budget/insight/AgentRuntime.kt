package nl.vdzon.budget.insight

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.slf4j.LoggerFactory
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant

/**
 * Poort naar de Agent Runtime (de "agent-factory"): alle AI van deze app loopt hierdoorheen, er is
 * bewust geen directe verbinding met een AI-leverancier.
 */
interface AgentRuntime {
    /** Voert [instruction] uit en geeft het resultaat volgens [resultSchema]. [key] maakt de job idempotent. */
    fun run(key: String, instruction: String, resultSchema: JsonNode): JsonNode
}

/** De Agent Runtime v2: `POST /v2/jobs`, pollen tot een eindstatus, dan `GET /v2/jobs/{id}/result`. */
class HttpAgentRuntime(
    private val baseUrl: String,
    private val token: String,
    private val vendor: String,
    private val model: String,
    private val mapper: ObjectMapper,
    private val maxWait: Duration = Duration.ofMinutes(25),
) : AgentRuntime {
    private val log = LoggerFactory.getLogger(javaClass)
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build()

    override fun run(key: String, instruction: String, resultSchema: JsonNode): JsonNode {
        require(instruction.length <= MAX_INSTRUCTION) { "De opdracht is te lang voor de Agent Runtime" }
        val started = Instant.now()
        val body = mapper.createObjectNode().apply {
            put("idempotencyKey", key)
            put("jobKind", "APPLICATION_WORK")
            put("taskType", "STRUCTURED_GENERATION")
            putPOJO("execution", mapOf("vendorId" to vendor, "model" to model, "mode" to "SUBSCRIPTION"))
            putPOJO("input", mapOf("instruction" to instruction, "objects" to emptyList<Any>()))
            putObject("output").apply { set<JsonNode>("resultSchema", resultSchema); putArray("artifacts") }
            put("executionTimeoutSeconds", 1200)
        }
        val created = send(HttpRequest.newBuilder(uri("/v2/jobs")).header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).timeout(Duration.ofSeconds(60)))
        if (created.statusCode() !in setOf(200, 201, 202)) throw IOException("Job aanmaken gaf HTTP ${created.statusCode()}: ${created.body().take(300)}")
        val jobId = mapper.readTree(created.body()).path("id").asText()
        check(jobId.isNotBlank()) { "De Agent Runtime gaf geen job-id terug" }
        val deadline = Instant.now().plus(maxWait)
        while (Instant.now().isBefore(deadline)) {
            val job = mapper.readTree(send(HttpRequest.newBuilder(uri("/v2/jobs/$jobId")).GET().timeout(Duration.ofSeconds(30))).body())
            when (val status = job.path("status").asText()) {
                "SUCCEEDED" -> {
                    val result = mapper.readTree(send(HttpRequest.newBuilder(uri("/v2/jobs/$jobId/result")).GET().timeout(Duration.ofSeconds(60))).body())
                    log.info("[AgentRuntime] job {} klaar in {} s", jobId, Duration.between(started, Instant.now()).seconds)
                    return result.path("result")
                }
                "FAILED", "CANCELLED" -> throw IOException("De analyse is mislukt ($status${job.path("errorCode").asText("").let { if (it.isBlank()) "" else ": $it" }})")
            }
            Thread.sleep(3_000)
        }
        runCatching { send(HttpRequest.newBuilder(uri("/v2/jobs/$jobId/cancel")).POST(HttpRequest.BodyPublishers.noBody()).timeout(Duration.ofSeconds(30))) }
        throw IOException("De analyse was niet binnen ${maxWait.toMinutes()} minuten klaar")
    }

    private fun send(builder: HttpRequest.Builder): HttpResponse<String> =
        http.send(builder.header("Authorization", "Bearer $token").build(), HttpResponse.BodyHandlers.ofString())

    private fun uri(path: String) = URI.create(baseUrl.trimEnd('/') + path)

    companion object {
        const val MAX_INSTRUCTION = 60_000
    }
}

/**
 * Alleen lokaal en in tests: een voorspelbare analyse uit de meegestuurde gegevens, zodat het scherm
 * zonder Agent Runtime te bekijken is. Er staat duidelijk bij dat het een proefanalyse is.
 */
class SampleAgentRuntime(private val mapper: ObjectMapper) : AgentRuntime {
    override fun run(key: String, instruction: String, resultSchema: JsonNode): JsonNode {
        val data = mapper.readTree(instruction.substringAfter(InsightPrompt.DATA_MARKER).trim())
        if (data.has("marked")) {
            val marked = data.path("marked").toList()
            return mapper.valueToTree(mapOf(
                "summary" to "Proefplan (zonder AI) voor ${marked.size} posten; het echte plan zoekt actuele prijzen op.",
                "items" to marked.map { p ->
                    val now = p.path("actualPerMonth").asDouble()
                    mapOf("postIds" to listOf(p.path("id").asLong()), "label" to p.path("name").asText(), "nowPerMonth" to now,
                        "reasonablePerMonth" to Math.round(now * 0.7), "extremePerMonth" to Math.round(now * 0.3),
                        "reasonableText" to "Proef: een goedkopere vorm.", "extremeText" to "Proef: opzeggen of het goedkoopste alternatief.",
                        "effort" to "laag", "keep" to false)
                },
                "extra" to emptyList<Any>(),
            ))
        }
        val posts = data.path("posts").toList()
        fun total(p: JsonNode, field: String) = p.path(field).sumOf { it.asDouble() }
        val biggest = posts.filter { it.path("type").asText() != "O" }.maxByOrNull { total(it, "thisYear") }
        val growing = posts.maxByOrNull { total(it, "thisYear") - total(it, "lastYear") }
        val sum = posts.sumOf { total(it, "thisYear") }
        val before = posts.sumOf { total(it, "lastYear") }
        val result = mapOf(
            "summary" to "Proefanalyse (zonder AI): in deze categorie ging de afgelopen 12 maanden € ${sum.toInt()} om, tegen € ${before.toInt()} de 12 maanden daarvoor.",
            "points" to listOfNotNull(
                growing?.let { mapOf("tone" to "up", "title" to "${it.path("name").asText()} veranderde het meest",
                    "text" to "Van € ${total(it, "lastYear").toInt()} naar € ${total(it, "thisYear").toInt()} per jaar.", "postId" to it.path("id").asLong(),
                    "amountPerYear" to (total(it, "thisYear") - total(it, "lastYear")), "respect" to false) },
                biggest?.let { mapOf("tone" to "same", "title" to "Grootste post: ${it.path("name").asText()}", "text" to "€ ${total(it, "thisYear").toInt()} in 12 maanden.",
                    "postId" to it.path("id").asLong(), "amountPerYear" to null, "respect" to false) },
            ),
            "budgetText" to "Dit is een proefanalyse; de echte analyse vergelijkt hier je budgetten met elkaar.",
            "monthText" to "Proef: hier staat wat er in de laatste maand opviel.",
            "comparison" to posts.filter { it.path("type").asText() != "O" && total(it, "thisYear") > 0 }.sortedByDescending { total(it, "thisYear") }.take(4)
                .takeIf { it.isNotEmpty() }?.let { top ->
                    mapOf("group" to "Proefgroep (zonder AI)", "source" to "proefcijfers, geen echte bron", "text" to "Zo ziet de vergelijking eruit; de echte analyse zoekt cijfers op bij het CBS en het Nibud.",
                        "lowIncomeText" to "Proef: hier staat hoe een huishouden met een minimuminkomen rondkomt.",
                        "groups" to InsightPrompt.GROUP_KEYS.mapIndexed { i, k -> mapOf("key" to k, "label" to k, "netIncomePerYear" to listOf(24000, 36000, 60000, 80000, 120000)[i]) },
                        "rows" to top.mapIndexed { i, p -> mapOf("label" to p.path("name").asText(), "postId" to p.path("id").asLong(),
                            "ours" to total(p, "thisYear") / 12, "typical" to total(p, "thisYear") / 12 * (if (i % 2 == 0) 0.7 else 1.2),
                            "values" to listOf(0.4, 0.6, 0.8, 1.0, 1.3).map { f -> total(p, "thisYear") / 12 * (if (i % 2 == 0) 0.7 else 1.2) * f },
                            "postIds" to listOf(p.path("id").asLong()), "source" to "proef", "estimate" to (i % 2 == 1)) })
                },
            "postAdvice" to posts.filter { it.path("wantToSave").asBoolean() }.map {
                mapOf("postId" to it.path("id").asLong(), "title" to "Proefadvies: 20% lager", "text" to "Een voorbeeldadvies voor een post die je wilt onderzoeken.",
                    "newYearAmount" to total(it, "thisYear") * 0.8, "savingPerYear" to total(it, "thisYear") * 0.2)
            },
            "ideas" to listOfNotNull(biggest?.let {
                mapOf("id" to "proef-${it.path("id").asLong()}", "title" to "${it.path("name").asText()} 10% lager", "text" to "Een voorbeeldidee om de knoppen te proberen.",
                    "savingMin" to total(it, "thisYear") * 0.1, "savingMax" to total(it, "thisYear") * 0.1, "postId" to it.path("id").asLong(),
                    "newYearAmount" to total(it, "thisYear") * 0.9)
            }),
            "questions" to listOf(mapOf("id" to "proef-vraag", "text" to "Klopt het beeld van deze proefanalyse?")),
        )
        return mapper.valueToTree(result)
    }
}
