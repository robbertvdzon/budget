package nl.vdzon.budget.config

import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import java.nio.file.Files
import java.nio.file.Path

/**
 * Alle instellingen van de app. Waarden komen uit `secrets.env` (lokaal, nooit in git) of uit
 * omgevingsvariabelen (cluster, via een SealedSecret).
 */
data class AppSecrets(
    /** HMAC-sleutel voor de eigen sessie-tokens. */
    val rememberSecret: String,
    /** OAuth-web-client-ID; audience van de Google ID-tokens. */
    val googleClientId: String,
    /** Wie mogen inloggen. Iedereen op deze lijst deelt hetzelfde huishoudboekje. */
    val allowedEmails: Set<String>,
    /** Alleen lokaal/preview: sla de Google-login over en werk als [previewIdentity]. */
    val previewSkipGoogleAuth: Boolean,
    val previewIdentity: String,
    /** Gedeeld geheim met robberts-assistent (daar `RA_BUDGET_TOKEN`). */
    val serviceToken: String,
    /** Basis-URL van de robberts-assistent-backend; leeg = voorbeeldgegevens. */
    val assistantBaseUrl: String,
    /** VAPID-sleutelpaar voor web push (base64url, ongecomprimeerd punt / 32 bytes). */
    val vapidPublic: String,
    val vapidPrivate: String,
    /** Afzender in het VAPID-token, zoals de pushdiensten dat vragen: het adres van de app. */
    val vapidSubject: String,
    /** De Agent Runtime (agent-factory) voor de AI-analyses; zonder token geen echte analyses. */
    val agentRuntimeUrl: String = "",
    val agentRuntimeToken: String = "",
    val aiVendor: String = "anthropic",
    val aiModel: String = "claude-sonnet-5",
    /** Enable Banking: de app-id en de private sleutel (PKCS#8, base64) waarmee de app zelf bij de bank ophaalt. */
    val bankingAppId: String = "",
    val bankingPrivateKey: String = "",
    /** Waar de bank na het geven van toestemming naartoe terugkeert; moet in de Enable Banking-app staan. */
    val bankingRedirectUrl: String = "https://budget.vdzonsoftware.nl/api/v1/bank/callback",
    /** De facturatie-app, voor openstaande facturen in de vooruitblik (daar `FACT_SERVICE_TOKEN`). */
    val invoicesBaseUrl: String = "",
    val invoicesToken: String = "",
    /** De mailserver voor de maandmail; zonder host en afzender gaat er geen mail uit. */
    val mailHost: String = "",
    val mailPort: Int = 465,
    val mailUser: String = "",
    val mailPassword: String = "",
    val mailFrom: String = "",
    /** Het adres van de app, voor de knop in de mail. */
    val appUrl: String = "https://budget.vdzonsoftware.nl",
) {
    val bankConfigured get() = assistantBaseUrl.isNotBlank() && serviceToken.length >= 32
    /** Haalt de app zelf bij de bank op? */
    val bankingConfigured get() = bankingAppId.isNotBlank() && bankingPrivateKey.isNotBlank()
}

@Configuration
class AppConfig {
    /** Spring-properties (o.a. in tests) gaan voor op omgevingsvariabelen en `secrets.env`. */
    @Bean
    fun appSecrets(environment: org.springframework.core.env.Environment): AppSecrets = AppSecretsLoader.load(
        System.getenv() + AppSecretsLoader.keys.mapNotNull { key -> environment.getProperty(key)?.let { key to it } })
}

object AppSecretsLoader {
    val keys = listOf("BUDGET_REMEMBER_SECRET", "BUDGET_GOOGLE_CLIENT_ID", "BUDGET_ALLOWED_EMAILS",
        "BUDGET_PREVIEW_SKIP_GOOGLE_AUTH", "BUDGET_PREVIEW_IDENTITY", "BUDGET_SERVICE_TOKEN", "BUDGET_ASSISTANT_BASE_URL",
        "BUDGET_VAPID_PUBLIC", "BUDGET_VAPID_PRIVATE", "BUDGET_VAPID_SUBJECT",
        "BUDGET_AGENT_RUNTIME_URL", "BUDGET_AGENT_RUNTIME_TOKEN", "BUDGET_AI_VENDOR", "BUDGET_AI_MODEL",
        "BUDGET_BANKING_APP_ID", "BUDGET_BANKING_PRIVATE_KEY", "BUDGET_BANKING_REDIRECT_URL",
        "BUDGET_INVOICES_BASE_URL", "BUDGET_INVOICES_TOKEN", "BUDGET_MAIL_HOST", "BUDGET_MAIL_PORT", "BUDGET_MAIL_USER", "BUDGET_MAIL_PASSWORD",
        "BUDGET_MAIL_FROM", "BUDGET_APP_URL")

    fun load(env: Map<String, String> = System.getenv()): AppSecrets {
        val values = fileValues(env) + env
        fun value(key: String, default: String = "") = values[key]?.trim()?.ifBlank { null } ?: default
        val preview = value("BUDGET_PREVIEW_SKIP_GOOGLE_AUTH", "false").toBoolean()
        val secrets = AppSecrets(
            rememberSecret = value("BUDGET_REMEMBER_SECRET"),
            googleClientId = value("BUDGET_GOOGLE_CLIENT_ID"),
            allowedEmails = value("BUDGET_ALLOWED_EMAILS").split(",").map { it.trim().lowercase() }
                .filter { it.isNotBlank() }.toSet(),
            previewSkipGoogleAuth = preview,
            previewIdentity = value("BUDGET_PREVIEW_IDENTITY", "preview@budget.local").lowercase(),
            serviceToken = value("BUDGET_SERVICE_TOKEN"),
            assistantBaseUrl = value("BUDGET_ASSISTANT_BASE_URL").trimEnd('/'),
            vapidPublic = value("BUDGET_VAPID_PUBLIC"),
            vapidPrivate = value("BUDGET_VAPID_PRIVATE"),
            vapidSubject = value("BUDGET_VAPID_SUBJECT", "https://budget.vdzonsoftware.nl"),
            agentRuntimeUrl = value("BUDGET_AGENT_RUNTIME_URL", "https://agent-runtime.vdzonsoftware.nl").trimEnd('/'),
            agentRuntimeToken = value("BUDGET_AGENT_RUNTIME_TOKEN"),
            aiVendor = value("BUDGET_AI_VENDOR", "anthropic"),
            aiModel = value("BUDGET_AI_MODEL", "claude-sonnet-5"),
            bankingAppId = value("BUDGET_BANKING_APP_ID"),
            bankingPrivateKey = value("BUDGET_BANKING_PRIVATE_KEY"),
            bankingRedirectUrl = value("BUDGET_BANKING_REDIRECT_URL", "https://budget.vdzonsoftware.nl/api/v1/bank/callback"),
            invoicesBaseUrl = value("BUDGET_INVOICES_BASE_URL").trimEnd('/'),
            invoicesToken = value("BUDGET_INVOICES_TOKEN"),
            mailHost = value("BUDGET_MAIL_HOST"),
            mailPort = value("BUDGET_MAIL_PORT", "465").toInt(),
            mailUser = value("BUDGET_MAIL_USER"),
            mailPassword = value("BUDGET_MAIL_PASSWORD"),
            mailFrom = value("BUDGET_MAIL_FROM").ifBlank { value("BUDGET_MAIL_USER") },
            appUrl = value("BUDGET_APP_URL", "https://budget.vdzonsoftware.nl").trimEnd('/'),
        )
        if (!preview) {
            check(secrets.rememberSecret.length >= 32) { "BUDGET_REMEMBER_SECRET ontbreekt of is korter dan 32 tekens" }
            check(secrets.googleClientId.isNotBlank()) { "BUDGET_GOOGLE_CLIENT_ID ontbreekt" }
            check(secrets.allowedEmails.isNotEmpty()) { "BUDGET_ALLOWED_EMAILS ontbreekt" }
        }
        return secrets
    }

    /** `secrets.env` in de repo-root (of het pad in BUDGET_SECRETS_FILE); omgevingsvariabelen gaan voor. */
    private fun fileValues(env: Map<String, String>): Map<String, String> {
        val candidates = listOfNotNull(env["BUDGET_SECRETS_FILE"], "secrets.env", "../secrets.env").map(Path::of)
        val file = candidates.firstOrNull { Files.isRegularFile(it) } ?: return emptyMap()
        return Files.readAllLines(file).map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") && it.contains("=") }
            .associate { it.substringBefore("=").trim() to it.substringAfter("=").trim().removeSurrounding("\"") }
    }
}

/** Alleen lokaal/preview: de ontwikkelserver van de webapp draait op een andere poort dan de backend. */
@Configuration
class PreviewCorsConfig(private val secrets: AppSecrets) : org.springframework.web.servlet.config.annotation.WebMvcConfigurer {
    override fun addCorsMappings(registry: org.springframework.web.servlet.config.annotation.CorsRegistry) {
        if (secrets.previewSkipGoogleAuth) {
            registry.addMapping("/api/**").allowedOriginPatterns("http://localhost:*", "http://127.0.0.1:*").allowedMethods("*")
        }
    }
}
