package nl.vdzon.budget

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import nl.vdzon.budget.ledger.Category
import nl.vdzon.budget.ledger.Classifier
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.Merchants
import nl.vdzon.budget.ledger.Txn
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable
import java.io.File
import java.math.BigDecimal
import java.time.LocalDate

/**
 * Ontwikkelhulp, geen test: legt de naamherkenning en de voorstellen naast een export van
 * `GET /api/v1/internal/banking/ledger`. Draait alleen met `LEDGER_JSON=<bestand>` en schrijft het
 * verslag naar `LEDGER_REPORT` (buiten de repository; er staan echte tegenpartijen in).
 */
class RealDataReport {
    @Test
    @EnabledIfEnvironmentVariable(named = "LEDGER_JSON", matches = ".+")
    fun report() {
        val json = jacksonObjectMapper().readTree(File(System.getenv("LEDGER_JSON")))
        val categories = Knowledge.defaults.mapIndexed { i, d -> Category(i + 1L, d.name, d.icon, d.color, d.kind, i, d.sys) }
        val posts = categories.map { nl.vdzon.budget.ledger.Post(it.id, it.id, "Overig", type = nl.vdzon.budget.ledger.Post.OTHER) }
        val names = categories.associate { it.id to it.sys }
        val rows = json.path("transactions").mapIndexed { i, t ->
            val m = Merchants.of(t.path("counterparty").asText(), t.path("description").asText())
            Txn(t.path("id").asText(), i.toLong(), t.path("accountId").asText(), LocalDate.parse(t.path("date").asText()),
                BigDecimal(t.path("amount").asText()), t.path("counterparty").asText(), t.path("counterpartyIban").asText(),
                t.path("description").asText(), m.key, m.name, m.detail,
                Knowledge.hintOf(t.path("category").asText(), t.path("source").asText()), null, null, "NONE", null) to t.path("category").asText()
        }
        val mixed = rows.map { it.first.merchantKey }.filter(Knowledge::mixedByDefault).toSet()
        val classifier = Classifier(categories, posts, emptyList(), mixed, json.path("ownIbans").map { it.asText() })
        val out = StringBuilder()
        val outcomes = rows.map { (t, old) -> Triple(t, classifier.classify(t), old) }
        out.appendLine("transacties ${rows.size}, tegenpartijen ${rows.map { it.first.merchantKey }.distinct().size}")
        out.appendLine("bron: " + outcomes.groupingBy { it.second.source }.eachCount())
        out.appendLine("voorstel per categorie: " + outcomes.groupingBy { names[it.second.postId] ?: "-" }.eachCount().toList().sortedByDescending { it.second })
        val open = outcomes.filter { it.second.source != Classifier.INTERNAL }
        out.appendLine("\n== tegenpartijen (niet intern), op aantal: naam | n | som | voorstel | oud | detail-voorbeeld")
        open.groupBy { it.first.merchantKey }.entries.sortedByDescending { it.value.size }.forEach { (key, list) ->
            val t = list.first().first
            val sys = list.groupingBy { names[it.second.postId] ?: "-" }.eachCount().entries.joinToString("/") { "${it.key}${if (list.size > 1) ":" + it.value else ""}" }
            val old = list.groupingBy { it.third }.eachCount().entries.joinToString("/") { it.key + if (list.size > 1) ":" + it.value else "" }
            out.appendLine("${t.merchantName} | ${list.size} | ${list.sumOf { it.first.amount }} | $sys | $old | ${t.detail.take(50)}${if (key in mixed) " [wisselend]" else ""}")
        }
        out.appendLine("\n== ruwe voorbeelden per soort omschrijving")
        rows.groupBy { it.first.description.split(" ").take(2).joinToString(" ").take(24) }.entries.sortedByDescending { it.value.size }.take(40).forEach { (prefix, list) ->
            out.appendLine("-- $prefix (${list.size})")
            list.shuffled(java.util.Random(1)).take(3).forEach { (t, _) -> out.appendLine("   [${t.counterparty}] ${t.description.take(230)}  => ${t.merchantName} | ${t.detail}") }
        }
        File(System.getenv("LEDGER_REPORT") ?: "ledger-report.txt").writeText(out.toString())
    }
}
