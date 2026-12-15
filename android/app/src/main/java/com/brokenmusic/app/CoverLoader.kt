package com.brokenmusic.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Простая загрузка обложек: память + фоновый пул + проверка актуальности через tag. */
object CoverLoader {
    private val cache = object : LruCache<String, Bitmap>(96 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }
    private val pool = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())

    fun load(url: String, img: ImageView, fallback: TextView?) {
        if (url.isEmpty()) {
            img.tag = ""
            img.setImageDrawable(null)
            img.visibility = View.GONE
            fallback?.visibility = View.VISIBLE
            return
        }
        img.tag = url
        val cached = cache.get(url)
        if (cached != null) {
            img.setImageBitmap(cached)
            img.visibility = View.VISIBLE
            fallback?.visibility = View.GONE
            return
        }
        img.setImageDrawable(null)
        img.visibility = View.GONE
        fallback?.visibility = View.VISIBLE
        pool.execute {
            var bmp: Bitmap? = null
            try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 10000
                c.readTimeout = 10000
                c.setRequestProperty("User-Agent", "Mozilla/5.0")
                c.inputStream.use { bmp = BitmapFactory.decodeStream(it) }
            } catch (e: Exception) {
                bmp = null
            }
            val b = bmp
            if (b != null) cache.put(url, b)
            main.post {
                if (b != null && img.tag == url) {
                    img.alpha = 0f
                    img.setImageBitmap(b)
                    img.visibility = View.VISIBLE
                    img.animate().alpha(1f).setDuration(220).start()
                    fallback?.visibility = View.GONE
                }
            }
        }
    }
}
