package com.cocos.game

import android.annotation.TargetApi
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Accessed only by RoomApi.worker. The key stays in AndroidKeyStore, the encrypted
// session is excluded from device backups and authenticated against this exact server.
internal class SessionStore(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "room-session"))

    fun read(): String? {
        if (Build.VERSION.SDK_INT < 23 || !file.baseFile.exists()) return null
        return runCatching {
            val data = file.readFully()
            require(data.size > IV_SIZE + 16)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, IV_SIZE))
            cipher.updateAAD(API_BASE.toByteArray())
            String(cipher.doFinal(data, IV_SIZE, data.size - IV_SIZE), Charsets.UTF_8)
        }.getOrElse {
            clear()
            null
        }
    }

    // Older devices and unavailable keystores get a memory-only session.
    fun save(token: String): Boolean {
        if (Build.VERSION.SDK_INT < 23) return false
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD(API_BASE.toByteArray())
            val iv = cipher.iv
            require(iv.size == IV_SIZE)
            val encrypted = cipher.doFinal(token.toByteArray())
            val output = file.startWrite()
            try {
                output.write(iv)
                output.write(encrypted)
                file.finishWrite(output)
            } catch (e: Exception) {
                file.failWrite(output)
                throw e
            }
            true
        }.getOrElse {
            clear()
            false
        }
    }

    fun clear() = file.delete()

    @TargetApi(23)
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build())
        return generator.generateKey()
    }

    private companion object {
        const val ALIAS = "rongxia.room.session"
        const val IV_SIZE = 12
    }
}
