use serde::Serialize;
use std::fs;
use std::io;

#[derive(Serialize, Clone)]
pub struct LocalTrack {
    pub path: String,
    pub name: String,
}

const AUDIO_EXTS: [&str; 4] = ["mp3", "flac", "wav", "ogg"];

fn walk(dir: &str, out: &mut Vec<LocalTrack>) {
    let rd = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(_) => return,
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(&path.to_string_lossy(), out);
        } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            if AUDIO_EXTS.contains(&ext.to_lowercase().as_str()) {
                let name = path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                out.push(LocalTrack {
                    path: path.to_string_lossy().to_string(),
                    name,
                });
            }
        }
    }
}

pub fn scan(dir: &str) -> io::Result<Vec<LocalTrack>> {
    let meta = fs::metadata(dir)?;
    if !meta.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "это не папка",
        ));
    }
    let mut out = Vec::new();
    walk(dir, &mut out);
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}
