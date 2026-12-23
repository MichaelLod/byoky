package com.byoky.app.proxy

import com.byoky.app.data.AuthMethod
import org.json.JSONObject

/**
 * Test vectors shared with core and iOS, from packages/core/tests/vectors
 * (on the test classpath via sourceSets in app/build.gradle.kts).
 */
object SharedVectors {
    fun load(name: String): JSONObject {
        val stream = checkNotNull(SharedVectors::class.java.classLoader?.getResourceAsStream(name)) {
            "$name is not on the test classpath (see sourceSets in app/build.gradle.kts)"
        }
        return JSONObject(stream.bufferedReader().use { it.readText() })
    }

    /** What a key of routing.json is: "oauth" is what is left of a Claude setup token. */
    fun authMethod(key: JSONObject): AuthMethod = when (val method = key.optString("authMethod", "api_key")) {
        "api_key" -> AuthMethod.API_KEY
        "oauth" -> AuthMethod.OAUTH
        else -> error("unknown authMethod $method")
    }
}
