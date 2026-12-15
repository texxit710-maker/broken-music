#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod local;
mod player;
mod soundcloud;
mod vk;
mod yandex;

use serde::Serialize;
use serde_json::json;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

struct AppState {
    cfg: Mutex<config::Config>,
    http: reqwest::Client,
    player: player::Player,
    device_gen: Mutex<u64>,
    sc: soundcloud::SoundCloud,
    sc_login_gen: Mutex<u64>,
    vk_login_gen: Mutex<u64>,
    mini: Mutex<MiniView>,
}

#[derive(Serialize, Clone, Default)]
struct MiniView {
    title: String,
    artist: String,
    cover: String,
    playing: bool,
    provider: String,
    active: bool,
}

#[tauri::command]
fn api_mini_update(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    cover: String,
    playing: bool,
    provider: String,
    active: bool,
) {
    if let Ok(mut m) = state.mini.lock() {
        *m = MiniView {
            title,
            artist,
            cover,
            playing,
            provider,
            active,
        };
    }
}

#[tauri::command]
fn api_mini_get(state: State<'_, AppState>) -> MiniView {
    state
        .mini
        .lock()
        .map(|m| m.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn api_mini_action(app: tauri::AppHandle, action: String) -> Result<(), String> {
    if action == "expand" {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        return Ok(());
    }
    if action == "close" {
        if let Some(w) = app.get_webview_window("mini") {
            let _ = w.close();
        }
        return Ok(());
    }
    let _ = app.emit_to("main", "mini-action", action);
    Ok(())
}

#[tauri::command]
fn api_mini_toggle(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("mini") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("mini.html".into()))
        .title("Broken Music")
        .inner_size(348.0, 96.0)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .transparent(true)
        .build()
        .map_err(|e| format!("Не удалось открыть мини-плеер: {e}"))?;
    Ok(())
}

fn token_of(state: &AppState) -> Result<String, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.token.is_empty() {
        Err("нужно войти в аккаунт".to_string())
    } else {
        Ok(cfg.token.clone())
    }
}

fn uid_of(state: &AppState) -> Result<i64, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.uid == 0 {
        Err("неизвестен id пользователя".to_string())
    } else {
        Ok(cfg.uid)
    }
}

#[derive(Serialize)]
struct ConfigView {
    has_token: bool,
    login: String,
    volume: f32,
    last_folder: String,
    uid: i64,
    sc_has_token: bool,
    sc_login: String,
    sc_uid: i64,
    provider: String,
    vk_has_token: bool,
    vk_name: String,
    vk_uid: i64,
    bm_has_token: bool,
    bm_email: String,
}

#[tauri::command]
fn api_config(state: State<'_, AppState>) -> ConfigView {
    let cfg = state.cfg.lock().unwrap();
    ConfigView {
        has_token: !cfg.token.is_empty(),
        login: cfg.login.clone(),
        volume: cfg.volume,
        last_folder: cfg.last_folder.clone(),
        uid: cfg.uid,
        sc_has_token: !cfg.sc_token.is_empty(),
        sc_login: cfg.sc_login.clone(),
        sc_uid: cfg.sc_uid,
        provider: if cfg.provider.is_empty() {
            "yandex".to_string()
        } else {
            cfg.provider.clone()
        },
        vk_has_token: !cfg.vk_token.is_empty(),
        vk_name: cfg.vk_name.clone(),
        vk_uid: cfg.vk_uid,
        bm_has_token: !cfg.bm_token.is_empty(),
        bm_email: cfg.bm_email.clone(),
    }
}

/* ---------- Аккаунт Broken Music (сайт на Netlify) ---------- */

const BM_API: &str = "https://broken-music-player-336.netlify.app/api";

#[tauri::command]
async fn api_bm_login(
    state: State<'_, AppState>,
    email: String,
    password: String,
) -> Result<serde_json::Value, String> {
    let email = email.trim().to_lowercase();
    if email.is_empty() || password.is_empty() {
        return Ok(json!({"ok": false, "message": "Введите email и пароль"}));
    }
    let res = state
        .http
        .post(format!("{BM_API}/login"))
        .json(&json!({"email": email, "password": password}))
        .send()
        .await
        .map_err(|e| format!("нет соединения с сервером: {e}"))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.unwrap_or(json!({}));
    if status.is_success() && v["ok"].as_bool() == Some(true) {
        let token = v["token"].as_str().unwrap_or("").to_string();
        let em = v["user"]["email"].as_str().unwrap_or(&email).to_string();
        let name = v["user"]["name"].as_str().unwrap_or("").to_string();
        if let Ok(mut cfg) = state.cfg.lock() {
            cfg.bm_token = token;
            cfg.bm_email = em.clone();
            config::save(&cfg);
        }
        return Ok(json!({"ok": true, "email": em, "name": name}));
    }
    Ok(json!({
        "ok": false,
        "message": v["error"].as_str().unwrap_or("не удалось войти")
    }))
}

#[tauri::command]
async fn api_bm_logout(state: State<'_, AppState>) -> Result<(), String> {
    let token = state
        .cfg
        .lock()
        .map(|c| c.bm_token.clone())
        .unwrap_or_default();
    if !token.is_empty() {
        let _ = state
            .http
            .post(format!("{BM_API}/logout"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await;
    }
    if let Ok(mut cfg) = state.cfg.lock() {
        cfg.bm_token.clear();
        cfg.bm_email.clear();
        config::save(&cfg);
    }
    Ok(())
}

#[tauri::command]
async fn api_bm_me(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let token = state
        .cfg
        .lock()
        .map(|c| c.bm_token.clone())
        .unwrap_or_default();
    if token.is_empty() {
        return Ok(json!({"ok": false, "message": "не выполнен вход"}));
    }
    let res = state
        .http
        .get(format!("{BM_API}/me"))
        .header("Authorization", format!("Bearer {token}"))
        .send()
        .await
        .map_err(|e| format!("нет соединения с сервером: {e}"))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.unwrap_or(json!({}));
    if status.as_u16() == 401 {
        if let Ok(mut cfg) = state.cfg.lock() {
            cfg.bm_token.clear();
            cfg.bm_email.clear();
            config::save(&cfg);
        }
        return Ok(json!({"ok": false, "message": "сессия истекла — войдите заново"}));
    }
    Ok(v)
}

#[tauri::command]
async fn api_bm_save_library(
    state: State<'_, AppState>,
    library: String,
) -> Result<serde_json::Value, String> {
    let token = state
        .cfg
        .lock()
        .map(|c| c.bm_token.clone())
        .unwrap_or_default();
    if token.is_empty() {
        return Ok(json!({"ok": false, "message": "не выполнен вход"}));
    }
    let res = state
        .http
        .post(format!("{BM_API}/library"))
        .header("Authorization", format!("Bearer {token}"))
        .header("Content-Type", "application/json")
        .body(library)
        .send()
        .await
        .map_err(|e| format!("нет соединения с сервером: {e}"))?;
    let status = res.status();
    let v: serde_json::Value = res.json().await.unwrap_or(json!({}));
    if status.is_success() {
        Ok(json!({"ok": true}))
    } else {
        Ok(json!({
            "ok": false,
            "message": v["error"].as_str().unwrap_or("ошибка сохранения")
        }))
    }
}

#[tauri::command]
async fn api_login(
    state: State<'_, AppState>,
    login: String,
    password: String,
) -> Result<serde_json::Value, String> {
    if login.trim().is_empty() || password.is_empty() {
        return Ok(json!({"ok": false, "message": "Введите логин и пароль"}));
    }
    match yandex::login_password(login.trim(), &password).await {
        Ok(token) => match yandex::account(&state.http, &token).await {
            Ok(acc) => {
                let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
                cfg.token = token;
                cfg.login = acc.login.clone();
                cfg.uid = acc.uid;
                config::save(&cfg);
                Ok(json!({"ok": true, "login": acc.login, "display_name": acc.display_name}))
            }
            Err(e) => Ok(json!({
                "ok": false,
                "need_browser": true,
                "message": format!("Токен получен, но проверка не прошла: {e}")
            })),
        },
        Err(e) => Ok(json!({
            "ok": false,
            "need_browser": true,
            "message": e.to_string()
        })),
    }
}

#[tauri::command]
async fn api_set_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<serde_json::Value, String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Ok(json!({"ok": false, "message": "Токен пуст"}));
    }
    match yandex::account(&state.http, &token).await {
        Ok(acc) => {
            let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
            cfg.token = token;
            cfg.login = acc.login.clone();
            cfg.uid = acc.uid;
            config::save(&cfg);
            Ok(json!({"ok": true, "login": acc.login, "display_name": acc.display_name}))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

#[derive(Serialize)]
struct DeviceStartView {
    user_code: String,
    verification_url: String,
    expires_in: i64,
}

#[tauri::command]
async fn api_device_start(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<DeviceStartView, String> {
    let start = yandex::device_code().await.map_err(|e| e.to_string())?;
    let generation = {
        let mut g = state
            .device_gen
            .lock()
            .map_err(|_| "ошибка состояния".to_string())?;
        *g += 1;
        *g
    };
    let device_code = start.device_code.clone();
    let interval = start.interval.clamp(3, 30) as u64;
    let expires = start.expires_in.clamp(30, 900) as u64;
    let app2 = app.clone();

    tauri::async_runtime::spawn(async move {
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(expires);
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(interval)).await;
            {
                let st = app2.state::<AppState>();
                let current = st.device_gen.lock().map(|g| *g).unwrap_or(0);
                if current != generation {
                    return;
                }
            }
            if tokio::time::Instant::now() > deadline {
                let _ = app2.emit(
                    "auth-changed",
                    json!({"ok": false, "message": "Код истёк — нажми «Войти через Яндекс (код)» ещё раз"}),
                );
                return;
            }
            match yandex::device_token(&device_code).await {
                Ok(yandex::DevicePoll::Pending) => {}
                Ok(yandex::DevicePoll::Token(token)) => {
                    let st = app2.state::<AppState>();
                    match yandex::account(&st.http, &token).await {
                        Ok(acc) => {
                            if let Ok(mut cfg) = st.cfg.lock() {
                                cfg.token = token;
                                cfg.login = acc.login.clone();
                                cfg.uid = acc.uid;
                                config::save(&cfg);
                            }
                            let _ = app2.emit("auth-changed", json!({"ok": true}));
                        }
                        Err(e) => {
                            let _ = app2.emit(
                                "auth-changed",
                                json!({"ok": false, "message": e.to_string()}),
                            );
                        }
                    }
                    return;
                }
                Err(e) => {
                    let _ = app2.emit(
                        "auth-changed",
                        json!({"ok": false, "message": e.to_string()}),
                    );
                    return;
                }
            }
        }
    });

    Ok(DeviceStartView {
        user_code: start.user_code,
        verification_url: start.verification_url,
        expires_in: start.expires_in,
    })
}

#[tauri::command]
fn api_open_url(url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    if !url.starts_with("https://") {
        return Err("разрешены только https-ссылки".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| format!("не удалось открыть браузер: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("не удалось открыть браузер: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
fn api_logout(state: State<'_, AppState>) -> Result<(), String> {
    let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    cfg.token.clear();
    cfg.login.clear();
    cfg.uid = 0;
    config::save(&cfg);
    state.player.stop();
    Ok(())
}

#[tauri::command]
async fn api_me(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let token = token_of(&state)?;
    match yandex::account(&state.http, &token).await {
        Ok(acc) => {
            if let Ok(mut cfg) = state.cfg.lock() {
                cfg.login = acc.login.clone();
                cfg.uid = acc.uid;
                config::save(&cfg);
            }
            Ok(json!({
                "ok": true,
                "uid": acc.uid,
                "login": acc.login,
                "display_name": acc.display_name
            }))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

fn sc_token_of(state: &AppState) -> Result<String, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.sc_token.is_empty() {
        Err("нужно войти в SoundCloud".to_string())
    } else {
        Ok(cfg.sc_token.clone())
    }
}

fn sc_uid_of(state: &AppState) -> Result<i64, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.sc_uid == 0 {
        Err("неизвестен id пользователя SoundCloud".to_string())
    } else {
        Ok(cfg.sc_uid)
    }
}

#[tauri::command]
fn api_set_provider(state: State<'_, AppState>, provider: String) -> Result<(), String> {
    let p = match provider.as_str() {
        "sc" => "sc",
        "vk" => "vk",
        _ => "yandex",
    };
    let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    cfg.provider = p.to_string();
    config::save(&cfg);
    Ok(())
}

#[tauri::command]
async fn api_sc_me(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let token = sc_token_of(&state)?;
    match state.sc.me(&token).await {
        Ok(acc) => {
            if let Ok(mut cfg) = state.cfg.lock() {
                cfg.sc_login = acc.username.clone();
                cfg.sc_uid = acc.id;
                config::save(&cfg);
            }
            Ok(json!({"ok": true, "id": acc.id, "username": acc.username, "avatar": acc.avatar}))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

#[tauri::command]
async fn api_sc_set_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<serde_json::Value, String> {
    let raw = token.trim().to_string();
    if raw.is_empty() {
        return Ok(json!({"ok": false, "message": "Токен пуст"}));
    }
    let token = raw.strip_prefix("OAuth ").unwrap_or(&raw).to_string();
    match state.sc.verify(&token).await {
        Ok(acc) => {
            if let Ok(mut cfg) = state.cfg.lock() {
                cfg.sc_token = token;
                cfg.sc_login = acc.username.clone();
                cfg.sc_uid = acc.id;
                cfg.provider = "sc".to_string();
                config::save(&cfg);
            }
            Ok(json!({"ok": true, "username": acc.username}))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

#[tauri::command]
fn api_sc_logout(state: State<'_, AppState>) -> Result<(), String> {
    let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    cfg.sc_token.clear();
    cfg.sc_login.clear();
    cfg.sc_uid = 0;
    config::save(&cfg);
    Ok(())
}

#[tauri::command]
async fn api_sc_charts(state: State<'_, AppState>) -> Result<Vec<soundcloud::ScTrack>, String> {
    state.sc.charts().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_likes(state: State<'_, AppState>) -> Result<Vec<soundcloud::ScTrack>, String> {
    let uid = sc_uid_of(&state)?;
    state.sc.likes(uid).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_playlists(
    state: State<'_, AppState>,
) -> Result<Vec<soundcloud::ScPlaylist>, String> {
    let uid = sc_uid_of(&state)?;
    state
        .sc
        .user_playlists(uid)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_playlist(
    state: State<'_, AppState>,
    id: i64,
) -> Result<soundcloud::ScPlaylistData, String> {
    state.sc.playlist(id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_search(
    state: State<'_, AppState>,
    text: String,
    offset: u32,
) -> Result<Vec<soundcloud::ScTrack>, String> {
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    state
        .sc
        .search(text.trim(), offset)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_search_playlists(
    state: State<'_, AppState>,
    text: String,
    offset: u32,
) -> Result<Vec<soundcloud::ScPlaylist>, String> {
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    state
        .sc
        .search_playlists(text.trim(), offset)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_stream(
    state: State<'_, AppState>,
    track_id: i64,
) -> Result<soundcloud::ScStream, String> {
    // Аккаунты SoundCloud в приложении не используются — поток только гостевым доступом.
    state
        .sc
        .stream(track_id, None)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_resolve(
    state: State<'_, AppState>,
    url: String,
) -> Result<soundcloud::ScResolve, String> {
    state
        .sc
        .resolve(url.trim())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_set_like(
    state: State<'_, AppState>,
    track_id: i64,
    liked: bool,
) -> Result<(), String> {
    let token = sc_token_of(&state)?;
    let uid = sc_uid_of(&state)?;
    state
        .sc
        .set_like(&token, uid, track_id, liked)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_likes_ids(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::likes_ids(&state.http, &token, uid)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_set_like(
    state: State<'_, AppState>,
    track_key: String,
    liked: bool,
) -> Result<(), String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::set_like(&state.http, &token, uid, &track_key, liked)
        .await
        .map_err(|e| e.to_string())
}

fn find_oauth_cookie(win: &tauri::WebviewWindow) -> Option<String> {
    if let Ok(list) = win.cookies() {
        if let Some(c) = list.iter().find(|c| c.name() == "oauth_token") {
            return Some(c.value().to_string());
        }
    }
    if let Ok(url) = Url::parse("https://soundcloud.com/") {
        if let Ok(list) = win.cookies_for_url(url) {
            if let Some(c) = list.iter().find(|c| c.name() == "oauth_token") {
                return Some(c.value().to_string());
            }
        }
    }
    None
}

#[tauri::command]
async fn api_sc_login(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("sc-login") {
        let _ = w.close();
    }
    let generation = {
        let mut g = state
            .sc_login_gen
            .lock()
            .map_err(|_| "ошибка состояния".to_string())?;
        *g += 1;
        *g
    };
    let url = "https://m.soundcloud.com/signin"
        .parse()
        .map_err(|e| format!("{e}"))?;
    WebviewWindowBuilder::new(&app, "sc-login", WebviewUrl::External(url))
        .title("SoundCloud — вход")
        .inner_size(480.0, 780.0)
        .center()
        .build()
        .map_err(|e| format!("Не удалось открыть окно входа: {e}"))?;

    let app2 = app.clone();
    std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(360);
        loop {
            std::thread::sleep(std::time::Duration::from_millis(900));
            {
                let st = app2.state::<AppState>();
                let current = st.sc_login_gen.lock().map(|g| *g).unwrap_or(0);
                if current != generation {
                    return;
                }
            }
            let Some(win_node) = app2.get_webview_window("sc-login") else {
                return;
            };
            if let Some(token) = find_oauth_cookie(&win_node) {
                let st = app2.state::<AppState>();
                match tauri::async_runtime::block_on(st.sc.verify(&token)) {
                    Ok(acc) => {
                        if let Ok(mut cfg) = st.cfg.lock() {
                            cfg.sc_token = token;
                            cfg.sc_login = acc.username.clone();
                            cfg.sc_uid = acc.id;
                            cfg.provider = "sc".to_string();
                            config::save(&cfg);
                        }
                        let _ = win_node.close();
                        let _ = app2.emit(
                            "sc-auth-changed",
                            json!({"ok": true, "username": acc.username}),
                        );
                        return;
                    }
                    Err(_) => {}
                }
            }
            if std::time::Instant::now() > deadline {
                let _ = win_node.close();
                let _ = app2.emit(
                    "sc-auth-changed",
                    json!({"ok": false, "message": "Время входа истекло — попробуй ещё раз"}),
                );
                return;
            }
        }
    });
    Ok(())
}

/* ---------- VK Музыка ---------- */

fn vk_token_of(state: &AppState) -> Result<String, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.vk_token.is_empty() {
        Err("нужно войти в VK Музыку".to_string())
    } else {
        Ok(cfg.vk_token.clone())
    }
}

fn vk_uid_of(state: &AppState) -> Result<i64, String> {
    let cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    if cfg.vk_uid == 0 {
        Err("неизвестен id пользователя VK".to_string())
    } else {
        Ok(cfg.vk_uid)
    }
}

#[tauri::command]
async fn api_vk_me(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let token = vk_token_of(&state)?;
    match vk::account(&state.http, &token).await {
        Ok(acc) => {
            if let Ok(mut cfg) = state.cfg.lock() {
                cfg.vk_name = acc.name.clone();
                cfg.vk_uid = acc.id;
                config::save(&cfg);
            }
            Ok(json!({"ok": true, "id": acc.id, "name": acc.name, "avatar": acc.avatar}))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

#[tauri::command]
async fn api_vk_set_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<serde_json::Value, String> {
    let token = vk::normalize_token(&token);
    if token.is_empty() {
        return Ok(json!({"ok": false, "message": "Токен пуст"}));
    }
    match vk::account(&state.http, &token).await {
        Ok(acc) => {
            if let Ok(mut cfg) = state.cfg.lock() {
                cfg.vk_token = token;
                cfg.vk_name = acc.name.clone();
                cfg.vk_uid = acc.id;
                cfg.provider = "vk".to_string();
                config::save(&cfg);
            }
            Ok(json!({"ok": true, "name": acc.name}))
        }
        Err(e) => Ok(json!({"ok": false, "message": e.to_string()})),
    }
}

#[tauri::command]
fn api_vk_logout(state: State<'_, AppState>) -> Result<(), String> {
    let mut cfg = state.cfg.lock().map_err(|_| "ошибка состояния".to_string())?;
    cfg.vk_token.clear();
    cfg.vk_name.clear();
    cfg.vk_uid = 0;
    config::save(&cfg);
    Ok(())
}

#[tauri::command]
async fn api_vk_login(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("vk-login") {
        let _ = w.close();
    }
    let generation = {
        let mut g = state
            .vk_login_gen
            .lock()
            .map_err(|_| "ошибка состояния".to_string())?;
        *g += 1;
        *g
    };
    let url = "https://oauth.vk.com/authorize?client_id=2685278&scope=audio,offline&redirect_uri=https://oauth.vk.com/blank.html&display=page&response_type=token&revoke=1"
        .parse()
        .map_err(|e| format!("{e}"))?;
    WebviewWindowBuilder::new(&app, "vk-login", WebviewUrl::External(url))
        .title("VK — вход")
        .inner_size(520.0, 780.0)
        .center()
        .build()
        .map_err(|e| format!("Не удалось открыть окно входа: {e}"))?;

    let app2 = app.clone();
    std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(420);
        loop {
            std::thread::sleep(std::time::Duration::from_millis(700));
            {
                let st = app2.state::<AppState>();
                let current = st.vk_login_gen.lock().map(|g| *g).unwrap_or(0);
                if current != generation {
                    return;
                }
            }
            let Some(win) = app2.get_webview_window("vk-login") else {
                return;
            };
            let cur = win.url().map(|u| u.to_string()).unwrap_or_default();
            if cur.starts_with("https://oauth.vk.com/blank.html") && cur.contains("error=") {
                let _ = win.close();
                let _ = app2.emit(
                    "vk-auth-changed",
                    json!({"ok": false, "message": "Вход отменён или отклонён"}),
                );
                return;
            }
            if let Some((token, uid)) = vk::parse_redirect(&cur) {
                let st = app2.state::<AppState>();
                match tauri::async_runtime::block_on(vk::account(&st.http, &token)) {
                    Ok(acc) => {
                        if let Ok(mut cfg) = st.cfg.lock() {
                            cfg.vk_token = token;
                            cfg.vk_name = acc.name.clone();
                            cfg.vk_uid = if acc.id != 0 { acc.id } else { uid };
                            cfg.provider = "vk".to_string();
                            config::save(&cfg);
                        }
                        let _ = win.close();
                        let _ = app2
                            .emit("vk-auth-changed", json!({"ok": true, "name": acc.name}));
                        return;
                    }
                    Err(e) => {
                        let _ = win.close();
                        let _ =
                            app2.emit("vk-auth-changed", json!({"ok": false, "message": e.to_string()}));
                        return;
                    }
                }
            }
            if std::time::Instant::now() > deadline {
                let _ = win.close();
                let _ = app2.emit(
                    "vk-auth-changed",
                    json!({"ok": false, "message": "Время входа истекло — попробуйте ещё раз"}),
                );
                return;
            }
        }
    });
    Ok(())
}

#[tauri::command]
async fn api_vk_tracks(state: State<'_, AppState>, offset: i64) -> Result<Vec<vk::VkTrack>, String> {
    let token = vk_token_of(&state)?;
    let uid = vk_uid_of(&state)?;
    vk::my_tracks(&state.http, &token, uid, offset, 100)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_search(
    state: State<'_, AppState>,
    text: String,
    offset: i64,
) -> Result<Vec<vk::VkTrack>, String> {
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    let token = vk_token_of(&state)?;
    vk::search(&state.http, &token, text.trim(), offset, 40)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_popular(state: State<'_, AppState>) -> Result<Vec<vk::VkTrack>, String> {
    let token = vk_token_of(&state)?;
    vk::popular(&state.http, &token)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_playlists(state: State<'_, AppState>) -> Result<Vec<vk::VkPlaylist>, String> {
    let token = vk_token_of(&state)?;
    let uid = vk_uid_of(&state)?;
    vk::playlists(&state.http, &token, uid)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_playlist(
    state: State<'_, AppState>,
    owner_id: i64,
    playlist_id: i64,
    access_key: String,
) -> Result<vk::VkPlaylistData, String> {
    let token = vk_token_of(&state)?;
    vk::playlist(&state.http, &token, owner_id, playlist_id, &access_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_stream(
    state: State<'_, AppState>,
    owner_id: i64,
    audio_id: i64,
    access_key: String,
) -> Result<vk::VkStream, String> {
    let token = vk_token_of(&state)?;
    vk::stream_url(&state.http, &token, owner_id, audio_id, &access_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_set_added(
    state: State<'_, AppState>,
    owner_id: i64,
    audio_id: i64,
    added: bool,
) -> Result<(), String> {
    let token = vk_token_of(&state)?;
    vk::set_added(&state.http, &token, owner_id, audio_id, added)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_vk_playlist_add(
    state: State<'_, AppState>,
    playlist_id: i64,
    owner_id: i64,
    audio_id: i64,
    access_key: String,
) -> Result<(), String> {
    let token = vk_token_of(&state)?;
    let uid = vk_uid_of(&state)?;
    vk::add_to_playlist(&state.http, &token, uid, playlist_id, owner_id, audio_id, &access_key)
        .await
        .map_err(|e| e.to_string())
}

/* ---------- Плейлисты и дискография ---------- */

#[tauri::command]
async fn api_artist_tracks(
    state: State<'_, AppState>,
    artist_id: i64,
    page: i64,
) -> Result<yandex::ArtistTracksPage, String> {
    let token = token_of(&state)?;
    yandex::artist_tracks(&state.http, &token, artist_id, page)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_playlist_add_track(
    state: State<'_, AppState>,
    kind: i64,
    track_key: String,
) -> Result<(), String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::playlist_add_track(&state.http, &token, uid, kind, &track_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_playlist_create(
    state: State<'_, AppState>,
    title: String,
) -> Result<yandex::PlaylistCard, String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::playlist_create(&state.http, &token, uid, &title)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_sc_playlist_add(
    state: State<'_, AppState>,
    playlist_id: i64,
    track_id: i64,
) -> Result<(), String> {
    let token = sc_token_of(&state)?;
    state
        .sc
        .add_to_playlist(&token, playlist_id, track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_playlists(state: State<'_, AppState>) -> Result<Vec<yandex::PlaylistCard>, String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::playlists(&state.http, &token, uid)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_playlist(
    state: State<'_, AppState>,
    kind: i64,
) -> Result<yandex::PlaylistData, String> {
    let token = token_of(&state)?;
    let uid = uid_of(&state)?;
    yandex::playlist(&state.http, &token, uid, kind)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_search(
    state: State<'_, AppState>,
    text: String,
) -> Result<Vec<yandex::TrackView>, String> {
    let token = token_of(&state)?;
    yandex::search(&state.http, &token, text.trim())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_wave_start(state: State<'_, AppState>) -> Result<yandex::WaveBatch, String> {
    let token = token_of(&state)?;
    yandex::wave_start(&state.http, &token)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_wave_more(
    state: State<'_, AppState>,
    session_id: String,
    queue: Vec<String>,
) -> Result<yandex::WaveBatch, String> {
    let token = token_of(&state)?;
    yandex::wave_more(&state.http, &token, &session_id, queue)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_artist(
    state: State<'_, AppState>,
    artist_id: i64,
) -> Result<yandex::ArtistData, String> {
    let token = token_of(&state)?;
    yandex::artist(&state.http, &token, artist_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_album(
    state: State<'_, AppState>,
    album_id: i64,
) -> Result<yandex::AlbumData, String> {
    let token = token_of(&state)?;
    yandex::album(&state.http, &token, album_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_artist_wave(
    state: State<'_, AppState>,
    artist_id: i64,
) -> Result<yandex::WaveBatch, String> {
    let token = token_of(&state)?;
    yandex::artist_wave(&state.http, &token, artist_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_lyrics(
    state: State<'_, AppState>,
    track_key: String,
) -> Result<yandex::LyricsData, String> {
    let token = token_of(&state)?;
    yandex::lyrics(&state.http, &token, &track_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn api_play(
    state: State<'_, AppState>,
    track_key: String,
    title: String,
    artist: String,
    cover: String,
) -> Result<(), String> {
    let _ = (title, artist, cover);
    let token = token_of(&state)?;
    state.player.set_loading();
    let result: anyhow::Result<()> = async {
        let url = yandex::stream_url(&state.http, &token, &track_key).await?;
        let bytes = state
            .http
            .get(&url)
            .header("User-Agent", yandex::UA)
            .send()
            .await?
            .error_for_status()?
            .bytes()
            .await?;
        if bytes.len() < 2000 {
            anyhow::bail!("получен пустой аудиопоток");
        }
        state.player.play(bytes.to_vec());
        Ok(())
    }
    .await;
    result.map_err(|e| {
        state.player.fail(&e.to_string());
        e.to_string()
    })
}

#[tauri::command]
fn api_pause(state: State<'_, AppState>) {
    state.player.pause();
}

#[tauri::command]
fn api_resume(state: State<'_, AppState>) {
    state.player.resume();
}

#[tauri::command]
fn api_stop(state: State<'_, AppState>) {
    state.player.stop();
}

#[tauri::command]
fn api_seek(state: State<'_, AppState>, seconds: f64) {
    state.player.seek(seconds);
}

#[tauri::command]
fn api_set_volume(state: State<'_, AppState>, volume: f32, save: bool) {
    let v = volume.clamp(0.0, 1.0);
    state.player.set_volume(v);
    if save {
        if let Ok(mut cfg) = state.cfg.lock() {
            cfg.volume = v;
            config::save(&cfg);
        }
    }
}

#[tauri::command]
fn api_player_state(state: State<'_, AppState>) -> player::PlayerState {
    state.player.snapshot()
}

#[tauri::command]
fn api_local_scan(state: State<'_, AppState>, path: String) -> Result<Vec<local::LocalTrack>, String> {
    let tracks = local::scan(&path).map_err(|e| format!("Не удалось прочитать папку: {e}"))?;
    if let Ok(mut cfg) = state.cfg.lock() {
        cfg.last_folder = path;
        config::save(&cfg);
    }
    Ok(tracks)
}

#[tauri::command]
fn api_local_refresh(state: State<'_, AppState>) -> Result<Vec<local::LocalTrack>, String> {
    let path = state
        .cfg
        .lock()
        .map_err(|_| "ошибка состояния".to_string())?
        .last_folder
        .clone();
    if path.is_empty() {
        return Ok(Vec::new());
    }
    api_local_scan(state, path)
}

#[tauri::command]
fn api_local_play(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    if bytes.len() < 128 {
        return Err("Файл пустой или повреждён".to_string());
    }
    state.player.set_loading();
    state.player.play(bytes);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let cfg = config::load();
            let volume = cfg.volume;
            let http = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("http client");
            let sc = soundcloud::SoundCloud::new(http.clone());
            app.manage(AppState {
                cfg: Mutex::new(cfg),
                http,
                player: player::Player::new(volume),
                device_gen: Mutex::new(0),
                sc,
                sc_login_gen: Mutex::new(0),
                vk_login_gen: Mutex::new(0),
                mini: Mutex::new(MiniView::default()),
            });
            if let Some(main) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                main.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                        if let Some(mini) = handle.get_webview_window("mini") {
                            let _ = mini.close();
                        }
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api_config,
            api_login,
            api_set_token,
            api_device_start,
            api_open_url,
            api_set_provider,
            api_sc_login,
            api_sc_set_token,
            api_sc_logout,
            api_sc_me,
            api_sc_charts,
            api_sc_likes,
            api_sc_playlists,
            api_sc_playlist,
            api_sc_search,
            api_sc_search_playlists,
            api_sc_stream,
            api_sc_resolve,
            api_sc_set_like,
            api_sc_playlist_add,
            api_bm_login,
            api_bm_logout,
            api_bm_me,
            api_bm_save_library,
            api_likes_ids,
            api_set_like,
            api_logout,
            api_me,
            api_vk_login,
            api_vk_set_token,
            api_vk_logout,
            api_vk_me,
            api_vk_tracks,
            api_vk_search,
            api_vk_popular,
            api_vk_playlists,
            api_vk_playlist,
            api_vk_stream,
            api_vk_set_added,
            api_vk_playlist_add,
            api_playlists,
            api_playlist,
            api_playlist_add_track,
            api_playlist_create,
            api_artist_tracks,
            api_search,
            api_wave_start,
            api_wave_more,
            api_artist,
            api_album,
            api_artist_wave,
            api_lyrics,
            api_mini_update,
            api_mini_get,
            api_mini_action,
            api_mini_toggle,
            api_play,
            api_pause,
            api_resume,
            api_stop,
            api_seek,
            api_set_volume,
            api_player_state,
            api_local_scan,
            api_local_refresh,
            api_local_play,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
