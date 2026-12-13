package nl.vdzon.budget.auth

import nl.vdzon.budget.config.AppSecrets
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.http.HttpStatus
import org.springframework.web.server.ResponseStatusException
import java.util.Base64

class AuthServiceTest {
    private val secrets = AppSecrets(
        rememberSecret = "een-geheim-van-minstens-32-tekens-lang", googleClientId = "client.apps.googleusercontent.com",
        allowedEmails = setOf("thuis@example.org"), previewSkipGoogleAuth = false, previewIdentity = "preview@budget.local",
        serviceToken = "", assistantBaseUrl = "", vapidPublic = "", vapidPrivate = "", vapidSubject = "https://budget.example.org",
    )

    /** Het "ID-token" is in deze test gewoon het e-mailadres; een uitroepteken betekent: niet geverifieerd. */
    private val verifier = GoogleIdTokenVerifier { token ->
        if (token == "kapot") throw ResponseStatusException(HttpStatus.UNAUTHORIZED, "Ongeldig Google-token")
        GoogleIdentity(token.removeSuffix("!"), emailVerified = !token.endsWith("!"))
    }
    private val auth = AuthService(secrets, verifier)
    private val controller = AuthController(auth, secrets)

    private fun status(block: () -> Unit) = assertThrows(ResponseStatusException::class.java, block).statusCode

    @Test
    fun `wie op de lijst staat krijgt een sessie die blijft werken`() {
        val login = auth.loginWithGoogle("Thuis@Example.org")
        assertEquals("thuis@example.org", login.username)
        assertEquals("thuis@example.org", auth.requireIdentity("Bearer ${login.token}"))
        // Verversen geeft een nieuw token dat ook geldig is.
        assertEquals("thuis@example.org", auth.requireIdentity("Bearer ${auth.refresh("Bearer ${login.token}").token}"))
    }

    @Test
    fun `andere accounts en niet-geverifieerde adressen komen er niet in`() {
        assertEquals(HttpStatus.FORBIDDEN, status { auth.loginWithGoogle("vreemde@example.org") })
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.loginWithGoogle("thuis@example.org!") })
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.loginWithGoogle("kapot") })
    }

    @Test
    fun `een ontbrekend, vervalst of verlopen token wordt geweigerd`() {
        val token = auth.loginWithGoogle("thuis@example.org").token
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity(null) })
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity("Bearer onzin") })
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity(token) })

        val (email, expires, signature) = String(Base64.getUrlDecoder().decode(token)).split(":", limit = 3)
        fun forged(value: String) = "Bearer " + Base64.getUrlEncoder().withoutPadding().encodeToString(value.toByteArray())
        // Een ander adres of een latere einddatum met de oude handtekening.
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity(forged("vreemde@example.org:$expires:$signature")) })
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity(forged("$email:${expires.toLong() + 1}:$signature")) })
        // Een token dat met een ander geheim is ondertekend.
        val other = AuthService(secrets.copy(rememberSecret = "een-heel-ander-geheim-van-32-tekens!!"), verifier).loginWithGoogle("thuis@example.org").token
        assertEquals(HttpStatus.UNAUTHORIZED, status { auth.requireIdentity("Bearer $other") })
        // Wie van de lijst gaat, is meteen zijn toegang kwijt.
        val closed = AuthService(secrets.copy(allowedEmails = setOf("ander@example.org")), verifier)
        assertEquals(HttpStatus.UNAUTHORIZED, status { closed.requireIdentity("Bearer $token") })
    }

    @Test
    fun `inloggen via de omweg geeft het token alleen terug aan het eigen adres`() {
        val ok = controller.googleRedirect("thuis@example.org", csrf = "abc", cookie = "abc")
        assertEquals(HttpStatus.SEE_OTHER, ok.statusCode)
        val target = ok.headers.location.toString()
        assertTrue(target.startsWith("/#login=")) { target }
        assertEquals("thuis@example.org", auth.requireIdentity("Bearer " + target.removePrefix("/#login=")))

        // Zonder de cookie van Google (een formulier op een andere site) of met een ander account: geen token.
        assertEquals("/#loginfout", controller.googleRedirect("thuis@example.org", csrf = "abc", cookie = null).headers.location.toString())
        assertEquals("/#loginfout", controller.googleRedirect("thuis@example.org", csrf = "abc", cookie = "xyz").headers.location.toString())
        assertEquals("/#loginfout", controller.googleRedirect("vreemde@example.org", csrf = "abc", cookie = "abc").headers.location.toString())
    }
}
