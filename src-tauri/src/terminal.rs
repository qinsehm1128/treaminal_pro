use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{anyhow, Result};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle, Emitter, Manager, State};
use tokio::sync::RwLock;
use uuid::Uuid;

const OUTPUT_EVENT: &str = "terminal://session-output";
const EXIT_EVENT: &str = "terminal://session-exit";
const DEFAULT_ROWS: u16 = 32;
const DEFAULT_COLS: u16 = 120;

#[cfg(windows)]
fn decode_gbk(bytes: &[u8]) -> Cow<'_, str> {
    use encoding_rs::GBK;
    let (decoded, _, had_errors) = GBK.decode(bytes);
    if had_errors {
        String::from_utf8_lossy(bytes)
    } else {
        decoded
    }
}

#[cfg(not(windows))]
fn decode_utf8_lossy(bytes: &[u8]) -> Cow<'_, str> {
    String::from_utf8_lossy(bytes)
}

#[cfg(windows)]
fn gbk_valid_prefix(bytes: &[u8]) -> usize {
    let mut idx = 0usize;
    let len = bytes.len();
    while idx < len {
        let byte = bytes[idx];
        if byte < 0x80 {
            idx += 1;
            continue;
        }
        if idx + 1 >= len {
            break;
        }
        idx += 2;
    }
    idx
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum ShellKind {
    #[serde(rename = "cmd")]
    Cmd,
    #[serde(rename = "powershell")]
    PowerShell,
    #[serde(rename = "git-bash")]
    GitBash,
}

impl ShellKind {
    fn label(&self) -> &'static str {
        match self {
            ShellKind::Cmd => "Command Prompt",
            ShellKind::PowerShell => "PowerShell",
            ShellKind::GitBash => "Git Bash",
        }
    }

    fn default_title(&self) -> &'static str {
        self.label()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ShellInfo {
    pub kind: ShellKind,
    pub label: String,
    pub path: Option<String>,
    pub available: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateSessionArgs {
    pub shell: ShellKind,
    pub title: Option<String>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub rows: Option<u16>,
    pub cols: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionDescriptor {
    pub id: Uuid,
    pub title: String,
    pub shell: ShellKind,
}

#[derive(Debug, Clone, Serialize)]
struct TerminalChunk {
    id: Uuid,
    data: String,
}

#[derive(Debug, Clone, Serialize)]
struct SessionExitPayload {
    id: Uuid,
    code: Option<i32>,
}

struct ShellSpec {
    kind: ShellKind,
    label: &'static str,
    path: PathBuf,
    args: Vec<String>,
}

struct SessionHandle {
    id: Uuid,
    shell: ShellKind,
    title: String,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send>>,
}

impl SessionHandle {
    fn new(
        id: Uuid,
        shell: ShellKind,
        title: String,
        master: Box<dyn MasterPty + Send>,
        writer: Box<dyn Write + Send>,
        child: Box<dyn Child + Send>,
    ) -> Self {
        Self {
            id,
            shell,
            title,
            master: Mutex::new(master),
            writer: Mutex::new(writer),
            child: Mutex::new(child),
        }
    }

    fn write(&self, data: &[u8]) -> Result<()> {
        let mut writer = self
            .writer
            .lock()
            .map_err(|_| anyhow!("terminal writer lock poisoned"))?;
        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    fn resize(&self, rows: u16, cols: u16) -> Result<()> {
        let master = self
            .master
            .lock()
            .map_err(|_| anyhow!("terminal master lock poisoned"))?;
        master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| anyhow!("resize failed: {e}"))?;
        Ok(())
    }

    fn kill(&self) -> Result<()> {
        let mut child = self
            .child
            .lock()
            .map_err(|_| anyhow!("terminal child lock poisoned"))?;
        child.kill().map_err(|e| anyhow!("kill failed: {e}"))?;
        Ok(())
    }

    fn exit_code(&self) -> Option<i32> {
        let mut child = self.child.lock().ok()?;
        match child.try_wait() {
            Ok(Some(status)) => Some(status.exit_code() as i32),
            _ => None,
        }
    }
}

#[derive(Default)]
pub struct SessionManager {
    sessions: RwLock<HashMap<Uuid, Arc<SessionHandle>>>,
}

impl SessionManager {
    pub async fn add(&self, session: Arc<SessionHandle>) {
        self.sessions.write().await.insert(session.id, session);
    }

    pub async fn get(&self, id: &Uuid) -> Option<Arc<SessionHandle>> {
        self.sessions.read().await.get(id).cloned()
    }

    pub async fn remove(&self, id: &Uuid) -> Option<Arc<SessionHandle>> {
        self.sessions.write().await.remove(id)
    }
}

#[tauri::command]
pub fn list_shells() -> Vec<ShellInfo> {
    [ShellKind::Cmd, ShellKind::PowerShell, ShellKind::GitBash]
        .into_iter()
        .map(describe_shell)
        .collect()
}

#[tauri::command]
pub async fn create_session(
    app: AppHandle,
    state: State<'_, SessionManager>,
    args: CreateSessionArgs,
) -> Result<SessionDescriptor, String> {
    let spec = resolve_shell(&args.shell).map_err(|e| e.to_string())?;

    if !spec.path.exists() {
        return Err(format!(
            "??? {} ???????????????",
            spec.label
        ));
    }

    let size = PtySize {
        rows: args.rows.unwrap_or(DEFAULT_ROWS),
        cols: args.cols.unwrap_or(DEFAULT_COLS),
        pixel_width: 0,
        pixel_height: 0,
    };

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(size)
        .map_err(|e| format!("???????: {e}"))?;

    let mut command = CommandBuilder::new(&spec.path);
    for arg in &spec.args {
        command.arg(arg);
    }

    if let Some(cwd) = args.cwd.as_ref() {
        if !cwd.is_empty() {
            command.cwd(Path::new(cwd));
        }
    }

    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");

    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|e| format!("????????: {e}"))?;

    drop(pair.slave);

    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("????????: {e}"))?;

    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("????????: {e}"))?;

    let master = pair.master;

    let id = Uuid::new_v4();
    let title = args
        .title
        .as_ref()
        .and_then(|t| {
            let trimmed = t.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
        .unwrap_or_else(|| spec.kind.default_title().to_string());

    let session = Arc::new(SessionHandle::new(
        id,
        spec.kind.clone(),
        title.clone(),
        master,
        writer,
        child,
    ));

    state.add(session.clone()).await;

    spawn_reader(app.clone(), id, reader);

    if let Some(command) = args.command.as_ref() {
        let trimmed = command.trim();
        if !trimmed.is_empty() {
            let mut to_send = trimmed.replace('\r', "");
            to_send.push('\n');
            if let Err(err) = session.write(to_send.as_bytes()) {
                return Err(format!("????????: {err}"));
            }
        }
    }

    Ok(SessionDescriptor {
        id,
        title,
        shell: spec.kind,
    })
}

#[tauri::command]
pub async fn write_session(
    state: State<'_, SessionManager>,
    id: Uuid,
    data: String,
) -> Result<(), String> {
    let session = state
        .get(&id)
        .await
        .ok_or_else(|| "?????????".to_string())?;

    session
        .write(data.as_bytes())
        .map_err(|e| format!("????: {e}"))
}

#[tauri::command]
pub async fn resize_session(
    state: State<'_, SessionManager>,
    id: Uuid,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    let session = state
        .get(&id)
        .await
        .ok_or_else(|| "?????????".to_string())?;

    session
        .resize(rows, cols)
        .map_err(|e| format!("??????: {e}"))
}

#[tauri::command]
pub async fn close_session(
    state: State<'_, SessionManager>,
    id: Uuid,
) -> Result<(), String> {
    if let Some(session) = state.remove(&id).await {
        session
            .kill()
            .map_err(|err| format!("??????: {err}"))?;
    }

    Ok(())
}

fn emit_terminal_output(app: &AppHandle, id: Uuid, text: &str) {
    let data = BASE64_STANDARD.encode(text.as_bytes());
    let _ = app.emit(
        OUTPUT_EVENT,
        TerminalChunk { id, data },
    );
}

#[cfg(windows)]
fn spawn_reader(app: AppHandle, id: Uuid, mut reader: Box<dyn Read + Send>) {
    std::thread::spawn(move || {
        enum Encoding {
            Unknown,
            Utf8,
            Gbk,
        }

        let mut encoding = Encoding::Unknown;
        let mut pending: Vec<u8> = Vec::new();
        let mut buffer = [0u8; 4096];
        let mut last_output_time = std::time::Instant::now();
        const OUTPUT_THROTTLE_MS: u64 = 16; // 限制输出频率到约60fps

        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    pending.extend_from_slice(&buffer[..count]);

                    // 限制处理频率，避免过度消耗CPU
                    let now = std::time::Instant::now();
                    if now.duration_since(last_output_time).as_millis() < OUTPUT_THROTTLE_MS as u128 {
                        std::thread::sleep(std::time::Duration::from_millis(OUTPUT_THROTTLE_MS));
                    }
                    last_output_time = std::time::Instant::now();

                    let mut process_count = 0;
                    const MAX_PROCESS_PER_CYCLE: usize = 10; // 限制每次循环处理的数据块数量

                    loop {
                        if process_count >= MAX_PROCESS_PER_CYCLE {
                            break; // 防止无限循环
                        }
                        
                        let mut advanced = false;
                        match encoding {
                            Encoding::Unknown => {
                                match std::str::from_utf8(&pending) {
                                    Ok(text) => {
                                        if !text.is_empty() {
                                            emit_terminal_output(&app, id, text);
                                        }
                                        pending.clear();
                                        encoding = Encoding::Utf8;
                                        advanced = true;
                                    }
                                    Err(err) => {
                                        let valid = err.valid_up_to();
                                        if valid > 0 {
                                            let text = std::str::from_utf8(&pending[..valid]).unwrap();
                                            if !text.is_empty() {
                                                emit_terminal_output(&app, id, text);
                                            }
                                            pending.drain(..valid);
                                            advanced = true;
                                        }
                                        if err.error_len().is_some() {
                                            encoding = Encoding::Gbk;
                                            advanced = true;
                                        }
                                    }
                                }
                            }
                            Encoding::Utf8 => {
                                match std::str::from_utf8(&pending) {
                                    Ok(text) => {
                                        if !text.is_empty() {
                                            emit_terminal_output(&app, id, text);
                                        }
                                        pending.clear();
                                        advanced = true;
                                    }
                                    Err(err) => {
                                        let valid = err.valid_up_to();
                                        if valid > 0 {
                                            let text = std::str::from_utf8(&pending[..valid]).unwrap();
                                            if !text.is_empty() {
                                                emit_terminal_output(&app, id, text);
                                            }
                                            pending.drain(..valid);
                                            advanced = true;
                                        }
                                        if err.error_len().is_some() {
                                            let text = String::from_utf8_lossy(&pending);
                                            if !text.is_empty() {
                                                emit_terminal_output(&app, id, text.as_ref());
                                            }
                                            pending.clear();
                                            advanced = true;
                                        }
                                    }
                                }
                            }
                            Encoding::Gbk => {
                                let len = gbk_valid_prefix(&pending);
                                if len == 0 {
                                    // wait for more bytes
                                } else {
                                    let chunk = decode_gbk(&pending[..len]);
                                    if !chunk.is_empty() {
                                        emit_terminal_output(&app, id, chunk.as_ref());
                                    }
                                    pending.drain(..len);
                                    advanced = true;
                                }
                            }
                        }

                        if !advanced {
                            break;
                        }
                        process_count += 1;
                    }
                }
                Err(_) => break,
            }
        }

        if !pending.is_empty() {
            match encoding {
                Encoding::Utf8 | Encoding::Unknown => {
                    let text = String::from_utf8_lossy(&pending);
                    if !text.is_empty() {
                        emit_terminal_output(&app, id, text.as_ref());
                    }
                }
                Encoding::Gbk => {
                    let chunk = decode_gbk(&pending);
                    if !chunk.is_empty() {
                        emit_terminal_output(&app, id, chunk.as_ref());
                    }
                }
            }
        }

        let mut exit_code = None;
        if let Some(manager) = app.try_state::<SessionManager>() {
            if let Some(session) = async_runtime::block_on(manager.remove(&id)) {
                exit_code = session.exit_code();
            }
        }

        let _ = app.emit(
            EXIT_EVENT,
            SessionExitPayload { id, code: exit_code },
        );
    });
}

#[cfg(not(windows))]
fn spawn_reader(app: AppHandle, id: Uuid, mut reader: Box<dyn Read + Send>) {
    std::thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    let chunk = decode_utf8_lossy(&buffer[..count]);
                    emit_terminal_output(&app, id, chunk.as_ref());
                }
                Err(_) => break,
            }
        }

        let mut exit_code = None;
        if let Some(manager) = app.try_state::<SessionManager>() {
            if let Some(session) = async_runtime::block_on(manager.remove(&id)) {
                exit_code = session.exit_code();
            }
        }

        let _ = app.emit(
            EXIT_EVENT,
            SessionExitPayload { id, code: exit_code },
        );
    });
}

fn describe_shell(kind: ShellKind) -> ShellInfo {
    match resolve_shell(&kind) {
        Ok(spec) => {
            let ShellSpec { kind: spec_kind, label, path, .. } = spec;
            let available = path.exists();
            let path_str = path.to_string_lossy().into_owned();
            ShellInfo {
                kind: spec_kind,
                label: label.to_string(),
                path: Some(path_str),
                available,
            }
        }
        Err(_) => {
            let label = kind.label().to_string();
            ShellInfo {
                kind,
                label,
                path: None,
                available: false,
            }
        }
    }
}

fn resolve_shell(kind: &ShellKind) -> Result<ShellSpec> {
    match kind {
        ShellKind::Cmd => Ok(ShellSpec {
            kind: ShellKind::Cmd,
            label: ShellKind::Cmd.label(),
            path: cmd_path(),
            args: Vec::new(),
        }),
        ShellKind::PowerShell => Ok(ShellSpec {
            kind: ShellKind::PowerShell,
            label: ShellKind::PowerShell.label(),
            path: powershell_path(),
            args: vec!["-NoLogo".to_string(), "-NoExit".to_string()],
        }),
        ShellKind::GitBash => {
            let path = detect_git_bash().ok_or_else(|| {
                anyhow!("??? Git Bash ??????? Git for Windows ??????????")
            })?;
            Ok(ShellSpec {
                kind: ShellKind::GitBash,
                label: ShellKind::GitBash.label(),
                path,
                args: vec!["--login".to_string(), "-i".to_string()],
            })
        }
    }
}

fn cmd_path() -> PathBuf {
    let system_root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:/Windows".into());
    Path::new(&system_root).join("System32").join("cmd.exe")
}

fn powershell_path() -> PathBuf {
    let system_root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:/Windows".into());
    Path::new(&system_root)
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe")
}

fn detect_git_bash() -> Option<PathBuf> {
    let candidates = [
        r"C:\\Program Files\\Git\\bin\\bash.exe",
        r"C:\\Program Files\\Git\\usr\\bin\\bash.exe",
        r"C:\\Program Files (x86)\\Git\\bin\\bash.exe",
        r"C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe",
    ];

    for candidate in candidates.iter().map(PathBuf::from) {
        if candidate.exists() {
            return Some(candidate);
        }
    }

    None
}























