package com.brokenmusic.app

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Получение ссылки на поток трека.
 * 1) Облачный прокси /api/sc/stream (быстро). Но с серверных IP SoundCloud иногда отдаёт
 *    HLS, зашифрованный FairPlay (SAMPLE-AES, /cbcs/, skd://) — ExoPlayer его не проиграет.
 * 2) Поэтому проверяем m3u8 на DRM и при необходимости резолвим SoundCloud напрямую с устройства
 *    (api-v2 + client_id из m.soundcloud.com), предпочитая незашифрованный HLS.
 */
object StreamResolver {
    private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    private const val FALLBACK_CID = "KKzJxmw11tYpCs6T24P4uUYhqmjalG6M"

    @Volatile
    private var cid: String = ""
    @Volatile
    private var cidAt: Long = 0L
    @Volatile
    private var proxyDrmUntil: Long = 0L

    private class Cached(val info: StreamInfo, val at: Long)
    private val cache = java.util.concurrent.ConcurrentHashMap<String, Cached>()
    private const val CACHE_MS = 8 * 60 * 1000L

    private fun cached(id: String): StreamInfo? {
        val c = cache[id] ?: return null
        if (System.currentTimeMillis() - c.at > CACHE_MS) {
            cache.remove(id)
            return null
        }
        return c.info
    }

    /** Фоновая предзагрузка ссылки (для мгновенного автоперехода/следующего трека). */
    fun prefetch(id: String) {
        if (id.isEmpty() || cached(id) != null) return
        Thread {
            try {
                val r = resolve(id)
                if (r != null) cache[id] = Cached(r, System.currentTimeMillis())
            } catch (e: Exception) {
            }
        }.start()
    }

    fun resolve(id: String): StreamInfo? {
        cached(id)?.let { return it }
        val r = resolveUncached(id)
        if (r != null) cache[id] = Cached(r, System.currentTimeMillis())
        return r
    }

    private fun resolveUncached(id: String): StreamInfo? {
        val now = System.currentTimeMillis()
        // 1) облачный прокси
        if (now > proxyDrmUntil) {
            val r = Api.stream(id)
            if (r.ok) {
                val url = r.json.optString("url", "")
                val kind = r.json.optString("kind", "hls")
                if (url.isNotEmpty()) {
                    if (!isDrm(url, kind)) return StreamInfo(url, kind)
                    // прокси отдал DRM-поток: какое-то время идём напрямую
                    proxyDrmUntil = now + 10 * 60 * 1000L
                }
            }
        }
        // 2) напрямую SoundCloud (с устройства)
        val direct = resolveDirect(id)
        if (direct != null) return direct
        // 3) последний шанс — то, что отдал прокси
        val r2 = Api.stream(id)
        if (r2.ok) {
            val url = r2.json.optString("url", "")
            if (url.isNotEmpty()) return StreamInfo(url, r2.json.optString("kind", "hls"))
        }
        return null
    }

    private fun httpGet(url: String, headers: Map<String, String> = emptyMap()): String? {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(url).openConnection() as HttpURLConnection)
            conn.connectTimeout = 12000
            conn.readTimeout = 15000
            conn.setRequestProperty("User-Agent", UA)
            conn.setRequestProperty("Accept", "*/*")
            for ((k, v) in headers) conn.setRequestProperty(k, v)
            if (conn.responseCode !in 200..299) return null
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            return null
        } finally {
            try {
                conn?.disconnect()
            } catch (e: Exception) {
            }
        }
    }

    private fun isDrm(url: String, kind: String): Boolean {
        if (kind != "hls" && !url.contains(".m3u8")) return false
        val body = httpGet(url) ?: return false
        return body.contains("streamingkeydelivery") ||
            body.contains("SAMPLE-AES") ||
            body.contains("/cbcs/")
    }

    private fun clientId(): String {
        val now = System.currentTimeMillis()
        val cur = cid
        if (cur.isNotEmpty() && now - cidAt < 6 * 3600 * 1000L) return cur
        val html = httpGet("https://m.soundcloud.com/", mapOf("Accept" to "text/html")) ?: ""
        val m = Regex("\"clientId\":\"([0-9A-Za-z]{32})\"").find(html)
        if (m != null) {
            cid = m.groupValues[1]
            cidAt = now
            return cid
        }
        return if (cur.isNotEmpty()) cur else FALLBACK_CID
    }

    private fun resolveDirect(id: String): StreamInfo? {
        try {
            val c = clientId()
            val ref = mapOf("Referer" to "https://soundcloud.com/", "Accept" to "application/json")
            val encodedId = URLEncoder.encode(id, "UTF-8")
            val json = httpGet("https://api-v2.soundcloud.com/tracks/$encodedId?client_id=$c", ref) ?: return null
            val tr = JSONObject(json).optJSONObject("media")?.optJSONArray("transcodings") ?: return null
            val items = ArrayList<JSONObject>()
            for (i in 0 until tr.length()) {
                val o = tr.optJSONObject(i) ?: continue
                items.add(o)
            }
            val want96 = Repo.audioQuality == "96"
            items.sortBy { o ->
                val proto = o.optJSONObject("format")?.optString("protocol", "") ?: ""
                val preset = o.optString("preset", "")
                when {
                    proto == "hls" && preset.contains(if (want96) "aac_96" else "aac_160") -> 0
                    proto == "hls" && preset.contains("aac_160") -> 1
                    proto == "hls" && preset.contains("aac_96") -> 2
                    proto == "hls" -> 3
                    proto == "progressive" -> 4
                    else -> 5
                }
            }
            var preview: StreamInfo? = null
            for (o in items) {
                val proto = o.optJSONObject("format")?.optString("protocol", "") ?: ""
                if (proto != "hls" && proto != "progressive") continue
                val u = o.optString("url", "")
                if (u.isEmpty()) continue
                val sep = if (u.contains("?")) "&" else "?"
                val body = httpGet(u + sep + "client_id=" + c, ref) ?: continue
                val murl = try {
                    JSONObject(body).optString("url", "")
                } catch (e: Exception) {
                    ""
                }
                if (murl.isEmpty()) continue
                val kind = if (proto == "hls") "hls" else "progressive"
                val isPreview = murl.contains("cf-preview-media")
                if (kind == "hls") {
                    if (!isDrm(murl, kind)) return StreamInfo(murl, kind)
                } else {
                    if (!isPreview) return StreamInfo(murl, kind)
                    if (preview == null) preview = StreamInfo(murl, kind)
                }
            }
            return preview
        } catch (e: Exception) {
            return null
        }
    }
}
