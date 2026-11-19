//! Claude-assisted review through the `claude` CLI (Claude Code), with the
//! user's own login. The PR (title, description, diff) goes in on stdin with
//! `-p`; `--output-format stream-json` events are forwarded to the window as
//! they come. No tools, no MCP servers, no user settings, no saved session:
//! Claude only reads what it is given.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tauri::ipc::Channel;

use crate::error::{Error, Result};
use crate::shell;

/// Runs in progress, by id (to cancel them).
#[derive(Default)]
pub struct ClaudeState {
    runs: Arc<Mutex<HashMap<String, Arc<Mutex<Child>>>>>,
}

#[derive(Serialize)]
pub struct ClaudeInfo {
    path: String,
    version: String,
}

fn find(given: Option<&str>) -> Result<std::path::PathBuf> {
    shell::which("claude", given)
        .ok_or_else(|| "Claude Code (the claude command) wasn't found: install it, or set its path in Settings".into())
}

#[tauri::command]
pub async fn claude_locate(path: Option<String>) -> Result<ClaudeInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let claude = find(path.as_deref())?;
        let mut cmd = Command::new(&claude);
        cmd.arg("--version").env_remove("CLAUDECODE");
        if let Some(p) = shell::child_path() {
            cmd.env("PATH", p);
        }
        let out = cmd.output()?;
        if !out.status.success() {
            return Err(Error(format!("{} --version failed: {}", claude.display(), String::from_utf8_lossy(&out.stderr).trim())));
        }
        Ok(ClaudeInfo { path: claude.display().to_string(), version: String::from_utf8_lossy(&out.stdout).trim().to_string() })
    })
    .await
    .map_err(|e| Error(e.to_string()))?
}

/// Run one review. Each stream-json event goes to `on_event`; returns when the
/// run ends (or is cancelled).
#[tauri::command]
pub async fn claude_review(
    state: State<'_, ClaudeState>,
    id: String,
    prompt: String,
    system: Option<String>,
    model: Option<String>,
    path: Option<String>,
    on_event: Channel<Value>,
) -> Result<()> {
    let runs = state.runs.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let claude = find(path.as_deref())?;
        let mut args: Vec<String> = [
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--strict-mcp-config",
            "--setting-sources",
            "",
            "--tools",
            "",
            "--no-session-persistence",
        ]
        .map(String::from)
        .to_vec();
        if let Some(m) = model.as_deref().filter(|m| !m.is_empty()) {
            args.extend(["--model".into(), m.into()]);
        }
        if let Some(s) = system.as_deref().filter(|s| !s.is_empty()) {
            args.extend(["--append-system-prompt".into(), s.into()]);
        }
        let mut cmd = Command::new(&claude);
        cmd.args(&args)
            .current_dir(std::env::temp_dir())
            .env_remove("CLAUDECODE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(p) = shell::child_path() {
            cmd.env("PATH", p);
        }
        let mut child = cmd.spawn()?;
        let mut stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let mut stderr = child.stderr.take().ok_or("no stderr")?;
        let child = Arc::new(Mutex::new(child));
        runs.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), child.clone());

        // Stdin and stderr on their own threads so a full pipe never blocks the run.
        std::thread::spawn(move || {
            let _ = stdin.write_all(prompt.as_bytes());
        });
        let err_thread = std::thread::spawn(move || {
            let mut s = String::new();
            let _ = stderr.read_to_string(&mut s);
            s
        });

        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                let _ = on_event.send(v);
            }
        }
        let status = child.lock().unwrap_or_else(|e| e.into_inner()).wait()?;
        let cancelled = runs.lock().unwrap_or_else(|e| e.into_inner()).remove(&id).is_none();
        let err = err_thread.join().unwrap_or_default();
        if !status.success() && !cancelled {
            return Err(Error(format!("claude exited with {status}: {}", err.trim())));
        }
        Ok(())
    })
    .await
    .map_err(|e| Error(e.to_string()))?
}

#[tauri::command]
pub fn claude_cancel(state: State<'_, ClaudeState>, id: String) {
    if let Some(child) = state.runs.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) {
        let _ = child.lock().unwrap_or_else(|e| e.into_inner()).kill();
    }
}
