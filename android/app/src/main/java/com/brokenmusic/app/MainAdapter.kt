package com.brokenmusic.app

import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.TextView
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.RecyclerView

/** Адаптер единого списка: герой, заголовки, треки, плейлисты, кнопки, «пусто» и т.п. */
class MainAdapter(private val cb: Callbacks) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {

    interface Callbacks {
        fun onPlayTrack(track: Track, idx: Int, src: String)
        fun onLike(track: Track)
        fun onAdd(track: Track)
        fun onTrackMenu(track: Track)
        fun onRemoveFromPl(plIdx: Int, track: Track)
        fun onOpenUserPl(idx: Int)
        fun onOpenScPl(pl: ScPlaylist)
        fun onBack()
        fun onMore()
        fun onHeroPlay(playMy: Boolean)
        fun onBtn(id: Int)
        fun onHistory(q: String)
    }

    sealed class Row {
        data class Hero(
            val title: String = "Broken Music",
            val subtitle: String = "",
            val button: String = "▶  Слушать",
            val playMy: Boolean = false
        ) : Row()
        data class Header(val title: String, val count: String = "") : Row()
        /** removeFromPl >= 0 — строка в просмотре плейлиста: «＋» превращается в «✕ убрать». */
        data class TrackRow(
            val track: Track,
            val idx: Int,
            val removeFromPl: Int = -1,
            val liked: Boolean = false,
            val cur: Boolean = false,
            val src: String = ""
        ) : Row()
        data class PlRow(val pl: PlPlaylist, val idx: Int) : Row()
        data class ScPlRow(val pl: ScPlaylist) : Row()
        data class BackRow(val title: String) : Row()
        data class MoreRow(val text: String = "Показать ещё") : Row()
        data class EmptyRow(val text: String) : Row()
        data class BtnRow(val text: String, val style: Int, val id: Int) : Row()
        data class HistRow(val text: String) : Row()
    }

    companion object {
        const val T_HERO = 0
        const val T_HEADER = 1
        const val T_TRACK = 2
        const val T_PL = 3
        const val T_SCPL = 4
        const val T_BACK = 5
        const val T_MORE = 6
        const val T_EMPTY = 7
        const val T_BTN = 8
        const val T_HIST = 9

        const val STYLE_PRIMARY = 1
        const val STYLE_GHOST = 2
        const val STYLE_DANGER = 3
    }

    class Holder(v: View) : RecyclerView.ViewHolder(v)

    private var items: List<Row> = emptyList()

    /** DiffUtil: плавные анимации добавления/удаления/перемещения строк. */
    fun setItems(new: List<Row>) {
        val old = items
        if (old === new) return
        val diff = DiffUtil.calculateDiff(object : DiffUtil.Callback() {
            override fun getOldListSize(): Int = old.size
            override fun getNewListSize(): Int = new.size

            override fun areItemsTheSame(o: Int, n: Int): Boolean {
                val a = old[o]
                val b = new[n]
                if (a::class != b::class) return false
                return when (a) {
                    is Row.TrackRow -> b is Row.TrackRow && a.track.id == b.track.id && a.removeFromPl == b.removeFromPl && a.src == b.src
                    is Row.PlRow -> b is Row.PlRow && a.pl.id == b.pl.id
                    is Row.ScPlRow -> b is Row.ScPlRow && a.pl.id == b.pl.id
                    is Row.Header -> b is Row.Header && a.title == b.title
                    is Row.HistRow -> b is Row.HistRow && a.text == b.text
                    is Row.EmptyRow -> b is Row.EmptyRow && a.text == b.text
                    is Row.BtnRow -> b is Row.BtnRow && a.id == b.id
                    is Row.Hero, is Row.BackRow, is Row.MoreRow -> true
                    else -> false
                }
            }

            override fun areContentsTheSame(o: Int, n: Int): Boolean {
                val a = old[o]
                val b = new[n]
                if (a is Row.TrackRow && b is Row.TrackRow) {
                    return a.track == b.track && a.liked == b.liked && a.cur == b.cur
                }
                return a == b
            }
        }, true)
        items = new
        diff.dispatchUpdatesTo(this)
    }

    override fun getItemCount(): Int = items.size

    override fun getItemViewType(position: Int): Int = when (items[position]) {
        is Row.Hero -> T_HERO
        is Row.Header -> T_HEADER
        is Row.TrackRow -> T_TRACK
        is Row.PlRow -> T_PL
        is Row.ScPlRow -> T_SCPL
        is Row.BackRow -> T_BACK
        is Row.MoreRow -> T_MORE
        is Row.EmptyRow -> T_EMPTY
        is Row.BtnRow -> T_BTN
        is Row.HistRow -> T_HIST
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
        val inf = LayoutInflater.from(parent.context)
        val layout = when (viewType) {
            T_HERO -> R.layout.item_hero
            T_HEADER -> R.layout.item_header
            T_TRACK -> R.layout.item_track
            T_PL -> R.layout.item_playlist
            T_SCPL -> R.layout.item_scplaylist
            T_BACK -> R.layout.item_back
            T_MORE -> R.layout.item_more
            T_EMPTY -> R.layout.item_empty
            T_HIST -> R.layout.item_history
            else -> R.layout.item_button
        }
        return Holder(inf.inflate(layout, parent, false))
    }

    override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
        val v = holder.itemView
        when (val row = items[position]) {
            is Row.Hero -> {
                v.findViewById<TextView>(R.id.heroKicker).text =
                    if (row.playMy) "ТВОЯ МУЗЫКА" else "BROKEN MUSIC"
                v.findViewById<TextView>(R.id.heroTitle).text = row.title
                v.findViewById<TextView>(R.id.heroSub).text = row.subtitle
                v.findViewById<TextView>(R.id.heroPlay).text = row.button
                v.findViewById<View>(R.id.heroPlay).setOnClickListener { cb.onHeroPlay(row.playMy) }
                v.setOnClickListener { cb.onHeroPlay(row.playMy) }
            }
            is Row.Header -> {
                v.findViewById<TextView>(R.id.headTitle).text = row.title
                val c = v.findViewById<TextView>(R.id.headCount)
                c.text = row.count
                c.visibility = if (row.count.isEmpty()) View.GONE else View.VISIBLE
            }
            is Row.TrackRow -> bindTrack(v, row)
            is Row.PlRow -> {
                val pl = row.pl
                v.findViewById<TextView>(R.id.plTitle).text = pl.title.ifEmpty { "Плейлист" }
                v.findViewById<TextView>(R.id.plSub).text = pluralTracks(pl.tracks.size)
                val cover = pl.tracks.firstOrNull { it.cover.isNotEmpty() }?.cover ?: ""
                CoverLoader.load(cover, v.findViewById(R.id.coverImg), v.findViewById(R.id.coverFallback))
                v.setOnClickListener { cb.onOpenUserPl(row.idx) }
            }
            is Row.ScPlRow -> {
                val pl = row.pl
                v.findViewById<TextView>(R.id.scplTitle).text = pl.title
                val parts = mutableListOf<String>()
                if (pl.user.isNotEmpty()) parts.add(pl.user)
                if (pl.trackCount > 0) parts.add(pluralTracks(pl.trackCount))
                v.findViewById<TextView>(R.id.scplSub).text = parts.joinToString(" · ")
                CoverLoader.load(pl.cover, v.findViewById(R.id.coverImg), v.findViewById(R.id.coverFallback))
                v.setOnClickListener { cb.onOpenScPl(pl) }
            }
            is Row.BackRow -> {
                v.findViewById<TextView>(R.id.backTitle).text = row.title
                v.findViewById<View>(R.id.backBtn).setOnClickListener { cb.onBack() }
            }
            is Row.MoreRow -> {
                v.findViewById<TextView>(R.id.moreBtn).text = row.text
                v.setOnClickListener { cb.onMore() }
            }
            is Row.EmptyRow -> {
                v.findViewById<TextView>(R.id.emptyText).text = row.text
            }
            is Row.HistRow -> {
                v.findViewById<TextView>(R.id.histText).text = row.text
                v.setOnClickListener { cb.onHistory(row.text) }
            }
            is Row.BtnRow -> {
                val b = v.findViewById<TextView>(R.id.btnText)
                b.text = row.text
                when (row.style) {
                    STYLE_PRIMARY -> {
                        b.setBackgroundResource(R.drawable.bg_btn_primary)
                        b.setTextColor(v.context.getColor(R.color.white))
                    }
                    STYLE_DANGER -> {
                        b.setBackgroundResource(R.drawable.bg_btn_row)
                        b.setTextColor(v.context.getColor(R.color.pink))
                    }
                    else -> {
                        b.setBackgroundResource(R.drawable.bg_btn_ghost)
                        b.setTextColor(v.context.getColor(R.color.white))
                    }
                }
                b.setOnClickListener { cb.onBtn(row.id) }
            }
        }
    }

    private fun bindTrack(v: View, row: Row.TrackRow) {
        val t = row.track
        val ctx = v.context
        v.findViewById<TextView>(R.id.trackTitle).text = t.title.ifEmpty { "Без названия" }
        val artistView = v.findViewById<TextView>(R.id.trackArtist)
        artistView.text = t.artist
        val dur = v.findViewById<TextView>(R.id.trackDur)
        val durText = if (t.durationMs > 0) fmtTime(t.durationMs / 1000) else ""
        dur.text = if (OfflineCache.isCached(t.id)) {
            (if (durText.isEmpty()) "" else "$durText  ") + "✓"
        } else durText

        v.setBackgroundResource(if (row.cur) R.drawable.bg_row_cur else R.drawable.bg_row)

        CoverLoader.load(t.cover, v.findViewById(R.id.coverImg), v.findViewById(R.id.coverFallback))

        val like = v.findViewById<ImageView>(R.id.likeBtn)
        like.setColorFilter(if (row.liked) ctx.getColor(R.color.pink) else ctx.getColor(R.color.muted))
        like.setOnClickListener { cb.onLike(t) }

        val addBtn = v.findViewById<ImageView>(R.id.addBtn)
        if (row.removeFromPl >= 0) {
            addBtn.setImageResource(R.drawable.ic_close)
            addBtn.setColorFilter(ctx.getColor(R.color.pink))
            addBtn.contentDescription = "Убрать из плейлиста"
            addBtn.setOnClickListener { cb.onRemoveFromPl(row.removeFromPl, t) }
        } else {
            addBtn.setImageResource(R.drawable.ic_add)
            addBtn.setColorFilter(ctx.getColor(R.color.muted))
            addBtn.contentDescription = "В плейлист"
            addBtn.setOnClickListener { cb.onAdd(t) }
        }

        v.setOnClickListener { cb.onPlayTrack(t, row.idx, row.src) }
        v.setOnLongClickListener {
            cb.onTrackMenu(t)
            true
        }
    }
}
