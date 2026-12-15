package com.brokenmusic.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.KeyEvent
import android.widget.RemoteViews
import androidx.media3.session.MediaButtonReceiver

/** Виджет 4×1: текущий трек + prev / play-pause / next (через MediaButtonReceiver). */
class BmWidget : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) updateWidget(context, appWidgetManager, id)
    }

    companion object {
        fun updateAll(context: Context) {
            try {
                val mgr = AppWidgetManager.getInstance(context) ?: return
                val ids = mgr.getAppWidgetIds(ComponentName(context, BmWidget::class.java))
                for (id in ids) updateWidget(context, mgr, id)
            } catch (e: Exception) {
            }
        }

        private fun mediaButtonIntent(context: Context, keyCode: Int): PendingIntent {
            // Media3 MediaButtonReceiver ждёт ACTION_MEDIA_BUTTON с одиночным KeyEvent в extras
            val i = Intent(context, MediaButtonReceiver::class.java)
            i.action = Intent.ACTION_MEDIA_BUTTON
            i.putExtra(Intent.EXTRA_KEY_EVENT, KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
            return PendingIntent.getBroadcast(
                context, keyCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun updateWidget(context: Context, mgr: AppWidgetManager, id: Int) {
            try {
                val t = Playback.current
                val rv = RemoteViews(context.packageName, R.layout.widget_bm)
                rv.setTextViewText(R.id.wTitle, t?.title?.ifEmpty { "Без названия" } ?: "Broken Music")
                rv.setTextViewText(
                    R.id.wArtist,
                    t?.artist?.ifEmpty { "Broken Music" } ?: "Нажми, чтобы открыть"
                )
                val playing = Playback.svc?.player?.playWhenReady == true
                rv.setImageViewResource(R.id.wPlay, if (playing) R.drawable.ic_pause else R.drawable.ic_play)

                rv.setOnClickPendingIntent(R.id.wPrev, mediaButtonIntent(context, KeyEvent.KEYCODE_MEDIA_PREVIOUS))
                rv.setOnClickPendingIntent(R.id.wPlay, mediaButtonIntent(context, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
                rv.setOnClickPendingIntent(R.id.wNext, mediaButtonIntent(context, KeyEvent.KEYCODE_MEDIA_NEXT))
                val open = PendingIntent.getActivity(
                    context,
                    0,
                    Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                rv.setOnClickPendingIntent(R.id.wRoot, open)
                mgr.updateAppWidget(id, rv)
            } catch (e: Exception) {
            }
        }
    }
}
