package com.readest.native_bridge

private val ADDRESS = Regex("^([A-Za-z][A-Za-z0-9+.-]*):(//([^/?#]*))?([^?#]*)")

/**
 * An address as it may be logged: scheme, host and path. A link from outside can carry
 * a sign-in answer, in its query or its fragment or as a login before the host.
 */
internal fun nvkLogUrl(url: Any?): String {
    val (scheme, slashes, authority, path) =
        ADDRESS.find(url.toString())?.destructured ?: return "(no address)"
    // `scheme:text`: the text can be anything.
    if (slashes.isEmpty() && !path.startsWith("/")) return "$scheme:"
    return if (slashes.isEmpty()) "$scheme:$path" else "$scheme://${authority.substringAfterLast('@')}$path"
}
