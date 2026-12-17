package nl.vdzon.budget.alerts

import com.fasterxml.jackson.databind.ObjectMapper
import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.Classifier
import nl.vdzon.budget.ledger.Knowledge
import nl.vdzon.budget.ledger.LedgerRepository
import nl.vdzon.budget.ledger.PushSubscription
import nl.vdzon.budget.ledger.isFixed
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import java.math.BigDecimal
import java.math.RoundingMode
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.util.Locale

/**
 * Meldingen: een budget dat bijna op is of overschreden wordt, en af en toe een herinnering dat
 * er betalingen zijn die de app niet kan indelen. Elke melding komt in de lijst in de app en gaat als
 * pushbericht naar alle telefoons die meldingen hebben aangezet.
 */
@Service
class AlertService(private val repo: LedgerRepository, secrets: AppSecrets, private val mapper: ObjectMapper) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val zone = ZoneId.of("Europe/Amsterdam")
    private val months = listOf("januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december")

    private val sender: WebPushSender? = when {
        secrets.vapidPublic.isNotBlank() && secrets.vapidPrivate.isNotBlank() -> WebPushSender(secrets.vapidPublic, secrets.vapidPrivate, secrets.vapidSubject)
        // Lokaal volstaat een sleutelpaar dat tot de volgende herstart leeft.
        secrets.previewSkipGoogleAuth -> WebPush.generateKeyPair().let { pair ->
            WebPushSender(WebPush.encode(WebPush.publicBytes(pair.public as ECPublicKey)), WebPush.encode(WebPush.privateBytes(pair.private as ECPrivateKey)), secrets.vapidSubject)
        }
        else -> null
    }
    val publicKey: String get() = sender?.publicKey.orEmpty()

    private data class Message(val kind: String, val title: String, val body: String, val link: String)

    /**
     * Legt de stand van elk budget naast de grenzen. Met [notify] gaat er een bericht uit voor elke
     * grens die sinds de vorige keer is gepasseerd; zonder wordt alleen bijgehouden wat al gepasseerd
     * is (bij een eigen wijziging in de app is een pushbericht overbodig).
     */
    @Synchronized
    fun evaluate(notify: Boolean, added: Int = 0, today: LocalDate = LocalDate.now(zone)) {
        val settings = repo.settings()
        val warnAt = settings["warnAt"]?.toIntOrNull() ?: 80
        val notifyOver = settings["notifyOver"] != "false"
        val included = repo.accounts().filter { it.included }.map { it.id }.toSet()
        val transactions = repo.transactions().filter { it.accountId in included }
        val month = YearMonth.from(today)
        val monthName = months[today.monthValue - 1]
        val daysLeft = month.lengthOfMonth() - today.dayOfMonth
        fun spent(inPeriod: (LocalDate) -> Boolean) = transactions.filter { it.categoryId != null && inPeriod(it.booked) }
            .groupBy { it.categoryId!! }.mapValues { (_, rows) -> rows.fold(BigDecimal.ZERO) { sum, t -> sum - t.amount } }
        val thisMonth = spent { YearMonth.from(it) == month }
        val thisYear = spent { it.year == today.year }
        val messages = mutableListOf<Message>()

        // De melding opent de categorie op de maand waar ze over gaat; zonder maand toont die pagina twaalf maanden.
        fun link(id: Long) = "#/categorie/$id?m=$month"

        fun check(id: Long, label: String, spent: BigDecimal, budget: BigDecimal, periodKey: String, yearly: Boolean, warn: Boolean) {
            val percent = spent.multiply(BigDecimal(100)).divide(budget, 0, RoundingMode.DOWN).toInt()
            val period = if (yearly) "dit jaar" else "in $monthName"
            var message: Message? = null
            if (warnAt in 1..99) {
                if (percent >= warnAt && warn) {
                    if (repo.markAlert(periodKey, id, warnAt) && percent < 100) message = Message("WARN", "$label: $percent% van het budget gebruikt",
                        "${euro(spent)} van ${euro(budget)} $period. Nog ${euro(budget - spent)} over" + (if (yearly) "." else " voor de laatste $daysLeft dagen."), link(id))
                } else repo.clearAlert(periodKey, id, warnAt)
            }
            if (percent >= 100) {
                if (repo.markAlert(periodKey, id, 100) && notifyOver) message = Message("OVER", "$label: budget overschreden",
                    "${euro(spent)} uitgegeven van ${euro(budget)} $period" + (if (yearly || daysLeft == 0) "." else ", met nog $daysLeft dagen te gaan."), link(id))
            } else repo.clearAlert(periodKey, id, 100)
            message?.let(messages::add)
        }

        // Het budget van een periode is het vaste bedrag van de categorie plus de posten die in die periode vallen.
        val items = repo.items().groupBy { it.categoryId }
        val yearMonths = (1..12).map { YearMonth.of(today.year, it) }
        fun budgetOf(c: nl.vdzon.budget.ledger.Category): BigDecimal {
            val periods = if (c.period == "Y") yearMonths else listOf(month)
            val posts = items[c.id].orEmpty().fold(BigDecimal.ZERO) { sum, item -> sum + item.amount.multiply(BigDecimal(periods.count(item::due))) }
            return (c.budget ?: BigDecimal.ZERO) + posts
        }
        val budgeted = repo.categories().filter { it.kind == Knowledge.EXPENSE }.map { it to budgetOf(it) }.filter { (_, budget) -> budget.signum() > 0 }
        budgeted.forEach { (c, budget) ->
            val yearly = c.period == "Y"
            // Bij vaste lasten wordt het hele bedrag gewoon afgeschreven; alleen eroverheen gaan is nieuws.
            check(c.id, "${c.icon} ${c.name}".trim(), (if (yearly) thisYear else thisMonth)[c.id] ?: BigDecimal.ZERO, budget,
                if (yearly) today.year.toString() else month.toString(), yearly, warn = !isFixed(c, items[c.id].orEmpty()))
        }
        val monthly = budgeted.filter { (c, _) -> c.period == "M" }
        if (monthly.size > 1) {
            val total = monthly.fold(BigDecimal.ZERO) { sum, (_, budget) -> sum + budget }
            val used = monthly.fold(BigDecimal.ZERO) { sum, (c, _) -> sum + (thisMonth[c.id] ?: BigDecimal.ZERO) }
            if (used >= total) {
                if (repo.markAlert(month.toString(), 0, 100) && notifyOver) messages += Message("OVER", "Het totale maandbudget is op",
                    "Samen ${euro(used)} uitgegeven van ${euro(total)} in $monthName.", "#/")
            } else repo.clearAlert(month.toString(), 0, 100)
        }

        // Waarmee gestopt is bij het doorvoeren van een bezuinigingsplan: wordt er toch weer afgeschreven, dan is dat nieuws.
        // Alleen bij nieuwe boekingen: zonder [notify] blijft de afschrijving staan tot de volgende keer.
        if (notify) repo.stopped().forEach { row ->
            val since = row.notifiedOn ?: row.stoppedAt
            val again = transactions.filter { it.merchantKey == row.merchantKey && it.categoryId == row.categoryId && it.amount.signum() < 0 && it.booked > since }
            val last = again.maxByOrNull { it.booked } ?: return@forEach
            repo.markStopped(row.id, last.booked)
            val key = java.net.URLEncoder.encode(row.merchantKey, Charsets.UTF_8).replace("+", "%20")
            messages += Message("STOPPED", "Toch weer afgeschreven: ${row.name}",
                "Je wilde hiermee stoppen, maar op ${last.booked.dayOfMonth} ${months[last.booked.monthValue - 1]} is er ${euro(-last.amount)} afgeschreven.",
                "#/betalingen?t=$key&c=${row.categoryId}")
        }

        if (notify && added > 0 && settings["notifyReview"] != "false") {
            // Alleen wat de app niet herkent; wat hij zelf indeelt, hoeft niemand na te lopen.
            val open = transactions.count { it.booked >= today.minusDays(60) && it.source == Classifier.NONE }
            val last = settings["lastReviewPush"]?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            if (open >= 5 && (last == null || last <= today.minusDays(3))) {
                repo.putSetting("lastReviewPush", today.toString())
                messages += Message("REVIEW", "$open betalingen kent de app niet",
                    "Ze staan nu bij Nog te beoordelen. Eén tik per tegenpartij en ze vallen voortaan in de goede categorie.", "#/nakijken")
            }
        }
        if (notify) messages.forEach { send(it.kind, it.title, it.body, it.link) }
    }

    /** Bewaart de melding en stuurt hem naar alle aangemelde telefoons. Geeft het aantal bereikte toestellen. */
    fun send(kind: String, title: String, body: String, link: String, only: (PushSubscription) -> Boolean = { true }): Int {
        if (kind != "TEST") repo.insertNotification(kind, title, body, link, Instant.now())
        val sender = sender ?: return 0
        val payload = mapper.writeValueAsString(mapOf("title" to title, "body" to body, "url" to link, "tag" to "$kind:$link"))
        var delivered = 0
        repo.subscriptions().filter(only).forEach { s ->
            when (sender.send(s.endpoint, s.p256dh, s.auth, payload)) {
                PushResult.SENT -> delivered++
                PushResult.GONE -> { repo.deleteSubscription(s.endpoint); log.info("Push-abonnement vervallen en verwijderd") }
                PushResult.FAILED -> { repo.subscriptionFailed(s.endpoint); log.warn("Pushbericht niet afgeleverd") }
            }
        }
        return delivered
    }

    private val format = DecimalFormat("#,##0", DecimalFormatSymbols(Locale.forLanguageTag("nl-NL")))
    private fun euro(amount: BigDecimal) = (if (amount.signum() < 0) "-" else "") + "€ " + format.format(amount.abs().setScale(0, RoundingMode.HALF_UP))
}
