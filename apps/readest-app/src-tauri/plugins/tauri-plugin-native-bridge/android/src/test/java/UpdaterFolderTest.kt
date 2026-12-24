package com.readest.native_bridge

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdaterFolderTest {
    private val cache = Files.createTempDirectory("cache").toFile()
    private val updates = File(cache, "novikku-updater").apply { mkdir() }

    @After
    fun remove() {
        cache.deleteRecursively()
    }

    @Test
    fun finds_the_folder_and_what_is_in_it() {
        assertTrue(isInUpdaterFolder(updates))
        assertTrue(isInUpdaterFolder(File(updates, "a.apk")))
        assertTrue(isInUpdaterFolder(File(updates, "missing/a.apk")))
    }

    @Test
    fun finds_it_behind_dots_and_links() {
        File(cache, "books").mkdir()
        assertTrue(isInUpdaterFolder(File(cache, "books/../novikku-updater/a.apk")))
        val link = File(cache, "link").toPath()
        Files.createSymbolicLink(link, updates.toPath())
        assertTrue(isInUpdaterFolder(File(cache, "link/a.apk")))
    }

    @Test
    fun leaves_the_rest_alone() {
        assertFalse(isInUpdaterFolder(File(cache, "a.epub")))
        assertFalse(isInUpdaterFolder(File(cache, "novikku-updater-notes/a.epub")))
        assertFalse(isInUpdaterFolder(File(updates, "../a.epub")))
    }
}
