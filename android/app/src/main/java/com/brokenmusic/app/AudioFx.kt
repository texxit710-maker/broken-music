package com.brokenmusic.app

import android.media.audiofx.Equalizer
import android.util.Log

/** Р Р°Р±РѕС‡РёР№ СЌРєРІР°Р»Р°Р№Р·РµСЂ РЅР° Р°СѓРґРёРѕСЃРµСЃСЃРёРё ExoPlayer (android.media.audiofx.Equalizer). */
object AudioFx {
    private const val TAG = "BMAudioFx"
    private var eq: Equalizer? = null
    private var session = 0

    fun attach(audioSessionId: Int) {
        if (audioSessionId == 0) return
        if (eq != null && session == audioSessionId) return
        release()
        session = audioSessionId
        try {
            val e = Equalizer(0, audioSessionId)
            eq = e
            e.enabled = Repo.eqEnabled
            applySaved()
            Log.i(TAG, "attached to session $audioSessionId, bands=${e.numberOfBands}")
        } catch (e: Exception) {
            Log.w(TAG, "Equalizer init failed: $e")
            eq = null
        }
    }

    fun ensure(audioSessionId: Int): Equalizer? {
        if (eq == null && audioSessionId != 0) attach(audioSessionId)
        return eq
    }

    fun get(): Equalizer? = eq

    fun release() {
        try {
            eq?.release()
        } catch (e: Exception) {
        }
        eq = null
        session = 0
    }

    fun setEnabled(on: Boolean) {
        Repo.updateEqEnabled(on)
        try {
            eq?.enabled = on
        } catch (e: Exception) {
        }
    }

    fun applySaved() {
        val e = eq ?: return
        try {
            val n = e.numberOfBands.toInt()
            val r = e.bandLevelRange
            val min = r[0].toInt()
            val max = r[1].toInt()
            val saved = Repo.eqBands
            if (saved.size == n) {
                for (i in 0 until n) {
                    val v = saved[i].coerceIn(min, max)
                    e.setBandLevel(i.toShort(), v.toShort())
                }
            } else {
                try {
                    e.usePreset(0)
                } catch (ex: Exception) {
                    for (i in 0 until n) e.setBandLevel(i.toShort(), 0.coerceIn(min, max).toShort())
                }
                saveCurrent()
            }
        } catch (ex: Exception) {
            Log.w(TAG, "apply failed: $ex")
        }
    }

    fun saveCurrent() {
        val e = eq ?: return
        try {
            val n = e.numberOfBands.toInt()
            val arr = IntArray(n)
            for (i in 0 until n) arr[i] = e.getBandLevel(i.toShort()).toInt()
            Repo.updateEqBands(arr)
        } catch (ex: Exception) {
        }
    }
}
