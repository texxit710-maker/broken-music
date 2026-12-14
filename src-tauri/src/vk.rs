//! VK Музыка: неофициальный API (api.vk.com/method, v5.131).
//! Токен получается через OAuth-окно (implicit flow, client 2685278) или вставляется вручную.
//! Треки играют по прямым ссылкам из `url` (mp3 или HLS m3u8) — без рекламных вставок.

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;

const API: &str = "https://api.vk.com/method";
const VERSION: &str = "5.131";
/// UA клиента, под который выпущен OAuth-токен (Kate Mobile).
pub const UA: &str =
    "KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)";

#[derive(Serialize, Clone)]
pub struct VkAccount {
    pub id: i64,
    pub name: String,
    pub avatar: String,
}

#[derive(Serialize, Clone)]
pub struct VkTrack {
    /// Ключ трека: "{owner_id}_{audio_id}_{access_key}" (уникален и годится для queue/Set).
    pub id: String,
    pub owner_id: i64,
    pub audio_id: i64,
    pub access_key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover: String,
}

#[derive(Serialize, Clone)]
pub struct VkPlaylist {
    pub id: i64,
    pub owner_id: i64,
    pub title: String,
    pub track_count: i64,
    pub cover: String,
    pub access_key: String,
    pub description: String,
}

#[derive(Serialize)]
pub struct VkPlaylistData {
    pub id: i64,
    pub owner_id: i64,
    pub title: String,
    pub cover: String,
    pub tracks: Vec<VkTrack>,
}

#[derive(Serialize)]
pub struct VkStream {
    pub url: String,
    pub kind: String,
}

async fn api(
    http: &reqwest::Client,
    token: &str,
    method: &str,
    params: &[(&str, String)],
) -> Result<Value> {
    let mut q: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (k.to_string(), v.clone()))
        .collect();
    q.push(("v".into(), VERSION.into()));
    q.push(("https".into(), "1".into()));
    q.push(("lang".into(), "ru".into()));
    if !token.is_empty() {
        q.push(("access_token".into(), token.to_string()));
    }
    let res = http
        .get(format!("{API}/{method}"))
        .header("User-Agent", UA)
        .query(&q)
        .send()
        .await
        .context("нет соединения с VK API")?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if let Some(err) = v.get("error") {
        let code = err.get("error_code").and_then(|c| c.as_i64()).unwrap_or(0);
        let msg = err
            .get("error_msg")
            .and_then(|m| m.as_str())
            .unwrap_or("ошибка VK API");
        let hint = match code {
            5 => " — токен устарел, войдите заново",
            6 => " — слишком много запросов, попробуйте позже",
            15 => " — нет доступа",
            28 => " — приложению не разрешён доступ к аудио; попробуйте другой токен",
            201 => " — доступ к музыке закрыт в настройках профиля",
            _ => "",
        };
        bail!("VK API {code}: {msg}{hint}");
    }
    if !status.is_success() {
        bail!(
            "VK API {status}: {}",
            text.chars().take(200).collect::<String>()
        );
    }
    Ok(v.get("response").cloned().unwrap_or(Value::Null))
}

/// Достаёт массив элементов: VK отдаёт то `{"items": [...]}`, то голый массив.
fn items_of(v: &Value) -> Vec<Value> {
    if let Some(arr) = v.get("items").and_then(|x| x.as_array()) {
        return arr.clone();
    }
    if let Some(arr) = v.as_array() {
        return arr.clone();
    }
    Vec::new()
}

fn thumb_url(item: &Value) -> String {
    let paths: [Option<&Value>; 6] = [
        item.pointer("/thumb/photo_600"),
        item.pointer("/album/thumb/photo_600"),
        item.pointer("/thumb/photo_300"),
        item.pointer("/album/thumb/photo_300"),
        item.pointer("/album/thumb/photo_100"),
        item.pointer("/thumb/photo_100"),
    ];
    for p in paths.into_iter().flatten() {
        if let Some(s) = p.as_str() {
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    String::new()
}

fn vk_track(item: &Value) -> Option<VkTrack> {
    let audio_id = item.get("id").and_then(|v| v.as_i64())?;
    let owner_id = item.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
    let title = item
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Без названия")
        .to_string();
    let mut artist = item
        .get("artist")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if artist.is_empty() {
        if let Some(arr) = item.get("main_artists").and_then(|a| a.as_array()) {
            artist = arr
                .iter()
                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(", ");
        }
    }
    let album = item
        .get("album")
        .and_then(|a| a.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = item
        .get("duration")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        * 1000;
    let cover = thumb_url(item);
    let access_key = item
        .get("access_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let id = if access_key.is_empty() {
        format!("{owner_id}_{audio_id}")
    } else {
        format!("{owner_id}_{audio_id}_{access_key}")
    };
    Some(VkTrack {
        id,
        owner_id,
        audio_id,
        access_key,
        title,
        artist,
        album,
        duration_ms,
        cover,
    })
}

fn vk_playlist(p: &Value) -> Option<VkPlaylist> {
    let id = p.get("id").and_then(|v| v.as_i64())?;
    let owner_id = p.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
    let title = p
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Плейлист")
        .to_string();
    let track_count = p
        .get("count")
        .and_then(|v| v.as_i64())
        .or_else(|| p.get("track_count").and_then(|v| v.as_i64()))
        .unwrap_or(0);
    let cover = p
        .pointer("/photo/photo_600")
        .or_else(|| p.pointer("/photo/photo_1200"))
        .or_else(|| p.pointer("/photo/photo_300"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let access_key = p
        .get("access_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let description = p
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Some(VkPlaylist {
        id,
        owner_id,
        title,
        track_count,
        cover,
        access_key,
        description,
    })
}

/// Разбирает redirect OAuth: `...blank.html#access_token=...&user_id=...`.
pub fn parse_redirect(url: &str) -> Option<(String, i64)> {
    let tail = url
        .split_once('#')
        .map(|(_, f)| f)
        .or_else(|| url.split_once('?').map(|(_, q)| q))?;
    let mut token = String::new();
    let mut uid = 0i64;
    for pair in tail.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next().unwrap_or("");
        let v = it.next().unwrap_or("");
        match k {
            "access_token" => token = v.to_string(),
            "user_id" => uid = v.parse().unwrap_or(0),
            _ => {}
        }
    }
    if token.is_empty() {
        None
    } else {
        Some((token, uid))
    }
}

/// Извлекает access_token из строки (если пользователь вставил целый URL или «access_token=...»).
pub fn normalize_token(raw: &str) -> String {
    let raw = raw.trim();
    if let Some(pos) = raw.find("access_token=") {
        let rest = &raw[pos + "access_token=".len()..];
        let end = rest.find(['&', '#', ' ']).unwrap_or(rest.len());
        return rest[..end].to_string();
    }
    raw.to_string()
}

pub async fn account(http: &reqwest::Client, token: &str) -> Result<VkAccount> {
    let v = api(
        http,
        token,
        "users.get",
        &[("fields".into(), "photo_100".into())],
    )
    .await?;
    let u = v
        .as_array()
        .and_then(|a| a.first())
        .ok_or_else(|| anyhow!("VK не вернул профиль"))?;
    let first = u.get("first_name").and_then(|x| x.as_str()).unwrap_or("");
    let last = u.get("last_name").and_then(|x| x.as_str()).unwrap_or("");
    let name = format!("{first} {last}").trim().to_string();
    Ok(VkAccount {
        id: u.get("id").and_then(|x| x.as_i64()).unwrap_or(0),
        name: if name.is_empty() {
            "VK".to_string()
        } else {
            name
        },
        avatar: u
            .get("photo_100")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    })
}

pub async fn my_tracks(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    offset: i64,
    count: i64,
) -> Result<Vec<VkTrack>> {
    let v = api(
        http,
        token,
        "audio.get",
        &[
            ("owner_id".into(), uid.to_string()),
            ("count".into(), count.to_string()),
            ("offset".into(), offset.to_string()),
            ("extended".into(), "1".into()),
        ],
    )
    .await?;
    Ok(items_of(&v).iter().filter_map(vk_track).collect())
}

pub async fn search(
    http: &reqwest::Client,
    token: &str,
    text: &str,
    offset: i64,
    count: i64,
) -> Result<Vec<VkTrack>> {
    let v = api(
        http,
        token,
        "audio.search",
        &[
            ("q".into(), text.to_string()),
            ("count".into(), count.to_string()),
            ("offset".into(), offset.to_string()),
            ("sort".into(), "0".into()),
            ("autocomplete".into(), "1".into()),
            ("extended".into(), "1".into()),
        ],
    )
    .await?;
    Ok(items_of(&v).iter().filter_map(vk_track).collect())
}

pub async fn popular(http: &reqwest::Client, token: &str) -> Result<Vec<VkTrack>> {
    let v = api(
        http,
        token,
        "audio.getPopular",
        &[("count".into(), "50".into()), ("extended".into(), "1".into())],
    )
    .await?;
    Ok(items_of(&v).iter().filter_map(vk_track).collect())
}

pub async fn playlists(http: &reqwest::Client, token: &str, uid: i64) -> Result<Vec<VkPlaylist>> {
    let v = api(
        http,
        token,
        "audio.getPlaylists",
        &[
            ("owner_id".into(), uid.to_string()),
            ("count".into(), "100".into()),
            ("extended".into(), "1".into()),
        ],
    )
    .await?;
    Ok(items_of(&v).iter().filter_map(vk_playlist).collect())
}

pub async fn playlist(
    http: &reqwest::Client,
    token: &str,
    owner_id: i64,
    playlist_id: i64,
    access_key: &str,
) -> Result<VkPlaylistData> {
    let mut title = String::from("Плейлист");
    let mut cover = String::new();
    if let Ok(pv) = api(
        http,
        token,
        "audio.getPlaylistById",
        &[
            ("owner_id".into(), owner_id.to_string()),
            ("playlist_id".into(), playlist_id.to_string()),
            ("access_key".into(), access_key.to_string()),
            ("extended".into(), "1".into()),
        ],
    )
    .await
    {
        let pl = pv.get("playlist").cloned().unwrap_or(pv);
        if let Some(p) = vk_playlist(&pl) {
            title = p.title;
            cover = p.cover;
        }
    }

    let mut tracks: Vec<VkTrack> = Vec::new();
    let mut offset = 0i64;
    let mut total = i64::MAX;
    loop {
        let mut params: Vec<(&str, String)> = vec![
            ("owner_id", owner_id.to_string()),
            ("album_id", playlist_id.to_string()),
            ("count", "100".to_string()),
            ("offset", offset.to_string()),
            ("extended", "1".to_string()),
        ];
        if !access_key.is_empty() {
            params.push(("access_key", access_key.to_string()));
        }
        let v = api(http, token, "audio.get", &params).await?;
        if let Some(c) = v.get("count").and_then(|x| x.as_i64()) {
            total = c;
        }
        let items = items_of(&v);
        if items.is_empty() {
            break;
        }
        let before = tracks.len();
        for it in &items {
            if let Some(t) = vk_track(it) {
                tracks.push(t);
            }
        }
        offset += items.len() as i64;
        if offset >= total || tracks.len() == before || offset > 2000 {
            break;
        }
    }
    Ok(VkPlaylistData {
        id: playlist_id,
        owner_id,
        title,
        cover,
        tracks,
    })
}

/// Свежая ссылка на поток трека (ссылки VK со временем протухают).
pub async fn stream_url(
    http: &reqwest::Client,
    token: &str,
    owner_id: i64,
    audio_id: i64,
    access_key: &str,
) -> Result<VkStream> {
    let mut ids = format!("{owner_id}_{audio_id}");
    if !access_key.is_empty() {
        ids.push('_');
        ids.push_str(access_key);
    }
    let v = api(
        http,
        token,
        "audio.getById",
        &[("audios".into(), ids)],
    )
    .await?;
    let items = items_of(&v);
    let item = items
        .first()
        .ok_or_else(|| anyhow!("VK не вернул трек (возможно, он удалён)"))?;
    let url = item.get("url").and_then(|x| x.as_str()).unwrap_or("");
    if url.is_empty() {
        bail!("VK не отдал ссылку на поток — трек может быть недоступен");
    }
    Ok(VkStream {
        url: url.to_string(),
        kind: if url.contains(".m3u8") {
            "hls".to_string()
        } else {
            "progressive".to_string()
        },
    })
}

/// Добавить/убрать трек из «Моей музыки» (аналог лайка в VK).
pub async fn set_added(
    http: &reqwest::Client,
    token: &str,
    owner_id: i64,
    audio_id: i64,
    added: bool,
) -> Result<()> {
    let method = if added { "audio.add" } else { "audio.delete" };
    let _ = api(
        http,
        token,
        method,
        &[
            ("audio_id".into(), audio_id.to_string()),
            ("owner_id".into(), owner_id.to_string()),
        ],
    )
    .await?;
    Ok(())
}

/// Добавить трек в плейлист пользователя (execute.addAudioToPlaylist).
pub async fn add_to_playlist(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    playlist_id: i64,
    owner_id: i64,
    audio_id: i64,
    access_key: &str,
) -> Result<()> {
    let mut audio_id_str = format!("{owner_id}_{audio_id}");
    if !access_key.is_empty() {
        audio_id_str.push('_');
        audio_id_str.push_str(access_key);
    }
    let _ = api(
        http,
        token,
        "execute.addAudioToPlaylist",
        &[
            ("owner_id".into(), uid.to_string()),
            ("playlist_id".into(), playlist_id.to_string()),
            ("audio_ids".into(), audio_id_str),
        ],
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_parse() {
        let url = "https://oauth.vk.com/blank.html#access_token=vk1.a.abc-123_X&expires_in=0&user_id=12345";
        let (t, uid) = parse_redirect(url).expect("token");
        assert_eq!(t, "vk1.a.abc-123_X");
        assert_eq!(uid, 12345);
        assert!(parse_redirect("https://oauth.vk.com/blank.html").is_none());
    }

    #[test]
    fn token_normalize() {
        assert_eq!(normalize_token("  abc  "), "abc");
        assert_eq!(
            normalize_token("https://oauth.vk.com/blank.html#access_token=xyz&user_id=1"),
            "xyz"
        );
        assert_eq!(normalize_token("access_token=qqq&expires_in=0"), "qqq");
    }

    #[test]
    fn track_parse() {
        let item = serde_json::json!({
            "id": 456239123,
            "owner_id": 777,
            "artist": "Кино",
            "title": "Группа крови",
            "duration": 241,
            "url": "https://cs1.vkuseraudio.net/s/v1/ac/index.m3u8?extra=abc",
            "access_key": "deadbeef",
            "album": {"id": 5, "title": "Группа крови", "thumb": {"photo_600": "https://sun9.example/a.jpg"}}
        });
        let t = vk_track(&item).expect("track");
        assert_eq!(t.id, "777_456239123_deadbeef");
        assert_eq!(t.audio_id, 456239123);
        assert_eq!(t.owner_id, 777);
        assert_eq!(t.title, "Группа крови");
        assert_eq!(t.album, "Группа крови");
        assert_eq!(t.duration_ms, 241000);
        assert_eq!(t.cover, "https://sun9.example/a.jpg");
        assert_eq!(t.access_key, "deadbeef");
    }

    #[test]
    fn items_variants() {
        let arr = serde_json::json!([{"id": 1}, {"id": 2}]);
        assert_eq!(items_of(&arr).len(), 2);
        let obj = serde_json::json!({"count": 5, "items": [{"id": 1}]});
        assert_eq!(items_of(&obj).len(), 1);
    }

    #[test]
    fn playlist_parse() {
        let p = serde_json::json!({
            "id": 12, "owner_id": 777, "title": "Моя волна", "count": 34,
            "photo": {"photo_600": "https://sun9.example/p.jpg"},
            "access_key": "key"
        });
        let pl = vk_playlist(&p).expect("playlist");
        assert_eq!(pl.title, "Моя волна");
        assert_eq!(pl.track_count, 34);
        assert_eq!(pl.cover, "https://sun9.example/p.jpg");
        assert_eq!(pl.access_key, "key");
    }
}
