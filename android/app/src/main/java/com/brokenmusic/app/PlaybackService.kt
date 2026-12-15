package com.brokenmusic.app

import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingSimpleBasePlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * Фоновое воспроизведение: ExoPlayer (HLS + progressive), MediaSession
 * (уведомление-плеер, экран блокировки, Bluetooth-кнопки).
 */
@OptIn(markerClass = [UnstableApi::class])
class PlaybackService : MediaSessionService() {
    lateinit var player: ExoPlayer
        private set
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        Repo.init(this)
        OfflineCache.init(this)
        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()
        player = ExoPlayer.Builder(this)
            .setAudioAttributes(attrs, true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setHandleAudioBecomingNoisy(true)
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) Playback.next(true)
                Playback.notifyUi()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                Playback.notifyUi()
                BmWidget.updateAll(this@PlaybackService)
            }

            override fun onPlayerError(error: PlaybackException) {
                Playback.onError(error.errorCodeName)
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                Playback.notifyUi()
                BmWidget.updateAll(this@PlaybackService)
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                AudioFx.attach(audioSessionId)
            }
        })

        // Очередь ведёт приложение (URL потока добывается на трек), поэтому
        // next/prev с уведомления и экрана блокировки перехватываем и отдаём в Playback.
        val forwardingPlayer = object : ForwardingSimpleBasePlayer(player) {
            override fun getState(): SimpleBasePlayer.State {
                val st = super.getState()
                if (Repo.queue.size > 1) {
                    val cmds = st.availableCommands.buildUpon()
                        .add(Player.COMMAND_SEEK_TO_NEXT)
                        .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                        .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                        .build()
                    return st.buildUpon().setAvailableCommands(cmds).build()
                }
                return st
            }

            override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
                if (seekCommand == Player.COMMAND_SEEK_TO_NEXT || seekCommand == Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM) {
                    Playback.next(false)
                    return Futures.immediateFuture(null)
                }
                if (seekCommand == Player.COMMAND_SEEK_TO_PREVIOUS || seekCommand == Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                    Playback.prev()
                    return Futures.immediateFuture(null)
                }
                return super.handleSeek(mediaItemIndex, positionMs, seekCommand)
            }
        }

        val provider = DefaultMediaNotificationProvider.Builder(this)
            .setChannelId("bm_playback")
            .setChannelName(R.string.notif_channel)
            .build()
        setMediaNotificationProvider(provider)

        session = MediaSession.Builder(this, forwardingPlayer).build()
        Playback.attach(this)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = player
        if (!p.playWhenReady || p.mediaItemCount == 0 || p.playbackState == Player.STATE_ENDED) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        Playback.detach(this)
        AudioFx.release()
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }
}
