use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use hmac::{Hmac, Mac};
use md5::{Digest, Md5};
use serde::Serialize;
use serde_json::Value;
use sha2::Sha256;

pub const UA: &str = "Yandex-Music-API";
const XCLIENT: &str = "YandexMusicAndroid/24023621";
const API: &str = "https://api.music.yandex.net";
pub const CLIENT_ID: &str = "23cabbbdc6cd418abb4b39c32c41195d";
const CLIENT_SECRET: &str = "53bc75238f0c4d08a118e51fe9203300";
const SALT: &str = "XGRlBW9FXlekgbPrRHuSiA";

#[derive(Serialize, Clone)]
pub struct Account {
    pub uid: i64,
    pub login: String,
    pub display_name: String,
}

#[derive(Serialize, Clone)]
pub struct TrackView {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover: String,
    pub artist_id: i64,
    pub album_id: i64,
}

#[derive(Serialize, Clone)]
pub struct AlbumCard {
    pub id: i64,
    pub title: String,
    pub year: i64,
    pub cover: String,
    pub track_count: i64,
}

#[derive(Serialize, Clone)]
pub struct SimilarArtist {
    pub id: i64,
    pub name: String,
    pub cover: String,
}

#[derive(Serialize)]
pub struct ArtistData {
    pub id: i64,
    pub name: String,
    pub cover: String,
    pub tracks: Vec<TrackView>,
    pub albums: Vec<AlbumCard>,
    pub albums_total: i64,
    pub tracks_total: i64,
    pub similar: Vec<SimilarArtist>,
}

#[derive(Serialize)]
pub struct ArtistTracksPage {
    pub tracks: Vec<TrackView>,
    pub total: i64,
    pub page: i64,
}

#[derive(Serialize)]
pub struct AlbumData {
    pub id: i64,
    pub title: String,
    pub cover: String,
    pub artist: String,
    pub year: i64,
    pub tracks: Vec<TrackView>,
}

#[derive(Serialize, Clone)]
pub struct PlaylistCard {
    pub kind: i64,
    pub title: String,
    pub track_count: i64,
    pub cover: String,
    pub owner: String,
}

#[derive(Serialize)]
pub struct PlaylistData {
    pub title: String,
    pub cover: String,
    pub tracks: Vec<TrackView>,
}

fn common(rb: reqwest::RequestBuilder, token: &str) -> reqwest::RequestBuilder {
    let rb = rb
        .header("User-Agent", UA)
        .header("X-Yandex-Music-Client", XCLIENT)
        .header("Accept-Language", "ru");
    if token.is_empty() {
        rb
    } else {
        rb.header("Authorization", format!("OAuth {token}"))
    }
}

async fn get_json(
    http: &reqwest::Client,
    token: &str,
    url: &str,
    query: &[(&str, &str)],
) -> Result<Value> {
    let mut rb = common(http.get(url), token);
    if !query.is_empty() {
        rb = rb.query(query);
    }
    let res = rb.send().await.context("нет соединения с Яндексом")?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        bail!("Яндекс API {status}: {}", text.chars().take(300).collect::<String>());
    }
    let v: Value = serde_json::from_str(&text).context("некорректный ответ API")?;
    if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
        let desc = v
            .get("errorDescription")
            .or_else(|| v.get("error_description"))
            .and_then(|e| e.as_str())
            .unwrap_or("");
        bail!("{err} {desc}");
    }
    Ok(v)
}

async fn post_json(
    http: &reqwest::Client,
    token: &str,
    url: &str,
    body: &Value,
) -> Result<Value> {
    let res = common(http.post(url), token)
        .header("Content-Type", "application/json")
        .json(body)
        .send()
        .await
        .context("нет соединения с Яндексом")?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        bail!(
            "Яндекс API {status}: {}",
            text.chars().take(300).collect::<String>()
        );
    }
    let v: Value = serde_json::from_str(&text).context("некорректный ответ API")?;
    if let Some(name) = v["result"]["name"].as_str() {
        if name.contains("bad") || name.contains("not-allowed") {
            let msg = v["result"]["message"].as_str().unwrap_or(name);
            bail!("{msg}");
        }
    }
    Ok(v)
}

fn cover_url(uri: Option<&str>, size: &str) -> String {
    uri.map(|u| format!("https://{}", u.replace("%%", size)))
        .unwrap_or_default()
}

fn id_str(v: &Value) -> Option<String> {
    v.as_str()
        .map(|s| s.to_string())
        .or_else(|| v.as_i64().map(|x| x.to_string()))
}

fn track_view(t: &Value) -> Option<TrackView> {
    if t.is_null() {
        return None;
    }
    let id = id_str(t.get("id")?)?;
    let album_id = t
        .get("albums")
        .and_then(|a| a.get(0))
        .and_then(|a| a.get("id"))
        .and_then(id_str)
        .unwrap_or_default();
    let key = if album_id.is_empty() {
        id
    } else {
        format!("{id}:{album_id}")
    };
    let title = t
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Без названия")
        .to_string();
    let artist = t
        .get("artists")
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("name").and_then(|n| n.as_str()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let album = t
        .get("albums")
        .and_then(|a| a.get(0))
        .and_then(|a| a.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = t
        .get("durationMs")
        .and_then(|v| v.as_i64())
        .or_else(|| t.get("duration_ms").and_then(|v| v.as_i64()))
        .unwrap_or(0);
    let cover = cover_url(t.get("coverUri").and_then(|v| v.as_str()), "400x400");
    let artist_id = t
        .get("artists")
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let album_id_num = t
        .get("albums")
        .and_then(|a| a.as_array())
        .and_then(|a| a.first())
        .and_then(|a| a.get("id"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    Some(TrackView {
        id: key,
        title,
        artist,
        album,
        duration_ms,
        cover,
        artist_id,
        album_id: album_id_num,
    })
}

fn oauth_client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()?)
}

pub async fn login_password(login: &str, password: &str) -> Result<String> {
    let http = oauth_client()?;
    let res = http
        .post("https://oauth.yandex.ru/token")
        .header("User-Agent", UA)
        .form(&[
            ("grant_type", "password"),
            ("client_id", CLIENT_ID),
            ("client_secret", CLIENT_SECRET),
            ("username", login),
            ("password", password),
        ])
        .send()
        .await
        .context("нет соединения с oauth.yandex.ru")?;
    let status = res.status();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if let Some(token) = v.get("access_token").and_then(|x| x.as_str()) {
        return Ok(token.to_string());
    }
    let desc = v
        .get("error_description")
        .or_else(|| v.get("error"))
        .and_then(|x| x.as_str())
        .unwrap_or("не удалось войти");
    bail!("{desc} ({status})")
}

#[derive(Clone)]
pub struct DeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: i64,
    pub interval: i64,
}

pub enum DevicePoll {
    Pending,
    Token(String),
}

pub async fn device_code() -> Result<DeviceStart> {
    let res = oauth_client()?
        .post("https://oauth.yandex.ru/device/code")
        .header("User-Agent", UA)
        .form(&[("client_id", CLIENT_ID), ("client_secret", CLIENT_SECRET)])
        .send()
        .await
        .context("нет соединения с oauth.yandex.ru")?;
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if let Some(code) = v.get("device_code").and_then(|x| x.as_str()) {
        return Ok(DeviceStart {
            device_code: code.to_string(),
            user_code: v
                .get("user_code")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            verification_url: v
                .get("verification_url")
                .and_then(|x| x.as_str())
                .unwrap_or("https://ya.ru/device")
                .to_string(),
            expires_in: v.get("expires_in").and_then(|x| x.as_i64()).unwrap_or(300),
            interval: v.get("interval").and_then(|x| x.as_i64()).unwrap_or(5),
        });
    }
    bail!(
        "не удалось получить код: {}",
        v.get("error_description")
            .or_else(|| v.get("error"))
            .and_then(|x| x.as_str())
            .unwrap_or("неизвестная ошибка")
    )
}

pub async fn device_token(device_code: &str) -> Result<DevicePoll> {
    let res = oauth_client()?
        .post("https://oauth.yandex.ru/token")
        .header("User-Agent", UA)
        .form(&[
            ("grant_type", "device_code"),
            ("code", device_code),
            ("client_id", CLIENT_ID),
            ("client_secret", CLIENT_SECRET),
        ])
        .send()
        .await
        .context("нет соединения с oauth.yandex.ru")?;
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if let Some(token) = v.get("access_token").and_then(|x| x.as_str()) {
        return Ok(DevicePoll::Token(token.to_string()));
    }
    let err = v.get("error").and_then(|x| x.as_str()).unwrap_or("");
    if err == "authorization_pending" || err == "slow_down" {
        return Ok(DevicePoll::Pending);
    }
    let desc = v
        .get("error_description")
        .and_then(|x| x.as_str())
        .unwrap_or(err);
    bail!("{desc}")
}

pub async fn account(http: &reqwest::Client, token: &str) -> Result<Account> {
    let v = get_json(http, token, &format!("{API}/account/status"), &[]).await?;
    let acc = &v["result"]["account"];
    Ok(Account {
        uid: acc["uid"].as_i64().unwrap_or(0),
        login: acc["login"].as_str().unwrap_or("").to_string(),
        display_name: acc["displayName"]
            .as_str()
            .or_else(|| acc["display_name"].as_str())
            .unwrap_or("")
            .to_string(),
    })
}

fn playlist_card(p: &Value) -> Option<PlaylistCard> {
    let kind = p["kind"].as_i64()?;
    let title = p["title"].as_str().unwrap_or("Плейлист").to_string();
    let track_count = p["trackCount"].as_i64().unwrap_or(0);
    let cover = cover_url(
        p["cover"]["uri"]
            .as_str()
            .or_else(|| p["coverUri"].as_str()),
        "400x400",
    );
    let owner = p["owner"]["login"]
        .as_str()
        .or_else(|| p["owner"]["name"].as_str())
        .unwrap_or("")
        .to_string();
    Some(PlaylistCard {
        kind,
        title,
        track_count,
        cover,
        owner,
    })
}

pub async fn playlists(http: &reqwest::Client, token: &str, uid: i64) -> Result<Vec<PlaylistCard>> {
    let v = get_json(
        http,
        token,
        &format!("{API}/users/{uid}/playlists/list"),
        &[],
    )
    .await?;
    let arr = v["result"].as_array().cloned().unwrap_or_default();
    Ok(arr.iter().filter_map(playlist_card).collect())
}

async fn fetch_tracks(
    http: &reqwest::Client,
    token: &str,
    keys: &[String],
) -> Result<Vec<TrackView>> {
    let mut out = Vec::new();
    for chunk in keys.chunks(200) {
        let ids = chunk.join(",");
        let res = common(http.post(format!("{API}/tracks")), token)
            .form(&[("track-ids", ids.as_str())])
            .send()
            .await
            .context("нет соединения с Яндексом")?;
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("Яндекс API {status}");
        }
        let v: Value = serde_json::from_str(&text).context("некорректный ответ API")?;
        let arr = v["result"].as_array().cloned().unwrap_or_default();
        for t in &arr {
            if let Some(tv) = track_view(t) {
                out.push(tv);
            }
        }
    }
    Ok(out)
}

pub async fn playlist(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    kind: i64,
) -> Result<PlaylistData> {
    let v = get_json(
        http,
        token,
        &format!("{API}/users/{uid}/playlists/{kind}"),
        &[],
    )
    .await?;
    let r = &v["result"];
    let title = r["title"].as_str().unwrap_or("Плейлист").to_string();
    let cover = cover_url(
        r["cover"]["uri"].as_str().or_else(|| r["coverUri"].as_str()),
        "400x400",
    );
    let shorts = r["tracks"].as_array().cloned().unwrap_or_default();

    // Собираем составные ключи id:albumId в порядке плейлиста
    let mut keys: Vec<String> = Vec::new();
    let mut inline: Vec<TrackView> = Vec::new();
    for item in &shorts {
        let id = item
            .get("id")
            .and_then(id_str)
            .unwrap_or_default();
        let album_id = item
            .get("albumId")
            .and_then(id_str)
            .or_else(|| {
                item.get("albums")
                    .and_then(|a| a.get(0))
                    .and_then(|a| a.get("id"))
                    .and_then(id_str)
            })
            .unwrap_or_default();
        if id.is_empty() {
            continue;
        }
        keys.push(if album_id.is_empty() {
            id
        } else {
            format!("{id}:{album_id}")
        });
        if let Some(tr) = item.get("track").filter(|t| t.get("title").is_some()) {
            if let Some(tv) = track_view(tr) {
                inline.push(tv);
            }
        }
    }

    let mut tracks = match fetch_tracks(http, token, &keys).await {
        Ok(t) if !t.is_empty() => t,
        _ => inline,
    };
    // если batch вернул не всё — оставляем найденное
    tracks.truncate(keys.len().max(tracks.len()));
    Ok(PlaylistData {
        title,
        cover,
        tracks,
    })
}

fn album_card(a: &Value) -> Option<AlbumCard> {
    let id = a.get("id").and_then(|v| v.as_i64())?;
    let title = a
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let year = a
        .get("year")
        .and_then(|v| v.as_i64())
        .or_else(|| a.get("originalReleaseYear").and_then(|v| v.as_i64()))
        .unwrap_or(0);
    let cover = cover_url(
        a.get("coverUri")
            .and_then(|v| v.as_str())
            .or_else(|| {
                a.get("cover")
                    .and_then(|c| c.get("uri"))
                    .and_then(|v| v.as_str())
            }),
        "400x400",
    );
    let track_count = a.get("trackCount").and_then(|v| v.as_i64()).unwrap_or(0);
    Some(AlbumCard {
        id,
        title,
        year,
        cover,
        track_count,
    })
}

fn similar_artist(a: &Value) -> Option<SimilarArtist> {
    let id = a
        .get("id")
        .and_then(|v| v.as_i64())
        .or_else(|| {
            a.get("id")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse().ok())
        })?;
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let cover = cover_url(
        a.get("cover")
            .and_then(|c| c.get("uri"))
            .and_then(|v| v.as_str())
            .or_else(|| a.get("coverUri").and_then(|v| v.as_str())),
        "400x400",
    );
    Some(SimilarArtist { id, name, cover })
}

async fn direct_albums(
    http: &reqwest::Client,
    token: &str,
    artist_id: i64,
) -> Result<(Vec<AlbumCard>, i64)> {
    let mut albums: Vec<AlbumCard> = Vec::new();
    let mut total = 0i64;
    let mut page = 0i64;
    loop {
        let ps = "50".to_string();
        let pg = page.to_string();
        let av = get_json(
            http,
            token,
            &format!("{API}/artists/{artist_id}/direct-albums"),
            &[("page", pg.as_str()), ("page-size", ps.as_str())],
        )
        .await?;
        if let Some(t) = av["result"]["pager"]["total"].as_i64() {
            total = t;
        }
        let arr = av["result"]["albums"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if arr.is_empty() {
            break;
        }
        for a in &arr {
            if let Some(c) = album_card(a) {
                albums.push(c);
            }
        }
        page += 1;
        if albums.len() as i64 >= total || page >= 20 {
            break;
        }
    }
    Ok((albums, total))
}

pub async fn artist(http: &reqwest::Client, token: &str, artist_id: i64) -> Result<ArtistData> {
    let brief = get_json(
        http,
        token,
        &format!("{API}/artists/{artist_id}/brief-info"),
        &[],
    )
    .await?;
    let r = &brief["result"];
    let a = &r["artist"];
    let name = a
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let cover = cover_url(
        a.get("cover")
            .and_then(|c| c.get("uri"))
            .and_then(|v| v.as_str())
            .or_else(|| a.get("coverUri").and_then(|v| v.as_str())),
        "600x600",
    );

    // Полная дискография: direct-albums постранично (brief-info отдаёт только часть).
    let mut albums: Vec<AlbumCard> = Vec::new();
    let mut albums_total = 0i64;
    if let Ok((list, total)) = direct_albums(http, token, artist_id).await {
        if !list.is_empty() {
            albums_total = total.max(list.len() as i64);
            albums = list;
        }
    }
    if albums.is_empty() {
        albums = r["albums"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(album_card)
            .collect();
        albums_total = albums.len() as i64;
    }

    let tv = get_json(
        http,
        token,
        &format!("{API}/artists/{artist_id}/tracks"),
        &[("page", "0"), ("page-size", "50")],
    )
    .await?;
    let mut tracks: Vec<TrackView> = tv["result"]["tracks"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(track_view)
        .collect();
    let mut tracks_total = tv["result"]["pager"]["total"].as_i64().unwrap_or(0);
    if tracks.is_empty() {
        tracks = r["popularTracks"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(track_view)
            .collect();
        tracks_total = tracks.len() as i64;
    } else if tracks_total == 0 {
        tracks_total = tracks.len() as i64;
    }

    // Похожие исполнители.
    let similar: Vec<SimilarArtist> = match get_json(
        http,
        token,
        &format!("{API}/artists/{artist_id}/similar"),
        &[],
    )
    .await
    {
        Ok(v) => v["result"]["similarArtists"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(similar_artist)
            .take(24)
            .collect(),
        Err(_) => Vec::new(),
    };

    Ok(ArtistData {
        id: artist_id,
        name,
        cover,
        tracks,
        albums,
        albums_total,
        tracks_total,
        similar,
    })
}

pub async fn artist_tracks(
    http: &reqwest::Client,
    token: &str,
    artist_id: i64,
    page: i64,
) -> Result<ArtistTracksPage> {
    let ps = "50".to_string();
    let pg = page.to_string();
    let tv = get_json(
        http,
        token,
        &format!("{API}/artists/{artist_id}/tracks"),
        &[("page", pg.as_str()), ("page-size", ps.as_str())],
    )
    .await?;
    let tracks: Vec<TrackView> = tv["result"]["tracks"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(track_view)
        .collect();
    let total = tv["result"]["pager"]["total"]
        .as_i64()
        .unwrap_or(tracks.len() as i64);
    Ok(ArtistTracksPage {
        tracks,
        total,
        page,
    })
}

pub async fn album(http: &reqwest::Client, token: &str, album_id: i64) -> Result<AlbumData> {
    let v = get_json(
        http,
        token,
        &format!("{API}/albums/{album_id}/with-tracks"),
        &[],
    )
    .await?;
    let r = &v["result"];
    let title = r
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Альбом")
        .to_string();
    let cover = cover_url(
        r["coverUri"]
            .as_str()
            .or_else(|| r["cover"]["uri"].as_str()),
        "600x600",
    );
    let artist = r["artists"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x["name"].as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let year = r["year"]
        .as_i64()
        .or_else(|| r["originalReleaseYear"].as_i64())
        .unwrap_or(0);
    let mut tracks = Vec::new();
    if let Some(vols) = r["volumes"].as_array() {
        for vol in vols {
            if let Some(arr) = vol.as_array() {
                for t in arr {
                    if let Some(tv) = track_view(t) {
                        tracks.push(tv);
                    }
                }
            }
        }
    }
    Ok(AlbumData {
        id: album_id,
        title,
        cover,
        artist,
        year,
        tracks,
    })
}

pub async fn search(http: &reqwest::Client, token: &str, text: &str) -> Result<Vec<TrackView>> {
    let v = get_json(
        http,
        token,
        &format!("{API}/search"),
        &[("text", text), ("type", "all"), ("page", "0"), ("nocorrect", "false")],
    )
    .await?;
    Ok(v["result"]["tracks"]["results"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(track_view)
        .collect())
}

#[derive(serde::Serialize)]
pub struct WaveBatch {
    pub session_id: String,
    pub tracks: Vec<TrackView>,
}

fn parse_wave_batch(v: &Value, fallback_sid: &str) -> (String, Vec<TrackView>) {
    let result = &v["result"];
    let sid = result["radioSessionId"]
        .as_str()
        .unwrap_or(fallback_sid)
        .to_string();
    let seq = result["sequence"].as_array().cloned().unwrap_or_default();
    let tracks = seq
        .iter()
        .filter(|s| s["type"].as_str() == Some("track"))
        .filter_map(|s| track_view(&s["track"]))
        .collect();
    (sid, tracks)
}

async fn wave_station(http: &reqwest::Client, token: &str) -> Result<Vec<TrackView>> {
    let v = get_json(
        http,
        token,
        &format!("{API}/rotor/station/user:onyourwave/tracks"),
        &[],
    )
    .await?;
    let seq = v["result"]["sequence"].as_array().cloned().unwrap_or_default();
    Ok(seq
        .iter()
        .filter(|s| s["type"].as_str() == Some("track"))
        .filter_map(|s| track_view(&s["track"]))
        .collect())
}

async fn wave_more_inner(
    http: &reqwest::Client,
    token: &str,
    session_id: &str,
    queue: &[String],
) -> Result<Vec<TrackView>> {
    let body = serde_json::json!({ "queue": queue });
    let v = post_json(
        http,
        token,
        &format!("{API}/rotor/session/{session_id}/tracks"),
        &body,
    )
    .await?;
    let (_, tracks) = parse_wave_batch(&v, session_id);
    Ok(tracks)
}

async fn wave_session(
    http: &reqwest::Client,
    token: &str,
    seeds: Vec<String>,
) -> Result<WaveBatch> {
    let body = serde_json::json!({
        "seeds": seeds,
        "includeTracksInResponse": true
    });
    let v = post_json(http, token, &format!("{API}/rotor/session/new"), &body).await?;
    let (session_id, mut tracks) = parse_wave_batch(&v, "");
    if session_id.is_empty() || tracks.is_empty() {
        bail!("сессия волны недоступна");
    }

    let mut seen: Vec<String> = tracks.iter().map(|t| t.id.clone()).collect();
    for _ in 0..6 {
        if tracks.len() >= 30 {
            break;
        }
        let more = match wave_more_inner(http, token, &session_id, &seen).await {
            Ok(m) => m,
            Err(_) => break,
        };
        if more.is_empty() {
            break;
        }
        let before = tracks.len();
        for t in more {
            if !seen.contains(&t.id) {
                seen.push(t.id.clone());
                tracks.push(t);
            }
        }
        if tracks.len() == before {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    }
    Ok(WaveBatch { session_id, tracks })
}

pub async fn wave_start(http: &reqwest::Client, token: &str) -> Result<WaveBatch> {
    match wave_session(http, token, vec!["user:onyourwave".to_string()]).await {
        Ok(batch) => Ok(batch),
        Err(_) => {
            let tracks = wave_station(http, token).await?;
            Ok(WaveBatch {
                session_id: String::new(),
                tracks,
            })
        }
    }
}

pub async fn artist_wave(
    http: &reqwest::Client,
    token: &str,
    artist_id: i64,
) -> Result<WaveBatch> {
    wave_session(http, token, vec![format!("artist:{artist_id}")]).await
}

pub async fn wave_more(
    http: &reqwest::Client,
    token: &str,
    session_id: &str,
    queue: Vec<String>,
) -> Result<WaveBatch> {
    if session_id.is_empty() {
        let tracks = wave_station(http, token).await?;
        return Ok(WaveBatch {
            session_id: String::new(),
            tracks,
        });
    }
    let mut seen = queue;
    let mut tracks = Vec::new();
    for _ in 0..5 {
        let more = match wave_more_inner(http, token, session_id, &seen).await {
            Ok(m) => m,
            Err(_) => break,
        };
        if more.is_empty() {
            break;
        }
        let before = tracks.len();
        for t in more {
            if !seen.contains(&t.id) {
                seen.push(t.id.clone());
                tracks.push(t);
            }
        }
        if tracks.len() == before {
            break;
        }
        if tracks.len() >= 25 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    }
    Ok(WaveBatch {
        session_id: session_id.to_string(),
        tracks,
    })
}

fn xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let i = xml.find(&open)? + open.len();
    let j = xml[i..].find(&close)? + i;
    Some(xml[i..j].to_string())
}

pub async fn stream_url(http: &reqwest::Client, token: &str, track_key: &str) -> Result<String> {
    let v = get_json(
        http,
        token,
        &format!("{API}/tracks/{track_key}/download-info"),
        &[],
    )
    .await?;
    let arr = v["result"].as_array().cloned().unwrap_or_default();
    if arr.is_empty() {
        bail!("нет вариантов загрузки — возможно, нужна подписка Плюс");
    }
    let is_mp3 = |i: &&Value| i["codec"].as_str() == Some("mp3");
    let not_preview = |i: &&Value| !i["preview"].as_bool().unwrap_or(false);
    let bitrate = |i: &Value| i["bitrateInKbps"].as_i64().unwrap_or(0);

    let pick = arr
        .iter()
        .filter(|i| is_mp3(i) && not_preview(i))
        .max_by_key(|i| bitrate(i))
        .or_else(|| arr.iter().filter(not_preview).max_by_key(|i| bitrate(i)))
        .or_else(|| arr.iter().max_by_key(|i| i["bitrateInKbps"].as_i64().unwrap_or(0)))
        .ok_or_else(|| anyhow!("нет вариантов загрузки"))?;

    let direct = pick["direct"].as_bool().unwrap_or(false);
    let url = pick["downloadInfoUrl"]
        .as_str()
        .or_else(|| pick["download_info_url"].as_str())
        .ok_or_else(|| anyhow!("API не вернул downloadInfoUrl"))?;

    if direct {
        return Ok(url.to_string());
    }

    let xml = common(http.get(url), token)
        .send()
        .await
        .context("нет соединения с CDN Яндекса")?
        .error_for_status()?
        .text()
        .await?;

    let host = xml_tag(&xml, "host").ok_or_else(|| anyhow!("в XML нет host"))?;
    let path = xml_tag(&xml, "path").ok_or_else(|| anyhow!("в XML нет path"))?;
    let ts = xml_tag(&xml, "ts").ok_or_else(|| anyhow!("в XML нет ts"))?;
    let s = xml_tag(&xml, "s").ok_or_else(|| anyhow!("в XML нет s"))?;

    let path_tail: String = path.chars().skip(1).collect();
    let mut hasher = Md5::new();
    hasher.update(format!("{SALT}{path_tail}{s}").as_bytes());
    let sign = format!("{:x}", hasher.finalize());

    Ok(format!("https://{host}/get-mp3/{sign}/{ts}{path}"))
}

pub async fn likes_ids(http: &reqwest::Client, token: &str, uid: i64) -> Result<Vec<String>> {
    let v = get_json(http, token, &format!("{API}/users/{uid}/likes/tracks"), &[]).await?;
    // API отдаёт result.library.tracks; старый формат — result.tracks.
    let arr = v["result"]["library"]["tracks"]
        .as_array()
        .or_else(|| v["result"]["tracks"].as_array())
        .cloned()
        .unwrap_or_default();
    Ok(arr
        .iter()
        .filter_map(|t| {
            let id = t.get("id").and_then(id_str)?;
            let album = t.get("albumId").and_then(id_str).unwrap_or_default();
            Some(if album.is_empty() {
                id
            } else {
                format!("{id}:{album}")
            })
        })
        .collect())
}

pub async fn set_like(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    track_key: &str,
    liked: bool,
) -> Result<()> {
    let action = if liked { "add-multiple" } else { "remove" };
    let res = common(
        http.post(format!("{API}/users/{uid}/likes/tracks/{action}")),
        token,
    )
    .form(&[("track-ids", track_key)])
    .send()
    .await
    .context("нет соединения с Яндексом")?;
    if !res.status().is_success() {
        bail!("Яндекс API {}", res.status());
    }
    Ok(())
}

fn json_id(s: &str) -> Value {
    match s.parse::<i64>() {
        Ok(n) => Value::from(n),
        Err(_) => Value::from(s),
    }
}

fn playlist_has_track(r: &Value, tid: &str) -> bool {
    r["tracks"]
        .as_array()
        .map(|arr| {
            arr.iter().any(|t| {
                id_str(t.get("id").unwrap_or(&Value::Null)).as_deref() == Some(tid)
            })
        })
        .unwrap_or(false)
}

/// Добавить трек в пользовательский плейлист: POST /users/{uid}/playlists/{kind}/change
/// с diff = [{"op":"insert","at":0,"tracks":[{"id":..,"albumId":..}]}].
pub async fn playlist_add_track(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    kind: i64,
    track_key: &str,
) -> Result<()> {
    let (tid, aid) = match track_key.split_once(':') {
        Some((a, b)) => (a.to_string(), Some(b.to_string())),
        None => (track_key.to_string(), None),
    };
    if tid.is_empty() {
        bail!("некорректный ключ трека");
    }
    for attempt in 0..2 {
        let pl = get_json(
            http,
            token,
            &format!("{API}/users/{uid}/playlists/{kind}"),
            &[],
        )
        .await?;
        let r = &pl["result"];
        if playlist_has_track(r, &tid) {
            bail!("трек уже в этом плейлисте");
        }
        let rev = r["revision"].as_i64().unwrap_or(1);
        let mut track = serde_json::Map::new();
        track.insert("id".to_string(), json_id(&tid));
        if let Some(a) = &aid {
            track.insert("albumId".to_string(), json_id(a));
        }
        let diff = serde_json::json!([
            { "op": "insert", "at": 0, "tracks": [Value::Object(track)] }
        ])
        .to_string();
        let kind_s = kind.to_string();
        let rev_s = rev.to_string();
        let res = common(
            http.post(format!("{API}/users/{uid}/playlists/{kind}/change")),
            token,
        )
        .form(&[
            ("kind", kind_s.as_str()),
            ("revision", rev_s.as_str()),
            ("diff", diff.as_str()),
        ])
        .send()
        .await
        .context("нет соединения с Яндексом")?;
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        if status.is_success() {
            return Ok(());
        }
        // 412 — ревизия плейлиста успела измениться: перечитываем и пробуем ещё раз.
        if status.as_u16() == 412 && attempt == 0 {
            continue;
        }
        bail!(
            "Яндекс API {status}: {}",
            text.chars().take(200).collect::<String>()
        );
    }
    bail!("не удалось изменить плейлист");
}

pub async fn playlist_create(
    http: &reqwest::Client,
    token: &str,
    uid: i64,
    title: &str,
) -> Result<PlaylistCard> {
    let title = title.trim();
    if title.is_empty() {
        bail!("укажите название плейлиста");
    }
    let res = common(
        http.post(format!("{API}/users/{uid}/playlists/create")),
        token,
    )
    .form(&[("title", title), ("visibility", "public")])
    .send()
    .await
    .context("нет соединения с Яндексом")?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        bail!(
            "Яндекс API {status}: {}",
            text.chars().take(200).collect::<String>()
        );
    }
    let v: Value = serde_json::from_str(&text).context("некорректный ответ API")?;
    playlist_card(&v["result"]).ok_or_else(|| anyhow!("Яндекс не вернул созданный плейлист"))
}

#[derive(Serialize)]
pub struct LyricsData {
    pub has: bool,
    pub text: String,
    pub subscriber_only: bool,
}

fn lrc_plain(raw: &str) -> String {
    let mut lines: Vec<String> = Vec::new();
    for line in raw.lines() {
        let mut s = line.trim();
        while s.starts_with('[') {
            if let Some(pos) = s.find(']') {
                s = s[pos + 1..].trim_start();
            } else {
                break;
            }
        }
        lines.push(s.to_string());
    }
    let mut out = String::new();
    let mut blank = 0;
    for l in lines {
        if l.is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&l);
    }
    out.trim().to_string()
}

pub async fn lyrics(
    http: &reqwest::Client,
    token: &str,
    track_key: &str,
) -> Result<LyricsData> {
    let numeric = track_key.split(':').next().unwrap_or(track_key);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .context("время")?
        .as_secs();
    let mut mac = Hmac::<Sha256>::new_from_slice(b"p93jhgh689SBReK6ghtw62")?;
    mac.update(format!("{numeric}{ts}").as_bytes());
    let sign = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    let ts_s = ts.to_string();
    let v = get_json(
        http,
        token,
        &format!("{API}/tracks/{numeric}/lyrics"),
        &[("timeStamp", ts_s.as_str()), ("sign", sign.as_str())],
    )
    .await?;
    let url = v["result"]["downloadUrl"].as_str().unwrap_or("");
    if url.is_empty() {
        bail!("текст не найден");
    }
    let res = http
        .get(url)
        .header("User-Agent", UA)
        .send()
        .await
        .context("не удалось скачать текст")?;
    let raw = res.text().await.unwrap_or_default();
    let lower = raw.to_lowercase();
    let subscriber_only = lower.contains("подписк") || lower.contains("плюс");
    let text = lrc_plain(&raw);
    Ok(LyricsData {
        has: !text.is_empty() && !subscriber_only,
        text,
        subscriber_only,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playlist_diff_helpers() {
        assert_eq!(json_id("123"), serde_json::json!(123));
        assert_eq!(json_id("abc"), serde_json::json!("abc"));
        let pl = serde_json::json!({"tracks": [{"id": 79071659, "track": {"id": "79071659"}}]});
        assert!(playlist_has_track(&pl, "79071659"));
        assert!(!playlist_has_track(&pl, "111"));
        assert!(!playlist_has_track(&serde_json::json!({}), "1"));
    }

    #[test]
    fn similar_parse() {
        let s = similar_artist(&serde_json::json!({
            "id": 15691816, "name": "ANNA ASTI",
            "cover": {"uri": "avatars.yandex.net/x/%%"}
        }))
        .expect("similar");
        assert_eq!(s.id, 15691816);
        assert_eq!(s.name, "ANNA ASTI");
        assert_eq!(s.cover, "https://avatars.yandex.net/x/400x400");
    }

    #[test]
    fn xml_parse() {
        let xml = "<download-info><host>s1.storage.yandex.net</host><path>/get-mp3/aa/bb/track.mp3</path><ts>123</ts><s>deadbeef</s></download-info>";
        assert_eq!(xml_tag(xml, "host").as_deref(), Some("s1.storage.yandex.net"));
        assert_eq!(xml_tag(xml, "ts").as_deref(), Some("123"));
        assert_eq!(xml_tag(xml, "path").as_deref(), Some("/get-mp3/aa/bb/track.mp3"));
    }

    #[test]
    fn cover_url_works() {
        assert_eq!(
            cover_url(Some("avatars.yandex.net/x/%%"), "400x400"),
            "https://avatars.yandex.net/x/400x400"
        );
        assert_eq!(cover_url(None, "400x400"), "");
    }
}

#[tokio::test]
#[ignore]
async fn live_wave_session() {
    let Ok(token) = std::env::var("YM_TOKEN") else {
        return;
    };
    let http = reqwest::Client::new();
    let b1 = wave_start(&http, &token).await.expect("wave_start");
    println!(
        "WAVE_START tracks={} session={}",
        b1.tracks.len(),
        !b1.session_id.is_empty()
    );
    assert!(b1.tracks.len() >= 10, "wave too short: {}", b1.tracks.len());
    let seen: Vec<String> = b1.tracks.iter().map(|t| t.id.clone()).collect();
    let b2 = wave_more(&http, &token, &b1.session_id, seen)
        .await
        .expect("wave_more");
    println!("WAVE_MORE tracks={}", b2.tracks.len());
    assert!(!b2.tracks.is_empty());
}

#[tokio::test]
#[ignore]
async fn live_artist_album() {
    let Ok(token) = std::env::var("YM_TOKEN") else {
        return;
    };
    let http = reqwest::Client::new();
    let a = artist(&http, &token, 666984).await.expect("artist");
    println!(
        "ARTIST {} tracks={} albums={} cover={}",
        a.name,
        a.tracks.len(),
        a.albums.len(),
        !a.cover.is_empty()
    );
    assert!(!a.name.is_empty());
    assert!(!a.tracks.is_empty());
    let al = album(&http, &token, a.albums[0].id).await.expect("album");
    println!(
        "ALBUM {} year={} tracks={} artist={}",
        al.title,
        al.year,
        al.tracks.len(),
        al.artist
    );
    assert!(!al.tracks.is_empty());
    let w = artist_wave(&http, &token, 666984).await.expect("artist_wave");
    println!("ARTIST_WAVE tracks={}", w.tracks.len());
    assert!(!w.tracks.is_empty());
}

#[tokio::test]
#[ignore]
async fn live_lyrics() {
    let Ok(token) = std::env::var("YM_TOKEN") else {
        return;
    };
    let http = reqwest::Client::new();
    let l = lyrics(&http, &token, "79071659:16969949")
        .await
        .expect("lyrics");
    println!(
        "LYRICS has={} sub_only={} len={}",
        l.has,
        l.subscriber_only,
        l.text.len()
    );
    if l.has {
        println!("{}", l.text.chars().take(160).collect::<String>());
    }
}

#[tokio::test]
#[ignore]
async fn live_artist_extras() {
    let Ok(token) = std::env::var("YM_TOKEN") else {
        return;
    };
    let http = reqwest::Client::new();
    let a = artist(&http, &token, 666984).await.expect("artist");
    println!(
        "ARTIST {} albums={}/{} tracks={}/{} similar={}",
        a.name,
        a.albums.len(),
        a.albums_total,
        a.tracks.len(),
        a.tracks_total,
        a.similar.len()
    );
    assert!(a.albums_total as usize >= a.albums.len());
    assert!(!a.similar.is_empty());
    let p2 = artist_tracks(&http, &token, 666984, 1).await.expect("page 1");
    println!("ARTIST_TRACKS page1={} total={}", p2.tracks.len(), p2.total);
    assert!(!p2.tracks.is_empty());
}

#[tokio::test]
#[ignore]
async fn live_playlist_create_add_delete() {
    let (Ok(token), Ok(uid_s)) = (std::env::var("YM_TOKEN"), std::env::var("YM_UID")) else {
        return;
    };
    let uid: i64 = uid_s.parse().unwrap_or(0);
    if uid == 0 {
        return;
    }
    let http = reqwest::Client::new();
    let likes = likes_ids(&http, &token, uid).await.expect("likes");
    assert!(!likes.is_empty(), "нужен хотя бы один лайк для теста");
    let card = playlist_create(&http, &token, uid, "BM test (удалить)")
        .await
        .expect("create");
    println!("PLAYLIST_CREATE kind={} title={}", card.kind, card.title);
    let add = playlist_add_track(&http, &token, uid, card.kind, &likes[0]).await;
    println!("PLAYLIST_ADD {:?}", add.as_ref().map(|_| "ok"));
    // повторное добавление должно вернуть «уже в этом плейлисте»
    let dup = playlist_add_track(&http, &token, uid, card.kind, &likes[0]).await;
    assert!(dup.is_err());
    let pl = playlist(&http, &token, uid, card.kind).await.expect("playlist");
    println!("PLAYLIST_AFTER tracks={} title={}", pl.tracks.len(), pl.title);
    assert!(pl.tracks.len() == 1);
    // удалить тестовый плейлист
    let res = common(
        http.post(format!("{API}/users/{uid}/playlists/{}/delete", card.kind)),
        &token,
    )
    .send()
    .await
    .expect("delete");
    assert!(res.status().is_success());
    println!("PLAYLIST_DELETE ok");
    add.expect("add");
}
