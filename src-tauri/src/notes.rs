//! Per-PR notes: one Markdown file per pull request, `<owner>/<repo>/<number>.md`,
//! in GHBuddy's data folder. Like xivly's library, that folder defaults to
//! iCloud Drive on macOS ("iCloud Drive/GHBuddy", so it syncs and is backed up)
//! and to ~/Documents/GHBuddy elsewhere; Settings can point it somewhere else.
//! Only the folder's location lives in the app config dir (config.json).

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{Error, Result};

#[derive(Default, Serialize, Deserialize)]
struct Config {
    /// The data folder, if the user chose one (else the default).
    data_dir: Option<PathBuf>,
}

fn config_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("config.json"))
}

fn load_config(app: &AppHandle) -> Result<Config> {
    match fs::read(config_path(app)?) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(e) => Err(e.into()),
    }
}

/// macOS with iCloud Drive on: "iCloud Drive/GHBuddy". Otherwise ~/Documents/GHBuddy.
fn default_data_dir(home: &Path, documents: &Path) -> PathBuf {
    let icloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    if cfg!(target_os = "macos") && icloud.is_dir() { icloud.join("GHBuddy") } else { documents.join("GHBuddy") }
}

fn default_dir(app: &AppHandle) -> Result<PathBuf> {
    let documents = app.path().document_dir().or_else(|_| app.path().home_dir().map(|h| h.join("Documents")))?;
    Ok(default_data_dir(&app.path().home_dir()?, &documents))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    match load_config(app)?.data_dir {
        Some(d) => Ok(d),
        None => default_dir(app),
    }
}

fn is_icloud(p: &Path) -> bool {
    p.components().any(|c| c.as_os_str() == "com~apple~CloudDocs")
}

/// `<owner>/<repo>/<number>.md`, with names checked (they become paths).
fn relative(owner: &str, repo: &str, number: u32) -> Result<PathBuf> {
    let ok = |s: &str| !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !ok(owner) || !ok(repo) {
        return Err(Error(format!("Invalid repository: {owner}/{repo}")));
    }
    Ok(PathBuf::from(owner).join(repo).join(format!("{number}.md")))
}

fn note_path(app: &AppHandle, owner: &str, repo: &str, number: u32) -> Result<PathBuf> {
    Ok(data_dir(app)?.join("notes").join(relative(owner, repo, number)?))
}

/// Write via a temporary file and rename, so a crash never leaves half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

#[derive(Serialize)]
pub struct Note {
    /// The whole file (front matter included); empty when there's no note.
    text: String,
    /// Last saved, ms since the epoch.
    updated: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    /// The data folder in use (notes are in its `notes` subfolder).
    dir: String,
    default_dir: String,
    is_default: bool,
    /// In iCloud Drive: synced and backed up by iCloud.
    icloud: bool,
}

#[tauri::command]
pub fn note_load(app: AppHandle, owner: String, repo: String, number: u32) -> Result<Note> {
    let path = note_path(&app, &owner, &repo, number)?;
    match fs::read_to_string(&path) {
        Ok(text) => {
            let updated = fs::metadata(&path).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
            Ok(Note { text, updated })
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Note { text: String::new(), updated: None }),
        Err(e) => Err(e.into()),
    }
}

/// Save a note; an empty one deletes its file.
#[tauri::command]
pub fn note_save(app: AppHandle, owner: String, repo: String, number: u32, text: String) -> Result<()> {
    let path = note_path(&app, &owner, &repo, number)?;
    if text.trim().is_empty() {
        match fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
        return Ok(());
    }
    write_atomic(&path, text.as_bytes())
}

#[tauri::command]
pub fn notes_location(app: AppHandle) -> Result<Location> {
    let dir = data_dir(&app)?;
    let default_dir = default_dir(&app)?;
    Ok(Location { icloud: is_icloud(&dir), is_default: dir == default_dir, dir: dir.display().to_string(), default_dir: default_dir.display().to_string() })
}

/// Use another data folder (`None`: back to the default). Existing notes stay
/// where they are; they can be moved over by hand.
#[tauri::command]
pub fn notes_set_location(app: AppHandle, dir: Option<String>) -> Result<Location> {
    let data_dir = match dir.map(|d| d.trim().to_string()).filter(|d| !d.is_empty()) {
        None => None,
        Some(d) => {
            let p = PathBuf::from(&d);
            if !p.is_absolute() {
                return Err(Error(format!("Use a full path (e.g. /Users/you/Notes), not {d}")));
            }
            fs::create_dir_all(&p).map_err(|e| Error(format!("Can't use {d}: {e}")))?;
            Some(p)
        }
    };
    write_atomic(&config_path(&app)?, &serde_json::to_vec_pretty(&Config { data_dir })?)?;
    notes_location(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_paths_are_safe() {
        assert_eq!(relative("arshadm", "ghbuddy", 7).unwrap(), PathBuf::from("arshadm/ghbuddy/7.md"));
        assert!(relative("..", "x", 1).is_err());
        assert!(relative("a/b", "x", 1).is_err());
        assert!(relative("a", "", 1).is_err());
    }

    #[test]
    fn default_prefers_icloud_on_macos() {
        let home = std::env::temp_dir().join(format!("ghbuddy-home-{}", std::process::id()));
        let docs = home.join("Documents");
        assert_eq!(default_data_dir(&home, &docs), docs.join("GHBuddy"));
        fs::create_dir_all(home.join("Library/Mobile Documents/com~apple~CloudDocs")).unwrap();
        let want = if cfg!(target_os = "macos") { home.join("Library/Mobile Documents/com~apple~CloudDocs/GHBuddy") } else { docs.join("GHBuddy") };
        assert_eq!(default_data_dir(&home, &docs), want);
        assert_eq!(is_icloud(&want), cfg!(target_os = "macos"));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn atomic_write_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("ghbuddy-notes-{}", std::process::id()));
        let p = dir.join("o/r/1.md");
        write_atomic(&p, b"hello").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "hello");
        assert!(!dir.join("o/r/1.md.tmp").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
