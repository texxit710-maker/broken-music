package com.brokenmusic.app

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

object Api {
    private const val BASE = "https://broken-music.netlify.app/api"

    class Res(val status: Int, val json: JSONObject) {
        val ok: Boolean get() = json.optBoolean("ok", false)
        val error: String get() = json.optString("error", "")
    }

    fun req(method: String, path: String, body: JSONObject? = null, token: String? = null): Res {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(BASE + path).openConnection() as HttpURLConnection)
            conn.requestMethod = method
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("User-Agent", "BrokenMusic-Android/0.8.0")
            if (!token.isNullOrEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = try {
                stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            } catch (e: Exception) {
                ""
            }
            val json = try {
                if (text.isBlank()) JSONObject().put("ok", false).put("error", "Пустой ответ") else JSONObject(text)
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", "Некорректный ответ")
            }
            if (code !in 200..299 || !json.optBoolean("ok", true)) {
                android.util.Log.w("BMApi", "$method $path -> $code ${json.optString("error")}")
            }
            return Res(code, json)
        } catch (e: Exception) {
            android.util.Log.w("BMApi", "$method $path failed: $e")
            return Res(0, JSONObject().put("ok", false).put("error", "нет соединения"))
        } finally {
            try {
                conn?.disconnect()
            } catch (e: Exception) {
            }
        }
    }

    private fun enc(s: String): String = try {
        URLEncoder.encode(s, "UTF-8")
    } catch (e: Exception) {
        s
    }

    fun charts(offset: Int = 0): Res =
        req("GET", "/sc/charts" + (if (offset > 0) "?offset=$offset" else ""))
    fun search(q: String, offset: Int): Res = req("GET", "/sc/search?q=" + enc(q) + "&offset=$offset")
    fun searchPlaylists(q: String, offset: Int): Res = req("GET", "/sc/search_playlists?q=" + enc(q) + "&offset=$offset")
    fun playlist(id: String): Res = req("GET", "/sc/playlist?id=" + enc(id))
    fun stream(id: String): Res = req("GET", "/sc/stream?id=" + enc(id))
    fun lyrics(id: String, durSec: Long = 0): Res =
        req("GET", "/sc/lyrics?id=" + enc(id) + (if (durSec > 0) "&dur=$durSec" else ""))

    fun related(id: String): Res = req("GET", "/sc/related?id=" + enc(id))

    fun login(email: String, password: String): Res =
        req("POST", "/login", JSONObject().put("email", email).put("password", password))

    fun register(email: String, password: String): Res =
        req("POST", "/register", JSONObject().put("email", email).put("password", password))

    fun logout(token: String): Res = req("POST", "/logout", JSONObject(), token)
    fun me(token: String): Res = req("GET", "/me", null, token)

    fun saveLibrary(token: String, likes: JSONArray, playlists: JSONArray): Res =
        req("POST", "/library", JSONObject().put("likes", likes).put("playlists", playlists), token)
}
