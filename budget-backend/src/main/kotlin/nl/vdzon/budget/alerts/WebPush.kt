package nl.vdzon.budget.alerts

import java.math.BigInteger
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.time.Duration
import java.time.Instant
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Web push zonder externe bibliotheek: versleuteling volgens RFC 8291 (aes128gcm) en afzender-
 * identificatie met VAPID (RFC 8292). Daarmee komen meldingen binnen op elke telefoon waar de
 * webapp op het beginscherm staat, zonder Firebase-project of app-winkel.
 */
object WebPush {
    private val b64 = Base64.getUrlEncoder().withoutPadding()
    private val params: ECParameterSpec = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }
        .getParameterSpec(ECParameterSpec::class.java)
    private val keyFactory get() = KeyFactory.getInstance("EC")

    fun decode(value: String): ByteArray = Base64.getUrlDecoder().decode(value.trim().trimEnd('=').replace('+', '-').replace('/', '_'))
    fun encode(value: ByteArray): String = b64.encodeToString(value)

    fun generateKeyPair(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    /** Ongecomprimeerd punt (65 bytes): 0x04, X, Y. */
    fun publicBytes(key: ECPublicKey): ByteArray = byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)
    fun privateBytes(key: ECPrivateKey): ByteArray = fixed(key.s)
    private fun fixed(value: BigInteger): ByteArray = value.toByteArray().let { raw ->
        when {
            raw.size == 32 -> raw
            raw.size > 32 -> raw.copyOfRange(raw.size - 32, raw.size)
            else -> ByteArray(32 - raw.size) + raw
        }
    }

    fun publicKey(bytes: ByteArray): ECPublicKey {
        require(bytes.size == 65 && bytes[0].toInt() == 4) { "Ongeldige publieke sleutel" }
        val point = ECPoint(BigInteger(1, bytes.copyOfRange(1, 33)), BigInteger(1, bytes.copyOfRange(33, 65)))
        return keyFactory.generatePublic(ECPublicKeySpec(point, params)) as ECPublicKey
    }
    fun privateKey(bytes: ByteArray): ECPrivateKey = keyFactory.generatePrivate(ECPrivateKeySpec(BigInteger(1, bytes), params)) as ECPrivateKey

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }.doFinal(data)

    /**
     * Versleutelt [payload] voor één abonnement. [server] en [salt] zijn per bericht nieuw; ze zijn
     * alleen parameters zodat de testvector uit RFC 8291 gecontroleerd kan worden.
     */
    fun encrypt(payload: ByteArray, uaPublic: ByteArray, authSecret: ByteArray,
        server: KeyPair = generateKeyPair(), salt: ByteArray = ByteArray(16).also { SecureRandom().nextBytes(it) }): ByteArray {
        val serverPublic = publicBytes(server.public as ECPublicKey)
        val shared = KeyAgreement.getInstance("ECDH").apply { init(server.private); doPhase(publicKey(uaPublic), true) }.generateSecret()
        val keyInfo = "WebPush: info".toByteArray() + byteArrayOf(0) + uaPublic + serverPublic
        val ikm = hmac(hmac(authSecret, shared), keyInfo + byteArrayOf(1))
        val prk = hmac(salt, ikm)
        val cek = hmac(prk, "Content-Encoding: aes128gcm".toByteArray() + byteArrayOf(0, 1)).copyOf(16)
        val nonce = hmac(prk, "Content-Encoding: nonce".toByteArray() + byteArrayOf(0, 1)).copyOf(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, nonce)) }
        // 0x02 sluit het laatste (en enige) record af.
        val encrypted = cipher.doFinal(payload + byteArrayOf(2))
        return salt + ByteBuffer.allocate(4).putInt(4096).array() + byteArrayOf(serverPublic.size.toByte()) + serverPublic + encrypted
    }

    /** VAPID-token: een ES256-JWT waarmee de pushdienst weet wie het bericht stuurt. */
    fun vapidToken(audience: String, subject: String, key: ECPrivateKey, now: Instant = Instant.now()): String {
        val header = encode("""{"typ":"JWT","alg":"ES256"}""".toByteArray())
        val claims = encode("""{"aud":"$audience","exp":${now.epochSecond + 12 * 3600},"sub":"$subject"}""".toByteArray())
        val signature = Signature.getInstance("SHA256withECDSAinP1363Format").apply { initSign(key); update("$header.$claims".toByteArray()) }.sign()
        return "$header.$claims.${encode(signature)}"
    }
}

enum class PushResult { SENT, GONE, FAILED }

/** Verstuurt één versleuteld bericht naar de pushdienst van de browser. */
class WebPushSender(private val vapidPublic: String, vapidPrivate: String, private val subject: String) {
    private val key = WebPush.privateKey(WebPush.decode(vapidPrivate))
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()
    val publicKey: String get() = vapidPublic

    fun send(endpoint: String, p256dh: String, auth: String, payload: String): PushResult {
        val uri = runCatching { URI.create(endpoint) }.getOrNull() ?: return PushResult.GONE
        // Het adres komt uit de browser van een gebruiker; alleen de bekende pushdiensten zijn toegestaan.
        if (uri.scheme != "https" || !allowedHost(uri.host.orEmpty())) return PushResult.GONE
        val body = WebPush.encrypt(payload.toByteArray(), WebPush.decode(p256dh), WebPush.decode(auth))
        val token = WebPush.vapidToken("${uri.scheme}://${uri.authority}", subject, key)
        val request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(15))
            .header("Authorization", "vapid t=$token, k=$vapidPublic")
            .header("Content-Encoding", "aes128gcm").header("Content-Type", "application/octet-stream")
            .header("TTL", "86400").header("Urgency", "normal")
            .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build()
        val status = runCatching { http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode() }.getOrElse { return PushResult.FAILED }
        return when (status) {
            in 200..299 -> PushResult.SENT
            404, 410 -> PushResult.GONE
            else -> PushResult.FAILED
        }
    }

    private fun allowedHost(host: String) = host == "fcm.googleapis.com" || host.endsWith(".googleapis.com") ||
        host.endsWith(".push.services.mozilla.com") || host.endsWith(".push.apple.com") ||
        host.endsWith(".notify.windows.com") || host.endsWith(".windows.com")
}
