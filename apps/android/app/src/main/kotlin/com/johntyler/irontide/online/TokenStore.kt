package com.johntyler.irontide.online

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Stores online access and refresh tokens in private SharedPreferences encrypted with an
 * AndroidKeyStore AES-256-GCM key. Uses synchronous `commit()` so rotated refresh tokens are
 * durable on disk before returning.
 */
class TokenStore(context: Context) {
    private val prefs: SharedPreferences = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val lock = Any()

    fun getAccessToken(): String? = readSecret(KEY_ACCESS_TOKEN)
    fun getRefreshToken(): String? = readSecret(KEY_REFRESH_TOKEN)

    fun saveTokens(accessToken: String?, refreshToken: String?) {
        synchronized(lock) {
            val ed = prefs.edit()
            writeSecret(ed, KEY_ACCESS_TOKEN, accessToken)
            writeSecret(ed, KEY_REFRESH_TOKEN, refreshToken)
            ed.commit()
        }
    }

    fun clearTokens() {
        synchronized(lock) {
            prefs.edit()
                .remove(KEY_ACCESS_TOKEN)
                .remove(KEY_REFRESH_TOKEN)
                .commit()
        }
    }

    private fun readSecret(key: String): String? = synchronized(lock) {
        val stored = prefs.getString(key, null) ?: return null
        if (!stored.startsWith(PREFIX)) {
            // Migrate legacy unencrypted value in place on first read.
            val ed = prefs.edit()
            writeSecret(ed, key, stored)
            ed.commit()
            return stored
        }
        decrypt(stored.removePrefix(PREFIX))
    }

    private fun writeSecret(ed: SharedPreferences.Editor, key: String, value: String?) {
        if (value.isNullOrBlank()) {
            ed.remove(key)
        } else {
            val enc = encrypt(value)
            if (enc != null) ed.putString(key, PREFIX + enc) else ed.remove(key)
        }
    }

    private fun getOrCreateKey(): SecretKey? = runCatching {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey) ?: KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            KEYSTORE_PROVIDER,
        ).run {
            init(
                KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build(),
            )
            generateKey()
        }
    }.getOrNull()

    private fun encrypt(plain: String): String? = runCatching {
        val secretKey = getOrCreateKey() ?: return null
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey)
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(1 + iv.size + ct.size)
        combined[0] = iv.size.toByte()
        System.arraycopy(iv, 0, combined, 1, iv.size)
        System.arraycopy(ct, 0, combined, 1 + iv.size, ct.size)
        Base64.getEncoder().encodeToString(combined)
    }.getOrNull()

    private fun decrypt(encoded: String): String? = runCatching {
        val secretKey = getOrCreateKey() ?: return null
        val combined = Base64.getDecoder().decode(encoded)
        if (combined.size < 2) return null
        val ivLen = combined[0].toInt() and 0xFF
        if (ivLen <= 0 || combined.size <= 1 + ivLen) return null
        val iv = combined.copyOfRange(1, 1 + ivLen)
        val ct = combined.copyOfRange(1 + ivLen, combined.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
        String(cipher.doFinal(ct), Charsets.UTF_8)
    }.getOrNull()

    companion object {
        private const val PREFS_NAME = "irontide_online"
        private const val KEY_ACCESS_TOKEN = "accessToken"
        private const val KEY_REFRESH_TOKEN = "refreshToken"
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "irontide_online_tokens_v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val PREFIX = "enc1:"
    }
}
