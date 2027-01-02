package nl.vdzon.budget.bank

import com.fasterxml.jackson.databind.JsonNode
import java.math.BigDecimal
import java.math.RoundingMode
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate

/*
 * Hoe een boeking van Enable Banking een transactie wordt. Dit is letterlijk dezelfde rekenwijze als
 * in robberts-assistent (`banking/BankService.parseTransaction`, `BankMerchant.kt`, `BankModels.kt`),
 * want de id's moeten precies gelijk blijven: alles wat al is ingedeeld, hangt aan die id's. Pas dit
 * dus niet aan zonder te begrijpen dat elke afwijking dubbele boekingen oplevert.
 */

fun bankHash(value: String): String = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

fun normalizeIban(value: String) = value.replace(" ", "").uppercase()

fun bankTextIban(description: String): String = Regex("(?i)^SEPA (?:Periodieke overb\\.|overboeking)\\s+IBAN:\\s*([A-Z]{2}[0-9]{2}[A-Z0-9]{11,30})\\s+BIC:")
    .find(description)?.groupValues?.get(1)?.let(::normalizeIban).orEmpty()

private val cardPrefix = Regex("(?i)^BEA,\\s*(?:Google Pay|Apple Pay|Betaalpas)\\s+")
private val cardReference = Regex("(?i)(?:,\\s*PAS\\d+\\s+|\\s+)NR:\\s*[A-Z0-9]+(?:\\s*,\\s*|\\s+)\\d{2}\\.\\d{2}\\.\\d{2}/\\d{2}[:.]\\d{2}")
private val foreignCardReference = Regex("(?i)\\s+\\d{2}\\.\\d{2}\\.\\d{2}/\\d{2}:\\d{2}\\s+[^,\\r\\n]+,\\s*LAND:\\s*[A-Z]{3}\\s+KAARTNUMMER:")

/** Bij een pinbetaling laat ABN de begunstigde soms weg; dan staat de winkel in de kop van de omschrijving. */
fun bankCardMerchant(description: String): String {
    val prefix = cardPrefix.find(description) ?: return ""
    val body = description.substring(prefix.range.last + 1)
    val reference = cardReference.find(body) ?: foreignCardReference.find(body) ?: return ""
    val merchant = body.substring(0, reference.range.first).trim().replace(Regex("\\s+"), " ")
    return merchant.takeIf { it.length in 1..120 }.orEmpty()
}

/** De rekening-id: een hash van het rekeningnummer, net als in robberts-assistent. */
fun bankAccountId(iban: String, identificationHash: String): String = bankHash(normalizeIban(iban).ifBlank { identificationHash })

/** Een geboekte transactie zoals de bank hem gaf, met de id die robberts-assistent er ook aan gaf. */
data class ParsedBooking(val id: String, val accountId: String, val date: LocalDate, val amount: BigDecimal,
    val counterparty: String, val counterpartyIban: String, val description: String)

/**
 * [occurrences] telt binnen één ophaalbeurt hoe vaak eenzelfde boeking zonder bankreferentie voorkomt,
 * zodat twee identieke pinbetalingen op één dag niet samenvallen.
 */
fun parseBooking(accountId: String, json: JsonNode, occurrences: MutableMap<String, Int>): ParsedBooking {
    val amountNode = json.path("transaction_amount")
    require(amountNode.path("currency").asText() == "EUR") { "Afwijkende valuta: import vereist controle" }
    val absolute = amountNode.path("amount").asText().toBigDecimal().abs().setScale(2, RoundingMode.UNNECESSARY)
    val debit = when (json.path("credit_debit_indicator").asText()) { "DBIT" -> true; "CRDT" -> false; else -> error("Onbekende betaalrichting") }
    val date = LocalDate.parse(json.path("booking_date").asText())
    val party = if (debit) "creditor" else "debtor"
    val description = json.path("remittance_information").map { it.asText() }.joinToString(" ")
    val reference = json.path("entry_reference").asText("").ifBlank { json.path("transaction_id").asText("") }
    val amount = if (debit) -absolute else absolute
    val counterparty = json.path(party).path("name").asText("")
    val structuredIban = normalizeIban(json.path("${party}_account").path("iban").asText(""))
    val iban = structuredIban.ifBlank { bankTextIban(description) }
    val fingerprint = bankHash(listOf(accountId, date.toString(), amount.toPlainString(), counterparty, structuredIban, description).joinToString("\u0000"))
    val occurrence = occurrences.merge(fingerprint, 1, Int::plus)!!
    val id = bankHash(accountId + ":" + if (reference.isNotBlank()) "ref:$reference" else "fallback:$fingerprint:$occurrence")
    // Zoals robberts-assistent hem doorgaf: een ontbrekende naam of tegenrekening uit de omschrijving gehaald.
    return ParsedBooking(id, accountId, date, amount, counterparty.ifBlank { bankCardMerchant(description) }, iban, description)
}

private val cardMoment = Regex("\\b(\\d{2})\\.(\\d{2})\\.(\\d{2})/\\d{2}[:.]\\d{2}\\b")
private val onlineMoment = Regex("\\b(\\d{2})-(\\d{2})-(\\d{4})\\s+\\d{2}:\\d{2}\\b")

private fun JsonNode.day(field: String): LocalDate? = path(field).asText("").takeIf { it.length >= 10 }
    ?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }

/**
 * De dag waarop echt is betaald. De bank boekt een betaling van zaterdag pas op maandag, soms dus met een
 * datum die nog moet komen. Staat de echte dag nergens, dan is het de boekdatum, maar nooit na [today].
 */
fun paidOn(json: JsonNode, booked: LocalDate, description: String, today: LocalDate): LocalDate {
    val latest = minOf(booked, today)
    fun date(m: MatchResult?) = m?.destructured?.let { (d, mo, y) ->
        runCatching { LocalDate.of(y.toInt().let { if (it < 100) 2000 + it else it }, mo.toInt(), d.toInt()) }.getOrNull() }
    return listOf(json.day("transaction_date"), date(cardMoment.find(description)), date(onlineMoment.find(description)))
        .firstOrNull { it != null && it <= latest && it >= booked.minusDays(6) } ?: latest
}

/**
 * Een betaling die nog in behandeling is. Zo'n betaling heeft vaak nog geen boekdatum of kenmerk; de id geldt
 * alleen zolang ze in behandeling is. Zodra de bank haar boekt, komt ze onder haar eigen id terug.
 */
fun parsePending(accountId: String, json: JsonNode, occurrences: MutableMap<String, Int>, today: LocalDate): ParsedBooking {
    val date = json.day("booking_date") ?: json.day("transaction_date") ?: json.day("value_date") ?: today
    val dated = (json.deepCopy<JsonNode>() as com.fasterxml.jackson.databind.node.ObjectNode).put("booking_date", date.toString())
    val b = parseBooking(accountId, dated, mutableMapOf())
    val reference = json.path("entry_reference").asText("")
    val print = reference.ifBlank { listOf(json.path("booking_date").asText(""), json.path("transaction_date").asText(""), b.amount.toPlainString(), b.counterparty, b.description).joinToString("\u0000") }
    return b.copy(id = bankHash("$accountId:open:$print:${occurrences.merge(print, 1, Int::plus)}"))
}

/** Geboekt saldo heeft de voorkeur: dat sluit aan op de geboekte transacties die we tonen. */
fun bankBalance(balances: JsonNode): Pair<BigDecimal, Instant>? {
    val order = listOf("CLBD", "ITBD", "XPCD", "CLAV", "ITAV")
    return balances.filter { it.path("balance_amount").path("currency").asText() == "EUR" }
        .minByOrNull { order.indexOf(it.path("balance_type").asText()).let { i -> if (i < 0) order.size else i } }
        ?.let { it.path("balance_amount").path("amount").asText().toBigDecimal() to Instant.now() }
}
