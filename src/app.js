/* Broken Music — фронтенд */
const TAURI = window.__TAURI__;
const invoke = TAURI.core.invoke;
const listen = TAURI.event.listen;

const $ = (sel) => document.querySelector(sel);

const S = {
  cfg: {
    has_token: false,
    login: "",
    volume: 0.8,
    last_folder: "",
    uid: 0,
    sc_has_token: false,
    sc_login: "",
    sc_uid: 0,
    provider: "yandex",
    vk_has_token: false,
    vk_name: "",
    vk_uid: 0,
  },
  provider: "yandex",
  scGuest: false,
  view: "home",
  queue: [],
  qi: -1,
  tracksView: [],
  localTracks: [],
  scCharts: [],
  scLikes: [],
  scPlaylists: [],
  vk: { myTracks: [], myOffset: 0, addedKeys: new Set(), playlists: [], popular: [] },
  playing: false,
  seekDragging: false,
  lastEndedHandled: true,
  loading: false,
  lastErr: "",
  playlists: [],
  yandexLikes: new Set(),
  scLiked: new Set(),
  currentKind: null,
  waveSession: "",
  waveMode: false,
  currentArtistId: 0,
  currentArtistName: "",
  artistTracksPage: 0,
  artistTracksTotal: 0,
  loadingMore: false,
  autoLoadFn: null,
  scSearch: { q: "", offset: 0 },
  vkSearch: { q: "", offset: 0 },
  shuffle: false,
  repeat: 0,
  backStack: [],
  viewSpec: null,
  backNav: false,
  lastSearchQ: "",
  queueOpen: false,
  plModalTrack: null,
};

const audio = document.getElementById("sc-audio");
let hls = null;

/* ---------- helpers ---------- */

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
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ":" + String(s).padStart(2, "0");
}

function hue(str) {
  let h = 0;
  for (let i = 0; i < String(str).length; i++) h = (h * 31 + String(str).charCodeAt(i)) % 360;
  return h;
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 4200);
}

function isYandex() {
  return S.provider === "yandex";
}

function isSc() {
  return S.provider === "sc";
}

function isVk() {
  return S.provider === "vk";
}

function isUrlTrack(t) {
  return !!(t && (t.sc || t.vk));
}

function hasYandex() {
  return !!S.cfg.has_token;
}

function hasVk() {
  return !!S.cfg.vk_has_token;
}

function connectedCount() {
  return (
    (S.cfg.has_token ? 1 : 0) +
    (S.cfg.sc_has_token ? 1 : 0) +
    (S.cfg.vk_has_token ? 1 : 0)
  );
}

function markSc(list) {
  return (list || []).map((t) => Object.assign({}, t, { sc: true }));
}

function markVk(list) {
  return (list || []).map((t) => Object.assign({}, t, { vk: true }));
}

function vkKey(t) {
  return ((t.artist || "") + "|" + (t.title || ""))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- навигация назад ---------- */

function markView(spec, keepSpec) {
  if (!S.backNav && S.viewSpec && S.viewSpec !== spec) {
    S.backStack.push(S.viewSpec);
    if (S.backStack.length > 40) S.backStack.shift();
  }
  S.backNav = false;
  if (!keepSpec) S.viewSpec = spec;
  updateBackBtn();
}

function updateBackBtn() {
  const b = $("#btn-back");
  if (b) b.disabled = !S.backStack.length;
}

function goBack() {
  const fn = S.backStack.pop();
  if (!fn) return;
  S.backNav = true;
  try {
    fn();
  } catch (e) { /* ignore */ }
  updateBackBtn();
}

function setPlayIcon(playing) {
  S.playing = !!playing;
  $("#btn-play .ic-play").classList.toggle("hidden", playing);
  $("#btn-play .ic-pause").classList.toggle("hidden", !playing);
}

function setLoading(on) {
  S.loading = !!on;
  $("#btn-play .spinner").classList.toggle("hidden", !on);
  $("#btn-play .ic-play").classList.toggle("hidden", on || S.playing);
  $("#btn-play .ic-pause").classList.toggle("hidden", on || !S.playing);
}

function setVolPct(pct, save) {
  pct = Math.max(0, Math.min(100, Math.round(pct)));
  const vol = $("#vol");
  vol.value = pct;
  vol.style.setProperty("--p", pct + "%");
  const label = $("#vol-val");
  if (label) label.textContent = pct + "%";
  const v = pct / 100;
  audio.volume = v;
  invoke("api_set_volume", { volume: v, save: !!save }).catch(() => {});
}

function applyTheme() {
  document.body.classList.remove("theme-sc", "theme-vk");
  document.querySelectorAll(".bg").forEach((el) => {
    el.classList.toggle("active", el.classList.contains("bg-yandex"));
  });
}

function isLiked(t) {
  if (!t || t.local) return false;
  if (t.vk) return S.vk.addedKeys.has(vkKey(t));
  return t.sc ? S.scLiked.has(String(t.id)) : S.yandexLikes.has(String(t.id));
}

function pushMiniState() {
  const cur = S.queue[S.qi];
  const prov = cur ? (cur.vk ? "vk" : cur.sc ? "sc" : "yandex") : "yandex";
  invoke("api_mini_update", {
    title: cur ? cur.title || "" : "",
    artist: cur ? cur.artist || "" : "",
    cover: cur ? cur.cover || "" : "",
    playing: !!S.playing,
    provider: prov,
    active: !!cur,
  }).catch(() => {});
}

function updateProviderUI() {
  const wave = $("#nav-wave");
  if (wave) wave.classList.toggle("hidden", !hasYandex());
  const lbl = $("#nav-likes-label");
  if (lbl) lbl.textContent = "Любимое";
  applyTheme();
}

function applyConfig() {
  const n = connectedCount();
  const first = S.cfg.login || S.cfg.sc_login || S.cfg.vk_name || "";
  $("#side-login").textContent = n ? "Аккаунты · " + n : "Аккаунты";
  $("#avatar").textContent = (first || "?").toUpperCase()[0];

  const names = [];
  if (hasYandex()) names.push("Яндекс");
  if (S.cfg.sc_has_token) names.push("SoundCloud");
  else if (S.scGuest) names.push("SoundCloud · гость");
  if (hasVk()) names.push("VK");
  const top = $("#top-login");
  top.innerHTML = `<button class="acct-chip" id="btn-accounts" type="button" title="Аккаунты и сервисы">${
    names.length ? esc(names.join(" · ")) : "Подключить сервисы"
  }</button>`;

  const vol = Math.round((S.cfg.volume != null ? S.cfg.volume : 0.8) * 100);
  $("#vol").value = vol;
  $("#vol").style.setProperty("--p", vol + "%");
  const volLabel = $("#vol-val");
  if (volLabel) volLabel.textContent = vol + "%";
  audio.volume = S.cfg.volume != null ? S.cfg.volume : 0.8;

  const lo = $("#btn-logout");
  lo.textContent = "Настроить";
  lo.classList.remove("hidden");
  $("#side-title").textContent = "Плейлисты";
}

function renderSidePlaylists() {
  const box = $("#side-playlists");
  const items = [];
  (S.playlists || [])
    .filter((p) => p.kind !== 3)
    .forEach((p) =>
      items.push(
        `<button class="pl-item" data-kind="${p.kind}" title="${esc(p.title)}"><span class="pl-name">${esc(p.title)}</span><span class="pl-src ym">Я</span><span class="pl-count">${p.track_count || ""}</span></button>`
      )
    );
  (S.scPlaylists || []).forEach((p) =>
    items.push(
      `<button class="pl-item" data-sc-playlist="${p.id}" title="${esc(p.title)}"><span class="pl-name">${esc(p.title)}</span><span class="pl-src sc">SC</span><span class="pl-count">${p.track_count || ""}</span></button>`
    )
  );
  (S.vk.playlists || []).forEach((p) =>
    items.push(
      `<button class="pl-item" data-vk-playlist="${p.id}" data-owner="${p.owner_id}" data-key="${esc(p.access_key || "")}" title="${esc(p.title)}"><span class="pl-name">${esc(p.title)}</span><span class="pl-src vk">VK</span><span class="pl-count">${p.track_count || ""}</span></button>`
    )
  );
  if (!items.length) {
    box.innerHTML =
      '<div class="side-empty">Плейлистов нет. Подключи сервис в «Аккаунтах» — или создай плейлист.</div>';
    return;
  }
  box.innerHTML = items.join("");
}

/* ---------- auth overlays ---------- */

function showAuth(message) {
  $("#auth").classList.remove("hidden");
  const box = $("#device-box");
  if (box) {
    box.classList.add("hidden");
    $("#device-msg").textContent = "";
  }
  if (message) $("#auth-msg").textContent = message;
}

function hideAuth() {
  $("#auth").classList.add("hidden");
  $("#auth-msg").textContent = "";
}

function showScAuth(message) {
  $("#sc-auth").classList.remove("hidden");
  if (message) $("#sc-auth-msg").textContent = message;
}

function hideScAuth() {
  $("#sc-auth").classList.add("hidden");
  $("#sc-auth-msg").textContent = "";
}

function showVkAuth(message) {
  $("#vk-auth").classList.remove("hidden");
  if (message) $("#vk-auth-msg").textContent = message;
}

function hideVkAuth() {
  $("#vk-auth").classList.add("hidden");
  $("#vk-auth-msg").textContent = "";
}

/* ---------- entry ---------- */

async function loadPlaylists() {
  try {
    S.playlists = await invoke("api_playlists");
  } catch (e) {
    S.playlists = [];
  }
  renderSidePlaylists();
}

async function loadEverything() {
  const jobs = [];
  if (hasYandex()) {
    jobs.push(
      invoke("api_me")
        .then((me) => {
          if (me && me.ok) {
            S.cfg.login = me.login || S.cfg.login;
            S.cfg.uid = me.uid || S.cfg.uid;
          }
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_playlists")
        .then((r) => {
          S.playlists = r || [];
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_likes_ids")
        .then((ids) => {
          S.yandexLikes = new Set(ids || []);
        })
        .catch(() => {})
    );
  }
  if (S.cfg.sc_has_token) {
    jobs.push(
      invoke("api_sc_me")
        .then((me) => {
          if (me && me.ok) {
            S.cfg.sc_login = me.username || S.cfg.sc_login;
            S.cfg.sc_uid = me.id || S.cfg.sc_uid;
          }
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_sc_likes")
        .then((r) => {
          S.scLikes = markSc(r || []);
          S.scLiked = new Set(S.scLikes.map((t) => String(t.id)));
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_sc_playlists")
        .then((r) => {
          S.scPlaylists = r || [];
        })
        .catch(() => {})
    );
  }
  jobs.push(
    invoke("api_sc_charts")
      .then((r) => {
        S.scCharts = markSc(r || []);
      })
      .catch(() => {})
  );
  if (hasVk()) {
    jobs.push(
      invoke("api_vk_me")
        .then((me) => {
          if (me && me.ok) {
            S.cfg.vk_name = me.name || S.cfg.vk_name;
            S.cfg.vk_uid = me.id || S.cfg.vk_uid;
          }
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_vk_playlists")
        .then((r) => {
          S.vk.playlists = r || [];
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_vk_tracks", { offset: 0 })
        .then((r) => {
          S.vk.myTracks = markVk(r || []);
          S.vk.myOffset = S.vk.myTracks.length;
          S.vk.addedKeys = new Set(S.vk.myTracks.map((t) => vkKey(t)));
        })
        .catch(() => {})
    );
    jobs.push(
      invoke("api_vk_popular")
        .then((r) => {
          S.vk.popular = markVk(r || []);
        })
        .catch(() => {})
    );
  } else {
    S.vk.playlists = [];
    S.vk.myTracks = [];
    S.vk.popular = [];
    S.vk.addedKeys = new Set();
  }
  await Promise.allSettled(jobs);
  applyConfig();
  renderSidePlaylists();
  updateProviderUI();
}

async function refreshAll() {
  S.backStack = [];
  S.viewSpec = null;
  updateBackBtn();
  await loadEverything();
  openHome();
}

async function enterApp() {
  hideAuth();
  await refreshAll();
}

async function enterSc() {
  hideScAuth();
  await refreshAll();
}

async function enterVk() {
  hideVkAuth();
  await refreshAll();
}

/* ---------- views ---------- */

function setActiveNav(name) {
  document.querySelectorAll(".nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.action === name);
  });
}

function loadingBlock(text) {
  return `<div class="loading-block">${esc(text)}</div>`;
}

function errorBlock(text) {
  return `<div class="error-block">${esc(text)}</div>`;
}

function coverMini(url, seed) {
  if (url) return `<img src="${esc(url)}" alt="" loading="lazy" />`;
  return `<div class="ph-mini" style="--h:${hue(seed)}">♪</div>`;
}

function coverBig(url, seed) {
  if (url) return `<img src="${esc(url)}" alt="" />`;
  return `<div class="ph-big" style="--h:${hue(seed)}">♪</div>`;
}

function rowHtml(t, i) {
  const liked = isLiked(t);
  const likeTitle = t.vk
    ? liked
      ? "Убрать из моей музыки"
      : "В мою музыку"
    : liked
    ? "Убрать из избранного"
    : "В избранное";
  const likeBtn = t.local
    ? ""
    : `<button class="row-btn heart ${liked ? "liked" : ""}" data-act="like" type="button" title="${likeTitle}">♥</button>`;
  const plBtn = t.local
    ? ""
    : `<button class="row-btn pl" data-act="playlist" type="button" title="В плейлист"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h11M4 11h11M4 16h7"/><path d="M18 12v7M14.5 15.5h7"/></svg></button>`;
  const linked = !t.sc && !t.vk;
  const srcChip = t.local
    ? ""
    : t.sc
    ? '<span class="src-chip sc">SC</span>'
    : t.vk
    ? '<span class="src-chip vk">VK</span>'
    : '<span class="src-chip ym">Я</span>';
  const artistHtml =
    t.artist_id && linked
      ? `<span class="link-artist" data-artist-id="${t.artist_id}">${esc(t.artist || "—")}</span>`
      : esc(t.artist || "—");
  const albumHtml =
    t.album_id && linked
      ? `<span class="link-artist" data-album-id="${t.album_id}">${esc(t.album || "")}</span>`
      : esc(t.album || "");
  return `
    <div class="track-row" data-idx="${i}" data-id="${esc(t.id)}" data-sc="${t.sc ? "1" : "0"}" data-vk="${t.vk ? "1" : "0"}">
      <div class="tr-num"><span class="n">${i + 1}</span></div>
      <div class="tr-main">
        <div class="tr-cover">${coverMini(t.cover, t.title || t.id)}</div>
        <div class="tr-text">
          <div class="tr-title">${esc(t.title || "Без названия")}</div>
          <div class="tr-artist">${srcChip}${artistHtml}</div>
        </div>
      </div>
      <div class="tr-album">${albumHtml}</div>
      <div class="tr-actions">
        ${plBtn}${likeBtn}
        <button class="row-btn add" data-act="queue" type="button" title="В очередь">+</button>
      </div>
      <div class="tr-dur">${t.duration_ms ? fmtTime(t.duration_ms / 1000) : "—"}</div>
    </div>`;
}

async function openHome() {
  markView(() => openHome());
  S.view = "home";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("home");
  const cards = [];
  if (hasYandex()) {
    cards.push(`
    <div class="card" data-kind="3">
      <div class="card-cover">
        <div class="ph-big" style="--h:270;background:linear-gradient(140deg,#7c5cff,#22d3ee)">♥</div>
      </div>
      <div class="card-title">Мне нравится</div>
      <div class="card-sub">Яндекс Музыка · любимые треки</div>
    </div>`);
  }
  if (S.cfg.sc_has_token) {
    cards.push(`
    <div class="card" data-sc-action="likes">
      <div class="card-cover">
        <div class="ph-big" style="--h:24;background:linear-gradient(140deg,#ff7a1a,#ff3d6e)">♥</div>
      </div>
      <div class="card-title">Мне нравится</div>
      <div class="card-sub">SoundCloud · лайки</div>
    </div>`);
  }
  if (hasVk()) {
    cards.push(`
    <div class="card" data-vk-action="my">
      <div class="card-cover">
        <div class="ph-big" style="--h:212;background:linear-gradient(140deg,#2c7bff,#6b3dff)">♪</div>
      </div>
      <div class="card-title">Моя музыка</div>
      <div class="card-sub">VK Музыка · коллекция</div>
    </div>`);
  }
  (S.playlists || [])
    .filter((p) => p.kind !== 3)
    .forEach((p) => {
      cards.push(`
      <div class="card" data-kind="${p.kind}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">Яндекс${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`);
    });
  (S.scPlaylists || []).forEach((p) => {
    cards.push(`
      <div class="card" data-sc-playlist="${p.id}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">SoundCloud${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`);
  });
  (S.vk.playlists || []).forEach((p) => {
    cards.push(`
      <div class="card" data-vk-playlist="${p.id}" data-owner="${p.owner_id}" data-key="${esc(p.access_key || "")}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">VK Музыка${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`);
  });

  const pop = [...(S.scCharts || []), ...(S.vk.popular || [])];
  S.tracksView = pop;
  const rows = pop.map((t, i) => rowHtml(t, i)).join("");
  const heroHtml = hasYandex()
    ? `
    <div class="hero">
      <div class="hero-copy">
        <div class="hero-kicker">персональная станция</div>
        <h1>Моя волна</h1>
        <p>Бесконечный поток музыки под твой вкус — из Яндекс Музыки.</p>
        <button class="btn primary" data-action="play-wave">▶ Слушать волну</button>
      </div>
      <div class="hero-art">♪</div>
    </div>`
    : `
    <div class="hero">
      <div class="hero-copy">
        <div class="hero-kicker">твоя музыка</div>
        <h1>Broken Music</h1>
        <p>Музыка из всех сервисов в одном месте.</p>
        <button class="btn primary" data-action="play-first">▶ Слушать</button>
      </div>
      <div class="hero-art">♪</div>
    </div>`;

  $("#content").innerHTML = `
    ${heroHtml}
    <div class="section-head"><h2>Моя библиотека</h2><span class="muted">${cards.length}</span></div>
    ${
      cards.length
        ? `<div class="grid">${cards.join("")}</div>`
        : `<div class="empty">Пока пусто. Нажми «Аккаунты» справа вверху и подключи Яндекс Музыку, SoundCloud или VK.</div>`
    }
    ${
      pop.length
        ? `<div class="section-head"><h2>Популярное сейчас</h2><span class="muted">${pop.length}</span></div><div class="track-table">${rows}</div>`
        : ""
    }`;
  updateActiveRow();
}

async function openLikes() {
  markView(() => openLikes());
  S.view = "likes";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("likes");
  $("#content").innerHTML = loadingBlock("Загружаю любимое…");
  const all = [];
  if (hasYandex()) {
    try {
      const pl = await invoke("api_playlist", { kind: 3 });
      all.push(...(pl.tracks || []));
    } catch (e) { /* ignore */ }
  }
  if (S.cfg.sc_has_token) {
    if (!S.scLikes.length) {
      try {
        S.scLikes = markSc(await invoke("api_sc_likes"));
        S.scLiked = new Set(S.scLikes.map((t) => String(t.id)));
      } catch (e) { /* ignore */ }
    }
    all.push(...(S.scLikes || []));
  }
  if (hasVk()) all.push(...(S.vk.myTracks || []));
  if (!all.length) {
    $("#content").innerHTML = errorBlock("Пока пусто — лайкай треки, и они появятся здесь.");
    return;
  }
  S.tracksView = all;
  renderTrackList("Любимое", "", all, "Все сервисы · " + all.length + " треков");
  setActiveNav("likes");
}

/* ---------- аккаунты и сервисы ---------- */

function accRow(id, title, status, connected) {
  return `
    <div class="acc-row">
      <div class="acc-info">
        <div class="acc-title">${title}</div>
        <div class="acc-status">${esc(status)}</div>
      </div>
      <div class="acc-actions">
        ${
          connected
            ? `<button class="btn ghost sm" data-acc="logout" data-svc="${id}" type="button">Выйти</button>`
            : `<button class="btn primary sm" data-acc="login" data-svc="${id}" type="button">Войти</button>`
        }
      </div>
    </div>`;
}

function renderAccountsModal() {
  const rows = [];
  rows.push(
    accRow("ym", "Яндекс Музыка", hasYandex() ? S.cfg.login || "подключено" : "не подключён", hasYandex())
  );
  rows.push(
    accRow(
      "sc",
      "SoundCloud",
      S.cfg.sc_has_token
        ? S.cfg.sc_login || "подключён"
        : S.scGuest
        ? "гостевой режим"
        : "не подключён",
      !!S.cfg.sc_has_token
    )
  );
  rows.push(
    accRow("vk", "VK Музыка", hasVk() ? S.cfg.vk_name || "подключено" : "не подключён", hasVk())
  );
  $("#acc-list").innerHTML = rows.join("");
}

function openAccountsModal() {
  renderAccountsModal();
  $("#acc-modal").classList.remove("hidden");
}

function closeAccountsModal() {
  $("#acc-modal").classList.add("hidden");
}

async function accAction(svc, act) {
  if (act === "login") {
    closeAccountsModal();
    if (svc === "ym") showAuth("");
    else if (svc === "sc") showScAuth("");
    else if (svc === "vk") showVkAuth("");
    return;
  }
  try {
    if (svc === "ym") {
      await invoke("api_logout");
      S.cfg.has_token = false;
      S.cfg.login = "";
      S.cfg.uid = 0;
      S.playlists = [];
      S.yandexLikes = new Set();
    } else if (svc === "sc") {
      await invoke("api_sc_logout");
      S.cfg.sc_has_token = false;
      S.cfg.sc_login = "";
      S.cfg.sc_uid = 0;
      S.scGuest = false;
      S.scLikes = [];
      S.scPlaylists = [];
      S.scLiked = new Set();
    } else if (svc === "vk") {
      await invoke("api_vk_logout");
      S.cfg.vk_has_token = false;
      S.cfg.vk_name = "";
      S.cfg.vk_uid = 0;
      S.vk = { myTracks: [], myOffset: 0, addedKeys: new Set(), playlists: [], popular: [] };
    }
    toast("Выход выполнен");
    await refreshAll();
    renderAccountsModal();
  } catch (e) {
    toast("Не удалось: " + e);
  }
}

async function openYandexPlaylist(kind) {
  markView(() => openYandexPlaylist(kind));
  S.view = "playlist";
  S.currentKind = kind;
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav(kind === 3 ? "likes" : null);
  $("#content").innerHTML = loadingBlock("Загружаю плейлист…");
  try {
    const pl = await invoke("api_playlist", { kind });
    S.tracksView = pl.tracks || [];
    renderTrackList(
      pl.title || (kind === 3 ? "Мне нравится" : "Плейлист"),
      pl.cover,
      S.tracksView,
      "Плейлист Яндекс Музыки"
    );
    setActiveNav(kind === 3 ? "likes" : null);
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить плейлист: " + e);
  }
}

async function openWave() {
  markView(() => openWave());
  S.view = "wave";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("wave");
  $("#content").innerHTML = loadingBlock("Настраиваю волну…");
  try {
    const res = await invoke("api_wave_start");
    const tracks = res.tracks || [];
    S.waveSession = res.session_id || "";
    S.tracksView = tracks;
    if (tracks.length) {
      renderTrackList(
        "Моя волна",
        "",
        tracks,
        "Персональная станция · " + tracks.length + " треков"
      );
      setActiveNav("wave");
      S.waveMode = true;
      if (S.waveSession) {
        S.autoLoadFn = loadMoreWave;
        addLoadMore("wave-more");
      }
      return true;
    }
    $("#content").innerHTML = errorBlock("Волна пуста — попробуй позже");
    return false;
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось включить волну: " + e);
    return false;
  }
}

async function extendWave() {
  try {
    const played = S.queue.map((t) => t.id);
    const res = await invoke("api_wave_more", { sessionId: S.waveSession, queue: played });
    if (res.session_id) S.waveSession = res.session_id;
    const fresh = (res.tracks || []).filter((t) => !S.queue.some((q) => q.id === t.id));
    if (!fresh.length) return false;
    S.queue.push(...fresh);
    if (S.view === "wave") {
      const prevLen = S.tracksView.length;
      S.tracksView = S.queue.slice();
      const table = document.querySelector("#content .track-table");
      if (table) {
        table.insertAdjacentHTML(
          "beforeend",
          fresh.map((t, i) => rowHtml(t, prevLen + i)).join("")
        );
        const cnt = document.querySelector(".list-actions .muted");
        if (cnt) cnt.textContent = S.tracksView.length + " треков";
        updateActiveRow();
      }
    } else {
      S.tracksView = S.queue.slice();
    }
    toast("Волна продолжается");
    return true;
  } catch (e) {
    return false;
  }
}

function openHomeSc() {
  markView(() => openHomeSc());
  S.view = "sc-home";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("home");
  const cards = [];
  if (S.cfg.sc_has_token) {
    cards.push(`
      <div class="card" data-sc-action="likes">
        <div class="card-cover">
          <div class="ph-big" style="--h:18;background:linear-gradient(140deg,#ff5500,#ff3d6e)">♥</div>
        </div>
        <div class="card-title">Мне нравится</div>
        <div class="card-sub">Лайки в SoundCloud</div>
      </div>`);
  }
  (S.scPlaylists || []).forEach((p) => {
    cards.push(`
      <div class="card" data-sc-playlist="${p.id}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">${esc(p.user || "")}${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`);
  });

  const charts = S.scCharts || [];
  S.tracksView = charts;
  const rows = charts.map((t, i) => rowHtml(t, i)).join("");

  $("#content").innerHTML = `
    <div class="hero sc">
      <div class="hero-copy">
        <div class="hero-kicker">soundcloud</div>
        <h1>SoundCloud</h1>
        <p>${
          S.cfg.sc_has_token
            ? "Твои лайки, плейлисты и то, что сейчас популярно."
            : "Миллионы независимых треков. Войди, чтобы видеть свои лайки и плейлисты."
        }</p>
        ${
          S.cfg.sc_has_token
            ? ""
            : '<button class="btn primary" data-action="sc-auth">Войти в SoundCloud</button>'
        }
      </div>
      <div class="hero-art">☁</div>
    </div>
    ${
      cards.length
        ? `<div class="section-head"><h2>Моя библиотека</h2></div><div class="grid">${cards.join("")}</div>`
        : ""
    }
    <div class="section-head"><h2>Популярное сейчас</h2><span class="muted">${charts.length}</span></div>
    <div class="track-table">${rows || '<div class="empty">Не удалось загрузить чарты</div>'}</div>`;
  updateActiveRow();
}

/* ---------- VK Музыка ---------- */

async function openHomeVk(soft) {
  if (!S.cfg.vk_has_token) {
    showVkAuth("");
    return;
  }
  if (!soft) markView(() => openHomeVk());
  S.view = "vk-home";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("home");

  const cards = [];
  cards.push(`
    <div class="card" data-vk-action="my">
      <div class="card-cover">
        <div class="ph-big" style="--h:212;background:linear-gradient(140deg,#2c7bff,#6b3dff)">♪</div>
      </div>
      <div class="card-title">Моя музыка</div>
      <div class="card-sub">${
        S.vk.myTracks.length ? S.vk.myTracks.length + "+ треков" : "Треки из вашей коллекции"
      }</div>
    </div>`);
  (S.vk.playlists || []).forEach((p) => {
    cards.push(`
      <div class="card" data-vk-playlist="${p.id}" data-owner="${p.owner_id}" data-key="${esc(p.access_key || "")}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">${p.track_count ? p.track_count + " тр." : "Плейлист"}</div>
      </div>`);
  });

  const pop = S.vk.popular || [];
  S.tracksView = pop;
  const rows = pop.map((t, i) => rowHtml(t, i)).join("");
  $("#content").innerHTML = `
    <div class="hero vk">
      <div class="hero-copy">
        <div class="hero-kicker">vk музыка</div>
        <h1>VK Музыка</h1>
        <p>Твоя музыка, плейлисты и поиск — без рекламных вставок.</p>
        <button class="btn primary" data-action="play-first">▶ Играть популярное</button>
      </div>
      <div class="hero-art">♫</div>
    </div>
    <div class="section-head"><h2>Моя библиотека</h2></div>
    <div class="grid">${cards.join("")}</div>
    <div class="section-head"><h2>Популярное сейчас</h2><span class="muted">${pop.length}</span></div>
    <div class="track-table">${rows || '<div class="empty">Не удалось загрузить популярное</div>'}</div>`;
  updateActiveRow();
}

async function openVkMy(soft) {
  if (!S.cfg.vk_has_token) {
    showVkAuth("");
    return;
  }
  if (!soft) markView(() => openVkMy());
  S.view = "vk-my";
  S.waveMode = false;
  S.autoLoadFn = null;
  S.currentKind = null;
  setActiveNav("likes");
  if (!S.vk.myTracks.length) {
    $("#content").innerHTML = loadingBlock("Загружаю мою музыку…");
    try {
      const list = markVk(await invoke("api_vk_tracks", { offset: 0 }));
      S.vk.myTracks = list;
      S.vk.myOffset = list.length;
      S.vk.addedKeys = new Set(list.map((t) => vkKey(t)));
    } catch (e) {
      $("#content").innerHTML = errorBlock("Не удалось загрузить мою музыку: " + e);
      return;
    }
  }
  S.tracksView = S.vk.myTracks.slice();
  const hasMore = S.vk.myTracks.length > 0 && S.vk.myTracks.length % 100 === 0;
  renderTrackList("Моя музыка", "", S.tracksView, "VK Музыка · мои треки", {
    moreAction: hasMore ? "vk-my-more" : "",
  });
  setActiveNav("likes");
  if (hasMore) S.autoLoadFn = loadMoreVkMy;
}

async function loadMoreVkMy() {
  if (S.loadingMore || !S.cfg.vk_has_token) return;
  S.loadingMore = true;
  try {
    const more = markVk(await invoke("api_vk_tracks", { offset: S.vk.myOffset }));
    if (more && more.length) {
      S.vk.myTracks.push(...more.filter((t) => !S.vk.myTracks.some((x) => x.id === t.id)));
      S.vk.myOffset += more.length;
      more.forEach((t) => S.vk.addedKeys.add(vkKey(t)));
    }
    const fresh = (more || []).filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (fresh.length) appendTrackRows(fresh);
    if (!more || more.length < 100) {
      removeLoadMore();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить: " + e);
  }
  S.loadingMore = false;
}

async function openVkPlaylist(id, ownerId, accessKey) {
  markView(() => openVkPlaylist(id, ownerId, accessKey));
  S.view = "vk-playlist";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav(null);
  $("#content").innerHTML = loadingBlock("Загружаю плейлист…");
  try {
    const pl = await invoke("api_vk_playlist", {
      ownerId: Number(ownerId) || S.cfg.vk_uid,
      playlistId: Number(id),
      accessKey: accessKey || "",
    });
    S.tracksView = markVk(pl.tracks || []);
    renderTrackList(pl.title || "Плейлист", pl.cover || "", S.tracksView, "VK Музыка · плейлист");
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить плейлист: " + e);
  }
}

async function vkSearchMore() {
  if (S.loadingMore || !S.vkSearch.q) return;
  S.loadingMore = true;
  try {
    const more = markVk(
      await invoke("api_vk_search", { text: S.vkSearch.q, offset: S.vkSearch.offset })
    );
    const fresh = (more || []).filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (fresh.length) {
      appendTrackRows(fresh);
      S.vkSearch.offset += (more || []).length;
    }
    if (!more || more.length < 40) {
      removeLoadMore();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить поиск: " + e);
  }
  S.loadingMore = false;
}

async function openScLikes() {
  if (!S.cfg.sc_has_token) {
    toast("Войди в SoundCloud, чтобы видеть лайки");
    showScAuth("");
    return;
  }
  markView(() => openScLikes());
  S.view = "sc-likes";
  S.currentKind = null;
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("likes");
  $("#content").innerHTML = loadingBlock("Загружаю лайки…");
  try {
    const list = markSc(await invoke("api_sc_likes"));
    S.scLikes = list;
    S.scLiked = new Set(list.map((t) => String(t.id)));
    S.tracksView = list;
    renderTrackList("Мне нравится · SoundCloud", "", list, "SoundCloud · лайки");
    setActiveNav("likes");
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить лайки: " + e);
  }
}

async function openScPlaylist(id) {
  markView(() => openScPlaylist(id));
  S.view = "sc-playlist";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav(null);
  $("#content").innerHTML = loadingBlock("Загружаю плейлист…");
  try {
    const pl = await invoke("api_sc_playlist", { id: Number(id) });
    S.tracksView = markSc(pl.tracks);
    renderTrackList(pl.title, pl.cover, S.tracksView, "SoundCloud · плейлист");
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить плейлист: " + e);
  }
}

async function openArtist(id) {
  markView(() => openArtist(id));
  S.view = "artist";
  S.waveMode = false;
  S.autoLoadFn = null;
  S.currentArtistId = Number(id) || 0;
  setActiveNav(null);
  $("#content").innerHTML = loadingBlock("Загружаю исполнителя…");
  try {
    const a = await invoke("api_artist", { artistId: Number(id) });
    S.currentArtistId = a.id || Number(id);
    S.currentArtistName = a.name || "";
    S.tracksView = a.tracks || [];
    S.artistTracksPage = 0;
    S.artistTracksTotal = a.tracks_total || S.tracksView.length;
    renderArtist(a);
    if (S.tracksView.length < S.artistTracksTotal) {
      S.autoLoadFn = loadMoreArtistTracks;
    }
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить исполнителя: " + e);
  }
}

function renderArtist(a) {
  const albums = (a.albums || [])
    .map(
      (al) => `
      <div class="card" data-album-id="${al.id}">
        <div class="card-cover">${coverBig(al.cover, al.title)}</div>
        <div class="card-title">${esc(al.title)}</div>
        <div class="card-sub">${al.year || ""}${al.track_count ? (al.year ? " · " : "") + al.track_count + " тр." : ""}</div>
      </div>`
    )
    .join("");
  const similar = (a.similar || [])
    .map(
      (s) => `
      <div class="card similar" data-artist-id="${s.id}">
        <div class="card-cover">${coverBig(s.cover, s.name)}</div>
        <div class="card-title">${esc(s.name)}</div>
        <div class="card-sub">исполнитель</div>
      </div>`
    )
    .join("");
  const rows = (a.tracks || []).map((t, i) => rowHtml(t, i)).join("");
  const albumsCount = a.albums_total || (a.albums || []).length;
  const tracksCount = a.tracks_total || (a.tracks || []).length;
  $("#content").innerHTML = `
    <div class="artist-head">
      <div class="artist-cover">${
        a.cover
          ? `<img src="${esc(a.cover)}" alt="">`
          : `<div class="ph-big" style="--h:${hue(a.name)}">♪</div>`
      }</div>
      <div class="artist-meta">
        <div class="kicker">исполнитель</div>
        <h1>${esc(a.name || "Исполнитель")}</h1>
        <div class="list-actions">
          <button class="btn primary" data-action="play-first">▶ Слушать</button>
          <button class="btn ghost" data-action="shuffle-play">Перемешать</button>
          <button class="btn ghost" data-action="artist-wave">Волна исполнителя</button>
        </div>
      </div>
    </div>
    ${
      albums
        ? `<div class="section-head"><h2>Альбомы</h2><span class="muted">${albumsCount}</span></div><div class="grid">${albums}</div>`
        : ""
    }
    ${
      similar
        ? `<div class="section-head"><h2>Похожие исполнители</h2><span class="muted">${(a.similar || []).length}</span></div><div class="grid">${similar}</div>`
        : ""
    }
    <div class="section-head"><h2>Треки</h2><span class="muted" id="artist-tracks-count">${tracksCount}</span></div>
    <div class="track-table artist-tracks-table">${rows || '<div class="empty">Нет треков</div>'}</div>
    ${
      S.tracksView.length < S.artistTracksTotal
        ? '<div class="load-more-wrap"><button class="btn ghost" data-action="artist-more" type="button">Показать ещё</button></div>'
        : ""
    }`;
  updateActiveRow();
}

async function loadMoreArtistTracks() {
  if (S.loadingMore || !S.currentArtistId) return;
  if (S.tracksView.length >= S.artistTracksTotal) return;
  S.loadingMore = true;
  try {
    const page = S.artistTracksPage + 1;
    const res = await invoke("api_artist_tracks", { artistId: S.currentArtistId, page });
    S.artistTracksPage = page;
    if (res.total) S.artistTracksTotal = res.total;
    const fresh = (res.tracks || []).filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (fresh.length) {
      const prevLen = S.tracksView.length;
      S.tracksView.push(...fresh);
      const table = document.querySelector("#content .artist-tracks-table");
      if (table) {
        table.insertAdjacentHTML(
          "beforeend",
          fresh.map((t, i) => rowHtml(t, prevLen + i)).join("")
        );
      }
      const cnt = document.querySelector("#artist-tracks-count");
      if (cnt) cnt.textContent = S.artistTracksTotal;
      updateActiveRow();
    }
    if (S.tracksView.length >= S.artistTracksTotal || !fresh.length) {
      removeLoadMore();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить треки: " + e);
  }
  S.loadingMore = false;
}

async function openAlbum(id) {
  markView(() => openAlbum(id));
  S.view = "album";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav(null);
  $("#content").innerHTML = loadingBlock("Загружаю альбом…");
  try {
    const al = await invoke("api_album", { albumId: Number(id) });
    S.tracksView = al.tracks || [];
    const meta = ["Альбом", al.artist, al.year ? String(al.year) : ""]
      .filter(Boolean)
      .join(" · ");
    renderTrackList(al.title || "Альбом", al.cover, S.tracksView, meta);
  } catch (e) {
    $("#content").innerHTML = errorBlock("Не удалось загрузить альбом: " + e);
  }
}

async function openArtistWave() {
  const id = S.currentArtistId;
  const name = S.currentArtistName || "исполнителя";
  if (!id) return;
  markView(S.viewSpec, true);
  S.autoLoadFn = null;
  try {
    const res = await invoke("api_artist_wave", { artistId: id });
    S.waveSession = res.session_id || "";
    S.waveMode = true;
    S.tracksView = res.tracks || [];
    renderTrackList(
      "Волна: " + name,
      "",
      S.tracksView,
      "Волна по исполнителю · " + S.tracksView.length + " треков"
    );
    if (S.tracksView.length) playAt(S.tracksView, 0);
    if (S.waveSession) {
      S.autoLoadFn = loadMoreWave;
      addLoadMore("wave-more");
    }
  } catch (e) {
    toast("Не удалось включить волну: " + e);
  }
}

function addLoadMore(action) {
  const table = document.querySelector("#content .track-table");
  if (!table || document.querySelector("#content .load-more-wrap")) return;
  table.insertAdjacentHTML(
    "afterend",
    `<div class="load-more-wrap"><button class="btn ghost" data-action="${action}" type="button">Показать ещё</button></div>`
  );
}

function appendTrackRows(fresh) {
  const table = document.querySelector("#content .track-table");
  if (!table || !fresh.length) return;
  const prevLen = S.tracksView.length;
  S.tracksView.push(...fresh);
  table.insertAdjacentHTML(
    "beforeend",
    fresh.map((t, i) => rowHtml(t, prevLen + i)).join("")
  );
  const cnt = document.querySelector("#content .list-actions .muted, #content .search-count");
  if (cnt) cnt.textContent = S.tracksView.length + " треков";
  updateActiveRow();
}

function removeLoadMore() {
  const wrap = document.querySelector("#content .load-more-wrap");
  if (wrap) wrap.remove();
}

async function loadMoreWave() {
  if (S.loadingMore || !S.waveSession || !S.waveMode) return;
  S.loadingMore = true;
  try {
    const ids = S.tracksView.map((t) => t.id);
    const res = await invoke("api_wave_more", { sessionId: S.waveSession, queue: ids });
    if (res.session_id) S.waveSession = res.session_id;
    const fresh = (res.tracks || []).filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (fresh.length) {
      const prevLen = S.tracksView.length;
      S.tracksView.push(...fresh);
      const table = document.querySelector("#content .track-table");
      if (table) {
        table.insertAdjacentHTML(
          "beforeend",
          fresh.map((t, i) => rowHtml(t, prevLen + i)).join("")
        );
      }
      const cnt = document.querySelector("#content .list-actions .muted");
      if (cnt) cnt.textContent = S.tracksView.length + " треков";
      updateActiveRow();
    } else {
      const wrap = document.querySelector("#content .load-more-wrap");
      if (wrap) wrap.remove();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить волну: " + e);
  }
  S.loadingMore = false;
}

async function scSearchMore() {
  if (S.loadingMore || !S.scSearch.q) return;
  S.loadingMore = true;
  try {
    const more = markSc(
      await invoke("api_sc_search", { text: S.scSearch.q, offset: S.scSearch.offset })
    );
    const fresh = (more || []).filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (fresh.length) {
      const prevLen = S.tracksView.length;
      S.tracksView.push(...fresh);
      const table = document.querySelector("#content .track-table");
      if (table) {
        table.insertAdjacentHTML(
          "beforeend",
          fresh.map((t, i) => rowHtml(t, prevLen + i)).join("")
        );
      }
      S.scSearch.offset += more.length;
      const cnt = document.querySelector("#content .search-count");
      if (cnt) cnt.textContent = S.tracksView.length + " треков";
      updateActiveRow();
    }
    if (!more || more.length < 30) {
      const wrap = document.querySelector("#content .load-more-wrap");
      if (wrap) wrap.remove();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить поиск: " + e);
  }
  S.loadingMore = false;
}

function renderScSearch(q, tracks, playlists) {
  S.tracksView = tracks;
  const plCards = (playlists || [])
    .map(
      (p) => `
      <div class="card" data-sc-playlist="${p.id}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">${esc(p.user || "")}${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`
    )
    .join("");
  const rows = tracks.map((t, i) => rowHtml(t, i)).join("");
  $("#content").innerHTML = `
    <div class="search-head">
      <div class="kicker">SoundCloud · поиск</div>
      <h1>${esc(q)}</h1>
    </div>
    ${
      plCards
        ? `<div class="section-head"><h2>Плейлисты</h2><span class="muted">${(playlists || []).length}</span></div><div class="grid">${plCards}</div>`
        : ""
    }
    <div class="section-head"><h2>Треки</h2><span class="muted search-count">${tracks.length} треков</span></div>
    <div class="track-table">${rows || '<div class="empty">Ничего не найдено</div>'}</div>
    ${
      tracks.length >= 30
        ? '<div class="load-more-wrap"><button class="btn ghost" data-action="sc-search-more" type="button">Показать ещё</button></div>'
        : ""
    }`;
  updateActiveRow();
}

async function doSearch(q) {
  q = (q || "").trim();
  if (!q) return;
  S.lastSearchQ = q;
  if (S.view !== "search") markView(() => doSearch(S.lastSearchQ));
  S.view = "search";
  S.waveMode = false;
  S.autoLoadFn = null;
  S.loadingMore = false;
  setActiveNav("search");

  if (/(^https?:\/\/)?(www\.|on\.)?soundcloud\.com\//i.test(q)) {
    const url = q.startsWith("http") ? q : "https://" + q;
    $("#content").innerHTML = loadingBlock("Открываю ссылку SoundCloud…");
    try {
      const res = await invoke("api_sc_resolve", { url });
      if (res.kind === "track" && res.track) {
        const list = markSc([res.track]);
        S.tracksView = list;
        S.autoLoadFn = null;
        renderTrackList(res.track.title, res.track.cover, list, "SoundCloud · по ссылке");
        playAt(list, 0);
        return;
      }
      if (res.kind === "playlist" && res.playlist_id) {
        await openScPlaylist(res.playlist_id);
        return;
      }
      toast("Ссылка открыта, но это не трек и не плейлист");
    } catch (e) {
      $("#content").innerHTML = errorBlock("Не удалось открыть ссылку: " + e);
    }
    return;
  }

  $("#content").innerHTML = loadingBlock("Ищу «" + q + "»…");
  try {
    const ymP = hasYandex() ? invoke("api_search", { text: q }).catch(() => []) : Promise.resolve([]);
    const scP = invoke("api_sc_search", { text: q, offset: 0 }).catch(() => []);
    const scPlP = invoke("api_sc_search_playlists", { text: q, offset: 0 }).catch(() => []);
    const vkP = hasVk() ? invoke("api_vk_search", { text: q, offset: 0 }).catch(() => []) : Promise.resolve([]);
    const [ym, sc, pls, vkRes] = await Promise.all([ymP, scP, scPlP, vkP]);
    const tracks = [...(ym || []), ...markSc(sc || []), ...markVk(vkRes || [])];
    S.searchState = {
      q,
      scOffset: (sc || []).length,
      scDone: !sc || sc.length < 30,
      vkOffset: (vkRes || []).length,
      vkDone: !hasVk() || (vkRes || []).length < 40,
    };
    S.tracksView = tracks;
    renderSearchAll(q, tracks, pls || []);
    if (!S.searchState.scDone || !S.searchState.vkDone) {
      S.autoLoadFn = searchMoreAll;
    }
  } catch (e) {
    $("#content").innerHTML = errorBlock("Поиск не удался: " + e);
  }
  setActiveNav("search");
}

function renderSearchAll(q, tracks, playlists) {
  const plCards = (playlists || [])
    .map(
      (p) => `
      <div class="card" data-sc-playlist="${p.id}">
        <div class="card-cover">${coverBig(p.cover, p.title)}</div>
        <div class="card-title">${esc(p.title)}</div>
        <div class="card-sub">SoundCloud${p.track_count ? " · " + p.track_count + " тр." : ""}</div>
      </div>`
    )
    .join("");
  const rows = tracks.map((t, i) => rowHtml(t, i)).join("");
  const more = S.searchState && (!S.searchState.scDone || !S.searchState.vkDone);
  $("#content").innerHTML = `
    <div class="search-head">
      <div class="kicker">поиск по всем сервисам</div>
      <h1>${esc(q)}</h1>
    </div>
    ${
      plCards
        ? `<div class="section-head"><h2>Плейлисты SoundCloud</h2><span class="muted">${(playlists || []).length}</span></div><div class="grid">${plCards}</div>`
        : ""
    }
    <div class="section-head"><h2>Треки</h2><span class="muted search-count">${tracks.length} треков</span></div>
    <div class="track-table">${rows || '<div class="empty">Ничего не найдено</div>'}</div>
    ${
      more
        ? '<div class="load-more-wrap"><button class="btn ghost" data-action="search-more" type="button">Показать ещё</button></div>'
        : ""
    }`;
  updateActiveRow();
}

async function searchMoreAll() {
  const st = S.searchState;
  if (S.loadingMore || !st || !st.q) return;
  S.loadingMore = true;
  try {
    const scP = st.scDone ? Promise.resolve(null) : invoke("api_sc_search", { text: st.q, offset: st.scOffset }).catch(() => null);
    const vkP =
      st.vkDone || !hasVk()
        ? Promise.resolve(null)
        : invoke("api_vk_search", { text: st.q, offset: st.vkOffset }).catch(() => null);
    const [sc, vk] = await Promise.all([scP, vkP]);
    const fresh = [];
    if (sc) {
      st.scOffset += sc.length;
      if (sc.length < 30) st.scDone = true;
      fresh.push(...markSc(sc));
    }
    if (vk) {
      st.vkOffset += vk.length;
      if (vk.length < 40) st.vkDone = true;
      fresh.push(...markVk(vk));
    }
    const uniq = fresh.filter((t) => !S.tracksView.some((x) => x.id === t.id));
    if (uniq.length) appendTrackRows(uniq);
    if (st.scDone && st.vkDone) {
      removeLoadMore();
      S.autoLoadFn = null;
    }
  } catch (e) {
    toast("Не удалось догрузить: " + e);
  }
  S.loadingMore = false;
}

function renderTrackList(title, cover, tracks, subtitle, opts) {
  opts = opts || {};
  const rows = (tracks || []).map((t, i) => rowHtml(t, i)).join("");
  $("#content").innerHTML = `
    <div class="list-head">
      <div class="list-cover">${coverBig(cover, title)}</div>
      <div class="list-meta">
        <div class="kicker">${esc(subtitle || "")}</div>
        <h1>${esc(title)}</h1>
        <div class="list-actions">
          <button class="btn primary" data-action="play-first">▶ Играть</button>
          <button class="btn ghost" data-action="shuffle-play" title="Перемешать и включить">Перемешать</button>
          <span class="muted">${(tracks || []).length} треков</span>
        </div>
      </div>
    </div>
    <div class="track-table">
      ${(tracks || []).length ? rows : '<div class="empty">Здесь пока нет треков</div>'}
    </div>
    ${
      opts.moreAction
        ? `<div class="load-more-wrap"><button class="btn ghost" data-action="${opts.moreAction}" type="button">Показать ещё</button></div>`
        : ""
    }`;
  updateActiveRow();
}

/* ---------- local files ---------- */

function toLocalEntries(tracks) {
  return (tracks || []).map((t) => ({
    id: "local:" + t.path,
    title: t.name,
    artist: t.path,
    album: "",
    duration_ms: 0,
    cover: "",
    local: true,
    path: t.path,
  }));
}

function renderLocal() {
  S.tracksView = S.localTracks;
  const rows = S.localTracks.map((t, i) => rowHtml(t, i)).join("");
  $("#content").innerHTML = `
    <div class="local-head">
      <h1>Локальные файлы</h1>
      <div class="local-path">
        <input id="local-path" placeholder="Путь к папке, например D:\\Music" value="${esc(S.cfg.last_folder || "")}" />
        <button class="btn ghost" data-action="local-scan" type="button">Добавить папку</button>
      </div>
      <p class="local-hint">Можно перетащить папку прямо в окно. Поддерживаются mp3, flac, wav, ogg.</p>
    </div>
    <div class="track-table">
      ${S.localTracks.length ? rows : '<div class="empty">Добавь папку с музыкой — треки появятся здесь</div>'}
    </div>`;
  updateActiveRow();
}

async function scanLocal(path) {
  path = (path || "").trim();
  if (!path) {
    toast("Укажи путь к папке");
    return false;
  }
  try {
    const tracks = await invoke("api_local_scan", { path });
    S.cfg.last_folder = path;
    S.localTracks = toLocalEntries(tracks);
    toast(tracks.length ? "Найдено треков: " + tracks.length : "В папке нет поддерживаемых файлов");
    if (S.view === "local") renderLocal();
    return true;
  } catch (e) {
    toast("Папка не добавлена: " + e);
    return false;
  }
}

async function openLocal() {
  markView(() => openLocal());
  S.view = "local";
  S.waveMode = false;
  S.autoLoadFn = null;
  setActiveNav("local");
  if (!S.localTracks.length && S.cfg.last_folder) {
    try {
      const tracks = await invoke("api_local_refresh");
      S.localTracks = toLocalEntries(tracks);
    } catch (e) { /* ignore */ }
  }
  renderLocal();
}

/* ---------- playback ---------- */

function updateActiveRow() {
  const cur = S.queue[S.qi];
  const curId = cur ? cur.id : null;
  document.querySelectorAll("#content .track-row").forEach((row) => {
    row.classList.toggle("playing", !!curId && row.dataset.id === String(curId));
  });
}

async function toggleLike(t) {
  if (!t || t.local) return;
  if (t.vk) {
    if (!S.cfg.vk_has_token) {
      showVkAuth("");
      return;
    }
    const key = vkKey(t);
    const added = S.vk.addedKeys.has(key);
    try {
      if (added) {
        const own = (S.vk.myTracks || []).find((m) => vkKey(m) === key) || t;
        await invoke("api_vk_set_added", {
          ownerId: own.owner_id,
          audioId: own.audio_id,
          added: false,
        });
        S.vk.addedKeys.delete(key);
        S.vk.myTracks = (S.vk.myTracks || []).filter((m) => vkKey(m) !== key);
        toast("Убрано из моей музыки");
      } else {
        await invoke("api_vk_set_added", {
          ownerId: t.owner_id,
          audioId: t.audio_id,
          added: true,
        });
        S.vk.addedKeys.add(key);
        toast("Добавлено в мою музыку");
      }
      updateRowButtons();
      if (S.view === "vk-my" && added) openVkMy(true);
    } catch (e) {
      toast("Не удалось: " + e);
    }
    return;
  }
  if (t.sc) {
    if (!S.cfg.sc_has_token) {
      toast("Войди в SoundCloud, чтобы лайкать треки");
      showScAuth("");
      return;
    }
    const id = String(t.id);
    const liked = S.scLiked.has(id);
    try {
      await invoke("api_sc_set_like", { trackId: t.id, liked: !liked });
      if (liked) S.scLiked.delete(id);
      else S.scLiked.add(id);
      toast(liked ? "Убрано из избранного" : "Добавлено в избранное");
      updateRowButtons();
      if (S.view === "sc-likes" && liked) openScLikes();
    } catch (e) {
      toast("Не удалось: " + e);
    }
    return;
  }
  if (!S.cfg.has_token) {
    showAuth("");
    return;
  }
  const id = String(t.id);
  const liked = S.yandexLikes.has(id);
  try {
    await invoke("api_set_like", { trackKey: id, liked: !liked });
    if (liked) S.yandexLikes.delete(id);
    else S.yandexLikes.add(id);
    toast(liked ? "Убрано из избранного" : "Добавлено в избранное");
    updateRowButtons();
    if (S.view === "playlist" && S.currentKind === 3 && liked) openYandexPlaylist(3);
  } catch (e) {
    toast("Не удалось: " + e);
  }
}

function addToQueue(t) {
  if (!t) return;
  if (!S.queue.length) {
    playAt([t], 0);
    return;
  }
  S.queue.push(t);
  toast("Добавлено в очередь");
  renderQueue();
}

function shufflePlayList() {
  if (!S.tracksView.length) return;
  const list = S.tracksView.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  playAt(list, 0);
  if (list.length > 1) toast("Случайный порядок");
}

function updateRowButtons() {
  document.querySelectorAll("#content .track-row").forEach((row) => {
    const btn = row.querySelector(".heart");
    if (!btn) return;
    const id = row.dataset.id;
    let liked;
    if (row.dataset.vk === "1") {
      const t = S.tracksView[parseInt(row.dataset.idx, 10)];
      liked = t ? S.vk.addedKeys.has(vkKey(t)) : false;
      btn.title = liked ? "Убрать из моей музыки" : "В мою музыку";
    } else {
      liked = row.dataset.sc === "1" ? S.scLiked.has(id) : S.yandexLikes.has(id);
      btn.title = liked ? "Убрать из избранного" : "В избранное";
    }
    btn.classList.toggle("liked", liked);
  });
  updateNowLike();
}

function updateNowLike() {
  const btn = $("#btn-like-current");
  if (!btn) return;
  const cur = S.queue[S.qi];
  btn.classList.toggle("hidden", !cur);
  const liked = !!cur && isLiked(cur);
  btn.classList.toggle("liked", liked);
  btn.disabled = !cur || !!cur.local;
  btn.title = cur && cur.vk
    ? liked
      ? "Убрать из моей музыки"
      : "В мою музыку"
    : liked
    ? "Убрать из избранного"
    : "В избранное";
}

function updateNow(t) {
  $("#now-title").textContent = t.title || "Без названия";
  $("#now-artist").textContent = t.artist || "Broken Music";
  document.title = (t.title ? t.title + " — " : "") + "Broken Music";
  const nc = $("#now-cover");
  if (t.cover) {
    nc.style.backgroundImage = 'url("' + String(t.cover).replace(/"/g, "%22") + '")';
    nc.innerHTML = "";
  } else {
    nc.style.backgroundImage = "linear-gradient(140deg,#2a1a33,#171122)";
    nc.innerHTML = "<span>♪</span>";
  }
  updateNowLike();
}

function playAt(list, idx) {
  if (!list || !list.length) return;
  S.queue = list.slice();
  S.qi = idx;
  S.lastEndedHandled = true;
  playCurrent();
  renderQueue();
}

async function playCurrent() {
  const t = S.queue[S.qi];
  if (!t) return;
  updateNow(t);
  pushMiniState();
  setPlayIcon(false);
  setLoading(true);
  updateActiveRow();
  if (isUrlTrack(t)) await playUrlTrack(t);
  else await playRodio(t);
  updateActiveRow();
  renderQueue();
}

async function playRodio(t) {
  stopUrl();
  try {
    if (t.local) await invoke("api_local_play", { path: t.path });
    else
      await invoke("api_play", {
        trackKey: t.id,
        title: t.title || "",
        artist: t.artist || "",
        cover: t.cover || "",
      });
    setLoading(false);
    setPlayIcon(true);
  } catch (e) {
    setLoading(false);
    toast("Не удалось включить: " + e);
  }
}

async function playUrlTrack(t) {
  try {
    await invoke("api_stop");
  } catch (e) { /* ignore */ }
  stopUrl();
  try {
    const info = t.vk
      ? await invoke("api_vk_stream", {
          ownerId: t.owner_id,
          audioId: t.audio_id,
          accessKey: t.access_key || "",
        })
      : await invoke("api_sc_stream", { trackId: t.id });
    audio.volume = S.cfg.volume != null ? S.cfg.volume : 0.8;
    const label = t.vk ? "VK" : "SoundCloud";
    if (info.kind === "hls" && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ enableWorker: true });
      hls.on(window.Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(info.url);
      });
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        setLoading(false);
        setPlayIcon(true);
        audio.play().catch(() => {});
      });
      hls.on(window.Hls.Events.ERROR, (_e, data) => {
        if (data && data.fatal) {
          setLoading(false);
          setPlayIcon(false);
          toast("Ошибка потока " + label);
        }
      });
      hls.attachMedia(audio);
    } else {
      audio.src = info.url;
      audio.load();
      setLoading(false);
      setPlayIcon(true);
      audio.play().catch(() => {});
    }
  } catch (e) {
    setLoading(false);
    toast("Не удалось включить: " + e);
  }
}

function stopUrl() {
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

function stopPlayback() {
  invoke("api_pause").catch(() => {});
  stopUrl();
  setPlayIcon(false);
  setLoading(false);
  pushMiniState();
}

function resetNow() {
  $("#now-title").textContent = "Ничего не играет";
  $("#now-artist").textContent = "Broken Music";
  document.title = "Broken Music";
  const nc = $("#now-cover");
  nc.style.backgroundImage = "linear-gradient(140deg,#2a1a33,#171122)";
  nc.innerHTML = "<span>♪</span>";
  updateNowLike();
}

/* ---------- переход к следующему / повтор / перемешивание ---------- */

async function advance(auto) {
  if (!S.queue.length) return;
  S.lastEndedHandled = true;

  if (auto && S.repeat === 2) {
    playCurrent();
    return;
  }
  if (S.shuffle) {
    if (S.queue.length === 1) {
      if (S.repeat === 1 || auto) playCurrent();
      return;
    }
    let n = S.qi;
    for (let i = 0; i < 15 && n === S.qi; i++) {
      n = Math.floor(Math.random() * S.queue.length);
    }
    S.qi = n;
    playCurrent();
    return;
  }
  if (S.qi >= 0 && S.qi < S.queue.length - 1) {
    S.qi += 1;
    playCurrent();
    return;
  }
  if (S.waveMode && hasYandex()) {
    const ok = await extendWave();
    if (ok && S.qi < S.queue.length - 1) {
      S.qi += 1;
      playCurrent();
      return;
    }
  }
  if (S.repeat === 1) {
    S.qi = 0;
    playCurrent();
    return;
  }
  setPlayIcon(false);
}

function prevTrack() {
  if (!S.queue.length) return;
  S.lastEndedHandled = true;
  if (S.qi > 0) {
    S.qi -= 1;
    playCurrent();
  } else {
    playCurrent();
  }
}

function openLyricsPanel() {
  const cur = S.queue[S.qi];
  if (!cur) {
    toast("Ничего не играет");
    return;
  }
  if (cur.sc || cur.vk || cur.local) {
    toast("Тексты песен доступны для Яндекс Музыки");
    return;
  }
  $("#lyrics-title").textContent =
    (cur.title || "Текст песни") + (cur.artist ? " — " + cur.artist : "");
  $("#lyrics-text").textContent = "Загружаю текст…";
  $("#lyrics").classList.remove("hidden");
  invoke("api_lyrics", { trackKey: cur.id })
    .then((res) => {
      if (res.has) $("#lyrics-text").textContent = res.text;
      else if (res.subscriber_only)
        $("#lyrics-text").textContent = "Текст доступен с подпиской Яндекс Плюс.";
      else $("#lyrics-text").textContent = "Текст не найден для этого трека.";
    })
    .catch((e) => {
      $("#lyrics-text").textContent = "Не удалось загрузить текст: " + e;
    });
}

/* ---------- очередь ---------- */

function renderQueue() {
  const panel = $("#queue-panel");
  if (!panel || panel.classList.contains("hidden")) return;
  const list = $("#qp-list");
  const cnt = $("#qp-count");
  if (cnt) cnt.textContent = S.queue.length ? "· " + S.queue.length : "";
  if (!S.queue.length) {
    list.innerHTML = '<div class="empty">Очередь пуста</div>';
    return;
  }
  list.innerHTML = S.queue
    .map(
      (t, i) => `
      <div class="qp-item ${i === S.qi ? "current" : ""}" draggable="true" data-qidx="${i}">
        <span class="qp-grip" title="Перетащить">⋮⋮</span>
        <div class="qp-cover">${coverMini(t.cover, t.title || t.id)}</div>
        <div class="qp-text">
          <div class="qp-name">${esc(t.title || "Без названия")}</div>
          <div class="qp-artist">${esc(t.artist || "")}</div>
        </div>
        <button class="qp-remove" data-qremove="${i}" type="button" title="Убрать из очереди">✕</button>
      </div>`
    )
    .join("");
}

function toggleQueue(force) {
  const panel = $("#queue-panel");
  if (!panel) return;
  const open = force != null ? !!force : panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !open);
  S.queueOpen = open;
  $("#btn-queue").classList.toggle("active", open);
  if (open) renderQueue();
}

function moveQueueItem(from, to) {
  const len = S.queue.length;
  if (from === to || from < 0 || from >= len || to < 0 || to >= len) return;
  const qi = S.qi;
  const [item] = S.queue.splice(from, 1);
  S.queue.splice(to, 0, item);
  if (qi === from) S.qi = to;
  else if (from < qi && to >= qi) S.qi = qi - 1;
  else if (from > qi && to <= qi) S.qi = qi + 1;
  renderQueue();
  updateActiveRow();
}

function removeQueueItem(i) {
  if (i < 0 || i >= S.queue.length) return;
  const wasCur = i === S.qi;
  S.queue.splice(i, 1);
  if (wasCur) {
    if (!S.queue.length) {
      S.qi = -1;
      stopPlayback();
      resetNow();
    } else {
      S.qi = Math.min(i, S.queue.length - 1);
      S.lastEndedHandled = true;
      playCurrent();
    }
  } else if (i < S.qi) {
    S.qi -= 1;
  }
  renderQueue();
  updateActiveRow();
}

function clearQueue() {
  S.queue = [];
  S.qi = -1;
  S.lastEndedHandled = true;
  stopPlayback();
  resetNow();
  renderQueue();
  updateActiveRow();
  toast("Очередь очищена");
}

function shuffleQueue() {
  if (S.queue.length < 2) return;
  const cur = S.queue[S.qi];
  const rest = S.queue.filter((_, i) => i !== S.qi);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  S.queue = cur ? [cur, ...rest] : rest;
  S.qi = cur ? 0 : -1;
  renderQueue();
  toast("Очередь перемешана");
}

/* ---------- добавление в плейлист ---------- */

function openPlaylistModal(t) {
  if (!t || t.local) return;
  S.plModalTrack = t;
  $("#pl-modal-title").textContent = "В плейлист: " + (t.title || "трек");
  $("#pl-new-name").value = "";
  $("#pl-modal").classList.remove("hidden");
  renderPlaylistModal();
}

function closePlaylistModal() {
  $("#pl-modal").classList.add("hidden");
  S.plModalTrack = null;
}

function renderPlaylistModal() {
  const t = S.plModalTrack;
  if (!t) return;
  const box = $("#pl-modal-list");
  const createBox = $("#pl-modal-create");
  createBox.classList.add("hidden");

  if (t.sc) {
    if (!S.cfg.sc_has_token) {
      box.innerHTML =
        '<div class="empty">Войди в SoundCloud, чтобы добавлять треки в плейлисты</div>';
      return;
    }
    const list = S.scPlaylists || [];
    box.innerHTML = list.length
      ? list
          .map(
            (p) =>
              `<button class="pl-pick" type="button" data-pl-kind="sc" data-pl-id="${p.id}"><span class="pl-pick-name">${esc(p.title)}</span><span class="pl-pick-count">${p.track_count || 0}</span></button>`
          )
          .join("")
      : '<div class="empty">Плейлистов пока нет</div>';
    return;
  }
  if (t.vk) {
    const list = S.vk.playlists || [];
    box.innerHTML = list.length
      ? list
          .map(
            (p) =>
              `<button class="pl-pick" type="button" data-pl-kind="vk" data-pl-id="${p.id}" data-pl-owner="${p.owner_id}" data-pl-key="${esc(p.access_key || "")}"><span class="pl-pick-name">${esc(p.title)}</span><span class="pl-pick-count">${p.track_count || 0}</span></button>`
          )
          .join("")
      : '<div class="empty">Плейлистов нет — создайте плейлист в VK</div>';
    return;
  }
  if (!S.cfg.has_token) {
    box.innerHTML =
      '<div class="empty">Войди в Яндекс Музыку, чтобы добавлять треки в плейлисты</div>';
    return;
  }
  const list = (S.playlists || []).filter((p) => p.kind !== 3);
  box.innerHTML = list.length
    ? list
        .map(
          (p) =>
            `<button class="pl-pick" type="button" data-pl-kind="ym" data-pl-id="${p.kind}"><span class="pl-pick-name">${esc(p.title)}</span><span class="pl-pick-count">${p.track_count || 0}</span></button>`
        )
        .join("")
    : '<div class="empty">Плейлистов пока нет — создайте новый ниже</div>';
  createBox.classList.remove("hidden");
}

async function addTrackToPickedPlaylist(btn) {
  const t = S.plModalTrack;
  if (!t) return;
  const kind = btn.dataset.plKind;
  btn.disabled = true;
  try {
    if (kind === "ym") {
      await invoke("api_playlist_add_track", {
        kind: parseInt(btn.dataset.plId, 10),
        trackKey: t.id,
      });
    } else if (kind === "sc") {
      await invoke("api_sc_playlist_add", {
        playlistId: Number(btn.dataset.plId),
        trackId: t.id,
      });
    } else if (kind === "vk") {
      await invoke("api_vk_playlist_add", {
        playlistId: Number(btn.dataset.plId),
        ownerId: Number(btn.dataset.plOwner),
        audioId: t.audio_id,
        accessKey: btn.dataset.plKey || "",
      });
    }
    const nm = btn.querySelector(".pl-pick-name");
    toast("Добавлено в «" + (nm ? nm.textContent : "плейлист") + "»");
    closePlaylistModal();
    loadPlaylists().catch(() => {});
    if (kind === "vk" && S.cfg.vk_has_token) {
      invoke("api_vk_playlists")
        .then((r) => {
          S.vk.playlists = r || [];
          renderSidePlaylists();
        })
        .catch(() => {});
    }
  } catch (e) {
    toast("Не удалось: " + e);
    btn.disabled = false;
  }
}

async function createPlaylistAndAdd() {
  const t = S.plModalTrack;
  if (!t) return;
  const name = ($("#pl-new-name").value || "").trim();
  if (!name) {
    toast("Введите название плейлиста");
    return;
  }
  const btn = $("#pl-new-btn");
  btn.disabled = true;
  try {
    const card = await invoke("api_playlist_create", { title: name });
    await invoke("api_playlist_add_track", { kind: card.kind, trackKey: t.id });
    toast("Создан плейлист «" + (card.title || name) + "» и добавлен трек");
    closePlaylistModal();
    loadPlaylists();
  } catch (e) {
    toast("Не удалось: " + e);
  }
  btn.disabled = false;
}

/* ---------- progress ---------- */

function updateProgress(st) {
  const dur = st.duration || 0;
  const pos = st.position || 0;
  if (!S.seekDragging) {
    const seek = $("#seek");
    const val = dur > 0 ? Math.min(1000, Math.round((pos / dur) * 1000)) : 0;
    seek.value = val;
    seek.style.setProperty("--p", val / 10 + "%");
    $("#t-cur").textContent = fmtTime(pos);
    $("#t-dur").textContent = dur > 0 ? fmtTime(dur) : "0:00";
  }
}

function updateScProgress() {
  const cur = S.queue[S.qi];
  if (!cur || !isUrlTrack(cur)) return;
  const dur =
    isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : (cur.duration_ms || 0) / 1000;
  const pos = audio.currentTime || 0;
  if (!S.seekDragging) {
    const seek = $("#seek");
    const val = dur > 0 ? Math.min(1000, Math.round((pos / dur) * 1000)) : 0;
    seek.value = val;
    seek.style.setProperty("--p", val / 10 + "%");
    $("#t-cur").textContent = fmtTime(pos);
    $("#t-dur").textContent = dur > 0 ? fmtTime(dur) : "0:00";
  }
}

async function poll() {
  try {
    const st = await invoke("api_player_state");
    const cur = S.queue[S.qi];
    if (cur && isUrlTrack(cur)) return;
    updateProgress(st);
    setLoading(!!st.loading);
    setPlayIcon(!!st.playing);
    if (st.error && st.error !== S.lastErr) {
      toast(st.error);
      S.lastErr = st.error;
    }
    if (S.loading) return;
    if (st.ended) {
      if (!S.lastEndedHandled) {
        advance(true);
      }
    } else {
      S.lastEndedHandled = false;
    }
  } catch (e) { /* ignore */ }
}

/* ---------- global bindings ---------- */

let searchTimer = null;

function bindGlobal() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const a = btn.dataset.action;
      if (a === "home") {
        openHome();
      } else if (a === "wave" && hasYandex()) {
        const ok = await openWave();
        if (ok && S.tracksView.length) playAt(S.tracksView, 0);
      } else if (a === "likes") {
        openLikes();
      } else if (a === "search") {
        $("#search-input").focus();
      } else if (a === "local") {
        openLocal();
      }
    });
  });

  $("#top-login").addEventListener("click", (e) => {
    if (e.target.closest("#btn-accounts")) openAccountsModal();
  });

  $("#side-playlists").addEventListener("click", (e) => {
    const b = e.target.closest(".pl-item");
    if (!b) return;
    if (b.dataset.scPlaylist) openScPlaylist(b.dataset.scPlaylist);
    else if (b.dataset.vkPlaylist)
      openVkPlaylist(b.dataset.vkPlaylist, b.dataset.owner, b.dataset.key);
    else if (b.dataset.kind) openYandexPlaylist(parseInt(b.dataset.kind, 10));
  });

  $("#btn-logout").addEventListener("click", () => {
    openAccountsModal();
  });

  /* Аккаунты и сервисы */
  $("#acc-close").addEventListener("click", closeAccountsModal);
  $("#acc-modal").addEventListener("click", (e) => {
    if (e.target.id === "acc-modal") closeAccountsModal();
  });
  $("#acc-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-acc]");
    if (b) accAction(b.dataset.svc, b.dataset.acc);
  });

  $("#search-input").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    if (q.length < 2) return;
    searchTimer = setTimeout(() => doSearch(q), 500);
  });

  $("#search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(searchTimer);
      doSearch(e.target.value);
    }
  });

  const contentEl = document.querySelector(".content");
  contentEl.addEventListener("scroll", () => {
    if (!S.autoLoadFn || S.loadingMore) return;
    if (contentEl.scrollTop + contentEl.clientHeight >= contentEl.scrollHeight - 280) {
      S.autoLoadFn();
    }
  });

  $("#content").addEventListener("click", async (e) => {
    const artistLink = e.target.closest("[data-artist-id]");
    if (artistLink) {
      e.stopPropagation();
      openArtist(Number(artistLink.dataset.artistId));
      return;
    }
    const albumLink = e.target.closest("[data-album-id]");
    if (albumLink) {
      e.stopPropagation();
      openAlbum(Number(albumLink.dataset.albumId));
      return;
    }
    const actBtn = e.target.closest(".row-btn");
    if (actBtn) {
      e.stopPropagation();
      const row = actBtn.closest(".track-row");
      const idx = parseInt(row.dataset.idx, 10);
      const t = S.tracksView[idx];
      if (!t) return;
      if (actBtn.dataset.act === "like") toggleLike(t);
      else if (actBtn.dataset.act === "queue") addToQueue(t);
      else if (actBtn.dataset.act === "playlist") openPlaylistModal(t);
      return;
    }
    const row = e.target.closest(".track-row");
    if (row) {
      playAt(S.tracksView, parseInt(row.dataset.idx, 10));
      return;
    }
    const card = e.target.closest(".card");
    if (card) {
      if (card.dataset.scPlaylist) openScPlaylist(card.dataset.scPlaylist);
      else if (card.dataset.vkPlaylist)
        openVkPlaylist(card.dataset.vkPlaylist, card.dataset.owner, card.dataset.key);
      else if (card.dataset.vkAction === "my") openVkMy();
      else if (card.dataset.scAction === "likes") openScLikes();
      else if (card.dataset.kind) openYandexPlaylist(parseInt(card.dataset.kind, 10));
      else if (card.dataset.artistId) openArtist(Number(card.dataset.artistId));
      return;
    }
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const a = btn.dataset.action;
    if (a === "play-first") {
      if (S.tracksView.length) playAt(S.tracksView, 0);
    } else if (a === "shuffle-play") {
      shufflePlayList();
    } else if (a === "play-wave") {
      const ok = await openWave();
      if (ok && S.tracksView.length) playAt(S.tracksView, 0);
    } else if (a === "sc-auth") {
      showScAuth("");
    } else if (a === "artist-wave") {
      openArtistWave();
    } else if (a === "artist-more") {
      loadMoreArtistTracks();
    } else if (a === "search-more") {
      searchMoreAll();
    } else if (a === "vk-search-more") {
      vkSearchMore();
    } else if (a === "vk-my-more") {
      loadMoreVkMy();
    } else if (a === "wave-more") {
      loadMoreWave();
    } else if (a === "sc-search-more") {
      scSearchMore();
    } else if (a === "local-scan") {
      scanLocal($("#local-path") ? $("#local-path").value : "");
    }
  });

  $("#btn-play").addEventListener("click", async () => {
    if (S.loading) return;
    const cur = S.queue[S.qi];
    if (!cur) {
      if (S.tracksView.length) playAt(S.tracksView, 0);
      return;
    }
    if (isUrlTrack(cur)) {
      if (!audio.src || audio.readyState === 0) {
        playCurrent();
        return;
      }
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
      return;
    }
    try {
      const st = await invoke("api_player_state");
      if (st.playing) await invoke("api_pause");
      else await invoke("api_resume");
    } catch (e) { /* ignore */ }
  });

  $("#btn-next").addEventListener("click", () => {
    advance(false);
  });

  $("#btn-prev").addEventListener("click", () => {
    prevTrack();
  });

  $("#btn-back").addEventListener("click", goBack);

  $("#btn-shuffle").addEventListener("click", () => {
    S.shuffle = !S.shuffle;
    $("#btn-shuffle").classList.toggle("active", S.shuffle);
    toast(S.shuffle ? "Перемешивание включено" : "Перемешивание выключено");
  });

  $("#btn-repeat").addEventListener("click", () => {
    S.repeat = (S.repeat + 1) % 3;
    const b = $("#btn-repeat");
    b.classList.toggle("active", S.repeat !== 0);
    b.classList.toggle("one", S.repeat === 2);
    const one = b.querySelector(".rep-one");
    if (one) one.classList.toggle("hidden", S.repeat !== 2);
    b.title =
      S.repeat === 0
        ? "Повтор: выкл"
        : S.repeat === 1
        ? "Повтор: все треки"
        : "Повтор: текущий трек";
    toast(
      S.repeat === 0
        ? "Повтор выключен"
        : S.repeat === 1
        ? "Повтор очереди"
        : "Повтор одного трека"
    );
  });

  $("#btn-queue").addEventListener("click", () => toggleQueue());

  $("#btn-like-current").addEventListener("click", () => {
    const cur = S.queue[S.qi];
    if (cur) toggleLike(cur);
  });

  const seek = $("#seek");
  seek.addEventListener("input", () => {
    S.seekDragging = true;
    seek.style.setProperty("--p", seek.value / 10 + "%");
  });
  seek.addEventListener("change", async () => {
    S.seekDragging = false;
    const cur = S.queue[S.qi];
    if (cur && isUrlTrack(cur)) {
      const dur =
        isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (cur.duration_ms || 0) / 1000;
      if (dur > 0) {
        try {
          audio.currentTime = (seek.value / 1000) * dur;
        } catch (e) { /* ignore */ }
      }
      updateScProgress();
      return;
    }
    try {
      const st = await invoke("api_player_state");
      const dur = st.duration || 0;
      if (dur > 0) await invoke("api_seek", { seconds: (seek.value / 1000) * dur });
    } catch (e) { /* ignore */ }
  });

  const vol = $("#vol");
  vol.addEventListener("input", () => setVolPct(parseInt(vol.value, 10), false));
  vol.addEventListener("change", () => setVolPct(parseInt(vol.value, 10), true));
  vol.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      setVolPct(parseInt(vol.value, 10) + (e.deltaY < 0 ? 1 : -1), true);
    },
    { passive: false }
  );

  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space") return;
    const tag = (document.activeElement || {}).tagName || "";
    if (["INPUT", "TEXTAREA", "BUTTON"].includes(tag)) return;
    e.preventDefault();
    $("#btn-play").click();
  });

  $("#btn-mini").addEventListener("click", () => {
    invoke("api_mini_toggle").catch((e) => toast(String(e)));
  });

  $("#btn-lyrics").addEventListener("click", openLyricsPanel);
  $("#lyrics-close").addEventListener("click", () => $("#lyrics").classList.add("hidden"));
  $("#lyrics").addEventListener("click", (e) => {
    if (e.target.id === "lyrics") $("#lyrics").classList.add("hidden");
  });

  /* URL-плеер (SoundCloud, VK): события <audio> */
  audio.addEventListener("timeupdate", updateScProgress);
  audio.addEventListener("durationchange", updateScProgress);
  audio.addEventListener("play", () => setPlayIcon(true));
  audio.addEventListener("pause", () => {
    const cur = S.queue[S.qi];
    if (cur && isUrlTrack(cur) && !S.loading) setPlayIcon(false);
  });
  audio.addEventListener("ended", () => {
    const cur = S.queue[S.qi];
    if (!cur || !isUrlTrack(cur)) return;
    advance(true);
  });
  audio.addEventListener("error", () => {
    const cur = S.queue[S.qi];
    if (cur && isUrlTrack(cur) && audio.src)
      toast("Ошибка воспроизведения " + (cur.vk ? "VK" : "SoundCloud"));
  });

  /* VK auth */
  $("#vk-login").addEventListener("click", async () => {
    $("#vk-auth-msg").textContent = "Заверши вход в открывшемся окне VK…";
    try {
      await invoke("api_vk_login");
    } catch (e) {
      $("#vk-auth-msg").textContent = String(e);
    }
  });

  $("#vk-manual-toggle").addEventListener("click", () => {
    $("#vk-manual").classList.toggle("hidden");
  });

  $("#vk-token-save").addEventListener("click", async () => {
    const token = $("#vk-token").value.trim();
    if (!token) return;
    try {
      const res = await invoke("api_vk_set_token", { token });
      if (res.ok) {
        S.cfg.vk_has_token = true;
        S.cfg.vk_name = res.name || "";
        $("#vk-token").value = "";
        toast("Токен принят");
        await enterVk();
      } else {
        $("#vk-auth-msg").textContent = res.message;
      }
    } catch (e) {
      $("#vk-auth-msg").textContent = String(e);
    }
  });

  /* Очередь: drag&drop */
  const qpList = $("#qp-list");
  let qDragFrom = -1;
  qpList.addEventListener("dragstart", (e) => {
    const it = e.target.closest(".qp-item");
    if (!it) return;
    qDragFrom = parseInt(it.dataset.qidx, 10);
    e.dataTransfer.effectAllowed = "move";
    try {
      e.dataTransfer.setData("text/plain", String(qDragFrom));
    } catch (err) { /* ignore */ }
    it.classList.add("dragging");
  });
  qpList.addEventListener("dragover", (e) => {
    const it = e.target.closest(".qp-item");
    if (!it || qDragFrom < 0) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = it.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    qpList
      .querySelectorAll(".drop-before, .drop-after")
      .forEach((el) => el.classList.remove("drop-before", "drop-after"));
    it.classList.add(after ? "drop-after" : "drop-before");
  });
  qpList.addEventListener("drop", (e) => {
    const it = e.target.closest(".qp-item");
    if (!it || qDragFrom < 0) return;
    e.preventDefault();
    const target = parseInt(it.dataset.qidx, 10);
    const rect = it.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    let to = after ? target + 1 : target;
    if (qDragFrom < to) to -= 1;
    const from = qDragFrom;
    qDragFrom = -1;
    moveQueueItem(from, to);
  });
  qpList.addEventListener("dragend", () => {
    qDragFrom = -1;
    qpList
      .querySelectorAll(".dragging, .drop-before, .drop-after")
      .forEach((el) => el.classList.remove("dragging", "drop-before", "drop-after"));
  });
  qpList.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-qremove]");
    if (rm) {
      e.stopPropagation();
      removeQueueItem(parseInt(rm.dataset.qremove, 10));
      return;
    }
    const it = e.target.closest(".qp-item");
    if (!it) return;
    const idx = parseInt(it.dataset.qidx, 10);
    if (idx >= 0 && idx < S.queue.length) {
      S.qi = idx;
      S.lastEndedHandled = true;
      playCurrent();
      renderQueue();
    }
  });
  $("#qp-shuffle").addEventListener("click", shuffleQueue);
  $("#qp-clear").addEventListener("click", clearQueue);
  $("#qp-close").addEventListener("click", () => toggleQueue(false));

  /* Модалка «В плейлист» */
  $("#pl-modal-close").addEventListener("click", closePlaylistModal);
  $("#pl-modal").addEventListener("click", (e) => {
    if (e.target.id === "pl-modal") closePlaylistModal();
  });
  $("#pl-modal-list").addEventListener("click", (e) => {
    const b = e.target.closest(".pl-pick");
    if (b && !b.disabled) addTrackToPickedPlaylist(b);
  });
  $("#pl-new-btn").addEventListener("click", createPlaylistAndAdd);
  $("#pl-new-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") createPlaylistAndAdd();
  });

  /* SoundCloud auth */
  $("#sc-login").addEventListener("click", async () => {
    $("#sc-auth-msg").textContent = "Заверши вход в открывшемся окне SoundCloud…";
    try {
      await invoke("api_sc_login");
    } catch (e) {
      $("#sc-auth-msg").textContent = String(e);
    }
  });

  $("#sc-guest").addEventListener("click", async () => {
    S.scGuest = true;
    hideScAuth();
    await enterSc();
  });

  $("#sc-manual-toggle").addEventListener("click", () => {
    $("#sc-manual").classList.toggle("hidden");
  });

  $("#sc-token-save").addEventListener("click", async () => {
    const token = $("#sc-token").value.trim();
    if (!token) return;
    try {
      const res = await invoke("api_sc_set_token", { token });
      if (res.ok) {
        S.cfg.sc_has_token = true;
        S.cfg.sc_login = res.username || "";
        S.scGuest = false;
        $("#sc-token").value = "";
        toast("Токен принят");
        await enterSc();
      } else {
        $("#sc-auth-msg").textContent = res.message;
      }
    } catch (e) {
      $("#sc-auth-msg").textContent = String(e);
    }
  });

  /* Yandex auth */
  $("#auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const login = $("#auth-login").value.trim();
    const pass = $("#auth-pass").value;
    if (!login || !pass) {
      $("#auth-msg").textContent = "Введите логин и пароль";
      return;
    }
    const btn = $("#auth-submit");
    btn.disabled = true;
    btn.textContent = "Вхожу…";
    $("#auth-msg").textContent = "";
    try {
      const res = await invoke("api_login", { login, password: pass });
      if (res.ok) {
        S.cfg.has_token = true;
        S.cfg.login = res.login || login;
        $("#auth-pass").value = "";
        toast("Добро пожаловать, " + (res.display_name || res.login || login));
        await enterApp();
      } else {
        $("#auth-msg").textContent =
          res.message + (res.need_browser ? " Попробуй «Войти через Яндекс (код)»." : "");
      }
    } catch (e) {
      $("#auth-msg").textContent = String(e);
    }
    btn.disabled = false;
    btn.textContent = "Войти";
  });

  let deviceUrl = "https://ya.ru/device";

  $("#auth-device").addEventListener("click", async () => {
    const btn = $("#auth-device");
    if (btn.disabled) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = "Получаю код…";
    $("#auth-msg").textContent = "";
    try {
      const d = await invoke("api_device_start");
      deviceUrl = d.verification_url || "https://ya.ru/device";
      $("#device-box").classList.remove("hidden");
      $("#device-code").textContent = d.user_code || "—";
      const mins = Math.max(1, Math.round((d.expires_in || 300) / 60));
      $("#device-msg").textContent =
        "Код действует ~" + mins + " мин. Открой ссылку, введи код и подтверди — вход случится сам.";
    } catch (e) {
      $("#auth-msg").textContent = "Не удалось получить код: " + e;
    }
    btn.disabled = false;
    btn.textContent = old;
  });

  $("#device-open").addEventListener("click", () => {
    invoke("api_open_url", { url: deviceUrl }).catch((e) => {
      $("#auth-msg").textContent = String(e);
    });
  });

  $("#device-copy").addEventListener("click", async () => {
    const code = $("#device-code").textContent.trim();
    try {
      await navigator.clipboard.writeText(code);
      toast("Код скопирован");
    } catch (e) {
      const range = document.createRange();
      range.selectNodeContents($("#device-code"));
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      toast("Код выделен — нажми Ctrl+C");
    }
  });

  $("#auth-register").addEventListener("click", () => {
    invoke("api_open_url", { url: "https://passport.yandex.ru/registration" }).catch((e) => {
      $("#auth-msg").textContent = String(e);
    });
  });

  $("#auth-manual-toggle").addEventListener("click", () => {
    $("#auth-manual").classList.toggle("hidden");
  });

  $("#auth-token-save").addEventListener("click", async () => {
    const token = $("#auth-token").value.trim();
    if (!token) return;
    try {
      const res = await invoke("api_set_token", { token });
      if (res.ok) {
        S.cfg.has_token = true;
        S.cfg.login = res.login || "";
        $("#auth-token").value = "";
        toast("Токен принят");
        await enterApp();
      } else {
        $("#auth-msg").textContent = res.message;
      }
    } catch (e) {
      $("#auth-msg").textContent = String(e);
    }
  });
}

/* ---------- boot ---------- */

async function boot() {
  try {
    S.cfg = await invoke("api_config");
  } catch (e) { /* ignore */ }
  S.provider = "all";
  applyConfig();
  updateProviderUI();
  bindGlobal();

  await listen("auth-changed", async (ev) => {
    const p = ev.payload || {};
    if (p.ok) {
      toast("Вход выполнен");
      await enterApp();
    } else {
      $("#auth-msg").textContent = "Не удалось войти: " + (p.message || "");
    }
  });

  await listen("sc-auth-changed", async (ev) => {
    const p = ev.payload || {};
    if (p.ok) {
      S.cfg.sc_has_token = true;
      S.cfg.sc_login = p.username || S.cfg.sc_login;
      S.scGuest = false;
      toast("Вход в SoundCloud выполнен");
      hideScAuth();
      await enterSc();
    } else {
      $("#sc-auth-msg").textContent = "Не удалось войти: " + (p.message || "");
    }
  });

  await listen("vk-auth-changed", async (ev) => {
    const p = ev.payload || {};
    if (p.ok) {
      S.cfg.vk_has_token = true;
      S.cfg.vk_name = p.name || S.cfg.vk_name;
      toast("Вход в VK выполнен");
      hideVkAuth();
      await enterVk();
    } else {
      $("#vk-auth-msg").textContent = "Не удалось войти: " + (p.message || "");
    }
  });

  await listen("mini-action", (ev) => {
    const a = ev.payload;
    if (a === "toggle") $("#btn-play").click();
    else if (a === "next") $("#btn-next").click();
    else if (a === "prev") $("#btn-prev").click();
  });

  await listen("tauri://drag-drop", async (ev) => {
    const paths = (ev.payload && ev.payload.paths) || [];
    if (!paths.length) return;
    const ok = await scanLocal(paths[0]);
    if (ok) {
      S.view = "local";
      setActiveNav("local");
      renderLocal();
    }
  });

  await loadEverything();
  if (!connectedCount() && !S.scGuest) {
    openAccountsModal();
  }
  openHome();

  setInterval(poll, 400);
  setInterval(pushMiniState, 1000);
}

boot();
