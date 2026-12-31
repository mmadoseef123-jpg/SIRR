package com.sirr.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.signal.libsignal.protocol.IdentityKeyPair
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Keeps the libsignal identity key pair encrypted with an AES-GCM key that never
 * leaves Android Keystore. A file that cannot be decrypted is an error: a new
 * identity is never created silently in its place.
 */
class IdentityStore(context: Context, private val alias: String = "sirr-identity", name: String = "identity.bin") {
    private val file = File(context.noBackupFilesDir, name)
    private val atomic = AtomicFile(file)
    private val aad = "sirr-identity-v1".toByteArray()

    fun exists() = file.exists()

    fun create(): IdentityKeyPair {
        check(!exists()) { "identity already exists" }
        val pair = IdentityKeyPair.generate()
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key() ?: newKey())
        cipher.updateAAD(aad)
        val plain = pair.serialize()
        val sealed = cipher.iv + cipher.doFinal(plain)
        plain.fill(0)
        val out = atomic.startWrite()
        try {
            out.write(sealed)
            atomic.finishWrite(out)
        } catch (e: Exception) {
            atomic.failWrite(out)
            throw e
        }
        return pair
    }

    fun load(): IdentityKeyPair {
        val sealed = atomic.readFully()
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.DECRYPT_MODE, checkNotNull(key()), GCMParameterSpec(128, sealed, 0, IV_BYTES))
        cipher.updateAAD(aad)
        val plain = cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
        return IdentityKeyPair(plain).also { plain.fill(0) }
    }

    fun delete() {
        atomic.delete()
        keystore().deleteEntry(alias)
    }

    private fun keystore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private fun key() = keystore().getKey(alias, null) as SecretKey?

    private fun newKey(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
            .apply { init(spec) }
            .generateKey()
    }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
    }
}

fun IdentityKeyPair.fingerprint(): String =
    MessageDigest.getInstance("SHA-256").digest(publicKey.serialize())
        .joinToString("") { "%02X".format(it) }
        .chunked(4).chunked(4)
        .joinToString("\n") { it.joinToString(" ") }
