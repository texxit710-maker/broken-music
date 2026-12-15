package com.brokenmusic.app

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Офлайн-кэш любимых треков: скачивает поток (progressive или HLS: init + сегменты)
 * в filesDir/offline/<id>.<ext>. При воспроизведении Playback сначала берёт локальный файл.
 */
object OfflineCache {
    private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
    private val EXTENSIONS = listOf("mp3", "m4a", "mp4")
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    private var dir: File? = null
    private val ready = ConcurrentHashMap<String, Boolean>()
    private val busy = ConcurrentHashMap<String, Boolean>()

    @Volatile
    var running: Boolean = false
        private set

    @Volatile
    var currentTitle: String = ""
        private set

    fun init(ctx: Context) {
        if (dir != null) return
        val d = File(ctx.applicationContext.filesDir, "offline")
        d.mkdirs()
        dir = d
        try {
            d.listFiles()?.forEach { f ->
                if (f.name.endsWith(".part")) {
                    f.delete()
                } else if (f.length() > 2000) {
                    ready[f.nameWithoutExtension] = true
                }
            }
        } catch (e: Exception) {
        }
    }

    fun addListener(l: () -> Unit) {
        listeners.add(l)
    }

    fun removeListener(l: () -> Unit) {
        listeners.remove(l)
    }

    private fun notifyChanged() {
        main.post { listeners.forEach { it() } }
    }

    private fun fileFor(id: String): File? {
        val d = dir ?: return null
        for (ext in EXTENSIONS) {
            val f = File(d, "$id.$ext")
            if (f.exists() && f.length() > 2000) return f
        }
        return null
    }

    fun isCached(id: String): Boolean = ready.containsKey(id) && fileFor(id) != null

    /** Локальный файл трека (для воспроизведения без сети) или null. */
    fun localFile(id: String): File? = fileFor(id)

    fun isBusy(id: String): Boolean = busy.containsKey(id)

    fun mimeFor(file: File): String = when (file.extension.lowercase()) {
        "mp3" -> "audio/mpeg"
        "m4a", "mp4" -> "audio/mp4"
        else -> "audio/mpeg"
    }

    fun cachedCount(ids: Collection<String>): Int = ids.count { isCached(it) }

    private val pending = java.util.concurrent.ConcurrentLinkedQueue<String>()
    private val pendingTracks = ConcurrentHashMap<String, Track>()

    /** Поставить треки в очередь на скачивание (фоновый воркер, по одному). */
    fun enqueue(tracks: List<Track>) {
        var added = false
        for (t in tracks) {
            if (t.id.isEmpty() || t.id in Repo.hiddenIds) continue
            if (isCached(t.id) || busy.containsKey(t.id)) continue
            if (pendingTracks.putIfAbsent(t.id, t) == null) {
                pending.add(t.id)
                added = true
            }
        }
        if (added && !running) startWorker()
    }

    private fun startWorker() {
        running = true
        notifyChanged()
        io.execute {
            try {
                while (true) {
                    val id = pending.poll() ?: break
                    val t = pendingTracks.remove(id) ?: continue
                    if (isCached(id)) continue
                    busy[id] = true
                    currentTitle = t.title
                    notifyChanged()
                    val ok = try {
                        downloadTrack(t)
                    } catch (e: Exception) {
                        false
                    }
                    busy.remove(id)
                    if (ok) ready[id] = true
                    notifyChanged()
                }
            } finally {
                running = false
                currentTitle = ""
                notifyChanged()
            }
        }
    }

    fun cacheAll(tracks: List<Track>) = enqueue(tracks)

    fun cacheOne(track: Track) = enqueue(listOf(track))

    /** Занятость диска офлайн-кэшем. */
    fun totalBytes(): Long {
        val d = dir ?: return 0L
        var sum = 0L
        try {
            d.listFiles()?.forEach { if (it.isFile) sum += it.length() }
        } catch (e: Exception) {
        }
        return sum
    }

    /** Удалить весь офлайн-кэш. */
    fun clearAll() {
        val d = dir ?: return
        pending.clear()
        pendingTracks.clear()
        try {
            d.listFiles()?.forEach {
                try {
                    it.delete()
                } catch (e: Exception) {
                }
            }
        } catch (e: Exception) {
        }
        ready.clear()
        notifyChanged()
    }

    private fun downloadTrack(t: Track): Boolean {
        val d = dir ?: return false
        val info = StreamResolver.resolve(t.id) ?: return false
        val tmp = File(d, t.id + ".part")
        try {
            if (info.kind != "hls" && !info.url.contains(".m3u8")) {
                // progressive: один файл
                if (!saveUrl(info.url, tmp)) return false
                if (tmp.length() < 2000) {
                    tmp.delete()
                    return false
                }
                val ext = if (info.url.contains(".m4a") || info.url.contains(".mp4") || info.url.contains("audio/mp4")) "m4a" else "mp3"
                return finish(tmp, t.id, ext)
            }
            // HLS: init (если есть) + все сегменты подряд
            val m3u8 = httpGet(info.url) ?: return false
            if (m3u8.contains("streamingkeydelivery") || m3u8.contains("SAMPLE-AES")) return false
            var initUrl: String? = null
            val segs = ArrayList<String>()
            val uriRe = Regex("URI=\"([^\"]+)\"")
            for (raw in m3u8.lineSequence()) {
                val l = raw.trim()
                if (l.startsWith("#EXT-X-MAP:")) {
                    initUrl = uriRe.find(l)?.groupValues?.get(1)
                } else if (l.isNotEmpty() && !l.startsWith("#")) {
                    segs.add(l)
                }
            }
            if (segs.isEmpty()) return false
            val isFmp4 = initUrl != null || segs[0].contains(".m4s") || segs[0].contains(".mp4")
            var ok = true
            FileOutputStream(tmp).use { out ->
                if (initUrl != null) {
                    if (!appendUrl(resolve(info.url, initUrl), out)) {
                        ok = false
                        return@use
                    }
                }
                for (s in segs) {
                    if (!appendUrl(resolve(info.url, s), out)) {
                        ok = false
                        break
                    }
                }
            }
            if (!ok || tmp.length() < 2000) {
                tmp.delete()
                return false
            }
            return finish(tmp, t.id, if (isFmp4) "mp4" else "mp3")
        } catch (e: Exception) {
            tmp.delete()
            return false
        }
    }

    private fun finish(tmp: File, id: String, ext: String): Boolean {
        val d = dir ?: return false
        for (e in EXTENSIONS) {
            val old = File(d, "$id.$e")
            if (old.exists()) old.delete()
        }
        val dst = File(d, "$id.$ext")
        val ok = tmp.renameTo(dst)
        if (!ok) {
            tmp.delete()
            return false
        }
        return dst.length() > 2000
    }

    private fun resolve(base: String, u: String): String {
        if (u.startsWith("http://") || u.startsWith("https://")) return u
        return try {
            URL(URL(base), u).toString()
        } catch (e: Exception) {
            u
        }
    }

    private fun open(url: String): HttpURLConnection? {
        return try {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = 15000
            c.readTimeout = 25000
            c.setRequestProperty("User-Agent", UA)
            c.setRequestProperty("Accept", "*/*")
            c.instanceFollowRedirects = true
            if (c.responseCode in 200..299) c else {
                c.disconnect(); null
            }
        } catch (e: Exception) {
            null
        }
    }

    private fun httpGet(url: String): String? {
        val c = open(url) ?: return null
        try {
            return c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            return null
        } finally {
            try {
                c.disconnect()
            } catch (e: Exception) {
            }
        }
    }

    private fun appendUrl(url: String, out: OutputStream): Boolean {
        val c = open(url) ?: return false
        try {
            c.inputStream.use { input ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    out.write(buf, 0, n)
                }
            }
            return true
        } catch (e: Exception) {
            return false
        } finally {
            try {
                c.disconnect()
            } catch (e: Exception) {
            }
        }
    }

    private fun saveUrl(url: String, dst: File): Boolean {
        val c = open(url) ?: return false
        try {
            FileOutputStream(dst).use { out ->
                c.inputStream.use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                    }
                }
            }
            return true
        } catch (e: Exception) {
            return false
        } finally {
            try {
                c.disconnect()
            } catch (e: Exception) {
            }
        }
    }
}
