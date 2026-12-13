package nl.vdzon.budget.auth

import nl.vdzon.budget.config.AppSecrets
import org.slf4j.LoggerFactory
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.server.ResponseStatusException
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.Instant
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

data class GoogleLoginRequest(val idToken: String = "")
data class LoginResponse(val token: String, val username: String)

@Configuration
class AuthConfig {
    @Bean
    fun googleIdTokenVerifier(secrets: AppSecrets): GoogleIdTokenVerifier =
        if (secrets.googleClientId.isBlank()) GoogleIdTokenVerifier {
            throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google-login is niet geconfigureerd")
        } else NimbusGoogleIdTokenVerifier(secrets.googleClientId)
}

/**
 * Zelfde login als robberts-assistent en facturatie: de webapp levert een Google ID-token aan, de
 * backend controleert het en geeft een eigen HMAC-sessietoken terug. Iedereen op de allowlist
 * werkt in hetzelfde huishoudboekje; het e-mailadres zegt alleen wie iets deed.
 */
@Service
class AuthService(
    private val secrets: AppSecrets,
    private val googleVerifier: GoogleIdTokenVerifier,
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    fun loginWithGoogle(idToken: String): LoginResponse {
        val identity = googleVerifier.verify(idToken)
        if (!identity.emailVerified) {
            throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google-e-mailadres is niet geverifieerd")
        }
        val email = identity.email.lowercase()
        if (email !in secrets.allowedEmails) {
            logger.warn("Google-login geweigerd voor {}: niet op de allowlist", email)
            throw ResponseStatusException(HttpStatus.FORBIDDEN, "E-mailadres niet toegestaan")
        }
        return LoginResponse(token = newToken(email), username = email)
    }

    /** Een telefoon-app moet ingelogd blijven: bij elk bezoek krijgt de app een vers token van 90 dagen. */
    fun refresh(header: String?): LoginResponse {
        val email = requireIdentity(header)
        return LoginResponse(token = if (secrets.previewSkipGoogleAuth) "" else newToken(email), username = email)
    }

    /** Geeft het e-mailadres van de ingelogde gebruiker; 401 bij een ontbrekend of ongeldig token. */
    fun requireIdentity(header: String?): String {
        if (secrets.previewSkipGoogleAuth) return secrets.previewIdentity
        if (header == null || !header.startsWith("Bearer ")) {
            throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing bearer token")
        }
        val parts = runCatching {
            String(Base64.getUrlDecoder().decode(header.removePrefix("Bearer ").trim())).split(":", limit = 3)
        }.getOrNull()
        if (parts == null || parts.size != 3) {
            throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid bearer token")
        }
        val email = parts[0]
        val expiresAt = parts[1].toLongOrNull()
            ?: throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid bearer token")
        if (email !in secrets.allowedEmails || !constantTimeEquals(parts[2], hmac("$email:$expiresAt")) ||
            expiresAt < Instant.now().epochSecond
        ) {
            throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid bearer token")
        }
        return email
    }

    private fun newToken(identity: String): String {
        val expiresAt = Instant.now().plusSeconds(60L * 60L * 24L * 90L).epochSecond
        return Base64.getUrlEncoder().withoutPadding()
            .encodeToString("$identity:$expiresAt:${hmac("$identity:$expiresAt")}".toByteArray())
    }

    private fun constantTimeEquals(a: String, b: String): Boolean =
        MessageDigest.isEqual(a.toByteArray(StandardCharsets.UTF_8), b.toByteArray(StandardCharsets.UTF_8))

    private fun hmac(value: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secrets.rememberSecret.toByteArray(), "HmacSHA256"))
        return mac.doFinal(value.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}

@RestController
class AuthController(private val authService: AuthService, private val secrets: AppSecrets) {
    /** Wat de webapp nodig heeft vóór het inloggen. */
    @GetMapping("/api/v1/auth/config")
    fun config() = mapOf("googleClientId" to secrets.googleClientId, "preview" to secrets.previewSkipGoogleAuth)

    @PostMapping("/api/v1/auth/google")
    fun google(@RequestBody request: GoogleLoginRequest): LoginResponse = authService.loginWithGoogle(request.idToken)

    /**
     * Inloggen zonder pop-up: Google stuurt de gebruiker hierheen met het ID-token (voor een app op
     * het beginscherm, waar een pop-up niet altijd terug kan praten). Het sessietoken gaat in het
     * fragment van het adres mee terug; dat deel verlaat de browser niet.
     */
    @PostMapping("/api/v1/auth/google/redirect", consumes = [org.springframework.http.MediaType.APPLICATION_FORM_URLENCODED_VALUE])
    fun googleRedirect(
        @org.springframework.web.bind.annotation.RequestParam credential: String,
        @org.springframework.web.bind.annotation.RequestParam("g_csrf_token") csrf: String,
        @org.springframework.web.bind.annotation.CookieValue("g_csrf_token", required = false) cookie: String?,
    ): org.springframework.http.ResponseEntity<Void> {
        // Google zet dezelfde waarde in een cookie en in het formulier; een verzoek van elders heeft die cookie niet.
        val sameOrigin = cookie != null && csrf.isNotBlank() && MessageDigest.isEqual(cookie.toByteArray(), csrf.toByteArray())
        val target = runCatching { check(sameOrigin); "/#login=" + authService.loginWithGoogle(credential).token }.getOrDefault("/#loginfout")
        return org.springframework.http.ResponseEntity.status(HttpStatus.SEE_OTHER).location(java.net.URI.create(target))
            .header("Cache-Control", "no-store").build()
    }

    @PostMapping("/api/v1/auth/refresh")
    fun refresh(@RequestHeader("Authorization", required = false) header: String?) = authService.refresh(header)
}
