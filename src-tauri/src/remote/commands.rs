//! Perintah Tauri untuk jendela pengaturan dan jembatan pemutar.

use super::manager::{Note, Options, PairCode, Remote, RemoteStatus};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

const FIRST_PORT: u16 = 47820;

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let path = app.path().app_local_data_dir()?;
    std::fs::create_dir_all(&path)?;
    let handle = app.clone();
    let sink = move |note: Note| {
        let _ = match note {
            Note::Command(c) => handle.emit_to("main", "remote:command", c),
            Note::Changed => match handle.try_state::<Remote>() {
                Some(remote) => handle.emit_to("main", "remote:status", remote.status()),
                None => Ok(()),
            },
        };
    };
    let options = Options { port: FIRST_PORT, allow_loopback: false, announce: true };
    app.manage(Remote::new(path.join("remote.json"), options, Arc::new(sink)));
    let handle = app.clone();
    tauri::async_runtime::spawn(async move { handle.state::<Remote>().start_if_enabled().await });
    Ok(())
}

#[tauri::command]
pub fn remote_status(remote: State<'_, Remote>) -> RemoteStatus {
    remote.status()
}

#[tauri::command]
pub async fn remote_set_enabled(remote: State<'_, Remote>, enabled: bool) -> Result<RemoteStatus, String> {
    remote.set_enabled(enabled).await
}

#[tauri::command]
pub async fn remote_set_name(remote: State<'_, Remote>, name: String) -> Result<RemoteStatus, String> {
    remote.set_name(&name)
}

#[tauri::command]
pub fn remote_new_code(remote: State<'_, Remote>) -> Result<PairCode, String> {
    remote.new_code()
}

#[tauri::command]
pub async fn remote_remove_device(remote: State<'_, Remote>, id: String) -> Result<RemoteStatus, String> {
    remote.remove_device(&id)
}

#[tauri::command]
pub fn remote_publish(remote: State<'_, Remote>, kind: String, data: serde_json::Value) -> Result<(), String> {
    remote.publish(&kind, data)
}

#[tauri::command]
pub fn remote_reply(remote: State<'_, Remote>, to: u64, kind: String, data: serde_json::Value) -> Result<(), String> {
    remote.reply(to, &kind, data)
}
