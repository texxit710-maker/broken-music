package com.brokenmusic.app

import org.json.JSONArray
import org.json.JSONObject

data class Track(
    val id: String,
    val title: String = "",
    val artist: String = "",
    val album: String = "",
    val durationMs: Long = 0,
    val cover: String = "",
    val permalink: String = "",
    val streamable: Boolean = true
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("title", title)
        .put("artist", artist)
        .put("album", album)
        .put("duration_ms", durationMs)
        .put("cover", cover)
        .put("permalink", permalink)
        .put("streamable", streamable)

    companion object {
        fun fromJson(o: JSONObject): Track = Track(
            id = o.opt("id")?.toString() ?: "",
            title = o.optString("title", ""),
            artist = o.optString("artist", ""),
            album = o.optString("album", ""),
            durationMs = o.optLong("duration_ms", 0L),
            cover = o.optString("cover", ""),
            permalink = o.optString("permalink", ""),
            streamable = o.optBoolean("streamable", true)
        )
    }
}

data class PlPlaylist(
    val id: String,
    var title: String,
    val tracks: MutableList<Track> = mutableListOf()
) {
    fun toJson(): JSONObject {
        val arr = JSONArray()
        tracks.forEach { arr.put(it.toJson()) }
        return JSONObject().put("id", id).put("title", title).put("tracks", arr)
    }

    companion object {
        fun fromJson(o: JSONObject): PlPlaylist {
            val pl = PlPlaylist(
                id = o.opt("id")?.toString() ?: ("pl" + System.currentTimeMillis().toString(36)),
                title = o.optString("title", "Плейлист")
            )
            pl.tracks.addAll(parseTracks(o.optJSONArray("tracks")))
            return pl
        }
    }
}

data class ScPlaylist(
    val id: String,
    val title: String,
    val cover: String,
    val user: String,
    val trackCount: Int
)

data class StreamInfo(val url: String, val kind: String)

fun parseTracks(arr: JSONArray?): MutableList<Track> {
    val out = mutableListOf<Track>()
    if (arr == null) return out
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val t = Track.fromJson(o)
        if (t.id.isNotEmpty()) out.add(t)
    }
    return out
}

fun parseScPlaylists(arr: JSONArray?): MutableList<ScPlaylist> {
    val out = mutableListOf<ScPlaylist>()
    if (arr == null) return out
    for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val id = o.opt("id")?.toString() ?: continue
        out.add(
            ScPlaylist(
                id = id,
                title = o.optString("title", "Плейлист"),
                cover = o.optString("cover", ""),
                user = o.optString("user", ""),
                trackCount = o.optInt("track_count", 0)
            )
        )
    }
    return out
}

fun fmtTime(sec: Long): String {
    val s = if (sec < 0) 0 else sec
    val m = s / 60
    val r = s % 60
    return m.toString() + ":" + (if (r < 10) "0" else "") + r
}

fun pluralTracks(n: Int): String {
    val m10 = n % 10
    val m100 = n % 100
    return when {
        m10 == 1 && m100 != 11 -> "$n трек"
        m10 in 2..4 && m100 !in 12..14 -> "$n трека"
        else -> "$n треков"
    }
}
