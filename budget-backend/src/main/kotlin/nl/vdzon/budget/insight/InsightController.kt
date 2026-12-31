package nl.vdzon.budget.insight

import nl.vdzon.budget.auth.AuthService
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** De analyses per categorie en het profiel van het huishouden. */
@RestController
@RequestMapping("/api/v1")
class InsightController(private val auth: AuthService, private val insights: InsightService) {
    private fun <T> private(body: T) = ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body)

    @GetMapping("/analysis/{categoryId}")
    fun overview(@RequestHeader("Authorization", required = false) h: String?, @PathVariable categoryId: Long) =
        private(auth.requireIdentity(h).let { insights.overview(categoryId) })

    @PostMapping("/analysis/all/run")
    fun runAll(@RequestHeader("Authorization", required = false) h: String?) =
        private(auth.requireIdentity(h).let { insights.startAll() })

    @PostMapping("/analysis/{categoryId}/run")
    fun run(@RequestHeader("Authorization", required = false) h: String?, @PathVariable categoryId: Long) =
        private(auth.requireIdentity(h).let { insights.start(categoryId) })

    @PostMapping("/analysis/{categoryId}/note")
    fun note(@RequestHeader("Authorization", required = false) h: String?, @PathVariable categoryId: Long, @RequestBody request: NoteRequest) =
        private(auth.requireIdentity(h).let { insights.saveNote(categoryId, request.note); insights.overview(categoryId) })

    @PostMapping("/analysis/{categoryId}/monthly")
    fun monthly(@RequestHeader("Authorization", required = false) h: String?, @PathVariable categoryId: Long, @RequestBody request: MonthlyRequest) =
        private(auth.requireIdentity(h).let { insights.setMonthly(categoryId, request.on); insights.overview(categoryId) })

    @PostMapping("/analysis/item/{id}/decision")
    fun decide(@RequestHeader("Authorization", required = false) h: String?, @PathVariable id: Long, @RequestBody request: DecisionRequest) =
        private(auth.requireIdentity(h).let { insights.decide(id, request.key, request.value) })

    @PostMapping("/savings/deductible")
    fun deductible(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: DeductibleRequest) =
        private(auth.requireIdentity(h).let { insights.setDeductibleShare(request.percent); insights.overview(InsightService.SAVINGS) })

    @PostMapping("/household")
    fun household(@RequestHeader("Authorization", required = false) h: String?, @RequestBody request: Household) =
        private(auth.requireIdentity(h).let { insights.saveHousehold(request) })
}
