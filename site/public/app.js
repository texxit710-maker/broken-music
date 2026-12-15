/* Broken Music — сайт аккаунта */
const $ = (s) => document.querySelector(s);
const API = "/api";
let token = localStorage.getItem("bm_token") || "";

async function call(path, opts = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(API + path, Object.assign({}, opts, { headers }));
  let data = null;
  try {
    data = await res.json();
  } catch (e) {}
  return { status: res.status, data: data || { ok: false, error: "Сервер недоступен" } };
}

function showTab(which) {
  const isLogin = which === "login";
  $("#tab-login").classList.toggle("active", isLogin);
  $("#tab-register").classList.toggle("active", !isLogin);
  $("#form-login").classList.toggle("hidden", !isLogin);
  $("#form-register").classList.toggle("hidden", isLogin);
}

function showAuth() {
  $("#auth-view").classList.remove("hidden");
  $("#profile-view").classList.add("hidden");
}

function showProfile(user, library) {
  $("#auth-view").classList.add("hidden");
  $("#profile-view").classList.remove("hidden");
  const name = user.name || user.email;
  $("#p-name").textContent = name;
  $("#p-email").textContent = user.email;
  $("#p-avatar").textContent = (name || "?").trim().charAt(0).toUpperCase();
  $("#st-likes").textContent = (library.likes || []).length;
  $("#st-playlists").textContent = (library.playlists || []).length;
  const list = $("#p-playlists");
  const pls = library.playlists || [];
  list.innerHTML = pls.length
    ? pls
        .map(
          (p) =>
            `<div class="pl-row">${escapeHtml(p.title || "Плейлист")}<span>${(p.tracks || []).length} тр.</span></div>`
        )
        .join("")
    : '<div class="empty">Плейлистов пока нет — добавь их в приложении.</div>';
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadMe() {
  if (!token) {
    showAuth();
    return;
  }
  const r = await call("/me");
  if (r.status === 401 || !r.data.ok) {
    token = "";
    localStorage.removeItem("bm_token");
    showAuth();
    return;
  }
  showProfile(r.data.user, r.data.library || { likes: [], playlists: [] });
}

$("#tab-login").addEventListener("click", () => showTab("login"));
$("#tab-register").addEventListener("click", () => showTab("register"));

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  const msg = $("#login-msg");
  msg.textContent = "";
  msg.classList.remove("ok");
  btn.disabled = true;
  const r = await call("/login", {
    method: "POST",
    body: JSON.stringify({
      email: $("#login-email").value.trim(),
      password: $("#login-password").value,
    }),
  });
  btn.disabled = false;
  if (r.data.ok) {
    token = r.data.token;
    localStorage.setItem("bm_token", token);
    $("#login-password").value = "";
    const me = await call("/me");
    if (me.data.ok) showProfile(me.data.user, me.data.library || {});
  } else {
    msg.textContent = r.data.error || "Не удалось войти";
  }
});

$("#form-register").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  const msg = $("#reg-msg");
  msg.textContent = "";
  msg.classList.remove("ok");
  btn.disabled = true;
  const r = await call("/register", {
    method: "POST",
    body: JSON.stringify({
      name: $("#reg-name").value.trim(),
      email: $("#reg-email").value.trim(),
      password: $("#reg-password").value,
    }),
  });
  btn.disabled = false;
  if (r.data.ok) {
    token = r.data.token;
    localStorage.setItem("bm_token", token);
    $("#reg-password").value = "";
    msg.classList.add("ok");
    msg.textContent = "Аккаунт создан!";
    showProfile(r.data.user, { likes: [], playlists: [] });
  } else {
    msg.textContent = r.data.error || "Не удалось зарегистрироваться";
  }
});

$("#btn-logout").addEventListener("click", async () => {
  await call("/logout", { method: "POST" }).catch(() => {});
  token = "";
  localStorage.removeItem("bm_token");
  showAuth();
  showTab("login");
  $("#login-msg").classList.add("ok");
  $("#login-msg").textContent = "Вы вышли из аккаунта";
});

loadMe();
