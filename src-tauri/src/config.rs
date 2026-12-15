use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone)]
pub struct Config {
    #[serde(default)]
    pub token: String,
    #[serde(default = "default_volume")]
    pub volume: f32,
    #[serde(default)]
    pub last_folder: String,
    #[serde(default)]
    pub login: String,
    #[serde(default)]
    pub uid: i64,
    #[serde(default)]
    pub sc_token: String,
    #[serde(default)]
    pub sc_login: String,
    #[serde(default)]
    pub sc_uid: i64,
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default)]
    pub vk_token: String,
    #[serde(default)]
    pub vk_uid: i64,
    #[serde(default)]
    pub vk_name: String,
    #[serde(default)]
    pub bm_token: String,
    #[serde(default)]
    pub bm_email: String,
}

fn default_volume() -> f32 {
    0.8
}

fn default_provider() -> String {
    "yandex".to_string()
}

impl Default for Config {
    fn default() -> Self {
        Self {
            token: String::new(),
            volume: 0.8,
            last_folder: String::new(),
            login: String::new(),
            uid: 0,
            sc_token: String::new(),
            sc_login: String::new(),
            sc_uid: 0,
            provider: default_provider(),
            vk_token: String::new(),
            vk_uid: 0,
            vk_name: String::new(),
            bm_token: String::new(),
            bm_email: String::new(),
        }
    }
}

pub fn config_path() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let dir = PathBuf::from(base).join("BrokenMusic");
    let _ = fs::create_dir_all(&dir);
    dir.join("config.json")
}

pub fn load() -> Config {
    fs::read_to_string(config_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(cfg: &Config) {
    if let Ok(text) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(config_path(), text);
    }
}
