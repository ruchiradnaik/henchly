// Henchly desktop shell. It shows a setup page that checks Docker, starts the database and sandbox
// with Docker Compose, starts the bundled Node process (API + worker), then opens the app at localhost.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

// Ports match apps/desktop/compose.yml and sidecar.ts.
const APP_URL: &str = "http://localhost:47870/app/";
const API_PORT: u16 = 47870;
const DOCKER_DOWNLOAD: &str = "https://www.docker.com/products/docker-desktop/";

struct Sidecar(Mutex<Option<CommandChild>>);

// GUI apps do not get the shell's PATH, so look where Docker Desktop installs its CLI.
fn docker_bin() -> Option<PathBuf> {
    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).unwrap_or_default();
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        vec![r"C:\Program Files\Docker\Docker\resources\bin\docker.exe".into()]
    } else {
        vec![
            "/usr/local/bin/docker".into(),
            "/opt/homebrew/bin/docker".into(),
            PathBuf::from(&home).join(".docker/bin/docker"),
            "/Applications/Docker.app/Contents/Resources/bin/docker".into(),
        ]
    };
    candidates.into_iter().find(|p| p.exists())
}

// Runs docker with its own folder on PATH, so credential helpers (docker-credential-desktop) are found.
fn docker(args: &[&str]) -> Result<String, String> {
    let bin = docker_bin().ok_or("Docker is not installed")?;
    let mut path = std::ffi::OsString::from(bin.parent().unwrap());
    if let Some(p) = std::env::var_os("PATH") {
        path.push(if cfg!(windows) { ";" } else { ":" });
        path.push(p);
    }
    let mut cmd = Command::new(&bin);
    cmd.args(args).env("PATH", path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("docker failed").to_string())
    }
}

fn resources(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().resource_dir().map_err(|e| e.to_string())?.join("resources").join("app"))
}

#[tauri::command]
fn docker_status() -> &'static str {
    if docker_bin().is_none() {
        "missing"
    } else if docker(&["info", "--format", "{{.ServerVersion}}"]).is_ok() {
        "ready"
    } else {
        "stopped"
    }
}

#[tauri::command]
fn open_docker_download(app: AppHandle) -> Result<(), String> {
    app.opener().open_url(DOCKER_DOWNLOAD, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn start_docker() -> Result<(), String> {
    let r = if cfg!(windows) {
        Command::new(r"C:\Program Files\Docker\Docker\Docker Desktop.exe").spawn()
    } else {
        Command::new("open").args(["-a", "Docker"]).spawn()
    };
    r.map(|_| ()).map_err(|e| format!("Could not open Docker Desktop: {e}"))
}

#[tauri::command]
async fn start_henchly(app: AppHandle, sidecar: State<'_, Sidecar>) -> Result<String, String> {
    if sidecar.0.lock().unwrap().is_some() {
        return Ok(APP_URL.into());
    }
    let res = resources(&app)?;
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;

    // Database and sandbox. The first start builds the sandbox image, which takes a few minutes.
    let compose = res.join("compose.yml").to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || docker(&["compose", "-f", &compose, "up", "-d", "--build", "--wait"]))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Docker could not start Henchly's services: {e}"))?;

    let (mut rx, child) = app
        .shell()
        .sidecar("node")
        .map_err(|e| e.to_string())?
        .args([res.join("henchly.mjs").to_string_lossy().into_owned()])
        .env("HENCHLY_DATA_DIR", data.to_string_lossy().into_owned())
        .env("HENCHLY_RESOURCES", res.to_string_lossy().into_owned())
        .spawn()
        .map_err(|e| e.to_string())?;
    *sidecar.0.lock().unwrap() = Some(child);

    // API and worker output goes to henchly.log in the data folder.
    let log = data.join("henchly.log");
    tauri::async_runtime::spawn(async move {
        let mut f = OpenOptions::new().create(true).append(true).open(log).ok();
        while let Some(ev) = rx.recv().await {
            if let (Some(f), CommandEvent::Stdout(b) | CommandEvent::Stderr(b)) = (f.as_mut(), &ev) {
                let _ = f.write_all(b);
            }
        }
    });

    // The API opens its port only after migrations and the job queue are ready.
    let addr = SocketAddr::from(([127, 0, 0, 1], API_PORT));
    let t0 = Instant::now();
    while TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_err() {
        if t0.elapsed() > Duration::from_secs(60) {
            return Err(format!("Henchly did not start. See {}", data.join("henchly.log").display()));
        }
        tokio_sleep(Duration::from_millis(500)).await;
    }
    Ok(APP_URL.into())
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

// Pages on localhost stay in the window; anything else opens in the person's browser.
// So do Henchly's /api/desktop/browser/* pages: Google sign-in refuses embedded windows.
fn stays_in_app(url: &tauri::Url) -> bool {
    if url.path().starts_with("/api/desktop/browser/") {
        return false;
    }
    matches!(url.scheme(), "tauri" | "asset")
        || matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "tauri.localhost"))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        // Provides window.Notification to the app pages (see capabilities/notifications.json).
        .plugin(tauri_plugin_notification::init())
        .manage(Sidecar(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![docker_status, open_docker_download, start_docker, start_henchly])
        .setup(|app| {
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Henchly")
                .inner_size(1200.0, 800.0)
                .min_inner_size(720.0, 520.0)
                .on_navigation(move |url| {
                    if stays_in_app(url) {
                        return true;
                    }
                    let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Henchly")
        .run(|app, event| {
            // Stop the API, worker and containers when the app quits. Data stays in Docker volumes.
            if let RunEvent::Exit = event {
                if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
                if let Ok(res) = resources(app) {
                    let _ = docker(&["compose", "-f", &res.join("compose.yml").to_string_lossy(), "stop"]);
                }
            }
        });
}
