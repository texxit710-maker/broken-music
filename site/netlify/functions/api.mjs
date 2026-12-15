import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const config = { path: "/api/*" };

const store = (name) => getStore({ name, consistency: "strong" });

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name });

async function createSession(user) {
  const token = crypto.randomBytes(24).toString("hex");
  const sessions = store("bm-sessions");
  await sessions.set(
    token,
    JSON.stringify({ userId: user.id, email: user.email, exp: Date.now() + 1000 * 60 * 60 * 24 * 90 })
  );
  return token;
}

async function auth(req) {
  const h = req.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  const sessions = store("bm-sessions");
  const raw = await sessions.get(token);
  if (!raw) return null;
  let s;
  try {
    s = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!s.exp || s.exp < Date.now()) return null;
  const users = store("bm-users");
  const rawUser = await users.get(s.email);
  if (!rawUser) return null;
  let user;
  try {
    user = JSON.parse(rawUser);
  } catch {
    return null;
  }
  return { token, user };
}

async function getLibrary(userId) {
  const lib = store("bm-lib");
  const raw = await lib.get(userId);
  if (!raw) return { likes: [], playlists: [], updatedAt: 0 };
  try {
    const v = JSON.parse(raw);
    return {
      likes: Array.isArray(v.likes) ? v.likes : [],
      playlists: Array.isArray(v.playlists) ? v.playlists : [],
      updatedAt: v.updatedAt || 0,
    };
  } catch {
    return { likes: [], playlists: [], updatedAt: 0 };
  }
}

export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/+$/, "");
  try {
    if (path === "register" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const name = String(b.name || "").trim().slice(0, 60);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: "Некорректный email" }, 400);
      if (password.length < 6) return json({ ok: false, error: "Пароль — минимум 6 символов" }, 400);
      const users = store("bm-users");
      if (await users.get(email)) return json({ ok: false, error: "Этот email уже зарегистрирован" }, 409);
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.scryptSync(password, salt, 32).toString("hex");
      const user = {
        id: crypto.randomUUID(),
        email,
        name: name || email.split("@")[0],
        salt,
        hash,
        createdAt: Date.now(),
      };
      await users.set(email, JSON.stringify(user));
      const token = await createSession(user);
      return json({ ok: true, token, user: publicUser(user) });
    }

    if (path === "login" && req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const users = store("bm-users");
      const raw = await users.get(email);
      if (!raw) return json({ ok: false, error: "Неверный email или пароль" }, 401);
      let user;
      try {
        user = JSON.parse(raw);
      } catch {
        return json({ ok: false, error: "Неверный email или пароль" }, 401);
      }
      const hash = crypto.scryptSync(password, user.salt, 32).toString("hex");
      const a = Buffer.from(hash, "hex");
      const b2 = Buffer.from(user.hash, "hex");
      if (a.length !== b2.length || !crypto.timingSafeEqual(a, b2)) {
        return json({ ok: false, error: "Неверный email или пароль" }, 401);
      }
      const token = await createSession(user);
      return json({ ok: true, token, user: publicUser(user) });
    }

    if (path === "logout" && req.method === "POST") {
      const s = await auth(req);
      if (s) await store("bm-sessions").delete(s.token);
      return json({ ok: true });
    }

    if (path === "me" && req.method === "GET") {
      const s = await auth(req);
      if (!s) return json({ ok: false, error: "Нужно войти" }, 401);
      const library = await getLibrary(s.user.id);
      return json({ ok: true, user: publicUser(s.user), library });
    }

    if (path === "library" && (req.method === "POST" || req.method === "PUT")) {
      const s = await auth(req);
      if (!s) return json({ ok: false, error: "Нужно войти" }, 401);
      const text = await req.text();
      if (text.length > 400000) return json({ ok: false, error: "Слишком большая библиотека" }, 413);
      let v;
      try {
        v = JSON.parse(text);
      } catch {
        return json({ ok: false, error: "Некорректный JSON" }, 400);
      }
      const library = {
        likes: Array.isArray(v.likes) ? v.likes.slice(0, 5000) : [],
        playlists: Array.isArray(v.playlists) ? v.playlists.slice(0, 200) : [],
        updatedAt: Date.now(),
      };
      await store("bm-lib").set(s.user.id, JSON.stringify(library));
      return json({ ok: true, updatedAt: library.updatedAt });
    }

    if (path.startsWith("sc/")) {
      return await scProxy(path.slice(3), url);
    }

    return json({ ok: false, error: "not found" }, 404);
  } catch (e) {
    return json({ ok: false, error: "Ошибка сервера: " + (e && e.message ? e.message : e) }, 500);
  }
};

/* ---------- прокси открытого SoundCloud для мобильной версии ---------- */

const SC_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const SC_API = "https://api-v2.soundcloud.com";
const SC_FALLBACK_ID = "KKzJxmw11tYpCs6T24P4uUYhqmjalG6M";
let scCid = { id: "", ts: 0 };

async function scClientId() {
  if (scCid.id && Date.now() - scCid.ts < 6 * 3600 * 1000) return scCid.id;
  try {
    const r = await fetch("https://m.soundcloud.com/", { headers: { "User-Agent": SC_UA, Accept: "text/html" } });
    const html = await r.text();
    const m = html.match(/"clientId":"([0-9A-Za-z]{32})"/);
    if (m) {
      scCid = { id: m[1], ts: Date.now() };
      return m[1];
    }
  } catch (e) { /* ignore */ }
  return SC_FALLBACK_ID;
}

function scCover(u) {
  if (!u) return "";
  let s = String(u);
  if (s.includes("i1.sndcdn.com")) s = s.replace("i1.sndcdn.com", "i2.sndcdn.com");
  if (s.includes("i4.sndcdn.com")) s = s.replace("i4.sndcdn.com", "i3.sndcdn.com");
  s = s.replace("-large.", "-t500x500.");
  return s;
}

function scTrack(t) {
  if (!t || t.id == null) return null;
  const user = t.user || {};
  // недоступные/удалённые треки SoundCloud иногда приходят заглушкой без названия и автора —
  // в выдачу их не пускаем (иначе в списках «Без названия» с пустой обложкой)
  if (!t.title || !user.username) return null;
  let cover = scCover(t.artwork_url);
  if (!cover) cover = scCover(user.avatar_url);
  return {
    id: t.id,
    title: t.title || "Без названия",
    artist: user.username || "",
    album: t.genre || "",
    duration_ms: t.duration || 0,
    cover,
    permalink: t.permalink_url || "",
    streamable: t.streamable !== false,
  };
}

function stripTitle(t) {
  return String(t || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Чистит описание трека SoundCloud: убирает ссылки, хэштеги и промо-строки. */
function cleanScDescription(desc) {
  const raw = String(desc || "").replace(/\r/g, "");
  if (!raw.trim()) return "";
  const promoStart =
    /^(follow|stream|download|listen|out now|available now|spotify|apple music|itunes|instagram|telegram|vk\.com|t\.me|booking|for business|demo\b|mastered|mixed|artwork|cover art|photo|shot by|directed|all rights|©|℗|#|free dl|free download|link in bio|prod\.?\s*by|beat by|support|buy|premiere|exclusive)/i;
  const out = [];
  for (let l of raw.split("\n")) {
    l = l.replace(/https?:\/\/\S+/g, "").replace(/#[^\s#]+/g, "").trim();
    if (!l) continue;
    if (promoStart.test(l)) continue;
    out.push(l);
  }
  const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text.length >= 80 ? text : "";
}

const normWords = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-zа-яё0-9 ]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

async function ovhLyrics(artist, title) {
  try {
    const q = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, {
      headers: { "User-Agent": SC_UA, Accept: "application/json" },
    });
    if (!q.ok) return "";
    const j = await q.json();
    return String(j.lyrics || "").trim();
  } catch (e) {
    return "";
  }
}

/** LRC → обычный текст (на случай, если у записи LRCLIB есть только syncedLyrics). */
function lrcToText(lrc) {
  return String(lrc || "")
    .split("\n")
    .map((l) => l.replace(/\[[^\]]*\]\s*/g, "").trim())
    .filter(Boolean)
    .join("\n");
}

/** Нормализация для сравнения: нижний регистр, без диакритики/знаков, ё→е. */
function lrNorm(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function lrTokens(s) {
  return lrNorm(s).split(" ").filter((w) => w.length >= 3);
}

/** Оценка кандидата LRCLIB: совпадение артиста/названия, длительность, наличие синхронизации. */
function lrScore(x, aTokens, tTokens, durSec) {
  if (!x || (!x.syncedLyrics && !x.plainLyrics)) return -99;
  const ca = new Set(lrTokens(x.artistName));
  const ct = new Set(lrTokens(x.trackName));
  let aMatch = 0;
  let tMatch = 0;
  for (const w of aTokens) if (ca.has(w)) aMatch++;
  for (const w of tTokens) if (ct.has(w)) tMatch++;
  let s = 0;
  if (x.syncedLyrics) s += 4;
  if (x.plainLyrics) s += 1;
  s += aMatch > 0 ? 4 : -3;
  s += tMatch > 0 ? 3 : -3;
  if (durSec > 0 && x.duration) {
    const d = Math.abs(x.duration - durSec);
    if (d < 4) s += 4;
    else if (d < 10) s += 2;
    else if (d >= 25) s -= 2;
  }
  return s;
}

/** LRCLIB (lrclib.net): бесплатная база с синхронизированными текстами (LRC).
 *  Пробует несколько запросов: точный (артист+название), q=, первый токен артиста, только название;
 *  кандидаты оцениваются по совпадению артиста/названия и длительности. */
async function lrclibLyrics(artist, title, durSec, alt) {
  try {
    if (!title) return null;
    const clean = stripTitle(title) || title;
    const dash = title.indexOf(" - ");
    const aVariants = [];
    if (artist) aVariants.push(artist);
    if (alt && alt.artist) aVariants.push(alt.artist);
    if (dash > 0) aVariants.push(title.slice(0, dash).trim());
    const tVariants = [clean];
    if (dash > 0) tVariants.push(stripTitle(title.slice(dash + 3)) || title.slice(dash + 3).trim());
    const aTokens = Array.from(new Set(aVariants.flatMap(lrTokens)));
    const tTokens = Array.from(new Set(tVariants.flatMap(lrTokens)));
    if (!tTokens.length) return null;

    const firstTok = aTokens.length ? aTokens[0] : "";
    const queries = [];
    if (artist) queries.push("artist_name=" + encodeURIComponent(artist) + "&track_name=" + encodeURIComponent(clean));
    if (dash > 0) {
      queries.push(
        "artist_name=" +
          encodeURIComponent(title.slice(0, dash).trim()) +
          "&track_name=" +
          encodeURIComponent(stripTitle(title.slice(dash + 3)) || clean)
      );
    }
    if (artist) queries.push("q=" + encodeURIComponent(artist + " " + clean));
    if (firstTok && firstTok !== lrNorm(artist)) queries.push("q=" + encodeURIComponent(firstTok + " " + clean));
    queries.push("track_name=" + encodeURIComponent(clean));

    const seen = new Set();
    for (const q of queries) {
      if (seen.has(q)) continue;
      seen.add(q);
      try {
        const r = await fetch("https://lrclib.net/api/search?" + q, {
          headers: { "User-Agent": "BrokenMusic/0.8.0 (https://broken-music.netlify.app)", Accept: "application/json" },
        });
        if (!r.ok) continue;
        const arr = await r.json();
        if (!Array.isArray(arr) || !arr.length) continue;
        let best = null;
        let bestScore = 5; // порог: должен совпасть артист или название + что-то ещё
        for (const x of arr) {
          const sc = lrScore(x, aTokens, tTokens, durSec);
          if (sc > bestScore) {
            bestScore = sc;
            best = x;
          }
        }
        if (best) {
          const synced = String(best.syncedLyrics || "");
          const text = String(best.plainLyrics || "") || lrcToText(synced);
          if (text) return { text, synced };
        }
      } catch (e) {
        /* следующий запрос */
      }
    }
    return null;
  } catch (e) {
    return null;
  }
}

/** Текст песни: LRCLIB (с синхронизацией) → описание трека SoundCloud → lyrics.ovh. */
async function findLyrics(id, cid, gh, durHint) {
  let title = "";
  let artist = "";
  let descText = "";
  let durSec = Number(durHint) || 0;
  try {
    const r = await fetch(`${SC_API}/tracks/${encodeURIComponent(id)}?client_id=${cid}`, { headers: gh });
    if (r.ok) {
      const v = await r.json();
      title = v.title || "";
      artist = (v.user && v.user.username) || "";
      descText = cleanScDescription(v.description);
      if (!durSec && v.duration) durSec = Math.round(v.duration / 1000);
    }
  } catch (e) {
    /* ignore */
  }
  const clean = stripTitle(title);

  // 1) LRCLIB: несколько вариантов запроса (артист+название, q=, первый токен артиста, только название)
  if (clean) {
    const lr = await lrclibLyrics(artist, title, durSec);
    if (lr && lr.text) return { text: lr.text, synced: lr.synced || "", source: "lrclib", title, artist };
  }

  // 2) описание трека на SoundCloud
  if (descText) return { text: descText, synced: "", source: "sc", title, artist };

  // 3) lyrics.ovh
  let text = "";
  if (artist && clean) text = await ovhLyrics(artist, clean);
  if (!text && clean) {
    try {
      const sg = await fetch(
        `https://api.lyrics.ovh/suggest/${encodeURIComponent([artist, clean].filter(Boolean).join(" "))}`,
        { headers: { "User-Agent": SC_UA, Accept: "application/json" } }
      );
      if (sg.ok) {
        const j = await sg.json();
        const d = (j.data || [])[0];
        if (d && d.artist && d.title) {
          const a = normWords(clean).filter((w) => w.length >= 4);
          const b = normWords(d.title);
          const overlap = a.some((w) => b.includes(w));
          if (overlap) text = await ovhLyrics(d.artist.name, stripTitle(d.title) || d.title);
        }
      }
    } catch (e) {
      /* ignore */
    }
  }
  return { text, synced: "", source: text ? "ovh" : "", title, artist };
}

function scPlaylist(p) {
  if (!p || p.id == null) return null;
  const user = p.user || {};
  let cover = scCover(p.artwork_url);
  if (!cover) cover = scCover(user.avatar_url);
  return {
    id: p.id,
    title: p.title || "Плейлист",
    track_count: p.track_count || 0,
    cover,
    user: user.username || "",
  };
}

async function scProxy(sub, url) {
  const cid = await scClientId();
  const gh = { "User-Agent": SC_UA, Accept: "application/json", Referer: "https://soundcloud.com/" };

  if (sub === "charts") {
    const off = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
    const r = await fetch(
      `${SC_API}/charts?kind=trending&genre=soundcloud:genres:all-music&limit=30&offset=${off}&client_id=${cid}`,
      { headers: gh }
    );
    const v = await r.json();
    const tracks = (v.collection || []).map((x) => scTrack(x && x.track)).filter(Boolean);
    return json({ ok: true, tracks });
  }

  if (sub === "search") {
    const q = url.searchParams.get("q") || "";
    const offset = url.searchParams.get("offset") || "0";
    if (!q.trim()) return json({ ok: true, tracks: [] });
    const r = await fetch(
      `${SC_API}/search/tracks?q=${encodeURIComponent(q)}&limit=30&offset=${offset}&client_id=${cid}`,
      { headers: gh }
    );
    const v = await r.json();
    const tracks = (v.collection || []).map(scTrack).filter(Boolean);
    return json({ ok: true, tracks });
  }

  if (sub === "search_playlists") {
    const q = url.searchParams.get("q") || "";
    const offset = url.searchParams.get("offset") || "0";
    if (!q.trim()) return json({ ok: true, playlists: [] });
    const r = await fetch(
      `${SC_API}/search/playlists?q=${encodeURIComponent(q)}&limit=12&offset=${offset}&client_id=${cid}`,
      { headers: gh }
    );
    const v = await r.json();
    const playlists = (v.collection || []).map(scPlaylist).filter(Boolean);
    return json({ ok: true, playlists });
  }

  if (sub === "playlist") {
    const id = url.searchParams.get("id");
    if (!id) return json({ ok: false, error: "нет id" }, 400);
    const r = await fetch(`${SC_API}/playlists/${encodeURIComponent(id)}?client_id=${cid}`, { headers: gh });
    const v = await r.json();
    let cover = scCover(v.artwork_url);
    if (!cover) cover = scCover(v.user && v.user.avatar_url);
    const tracks = (v.tracks || []).map(scTrack).filter(Boolean);
    return json({ ok: true, playlist: { id: v.id, title: v.title || "Плейлист", cover, tracks } });
  }

  if (sub === "related") {
    const id = url.searchParams.get("id");
    if (!id) return json({ ok: false, error: "нет id" }, 400);
    try {
      const r = await fetch(
        `${SC_API}/tracks/${encodeURIComponent(id)}/related?client_id=${cid}&limit=20`,
        { headers: gh }
      );
      const v = await r.json();
      const tracks = (v.collection || []).map(scTrack).filter(Boolean);
      return json({ ok: true, tracks });
    } catch (e) {
      return json({ ok: false, error: "Не удалось загрузить похожие" }, 502);
    }
  }

  if (sub === "lyrics") {
    const id = url.searchParams.get("id");
    if (!id) return json({ ok: false, error: "нет id" }, 400);
    const r = await findLyrics(id, cid, gh, url.searchParams.get("dur"));
    if (!r.text) return json({ ok: false, error: "Текст не найден" }, 404);
    return json({ ok: true, text: r.text, synced: r.synced || "", source: r.source });
  }

  if (sub === "stream") {
    const id = url.searchParams.get("id");
    if (!id) return json({ ok: false, error: "нет id" }, 400);
    const r = await fetch(`${SC_API}/tracks/${encodeURIComponent(id)}?client_id=${cid}`, { headers: gh });
    const v = await r.json();
    const tr = (v.media && v.media.transcodings) || [];
    if (!tr.length) return json({ ok: false, error: "у трека нет аудио (Go+ или регион)" }, 404);
    const pick =
      tr.find((t) => t.format && t.format.protocol === "hls") ||
      tr.find((t) => t.format && t.format.protocol === "progressive") ||
      tr[0];
    const proto = (pick.format && pick.format.protocol) || "";
    const sep = pick.url.includes("?") ? "&" : "?";
    const mr = await fetch(`${pick.url}${sep}client_id=${cid}`, { headers: gh });
    if (!mr.ok) return json({ ok: false, error: "SoundCloud media " + mr.status }, 502);
    const m = await mr.json();
    if (!m.url) return json({ ok: false, error: "SoundCloud не отдал ссылку" }, 502);
    return json({ ok: true, url: m.url, kind: proto === "progressive" ? "progressive" : "hls" });
  }

  return json({ ok: false, error: "not found" }, 404);
}
