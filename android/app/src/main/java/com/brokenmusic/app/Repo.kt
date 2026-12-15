package com.brokenmusic.app

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/** Общее состояние приложения: аккаунт, библиотека (лайки/плейлисты), чарты, очередь. */
object Repo {
    private var prefs: SharedPreferences? = null
    private val main = Handler(Looper.getMainLooper())

    var token: String = ""
    var userName: String = ""
    var userEmail: String = ""

    val likes = mutableListOf<Track>()
    val playlists = mutableListOf<PlPlaylist>()
    val likedIds = mutableSetOf<String>()
    val charts = mutableListOf<Track>()

    /** Скрытые треки («не показывать»): не попадаются в списках, поиске и рекомендациях. */
    val hiddenIds = mutableSetOf<String>()

    /** История для рекомендаций: недавно прослушанное и последний поисковый запрос. */
    val recentPlayed = mutableListOf<Track>()
    var lastQuery: String = ""
    var lastQueryTop: Track? = null

    /** История поисковых запросов (подсказки в поиске). */
    val searchHistory = mutableListOf<String>()

    /** Настройки звука. */
    var audioQuality: String = "auto" // auto | 160 | 96
    var eqEnabled: Boolean = false
    var eqBands: IntArray = IntArray(0)

    /** Очередь воспроизведения и текущий индекс. */
    val queue = mutableListOf<Track>()
    var qi: Int = -1
    var shuffle: Boolean = false
    var repeat: Int = 0 // 0 выкл, 1 все, 2 один

    var syncError: String? = null

    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val saveHandler = Handler(Looper.getMainLooper())
    private var saveRunnable: Runnable? = null

    fun init(ctx: Context) {
        if (prefs != null) return
        val p = ctx.applicationContext.getSharedPreferences("bm", Context.MODE_PRIVATE)
        prefs = p
        token = p.getString("token", "") ?: ""
        userName = p.getString("uname", "") ?: ""
        userEmail = p.getString("uemail", "") ?: ""
        try {
            val lj = p.getString("cache_likes", "")
            if (!lj.isNullOrEmpty()) {
                parseTracks(JSONArray(lj)).forEach {
                    likes.add(it)
                    likedIds.add(it.id)
                }
            }
            val pj = p.getString("cache_playlists", "")
            if (!pj.isNullOrEmpty()) {
                val arr = JSONArray(pj)
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    playlists.add(PlPlaylist.fromJson(o))
                }
            }
            val hj = p.getString("hidden_ids", "")
            if (!hj.isNullOrEmpty()) {
                val ha = JSONArray(hj)
                for (i in 0 until ha.length()) hiddenIds.add(ha.optString(i))
            }
            val rp = p.getString("recent_played", "")
            if (!rp.isNullOrEmpty()) recentPlayed.addAll(parseTracks(JSONArray(rp)))
            lastQuery = p.getString("last_query", "") ?: ""
            val lqt = p.getString("last_query_top", "")
            if (!lqt.isNullOrEmpty()) {
                try {
                    lastQueryTop = Track.fromJson(JSONObject(lqt))
                } catch (e: Exception) {
                }
            }
            val sh = p.getString("search_history", "")
            if (!sh.isNullOrEmpty()) {
                val a = JSONArray(sh)
                for (i in 0 until a.length()) {
                    val s = a.optString(i)
                    if (s.isNotEmpty()) searchHistory.add(s)
                }
            }
            audioQuality = p.getString("audio_quality", "auto") ?: "auto"
            eqEnabled = p.getBoolean("eq_enabled", false)
            val eb = p.getString("eq_bands", "")
            if (!eb.isNullOrEmpty()) {
                eqBands = eb.split(",").mapNotNull { it.trim().toIntOrNull() }.toIntArray()
            }
        } catch (e: Exception) {
        }
    }

    fun setQuality(q: String) {
        audioQuality = q
        prefs?.edit()?.putString("audio_quality", q)?.apply()
        notifyChanged()
    }

    fun updateEqEnabled(on: Boolean) {
        eqEnabled = on
        prefs?.edit()?.putBoolean("eq_enabled", on)?.apply()
    }

    fun updateEqBands(arr: IntArray) {
        eqBands = arr
        prefs?.edit()?.putString("eq_bands", arr.joinToString(","))?.apply()
    }

    fun clearSearchHistory() {
        searchHistory.clear()
        prefs?.edit()?.putString("search_history", "[]")?.apply()
        notifyChanged()
    }

    private fun saveHidden() {
        val a = JSONArray()
        hiddenIds.forEach { a.put(it) }
        prefs?.edit()?.putString("hidden_ids", a.toString())?.apply()
    }

    /** Больше не показывать трек в списках, поиске и рекомендациях. */
    fun hideTrack(id: String) {
        if (id.isEmpty()) return
        hiddenIds.add(id)
        saveHidden()
        notifyChanged()
    }

    fun clearHidden() {
        hiddenIds.clear()
        saveHidden()
        notifyChanged()
    }

    fun addRecentPlayed(t: Track) {
        if (t.id.isEmpty()) return
        recentPlayed.removeAll { it.id == t.id }
        recentPlayed.add(0, t)
        while (recentPlayed.size > 10) recentPlayed.removeAt(recentPlayed.size - 1)
        val a = JSONArray()
        recentPlayed.forEach { a.put(it.toJson()) }
        prefs?.edit()?.putString("recent_played", a.toString())?.apply()
    }

    fun setLastSearch(q: String, top: Track?) {
        lastQuery = q
        lastQueryTop = top
        val qq = q.trim()
        if (qq.length >= 2) {
            searchHistory.removeAll { it.equals(qq, ignoreCase = true) }
            searchHistory.add(0, qq)
            while (searchHistory.size > 12) searchHistory.removeAt(searchHistory.size - 1)
        }
        val ha = JSONArray()
        searchHistory.forEach { ha.put(it) }
        prefs?.edit()
            ?.putString("last_query", q)
            ?.putString("last_query_top", top?.toJson()?.toString() ?: "")
            ?.putString("search_history", ha.toString())
            ?.apply()
    }

    fun register(email: String, password: String, onDone: (Boolean, String) -> Unit) {
        Thread {
            val r = Api.register(email, password)
            main.post {
                if (r.ok) {
                    token = r.json.optString("token", "")
                    prefs?.edit()?.putString("token", token)?.apply()
                    loadMe { ok -> onDone(ok, if (ok) "" else "Не удалось загрузить профиль") }
                } else {
                    onDone(false, r.error.ifEmpty { "Не удалось зарегистрироваться" })
                }
            }
        }.start()
    }

    val loggedIn: Boolean get() = token.isNotEmpty()

    val currentTrack: Track?
        get() = if (qi in queue.indices) queue[qi] else null

    fun addListener(l: () -> Unit) {
        listeners.add(l)
    }

    fun removeListener(l: () -> Unit) {
        listeners.remove(l)
    }

    fun notifyChanged() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            listeners.forEach { it() }
        } else {
            main.post { listeners.forEach { it() } }
        }
    }

    private fun saveCache() {
        val p = prefs ?: return
        p.edit()
            .putString("token", token)
            .putString("uname", userName)
            .putString("uemail", userEmail)
            .putString("cache_likes", likesJson().toString())
            .putString("cache_playlists", playlistsJson().toString())
            .apply()
    }

    fun likesJson(): JSONArray {
        val a = JSONArray()
        likes.forEach { a.put(it.toJson()) }
        return a
    }

    fun playlistsJson(): JSONArray {
        val a = JSONArray()
        playlists.forEach { a.put(it.toJson()) }
        return a
    }

    private fun saveLibNow() {
        val t = token
        if (t.isEmpty()) return
        val lj = likesJson()
        val pj = playlistsJson()
        Thread {
            val r = Api.saveLibrary(t, lj, pj)
            if (!r.ok) {
                syncError = r.error.ifEmpty { "не сохранилось" }
                notifyChanged()
            }
        }.start()
    }

    /** Сохранить библиотеку: локальный кэш сразу, на сервер — с задержкой 600 мс. */
    fun scheduleSaveLib() {
        saveCache()
        if (!loggedIn) return
        saveRunnable?.let { saveHandler.removeCallbacks(it) }
        val r = Runnable { saveLibNow() }
        saveRunnable = r
        saveHandler.postDelayed(r, 600)
    }

    fun clearAccount() {
        token = ""
        userName = ""
        userEmail = ""
        likes.clear()
        likedIds.clear()
        playlists.clear()
        saveCache()
        notifyChanged()
    }

    fun loadMe(onDone: ((Boolean) -> Unit)? = null) {
        val t = token
        if (t.isEmpty()) {
            onDone?.invoke(false)
            return
        }
        Thread {
            val r = Api.me(t)
            main.post {
                if (token != t) {
                    onDone?.invoke(false)
                    return@post
                }
                if (r.status == 401 || !r.ok) {
                    clearAccount()
                    onDone?.invoke(false)
                    return@post
                }
                val u = r.json.optJSONObject("user")
                userEmail = u?.optString("email", "") ?: ""
                userName = u?.optString("name", "") ?: ""
                if (userName.isEmpty()) userName = userEmail.substringBefore("@")
                val lib = r.json.optJSONObject("library")
                likes.clear()
                likedIds.clear()
                parseTracks(lib?.optJSONArray("likes")).forEach {
                    likes.add(it)
                    likedIds.add(it.id)
                }
                playlists.clear()
                val pa = lib?.optJSONArray("playlists")
                if (pa != null) {
                    for (i in 0 until pa.length()) {
                        val o = pa.optJSONObject(i) ?: continue
                        playlists.add(PlPlaylist.fromJson(o))
                    }
                }
                saveCache()
                notifyChanged()
                onDone?.invoke(true)
            }
        }.start()
    }

    fun login(email: String, password: String, onDone: (Boolean, String) -> Unit) {
        Thread {
            val r = Api.login(email, password)
            main.post {
                if (r.ok) {
                    token = r.json.optString("token", "")
                    prefs?.edit()?.putString("token", token)?.apply()
                    loadMe { ok ->
                        onDone(ok, if (ok) "" else "Не удалось загрузить профиль")
                    }
                } else {
                    onDone(false, r.error.ifEmpty { "Не удалось войти" })
                }
            }
        }.start()
    }

    fun logout(onDone: () -> Unit) {
        val t = token
        clearAccount()
        onDone()
        if (t.isNotEmpty()) {
            Thread { Api.logout(t) }.start()
        }
    }

    /** @return false, если пользователь не вошёл в аккаунт. */
    fun toggleLike(t: Track): Boolean {
        if (!loggedIn) return false
        if (likedIds.contains(t.id)) {
            likedIds.remove(t.id)
            likes.removeAll { it.id == t.id }
        } else {
            likedIds.add(t.id)
            likes.add(0, t)
        }
        scheduleSaveLib()
        notifyChanged()
        return true
    }

    /** @return текст ошибки или null при успехе. */
    fun addToPlaylist(idx: Int, t: Track): String? {
        if (!loggedIn) return "Войдите в аккаунт"
        val pl = playlists.getOrNull(idx) ?: return "Плейлист не найден"
        if (pl.tracks.any { it.id == t.id }) return "Уже в этом плейлисте"
        pl.tracks.add(t)
        scheduleSaveLib()
        notifyChanged()
        return null
    }

    fun createPlaylist(name: String, addTrack: Track?): PlPlaylist? {
        if (!loggedIn) return null
        val n = name.trim().take(80)
        if (n.isEmpty()) return null
        val pl = PlPlaylist("pl" + System.currentTimeMillis().toString(36), n)
        if (addTrack != null) pl.tracks.add(addTrack)
        playlists.add(pl)
        scheduleSaveLib()
        notifyChanged()
        return pl
    }

    fun deletePlaylist(idx: Int) {
        if (idx in playlists.indices) {
            playlists.removeAt(idx)
            scheduleSaveLib()
            notifyChanged()
        }
    }

    fun removeFromPlaylist(idx: Int, trackId: String) {
        val pl = playlists.getOrNull(idx) ?: return
        val removed = pl.tracks.removeAll { it.id == trackId }
        if (removed) {
            scheduleSaveLib()
            notifyChanged()
        }
    }
}
