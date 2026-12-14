use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;

const API: &str = "https://api-v2.soundcloud.com";
const UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const FALLBACK_CLIENT_ID: &str = "KKzJxmw11tYpCs6T24P4uUYhqmjalG6M";

#[derive(Serialize, Clone)]
pub struct ScTrack {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover: String,
    pub permalink: String,
    pub streamable: bool,
}

#[derive(Serialize, Clone)]
pub struct ScPlaylist {
    pub id: i64,
    pub title: String,
    pub track_count: i64,
    pub cover: String,
    pub user: String,
}

#[derive(Serialize)]
pub struct ScPlaylistData {
    pub title: String,
    pub cover: String,
    pub tracks: Vec<ScTrack>,
}

#[derive(Serialize, Clone)]
pub struct ScAccount {
    pub id: i64,
    pub username: String,
    pub permalink: String,
    pub avatar: String,
}

#[derive(Serialize, Clone)]
pub struct ScStream {
    pub url: String,
    pub kind: String,
}

#[derive(Serialize)]
pub struct ScResolve {
    pub kind: String,
    pub track: Option<ScTrack>,
    pub playlist_id: Option<i64>,
    pub title: String,
}

pub struct SoundCloud {
    http: reqwest::Client,
    client_id: Mutex<Option<String>>,
}

fn sc_cover(url: Option<&str>) -> String {
    url.map(|u| {
        let mut s = u.to_string();
        if s.contains("i1.sndcdn.com") {
            s = s.replace("i1.sndcdn.com", "i2.sndcdn.com");
        }
        if s.contains("i4.sndcdn.com") {
            s = s.replace("i4.sndcdn.com", "i3.sndcdn.com");
        }
        s = s.replace("-large.", "-t500x500.");
        s
    })
    .unwrap_or_default()
}

fn sc_track(t: &Value) -> Option<ScTrack> {
    let id = t.get("id").and_then(|v| v.as_i64())?;
    let title = t
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Без названия")
        .to_string();
    let artist = t
        .get("user")
        .and_then(|u| u.get("username"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let album = t
        .get("genre")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let duration_ms = t.get("duration").and_then(|v| v.as_i64()).unwrap_or(0);
    let mut cover = sc_cover(t.get("artwork_url").and_then(|v| v.as_str()));
    if cover.is_empty() {
        cover = sc_cover(
            t.get("user")
                .and_then(|u| u.get("avatar_url"))
                .and_then(|v| v.as_str()),
        );
    }
    let permalink = t
        .get("permalink_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let streamable = t
        .get("streamable")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    Some(ScTrack {
        id,
        title,
        artist,
        album,
        duration_ms,
        cover,
        permalink,
        streamable,
    })
}

fn sc_playlist(p: &Value) -> Option<ScPlaylist> {
    let id = p.get("id").and_then(|v| v.as_i64())?;
    let title = p
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Плейлист")
        .to_string();
    let track_count = p
        .get("track_count")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let mut cover = sc_cover(p.get("artwork_url").and_then(|v| v.as_str()));
    if cover.is_empty() {
        cover = sc_cover(
            p.get("user")
                .and_then(|u| u.get("avatar_url"))
                .and_then(|v| v.as_str()),
        );
    }
    let user = p
        .get("user")
        .and_then(|u| u.get("username"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Some(ScPlaylist {
        id,
        title,
        track_count,
        cover,
        user,
    })
}

impl SoundCloud {
    pub fn new(http: reqwest::Client) -> Self {
        Self {
            http,
            client_id: Mutex::new(None),
        }
    }

    fn find_after(haystack: &str, needle: &str, len: usize) -> Option<String> {
        let i = haystack.find(needle)? + needle.len();
        let end = i.checked_add(len)?;
        let s = haystack.get(i..end)?;
        if s.chars().all(|c| c.is_ascii_alphanumeric()) {
            Some(s.to_string())
        } else {
            None
        }
    }

    async fn discover_client_id(&self) -> Result<String> {
        // Мобильный сайт доступен там, где основной домен заблокирован,
        // и содержит clientId в конфиге страницы.
        if let Ok(res) = self
            .http
            .get("https://m.soundcloud.com/")
            .header("User-Agent", UA)
            .header("Accept", "text/html,application/xhtml+xml")
            .send()
            .await
        {
            if res.status().is_success() {
                let html = res.text().await.unwrap_or_default();
                if let Some(id) = Self::find_after(&html, "\"clientId\":\"", 32) {
                    return Ok(id);
                }
            }
        }
        // Десктопная страница + JS-ассеты (если домен доступен).
        if let Ok(res) = self
            .http
            .get("https://soundcloud.com/")
            .header("User-Agent", UA)
            .header("Accept", "text/html,application/xhtml+xml")
            .send()
            .await
        {
            if res.status().is_success() {
                let html = res.text().await.unwrap_or_default();
                let mut assets = Vec::new();
                for part in html.split("<script").skip(1) {
                    if let Some(src_start) = part.find("src=\"") {
                        let rest = &part[src_start + 5..];
                        if let Some(end) = rest.find('"') {
                            let src = &rest[..end];
                            if src.contains("a-v2.sndcdn.com/assets/") {
                                assets.push(src.to_string());
                            }
                        }
                    }
                }
                for asset in assets.iter().rev() {
                    if let Ok(r) = self
                        .http
                        .get(asset)
                        .header("User-Agent", UA)
                        .send()
                        .await
                    {
                        if let Ok(js) = r.text().await {
                            if let Some(id) = Self::find_after(&js, "client_id:\"", 32) {
                                return Ok(id);
                            }
                        }
                    }
                }
            }
        }
        bail!("не удалось определить client_id SoundCloud")
    }

    async fn client_id(&self, force: bool) -> Result<String> {
        if !force {
            if let Ok(lock) = self.client_id.lock() {
                if let Some(id) = lock.clone() {
                    return Ok(id);
                }
            }
        }
        let id = self
            .discover_client_id()
            .await
            .unwrap_or_else(|_| FALLBACK_CLIENT_ID.to_string());
        if let Ok(mut lock) = self.client_id.lock() {
            *lock = Some(id.clone());
        }
        Ok(id)
    }

    async fn get(
        &self,
        path: &str,
        params: &[(&str, String)],
        token: Option<&str>,
    ) -> Result<Value> {
        for attempt in 0..2 {
            let cid = self.client_id(attempt > 0).await?;
            let mut qs: Vec<(String, String)> = params
                .iter()
                .map(|(k, v)| (k.to_string(), v.clone()))
                .collect();
            qs.push(("client_id".to_string(), cid));
            let mut rb = self
                .http
                .get(format!("{API}{path}"))
                .header("User-Agent", UA)
                .header("Accept", "application/json")
                .header("Referer", "https://soundcloud.com/")
                .query(&qs);
            if let Some(t) = token {
                rb = rb.header("Authorization", format!("OAuth {t}"));
            }
            let res = rb.send().await.context("нет соединения с SoundCloud")?;
            let status = res.status();
            let text = res.text().await.unwrap_or_default();
            if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
                continue;
            }
            if !status.is_success() {
                bail!(
                    "SoundCloud API {status}: {}",
                    text.chars().take(200).collect::<String>()
                );
            }
            if text.is_empty() {
                bail!("SoundCloud вернул пустой ответ");
            }
            return serde_json::from_str(&text).context("некорректный ответ SoundCloud");
        }
        bail!("SoundCloud не авторизовал запрос")
    }

    async fn get_url(&self, url: &str, token: Option<&str>) -> Result<Value> {
        for attempt in 0..2 {
            let cid = self.client_id(attempt > 0).await?;
            let sep = if url.contains('?') { '&' } else { '?' };
            let full = if url.contains("client_id=") {
                url.to_string()
            } else {
                format!("{url}{sep}client_id={cid}")
            };
            let mut rb = self
                .http
                .get(&full)
                .header("User-Agent", UA)
                .header("Accept", "application/json")
                .header("Referer", "https://soundcloud.com/");
            if let Some(t) = token {
                rb = rb.header("Authorization", format!("OAuth {t}"));
            }
            let res = rb.send().await.context("нет соединения с SoundCloud")?;
            let status = res.status();
            let text = res.text().await.unwrap_or_default();
            if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
                continue;
            }
            if !status.is_success() {
                bail!(
                    "SoundCloud API {status}: {}",
                    text.chars().take(200).collect::<String>()
                );
            }
            if text.is_empty() {
                bail!("SoundCloud вернул пустой ответ");
            }
            return serde_json::from_str(&text).context("некорректный ответ SoundCloud");
        }
        bail!("SoundCloud не авторизовал запрос")
    }

    pub async fn search(&self, q: &str, offset: u32) -> Result<Vec<ScTrack>> {
        let v = self
            .get(
                "/search/tracks",
                &[
                    ("q", q.to_string()),
                    ("limit", "30".to_string()),
                    ("offset", offset.to_string()),
                ],
                None,
            )
            .await?;
        Ok(v["collection"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(sc_track)
            .collect())
    }

    pub async fn search_playlists(&self, q: &str, offset: u32) -> Result<Vec<ScPlaylist>> {
        let v = self
            .get(
                "/search/playlists",
                &[
                    ("q", q.to_string()),
                    ("limit", "12".to_string()),
                    ("offset", offset.to_string()),
                ],
                None,
            )
            .await?;
        Ok(v["collection"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(sc_playlist)
            .collect())
    }

    pub async fn charts(&self) -> Result<Vec<ScTrack>> {
        let v = self
            .get(
                "/charts",
                &[
                    ("kind", "trending".to_string()),
                    ("genre", "soundcloud:genres:all-music".to_string()),
                    ("limit", "30".to_string()),
                ],
                None,
            )
            .await?;
        Ok(v["collection"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|x| x.get("track").and_then(sc_track))
            .collect())
    }

    pub async fn me(&self, token: &str) -> Result<ScAccount> {
        let v = self.get("/me", &[], Some(token)).await?;
        Ok(ScAccount {
            id: v.get("id").and_then(|x| x.as_i64()).unwrap_or(0),
            username: v
                .get("username")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            permalink: v
                .get("permalink_url")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            avatar: sc_cover(v.get("avatar_url").and_then(|x| x.as_str())),
        })
    }

    pub async fn verify(&self, token: &str) -> Result<ScAccount> {
        let cid = self.client_id(false).await?;
        let res = self
            .http
            .post(format!(
                "https://api-auth.soundcloud.com/connect/session?client_id={cid}"
            ))
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .json(&serde_json::json!({"session": {"access_token": token}}))
            .send()
            .await
            .context("нет соединения с api-auth.soundcloud.com")?;
        if !res.status().is_success() {
            bail!("SoundCloud отклонил токен ({})", res.status());
        }
        self.me(token).await
    }

    pub async fn likes(&self, user_id: i64) -> Result<Vec<ScTrack>> {
        let mut v = self
            .get(
                &format!("/users/{user_id}/likes"),
                &[
                    ("limit", "200".to_string()),
                    ("linked_partitioning", "1".to_string()),
                ],
                None,
            )
            .await?;
        let mut out: Vec<ScTrack> = Vec::new();
        let mut pages = 0u32;
        loop {
            if let Some(arr) = v["collection"].as_array() {
                for x in arr {
                    if let Some(t) = x.get("track").and_then(sc_track) {
                        out.push(t);
                    }
                }
            }
            let next_url = v["next_href"].as_str().map(|s| s.to_string());
            let Some(next) = next_url else { break };
            if next.is_empty() || pages >= 24 || out.len() >= 5000 {
                break;
            }
            pages += 1;
            let url = if next.starts_with("http") {
                next
            } else {
                format!("{API}{next}")
            };
            v = match self.get_url(&url, None).await {
                Ok(x) => x,
                Err(_) => break,
            };
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        }
        Ok(out)
    }

    pub async fn user_playlists(&self, user_id: i64) -> Result<Vec<ScPlaylist>> {
        let v = self
            .get(
                &format!("/users/{user_id}/playlists"),
                &[("limit", "50".to_string())],
                None,
            )
            .await?;
        Ok(v["collection"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(sc_playlist)
            .collect())
    }

    pub async fn playlist(&self, id: i64) -> Result<ScPlaylistData> {
        let v = self
            .get(&format!("/playlists/{id}"), &[], None)
            .await?;
        let title = v
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("Плейлист")
            .to_string();
        let mut cover = sc_cover(v.get("artwork_url").and_then(|x| x.as_str()));
        if cover.is_empty() {
            cover = sc_cover(
                v.get("user")
                    .and_then(|u| u.get("avatar_url"))
                    .and_then(|x| x.as_str()),
            );
        }
        let tracks = v
            .get("tracks")
            .and_then(|x| x.as_array())
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(sc_track)
            .collect();
        Ok(ScPlaylistData {
            title,
            cover,
            tracks,
        })
    }

    pub async fn set_like(
        &self,
        token: &str,
        user_id: i64,
        track_id: i64,
        liked: bool,
    ) -> Result<()> {
        let cid = self.client_id(false).await?;
        let url = format!("{API}/users/{user_id}/track_likes/{track_id}?client_id={cid}");
        let rb = if liked {
            self.http.put(&url)
        } else {
            self.http.delete(&url)
        };
        let res = rb
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("Referer", "https://soundcloud.com/")
            .header("Authorization", format!("OAuth {token}"))
            .send()
            .await
            .context("нет соединения с SoundCloud")?;
        if !res.status().is_success() {
            bail!("SoundCloud {}", res.status());
        }
        Ok(())
    }

    /// Добавить трек в плейлист: PUT /playlists/{id} с полным списком треков.
    pub async fn add_to_playlist(
        &self,
        token: &str,
        playlist_id: i64,
        track_id: i64,
    ) -> Result<()> {
        let v = self
            .get(&format!("/playlists/{playlist_id}"), &[], Some(token))
            .await?;
        let mut ids: Vec<i64> = v
            .get("tracks")
            .and_then(|t| t.as_array())
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|t| t.get("id").and_then(|x| x.as_i64()))
            .collect();
        if ids.contains(&track_id) {
            bail!("трек уже в этом плейлисте");
        }
        ids.push(track_id);
        let tracks: Vec<Value> = ids
            .iter()
            .map(|id| serde_json::json!({ "id": id }))
            .collect();
        let cid = self.client_id(false).await?;
        let res = self
            .http
            .put(format!("{API}/playlists/{playlist_id}?client_id={cid}"))
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("Referer", "https://soundcloud.com/")
            .header("Authorization", format!("OAuth {token}"))
            .json(&serde_json::json!({ "playlist": { "tracks": tracks } }))
            .send()
            .await
            .context("нет соединения с SoundCloud")?;
        if !res.status().is_success() {
            let st = res.status();
            let text = res.text().await.unwrap_or_default();
            bail!(
                "SoundCloud {st}: {}",
                text.chars().take(160).collect::<String>()
            );
        }
        Ok(())
    }

    pub async fn resolve(&self, url: &str) -> Result<ScResolve> {
        let v = self
            .get("/resolve", &[("url", url.to_string())], None)
            .await?;
        let kind = v["kind"].as_str().unwrap_or("").to_string();
        if kind == "track" {
            let track = sc_track(&v);
            let title = track
                .as_ref()
                .map(|t| t.title.clone())
                .unwrap_or_default();
            return Ok(ScResolve {
                kind,
                track,
                playlist_id: None,
                title,
            });
        }
        if kind == "playlist" {
            return Ok(ScResolve {
                kind,
                track: None,
                playlist_id: v["id"].as_i64(),
                title: v["title"].as_str().unwrap_or("").to_string(),
            });
        }
        Ok(ScResolve {
            kind,
            track: None,
            playlist_id: None,
            title: v["username"].as_str().unwrap_or("").to_string(),
        })
    }

    pub async fn stream(&self, track_id: i64, token: Option<&str>) -> Result<ScStream> {
        let v = self
            .get(&format!("/tracks/{track_id}"), &[], token)
            .await?;
        let transcodings = v["media"]["transcodings"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if transcodings.is_empty() {
            bail!("у трека нет аудио (Go+ или ограничение региона)");
        }
        let pick = transcodings
            .iter()
            .find(|t| t["format"]["protocol"].as_str() == Some("hls"))
            .or_else(|| {
                transcodings
                    .iter()
                    .find(|t| t["format"]["protocol"].as_str() == Some("progressive"))
            })
            .or_else(|| transcodings.first())
            .ok_or_else(|| anyhow!("нет транскодинга"))?;
        let proto = pick["format"]["protocol"].as_str().unwrap_or("");
        let url = pick["url"]
            .as_str()
            .ok_or_else(|| anyhow!("нет URL транскодинга"))?;
        let cid = self.client_id(false).await?;
        let sep = if url.contains('?') { "&" } else { "?" };
        let mut rb = self
            .http
            .get(format!("{url}{sep}client_id={cid}"))
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("Referer", "https://soundcloud.com/");
        if let Some(t) = token {
            rb = rb.header("Authorization", format!("OAuth {t}"));
        }
        let res = rb
            .send()
            .await
            .context("нет соединения с медиасервером SoundCloud")?;
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        if !status.is_success() {
            bail!("SoundCloud media {status}");
        }
        let m: Value = serde_json::from_str(&text).context("некорректный ответ media")?;
        let stream_url = m["url"]
            .as_str()
            .ok_or_else(|| anyhow!("SoundCloud не отдал ссылку на поток"))?
            .to_string();
        Ok(ScStream {
            url: stream_url,
            kind: if proto == "progressive" {
                "progressive".to_string()
            } else {
                "hls".to_string()
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_search_charts_stream() {
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap();
        let sc = SoundCloud::new(http);
        let tracks = sc.search("lofi", 0).await.expect("search");
        assert!(!tracks.is_empty(), "search empty");
        println!(
            "SEARCH OK: {} - {} (id {}) cover={}",
            tracks[0].artist, tracks[0].title, tracks[0].id, tracks[0].cover
        );
        let charts = sc.charts().await.expect("charts");
        assert!(!charts.is_empty(), "charts empty");
        println!("CHARTS OK: {}", charts.len());
        let stream = sc.stream(tracks[0].id, None).await.expect("stream");
        println!(
            "STREAM OK: kind={} url={}",
            stream.kind,
            &stream.url[..stream.url.len().min(90)]
        );
        assert!(stream.url.starts_with("https://"));
    }
}

#[tokio::test]
#[ignore]
async fn live_sc_search_pages() {
    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .unwrap();
    let sc = SoundCloud::new(http);
    let p1 = sc.search("lofi", 0).await.expect("page1");
    let p2 = sc.search("lofi", 30).await.expect("page2");
    let pl = sc.search_playlists("lofi", 0).await.expect("playlists");
    println!(
        "SC_SEARCH page1={} page2={} playlists={}",
        p1.len(),
        p2.len(),
        pl.len()
    );
    assert!(!p1.is_empty());
    assert!(!p2.is_empty());
    assert!(!pl.is_empty());
}
