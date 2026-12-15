package com.brokenmusic.app

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.cardview.widget.CardView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.widget.doAfterTextChanged
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.common.util.concurrent.ListenableFuture

class MainActivity : AppCompatActivity(), MainAdapter.Callbacks {

    companion object {
        const val SITE_URL = "https://broken-music.netlify.app"
        const val BTN_LOGIN = 1
        const val BTN_NEW_PL = 2
        const val BTN_DEL_PL = 3
        const val BTN_SHUFFLE_LIKES = 4
        const val BTN_SHUFFLE_PL = 5
        const val BTN_OFFLINE = 6
        const val BTN_CLEAR_HIST = 7
        private const val PAGE = 30
        private const val CHARTS_MAX = 300
    }

    private lateinit var list: RecyclerView
    private lateinit var adapter: MainAdapter
    private lateinit var qInput: EditText
    private lateinit var searchBar: View
    private lateinit var mini: View
    private lateinit var playerSheet: View
    private lateinit var accSheet: View
    private lateinit var plpickSheet: View
    private lateinit var lyricsSheet: View
    private lateinit var queueSheet: View
    private var accRegisterMode = false
    private var sleepAt = 0L
    private var lyricsGen = 0
    private var lyrTimes: LongArray = LongArray(0)
    private var lyrViews: MutableList<TextView> = mutableListOf()
    private var lyrCur = -1
    private lateinit var accBtn: TextView
    private lateinit var plSeek: SeekBar
    private lateinit var accBody: LinearLayout
    private lateinit var plpickList: LinearLayout
    private lateinit var newPlName: EditText

    private var ctrlFuture: ListenableFuture<MediaController>? = null
    private var controller: MediaController? = null

    private var tab = "home"
    private var screen = "tab" // tab | pl | scpl
    private var plIdx = -1

    // поиск
    private var sq = ""
    private val sTracks = mutableListOf<Track>()
    private val sPlaylists = mutableListOf<ScPlaylist>()
    private var sOffset = 0
    private var sDone = true
    private var sLoading = false
    private var sLoadingMore = false

    // лента чартов (Главная)
    private var chartsOffset = 0
    private var chartsDone = false
    private var chartsLoading = false
    private var chartsLoadingMore = false
    private var chartsRetryAt = 0L

    // рекомендации (Главная): по последнему поиску и прослушанному
    private val recs = mutableListOf<Track>()
    private var recsLabel = ""
    private var recsGen = 0
    private var recsSig = ""

    // SoundCloud-плейлист
    private var scPlId = ""
    private var scPlTitle = ""
    private var scPlTracks: MutableList<Track>? = null

    private var sheetTrack: Track? = null
    private var seekDragging = false
    private var lastCurId: String? = null
    private var miniShown = false

    private val main = Handler(Looper.getMainLooper())
    private val searchHandler = Handler(Looper.getMainLooper())
    private var searchRunnable: Runnable? = null

    private val seekRunnable = object : Runnable {
        override fun run() {
            updateSeekUi()
            checkSleepTimer()
            main.postDelayed(this, 500)
        }
    }

    private val repoListener: () -> Unit = { onRepoChanged() }
    private val playListener: () -> Unit = { onPlayChanged() }

    private val notifPermLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Repo.init(this)
        OfflineCache.init(this)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        setContentView(R.layout.activity_main)

        val root = findViewById<View>(R.id.root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val sb = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(sb.left, sb.top, sb.right, sb.bottom)
            insets
        }

        list = findViewById(R.id.list)
        list.layoutManager = LinearLayoutManager(this)
        adapter = MainAdapter(this)
        list.adapter = adapter
        list.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                if (dy > 0) maybeAutoLoadMore()
            }
        })
        qInput = findViewById(R.id.q)
        searchBar = findViewById(R.id.searchBar)
        mini = findViewById(R.id.mini)
        playerSheet = findViewById(R.id.playerSheet)
        accSheet = findViewById(R.id.accSheet)
        plpickSheet = findViewById(R.id.plpickSheet)
        lyricsSheet = findViewById(R.id.lyricsSheet)
        queueSheet = findViewById(R.id.queueSheet)
        accBtn = findViewById(R.id.accBtn)
        plSeek = findViewById(R.id.plSeek)
        accBody = findViewById(R.id.accBody)
        plpickList = findViewById(R.id.plpickList)
        newPlName = findViewById(R.id.newPlName)

        // двухцветный логотип в шапке
        val brand = findViewById<TextView>(R.id.brandName)
        brand.text = SpannableStringBuilder("Broken ").append(
            "Music",
            ForegroundColorSpan(Color.parseColor("#9C8CFF")),
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        addPressAnim(findViewById(R.id.plPlayWrap))
        addPressAnim(findViewById(R.id.miniPlay))
        addPressAnim(findViewById(R.id.miniPrev))
        addPressAnim(findViewById(R.id.miniNext))

        accBtn.setOnClickListener { openAccount() }
        findViewById<View>(R.id.tabHome).setOnClickListener { switchTab("home") }
        findViewById<View>(R.id.tabSearch).setOnClickListener { switchTab("search") }
        findViewById<View>(R.id.tabLikes).setOnClickListener { switchTab("likes") }
        findViewById<View>(R.id.tabPls).setOnClickListener { switchTab("playlists") }

        findViewById<View>(R.id.miniOpen).setOnClickListener { showPlayer() }
        findViewById<View>(R.id.miniPrev).setOnClickListener { Playback.prev() }
        findViewById<View>(R.id.miniPlay).setOnClickListener { Playback.toggle() }
        findViewById<View>(R.id.miniNext).setOnClickListener { Playback.next(false) }

        findViewById<View>(R.id.plClose).setOnClickListener { hidePlayer() }
        findViewById<View>(R.id.plAcc).setOnClickListener { openAccount() }
        findViewById<View>(R.id.plPlayWrap).setOnClickListener { Playback.toggle() }
        findViewById<View>(R.id.plNext).setOnClickListener { Playback.next(false) }
        findViewById<View>(R.id.plPrev).setOnClickListener { Playback.prev() }
        findViewById<View>(R.id.plShuffle).setOnClickListener {
            Playback.setShuffle(!Repo.shuffle)
            toast(if (Repo.shuffle) "Перемешивание включено" else "Перемешивание выключено")
        }
        findViewById<View>(R.id.plRepeat).setOnClickListener {
            Playback.cycleRepeat()
            toast(
                when (Repo.repeat) {
                    0 -> "Повтор выключен"
                    1 -> "Повтор всех"
                    else -> "Повтор одного трека"
                }
            )
        }
        findViewById<View>(R.id.plLike).setOnClickListener { Playback.current?.let { onLike(it) } }
        findViewById<View>(R.id.plLyrics).setOnClickListener { Playback.current?.let { openLyrics(it) } }
        findViewById<View>(R.id.plAdd).setOnClickListener { Playback.current?.let { onAdd(it) } }

        findViewById<View>(R.id.lyrClose).setOnClickListener { closeLyrics() }
        findViewById<View>(R.id.plQueue).setOnClickListener { openQueue() }
        findViewById<View>(R.id.plTimer).setOnClickListener { openSleepDialog() }
        findViewById<View>(R.id.plEq).setOnClickListener { openEqualizer() }
        findViewById<View>(R.id.qClose).setOnClickListener { closeQueue() }
        findViewById<View>(R.id.qClear).setOnClickListener {
            Playback.clearQueueKeepCurrent()
            renderQueue()
            toast("Очередь очищена")
        }
        findViewById<View>(R.id.accClose).setOnClickListener { closeAccount() }
        findViewById<View>(R.id.plpickClose).setOnClickListener { closePlPick() }
        findViewById<View>(R.id.newPlBtn).setOnClickListener { createPlaylistFromSheet() }

        plSeek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) {
                    val d = Playback.duration()
                    if (d > 0) {
                        findViewById<TextView>(R.id.plCur).text = fmtTime((d * progress / 1000) / 1000)
                    }
                }
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) {
                seekDragging = true
            }

            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                seekDragging = false
                val d = Playback.duration()
                val p = seekBar?.progress ?: 0
                if (d > 0) Playback.seekTo(d * p / 1000)
            }
        })

        qInput.doAfterTextChanged { s ->
            val text = s?.toString()?.trim() ?: ""
            searchRunnable?.let { searchHandler.removeCallbacks(it) }
            if (text.length < 2) {
                sq = text
                sTracks.clear()
                sPlaylists.clear()
                sDone = true
                sLoading = false
                renderContent()
                return@doAfterTextChanged
            }
            val r = Runnable { runSearch(text) }
            searchRunnable = r
            searchHandler.postDelayed(r, 500)
        }
        qInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                hideKeyboard()
                true
            } else {
                false
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    queueSheet.visibility == View.VISIBLE -> closeQueue()
                    lyricsSheet.visibility == View.VISIBLE -> closeLyrics()
                    playerSheet.visibility == View.VISIBLE -> hidePlayer()
                    accSheet.visibility == View.VISIBLE -> closeAccount()
                    plpickSheet.visibility == View.VISIBLE -> closePlPick()
                    screen != "tab" -> {
                        screen = "tab"
                        plIdx = -1
                        renderContent()
                        list.scrollToPosition(0)
                    }
                    tab != "home" -> switchTab("home")
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        Repo.addListener(repoListener)
        OfflineCache.addListener(repoListener)
        Playback.addListener(playListener)
        Playback.toastFn = { msg -> toast(msg) }

        updateTabColors()
        renderContent()
        updateAccBtn()
        updatePlayerUi()

        if (Repo.token.isNotEmpty()) Repo.loadMe()
        loadCharts()
        loadRecs()

        // Привязка к MediaSessionService: сервис создаётся и держит MediaSession.
        val future = MediaController.Builder(
            this,
            SessionToken(this, ComponentName(this, PlaybackService::class.java))
        ).buildAsync()
        ctrlFuture = future
        future.addListener({
            try {
                val c = future.get()
                controller = c
                c.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        onPlayChanged()
                    }
                })
            } catch (e: Exception) {
            }
        }, ContextCompat.getMainExecutor(this))

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onResume() {
        super.onResume()
        main.postDelayed(seekRunnable, 500)
    }

    override fun onPause() {
        super.onPause()
        main.removeCallbacks(seekRunnable)
    }

    override fun onDestroy() {
        Repo.removeListener(repoListener)
        OfflineCache.removeListener(repoListener)
        Playback.removeListener(playListener)
        if (Playback.toastFn != null) Playback.toastFn = null
        ctrlFuture?.let { try { MediaController.releaseFuture(it) } catch (e: Exception) { } }
        ctrlFuture = null
        controller = null
        super.onDestroy()
    }

    /* ---------- состояние ---------- */

    private fun onRepoChanged() {
        val err = Repo.syncError
        if (err != null) {
            Repo.syncError = null
            toast("Не сохранилось: $err")
        }
        updateAccBtn()
        renderContent()
        updatePlayerUi()
    }

    private fun onPlayChanged() {
        val curId = Playback.current?.id
        if (curId != lastCurId) {
            lastCurId = curId
            renderContent()
            if (lyricsSheet.visibility == View.VISIBLE) {
                val t = Playback.current
                if (t != null) openLyrics(t) else closeLyrics()
            }
        }
        if (queueSheet.visibility == View.VISIBLE) renderQueue()
        updatePlayerUi()
    }

    private fun updateAccBtn() {
        accBtn.text = if (Repo.loggedIn) {
            Repo.userName.ifEmpty { Repo.userEmail }.substringBefore("@").ifEmpty { "Аккаунт" }
        } else "Войти"
    }

    private fun updateTabColors() {
        paintTab(R.id.tabHomeIcon, R.id.tabHomeLabel, tab == "home")
        paintTab(R.id.tabSearchIcon, R.id.tabSearchLabel, tab == "search")
        paintTab(R.id.tabLikesIcon, R.id.tabLikesLabel, tab == "likes")
        paintTab(R.id.tabPlsIcon, R.id.tabPlsLabel, tab == "playlists")
    }

    private fun paintTab(iconId: Int, labelId: Int, active: Boolean) {
        findViewById<ImageView>(iconId).setColorFilter(
            if (active) Color.parseColor("#8B7BFF") else Color.parseColor("#7B8199")
        )
        findViewById<TextView>(labelId).setTextColor(
            if (active) Color.WHITE else Color.parseColor("#7B8199")
        )
    }

    private fun switchTab(t: String) {
        tab = t
        screen = "tab"
        plIdx = -1
        if (t != "search") hideKeyboard()
        updateTabColors()
        renderContent()
        list.scrollToPosition(0)
        animateListIn()
        if (t == "home") loadRecs()
    }

    /* ---------- рендер списка ---------- */

    private fun renderContent() {
        searchBar.visibility = if (screen == "tab" && tab == "search") View.VISIBLE else View.GONE
        val rows = mutableListOf<MainAdapter.Row>()

        if (screen == "pl") {
            val pl = Repo.playlists.getOrNull(plIdx)
            if (pl == null) {
                screen = "tab"
                plIdx = -1
            } else {
                rows.add(MainAdapter.Row.BackRow(pl.title.ifEmpty { "Плейлист" }))
                if (pl.tracks.isEmpty()) {
                    rows.add(MainAdapter.Row.EmptyRow("В плейлисте пока нет треков. Добавляй треки кнопкой ＋."))
                } else {
                    rows.add(MainAdapter.Row.BtnRow("⇄  Перемешать", MainAdapter.STYLE_GHOST, BTN_SHUFFLE_PL))
                }
                visible(pl.tracks).forEachIndexed { i, t ->
                    rows.add(trackRow(t, i, plIdx))
                }
                rows.add(MainAdapter.Row.BtnRow("Удалить плейлист", MainAdapter.STYLE_DANGER, BTN_DEL_PL))
                adapter.setItems(rows)
                return
            }
        }

        if (screen == "scpl") {
            rows.add(MainAdapter.Row.BackRow(scPlTitle.ifEmpty { "Плейлист" }))
            val tr = scPlTracks?.let { visible(it) }
            when {
                tr == null -> rows.add(MainAdapter.Row.EmptyRow("Загружаю плейлист…"))
                tr.isEmpty() -> rows.add(MainAdapter.Row.EmptyRow("Пусто"))
                else -> tr.forEachIndexed { i, t -> rows.add(trackRow(t, i)) }
            }
            adapter.setItems(rows)
            return
        }

        when (tab) {
            "home" -> {
                val mine = myMusic()
                if (mine.isNotEmpty()) {
                    rows.add(
                        MainAdapter.Row.Hero(
                            title = "Твоя музыка",
                            subtitle = "В библиотеке ${pluralTracks(mine.size)} — любимое и плейлисты. Слушай вперемешку.",
                            button = "▶  Слушать моё",
                            playMy = true
                        )
                    )
                } else {
                    rows.add(
                        MainAdapter.Row.Hero(
                            title = "Broken Music",
                            subtitle = if (Repo.loggedIn) "Лайки и плейлисты синхронизируются с аккаунтом."
                            else "Слушай бесплатно. Аккаунт (регистрация на сайте) — для лайков и плейлистов.",
                            button = "▶  Слушать",
                            playMy = false
                        )
                    )
                }
                val visRecs = visible(recs)
                if (visRecs.isNotEmpty()) {
                    rows.add(MainAdapter.Row.Header("Рекомендации", recsLabel))
                    visRecs.forEachIndexed { i, t -> rows.add(trackRow(t, i, -1, "recs")) }
                }
                val visCharts = visible(Repo.charts)
                rows.add(MainAdapter.Row.Header("Популярное сейчас", visCharts.size.toString()))
                if (Repo.charts.isEmpty()) {
                    rows.add(MainAdapter.Row.EmptyRow("Загружаю чарты…"))
                } else {
                    visCharts.forEachIndexed { i, t -> rows.add(trackRow(t, i)) }
                    if (!chartsDone) {
                        rows.add(MainAdapter.Row.MoreRow(if (chartsLoadingMore) "Загружаю ещё…" else "Показать ещё"))
                    }
                }
            }
            "search" -> {
                if (sq.length < 2) {
                    rows.add(MainAdapter.Row.EmptyRow("Введи название трека или исполнителя."))
                    val hist = Repo.searchHistory
                    if (hist.isNotEmpty()) {
                        rows.add(MainAdapter.Row.Header("Недавние запросы"))
                        hist.forEach { rows.add(MainAdapter.Row.HistRow(it)) }
                        rows.add(MainAdapter.Row.BtnRow("Очистить историю", MainAdapter.STYLE_GHOST, BTN_CLEAR_HIST))
                    }
                } else {
                    if (sPlaylists.isNotEmpty()) {
                        rows.add(MainAdapter.Row.Header("Плейлисты"))
                        sPlaylists.forEach { rows.add(MainAdapter.Row.ScPlRow(it)) }
                    }
                    val visTracks = visible(sTracks)
                    rows.add(MainAdapter.Row.Header("Треки", visTracks.size.toString()))
                    when {
                        visTracks.isEmpty() && sLoading -> rows.add(MainAdapter.Row.EmptyRow("Ищу…"))
                        visTracks.isEmpty() -> rows.add(MainAdapter.Row.EmptyRow("Ничего не найдено"))
                        else -> visTracks.forEachIndexed { i, t -> rows.add(trackRow(t, i)) }
                    }
                    if (!sDone) {
                        rows.add(MainAdapter.Row.MoreRow(if (sLoadingMore) "Загружаю ещё…" else "Показать ещё"))
                    }
                }
            }
            "likes" -> {
                if (!Repo.loggedIn) {
                    rows.add(MainAdapter.Row.EmptyRow("Войди в аккаунт Broken Music, чтобы видеть любимые треки."))
                    rows.add(MainAdapter.Row.BtnRow("Войти", MainAdapter.STYLE_PRIMARY, BTN_LOGIN))
                } else {
                    val visLikes = visible(Repo.likes)
                    rows.add(MainAdapter.Row.Header("Любимое", visLikes.size.toString()))
                    if (visLikes.isEmpty()) {
                        rows.add(MainAdapter.Row.EmptyRow("Пусто. Нажимай ♥ у треков, чтобы добавить их сюда."))
                    } else {
                        rows.add(MainAdapter.Row.BtnRow("⇄  Перемешать", MainAdapter.STYLE_GHOST, BTN_SHUFFLE_LIKES))
                        rows.add(MainAdapter.Row.BtnRow(offlineBtnText(visLikes), MainAdapter.STYLE_GHOST, BTN_OFFLINE))
                        visLikes.forEachIndexed { i, t -> rows.add(trackRow(t, i)) }
                    }
                }
            }
            "playlists" -> {
                if (!Repo.loggedIn) {
                    rows.add(MainAdapter.Row.EmptyRow("Войди в аккаунт Broken Music — здесь будут твои плейлисты."))
                    rows.add(MainAdapter.Row.BtnRow("Войти", MainAdapter.STYLE_PRIMARY, BTN_LOGIN))
                } else {
                    rows.add(MainAdapter.Row.Header("Плейлисты", Repo.playlists.size.toString()))
                    if (Repo.playlists.isEmpty()) {
                        rows.add(MainAdapter.Row.EmptyRow("Плейлистов пока нет."))
                    } else {
                        Repo.playlists.forEachIndexed { i, p -> rows.add(MainAdapter.Row.PlRow(p, i)) }
                    }
                    rows.add(MainAdapter.Row.BtnRow("＋ Новый плейлист", MainAdapter.STYLE_GHOST, BTN_NEW_PL))
                }
            }
        }
        adapter.setItems(rows)
        // если список не заполняет экран или пользователь уже внизу — догружаем сразу
        if (screen == "tab") main.post { maybeAutoLoadMore() }
    }

    /** Автодогрузка следующей страницы, когда до конца списка осталось ~8 строк. */
    private fun maybeAutoLoadMore() {
        if (screen != "tab") return
        val needSearch = tab == "search" && sq.length >= 2 && !sDone && !sLoading && !sLoadingMore
        val needHome = tab == "home" && !chartsDone && !chartsLoadingMore && Repo.charts.isNotEmpty() &&
            System.currentTimeMillis() >= chartsRetryAt
        if (!needSearch && !needHome) return
        val lm = list.layoutManager as? LinearLayoutManager ?: return
        val total = adapter.itemCount
        if (total == 0) return
        val last = lm.findLastVisibleItemPosition()
        if (last >= total - 8 || !list.canScrollVertically(1)) {
            if (needSearch) searchMore() else loadChartsMore()
        }
    }

    private fun visible(list: List<Track>): List<Track> =
        if (Repo.hiddenIds.isEmpty()) list else list.filter { it.id !in Repo.hiddenIds }

    /** «Твоя музыка»: любимые треки + все треки из плейлистов (без повторов и скрытых). */
    private fun myMusic(): List<Track> {
        val out = LinkedHashMap<String, Track>()
        for (t in Repo.likes) if (t.id !in Repo.hiddenIds) out[t.id] = t
        for (pl in Repo.playlists) for (t in pl.tracks) if (t.id !in Repo.hiddenIds) out[t.id] = t
        return out.values.toList()
    }

    private fun activeList(): List<Track> = when {
        screen == "pl" -> visible(Repo.playlists.getOrNull(plIdx)?.tracks ?: emptyList())
        screen == "scpl" -> visible(scPlTracks ?: emptyList())
        tab == "home" -> visible(Repo.charts)
        tab == "search" -> visible(sTracks)
        tab == "likes" -> visible(Repo.likes)
        else -> emptyList()
    }

    /* ---------- коллбэки списка ---------- */

    override fun onPlayTrack(track: Track, idx: Int, src: String) {
        val l: List<Track> = if (src == "recs") visible(recs) else activeList()
        if (l.isEmpty()) return
        val i = l.indexOfFirst { it.id == track.id }
        Playback.playAt(l, if (i >= 0) i else idx)
    }

    override fun onLike(track: Track) {
        if (!Repo.toggleLike(track)) openAccount()
    }

    override fun onAdd(track: Track) {
        if (!Repo.loggedIn) openAccount() else openPlPick(track)
    }

    override fun onOpenUserPl(idx: Int) {
        plIdx = idx
        screen = "pl"
        hideKeyboard()
        renderContent()
        list.scrollToPosition(0)
        animateListIn()
    }

    override fun onOpenScPl(pl: ScPlaylist) {
        openScPlaylist(pl.id)
    }

    override fun onBack() {
        screen = "tab"
        plIdx = -1
        renderContent()
        list.scrollToPosition(0)
        animateListIn()
    }

    override fun onMore() {
        if (screen == "tab" && tab == "home") {
            chartsRetryAt = 0L
            loadChartsMore()
        } else {
            searchMore()
        }
    }

    override fun onHeroPlay(playMy: Boolean) {
        if (playMy) {
            val mine = myMusic()
            if (mine.isNotEmpty()) {
                val q = ArrayList(mine)
                q.shuffle()
                Playback.playAt(q, 0)
                toast("Твоя музыка: ${pluralTracks(q.size)}")
                return
            }
        }
        val charts = visible(Repo.charts)
        if (charts.isNotEmpty()) Playback.playAt(charts, 0)
        else toast("Чарты ещё загружаются")
    }

    override fun onBtn(id: Int) {
        when (id) {
            BTN_LOGIN -> openAccount()
            BTN_NEW_PL -> promptNewPlaylist()
            BTN_DEL_PL -> confirmDeletePlaylist()
            BTN_SHUFFLE_LIKES -> shufflePlay(Repo.likes)
            BTN_SHUFFLE_PL -> shufflePlay(Repo.playlists.getOrNull(plIdx)?.tracks ?: emptyList())
            BTN_OFFLINE -> startCaching()
            BTN_CLEAR_HIST -> {
                Repo.clearSearchHistory()
                toast("История поиска очищена")
            }
        }
    }

    override fun onHistory(q: String) {
        qInput.setText(q)
        qInput.setSelection(qInput.text.length)
    }

    private fun offlineBtnText(likes: List<Track>): String {
        if (likes.isEmpty()) return "⬇  Сохранить для офлайна"
        val cached = OfflineCache.cachedCount(likes.map { it.id })
        return when {
            OfflineCache.running -> "⬇  Сохраняю для офлайна… $cached/${likes.size}"
            cached >= likes.size -> "✓  Любимые доступны офлайн (${likes.size})"
            else -> "⬇  Сохранить любимые для офлайна ($cached/${likes.size})"
        }
    }

    /** Скачать все любимые треки в кэш для офлайн-прослушивания. */
    private fun startCaching() {
        val likes = visible(Repo.likes)
        if (likes.isEmpty()) {
            toast("Сначала добавь треки в любимое")
            return
        }
        if (OfflineCache.running) {
            toast("Загрузка уже идёт: ${OfflineCache.currentTitle.take(28)}")
            return
        }
        val todo = likes.count { !OfflineCache.isCached(it.id) }
        if (todo == 0) {
            toast("Все любимые уже доступны офлайн")
            return
        }
        OfflineCache.cacheAll(likes)
        toast("Сохраняю для офлайна: $todo")
    }

    private fun shufflePlay(list: List<Track>) {
        if (list.isEmpty()) {
            toast("Список пуст")
            return
        }
        val q = ArrayList(list)
        q.shuffle()
        Playback.playAt(q, 0)
        toast("Перемешано: ${pluralTracks(q.size)}")
    }

    override fun onTrackMenu(track: Track) {
        val title = track.title.ifEmpty { "Без названия" } +
            (if (track.artist.isNotEmpty()) " — ${track.artist}" else "")
        val options = arrayOf(
            "▶  Играть следующим",
            "＋  В конец очереди",
            if (Repo.likedIds.contains(track.id)) "♥  Убрать из избранного" else "♥  В избранное",
            "＋  В плейлист",
            "Aa  Текст песни",
            "⬇  Скачать для офлайна",
            "⊘  Не показывать трек"
        )
        AlertDialog.Builder(this)
            .setTitle(title)
            .setItems(options) { _, which ->
                when (which) {
                    0 -> Playback.playNext(track)
                    1 -> Playback.addToQueue(track)
                    2 -> onLike(track)
                    3 -> onAdd(track)
                    4 -> openLyrics(track)
                    5 -> {
                        if (OfflineCache.isCached(track.id)) {
                            toast("Уже скачан для офлайна")
                        } else {
                            OfflineCache.cacheOne(track)
                            toast("Скачиваю: ${track.title.take(30)}")
                        }
                    }
                    6 -> {
                        Repo.hideTrack(track.id)
                        toast("Трек больше не будет показываться")
                    }
                }
            }
            .show()
    }

    override fun onRemoveFromPl(plIdx: Int, track: Track) {
        val name = Repo.playlists.getOrNull(plIdx)?.title ?: "плейлист"
        Repo.removeFromPlaylist(plIdx, track.id)
        toast("Убрано из «$name»")
    }

    /* ---------- данные ---------- */

    private fun loadCharts() {
        if (chartsLoading) return
        chartsLoading = true
        Thread {
            val r = Api.charts(0)
            main.post {
                chartsLoading = false
                if (r.ok) {
                    val list = parseTracks(r.json.optJSONArray("tracks"))
                    if (list.isNotEmpty()) {
                        Repo.charts.clear()
                        Repo.charts.addAll(list)
                        chartsOffset = list.size
                        chartsDone = list.size < PAGE || Repo.charts.size >= CHARTS_MAX
                        chartsRetryAt = 0L
                    }
                    if (tab == "home") renderContent()
                } else if (Repo.charts.isEmpty()) {
                    toast(r.error.ifEmpty { "Не удалось загрузить чарты" })
                    chartsRetryAt = System.currentTimeMillis() + 7000
                    renderContent()
                    // повторяем попытку, пока не загрузится (сеть могла моргнуть)
                    main.postDelayed({
                        if (Repo.charts.isEmpty() && screen == "tab" && tab == "home") loadCharts()
                    }, 7000)
                }
            }
        }.start()
    }

    private fun loadChartsMore() {
        if (chartsLoadingMore || chartsDone) return
        chartsLoadingMore = true
        val offset = chartsOffset
        renderContent()
        Thread {
            val r = Api.charts(offset)
            main.post {
                chartsLoadingMore = false
                if (r.ok) {
                    val more = parseTracks(r.json.optJSONArray("tracks"))
                    val have = Repo.charts.map { it.id }.toHashSet()
                    for (t in more) if (have.add(t.id)) Repo.charts.add(t)
                    chartsOffset += more.size
                    if (more.size < PAGE || Repo.charts.size >= CHARTS_MAX) chartsDone = true
                } else {
                    chartsRetryAt = System.currentTimeMillis() + 10000
                    toast(r.error.ifEmpty { "Не удалось загрузить ещё" })
                }
                renderContent()
            }
        }.start()
    }

    private fun runSearch(text: String) {
        sq = text
        sLoading = true
        sDone = true
        renderContent()
        Thread {
            // треки и плейлисты — параллельно, чтобы выдача пришла быстрее
            val trRef = java.util.concurrent.atomic.AtomicReference<Api.Res?>(null)
            val th = Thread { trRef.set(Api.search(text, 0)) }
            th.start()
            val pl = Api.searchPlaylists(text, 0)
            try {
                th.join()
            } catch (e: Exception) {
            }
            val tr = trRef.get()
            main.post {
                if (sq != text) return@post
                sLoading = false
                sLoadingMore = false
                sTracks.clear()
                sTracks.addAll(if (tr != null && tr.ok) parseTracks(tr.json.optJSONArray("tracks")) else mutableListOf())
                sPlaylists.clear()
                sPlaylists.addAll(if (pl.ok) parseScPlaylists(pl.json.optJSONArray("playlists")) else mutableListOf())
                sOffset = sTracks.size
                sDone = sTracks.size < PAGE
                Repo.setLastSearch(text, sTracks.firstOrNull())
                renderContent()
                if (tab == "search" && screen == "tab") list.scrollToPosition(0)
                loadRecs()
            }
        }.start()
    }

    /** Рекомендации: похожие на последний поисковый запрос и недавно прослушанное (SoundCloud related). */
    private fun loadRecs(force: Boolean = false) {
        val seedTracks = ArrayList<Track>()
        val searchSeed = Repo.lastQueryTop
        val playedSeed = Repo.recentPlayed.firstOrNull()
        if (searchSeed != null) seedTracks.add(searchSeed)
        if (playedSeed != null && playedSeed.id != searchSeed?.id) seedTracks.add(playedSeed)
        val sig = seedTracks.joinToString(",") { it.id } + "|" + Repo.lastQuery
        if (!force && sig == recsSig) return
        recsSig = sig
        val gen = ++recsGen
        if (seedTracks.isEmpty()) {
            if (recs.isNotEmpty()) {
                recs.clear()
                recsLabel = ""
                if (tab == "home" && screen == "tab") renderContent()
            }
            return
        }
        recsLabel = if (searchSeed != null && Repo.lastQuery.isNotEmpty()) {
            "потому что ты искал «" + Repo.lastQuery.take(24) + "»"
        } else {
            "похоже на «" + (playedSeed?.title ?: "").take(24) + "»"
        }
        Thread {
            val out = LinkedHashMap<String, Track>()
            for (s in seedTracks) {
                val r = Api.related(s.id)
                if (r.ok) {
                    for (t in parseTracks(r.json.optJSONArray("tracks"))) {
                        if (out.size >= 20) break
                        if (t.id == s.id) continue
                        if (out.containsKey(t.id)) continue
                        if (t.id in Repo.hiddenIds) continue
                        if (Repo.recentPlayed.any { it.id == t.id }) continue
                        out[t.id] = t
                    }
                }
                if (out.size >= 20) break
            }
            main.post {
                if (gen != recsGen) return@post
                recs.clear()
                recs.addAll(out.values)
                if (tab == "home" && screen == "tab") renderContent()
            }
        }.start()
    }

    private fun searchMore() {
        val text = sq
        if (text.isEmpty() || sDone || sLoadingMore || sLoading) return
        sLoadingMore = true
        renderContent()
        Thread {
            val r = Api.search(text, sOffset)
            main.post {
                sLoadingMore = false
                if (sq != text) return@post
                if (r.ok) {
                    val more = parseTracks(r.json.optJSONArray("tracks"))
                    val have = sTracks.map { it.id }.toHashSet()
                    for (t in more) if (have.add(t.id)) sTracks.add(t)
                    sOffset += more.size
                    if (more.size < PAGE) sDone = true
                    renderContent()
                } else {
                    toast(r.error.ifEmpty { "Не удалось загрузить ещё" })
                }
            }
        }.start()
    }

    private fun openScPlaylist(id: String) {
        scPlId = id
        scPlTitle = ""
        scPlTracks = null
        screen = "scpl"
        hideKeyboard()
        renderContent()
        list.scrollToPosition(0)
        animateListIn()
        Thread {
            val r = Api.playlist(id)
            main.post {
                if (screen != "scpl" || scPlId != id) return@post
                val pl = r.json.optJSONObject("playlist")
                if (r.ok && pl != null) {
                    scPlTitle = pl.optString("title", "Плейлист")
                    scPlTracks = parseTracks(pl.optJSONArray("tracks")).toMutableList()
                    renderContent()
                    list.scrollToPosition(0)
                } else {
                    toast(r.error.ifEmpty { "Не удалось загрузить плейлист" })
                    screen = "tab"
                    renderContent()
                }
            }
        }.start()
    }

    /* ---------- плеер ---------- */

    private fun showPlayer() {
        if (Playback.current == null) return
        showSheet(playerSheet)
        layoutCover()
        updatePlayerUi()
        updateSeekUi()
    }

    private fun hidePlayer() {
        hideSheet(playerSheet)
    }

    private fun layoutCover() {
        val dm = resources.displayMetrics
        val size = minOf((dm.widthPixels * 0.74f).toInt(), (dm.heightPixels * 0.38f).toInt())
        val card = findViewById<CardView>(R.id.plCoverCard)
        val lp = FrameLayout.LayoutParams(size, size)
        lp.gravity = Gravity.CENTER
        card.layoutParams = lp
    }

    private fun updatePlayerUi() {
        val t = Playback.current
        if (t == null) {
            if (miniShown) {
                miniShown = false
                mini.animate().cancel()
                mini.animate().alpha(0f).translationY(dp(18).toFloat()).setDuration(150).withEndAction {
                    if (!miniShown) {
                        mini.visibility = View.GONE
                        mini.alpha = 1f
                        mini.translationY = 0f
                    }
                }.start()
            }
            return
        }
        if (!miniShown) {
            miniShown = true
            mini.animate().cancel()
            mini.visibility = View.VISIBLE
            mini.alpha = 0f
            mini.translationY = dp(20).toFloat()
            mini.animate().alpha(1f).translationY(0f).setDuration(240)
                .setInterpolator(DecelerateInterpolator()).start()
        }

        val p = Playback.svc?.player
        val showPause = p != null && p.playWhenReady && p.playbackState != Player.STATE_ENDED
        val playIcon = if (showPause) R.drawable.ic_pause else R.drawable.ic_play

        findViewById<TextView>(R.id.miniTitle).text = t.title.ifEmpty { "Без названия" }
        findViewById<TextView>(R.id.miniArtist).text = t.artist.ifEmpty { "Broken Music" }
        CoverLoader.load(t.cover, findViewById(R.id.miniCoverImg), findViewById(R.id.miniCoverFallback))
        findViewById<ImageView>(R.id.miniPlay).setImageResource(playIcon)

        findViewById<ImageView>(R.id.plPlay).setImageResource(playIcon)
        findViewById<TextView>(R.id.plTitle).text = t.title.ifEmpty { "Без названия" }
        findViewById<TextView>(R.id.plArtist).text = t.artist
        CoverLoader.load(t.cover, findViewById(R.id.plCoverImg), findViewById(R.id.plCoverFallback))

        val liked = Repo.likedIds.contains(t.id)
        val likeBtn = findViewById<TextView>(R.id.plLike)
        likeBtn.text = if (liked) "♥  В избранном" else "♥  Нравится"
        likeBtn.setTextColor(if (liked) getColor(R.color.pink) else Color.parseColor("#DFE2F2"))
        likeBtn.setBackgroundResource(if (liked) R.drawable.bg_btn_row_liked else R.drawable.bg_btn_row)

        findViewById<ImageView>(R.id.plShuffle).setColorFilter(
            if (Repo.shuffle) getColor(R.color.accent2) else Color.parseColor("#9AA0B8")
        )
        findViewById<ImageView>(R.id.plRepeat).setColorFilter(
            if (Repo.repeat != 0) getColor(R.color.accent2) else Color.parseColor("#9AA0B8")
        )
        findViewById<View>(R.id.plRepOne).visibility =
            if (Repo.repeat == 2) View.VISIBLE else View.GONE

        updateSeekUi()
    }

    private fun updateSeekUi() {
        val t = Playback.current ?: return
        val dur = Playback.duration()
        val pos = Playback.position()
        val frac = if (dur > 0) ((pos.toFloat() / dur.toFloat()) * 1000).toInt().coerceIn(0, 1000) else 0
        findViewById<android.widget.ProgressBar>(R.id.miniProg).progress = frac
        if (lyricsSheet.visibility == View.VISIBLE) updateLyricsHighlight(false)
        if (playerSheet.visibility != View.VISIBLE) return
        findViewById<TextView>(R.id.plCur).text = fmtTime(pos / 1000)
        findViewById<TextView>(R.id.plDur).text =
            if (dur > 0) fmtTime(dur / 1000) else fmtTime(t.durationMs / 1000)
        if (!seekDragging) plSeek.progress = frac
    }

    /* ---------- аккаунт ---------- */

    private fun openAccount() {
        renderAcc()
        showSheet(accSheet)
    }

    private fun closeAccount() {
        hideSheet(accSheet)
        hideKeyboard()
    }

    private fun renderAcc() {
        accBody.removeAllViews()
        if (Repo.loggedIn) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundResource(R.drawable.bg_glass)
                setPadding(dp(16), dp(16), dp(16), dp(16))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(4) }
            }
            card.addView(TextView(this).apply {
                text = Repo.userName.ifEmpty { Repo.userEmail }
                textSize = 18f
                setTextColor(Color.WHITE)
                setTypeface(typeface, Typeface.BOLD)
            })
            card.addView(TextView(this).apply {
                text = Repo.userEmail
                textSize = 13f
                setTextColor(getColor(R.color.muted))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(2) }
            })
            val stats = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(12) }
            }
            stats.addView(statBox(Repo.likes.size.toString(), "лайков", 0))
            stats.addView(statBox(Repo.playlists.size.toString(), "плейлистов", dp(10)))
            card.addView(stats)
            accBody.addView(card)

            accBody.addView(button("Выйти из аккаунта", R.drawable.bg_btn_ghost, top = 14).apply {
                setOnClickListener {
                    Repo.logout { closeAccount(); toast("Вы вышли из аккаунта") }
                }
            })
            accBody.addView(button("Личный кабинет на сайте", R.drawable.bg_btn_ghost, top = 10).apply {
                setOnClickListener { openUrl(SITE_URL) }
            })
            if (Repo.hiddenIds.isNotEmpty()) {
                accBody.addView(button("Показать скрытые треки (${Repo.hiddenIds.size})", R.drawable.bg_btn_ghost, top = 10).apply {
                    setOnClickListener {
                        Repo.clearHidden()
                        renderAcc()
                        toast("Скрытые треки возвращены")
                    }
                })
            }
        } else {
            val isReg = accRegisterMode
            accBody.addView(label("Email"))
            val email = input("you@example.com", false)
            accBody.addView(email)
            accBody.addView(label("Пароль"))
            val pass = input(if (isReg) "минимум 6 символов" else "••••••••", true)
            accBody.addView(pass)

            val msg = TextView(this).apply {
                textSize = 13f
                setTextColor(Color.parseColor("#FF8AA6"))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(8) }
            }
            val actionBtn = button(if (isReg) "Зарегистрироваться" else "Войти", R.drawable.bg_btn_primary, top = 12)
            actionBtn.setOnClickListener {
                val e = email.text.toString().trim()
                val p = pass.text.toString()
                if (e.isEmpty() || p.isEmpty()) {
                    msg.text = "Введите email и пароль"
                    return@setOnClickListener
                }
                if (isReg && p.length < 6) {
                    msg.text = "Пароль — минимум 6 символов"
                    return@setOnClickListener
                }
                actionBtn.isEnabled = false
                actionBtn.text = if (isReg) "Создаю…" else "Вход…"
                msg.text = ""
                hideKeyboard()
                val done: (Boolean, String) -> Unit = { ok, err ->
                    if (ok) {
                        accRegisterMode = false
                        closeAccount()
                        toast(if (isReg) "Аккаунт создан" else "Вход выполнен")
                    } else {
                        actionBtn.isEnabled = true
                        actionBtn.text = if (isReg) "Зарегистрироваться" else "Войти"
                        msg.text = err.ifEmpty { "Не удалось" }
                    }
                }
                if (isReg) Repo.register(e, p, done) else Repo.login(e, p, done)
            }
            accBody.addView(actionBtn)
            accBody.addView(msg)

            accBody.addView(TextView(this).apply {
                text = if (isReg) "Уже есть аккаунт? Войти" else "Нет аккаунта? Зарегистрироваться"
                textSize = 13.5f
                setTextColor(getColor(R.color.accent2))
                setTypeface(typeface, Typeface.BOLD)
                gravity = Gravity.CENTER
                setPadding(0, dp(14), 0, dp(4))
                setOnClickListener {
                    accRegisterMode = !accRegisterMode
                    renderAcc()
                }
            })
            if (!isReg) {
                accBody.addView(button("Личный кабинет на сайте", R.drawable.bg_btn_ghost, top = 10).apply {
                    setOnClickListener { openUrl(SITE_URL) }
                })
            }
        }

        // --- качество звука ---
        accBody.addView(label("Качество звука"))
        val qrow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val qualities = listOf("auto" to "Авто", "160" to "160 кбит", "96" to "96 кбит")
        for ((qv, title) in qualities) {
            val active = Repo.audioQuality == qv
            val chip = TextView(this).apply {
                text = title
                textSize = 12.5f
                setTypeface(typeface, Typeface.BOLD)
                gravity = Gravity.CENTER
                setTextColor(if (active) Color.WHITE else Color.parseColor("#9AA0B8"))
                setBackgroundResource(if (active) R.drawable.bg_btn_primary else R.drawable.bg_btn_ghost)
                setPadding(dp(10), dp(9), dp(10), dp(9))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (qv != "auto") marginStart = dp(8)
                }
                setOnClickListener {
                    Repo.setQuality(qv)
                    renderAcc()
                }
            }
            qrow.addView(chip)
        }
        accBody.addView(qrow)

        // --- офлайн-кэш ---
        val sz = OfflineCache.totalBytes()
        accBody.addView(label(if (sz > 0) "Офлайн-кэш: ${fmtSize(sz)}" else "Офлайн-кэш"))
        if (sz > 0) {
            accBody.addView(button("Очистить кэш", R.drawable.bg_btn_ghost, top = 2).apply {
                setOnClickListener {
                    OfflineCache.clearAll()
                    renderAcc()
                    toast("Кэш очищен")
                }
            })
        } else {
            accBody.addView(TextView(this).apply {
                text = "Скачивай треки: «Любимое» → «Сохранить для офлайна» или долгое нажатие на трек → «Скачать для офлайна»."
                textSize = 12f
                setTextColor(getColor(R.color.muted))
                setLineSpacing(dp(2).toFloat(), 1f)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                )
            })
        }
    }

    private fun fmtSize(b: Long): String {
        if (b < 1048576L) return "${b / 1024} КБ"
        return String.format(java.util.Locale.US, "%.1f МБ", b / 1048576.0)
    }

    private fun statBox(num: String, cap: String, marginStart: Int): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_glass)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f
            ).apply { this.marginStart = marginStart }
        }
        box.addView(TextView(this).apply {
            text = num
            textSize = 22f
            setTextColor(Color.WHITE)
            setTypeface(typeface, Typeface.BOLD)
        })
        box.addView(TextView(this).apply {
            text = cap
            textSize = 11.5f
            setTextColor(getColor(R.color.muted))
        })
        return box
    }

    /* ---------- добавление в плейлист ---------- */

    private fun openPlPick(t: Track) {
        if (!Repo.loggedIn) {
            openAccount()
            return
        }
        sheetTrack = t
        newPlName.setText("")
        renderPlPick()
        showSheet(plpickSheet)
    }

    private fun closePlPick() {
        hideSheet(plpickSheet)
        sheetTrack = null
        hideKeyboard()
    }

    private fun renderPlPick() {
        plpickList.removeAllViews()
        if (Repo.playlists.isEmpty()) {
            plpickList.addView(TextView(this).apply {
                text = "Плейлистов пока нет — создай ниже."
                textSize = 13.5f
                setTextColor(getColor(R.color.muted))
                setPadding(dp(4), dp(8), dp(4), dp(8))
            })
            return
        }
        Repo.playlists.forEachIndexed { i, pl ->
            val btn = TextView(this).apply {
                text = (pl.title.ifEmpty { "Плейлист" }) + "   ·   " + pluralTracks(pl.tracks.size)
                textSize = 14f
                setTextColor(Color.WHITE)
                setTypeface(typeface, Typeface.BOLD)
                setBackgroundResource(R.drawable.bg_glass)
                setPadding(dp(14), dp(13), dp(14), dp(13))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(6) }
            }
            btn.setOnClickListener {
                val st = sheetTrack ?: return@setOnClickListener
                val err = Repo.addToPlaylist(i, st)
                if (err == null) {
                    toast("Добавлено в «${pl.title}»")
                    closePlPick()
                } else {
                    toast(err)
                }
            }
            plpickList.addView(btn)
        }
    }

    private fun createPlaylistFromSheet() {
        val name = newPlName.text.toString().trim()
        if (name.isEmpty()) {
            toast("Введите название плейлиста")
            return
        }
        val pl = Repo.createPlaylist(name, sheetTrack)
        if (pl == null) {
            toast("Войдите в аккаунт")
            return
        }
        newPlName.setText("")
        hideKeyboard()
        toast("Плейлист «$name» создан")
        closePlPick()
    }

    private fun promptNewPlaylist() {
        if (!Repo.loggedIn) {
            openAccount()
            return
        }
        val wrap = FrameLayout(this)
        val inp = input("Название плейлиста", false)
        wrap.setPadding(dp(20), dp(6), dp(20), 0)
        wrap.addView(inp)
        AlertDialog.Builder(this)
            .setTitle("Новый плейлист")
            .setView(wrap)
            .setPositiveButton("Создать") { _, _ ->
                val pl = Repo.createPlaylist(inp.text.toString(), null)
                if (pl == null) toast("Введите название плейлиста")
                else toast("Плейлист создан")
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    private fun confirmDeletePlaylist() {
        val idx = plIdx
        val pl = Repo.playlists.getOrNull(idx) ?: return
        AlertDialog.Builder(this)
            .setTitle("Удалить плейлист?")
            .setMessage("«${pl.title}» будет удалён из аккаунта.")
            .setPositiveButton("Удалить") { _, _ ->
                screen = "tab"
                plIdx = -1
                Repo.deletePlaylist(idx)
                renderContent()
                list.scrollToPosition(0)
                toast("Плейлист удалён")
            }
            .setNegativeButton("Отмена", null)
            .show()
    }

    /* ---------- текст песни ---------- */

    private fun openLyrics(t: Track) {
        showSheet(lyricsSheet)
        val gen = ++lyricsGen
        findViewById<TextView>(R.id.lyrTitle).text = t.title.ifEmpty { "Без названия" }
        findViewById<TextView>(R.id.lyrArtist).text = t.artist
        val body = findViewById<TextView>(R.id.lyrText)
        val lines = findViewById<LinearLayout>(R.id.lyrLines)
        val src = findViewById<TextView>(R.id.lyrSource)
        lines.removeAllViews()
        lyrViews = mutableListOf()
        lyrTimes = LongArray(0)
        lyrCur = -1
        body.visibility = View.VISIBLE
        body.text = "Загружаю текст…"
        src.text = ""
        findViewById<ScrollView>(R.id.lyrScroll).scrollTo(0, 0)
        Thread {
            val r = Api.lyrics(t.id, t.durationMs / 1000)
            main.post {
                if (gen != lyricsGen) return@post
                val text = if (r.ok) r.json.optString("text", "") else ""
                val synced = if (r.ok) r.json.optString("synced", "") else ""
                val source = if (r.ok) r.json.optString("source", "") else ""
                if (text.isBlank() && synced.isBlank()) {
                    body.visibility = View.VISIBLE
                    body.text = "Текст не найден.\n\nДля многих треков SoundCloud текста нет в открытых базах — попробуй другой трек."
                    return@post
                }
                var syncedShown = false
                if (synced.isNotBlank()) {
                    val (times, texts) = parseLrc(synced)
                    if (times.isNotEmpty()) {
                        syncedShown = true
                        body.visibility = View.GONE
                        lyrTimes = times
                        for (i in texts.indices) {
                            val tv = TextView(this@MainActivity).apply {
                                this.text = texts[i]
                                textSize = 16f
                                setLineSpacing(dp(3).toFloat(), 1f)
                                setTextColor(Color.parseColor("#8E93AD"))
                                setPadding(dp(12), dp(8), dp(12), dp(8))
                                layoutParams = LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                                ).apply { topMargin = dp(2) }
                                setOnClickListener {
                                    lyrTimes.getOrNull(i)?.let { ms -> Playback.seekTo(ms + 50) }
                                }
                            }
                            lines.addView(tv)
                            lyrViews.add(tv)
                        }
                        updateLyricsHighlight(true)
                    }
                }
                if (!syncedShown) {
                    body.visibility = View.VISIBLE
                    body.text = if (text.isNotBlank()) text.trim() else "Текст не найден."
                }
                src.text = when (source) {
                    "lrclib" -> if (syncedShown) "Источник: LRCLIB · строки синхронизированы — тапни строку, чтобы перейти" else "Источник: LRCLIB"
                    "sc" -> "Источник: описание трека на SoundCloud"
                    "ovh" -> "Источник: lyrics.ovh"
                    else -> ""
                }
            }
        }.start()
    }

    /** LRC → (времена в мс, строки). */
    private fun parseLrc(lrc: String): Pair<LongArray, List<String>> {
        val entries = ArrayList<Pair<Long, String>>()
        val tsRe = Regex("\\[(\\d{1,2}):(\\d{1,2})(?:[.:](\\d{1,3}))?]")
        val tagRe = Regex("^\\[(ar|ti|al|by|offset|re|ve|length):.*]$", RegexOption.IGNORE_CASE)
        for (raw in lrc.split("\n")) {
            val line = raw.trim()
            if (line.isEmpty() || tagRe.matches(line)) continue
            val matches = tsRe.findAll(line).toList()
            if (matches.isEmpty()) continue
            val text = tsRe.replace(line, "").trim()
            if (text.isEmpty()) continue
            for (m in matches) {
                val min = m.groupValues[1].toLongOrNull() ?: 0L
                val sec = m.groupValues[2].toLongOrNull() ?: 0L
                val frac = m.groupValues[3]
                var ms = 0L
                if (frac.isNotEmpty()) {
                    val f = frac.toLongOrNull() ?: 0L
                    ms = when (frac.length) {
                        1 -> f * 100
                        2 -> f * 10
                        else -> f
                    }
                }
                entries.add((min * 60000L + sec * 1000L + ms) to text)
            }
        }
        entries.sortBy { it.first }
        return Pair(entries.map { it.first }.toLongArray(), entries.map { it.second })
    }

    /** Подсветка текущей строки синхронизированного текста и автопрокрутка. */
    private fun updateLyricsHighlight(force: Boolean) {
        if (lyricsSheet.visibility != View.VISIBLE) return
        if (lyrTimes.isEmpty() || lyrViews.isEmpty()) return
        val pos = Playback.position() + 250
        var idx = -1
        for (i in lyrTimes.indices) {
            if (lyrTimes[i] <= pos) idx = i else break
        }
        if (idx == lyrCur && !force) return
        lyrCur = idx
        for (i in lyrViews.indices) {
            val tv = lyrViews[i]
            if (i == idx) {
                tv.setTextColor(Color.WHITE)
                tv.setTypeface(tv.typeface, Typeface.BOLD)
                tv.setBackgroundResource(R.drawable.bg_glass)
            } else {
                tv.setTextColor(Color.parseColor("#8E93AD"))
                tv.setTypeface(tv.typeface, Typeface.NORMAL)
                tv.background = null
            }
        }
        if (idx >= 0) {
            val scroll = findViewById<ScrollView>(R.id.lyrScroll)
            val target = lyrViews[idx]
            scroll.post {
                val y = (target.top - scroll.height / 3).coerceAtLeast(0)
                scroll.smoothScrollTo(0, y)
            }
        }
    }

    private fun closeLyrics() {
        hideSheet(lyricsSheet)
        lyricsGen++
        lyrTimes = LongArray(0)
        lyrViews = mutableListOf()
        lyrCur = -1
    }

    /* ---------- очередь ---------- */

    private fun openQueue() {
        renderQueue()
        showSheet(queueSheet)
    }

    private fun closeQueue() {
        hideSheet(queueSheet)
    }

    private fun renderQueue() {
        val box = findViewById<LinearLayout>(R.id.qList)
        box.removeAllViews()
        findViewById<TextView>(R.id.qCount).text = pluralTracks(Repo.queue.size)
        if (Repo.queue.isEmpty()) {
            box.addView(TextView(this).apply {
                text = "Очередь пуста"
                textSize = 13.5f
                setTextColor(getColor(R.color.muted))
                setPadding(dp(10), dp(20), dp(10), dp(10))
            })
            return
        }
        Repo.queue.forEachIndexed { i, t ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(8), dp(7), dp(4), dp(7))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(4) }
                setBackgroundResource(if (i == Repo.qi) R.drawable.bg_glass else R.drawable.bg_row)
            }
            row.addView(TextView(this).apply {
                text = (i + 1).toString()
                textSize = 12f
                setTextColor(getColor(R.color.muted2))
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(dp(26), ViewGroup.LayoutParams.WRAP_CONTENT)
            })
            val cf = FrameLayout(this).apply {
                layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
                setBackgroundResource(R.drawable.bg_cover)
            }
            val fb = TextView(this).apply {
                text = "♪"
                textSize = 15f
                setTextColor(Color.parseColor("#80FFFFFF"))
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
                )
            }
            val img = ImageView(this).apply {
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
                )
                scaleType = ImageView.ScaleType.CENTER_CROP
                visibility = View.GONE
            }
            cf.addView(fb)
            cf.addView(img)
            CoverLoader.load(t.cover, img, fb)
            row.addView(cf)

            val txt = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = dp(10)
                }
            }
            txt.addView(TextView(this).apply {
                text = t.title.ifEmpty { "Без названия" }
                textSize = 13.5f
                setTextColor(if (i == Repo.qi) Color.WHITE else Color.parseColor("#F4F5FB"))
                setTypeface(typeface, Typeface.BOLD)
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            txt.addView(TextView(this).apply {
                text = t.artist
                textSize = 11.5f
                setTextColor(getColor(R.color.muted))
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            row.addView(txt)

            if (i != Repo.qi) {
                val rm = ImageView(this).apply {
                    setImageResource(R.drawable.ic_close)
                    setColorFilter(getColor(R.color.muted))
                    setPadding(dp(8), dp(8), dp(8), dp(8))
                    layoutParams = LinearLayout.LayoutParams(dp(34), dp(34))
                    contentDescription = "Убрать из очереди"
                    setOnClickListener {
                        Playback.removeFromQueue(i)
                        renderQueue()
                    }
                }
                row.addView(rm)
            }
            row.setOnClickListener {
                val copy = ArrayList(Repo.queue)
                Playback.playAt(copy, i)
                renderQueue()
            }
            box.addView(row)
        }
    }

    /* ---------- таймер сна ---------- */

    private fun checkSleepTimer() {
        if (sleepAt > 0 && System.currentTimeMillis() >= sleepAt) {
            sleepAt = 0
            if (Playback.wantsPlay) Playback.toggle()
            toast("Таймер сна: пауза")
        }
    }

    private fun openSleepDialog() {
        val items = arrayOf("Выключить", "5 минут", "15 минут", "30 минут", "60 минут", "После текущего трека")
        AlertDialog.Builder(this)
            .setTitle("Таймер сна")
            .setItems(items) { _, w ->
                sleepAt = 0
                Playback.stopAtEnd = false
                when (w) {
                    1 -> sleepAt = System.currentTimeMillis() + 5 * 60_000L
                    2 -> sleepAt = System.currentTimeMillis() + 15 * 60_000L
                    3 -> sleepAt = System.currentTimeMillis() + 30 * 60_000L
                    4 -> sleepAt = System.currentTimeMillis() + 60 * 60_000L
                    5 -> Playback.stopAtEnd = true
                }
                when {
                    sleepAt > 0 -> toast("Таймер сна: ${items[w]}")
                    w == 5 -> toast("Остановлю после текущего трека")
                    else -> toast("Таймер сна выключен")
                }
            }
            .show()
    }

    /* ---------- эквалайзер ---------- */

    private fun openEqualizer() {
        val sessionId = Playback.svc?.player?.audioSessionId ?: 0
        val e = AudioFx.ensure(sessionId)
        if (e == null) {
            toast("Включи трек — и откроется эквалайзер")
            return
        }
        val n = e.numberOfBands.toInt()
        val range = e.bandLevelRange
        val min = range[0].toInt()
        val max = range[1].toInt()
        val sc = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
        }
        sc.addView(root)

        val cb = android.widget.CheckBox(this).apply {
            text = "Включён"
            textSize = 14f
            setTextColor(Color.WHITE)
            isChecked = Repo.eqEnabled
            setOnCheckedChangeListener { _, checked -> AudioFx.setEnabled(checked) }
        }
        root.addView(cb)

        val presetCount = e.numberOfPresets.toInt()
        val presets = (0 until presetCount).map { e.getPresetName(it.toShort()) }
        val spinner = android.widget.Spinner(this)
        spinner.adapter = android.widget.ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, presets)
        root.addView(spinner)

        val bars = ArrayList<SeekBar>()
        val valViews = ArrayList<TextView>()
        for (i in 0 until n) {
            val freqHz = e.getCenterFreq(i.toShort()) / 1000
            val freqLabel = if (freqHz >= 1000) "${freqHz / 1000} кГц" else "$freqHz Гц"
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(8) }
            }
            head.addView(TextView(this).apply {
                text = freqLabel
                textSize = 12.5f
                setTextColor(getColor(R.color.muted))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            val vt = TextView(this).apply {
                text = dbText(e.getBandLevel(i.toShort()).toInt())
                textSize = 12.5f
                setTextColor(Color.WHITE)
                setTypeface(typeface, Typeface.BOLD)
            }
            head.addView(vt)
            val sb = SeekBar(this).apply {
                this.max = (max - min).coerceAtLeast(1)
                progress = e.getBandLevel(i.toShort()).toInt() - min
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(seekBar: SeekBar?, p: Int, fromUser: Boolean) {
                        if (fromUser) {
                            val level = (p + min).toShort()
                            try {
                                e.setBandLevel(i.toShort(), level)
                            } catch (ex: Exception) {
                            }
                            vt.text = dbText(level.toInt())
                            AudioFx.saveCurrent()
                            if (!Repo.eqEnabled && !cb.isChecked) cb.isChecked = true
                        }
                    }

                    override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                    override fun onStopTrackingTouch(seekBar: SeekBar?) {}
                })
            }
            bars.add(sb)
            valViews.add(vt)
            root.addView(head)
            root.addView(sb)
        }

        fun syncBars() {
            for (i in 0 until n) {
                val lvl = e.getBandLevel(i.toShort()).toInt()
                bars[i].progress = (lvl - min).coerceIn(0, max - min)
                valViews[i].text = dbText(lvl)
            }
        }
        var spinnerFirst = true
        spinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                if (spinnerFirst) {
                    spinnerFirst = false
                    return
                }
                try {
                    e.usePreset(position.toShort())
                } catch (ex: Exception) {
                }
                AudioFx.saveCurrent()
                syncBars()
                if (!cb.isChecked) cb.isChecked = true
            }

            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) {}
        }

        AlertDialog.Builder(this)
            .setTitle("Эквалайзер")
            .setView(sc)
            .setPositiveButton("Готово", null)
            .setNeutralButton("Сброс") { _, _ ->
                try {
                    val zero = 0.coerceIn(min, max)
                    for (i in 0 until n) e.setBandLevel(i.toShort(), zero.toShort())
                } catch (ex: Exception) {
                }
                AudioFx.saveCurrent()
                syncBars()
            }
            .show()
    }

    private fun dbText(level: Int): String {
        val db = level / 100f
        val s = if (db == db.toInt().toFloat()) db.toInt().toString()
        else String.format(java.util.Locale.US, "%.1f", db)
        return (if (db > 0) "+$s" else s) + " дБ"
    }

    /* ---------- вспомогательное ---------- */

    private fun trackRow(t: Track, i: Int, removeFromPl: Int = -1, src: String = ""): MainAdapter.Row.TrackRow =
        MainAdapter.Row.TrackRow(
            t, i, removeFromPl,
            liked = Repo.likedIds.contains(t.id),
            cur = Repo.currentTrack?.id == t.id,
            src = src
        )

    /** Плавное появление полноэкранной шторки (слайд снизу + фейд). */
    private fun showSheet(v: View) {
        v.animate().cancel()
        v.visibility = View.VISIBLE
        v.alpha = 0f
        v.translationY = dp(28).toFloat()
        v.animate().alpha(1f).translationY(0f).setDuration(230)
            .setInterpolator(DecelerateInterpolator()).start()
    }

    private fun hideSheet(v: View) {
        if (v.visibility != View.VISIBLE) return
        v.animate().cancel()
        v.animate().alpha(0f).translationY(dp(28).toFloat()).setDuration(170).withEndAction {
            if (v.alpha == 0f) {
                v.visibility = View.GONE
                v.alpha = 1f
                v.translationY = 0f
            }
        }.start()
    }

    /** Смена вкладки/экрана: лёгкий слайд-фейд списка. */
    private fun animateListIn() {
        list.animate().cancel()
        list.alpha = 0.3f
        list.translationY = dp(14).toFloat()
        list.animate().alpha(1f).translationY(0f).setDuration(220)
            .setInterpolator(DecelerateInterpolator()).start()
    }

    /** Отклик кнопки: лёгкое сжатие при нажатии. */
    private fun addPressAnim(v: View) {
        v.setOnTouchListener { view, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN ->
                    view.animate().scaleX(0.9f).scaleY(0.9f).setDuration(90).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                    view.animate().scaleX(1f).scaleY(1f).setDuration(160).start()
            }
            false
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun label(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 12.5f
        setTextColor(getColor(R.color.muted))
        setTypeface(typeface, Typeface.BOLD)
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            topMargin = dp(12)
            bottomMargin = dp(6)
        }
    }

    private fun input(hint: String, password: Boolean): EditText = EditText(this).apply {
        this.hint = hint
        textSize = 15f
        setTextColor(Color.WHITE)
        setHintTextColor(getColor(R.color.muted2))
        setBackgroundResource(R.drawable.bg_input)
        setPadding(dp(14), 0, dp(14), 0)
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        inputType = if (password) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        } else {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        }
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46)
        )
    }

    private fun button(text: String, bgRes: Int, top: Int = 10): TextView = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        setBackgroundResource(bgRes)
        setPadding(dp(14), dp(12), dp(14), dp(12))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(top) }
        isClickable = true
    }

    private fun openUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            toast("Не удалось открыть ссылку")
        }
    }

    private fun hideKeyboard() {
        try {
            val imm = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
            imm.hideSoftInputFromWindow(window.decorView.windowToken, 0)
        } catch (e: Exception) {
        }
    }

    private fun toast(msg: String) {
        Toast.makeText(applicationContext, msg, Toast.LENGTH_SHORT).show()
    }
}
