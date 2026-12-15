package com.brokenmusic.app

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.random.Random

/** Логика очереди и воспроизведения. Сервис даёт ExoPlayer, UI — слушает изменения. */
object Playback {
    private const val TAG = "BMPlayback"
    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    @Volatile
    var svc: PlaybackService? = null
        private set

    private var pending = false
    private var gen = 0
    var toastFn: ((String) -> Unit)? = null

    /** Таймер сна «после текущего трека». */
    @Volatile
    var stopAtEnd: Boolean = false

    val current: Track? get() = Repo.currentTrack
    val wantsPlay: Boolean get() = svc?.player?.playWhenReady == true
    val isBuffering: Boolean get() = svc?.player?.playbackState == Player.STATE_BUFFERING

    fun attach(s: PlaybackService) {
        svc = s
        notifyUi()
        if (pending) {
            pending = false
            if (Repo.qi >= 0) playCurrent()
        }
    }

    fun detach(s: PlaybackService) {
        if (svc === s) svc = null
    }

    fun addListener(l: () -> Unit) {
        listeners.add(l)
    }

    fun removeListener(l: () -> Unit) {
        listeners.remove(l)
    }

    fun notifyUi() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            listeners.forEach { it() }
        } else {
            main.post { listeners.forEach { it() } }
        }
    }

    fun toast(msg: String) {
        main.post { toastFn?.invoke(msg) }
    }

    fun position(): Long {
        val p = svc?.player ?: return 0L
        if (p.playbackState == Player.STATE_IDLE) return 0L
        return p.currentPosition.coerceAtLeast(0L)
    }

    fun duration(): Long {
        val d = svc?.player?.duration ?: 0L
        if (d > 0 && d != C.TIME_UNSET) return d
        return current?.durationMs ?: 0L
    }

    fun playAt(list: List<Track>, idx: Int) {
        if (list.isEmpty()) return
        Repo.queue.clear()
        Repo.queue.addAll(list)
        Repo.qi = idx.coerceIn(0, list.size - 1)
        playCurrent()
    }

    fun playCurrent() {
        val s = svc
        if (s == null) {
            pending = true
            notifyUi()
            return
        }
        val t = current ?: return
        val myGen = ++gen
        Repo.addRecentPlayed(t)
        notifyUi()

        // офлайн-кэш: трек уже скачан — играем локальный файл без сети
        val local = OfflineCache.localFile(t.id)
        if (local != null) {
            try {
                Log.i(TAG, "play local: " + local.name)
                val item = MediaItem.Builder()
                    .setMediaId(t.id)
                    .setUri(Uri.fromFile(local))
                    .setMimeType(OfflineCache.mimeFor(local))
                    .setMediaMetadata(metadataFor(t))
                    .build()
                val p = s.player
                p.setMediaItem(item)
                p.prepare()
                p.play()
                val nextTrack = Repo.queue.getOrNull(Repo.qi + 1)
                if (nextTrack != null && OfflineCache.localFile(nextTrack.id) == null) StreamResolver.prefetch(nextTrack.id)
                return
            } catch (e: Exception) {
                Log.e(TAG, "local play error", e)
            }
        }

        Thread {
            val info = StreamResolver.resolve(t.id)
            // заранее готовим ссылку на следующий трек — тогда переход/догрузка мгновенные
            val nextTrack = Repo.queue.getOrNull(Repo.qi + 1)
            if (nextTrack != null) StreamResolver.prefetch(nextTrack.id)
            main.post {
                if (myGen != gen) return@post
                if (current?.id != t.id) return@post
                if (info == null || info.url.isEmpty()) {
                    toast("Не удалось включить трек")
                    return@post
                }
                val url = info.url
                val kind = info.kind
                try {
                    val item = MediaItem.Builder()
                        .setMediaId(t.id)
                        .setUri(url)
                        .setMimeType(if (kind == "hls") MimeTypes.APPLICATION_M3U8 else MimeTypes.AUDIO_MPEG)
                        .setMediaMetadata(metadataFor(t))
                        .build()
                    val p = s.player
                    p.setMediaItem(item)
                    p.prepare()
                    p.play()
                } catch (e: Exception) {
                    Log.e(TAG, "play error", e)
                    toast("Ошибка воспроизведения")
                }
            }
        }.start()
    }

    private fun metadataFor(t: Track): MediaMetadata {
        val mdBuilder = MediaMetadata.Builder()
            .setTitle(if (t.title.isEmpty()) "Без названия" else t.title)
            .setArtist(t.artist)
            .setAlbumTitle(t.album)
        if (t.cover.isNotEmpty()) mdBuilder.setArtworkUri(Uri.parse(t.cover))
        return mdBuilder.build()
    }

    fun toggle() {
        val s = svc
        if (s == null) {
            if (Repo.qi >= 0) pending = true
            return
        }
        val p = s.player
        if (p.mediaItemCount == 0) {
            if (Repo.qi >= 0) playCurrent()
            return
        }
        when {
            p.playbackState == Player.STATE_ENDED -> {
                p.seekTo(0)
                p.play()
            }
            p.playWhenReady -> p.pause()
            else -> p.play()
        }
    }

    fun next(auto: Boolean = false) {
        val q = Repo.queue
        if (q.isEmpty()) return
        if (auto && stopAtEnd) {
            stopAtEnd = false
            gen++
            svc?.player?.pause()
            toast("Таймер сна: стоп")
            notifyUi()
            return
        }
        if (auto && Repo.repeat == 2) {
            playCurrent()
            return
        }
        if (Repo.shuffle && q.size > 1) {
            var n = Repo.qi
            while (n == Repo.qi) n = Random.nextInt(q.size)
            Repo.qi = n
            playCurrent()
            return
        }
        if (Repo.qi < q.size - 1) {
            Repo.qi += 1
            playCurrent()
            return
        }
        if (Repo.repeat == 1) {
            Repo.qi = 0
            playCurrent()
            return
        }
        // конец очереди
        gen++
        svc?.player?.pause()
        notifyUi()
    }

    fun prev() {
        val s = svc ?: return
        if (s.player.currentPosition > 3000) {
            s.player.seekTo(0)
            return
        }
        if (Repo.qi > 0) {
            Repo.qi -= 1
            playCurrent()
        } else {
            s.player.seekTo(0)
        }
    }

    fun seekTo(ms: Long) {
        svc?.player?.seekTo(ms.coerceAtLeast(0L))
    }

    /** Убрать трек из очереди (текущий не трогаем). */
    fun removeFromQueue(idx: Int): Boolean {
        if (idx !in Repo.queue.indices) return false
        if (idx == Repo.qi) return false
        Repo.queue.removeAt(idx)
        if (idx < Repo.qi) Repo.qi -= 1
        notifyUi()
        return true
    }

    /** Очистить очередь, оставив только текущий трек. */
    fun clearQueueKeepCurrent() {
        val cur = current
        Repo.queue.clear()
        if (cur != null) {
            Repo.queue.add(cur)
            Repo.qi = 0
        } else {
            Repo.qi = -1
        }
        notifyUi()
    }

    /** Поставить трек сразу после текущего. */
    fun playNext(track: Track) {
        if (Repo.queue.isEmpty() || Repo.qi < 0) {
            playAt(listOf(track), 0)
            return
        }
        val at = (Repo.qi + 1).coerceAtMost(Repo.queue.size)
        Repo.queue.add(at, track)
        StreamResolver.prefetch(track.id)
        toast("Следующим: ${track.title.ifEmpty { "Без названия" }}")
        notifyUi()
    }

    /** Добавить трек в конец очереди. */
    fun addToQueue(track: Track) {
        if (Repo.queue.isEmpty() || Repo.qi < 0) {
            playAt(listOf(track), 0)
            return
        }
        Repo.queue.add(track)
        if (Repo.queue.size == Repo.qi + 2) StreamResolver.prefetch(track.id)
        toast("В очередь: ${track.title.ifEmpty { "Без названия" }}")
        notifyUi()
    }

    fun onError(code: String) {
        Log.e(TAG, "player error: $code")
        toast("Ошибка воспроизведения")
        notifyUi()
    }

    fun setShuffle(v: Boolean) {
        Repo.shuffle = v
        notifyUi()
    }

    fun cycleRepeat() {
        Repo.repeat = (Repo.repeat + 1) % 3
        notifyUi()
    }
}
