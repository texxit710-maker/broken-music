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

    return json({ ok: false, error: "not found" }, 404);
  } catch (e) {
    return json({ ok: false, error: "Ошибка сервера: " + (e && e.message ? e.message : e) }, 500);
  }
};
