package nl.vdzon.budget.plan

import nl.vdzon.budget.config.AppSecrets
import nl.vdzon.budget.ledger.LedgerRepository
import org.slf4j.LoggerFactory
import org.springframework.mail.MailException
import org.springframework.mail.javamail.JavaMailSenderImpl
import org.springframework.mail.javamail.MimeMessageHelper
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import java.time.LocalDate
import java.time.YearMonth

data class MailSettings(val on: Boolean = false, val to: List<String> = emptyList())
data class MailAddress(val person: String = "", val address: String = "")
class MailFailed(message: String) : RuntimeException(message)

/** Verstuurt de maandmail: vanzelf van de 3e tot en met de 10e van de maand, of als test naar jezelf. */
@Service
class MailService(private val repo: LedgerRepository, private val plan: PlanService, private val invoices: InvoiceClient, private val secrets: AppSecrets) {
    private val log = LoggerFactory.getLogger(javaClass)
    val configured get() = secrets.mailHost.isNotBlank() && secrets.mailFrom.isNotBlank()

    private val sender: JavaMailSenderImpl by lazy {
        JavaMailSenderImpl().apply {
            host = secrets.mailHost; port = secrets.mailPort; defaultEncoding = "UTF-8"
            val login = secrets.mailUser.isNotBlank()
            if (login) { username = secrets.mailUser; password = secrets.mailPassword }
            val local = host == "localhost" || host == "127.0.0.1"
            javaMailProperties.apply {
                put("mail.smtp.auth", login.toString())
                listOf("connectiontimeout", "timeout", "writetimeout").forEach { put("mail.smtp.$it", "15000") }
                // Nooit onversleuteld over internet; alleen een mailserver op deze machine mag zonder.
                if (port == 465) put("mail.smtp.ssl.enable", "true") else if (!local) { put("mail.smtp.starttls.enable", "true"); put("mail.smtp.starttls.required", "true") }
                put("mail.smtp.ssl.checkserveridentity", "true")
            }
        }
    }

    fun settings(): MailSettings = repo.settings().let { s -> MailSettings(s["mail.on"] == "true", s["mail.to"].orEmpty().split(",").filter { it in plan.people() }) }
    fun save(input: MailSettings) {
        val to = input.to.map { it.trim().lowercase() }.distinct()
        require(to.all { it in plan.people() }) { "De mail kan alleen naar wie in de app mag inloggen" }
        require(!input.on || to.isNotEmpty()) { "Kies eerst naar wie de mail moet" }
        require(!input.on || configured) { "De mailserver is nog niet ingesteld" }
        repo.putSetting("mail.to", to.joinToString(","))
        repo.putSetting("mail.on", input.on.toString())
    }

    /** Waar de mail van [person] heen gaat: het adres waarmee hij inlogt, of een eigen keuze. */
    fun addressOf(person: String): String = repo.setting("mail.address:$person")?.ifBlank { null } ?: person

    /** Een leeg adres zet hem terug op het adres waarmee [MailAddress.person] inlogt. */
    fun saveAddress(input: MailAddress) {
        require(input.person in plan.people()) { "Onbekende persoon" }
        val address = input.address.trim()
        require(address.isEmpty() || (address.length <= 200 && ADDRESS.matches(address))) { "Dit is geen geldig mailadres" }
        repo.putSetting("mail.address:${input.person}", if (address.equals(input.person, ignoreCase = true)) "" else address)
    }

    fun status(): Map<String, Any?> = mapOf("configured" to configured, "settings" to settings(), "people" to plan.people(),
        "addresses" to plan.people().associateWith(::addressOf), "month" to lastMonth().toString(),
        "lastSent" to repo.setting("mail.lastSent"), "lastError" to repo.setting("mail.lastError")?.ifBlank { null })

    fun lastMonth(): YearMonth = YearMonth.from(plan.today()).minusMonths(1)

    fun content(month: YearMonth = lastMonth(), test: Boolean = false): MailContent {
        require(month <= YearMonth.from(plan.today())) { "Deze maand is nog niet geweest" }
        val books = plan.books()
        return MonthlyMail.render(MailData(plan.report(month, books), plan.forecast(books), plan.places(), plan.expiring(), plan.lastBooked(), plan.today(),
            secrets.appUrl, test, invoices.sample))
    }

    /** Geeft terug naar welk adres de testmail ging. */
    fun sendTest(person: String, month: YearMonth): String {
        if (!configured) throw MailFailed("De mailserver is nog niet ingesteld.")
        return addressOf(person).also { deliver(it, content(month, test = true)) }
    }

    private fun deliver(to: String, mail: MailContent) {
        try {
            val message = sender.createMimeMessage()
            MimeMessageHelper(message, true, "UTF-8").apply { setFrom(secrets.mailFrom, "Budget"); setTo(to); setSubject(mail.subject); setText(mail.text, mail.html) }
            sender.send(message)
        } catch (e: MailException) {
            // De melding van de server kan het adres of de inlognaam bevatten; die hoort niet in beeld.
            log.warn("Mail versturen mislukt: {}", e.javaClass.simpleName)
            throw MailFailed(if (e is org.springframework.mail.MailAuthenticationException) "De mailserver weigert de inlognaam of het wachtwoord." else "De mailserver nam de mail niet aan of was niet bereikbaar.")
        }
    }

    @Scheduled(cron = "0 30 8 3-10 * *", zone = "Europe/Amsterdam")
    fun monthly() = sendMonthly(lastMonth())

    /** Per persoon bijgehouden: lukt het bij één niet, dan krijgt alleen die hem de volgende dag alsnog. */
    @Synchronized
    fun sendMonthly(month: YearMonth) {
        val settings = settings()
        if (!settings.on || !configured) return
        val key = "mail.sent:$month"
        val sent = repo.setting(key).orEmpty().split(",").filter { it.isNotBlank() }.toMutableSet()
        val open = settings.to.filter { it !in sent }
        if (open.isEmpty()) return
        val mail = content(month)
        var error = ""
        open.forEach { person ->
            runCatching { deliver(addressOf(person), mail) }.onSuccess { sent += person; repo.putSetting(key, sent.joinToString(",")); repo.putSetting("mail.lastSent", LocalDate.now(plan.zone).toString()) }
                .onFailure { error = it.message ?: "Versturen mislukt" }
        }
        repo.putSetting("mail.lastError", error)
    }

    private companion object {
        /** Precies één adres; geen naam erbij, geen lijst en geen regeleinden. */
        val ADDRESS = Regex("[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+")
    }
}
