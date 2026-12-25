package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Test

class NvkLogUrlTest {
    @Test
    fun keepsSchemeHostAndPathOnly() {
        for ((url, line) in listOf(
            "opds://authorize/?state=SECRET#access_token=SECRET" to "opds://authorize/",
            "opds://authorize#access_token=SECRET" to "opds://authorize",
            "novikku://neodb-callback?code=SECRET" to "novikku://neodb-callback",
            "com.example.app:/oauthredirect?code=SECRET" to "com.example.app:/oauthredirect",
            "https://user:SECRET@example.com:8443/a?b" to "https://example.com:8443/a",
            "content://com.example.files/document/12" to "content://com.example.files/document/12",
            "mailto:SECRET" to "mailto:",
            "SECRET" to "(no address)",
            null to "(no address)",
        )) {
            assertEquals(line, nvkLogUrl(url))
        }
    }
}
