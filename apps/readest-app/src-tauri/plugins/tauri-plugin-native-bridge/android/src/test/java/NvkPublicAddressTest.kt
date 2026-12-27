package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.net.InetAddress

class NvkPublicAddressTest {
    private val asked = mutableListOf<String>()
    private val addresses = NvkPublicAddress { host ->
        asked += host
        when (host) {
            "inside.example.com" -> listOf("93.184.216.34", "10.0.0.5")
            "tunnel.example.com" -> listOf("198.18.0.7")
            "unknown.example.com" -> emptyList()
            "www.example.com" -> listOf("93.184.216.34")
            else -> listOf(host)
        }.map(InetAddress::getByName)
    }

    @Test
    fun refusesPrivateHosts() {
        for (host in listOf(
            "127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1",
            "0.0.0.0", "198.18.0.1", "224.0.0.1", "[::1]", "[::]", "[::ffff:192.168.1.1]",
            "[64:ff9b::a00:1]", "[2002:c0a8:101::1]", "[2001:db8::1]", "[fc00::1]", "[fe80::1]",
            "[ff02::1]", "localhost", "LOCALHOST.", "a.localhost", "router", "nas.local", "db.internal",
            "inside.example.com", "unknown.example.com", "", null,
        )) {
            assertEquals("$host", NvkPublicAddress.REFUSED, addresses.refusal("http", host))
        }
    }

    @Test
    fun allowsPublicHosts() {
        for (host in listOf(
            "1.1.1.1", "172.32.0.1", "[2606:4700::1111]", "[64:ff9b::101:101]", "www.example.com",
            "tunnel.example.com",
        )) {
            assertNull(host, addresses.refusal("HTTPS", host))
        }
        assertNull(addresses.refusal("about", null))
    }

    @Test
    fun looksANameUpOnceAndNoPrivateNameAtAll() {
        addresses.refusal("https", "www.example.com")
        addresses.refusal("https", "www.example.com.")
        addresses.refusal("https", "nas.local")
        assertEquals(listOf("www.example.com"), asked)
    }

    @Test
    fun refusesHttpForAClipFromOutside() {
        val outside = NvkPublicAddress(httpsOnly = true) { listOf(InetAddress.getByName("1.1.1.1")) }
        assertEquals(NvkPublicAddress.INSECURE, outside.refusal("http", "www.example.com"))
        assertNull(outside.refusal("https", "www.example.com"))
        assertNull(outside.refusal("about", null))
        assertNull(addresses.refusal("http", "www.example.com"))
    }
}
