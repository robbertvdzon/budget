package nl.vdzon.budget.plan

import nl.vdzon.budget.auth.AuthService
import org.springframework.http.CacheControl
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.multipart.MultipartFile
import org.springframework.web.server.ResponseStatusException
import java.time.YearMonth

data class TestMailRequest(val month: String = "")

/** De vooruitblik en de maandmail. */
@RestController
@RequestMapping("/api/v1")
class PlanController(private val auth: AuthService, private val plan: PlanService, private val mail: MailService, private val investments: InvestmentService) {
    private fun <T> private(body: T) = ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body)
    private fun month(text: String?) = if (text.isNullOrBlank()) mail.lastMonth() else YearMonth.parse(text)
    private fun changed(h: String?, action: () -> Unit): ResponseEntity<Map<String, Any?>> { auth.requireIdentity(h); action(); return private(plan.overview()) }

    @GetMapping("/plan")
    fun overview(@RequestHeader("Authorization", required = false) h: String?) = changed(h) {}
    @PostMapping("/plan/settings")
    fun settings(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: PlanSettings) = changed(h) { plan.saveSettings(input) }
    @PostMapping("/plan/places")
    fun place(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: PlaceInput) = changed(h) { plan.savePlace(input) }
    @DeleteMapping("/plan/places/{id}")
    fun deletePlace(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long) = changed(h) { investments.deletePlace(id) }
    @GetMapping("/plan/investments")
    fun investments(@RequestHeader("Authorization", required = false) h: String?): ResponseEntity<List<Investment>> { auth.requireIdentity(h); return private(investments.investments()) }
    /** Eén kwartaalrapport (pdf) inlezen; de app stuurt ze één voor één in. */
    @PostMapping("/plan/investments/import", consumes = [MediaType.MULTIPART_FORM_DATA_VALUE])
    fun importReport(@RequestHeader("Authorization", required = false) h: String?, @RequestParam("file") file: MultipartFile): ResponseEntity<ReportImport> {
        auth.requireIdentity(h); return private(investments.import(file.originalFilename.orEmpty(), file.bytes))
    }
    @PostMapping("/plan/extras")
    fun extra(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: Extra) = changed(h) { plan.saveExtra(input) }
    @DeleteMapping("/plan/extras/{id}")
    fun deleteExtra(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long) = changed(h) { plan.deleteExtra(id) }

    @GetMapping("/mail")
    fun mail(@RequestHeader("Authorization", required = false) h: String?): ResponseEntity<Map<String, Any?>> { auth.requireIdentity(h); return private(mail.status()) }
    @PostMapping("/mail")
    fun saveMail(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: MailSettings): ResponseEntity<Map<String, Any?>> {
        auth.requireIdentity(h); mail.save(input); return private(mail.status())
    }
    @PostMapping("/mail/address")
    fun saveAddress(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: MailAddress): ResponseEntity<Map<String, Any?>> {
        auth.requireIdentity(h); mail.saveAddress(input); return private(mail.status())
    }
    @GetMapping("/mail/preview")
    fun preview(@RequestHeader("Authorization", required = false) h: String?, @RequestParam(required = false) month: String?): ResponseEntity<Map<String, String>> {
        auth.requireIdentity(h); return private(mail.content(month(month)).let { mapOf("subject" to it.subject, "html" to it.standalone()) })
    }

    /** Een testmail gaat altijd naar wie hem aanvraagt. */
    @PostMapping("/mail/test")
    fun test(@RequestHeader("Authorization", required = false) h: String?, @RequestBody input: TestMailRequest): ResponseEntity<Map<String, String>> {
        val person = auth.requireIdentity(h)
        val to = try { mail.sendTest(person, month(input.month)) } catch (e: MailFailed) { throw ResponseStatusException(HttpStatus.BAD_GATEWAY, e.message) }
        return private(mapOf("to" to to))
    }
}
