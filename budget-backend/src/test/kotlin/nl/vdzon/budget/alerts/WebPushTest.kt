package nl.vdzon.budget.alerts

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.security.KeyPair
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.time.Instant
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class WebPushTest {
    // Het uitgewerkte voorbeeld uit RFC 8291, bijlage A.
    private val uaPublic = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
    private val uaPrivate = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
    private val asPublic = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
    private val asPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
    private val auth = "BTBZMqHH6r4Tts7J_aSIgg"
    private val salt = "DGv6ra1nlYgDCS1FRnbzlw"
    private val plaintext = "When I grow up, I want to be a watermelon"

    private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(data)

    /** De ontvangende kant (de browser), los van de code onder test uitgeschreven. */
    private fun decrypt(body: ByteArray, uaPublicBytes: ByteArray, uaPrivateKey: ECPrivateKey, authSecret: ByteArray): String {
        val salt = body.copyOfRange(0, 16)
        val keyLength = body[20].toInt()
        val serverPublic = body.copyOfRange(21, 21 + keyLength)
        val shared = KeyAgreement.getInstance("ECDH").apply { init(uaPrivateKey); doPhase(WebPush.publicKey(serverPublic), true) }.generateSecret()
        val ikm = hmac(hmac(authSecret, shared), "WebPush: info".toByteArray() + byteArrayOf(0) + uaPublicBytes + serverPublic + byteArrayOf(1))
        val prk = hmac(salt, ikm)
        val cek = hmac(prk, "Content-Encoding: aes128gcm".toByteArray() + byteArrayOf(0, 1)).copyOf(16)
        val nonce = hmac(prk, "Content-Encoding: nonce".toByteArray() + byteArrayOf(0, 1)).copyOf(12)
        val plain = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, nonce)) }
            .doFinal(body.copyOfRange(21 + keyLength, body.size))
        assertEquals(2, plain.last().toInt())
        return String(plain.copyOf(plain.size - 1))
    }

    @Test
    fun `versleuteling komt overeen met het voorbeeld uit RFC 8291`() {
        val server = KeyPair(WebPush.publicKey(WebPush.decode(asPublic)), WebPush.privateKey(WebPush.decode(asPrivate)))
        val body = WebPush.encrypt(plaintext.toByteArray(), WebPush.decode(uaPublic), WebPush.decode(auth), server, WebPush.decode(salt))
        assertEquals("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
            WebPush.encode(body))
        assertEquals(plaintext, decrypt(body, WebPush.decode(uaPublic), WebPush.privateKey(WebPush.decode(uaPrivate)), WebPush.decode(auth)))
    }

    @Test
    fun `een bericht met verse sleutels is door de ontvanger te lezen`() {
        val ua = WebPush.generateKeyPair()
        val uaPublicBytes = WebPush.publicBytes(ua.public as ECPublicKey)
        val authSecret = ByteArray(16) { it.toByte() }
        val body = WebPush.encrypt("""{"title":"Boodschappen: budget overschreden"}""".toByteArray(), uaPublicBytes, authSecret)
        assertEquals("""{"title":"Boodschappen: budget overschreden"}""", decrypt(body, uaPublicBytes, ua.private as ECPrivateKey, authSecret))
        // Sleutels overleven de omzetting naar tekst en terug (zo staan ze in het secret).
        assertEquals(ua.private, WebPush.privateKey(WebPush.decode(WebPush.encode(WebPush.privateBytes(ua.private as ECPrivateKey)))))
    }

    @Test
    fun `vapid-token is een geldig ondertekende jwt`() {
        val pair = WebPush.generateKeyPair()
        val token = WebPush.vapidToken("https://fcm.googleapis.com", "mailto:test@example.org", pair.private as ECPrivateKey, Instant.ofEpochSecond(1_800_000_000))
        val parts = token.split(".")
        assertEquals(3, parts.size)
        assertEquals("""{"typ":"JWT","alg":"ES256"}""", String(WebPush.decode(parts[0])))
        assertEquals("""{"aud":"https://fcm.googleapis.com","exp":1800043200,"sub":"mailto:test@example.org"}""", String(WebPush.decode(parts[1])))
        val valid = Signature.getInstance("SHA256withECDSAinP1363Format").apply { initVerify(pair.public); update("${parts[0]}.${parts[1]}".toByteArray()) }
            .verify(WebPush.decode(parts[2]))
        assertTrue(valid)
    }
}
