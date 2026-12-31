package nl.vdzon.budget.ledger

import nl.vdzon.budget.alerts.AlertService
import nl.vdzon.budget.auth.AuthService
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.time.Instant

data class AssignRequest(val items: List<AssignItem> = emptyList(), val rules: List<RuleInput> = emptyList(), val moves: List<RuleMove> = emptyList())
data class MixedRequest(val merchantKey: String = "", val mixed: Boolean = true)
data class NotFixedRequest(val merchantKey: String = "", val categoryId: Long = 0, val label: String = "", val skip: Boolean = true)
data class UndoRequest(val token: String = "")
data class OrderRequest(val ids: List<Long> = emptyList())
data class LinesRequest(val lines: List<LineInput> = emptyList())
data class AccountRequest(val label: String = "", val included: Boolean = true)
data class ReadRequest(val upTo: Long = 0)
data class ChoiceRequest(val id: Long? = null, val kind: String = "SAVED", val date: String = "", val categoryId: Long? = null, val postId: Long? = null,
    val title: String = "", val beforeMonth: java.math.BigDecimal? = null, val afterMonth: java.math.BigDecimal? = null, val note: String = "")
data class GiftRequest(val amount: java.math.BigDecimal = java.math.BigDecimal.ZERO)
data class SavingRequest(val check: Boolean = false, val note: String = "", val deductible: Boolean? = null)
data class SubscribeRequest(val endpoint: String = "", val p256dh: String = "", val auth: String = "", val device: String = "")

@RestController
@RequestMapping("/api/v1")
class LedgerController(private val auth: AuthService, private val ledger: LedgerService, private val repo: LedgerRepository,
    private val alerts: AlertService, private val bank: nl.vdzon.budget.bank.BankLinks?) {
    private fun <T> private(body: T) = ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body)
    private fun user(header: String?) = auth.requireIdentity(header)

    /** Alles in één keer: de app rekent overzichten en zoekopdrachten daarna zelf uit. */
    @GetMapping("/ledger")
    fun ledger(@RequestHeader("Authorization", required = false) h: String?) =
        private(ledger.ledger(user(h)) + mapOf("pushKey" to alerts.publicKey))

    @GetMapping("/version")
    fun version(@RequestHeader("Authorization", required = false) h: String?): ResponseEntity<Map<String, Long>> {
        user(h); return private(mapOf("version" to ledger.version))
    }

    @PostMapping("/sync")
    fun sync(@RequestHeader("Authorization", required = false) h: String?): ResponseEntity<LedgerService.SyncSummary> {
        user(h)
        // Zelf op "bijwerken" drukken haalt ook bij de bank op, maar niet vaker dan eens per uur.
        runCatching { bank?.fetchIfStale(60) }.onFailure { org.slf4j.LoggerFactory.getLogger(javaClass).warn("Ophalen bij de bank mislukt: {}", it.message) }
        return private(ledger.sync())
    }

    @PostMapping("/assign")
    fun assign(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: AssignRequest) =
        private(ledger.assign(user(h), request.items, request.rules, request.moves))

    @PostMapping("/mixed")
    fun mixed(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: MixedRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.setMixed(request.merchantKey, request.mixed))
    }

    @PostMapping("/not-fixed")
    fun notFixed(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: NotFixedRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.setNotFixed(NotFixed(request.merchantKey, request.categoryId, request.label), request.skip))
    }

    @PostMapping("/undo")
    fun undo(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: UndoRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.undo(request.token))
    }

    @PostMapping("/rules")
    fun saveRule(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: RuleInput) =
        private(ledger.saveRule(user(h), request))

    @DeleteMapping("/rules/{id}")
    fun deleteRule(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long): ResponseEntity<Mutation> {
        user(h); return private(ledger.deleteRule(id))
    }

    @PostMapping("/categories")
    fun saveCategory(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: CategoryInput): ResponseEntity<Mutation> {
        user(h); return private(ledger.saveCategory(request))
    }

    @PostMapping("/choices")
    fun choice(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: ChoiceRequest): ResponseEntity<Mutation> =
        private(ledger.saveChoice(user(h), request))

    @DeleteMapping("/choices/{id}")
    fun deleteChoice(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long): ResponseEntity<Mutation> {
        user(h); return private(ledger.deleteChoice(id))
    }

    @PostMapping("/transactions/{n}/gift")
    fun gift(@RequestHeader("Authorization", required = false) h: String?, @PathVariable n: Long, @RequestBody request: GiftRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.setGift(n, request.amount))
    }

    @PostMapping("/posts/{id}/saving")
    fun saving(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long, @RequestBody request: SavingRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.setSaving(id, request.check, request.note, request.deductible))
    }

    @DeleteMapping("/categories/{id}")
    fun deleteCategory(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long,
        @RequestParam(required = false) moveTo: Long?): ResponseEntity<Mutation> {
        user(h); return private(ledger.deleteCategory(id, moveTo))
    }

    @PostMapping("/categories/order")
    fun order(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: OrderRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.reorderCategories(request.ids))
    }

    @PostMapping("/posts")
    fun savePost(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: PostInput) =
        private(ledger.savePost(user(h), request))

    /** Haalt een post weg; zijn regels en eigen keuzes gaan naar [into], of naar Overig van de categorie. */
    @DeleteMapping("/posts/{id}")
    fun deletePost(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long,
        @RequestParam(required = false) into: Long?): ResponseEntity<Mutation> {
        user(h); return private(ledger.deletePost(id, into))
    }

    @PostMapping("/budget-lines")
    fun lines(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: LinesRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.saveLines(request.lines))
    }

    @PostMapping("/budgets")
    fun saveBudget(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: BudgetSave): ResponseEntity<Mutation> {
        user(h); return private(ledger.saveBudget(request))
    }

    @PostMapping("/budgets/{id}/activate")
    fun activate(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long): ResponseEntity<Mutation> {
        user(h); return private(ledger.activateBudget(id))
    }

    @DeleteMapping("/budgets/{id}")
    fun deleteBudget(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long): ResponseEntity<Mutation> {
        user(h); return private(ledger.deleteBudget(id))
    }

    /** Eén creditcardafschrift (pdf) inlezen; de app stuurt ze één voor één in. */
    @PostMapping("/cards/import", consumes = [org.springframework.http.MediaType.MULTIPART_FORM_DATA_VALUE])
    fun importCard(@RequestHeader("Authorization", required = false) h: String?,
        @RequestParam("file") file: org.springframework.web.multipart.MultipartFile): ResponseEntity<LedgerService.CardImport> {
        user(h); return private(ledger.importCard(file.originalFilename.orEmpty(), file.bytes))
    }

    @PostMapping("/accounts/{id}")
    fun account(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: String,
        @RequestBody request: AccountRequest): ResponseEntity<Mutation> {
        user(h); return private(ledger.updateAccount(id, request.label, request.included))
    }

    @PostMapping("/settings")
    fun settings(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: Map<String, Any?>): ResponseEntity<Mutation> {
        user(h); return private(ledger.saveSettings(request))
    }

    @PostMapping("/notifications/read")
    fun read(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: ReadRequest): ResponseEntity<Map<String, Long>> {
        ledger.markRead(user(h), request.upTo); return private(mapOf("readUpTo" to request.upTo))
    }

    @PostMapping("/push/subscribe")
    fun subscribe(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: SubscribeRequest): ResponseEntity<Map<String, Boolean>> {
        val email = user(h)
        require(request.endpoint.startsWith("https://") && request.endpoint.length <= 1000) { "Ongeldig push-adres" }
        require(request.p256dh.length in 80..200 && request.auth.length in 16..100) { "Ongeldige push-sleutels" }
        repo.saveSubscription(PushSubscription(request.endpoint, request.p256dh, request.auth, email, request.device.take(200)), Instant.now())
        return private(mapOf("ok" to true))
    }

    @PostMapping("/push/unsubscribe")
    fun unsubscribe(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: SubscribeRequest): ResponseEntity<Map<String, Boolean>> {
        user(h); repo.deleteSubscription(request.endpoint); return private(mapOf("ok" to true))
    }

    /** Proefbericht naar alleen het toestel dat erom vraagt. */
    @PostMapping("/push/test")
    fun test(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: SubscribeRequest): ResponseEntity<Map<String, Int>> {
        user(h)
        val delivered = alerts.send("TEST", "Meldingen werken", "Zo ziet een bericht van Budget eruit.", "#/") { it.endpoint == request.endpoint }
        return private(mapOf("delivered" to delivered))
    }
}

/** Werkt elk halfuur de boekingen bij uit wat er van de bank is opgehaald (of, zonder eigen koppeling, uit robberts-assistent). */
@Component
class LedgerScheduler(private val ledger: LedgerService) {
    private val log = org.slf4j.LoggerFactory.getLogger(javaClass)

    @Scheduled(initialDelay = 5_000, fixedDelay = 30 * 60_000L)
    fun run() {
        runCatching { ledger.sync() }.onFailure { log.warn("Transacties ophalen mislukt: {}", it.message) }
    }
}
