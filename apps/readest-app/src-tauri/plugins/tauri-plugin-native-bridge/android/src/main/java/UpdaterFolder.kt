package com.readest.native_bridge

import java.io.File

/**
 * Where Novikku's updater keeps a verified APK until the system's installer has read
 * it, and what it knows of releases (src-tauri/src/novikku/updater.rs). The page may
 * name a destination to the native bridge, but none in a folder of this name.
 */
private const val UPDATER_FOLDER = "novikku-updater"

/** Whether [file] is in the updater's folder, or is it, once `..` and links are resolved. */
internal fun isInUpdaterFolder(file: File): Boolean =
    generateSequence(file.canonicalFile) { it.parentFile }.any { it.name == UPDATER_FOLDER }
