/* Broken Music — мобильная версия (PWA) */
const $ = (s) => document.querySelector(s);
const audio = $("#audio");
let hls = null;
let searchTimer = null;
let saveTimer = null;
let seekDragging = false;

const S = {
  tab: "home",
  view: { name: "tab" },
  list: [],
  charts: [],
  search: { q: "", offset: 0, done: true, tracks: [], playlists: [] },
  token: localStorage.getItem("bm_token") || "",
  user: null,
  likes: [],
  playlists: [],
  liked: new Set(),
  queue: [],
  qi: -1,
  playing: false,
  shuffle: false,
  repeat: 0,
  sheetTrack: null,
};

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 3000);
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (S.token) headers.Authorization = "Bearer " + S.token;
  try {
    const res = await fetch("/api" + path, Object.assign({}, opts, { headers }));
    let d = null;
    try {
      d = await res.json();
    } catch (e) {}
    return { status: res.status, d: d || { ok: false } };
  } catch (e) {
    return { status: 0, d: { ok: false, error: "нет соединения" } };
  }
}

/* ---------- аккаунт ---------- */

function updateAccBtn() {
  $("#acc-btn").textContent = S.user ? S.user.email.split("@")[0] : "Войти";
}

function clearAccount() {
  S.token = "";
  localStorage.removeItem("bm_token");
  S.user = null;
  S.likes = [];
  S.playlists = [];
  S.liked = new Set();
  updateAccBtn();
}

async function loadMe() {
  if (!S.token) return;
  const r = await api("/me");
  if (r.status === 401 || !r.d.ok) {
    clearAccount();
    return;
  }
  S.user = r.d.user;
  S.likes = (r.d.library && r.d.library.likes) || [];
  S.playlists = (r.d.library && r.d.library.playlists) || [];
  S.liked = new Set(S.likes.map((t) => String(t.id)));
  updateAccBtn();
}

function saveLib() {
  if (!S.token) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const r = await api("/library", {
      method: "POST",
      body: JSON.stringify({ likes: S.likes, playlists: S.playlists }),
    });
    if (!r.d.ok) toast("Не сохранилось: " + (r.d.error || ""));
  }, 600);
}

function slim(t) {
  return {
    id: t.id,
    title: t.title || "",
    artist: t.artist || "",
    album: t.album || "",
    duration_ms: t.duration_ms || 0,
    cover: t.cover || "",
    permalink: t.permalink || "",
    streamable: t.streamable !== false,
  };
}

function renderAcc() {
  const b = $("#acc-body");
  if (S.user) {
    b.innerHTML = `
      <div class="acc-card">
        <div class="acc-name">${esc(S.user.name || S.user.email)}</div>
        <div class="acc-email">${esc(S.user.email)}</div>
        <div class="acc-stats">
          <div class="acc-stat"><b>${S.likes.length}</b><span>лайков</span></div>
          <div class="acc-stat"><b>${S.playlists.length}</b><span>плейлистов</span></div>
        </div>
      </div>
      <div class="acc-actions">
        <button class="btn ghost" id="do-logout" type="button">Выйти из аккаунта</button>
        <a class="btn ghost" style="text-align:center;text-decoration:none" href="/" target="_blank" rel="noopener">Личный кабинет на сайте</a>
      </div>`;
    return;
  }
  b.innerHTML = `
    <div class="acc-field">Email<input id="acc-email" type="email" autocomplete="email" placeholder="you@example.com" /></div>
    <div class="acc-field">Пароль<input id="acc-pass" type="password" autocomplete="current-password" placeholder="••••••••" /></div>
    <div class="acc-actions">
      <button class="btn primary" id="do-login" type="button">Войти</button>
      <a class="btn ghost" style="text-align:center;text-decoration:none" href="/" target="_blank" rel="noopener">Регистрация на сайте</a>
    </div>
    <div class="msg" id="acc-msg"></div>
    <p class="muted" style="margin-top:14px;line-height:1.5">Регистрация — только на сайте. Здесь просто войди с тем же email и паролем.</p>`;
}

function openAcc() {
  renderAcc();
  $("#acc-sheet").classList.add("open");
}
function closeAcc() {
  $("#acc-sheet").classList.remove("open");
}

async function doLogin() {
  const email = ($("#acc-email").value || "").trim();
  const pass = $("#acc-pass").value || "";
  const msg = $("#acc-msg");
  if (!email || !pass) {
    msg.textContent = "Введите email и пароль";
    return;
  }
  const btn = $("#do-login");
  btn.disabled = true;
  const r = await api("/login", { method: "POST", body: JSON.stringify({ email, password: pass }) });
  btn.disabled = false;
  if (r.d.ok) {
    S.token = r.d.token;
    localStorage.setItem("bm_token", S.token);
    await loadMe();
    closeAcc();
    render();
    toast("Вход выполнен");
  } else {
    msg.textContent = r.d.error || "Не удалось войти";
  }
}

async function doLogout() {
  await api("/logout", { method: "POST", body: "{}" });
  clearAccount();
  closeAcc();
  render();
  toast("Вы вышли из аккаунта");
}

/* ---------- лайки и плейлисты ---------- */

function toggleLike(t) {
  if (!S.user) {
    openAcc();
    return;
  }
  const id = String(t.id);
  if (S.liked.has(id)) {
    S.likes = S.likes.filter((x) => String(x.id) !== id);
    S.liked.delete(id);
  } else {
    S.likes.unshift(slim(t));
    S.liked.add(id);
  }
  saveLib();
  render();
  updateNowUI();
}

function openPlSheet(track) {
  if (!S.user) {
    openAcc();
    return;
  }
  S.sheetTrack = track;
  renderPlSheet();
  $("#plsheet").classList.add("open");
}
function closePlSheet() {
  $("#plsheet").classList.remove("open");
  S.sheetTrack = null;
}
function renderPlSheet() {
  const box = $("#plsheet-list");
  box.innerHTML = S.playlists.length
    ? S.playlists.map(
        (p, i) =>
          `<button class="pick" data-pick="${i}" type="button">${esc(p.title || "Плейлист")} <span>${(p.tracks || []).length} тр.</span></button>`
      ).join("")
    : '<div class="empty">Плейлистов пока нет — создай ниже.</div>';
}
function addToPlaylist(idx) {
  const pl = S.playlists[idx];
  const t = S.sheetTrack;
  if (!pl || !t) return;
  if ((pl.tracks || []).some((x) => String(x.id) === String(t.id))) {
    toast("Уже в этом плейлисте");
    return;
  }
  pl.tracks = pl.tracks || [];
  pl.tracks.push(slim(t));
  saveLib();
  toast("Добавлено в «" + (pl.title || "плейлист") + "»");
  closePlSheet();
  render();
}
function createPlaylistWith() {
  const name = ($("#new-pl-name").value || "").trim();
  if (!name) {
    toast("Введите название плейлиста");
    return;
  }
  const pl = { id: "pl" + Date.now().toString(36), title: name, tracks: [] };
  if (S.sheetTrack) pl.tracks.push(slim(S.sheetTrack));
  S.playlists.push(pl);
  saveLib();
  $("#new-pl-name").value = "";
  toast("Плейлист «" + name + "» создан");
  closePlSheet();
  render();
}
function newPlaylistPrompt() {
  if (!S.user) {
    openAcc();
    return;
  }
  const name = window.prompt("Название плейлиста");
  if (!name || !name.trim()) return;
  S.playlists.push({ id: "pl" + Date.now().toString(36), title: name.trim().slice(0, 80), tracks: [] });
  saveLib();
  render();
  toast("Плейлист создан");
}

/* ---------- рендер ---------- */

function isCur(t) {
  const c = S.queue[S.qi];
  return !!(c && String(c.id) === String(t.id));
}

function rowsHtml(list) {
  return (
    (list || [])
      .map(
        (t, i) => `
      <div class="row ${isCur(t) ? "cur" : ""}" data-idx="${i}">
        <div class="rcover">${t.cover ? `<img src="${esc(t.cover)}" loading="lazy" alt="">` : "♪"}</div>
        <div class="rtxt">
          <div class="rt">${esc(t.title || "Без названия")}</div>
          <div class="ra">${esc(t.artist || "")}</div>
        </div>
        <button class="ico like ${S.liked.has(String(t.id)) ? "liked" : ""}" data-act="like" data-idx="${i}" type="button" aria-label="В избранное">♥</button>
        <button class="ico" data-act="pl" data-idx="${i}" type="button" aria-label="В плейлист">＋</button>
        <div class="rdur">${t.duration_ms ? fmtTime(t.duration_ms / 1000) : ""}</div>
      </div>`
      )
      .join("") || '<div class="empty">Пусто</div>'
  );
}

function render() {
  const v = $("#view");
  if (S.view.name === "playlist") {
    const pl = S.playlists[S.view.idx];
    if (!pl) {
      S.view = { name: "tab" };
      return render();
    }
    S.list = pl.tracks || [];
    v.innerHTML =
      `<div class="backrow"><button id="back-btn" type="button">← Назад</button><b>${esc(pl.title || "Плейлист")}</b></div>` +
      rowsHtml(S.list);
    return;
  }
  if (S.view.name === "scplaylist") {
    if (!S.view.tracks) {
      v.innerHTML = '<div class="empty">Загружаю плейлист…</div>';
      return;
    }
    S.list = S.view.tracks;
    v.innerHTML =
      `<div class="backrow"><button id="back-btn" type="button">← Назад</button><b>${esc(S.view.title || "Плейлист")}</b></div>` +
      rowsHtml(S.list);
    return;
  }

  if (S.tab === "home") {
    S.list = S.charts;
    v.innerHTML = `
      <div class="hero">
        <div class="k">твоя музыка</div>
        <h1>Broken Music</h1>
        <p>${S.user ? "Лайки и плейлисты синхронизируются с аккаунтом." : "Слушай бесплатно. Аккаунт (регистрация на сайте) — для лайков и плейлистов."}</p>
        <button class="btn primary" data-act="play-home" type="button">▶ Слушать</button>
      </div>
      <div class="section-head"><h2>Популярное сейчас</h2><span class="muted">${S.charts.length}</span></div>
      ${rowsHtml(S.charts)}`;
    return;
  }

  if (S.tab === "search") {
    v.innerHTML = `
      <div class="searchbar">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>
        <input id="q" type="search" placeholder="Трек, исполнитель…" value="${esc(S.search.q)}" autocomplete="off" />
      </div>
      <div id="sres"></div>`;
    renderSearchResults();
    const inp = $("#q");
    inp.addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = inp.value.trim();
      if (q.length < 2) {
        S.search.q = q;
        S.search.tracks = [];
        S.search.playlists = [];
        renderSearchResults();
        return;
      }
      searchTimer = setTimeout(() => runSearch(q), 500);
    });
    if (S.search.q && S.search.tracks.length) inp.blur();
    return;
  }

  if (S.tab === "likes") {
    if (!S.user) {
      v.innerHTML = `<div class="empty">Войди в аккаунт Broken Music, чтобы видеть любимые треки.<br><br><button class="btn primary" id="go-acc" type="button">Войти</button></div>`;
      return;
    }
    S.list = S.likes;
    v.innerHTML =
      `<div class="section-head"><h2>Любимое</h2><span class="muted">${S.likes.length}</span></div>` + rowsHtml(S.list);
    return;
  }

  if (S.tab === "playlists") {
    if (!S.user) {
      v.innerHTML = `<div class="empty">Войди в аккаунт Broken Music — здесь будут твои плейлисты.<br><br><button class="btn primary" id="go-acc" type="button">Войти</button></div>`;
      return;
    }
    v.innerHTML =
      `<div class="section-head"><h2>Плейлисты</h2><span class="muted">${S.playlists.length}</span></div>` +
      (S.playlists.length
        ? S.playlists
            .map((p, i) => {
              const cover = ((p.tracks || []).map((t) => t.cover).find(Boolean)) || "";
              return `<div class="pl-row" data-plidx="${i}"><div class="pc">${cover ? `<img src="${esc(cover)}" alt="">` : "♪"}</div><div class="rtxt"><div class="rt">${esc(p.title || "Плейлист")}</div><div class="ra">${(p.tracks || []).length} треков</div></div></div>`;
            })
            .join("")
        : '<div class="empty">Плейлистов пока нет.</div>') +
      `<button class="btn ghost sm" id="new-pl-tab" type="button" style="width:100%;margin-top:12px">＋ Новый плейлист</button>`;
    return;
  }
}

function renderSearchResults() {
  const box = $("#sres");
  if (!box) return;
  const { q, tracks, playlists, done } = S.search;
  if (!q || q.length < 2) {
    S.list = [];
    box.innerHTML = '<div class="empty">Введи название трека или исполнителя.</div>';
    return;
  }
  S.list = tracks;
  box.innerHTML = `
    ${
      playlists.length
        ? `<div class="section-head"><h2>Плейлисты</h2></div><div class="pcards">${playlists
            .map(
              (p) =>
                `<div class="pcard" data-scpl="${p.id}"><div class="pc">${p.cover ? `<img src="${esc(p.cover)}" alt="">` : ""}</div><div><div class="pt">${esc(p.title)}</div><div class="ps">${esc(p.user || "")}${p.track_count ? " · " + p.track_count : ""}</div></div></div>`
            )
            .join("")}</div>`
        : ""
    }
    <div class="section-head"><h2>Треки</h2><span class="muted">${tracks.length}</span></div>
    ${rowsHtml(tracks)}
    ${done ? "" : '<button class="btn ghost sm" id="more-btn" type="button" style="width:100%;margin-top:10px">Показать ещё</button>'}`;
}

async function runSearch(q) {
  S.search.q = q;
  const [tr, pl] = await Promise.all([
    api("/sc/search?q=" + encodeURIComponent(q) + "&offset=0"),
    api("/sc/search_playlists?q=" + encodeURIComponent(q) + "&offset=0"),
  ]);
  if (S.search.q !== q) return;
  S.search.tracks = (tr.d.ok && tr.d.tracks) || [];
  S.search.playlists = (pl.d.ok && pl.d.playlists) || [];
  S.search.offset = S.search.tracks.length;
  S.search.done = S.search.tracks.length < 30;
  renderSearchResults();
}

async function searchMore() {
  const q = S.search.q;
  if (!q || S.search.done) return;
  const r = await api("/sc/search?q=" + encodeURIComponent(q) + "&offset=" + S.search.offset);
  if (!r.d.ok) return;
  const more = r.d.tracks || [];
  S.search.tracks.push(...more.filter((t) => !S.search.tracks.some((x) => String(x.id) === String(t.id))));
  S.search.offset += more.length;
  if (more.length < 30) S.search.done = true;
  renderSearchResults();
}

async function openScPlaylist(id) {
  S.view = { name: "scplaylist", id, title: "", tracks: null };
  render();
  const r = await api("/sc/playlist?id=" + encodeURIComponent(id));
  if (S.view.name !== "scplaylist" || String(S.view.id) !== String(id)) return;
  if (r.d.ok && r.d.playlist) {
    S.view.title = r.d.playlist.title;
    S.view.tracks = r.d.playlist.tracks || [];
    render();
  } else {
    toast(r.d.error || "Не удалось загрузить плейлист");
    S.view = { name: "tab" };
    render();
  }
}

/* ---------- плеер ---------- */

function setCover(el, cover, fallbackText) {
  if (cover) {
    el.style.backgroundImage = 'url("' + String(cover).replace(/"/g, "%22") + '")';
    el.innerHTML = "";
  } else {
    el.style.backgroundImage = "";
    el.innerHTML = fallbackText || "♪";
  }
}

function updateIcons() {
  const ic = S.playing ? "⏸" : "▶";
  $("#mini-play").textContent = ic;
  $("#pl-play").textContent = ic;
}

function updateNowUI() {
  const t = S.queue[S.qi];
  const mini = $("#mini");
  if (!t) {
    mini.classList.add("hidden");
    return;
  }
  mini.classList.remove("hidden");
  $("#mini-title").textContent = t.title || "Без названия";
  $("#mini-artist").textContent = t.artist || "Broken Music";
  setCover($("#mini-cover"), t.cover, "♪");
  $("#pl-title").textContent = t.title || "Без названия";
  $("#pl-artist").textContent = t.artist || "";
  setCover($("#pl-cover"), t.cover, "♪");
  const liked = S.liked.has(String(t.id));
  const lb = $("#pl-like");
  lb.classList.toggle("liked", liked);
  lb.innerHTML = "♥ <span>" + (liked ? "В избранном" : "В избранное") + "</span>";
  $("#pl-seek").value = 0;
  $("#pl-cur").textContent = "0:00";
  $("#pl-dur").textContent = t.duration_ms ? fmtTime(t.duration_ms / 1000) : "0:00";
  updateIcons();
}

function setMediaSession(t) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title: t.title || "",
      artist: t.artist || "",
      album: t.album || "",
      artwork: t.cover ? [{ src: t.cover, sizes: "500x500", type: "image/jpeg" }] : [],
    });
    navigator.mediaSession.setActionHandler("play", () => audio.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => audio.pause());
    navigator.mediaSession.setActionHandler("previoustrack", () => prevTrack());
    navigator.mediaSession.setActionHandler("nexttrack", () => advance(false));
  } catch (e) { /* ignore */ }
}

function stopAudio() {
  if (hls) {
    try {
      hls.destroy();
    } catch (e) { /* ignore */ }
    hls = null;
  }
  try {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  } catch (e) { /* ignore */ }
}

async function loadAndPlay() {
  const t = S.queue[S.qi];
  if (!t) return;
  updateNowUI();
  const r = await api("/sc/stream?id=" + t.id);
  if (!r.d.ok) {
    toast(r.d.error || "Не удалось включить трек");
    return;
  }
  stopAudio();
  const cur = S.queue[S.qi];
  if (!cur || String(cur.id) !== String(t.id)) return;
  if (r.d.kind === "hls" && window.Hls && window.Hls.isSupported()) {
    hls = new window.Hls({ enableWorker: true });
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      audio.play().catch(() => {});
    });
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      if (data && data.fatal) toast("Ошибка потока");
    });
    hls.attachMedia(audio);
    hls.loadSource(r.d.url);
  } else {
    audio.src = r.d.url;
    audio.play().catch(() => {});
  }
  setMediaSession(t);
}

function playAt(list, idx) {
  if (!list || !list.length) return;
  S.queue = list.slice();
  S.qi = Math.max(0, Math.min(idx, S.queue.length - 1));
  loadAndPlay();
}

function advance(auto) {
  if (!S.queue.length) return;
  if (auto && S.repeat === 2) {
    loadAndPlay();
    return;
  }
  if (S.shuffle && S.queue.length > 1) {
    let n = S.qi;
    while (n === S.qi) n = Math.floor(Math.random() * S.queue.length);
    S.qi = n;
    loadAndPlay();
    return;
  }
  if (S.qi < S.queue.length - 1) {
    S.qi += 1;
    loadAndPlay();
    return;
  }
  if (S.repeat === 1) {
    S.qi = 0;
    loadAndPlay();
    return;
  }
  S.playing = false;
  updateIcons();
}

function prevTrack() {
  if (!S.queue.length) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  if (S.qi > 0) {
    S.qi -= 1;
    loadAndPlay();
  } else {
    try {
      audio.currentTime = 0;
    } catch (e) { /* ignore */ }
  }
}

function togglePlay() {
  if (!S.queue.length) return;
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

function updateSeek() {
  const t = S.queue[S.qi];
  if (!t) return;
  const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t.duration_ms || 0) / 1000;
  const pos = audio.currentTime || 0;
  $("#pl-cur").textContent = fmtTime(pos);
  $("#pl-dur").textContent = dur > 0 ? fmtTime(dur) : "0:00";
  if (!seekDragging) {
    const val = dur > 0 ? Math.round((pos / dur) * 1000) : 0;
    $("#pl-seek").value = val;
  }
}

/* ---------- события ---------- */

function bind() {
  document.querySelectorAll(".tab").forEach((b) => {
    b.addEventListener("click", () => {
      S.tab = b.dataset.tab;
      S.view = { name: "tab" };
      document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
      render();
    });
  });

  $("#acc-btn").addEventListener("click", openAcc);
  $("#acc-close").addEventListener("click", closeAcc);
  $("#acc-body").addEventListener("click", (e) => {
    if (e.target.closest("#do-login")) doLogin();
    else if (e.target.closest("#do-logout")) doLogout();
  });
  $("#plsheet-close").addEventListener("click", closePlSheet);
  $("#plsheet-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (b) addToPlaylist(Number(b.dataset.pick));
  });
  $("#new-pl-btn").addEventListener("click", createPlaylistWith);

  $("#view").addEventListener("click", (e) => {
    const likeBtn = e.target.closest('[data-act="like"]');
    if (likeBtn) {
      e.stopPropagation();
      const t = S.list[Number(likeBtn.dataset.idx)];
      if (t) toggleLike(t);
      return;
    }
    const plBtn = e.target.closest('[data-act="pl"]');
    if (plBtn) {
      e.stopPropagation();
      const t = S.list[Number(plBtn.dataset.idx)];
      if (t) openPlSheet(t);
      return;
    }
    const scpl = e.target.closest("[data-scpl]");
    if (scpl) {
      openScPlaylist(scpl.dataset.scpl);
      return;
    }
    const plRow = e.target.closest("[data-plidx]");
    if (plRow) {
      S.view = { name: "playlist", idx: Number(plRow.dataset.plidx) };
      render();
      return;
    }
    if (e.target.closest("#more-btn")) {
      searchMore();
      return;
    }
    if (e.target.closest("#go-acc")) {
      openAcc();
      return;
    }
    if (e.target.closest("#new-pl-tab")) {
      newPlaylistPrompt();
      return;
    }
    if (e.target.closest("#back-btn")) {
      S.view = { name: "tab" };
      render();
      return;
    }
    if (e.target.closest('[data-act="play-home"]')) {
      if (S.list.length) playAt(S.list, 0);
      return;
    }
    const row = e.target.closest(".row");
    if (row) {
      const idx = Number(row.dataset.idx);
      if (S.list[idx]) playAt(S.list, idx);
    }
  });

  $("#mini-open").addEventListener("click", () => $("#player").classList.add("open"));
  $("#mini-play").addEventListener("click", togglePlay);
  $("#mini-next").addEventListener("click", () => advance(false));
  $("#pl-close").addEventListener("click", () => $("#player").classList.remove("open"));
  $("#pl-play").addEventListener("click", togglePlay);
  $("#pl-next").addEventListener("click", () => advance(false));
  $("#pl-prev").addEventListener("click", prevTrack);
  $("#pl-shuffle").addEventListener("click", () => {
    S.shuffle = !S.shuffle;
    $("#pl-shuffle").classList.toggle("active", S.shuffle);
    toast(S.shuffle ? "Перемешивание включено" : "Перемешивание выключено");
  });
  $("#pl-repeat").addEventListener("click", () => {
    S.repeat = (S.repeat + 1) % 3;
    $("#pl-repeat").classList.toggle("active", S.repeat !== 0);
    $("#pl-rep-one").classList.toggle("hidden", S.repeat !== 2);
    toast(S.repeat === 0 ? "Повтор выключен" : S.repeat === 1 ? "Повтор всех" : "Повтор одного трека");
  });
  $("#pl-like").addEventListener("click", () => {
    const t = S.queue[S.qi];
    if (t) toggleLike(t);
  });
  $("#pl-add").addEventListener("click", () => {
    const t = S.queue[S.qi];
    if (t) openPlSheet(t);
  });

  const seek = $("#pl-seek");
  seek.addEventListener("input", () => {
    seekDragging = true;
  });
  seek.addEventListener("change", () => {
    seekDragging = false;
    const t = S.queue[S.qi];
    if (!t) return;
    const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t.duration_ms || 0) / 1000;
    if (dur > 0) {
      try {
        audio.currentTime = (seek.value / 1000) * dur;
      } catch (e) { /* ignore */ }
    }
  });

  audio.addEventListener("play", () => {
    S.playing = true;
    updateIcons();
  });
  audio.addEventListener("pause", () => {
    S.playing = false;
    updateIcons();
  });
  audio.addEventListener("ended", () => advance(true));
  audio.addEventListener("timeupdate", updateSeek);
  audio.addEventListener("error", () => {
    if (audio.src) toast("Ошибка воспроизведения");
  });
}

async function loadCharts() {
  const r = await api("/sc/charts");
  if (r.d.ok) {
    S.charts = r.d.tracks || [];
    if (S.tab === "home" && S.view.name === "tab") render();
  }
}

async function init() {
  updateAccBtn();
  bind();
  render();
  if (S.token) {
    await loadMe();
    render();
  }
  loadCharts();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/m/sw.js").catch(() => {});
  }
}

init();
