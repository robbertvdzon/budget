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
import java.time.ZoneId
import java.util.UUID

/** Indelen bij een post; met alleen [categoryId] bij de post Overig van die categorie. */
data class AssignItem(val merchantKey: String? = null, val txns: List<Long>? = null, val categoryId: Long? = null, val postId: Long? = null)
/** Een bestaande regel die naar een andere post (of de post Overig van een categorie) gaat; de voorwaarden blijven zoals ze zijn. */
data class RuleMove(val id: Long = 0, val categoryId: Long = 0, val postId: Long? = null)
data class RuleInput(val id: Long? = null, val categoryId: Long = 0, val postId: Long? = null, val merchantKey: String = "", val contains: String = "",
    val direction: String = "", val amountMin: BigDecimal? = null, val amountMax: BigDecimal? = null, val account: String = "")
/** [description] is optioneel: wie hem weglaat, laat hem zoals hij is. */
data class CategoryInput(val id: Long? = null, val name: String = "", val icon: String = "", val color: String = "",
    val kind: String = Knowledge.EXPENSE, val description: String? = null)
/** Twaalf maandbedragen van een post in een budget; zonder [months] gaat de post uit dat budget. */
data class LineInput(val budgetId: Long = 0, val postId: Long = 0, val months: List<BigDecimal>? = null)
/**
 * Een nieuwe of gewijzigde post. In dezelfde stap kunnen budgetregels ([lines], met budgetId en
 * maanden), nieuwe regels ([rules]), bestaande regels ([moveRules]) en losse betalingen ([txns]) mee,
 * zodat de betalingen meteen aan de post hangen.
 */
data class PostInput(val id: Long? = null, val categoryId: Long = 0, val name: String = "", val description: String = "",
    val type: String = Post.RECURRING, val level: String = "", val payment: String = "", val every: Int = 1,
    val start: String = "", val end: String = "", val householdAmount: BigDecimal? = null,
    /** Zoveel keer per jaar op wisselende momenten (1 tot en met 52); 0 = vaste maanden volgens [every]. */
    val times: Int = 0,
    val lines: List<LineInput> = emptyList(), val rules: List<RuleInput> = emptyList(), val moveRules: List<Long> = emptyList(),
    val txns: List<Long> = emptyList())
/** Een nieuw budget (leeg, of een kopie van [copyOf]) of met [id] een andere naam of een ander jaar. */
data class BudgetSave(val id: Long? = null, val name: String = "", val year: Int = 0, val copyOf: Long? = null)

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
                repo.insertCategory(Category(0, d.name, d.icon, d.color, d.kind, (index + 1) * 10, d.sys, d.description))
            }
            // Categorieën van voor de toelichting krijgen eenmalig de standaardtekst.
            repo.fillDescriptions(Knowledge.defaults.associate { it.sys to it.description })
            ensureStructure()
            // Na een verbetering van de naamherkenning krijgen alle bestaande betalingen hun nieuwe tegenpartij.
            if (repo.setting("merchantVersion") != MERCHANT_VERSION) {
                // Creditcardaankopen zijn op hun eigen manier gelezen (ofCard) en houden hun naam.
                repo.transactions().filterNot { it.id.startsWith(Classifier.CARD_ACCOUNT) }.forEach { t ->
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
            var gone = emptyList<Txn>()
            val changed = tx.execute {
                snapshot.accounts.forEach { repo.upsertAccount(it.id, it.iban, it.name, it.balance, it.balanceAt) }
                repo.putSetting("ownIbans", snapshot.ownIbans.joinToString(","))
                val existing = repo.transactions().associateBy { it.id }
                val known = repo.knownMerchants().toMutableSet()
                snapshot.transactions.forEach { row ->
                    val m = Merchants.of(row.counterparty, row.description)
                    val fresh = Txn(row.id, 0, row.accountId, row.date, row.amount.setScale(2, RoundingMode.HALF_UP), row.counterparty.take(300),
                        row.counterpartyIban.take(40), row.description.take(1000), m.key, m.name, m.detail,
                        Knowledge.hintOf(row.assistantCategory, row.assistantSource), null, null, Classifier.NONE, null, pending = row.pending)
                        // Zonder voorstel van robberts-assistent blijft het eerdere voorstel staan.
                        .let { f -> if (row.assistantCategory.isBlank()) existing[row.id]?.let { f.copy(hint = it.hint) } ?: f else f }
                    val old = existing[row.id]
                    if (old == null) { repo.insertTxn(fresh, now); added++ }
                    else if (old.copy(n = 0, manualPostId = null, postId = null, source = Classifier.NONE, ruleId = null) != fresh) repo.updateTxnFacts(fresh)
                    if (known.add(m.key) && Knowledge.mixedByDefault(m.key)) repo.setMixed(m.key, true)
                }
                // Wat in behandeling was en nu weg is, is geboekt (onder een andere id) of geannuleerd. Een eigen
                // indeling gaat mee naar de nieuwe boeking met hetzelfde bedrag op dezelfde rekening.
                val ids = snapshot.transactions.map { it.id }.toSet()
                gone = existing.values.filter { it.pending && it.id !in ids }
                val fresh = snapshot.transactions.filter { it.id !in existing && !it.pending }.toMutableList()
                gone.forEach { old ->
                    val booked = fresh.firstOrNull { it.accountId == old.accountId && it.amount.compareTo(old.amount) == 0 && it.date >= old.booked.minusDays(1) }
                    if (booked != null) { fresh.remove(booked); old.manualPostId?.let { repo.setManual(booked.id, it) } }
                    repo.deleteTxn(old.id)
                }
                repo.putSetting("lastSync", now.toString())
                snapshot.lastSync?.let { repo.putSetting("bankLastSync", it.toString()) }
                reclassify()
            }!!
            if (added > 0 || gone.isNotEmpty() || changed.isNotEmpty()) bump()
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
        val classifier = Classifier(repo.categories(), repo.posts(), repo.rules(), repo.mixed(), ownIbans, Classifier.payers(transactions), settlements,
            Classifier.transfers(transactions, accounts.filter { it.included && !it.id.startsWith(Classifier.CARD_ACCOUNT) }.associate { it.id to it.iban }))
        val changed = transactions.mapNotNull { t ->
            val o = classifier.classify(t)
            if (o.postId != t.postId || o.source != t.source || o.ruleId != t.ruleId)
                t.copy(postId = o.postId, source = o.source, ruleId = o.ruleId) else null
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
                    else if (old.copy(n = 0, manualPostId = null, postId = null, source = Classifier.NONE, ruleId = null) != fresh) repo.updateTxnFacts(fresh)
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

    /**
     * Wat er altijd moet zijn: per categorie precies één post Overig, en minstens één budget dat actief is.
     * Alleen binnen het slot en een transactie aanroepen.
     */
    private fun ensureStructure() {
        val posts = repo.posts()
        repo.categories().filter { c -> posts.none { it.categoryId == c.id && it.type == Post.OTHER } }.forEach { c ->
            repo.insertPost(Post(0, c.id, "Overig", type = Post.OTHER, sort = 1000))
        }
        val budgets = repo.budgets()
        if (budgets.isEmpty()) {
            val year = LocalDate.now(zone).let { if (it.monthValue >= 10) it.year + 1 else it.year }
            repo.insertBudget(Budget(0, "Budget $year", year, true, null, 10, emptyList()))
        } else if (budgets.none { it.active }) repo.activateBudget(budgets.first().id)
    }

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
            "posts" to repo.posts().map { p -> mapOf("id" to p.id, "categoryId" to p.categoryId, "name" to p.name, "description" to p.description,
                "type" to p.type, "level" to p.level, "payment" to p.payment, "every" to p.every, "start" to p.start, "end" to p.end,
                "sort" to p.sort, "householdAmount" to p.householdAmount, "householdAt" to p.householdAt?.toString(), "times" to p.times,
                "saveCheck" to p.saveCheck, "saveNote" to p.saveNote) },
            "budgets" to repo.budgets().map { b -> mapOf("id" to b.id, "name" to b.name, "year" to b.year, "active" to b.active,
                "basedOn" to b.basedOn, "lines" to b.lines.map { mapOf("postId" to it.postId, "months" to it.months) }) },
            "rules" to repo.rules(),
            "mixed" to repo.mixed().sorted(),
            "notFixed" to repo.notFixed(),
            "choices" to repo.choices().map { c -> mapOf("id" to c.id, "kind" to c.kind, "date" to c.onDate.toString(), "categoryName" to c.categoryName,
                "postId" to c.postId, "postName" to c.postName, "title" to c.title, "beforeMonth" to c.beforeMonth, "afterMonth" to c.afterMonth, "note" to c.note) },
            "cardStatements" to repo.cardStatements().map { mapOf("card" to it.card, "date" to it.date.toString(), "lines" to it.lines) },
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
        t.net.movePointRight(2).toLong(), t.merchantKey, t.merchantName, t.detail, t.counterparty, t.description,
        t.postId, sourceCode(t.source), t.ruleId, t.gift.movePointRight(2).toLong(), if (t.pending) 1 else 0)

    private fun sourceCode(source: String) = when (source) {
        Classifier.MANUAL -> "M"; Classifier.RULE -> "R"; Classifier.INTERNAL -> "I"; Classifier.SUGGEST -> "S"; else -> "N"
    }

    // ---------------------------------------------------------------- wijzigen

    /** Betalingen die een wijziging zelf aanpaste (niet via de indeling), zodat de app ze ook bijwerkt. */
    private val touched = mutableSetOf<String>()

    private fun mutate(undoable: Boolean = true, block: (undo: MutableList<() -> Unit>) -> Unit): Mutation {
        val result = synchronized(lock) {
            val steps = mutableListOf<() -> Unit>()
            touched.clear()
            val changed = tx.execute {
                block(steps); ensureStructure()
                val moved = reclassify()
                val ids = moved.map { it.id }.toSet()
                moved + repo.transactions().filter { it.id in touched && it.id !in ids }
            }!!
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
            touched.clear()
            val changed = tx.execute {
                steps.asReversed().forEach { it() }
                val moved = reclassify()
                val ids = moved.map { it.id }.toSet()
                moved + repo.transactions().filter { it.id in touched && it.id !in ids }
            }!!
            bump()
            Mutation(version, changed.map(::row), meta(), null)
        }
        runCatching { alerts.evaluate(notify = false) }
        return result
    }

    /**
     * De post waar iets naartoe gaat: [postId] als die is gekozen, anders de post Overig van [categoryId].
     * `null` als geen van beide is gekozen.
     */
    private fun target(posts: List<Post>, categoryId: Long?, postId: Long?): Post? {
        if (postId != null) return posts.firstOrNull { it.id == postId } ?: throw IllegalArgumentException("Deze post bestaat niet meer")
        if (categoryId == null || categoryId == 0L) return null
        return posts.firstOrNull { it.categoryId == categoryId && it.type == Post.OTHER } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
    }

    /**
     * Indelen. Met een [AssignItem.merchantKey] ontstaat (of wijzigt) de regel "tegenpartij is ...",
     * die ook voor toekomstige betalingen geldt. Met [AssignItem.txns] krijgen alleen die betalingen
     * een eigen keuze; zonder post of categorie vervalt die keuze weer. Met [moves] verhuizen bestaande
     * regels: zo gaat een tegenpartij die al regels heeft in één keer over. Wie alleen een categorie
     * kiest, komt op de post Overig, tenzij de regel al naar een post in die categorie wees.
     */
    fun assign(user: String, items: List<AssignItem>, rules: List<RuleInput> = emptyList(), moves: List<RuleMove> = emptyList()): Mutation = mutate { undo ->
        require((items.isNotEmpty() || rules.isNotEmpty() || moves.isNotEmpty()) && items.size <= 2000 && rules.size <= 20 && moves.size <= 50) { "Niets om in te delen" }
        ensureStructure()
        val posts = repo.posts()
        val postById = posts.associateBy { it.id }
        // Alles in dezelfde stap, zodat één keer "ongedaan maken" het hele indelen terugdraait.
        if (moves.isNotEmpty()) {
            val existing = repo.rules().associateBy { it.id }
            moves.forEach { move ->
                val rule = existing[move.id] ?: throw IllegalArgumentException("Deze regel bestaat niet meer")
                val to = target(posts, move.categoryId, move.postId) ?: throw IllegalArgumentException("Kies een categorie")
                val keep = move.postId == null && postById[rule.postId]?.categoryId == to.categoryId
                if (rule.postId != to.id && !keep) {
                    repo.updateRule(rule.copy(postId = to.id))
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
            val to = target(posts, item.categoryId, item.postId)
            val key = item.merchantKey?.trim().orEmpty()
            if (key.isNotEmpty()) {
                requireNotNull(to) { "Kies een categorie" }
                val existing = merchantRules[key]
                if (existing == null) {
                    val rule = Rule(0, to.id, merchantKey = key.take(120), createdBy = user)
                    val id = repo.insertRule(rule)
                    merchantRules[key] = rule.copy(id = id)
                    undo += { repo.deleteRule(id) }
                } else if (existing.postId != to.id && !(item.postId == null && postById[existing.postId]?.categoryId == to.categoryId)) {
                    repo.updateRule(existing.copy(postId = to.id))
                    merchantRules[key] = existing.copy(postId = to.id)
                    undo += { repo.updateRule(existing) }
                }
                if (key in mixed) { repo.setMixed(key, false); undo += { repo.setMixed(key, true) } }
            }
            val ns = item.txns.orEmpty()
            if (ns.isNotEmpty()) {
                val before = ns.mapNotNull { byN[it] }.groupBy({ it.manualPostId }, { it.n })
                repo.setManual(ns, to?.id)
                undo += { before.forEach { (post, list) -> repo.setManual(list, post) } }
            }
        }
    }

    /**
     * Geen terugkerende kost: de app herkende een ritme, maar het is toeval. Met [skip] = false komt het
     * voorstel terug; dan vervalt ook een eerdere keuze voor alles van die tegenpartij in die categorie.
     */
    fun setNotFixed(input: NotFixed, skip: Boolean): Mutation = mutate { undo ->
        val key = input.merchantKey.trim()
        require(key.isNotEmpty() && key.length <= 120 && input.label.length <= 120) { "Deze terugkerende kost is niet bekend" }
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

    private fun ruleOf(user: String, input: RuleInput, postOverride: Long? = null): Rule {
        val post = if (postOverride != null) postOverride else target(repo.posts(), input.categoryId, input.postId)?.id
        require(post != null) { "Kies een categorie" }
        val contains = input.contains.trim().replace(Regex("\\s+"), " ")
        val account = input.account.trim()
        require(account.isEmpty() || repo.accounts().any { shortId(it.id) == account }) { "Onbekende rekening" }
        require(input.merchantKey.isNotBlank() || Classifier.squash(contains).length >= 3 || account.isNotEmpty()) {
            "Kies een tegenpartij of een rekening, of vul minstens drie tekens tekst in"
        }
        require(input.direction in setOf("", "AF", "BIJ")) { "Onbekende richting" }
        require(input.amountMin == null || input.amountMin.signum() >= 0) { "Het bedrag kan niet negatief zijn" }
        require(input.amountMin == null || input.amountMax == null || input.amountMin <= input.amountMax) { "Het laagste bedrag is hoger dan het hoogste" }
        return Rule(input.id ?: 0, post, 0, input.merchantKey.trim().take(120), contains.take(120), input.direction,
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
        val all = repo.categories()
        require(all.none { it.id != input.id && it.name.equals(name, ignoreCase = true) }) { "Er is al een categorie met deze naam" }
        val description = input.description?.trim()?.replace(Regex("\\s+"), " ")?.take(200)
        if (input.id == null) {
            repo.insertCategory(Category(0, name, input.icon.take(16), input.color.take(9), input.kind,
                (all.maxOfOrNull { it.sort } ?: 0) + 10, "", description.orEmpty()))
        } else {
            val before = all.firstOrNull { it.id == input.id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
            repo.updateCategory(before.copy(name = name, icon = input.icon.take(16), color = input.color.take(9), kind = input.kind,
                description = description ?: before.description))
        }
    }

    /**
     * Verwijdert een categorie. Met [moveTo] gaan de posten mee naar die categorie; wat op Overig stond
     * (regels en eigen keuzes) gaat naar Overig daar. Zonder [moveTo] vervallen posten, regels en keuzes.
     */
    fun deleteCategory(id: Long, moveTo: Long?): Mutation = mutate(undoable = false) {
        val all = repo.categories()
        all.firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
        require(moveTo == null || (moveTo != id && all.any { it.id == moveTo })) { "Kies een andere categorie om naartoe te verplaatsen" }
        val posts = repo.posts()
        val own = posts.filter { it.categoryId == id }
        if (moveTo != null) {
            val otherOf = posts.first { it.categoryId == moveTo && it.type == Post.OTHER }
            // Twee regels "tegenpartij is ..." voor dezelfde tegenpartij mag niet; de regel van de doelcategorie blijft.
            val rules = repo.rules()
            val taken = rules.filter { it.categoryId == moveTo && it.merchantOnly }.map { it.merchantKey }.toSet()
            rules.filter { it.categoryId == id && it.merchantOnly && it.merchantKey in taken }.forEach { repo.deleteRule(it.id) }
            own.forEach { p ->
                if (p.type == Post.OTHER) { repo.movePostUse(p.id, otherOf.id); repo.deletePost(p.id) }
                else repo.updatePost(p.copy(categoryId = moveTo))
            }
            repo.syncRuleCategories()
        } else own.forEach { p -> repo.movePostUse(p.id, null); repo.deletePost(p.id) }
        repo.moveNotFixed(id, moveTo)
        repo.deleteCategory(id)
    }

    fun reorderCategories(ids: List<Long>): Mutation = mutate(undoable = false) {
        val all = repo.categories().associateBy { it.id }
        val ordered = ids.mapNotNull { all[it] } + all.values.filter { it.id !in ids }
        ordered.forEachIndexed { index, c -> if (c.sort != (index + 1) * 10) repo.updateCategory(c.copy(sort = (index + 1) * 10)) }
    }

    // ---- posten

    private val month = Regex("\\d{4}-(0[1-9]|1[0-2])")

    /** Bewaart een post, nieuw of gewijzigd; een nieuwe post krijgt in dezelfde stap zijn budgetregels en regels. */
    fun savePost(user: String, input: PostInput): Mutation = mutate { undo ->
        val name = input.name.trim().replace(Regex("\\s+"), " ")
        require(name.isNotEmpty() && name.length <= 80) { "Geef de post een naam" }
        val category = repo.categories().firstOrNull { it.id == input.categoryId } ?: throw IllegalArgumentException("Deze categorie bestaat niet meer")
        require(input.level in Post.LEVELS) { "Onbekend niveau" }
        require(input.payment in setOf("", "AUTO", "MANUAL")) { "Onbekende betaalwijze" }
        require(input.every in setOf(0, 1, 3, 6, 12)) { "Onbekende herhaling" }
        require(input.times in 0..52) { "Kies 1 tot en met 52 keer per jaar" }
        val times = if (input.type == Post.RECURRING) input.times else 0
        require(input.start.isEmpty() || month.matches(input.start)) { "Kies een beginmaand" }
        require(input.end.isEmpty() || month.matches(input.end)) { "Kies een eindmaand" }
        require(input.start.isEmpty() || input.end.isEmpty() || input.start <= input.end) { "De eindmaand ligt voor de beginmaand" }
        require(input.householdAmount == null || input.householdAmount.signum() >= 0) { "Het bedrag kan niet negatief zijn" }
        require(input.lines.size <= 20 && input.rules.size <= 20 && input.moveRules.size <= 50 && input.txns.size <= 2000) { "Te veel in één keer" }
        val posts = repo.posts()
        val description = input.description.trim().replace(Regex("\\s+"), " ").take(300)
        val id: Long
        if (input.id == null) {
            require(input.type in setOf(Post.RECURRING, Post.ONCE)) { "Kies terugkerend of eenmalig" }
            val sort = (posts.filter { it.categoryId == category.id && it.type != Post.OTHER }.maxOfOrNull { it.sort } ?: 0) + 10
            id = repo.insertPost(Post(0, category.id, name, description, input.type, input.level, input.payment, input.every,
                input.start, input.end, sort, input.householdAmount?.setScale(2, RoundingMode.HALF_UP), input.householdAmount?.let { LocalDate.now(zone) }, times = times))
            undo += { repo.movePostUse(id, null); repo.deletePost(id) }
        } else {
            val before = posts.firstOrNull { it.id == input.id } ?: throw IllegalArgumentException("Deze post bestaat niet meer")
            require(before.type != Post.OTHER || (input.type == Post.OTHER && before.categoryId == category.id)) { "Overig blijft Overig, in zijn eigen categorie" }
            require(before.type == Post.OTHER || input.type in setOf(Post.RECURRING, Post.ONCE)) { "Kies terugkerend of eenmalig" }
            val household = when {
                input.householdAmount == null -> null
                before.householdAmount?.compareTo(input.householdAmount) == 0 -> before.householdAmount
                else -> input.householdAmount.setScale(2, RoundingMode.HALF_UP)
            }
            val after = before.copy(categoryId = category.id, name = if (before.type == Post.OTHER) before.name else name, description = description,
                type = before.type.takeIf { it == Post.OTHER } ?: input.type, level = input.level, payment = input.payment, every = input.every,
                start = input.start, end = input.end, householdAmount = household, times = if (before.type == Post.OTHER) 0 else times,
                householdAt = if (household == null) null else if (household === before.householdAmount) before.householdAt else LocalDate.now(zone),
                notifiedOn = if (input.end != before.end) null else before.notifiedOn)
            repo.updatePost(after)
            if (after.categoryId != before.categoryId) repo.syncRuleCategories()
            undo += { repo.updatePost(before); repo.syncRuleCategories() }
            id = before.id
        }
        val budgets = repo.budgets().associateBy { it.id }
        input.lines.forEach { line ->
            val budget = budgets[line.budgetId] ?: throw IllegalArgumentException("Dit budget bestaat niet meer")
            val old = budget.lines.firstOrNull { it.postId == id }?.months
            repo.putLine(budget.id, id, months(line.months))
            undo += { repo.putLine(budget.id, id, old) }
        }
        input.rules.forEach { rule ->
            val ruleId = repo.insertRule(ruleOf(user, rule.copy(id = null), postOverride = id))
            undo += { repo.deleteRule(ruleId) }
        }
        if (input.moveRules.isNotEmpty()) {
            val existing = repo.rules().associateBy { it.id }
            input.moveRules.forEach { ruleId ->
                val rule = existing[ruleId] ?: throw IllegalArgumentException("Deze regel bestaat niet meer")
                repo.updateRule(rule.copy(postId = id))
                undo += { repo.updateRule(rule) }
            }
        }
        if (input.txns.isNotEmpty()) {
            val byN = repo.transactions().associateBy { it.n }
            val before = input.txns.mapNotNull { byN[it] }.groupBy({ it.manualPostId }, { it.n })
            repo.setManual(input.txns, id)
            undo += { before.forEach { (post, list) -> repo.setManual(list, post) } }
        }
    }

    /** Twaalf maandbedragen, afgerond op centen; `null` blijft `null` (niet in het budget). */
    private fun months(values: List<BigDecimal>?): List<BigDecimal>? {
        if (values == null) return null
        require(values.size == 12) { "Een budget heeft twaalf maanden" }
        require(values.all { it.abs() < BigDecimal(10_000_000) }) { "Dat bedrag is te groot" }
        return values.map { it.setScale(2, RoundingMode.HALF_UP) }
    }

    /**
     * Haalt een post weg. Zijn regels en eigen keuzes gaan naar [into], of anders naar Overig van zijn
     * categorie, zodat er geen betalingen los komen te staan. Overig zelf kan niet weg.
     */
    fun deletePost(id: Long, into: Long?): Mutation = mutate { undo ->
        val posts = repo.posts()
        val post = posts.firstOrNull { it.id == id } ?: return@mutate
        require(post.type != Post.OTHER) { "Overig hoort bij de categorie en kan niet weg" }
        val to = if (into != null) posts.firstOrNull { it.id == into && it.id != id } ?: throw IllegalArgumentException("Kies een andere post")
            else posts.first { it.categoryId == post.categoryId && it.type == Post.OTHER }
        val rules = repo.rules().filter { it.postId == id }
        val manual = repo.transactions().filter { it.manualPostId == id }.map { it.n }
        val lines = repo.budgets().mapNotNull { b -> b.lines.firstOrNull { it.postId == id }?.let { b.id to it.months } }
        repo.movePostUse(id, to.id)
        repo.deletePost(id)
        undo += {
            repo.insertPost(post)
            rules.forEach { repo.updateRule(it) }
            repo.setManual(manual, id)
            lines.forEach { (budget, months) -> repo.putLine(budget, id, months) }
        }
    }

    // ---- budgetten

    /** Zet maandbedragen in budgetten; zonder maanden gaat de post uit dat budget. */
    fun saveLines(lines: List<LineInput>): Mutation = mutate { undo ->
        require(lines.isNotEmpty() && lines.size <= 500) { "Niets om te bewaren" }
        val budgets = repo.budgets().associateBy { it.id }
        val posts = repo.posts().map { it.id }.toSet()
        lines.forEach { line ->
            val budget = budgets[line.budgetId] ?: throw IllegalArgumentException("Dit budget bestaat niet meer")
            require(line.postId in posts) { "Deze post bestaat niet meer" }
            val old = budget.lines.firstOrNull { it.postId == line.postId }?.months
            repo.putLine(budget.id, line.postId, months(line.months))
            undo += { repo.putLine(budget.id, line.postId, old) }
        }
    }

    fun saveBudget(input: BudgetSave): Mutation = mutate(undoable = false) {
        val name = input.name.trim().replace(Regex("\\s+"), " ")
        require(name.isNotEmpty() && name.length <= 60) { "Geef het budget een naam" }
        require(input.year in 2000..2100) { "Kies een jaar" }
        val all = repo.budgets()
        require(all.none { it.id != input.id && it.name.equals(name, ignoreCase = true) }) { "Er is al een budget met deze naam" }
        if (input.id != null) {
            require(all.any { it.id == input.id }) { "Dit budget bestaat niet meer" }
            repo.updateBudget(input.id, name, input.year)
        } else {
            require(all.size < 12) { "Meer dan twaalf budgetten kan niet; verwijder er eerst een" }
            val source = input.copyOf?.let { id -> all.firstOrNull { it.id == id } ?: throw IllegalArgumentException("Dit budget bestaat niet meer") }
            repo.insertBudget(Budget(0, name, input.year, false, source?.id, (all.maxOfOrNull { it.sort } ?: 0) + 10, source?.lines.orEmpty()))
        }
    }

    fun activateBudget(id: Long): Mutation = mutate(undoable = false) {
        require(repo.budgets().any { it.id == id }) { "Dit budget bestaat niet meer" }
        repo.activateBudget(id)
    }

    fun deleteBudget(id: Long): Mutation = mutate { undo ->
        val budget = repo.budgets().firstOrNull { it.id == id } ?: return@mutate
        require(!budget.active) { "Dit is het actieve budget; maak eerst een ander budget actief" }
        repo.deleteBudget(id)
        undo += { repo.insertBudget(budget) }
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

    /** Wat een vergelijkbaar huishouden per maand aan een post kwijt is, zoals een analyse dat vond. */
    fun setHousehold(amounts: Map<Long, BigDecimal>, on: LocalDate) {
        if (amounts.isEmpty()) return touch()
        mutate(undoable = false) {
            repo.posts().filter { it.id in amounts }.forEach { p ->
                repo.updatePost(p.copy(householdAmount = amounts.getValue(p.id).setScale(2, RoundingMode.HALF_UP), householdAt = on))
            }
        }
    }

    /** Zet een post op de lijst om uit te zoeken of er op te besparen valt, of haalt hem eraf. */
    fun setSaving(postId: Long, check: Boolean, note: String): Mutation = mutate { undo ->
        val before = repo.posts().firstOrNull { it.id == postId } ?: throw IllegalArgumentException("Deze post bestaat niet meer")
        val text = note.trim().replace(Regex("\\s+"), " ")
        require(text.length <= 300) { "De notitie is te lang (meer dan 300 tekens)" }
        repo.setSaving(postId, check, text)
        undo += { repo.setSaving(postId, before.saveCheck, before.saveNote) }
    }

    /**
     * Zet welk deel van een bijschrijving een gift is (0 = geen gift). De rest blijft bij de post van
     * de betaling; zo kan een teruggave de kosten van een categorie verlagen.
     */
    fun setGift(n: Long, gift: BigDecimal): Mutation = mutate { undo ->
        val t = repo.transactions().firstOrNull { it.n == n } ?: throw IllegalArgumentException("Deze betaling bestaat niet meer")
        val amount = gift.setScale(2, RoundingMode.HALF_UP)
        require(t.amount.signum() > 0) { "Alleen een bijschrijving kan een gift zijn" }
        require(amount.signum() >= 0 && amount <= t.amount) { "De gift kan niet groter zijn dan het bedrag" }
        repo.setGift(t.id, amount)
        touched += t.id
        undo += { repo.setGift(t.id, t.gift); touched += t.id }
    }

    /** Legt een keuze vast in het logboek, of wijzigt er een ([ChoiceRequest.id] gezet). */
    fun saveChoice(user: String, input: ChoiceRequest): Mutation = mutate { undo ->
        require(input.kind == "SAVED" || input.kind == "KEPT") { "Onbekend soort keuze" }
        val title = input.title.trim().replace(Regex("\\s+"), " ")
        require(title.isNotEmpty() && title.length <= 200) { "Geef de keuze een korte omschrijving" }
        require(input.note.length <= 500) { "De notitie is te lang (meer dan 500 tekens)" }
        val date = runCatching { LocalDate.parse(input.date) }.getOrNull() ?: throw IllegalArgumentException("Ongeldige datum")
        val post = input.postId?.let { id -> repo.posts().firstOrNull { it.id == id } }
        val category = (post?.categoryId ?: input.categoryId)?.let { id -> repo.categories().firstOrNull { it.id == id } }
        fun money(v: BigDecimal?) = v?.setScale(2, RoundingMode.HALF_UP)?.also { require(it.signum() >= 0) { "Een bedrag kan niet negatief zijn" } }
        val existing = input.id?.let { id -> repo.choices().firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze keuze bestaat niet meer") }
        val choice = Choice(existing?.id ?: 0, input.kind, date, category?.name ?: existing?.categoryName ?: "", post?.id ?: existing?.postId,
            post?.name ?: existing?.postName ?: "", title, money(input.beforeMonth), money(input.afterMonth), input.note.trim(),
            existing?.createdBy ?: user, existing?.createdAt ?: Instant.now())
        if (existing == null) {
            val id = repo.insertChoice(choice)
            undo += { repo.deleteChoice(id) }
        } else {
            repo.updateChoice(choice)
            undo += { repo.updateChoice(existing) }
        }
    }

    fun deleteChoice(id: Long): Mutation = mutate { undo ->
        val existing = repo.choices().firstOrNull { it.id == id } ?: throw IllegalArgumentException("Deze keuze bestaat niet meer")
        repo.deleteChoice(id)
        undo += { repo.restoreChoice(existing) }
    }

    /** Laat de app opnieuw ophalen, bijvoorbeeld na een nieuwe melding. */
    fun touch() = synchronized(lock) { bump() }

    companion object {
        private val zone: ZoneId = ZoneId.of("Europe/Amsterdam")
        /** Ophogen als [Merchants] anders gaat normaliseren; bestaande betalingen worden dan opnieuw benoemd. */
        const val MERCHANT_VERSION = "3"
    }
}
