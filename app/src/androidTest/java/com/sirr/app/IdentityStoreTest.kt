package com.sirr.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class IdentityStoreTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val store = IdentityStore(context, alias = "test-identity", name = "test-identity.bin")
    private val file = File(context.noBackupFilesDir, "test-identity.bin")

    @Before @After
    fun clean() = store.delete()

    @Test
    fun identitySurvivesReload() {
        val created = store.create()
        val loaded = IdentityStore(context, "test-identity", "test-identity.bin").load()
        assertArrayEquals(created.serialize(), loaded.serialize())
    }

    @Test
    fun privateKeyIsNotStoredInTheClear() {
        val secret = store.create().privateKey.serialize()
        val onDisk = file.readBytes().toList()
        assertEquals(-1, java.util.Collections.indexOfSubList(onDisk, secret.toList()))
    }

    @Test
    fun tamperedFileIsRejected() {
        store.create()
        val bytes = file.readBytes()
        bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
        file.writeBytes(bytes)
        assertThrows(Exception::class.java) { store.load() }
    }

    @Test
    fun existingIdentityIsNeverOverwritten() {
        store.create()
        assertThrows(IllegalStateException::class.java) { store.create() }
    }

    @Test
    fun deleteRemovesTheFile() {
        store.create()
        store.delete()
        assertFalse(store.exists())
    }
}
