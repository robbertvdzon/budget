package nl.vdzon.budget.ledger

import jakarta.annotation.PostConstruct
import nl.vdzon.budget.alerts.AlertService
import nl.vdzon.budget.bank.BankGateway
import nl.vdzon.budget.cards.CardStatements
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.util.UUID

data class AssignItem(val merchantKey: String? = null, val txns: List<Long>? = null, val categoryId: Long? = null)
/** Een bestaande regel die naar een andere categorie gaat; de voorwaarden blijven zoals ze zijn. */
data class RuleMove(val id: Long = 0, val categoryId: Long = 0)
data class RuleInput(val id: Long? = null, val categoryId: Long = 0, val merchantKey: String = "", val contains: String = "",
    val direction: String = "", val amountMin: BigDecimal? = null, val amountMax: BigDecimal? = null, val account: String = "")
/** [description] en [nature] zijn optioneel: wie ze weglaat, laat ze zoals ze zijn. */
data class CategoryInput(val id: Long? = null, val name: String = "", val icon: String = "", val color: String = "",
    val kind: String = Knowledge.EXPENSE, val budget: BigDecimal? = null, val period: String = "M",
    val description: String? = null, val nature: String? = null)
data class BudgetInput(val id: Long = 0, val budget: BigDecimal? = null, val period: String = "M")
data class ItemInput(val id: Long? = null, val categoryId: Long = 0, val name: String = "", val amount: BigDecimal = BigDecimal.ZERO,
    val every: Int = 0, val start: String = "", val merchantKey: String = "")
/** Een nieuw plan (leeg, of een kopie van [copyOf]) of met [id] een andere naam voor een bestaand plan. */
data class PlanInput(val id: Long? = null, val name: String = "", val copyOf: Long? = null)
/** Wat een plan met een vast bedrag doet: 0 is stoppen, een bedrag is verlagen, niets is weer zoals in het budget. */
data class PlanItemInput(val itemId: Long = 0, val amount: BigDecimal? = null)
/** Het wisselende bedrag van een categorie in een plan; zonder bedrag geldt weer wat in het budget staat. */
data class PlanCategoryInput(val categoryId: Long = 0, val budget: BigDecimal? = null, val period: String = "M")

/** Antwoord op elke wijziging: de gewijzigde betalingen plus alle kleine lijsten opnieuw. */
data class Mutation(val version: Long, val rows: List<List<Any?>>, val meta: Map<String, Any?>, val undo: String?)

/**
 * Het huishoudboekje: transacties ophalen bij robberts-assistent, indelen met regels, en alle
 * wijzigingen van de gebruikers. Alles loopt achter één slot; het is één huishouden met een paar
 * duizend betalingen, dus elke wijziging deelt simpelweg alles opnieuw in.
 */
@Service
class LedgerService(
    private val repo: LedgerRepository,
    private val gateway: BankGateway,
    private val alerts: AlertService,
    transactionManager: PlatformTransactionManager,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val tx = TransactionTemplate(transactionManager)
    private val lock = Any()
    private val undoStack = LinkedHashMap<String, List<() -> Unit>>()

    /** Verandert bij elke wijziging; de app vraagt hiermee na of de ander iets heeft aangepast. */
    private val versionCounter = java.util.concurrent.atomic.AtomicLong(System.currentTimeMillis())
    val version: Long get() = versionCounter.get()
    private fun bump() { versionCounter.updateAndGet { maxOf(it + 1, System.currentTimeMillis()) } }

    @PostConstruct
    fun init() = synchronized(lock) {
        tx.execute {
            if (repo.categories().isEmpty()) Knowledge.defaults.forEachIndexed { index, d ->
                repo.insertCategory(Category(0, d.name, d.icon, d.color, d.kind, (index + 1) * 10, null, d.period, d.sys, d.description))
            }
            // Een huishoudboekje van voor deze categorie krijgt hem er alsnog bij, direct na de laatste uitgavencategorie.
            repo.categories().let { existing ->
                if (existing.none { it.sys == Knowledge.UNKNOWN }) {
                    val d = Knowledge.unknownCategory
                    val name = if (existing.any { it.name.equals(d.name, ignoreCase = true) }) "${d.name} (app)" else d.name
                    val sort = (existing.filter { it.kind == Knowledge.EXPENSE }.maxOfOrNull { it.sort } ?: existing.maxOfOrNull { it.sort } ?: 0) + 5
                    repo.insertCategory(Category(0, name, d.icon, d.color, d.kind, sort, null, d.period, d.sys, d.description))
                }
            }
            // Categorieën van voor de toelichting krijgen eenmalig de standaardtekst.
            repo.fillDescriptions((Knowledge.defaults + Knowledge.unknownCategory).associate { it.sys to it.description })
            // Na een verbetering van de naamherkenning krijgen alle bestaande betalingen hun nieuwe tegenpartij.
            if (repo.setting("merchantVersion") != MERCHANT_VERSION) {
                repo.transactions().forEach { t ->
                    val m = Merchants.of(t.counterparty, t.description)
                    if (m.key != t.merchantKey || m.name != t.merchantName || m.detail != t.detail)
                        repo.updateTxnFacts(t.copy(merchantKey = m.key, merchantName = m.name, detail = m.detail))
                }
                repo.putSetting("merchantVersion", MERCHANT_VERSION)
            }
            reclassify()
        }
        Unit
    }

    // ---------------------------------------------------------------- ophalen

    data class SyncSummary(val added: Int, val total: Int)

    fun sync(): SyncSummary {
        val summary = synchronized(lock) {
            val snapshot = gateway.snapshot(repo.latestBooked()?.minusDays(100))
            val now = Instant.now()
            var added = 0
            val changed = tx.execute {
                snapshot.accounts.forEach { repo.upsertAccount(it.id, it.iban, it.name, it.balance, it.balanceAt) }
                repo.putSetting("ownIbans", snapshot.ownIbans.joinToString(","))
                val existing = repo.transactions().associateBy { it.id }
                val known = repo.knownMerchants().toMutableSet()
                snapshot.transactions.forEach { row ->
                    val m = Merchants.of(row.counterparty, row.description)
                    val fresh = Txn(row.id, 0, row.accountId, row.date, row.amount.setScale(2, RoundingMode.HALF_UP), row.counterparty.take(300),
                        row.counterpartyIban.take(40), row.description.take(1000), m.key, m.name, m.detail,
                        Knowledge.hintOf(row.assistantCategory, row.assistantSource), null, null, Classifier.NONE, null)
                    val old = existing[row.id]
                    if (old == null) { repo.insertTxn(fresh, now); added++ }
                    else if (old.copy(n = 0, manualCategoryId = null, categoryId = null, source = Classifier.NONE, ruleId = null) != fresh) repo.updateTxnFacts(fresh)
                    if (known.add(m.key) && Knowledge.mixedByDefault(m.key)) repo.setMixed(m.key, true)
                }
                repo.putSetting("lastSync", now.toString())
                snapshot.lastSync?.let { repo.putSetting("bankLastSync", it.toString()) }
                reclassify()
            }!!
            if (added > 0 || changed.isNotEmpty()) bump()
            SyncSummary(added, repo.transactionCount())
        }
        log.info("Transacties opgehaald: {} nieuw, {} totaal", summary.added, summary.total)
        runCatching { alerts.evaluate(notify = true, added = summary.added) }.onFailure { log.warn("Meldingen controleren mislukt: {}", it.message) }
        return summary
    }

    /** Deelt alles opnieuw in en bewaart wat veranderde. Alleen binnen het slot en een transactie aanroepen. */
    private fun reclassify(): List<Txn> {
        // Een rekening die niet meetelt (bijvoorbeeld zakelijk) is voor het huishouden een gewone tegenpartij:
        // wat daarvandaan komt is inkomen, geen verschuiving tussen eigen rekeningen.
        val accounts = repo.accounts()
        val outside = accounts.filterNot { it.included }.map { Classifier.squash(it.iban) }.toSet()
        val ownIbans = (repo.setting("ownIbans").orEmpty().split(",") + accounts.map { it.iban }).filterNot { Classifier.squash(it) in outside }
        val transactions = repo.transactions()
        // Na een afschrift schrijft de kaartmaatschappij het nieuwe saldo binnen een paar weken af. Telt de
        // kaart zelf niet mee, dan blijft de afrekening gewoon een uitgave.
        val cardsOutside = accounts.filterNot { it.included }.map { it.id }.toSet()
        val settlements = repo.cardStatements().filter { it.balance.signum() > 0 && Classifier.CARD_ACCOUNT + it.card !in cardsOutside }
            .map { Classifier.Settlement(it.balance, it.date.minusDays(3), it.date.plusDays(45)) }
        val classifier = Classifier(repo.categories(), repo.rules(), repo.mixed(), ownIbans, Classifier.payers(transactions), settlements)
        val changed = transactions.mapNotNull { t ->
            val o = classifier.classify(t)
            if (o.categoryId != t.categoryId || o.source != t.source || o.ruleId != t.ruleId)
                t.copy(categoryId = o.categoryId, source = o.source, ruleId = o.ruleId) else null
        }
        repo.updateOutcomes(changed)
        return changed
    }

    // ---------------------------------------------------------------- creditcard

    /** Wat er met één ingestuurd afschrift is gebeurd. */
    data class CardImport(val file: String, val ok: Boolean, val message: String, val date: String? = null, val added: Int = 0, val known: Int = 0)

    /**
     * Leest één creditcardafschrift in. De aankopen komen als gewone betalingen onder een eigen
     * rekening per kaart; een afschrift nog een keer inlezen voegt niets dubbel toe. De afschrijving
     * van de kaartmaatschappij op de bankrekening telt daarna niet meer mee: die zou alles dubbel tellen.
     */
    fun importCard(file: String, pdf: ByteArray): CardImport {
        val name = file.substringAfterLast('/').substringAfterLast('\\').take(80)
        val statement = try { CardStatements.read(pdf) } catch (e: IllegalArgumentException) {
            return CardImport(name, false, e.message ?: CardStatements.UNREADABLE)
        } catch (e: Exception) {
            log.warn("Creditcardafschrift lezen mislukt: {}", e.javaClass.simpleName)
            return CardImport(name, false, CardStatements.UNREADABLE)
        }
        if (statement.lines.isEmpty()) return CardImport(name, true, "Op dit afschrift staan geen aankopen.", statement.date.toString())
        var added = 0
        synchronized(lock) {
            val now = Instant.now()
            tx.execute {
                val existing = repo.transactions().filter { it.id.startsWith(Classifier.CARD_ACCOUNT) }.associateBy { it.id }
                val known = repo.knownMerchants().toMutableSet()
                val seen = HashMap<String, Int>()
                statement.lines.map { it.card }.distinct().forEach { card -> repo.upsertAccount(Classifier.CARD_ACCOUNT + card, "", "Creditcard ····$card", null, null) }
                statement.lines.forEach { line ->
                    // Twee dezelfde aankopen op één dag zijn twee betalingen: de hoeveelste het is, hoort bij het kenmerk.
                    val same = listOf(line.card, line.date, line.booked, line.merchant, line.place, line.amount.toPlainString()).joinToString("|")
                    val nth = seen.merge(same, 1, Int::plus)!!
                    val id = Classifier.CARD_ACCOUNT + sha("$same|$nth").take(40)
                    val description = listOf("Creditcard", listOf(line.place, line.country).filter { it.isNotBlank() }.joinToString(" "), line.foreign)
                        .filter { it.isNotBlank() }.joinToString(", ")
                    val m = Merchants.ofCard(line.merchant, line.place, line.country, line.foreign)
                    val fresh = Txn(id, 0, Classifier.CARD_ACCOUNT + line.card, line.date, line.amount.setScale(2, RoundingMode.HALF_UP), line.merchant.take(300), "",
                        description.take(1000), m.key, m.name, m.detail, "", null, null, Classifier.NONE, null)
                    val old = existing[id]
                    // Al ingelezen: alleen bijwerken als de app de regel inmiddels anders leest. Je eigen indeling blijft staan.
                    if (old == null) { repo.insertTxn(fresh, now); added++ }
                    else if (old.copy(n = 0, manualCategoryId = null, categoryId = null, source = Classifier.NONE, ruleId = null) != fresh) repo.updateTxnFacts(fresh)
                    if (known.add(m.key) && Knowledge.mixedByDefault(m.key)) repo.setMixed(m.key, true)
                }
                repo.putCardStatement(statement.lines.first().card, statement.date, statement.number, statement.balance, statement.lines.size, now)
                reclassify()
            }
            bump()
        }
        runCatching { alerts.evaluate(notify = false) }
        val known = statement.lines.size - added
        val message = when {
            added == 0 -> "Dit afschrift was al ingelezen."
            known == 0 -> "$added ${if (added == 1) "betaling" else "betalingen"} ingelezen."
            else -> "$added nieuwe ${if (added == 1) "betaling" else "betalingen"} ingelezen; $known stonden er al."
        }
        return CardImport(name, true, message, statement.date.toString(), added, known)
    }

    private fun sha(text: String) = java.security.MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }

    // ---------------------------------------------------------------- lezen

    fun ledger(user: String): Map<String, Any?> = synchronized(lock) {
        meta() + mapOf(
            "user" to user,
            "version" to version,
            "demo" to gateway.demo,
            "transactions" to repo.transactions().map(::row),
            "notifications" to repo.notifications(),
            "readUpTo" to (repo.setting("read:$user")?.toLongOrNull() ?: 0L),
        )
    }

    private fun meta(): Map<String, Any?> {
        val settings = repo.settings()
        return mapOf(
            "accounts" to repo.accounts().map { mapOf("id" to shortId(it.id), "iban" to it.iban, "name" to it.name, "label" to it.label,
                "included" to it.included, "balance" to it.balance, "balanceAt" to it.balanceAt?.toString()) },
            "categories" to repo.categories(),
            "rules" to repo.rules(),
            "items" to repo.items(),
            "mixed" to repo.mixed().sorted(),
            "notFixed" to repo.notFixed(),
            "cardStatements" to repo.cardStatements().map { mapOf("card" to it.card, "date" to it.date.toString(), "lines" to it.lines) },
            "plans" to repo.plans().map { mapOf("id" to it.id, "name" to it.name, "items" to it.items, "categories" to it.categories) },
            "stopped" to repo.stopped().map { mapOf("id" to it.id, "merchantKey" to it.merchantKey, "categoryId" to it.categoryId, "name" to it.name,
                "amount" to it.amount, "stoppedAt" to it.stoppedAt.toString()) },
            "settings" to mapOf(
                "warnAt" to (settings["warnAt"]?.toIntOrNull() ?: 80),
                "notifyOver" to (settings["notifyOver"] != "false"),
                "notifyReview" to (settings["notifyReview"] != "false"),
            ),
            "lastSync" to settings["lastSync"],
            "bankLastSync" to settings["bankLastSync"],
        )
    }

    private fun shortId(accountId: String) = accountId.take(10)

    /** Eén betaling als compacte rij; de volgorde van de velden staat ook in de webapp (`store.ts`). */
    private fun row(t: Txn): List<Any?> = listOf(t.n, shortId(t.accountId), t.booked.toString(),
        t.amount.movePointRight(2).toLong(), t.merchantKey, t.merchantName, t.detail, t.counterparty, t.description,
        t.categoryId, sourceCode(t.source), t.ruleId)

    private fun sourceCode(source: String) = when (source) {
        Classifier.MANUAL -> "M"; Classifier.RULE -> "R"; Classifier.INTERNAL -> "I"; Classifier.SUGGEST -> "S"; else -> "N"
    }

    // ---------------------------------------------------------------- wijzigen

    private fun mutate(undoable: Boolean = true, block: (undo: MutableList<() -> Unit>) -> Unit): Mutation {
        val result = synchronized(lock) {
            val steps = mutableListOf<() -> Unit>()
            val changed = tx.execute { block(steps); reclassify() }!!
            bump()
            val token = if (undoable && steps.isNotEmpty()) UUID.randomUUID().toString().also { token ->
                undoStack[token] = steps.toList()
                while (undoStack.size > 30) undoStack.remove(undoStack.keys.first())
            } else null
            Mutation(version, changed.map(::row), meta(), token)
        }
        // Een eigen wijziging geeft geen pushbericht; de stand wordt alleen bijgewerkt.
        runCatching { alerts.evaluate(notify = false) }
        return result
    }

    fun undo(token: String): Mutation {
        val result = synchronized(lock) {
            val steps = undoStack.remove(token) ?: throw IllegalArgumentException("Dit kan niet meer ongedaan worden gemaakt.")
            val changed = tx.execute { steps.asReversed().forEach { it() }; reclassify() }!!
            bump()
            Mutation(version, changed.map(::row), meta(), null)
        }
        runCatching { alerts.evaluate(notify = false) }
        return result
    }

    /**
     * Indelen. Met een [AssignItem.merchantKey] ontstaat (of wijzigt) de regel "tegenpartij is ...",
     * die ook voor toekomstige betalingen geldt. Met [AssignItem.txns] krijgen alleen die betalingen
     * een eigen keuze; `categoryId = null` haalt die keuze weer weg. Met [moves] verhuizen bestaande
     * regels naar een andere categorie: zo gaat een tegenpartij die al regels heeft in één keer over.
     */
    fun assign(user: String, items: List<AssignItem>, rules: List<RuleInput> = emptyList(), moves: List<RuleMove> = emptyList()): Mutation = mutate { undo ->
        require((items.isNotEmpty() || rules.isNotEmpty() || moves.isNotEmpty()) && items.size <= 2000 && rules.size <= 20 && moves.size <= 50) { "Niets om in te delen" }
        val categories = repo.categories()
        val categoryIds = categories.map { it.id }.toSet()
        val unknown = categories.firstOrNull { it.sys == Knowledge.UNKNOWN }?.id
        // Alles in dezelfde stap, zodat één keer "ongedaan maken" het hele indelen terugdraait.
        if (moves.isNotEmpty()) {
            val existing = repo.rules().associateBy { it.id }
            moves.forEach { move ->
                val rule = existing[move.id] ?: throw IllegalArgumentException("Deze regel bestaat niet meer")
                require(move.categoryId in categoryIds) { "Deze categorie bestaat niet meer" }
                require(move.categoryId != unknown) { "Deze categorie vult de app zelf; kies een andere" }
                if (rule.categoryId != move.categoryId) {
                    repo.updateRule(rule.copy(categoryId = move.categoryId))
                    undo += { repo.updateRule(rule) }
                }
            }
        }
        rules.forEach { input ->
            val id = repo.insertRule(ruleOf(user, input.copy(id = null)))
            undo += { repo.deleteRule(id) }
        }
        val merchantRules = repo.rules().filter { it.merchantOnly }.associateBy { it.merchantKey }.toMutableMap()
        val mixed = repo.mixed()
        val byN by lazy { repo.transactions().associateBy { it.n } }
        items.forEach { item ->
            require(item.categoryId == null || item.categoryId in categoryIds) { "Deze categorie bestaat niet meer" }
            require(item.categoryId == null || item.categoryId != unknown) { "Deze categorie vult de app zelf; kies een andere" }
            val key = item.merchantKey?.trim().orEmpty()
            if (key.isNotEmpty()) {
                val category = requireNotNull(item.categoryId) { "Kies een categorie" }
                val existing = merchantRules[key]
                if (existing == null) {
                    val rule = Rule(0, category, merchantKey = key.take(120), createdBy = user)
                    val id = repo.insertRule(rule)
                    merchantRules[key] = rule.copy(id = id)
                    undo += { repo.deleteRule(id) }
                } else if (existing.categoryId != category) {
                    repo.updateRule(existing.copy(categoryId = category))
                    merchantRules[key] = existing.copy(categoryId = category)
                    undo += { repo.updateRule(existing) }
                }
                if (key in mixed) { repo.setMixed(key, false); undo += { repo.setMixed(key, true) } }
            }
            val ns = item.txns.orEmpty()
            if (ns.isNotEmpty()) {
                val before = ns.mapNotNull { byN[it] }.groupBy({ it.manualCategoryId }, { it.n })
                repo.setManual(ns, item.categoryId)
                undo += { before.forEach { (category, list) -> repo.setManual(list, category) } }
            }
        }
    }

    /**
     * Geen vaste last: de app herkende een ritme, maar het is toeval. Met [skip] = false komt de reeks
     * terug; dan vervalt ook een eerdere keuze voor alles van die tegenpartij in die categorie.
     */
    fun setNotFixed(input: NotFixed, skip: Boolean): Mutation = mutate { undo ->
        val key = input.merchantKey.trim()
        require(key.isNotEmpty() && key.length <= 120 && input.label.length <= 120) { "Deze vaste last is niet bekend" }
        val covering = repo.notFixed().filter { it.merchantKey == key && it.categoryId == input.categoryId && (it.label.isEmpty() || it.label == input.label) }
        if (skip) {
            require(repo.categories().any { it.id == input.categoryId }) { "Deze categorie bestaat niet meer" }
            if (covering.isEmpty()) {
                val row = NotFixed(key, input.categoryId, input.label)
                repo.insertNotFixed(row)
                undo += { repo.deleteNotFixed(row) }
            }
        } else covering.forEach { row ->
            repo.deleteNotFixed(row)
            undo += { repo.insertNotFixed(row) }
        }
    }

    /** Wisselend: de naam van de tegenpartij zegt niets over het doel, dus elke betaling apart. */
    fun setMixed(key: String, mixed: Boolean): Mutation = mutate { undo ->
        val was = key in repo.mixed()
        if (was != mixed) { repo.setMixed(key, mixed); undo += { repo.setMixed(key, was) } }
        if (mixed) repo.rules().filter { it.merchantOnly && it.merchantKey == key }.forEach { rule ->
            repo.deleteRule(rule.id); undo += { repo.insertRule(rule) }
        }
    }

    private fun ruleOf(user: String, input: RuleInput): Rule {
        val category = repo.categories().firstOrNull { it.id == input.categoryId }
        require(category != null) { "Kies een categorie" }
        require(category.sys != Knowledge.UNKNOWN) { "Deze categorie vult de app zelf; kies een andere" }
        val contains = input.contains.trim().replace(Regex("\\s+"), " ")
        val account = input.account.trim()
        require(account.isEmpty() || repo.accounts().any { shortId(it.id) == account }) { "Onbekende rekening" }
        require(input.merchantKey.isNotBlank() || Classifier.squash(contains).length >= 3 || account.isNotEmpty()) {
            "Kies een tegenpartij of een rekening, of vul minstens drie tekens tekst in"
        }
        require(input.direction in setOf("", "AF", "BIJ")) { "Onbekende richting" }
        require(input.amountMin == null || input.amountMin.signum() >= 0) { "Het bedrag kan niet negatief zijn" }
        require(input.amountMin == null || input.amountMax == null || input.amountMin <= input.amountMax) { "Het laagste bedrag is hoger dan het hoogste" }
        return Rule(input.id ?: 0, input.categoryId, input.merchantKey.trim().take(120), contains.take(120), input.direction,
            input.amountMin, input.amountMax, user, account = account)
    }

    fun saveRule(user: String, input: RuleInput): Mutation = mutate { undo ->
        val rule = ruleOf(user, input)
        if (input.id == null) {
            val id = repo.insertRule(rule)
            undo += { repo.deleteRule(id) }
        } else {
            val before = repo.rules().firstOrNull { it.id == input.id } ?: throw IllegalArgumentException("Deze regel bestaat niet meer")
            repo.updateRule(rule)
            undo += { repo.updateRule(before) }
        }
    }

    fun deleteRule(id: Long): Mutation = mutate { undo ->
        val before = repo.rules().firstOrNull { it.id == id } ?: return@mutate
        repo.deleteRule(id)
        undo += { repo.insertRule(before) }
    }

    fun saveCategory(input: CategoryInput): Mutation = mutate(undoable = false) {
        val name = input.name.trim()
        require(name.isNotEmpty() && name.length <= 60) { "Geef de categorie een naam" }
        require(input.kind in setOf(Knowledge.EXPENSE, Knowledge.INCOME, Knowledge.EXCLUDED)) { "Onbekende soort" }
        require(input.period in setOf("M", "Y")) { "Onbekende periode" }
        require(input.budget == null || input.budget.signum() >= 0) { "Een budget kan niet negatief zijn" }
        val all = repo.categories()
        require(all.none { it.id != input.id && it.name.equals(name, ignoreCase = true) }) { "Er is al een categorie met deze naam" }
        require(input.nature == null || input.nature in setOf("", "F", "V")) { "Onbekende soort uitgaven" }
        val description = input.description?.trim()?.replace(Regex("\\s+"), " ")?.take(200)
        // Uitgaven en inkomsten hebben een budget; wat niet meetelt (eigen rekeningen, sparen) niet.
        val budget = input.budget?.takeIf { it.signum() > 0 && input.kind != Knowledge.EXCLUDED }
        if (input.id == null) {
            repo.insertCategory(Category(0, name, input.icon.take(16), input.color.take(9), input.kind,
                (all.maxOfOrNull { it.sort } ?: 0) + 10, budget, input.period, "", description.orEmpty(),
                input.nature.orEmpty().takeIf { input.kind == Knowledge.EXPENSE }.orEmpty()))
        } else {
            val before = all.firstOrNull { it.id == input.id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
            // De restpost blijft een uitgavencategorie; naam, pictogram, kleur en budget zijn wel vrij.
            val kind = if (before.sys == Knowledge.UNKNOWN) Knowledge.EXPENSE else input.kind
            repo.updateCategory(before.copy(name = name, icon = input.icon.take(16), color = input.color.take(9), kind = kind,
                budget = input.budget?.takeIf { it.signum() > 0 && kind != Knowledge.EXCLUDED }, period = input.period,
                description = description ?: before.description,
                nature = (input.nature ?: before.nature).takeIf { kind == Knowledge.EXPENSE }.orEmpty()))
        }
        // Een plan gaat over uitgaven; is dit geen uitgavencategorie meer, dan vervalt wat de plannen erover zeiden.
        repo.cleanPlans()
    }

    /** Verwijdert een categorie; regels en eigen keuzes gaan mee naar [moveTo], of vervallen. */
    fun deleteCategory(id: Long, moveTo: Long?): Mutation = mutate(undoable = false) {
        val all = repo.categories()
        val target = all.firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
        require(target.sys != Knowledge.UNKNOWN) { "Deze categorie kan niet weg: hier komt alles wat de app niet herkent" }
        require(moveTo == null || (moveTo != id && all.any { it.id == moveTo && it.sys != Knowledge.UNKNOWN })) { "Kies een andere categorie om naartoe te verplaatsen" }
        if (moveTo != null) {
            // Twee regels voor dezelfde tegenpartij mag niet; de regel van de doelcategorie blijft.
            val taken = repo.rules().filter { it.categoryId == moveTo && it.merchantOnly }.map { it.merchantKey }.toSet()
            repo.rules().filter { it.categoryId == id && it.merchantOnly && it.merchantKey in taken }.forEach { repo.deleteRule(it.id) }
        }
        repo.moveRules(id, moveTo)
        repo.moveManual(id, moveTo)
        // Vaste bedragen gaan alleen mee naar een categorie van dezelfde soort (uitgaven of inkomsten); anders vervallen ze.
        val same = moveTo?.takeIf { to -> target.kind != Knowledge.EXCLUDED && all.any { it.id == to && it.kind == target.kind } }
        repo.moveItems(id, same)
        repo.moveNotFixed(id, same?.takeIf { target.kind == Knowledge.EXPENSE })
        repo.stopped().filter { it.categoryId == id }.forEach { repo.deleteStopped(it.id) }
        repo.deleteCategory(id)
        repo.cleanPlans()
    }

    fun reorderCategories(ids: List<Long>): Mutation = mutate(undoable = false) {
        val all = repo.categories().associateBy { it.id }
        val ordered = ids.mapNotNull { all[it] } + all.values.filter { it.id !in ids }
        ordered.forEachIndexed { index, c -> if (c.sort != (index + 1) * 10) repo.updateCategory(c.copy(sort = (index + 1) * 10)) }
    }

    fun saveBudgets(budgets: List<BudgetInput>): Mutation = mutate(undoable = false) { applyBudgets(budgets) }

    private fun applyBudgets(budgets: List<BudgetInput>, undo: MutableList<() -> Unit>? = null) {
        val all = repo.categories().associateBy { it.id }
        budgets.forEach { b ->
            val c = all[b.id] ?: return@forEach
            require(b.budget == null || b.budget.signum() >= 0) { "Een budget kan niet negatief zijn" }
            require(b.period in setOf("M", "Y")) { "Onbekende periode" }
            repo.updateCategory(c.copy(budget = b.budget?.takeIf { it.signum() > 0 }, period = b.period))
            undo?.add { repo.updateCategory(repo.categories().first { it.id == c.id }.copy(budget = c.budget, period = c.period)) }
        }
    }

    /**
     * Bewaart posten in het budget, nieuw of gewijzigd. [budgets] past in dezelfde stap het maandbedrag
     * aan: wie een vaste last overneemt die al in het maandbedrag zat, verlaagt dat bedrag meteen.
     */
    fun saveItems(items: List<ItemInput>, budgets: List<BudgetInput> = emptyList()): Mutation = mutate { undo ->
        require(items.isNotEmpty() && items.size <= 60 && budgets.size <= 60) { "Geen post om te bewaren" }
        val categories = repo.categories().associateBy { it.id }
        val existing = repo.items().associateBy { it.id }
        items.forEach { input ->
            val name = input.name.trim().replace(Regex("\\s+"), " ")
            require(name.isNotEmpty() && name.length <= 80) { "Geef de post een naam" }
            require(categories[input.categoryId]?.kind in setOf(Knowledge.EXPENSE, Knowledge.INCOME)) { "Kies een categorie voor uitgaven of inkomsten" }
            require(input.amount.signum() > 0 && input.amount < BigDecimal(10_000_000)) { "Vul een bedrag in" }
            require(input.every in setOf(0, 1, 3, 6, 12)) { "Onbekend ritme" }
            require(runCatching { YearMonth.parse(input.start) }.isSuccess) { "Kies een maand" }
            val item = BudgetItem(input.id ?: 0, input.categoryId, name, input.amount.setScale(2, RoundingMode.HALF_UP), input.every,
                input.start, input.merchantKey.trim().take(120))
            if (input.id == null) {
                val id = repo.insertItem(item)
                undo += { repo.deleteItem(id) }
                // Staat het weer in het budget, dan hoeft de app niet meer te bewaken dat ermee gestopt is.
                if (item.merchantKey.isNotEmpty()) repo.stopped().filter { it.merchantKey == item.merchantKey && it.categoryId == item.categoryId }.forEach { row ->
                    repo.deleteStopped(row.id)
                    undo += { repo.insertStopped(row) }
                }
            } else {
                val before = existing[input.id] ?: throw IllegalArgumentException("Deze post bestaat niet meer")
                repo.updateItem(item)
                undo += { repo.updateItem(before) }
            }
        }
        applyBudgets(budgets, undo)
    }

    fun deleteItem(id: Long): Mutation = mutate { undo ->
        val before = repo.items().firstOrNull { it.id == id } ?: return@mutate
        removeItem(before, undo)
    }

    /** Haalt een vast bedrag uit het budget, en uit de plannen die er iets over zeiden. */
    private fun removeItem(item: BudgetItem, undo: MutableList<() -> Unit>) {
        val inPlans = repo.plans().mapNotNull { plan -> plan.items.firstOrNull { it.itemId == item.id }?.let { plan.id to it.amount } }
        repo.deleteItem(item.id)
        inPlans.forEach { (planId, _) -> repo.putPlanItem(planId, item.id, null) }
        undo += {
            repo.insertItem(item)
            inPlans.forEach { (planId, amount) -> repo.putPlanItem(planId, item.id, amount) }
        }
    }

    // ---- bezuinigingsplannen

    fun savePlan(input: PlanInput): Mutation = mutate(undoable = false) {
        val name = input.name.trim().replace(Regex("\\s+"), " ")
        require(name.isNotEmpty() && name.length <= 40) { "Geef het plan een naam" }
        val all = repo.plans()
        require(all.none { it.id != input.id && it.name.equals(name, ignoreCase = true) }) { "Er is al een plan met deze naam" }
        if (input.id != null) {
            require(all.any { it.id == input.id }) { "Dit plan bestaat niet meer" }
            repo.renamePlan(input.id, name)
        } else {
            require(all.size < 8) { "Meer dan acht plannen kan niet; verwijder er eerst een" }
            val source = input.copyOf?.let { id -> all.firstOrNull { it.id == id } ?: throw IllegalArgumentException("Dit plan bestaat niet meer") }
            repo.insertPlan(Plan(0, name, Instant.now(), source?.items.orEmpty(), source?.categories.orEmpty()))
        }
    }

    fun deletePlan(id: Long): Mutation = mutate { undo ->
        val plan = repo.plans().firstOrNull { it.id == id } ?: return@mutate
        repo.deletePlan(id)
        undo += { repo.insertPlan(plan) }
    }

    /** Wat een plan anders doet dan het budget: vaste bedragen stoppen of verlagen, en een ander wisselend bedrag per categorie. */
    fun changePlan(id: Long, items: List<PlanItemInput>, categories: List<PlanCategoryInput>): Mutation = mutate(undoable = false) {
        require(repo.plans().any { it.id == id }) { "Dit plan bestaat niet meer" }
        require(items.size <= 200 && categories.size <= 100) { "Te veel wijzigingen in één keer" }
        val expense = repo.categories().filter { it.kind == Knowledge.EXPENSE }.map { it.id }.toSet()
        val known = repo.items().associateBy { it.id }
        items.forEach { change ->
            val item = known[change.itemId] ?: throw IllegalArgumentException("Dit bedrag staat niet meer in het budget")
            require(item.categoryId in expense) { "Een plan gaat alleen over uitgaven" }
            require(change.amount == null || (change.amount.signum() >= 0 && change.amount < BigDecimal(10_000_000))) { "Vul een bedrag in" }
            // Hetzelfde bedrag als in het budget is geen wijziging.
            repo.putPlanItem(id, item.id, change.amount?.setScale(2, RoundingMode.HALF_UP)?.takeIf { it.compareTo(item.amount) != 0 })
        }
        categories.forEach { change ->
            require(change.categoryId in expense) { "Een plan gaat alleen over uitgaven" }
            require(change.period in setOf("M", "Y")) { "Onbekende periode" }
            require(change.budget == null || (change.budget.signum() >= 0 && change.budget < BigDecimal(10_000_000))) { "Een budget kan niet negatief zijn" }
            repo.putPlanCategory(id, change.categoryId, change.budget?.setScale(2, RoundingMode.HALF_UP), change.period)
        }
    }

    /**
     * Voert een plan door: het budget wordt wat het plan zegt, en het plan zelf verdwijnt. Waarmee
     * gestopt wordt en wat van een tegenpartij komt, houdt de app daarna in de gaten: wordt er toch
     * weer afgeschreven, dan volgt een melding.
     */
    fun applyPlan(id: Long, today: LocalDate = LocalDate.now(zone)): Mutation = mutate { undo ->
        val plan = repo.plans().firstOrNull { it.id == id } ?: throw IllegalArgumentException("Dit plan bestaat niet meer")
        val items = repo.items().associateBy { it.id }
        val categories = repo.categories().associateBy { it.id }
        plan.items.forEach { change ->
            val item = items[change.itemId] ?: return@forEach
            if (change.amount.signum() > 0) {
                repo.updateItem(item.copy(amount = change.amount))
                undo += { repo.updateItem(item) }
                return@forEach
            }
            removeItem(item, undo)
            val watched = repo.stopped().any { it.merchantKey == item.merchantKey && it.categoryId == item.categoryId }
            if (item.merchantKey.isNotEmpty() && item.every > 0 && !watched) {
                val row = repo.insertStopped(Stopped(0, item.merchantKey, item.categoryId, item.name, item.amount, today))
                undo += { repo.deleteStopped(row) }
            }
        }
        plan.categories.forEach { change ->
            val c = categories[change.categoryId] ?: return@forEach
            repo.updateCategory(c.copy(budget = change.budget.takeIf { it.signum() > 0 }, period = change.period))
            undo += { repo.updateCategory(repo.categories().first { it.id == c.id }.copy(budget = c.budget, period = c.period)) }
        }
        repo.deletePlan(id)
        undo += { repo.insertPlan(plan) }
    }

    /** Niet langer bewaken of een gestopte vaste last toch weer wordt afgeschreven. */
    fun unwatch(id: Long): Mutation = mutate { undo ->
        val row = repo.stopped().firstOrNull { it.id == id } ?: return@mutate
        repo.deleteStopped(id)
        undo += { repo.insertStopped(row) }
    }

    fun updateAccount(shortId: String, label: String, included: Boolean): Mutation = mutate(undoable = false) {
        val account = repo.accounts().firstOrNull { shortId(it.id) == shortId } ?: throw IllegalArgumentException("Onbekende rekening")
        repo.updateAccount(account.id, label.trim().take(100), included)
    }

    fun saveSettings(values: Map<String, Any?>): Mutation = mutate(undoable = false) {
        values["warnAt"]?.toString()?.toIntOrNull()?.let { require(it in setOf(0, 50, 75, 80, 90)) { "Onbekende grens" }; repo.putSetting("warnAt", it.toString()) }
        values["notifyOver"]?.let { repo.putSetting("notifyOver", (it == true || it == "true").toString()) }
        values["notifyReview"]?.let { repo.putSetting("notifyReview", (it == true || it == "true").toString()) }
    }

    fun markRead(user: String, upTo: Long) = synchronized(lock) { repo.putSetting("read:$user", upTo.toString()) }

    companion object {
        private val zone: ZoneId = ZoneId.of("Europe/Amsterdam")
        /** Ophogen als [Merchants] anders gaat normaliseren; bestaande betalingen worden dan opnieuw benoemd. */
        const val MERCHANT_VERSION = "2"
    }
}
