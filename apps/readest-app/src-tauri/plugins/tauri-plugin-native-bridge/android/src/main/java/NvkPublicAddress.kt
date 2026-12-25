package com.readest.native_bridge

import java.net.InetAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * What the article clipper's web view may connect to: public addresses only, on every
 * redirect. The same rule as `src-tauri/src/novikku/public_address.rs`, which checks
 * the link itself before the web view is made.
 */
internal class NvkPublicAddress(
    /** For a clip that a link from outside the app started. */
    private val httpsOnly: Boolean = false,
    private val lookUp: (String) -> List<InetAddress> = ::lookUpInTime,
) {
    private val known = ConcurrentHashMap<String, Boolean>()

    /** Why a request is refused, or null. Only http and https connect to a host; the web
     *  view has its own rules for others. */
    fun refusal(scheme: String?, host: String?): String? {
        if (!scheme.equals("http", true) && !scheme.equals("https", true)) return null
        val name = host?.lowercase()?.trim('[', ']')?.trimEnd('.')
        if (name.isNullOrEmpty() || !known.getOrPut(name) { isPublicHost(name) }) return REFUSED
        return if (httpsOnly && scheme.equals("http", true)) INSECURE else null
    }

    private fun isPublicHost(name: String): Boolean {
        val literal = ':' in name || name.all { it.isDigit() || it == '.' }
        if (!literal) {
            if ('.' !in name) return false
            if (PRIVATE_NAMES.any { name.endsWith(it) }) return false
        }
        // An address needs no lookup, and none is made for one.
        val found = lookUp(name).map { it.address }
        return found.isNotEmpty() && found.all { isPublic(it) || (!literal && isFakeIp(it)) }
    }

    companion object {
        const val REFUSED = "Cannot import from a private network URL"
        const val INSECURE = "This page has no secure address"
        private val PRIVATE_NAMES = listOf(".localhost", ".local", ".internal", ".lan")
        private const val LOOKUP_SECONDS = 3L
        private val lookups = Executors.newCachedThreadPool()

        /** Off the main thread, where Android allows no lookup, and not for long. */
        private fun lookUpInTime(host: String): List<InetAddress> =
            try {
                lookups.submit<List<InetAddress>> { InetAddress.getAllByName(host).toList() }
                    .get(LOOKUP_SECONDS, TimeUnit.SECONDS)
            } catch (_: Exception) {
                emptyList()
            }

        /** What a tunnelling proxy on the device answers for every name. */
        private fun isFakeIp(ip: ByteArray) =
            ip.size == 4 && unsigned(ip, 0) == 198 && unsigned(ip, 1) in 18..19

        private fun unsigned(ip: ByteArray, at: Int) = ip[at].toInt() and 0xff

        fun isPublic(ip: ByteArray): Boolean {
            if (ip.size == 4) return isPublicV4(ip)
            val start = List(12) { unsigned(ip, it) }
            val group = (start[0] shl 8) or start[1]
            val second = (start[2] shl 8) or start[3]
            return when {
                // IPv4-compatible and IPv4-mapped, `::` and `::1` among them.
                start.take(10).all { it == 0 } && (start[10] == start[11]) &&
                    (start[10] == 0 || start[10] == 0xff) -> isPublicV4(ip.copyOfRange(12, 16))
                // NAT64 and 6to4 lead to the IPv4 address inside.
                group == 0x64 && second == 0xff9b && start.drop(4).all { it == 0 } ->
                    isPublicV4(ip.copyOfRange(12, 16))
                group == 0x2002 -> isPublicV4(ip.copyOfRange(2, 6))
                // Teredo and documentation.
                group == 0x2001 && (second == 0 || second == 0xdb8) -> false
                // Global unicast. Local, link-local, multicast and the rest are outside it.
                else -> group and 0xe000 == 0x2000
            }
        }

        private fun isPublicV4(ip: ByteArray): Boolean {
            val a = unsigned(ip, 0)
            val b = unsigned(ip, 1)
            val c = unsigned(ip, 2)
            return !(
                a == 0 || a == 10 || a == 127 || a >= 224 ||
                    (a == 100 && b in 64..127) ||
                    (a == 169 && b == 254) ||
                    (a == 172 && b in 16..31) ||
                    (a == 192 && b == 168) ||
                    (a == 192 && b == 0 && (c == 0 || c == 2)) ||
                    (a == 198 && b in 18..19) ||
                    (a == 198 && b == 51 && c == 100) ||
                    (a == 203 && b == 0 && c == 113)
                )
        }
    }
}
