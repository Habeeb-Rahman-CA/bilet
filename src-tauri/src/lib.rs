#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod integrations;

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Key, Nonce,
};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::RngCore;
use rand_core::OsRng;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager, State};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use zeroize::Zeroize;

#[derive(Serialize, Deserialize)]
struct Note {
    id: i64,
    content: String,
    timestamp: String,
    is_pinned: bool,
    is_deleted: bool,
}

#[derive(Serialize, Deserialize)]
struct Pad {
    id: i64,
    title: String,
    content: String,
    created_at: String,
    updated_at: String,
    is_deleted: bool,
    is_open: bool,
    is_active: bool,
    tab_index: i32,
    file_path: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct PadVersion {
    id: i64,
    pad_id: i64,
    content: String,
    timestamp: String,
    label: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Session {
    active_tab_id: Option<i64>,
    open_tabs: String, // JSON string of OpenTab objects
}

#[derive(Clone)]
pub struct ZeroizingKey(pub [u8; 32]);

impl Zeroize for ZeroizingKey {
    fn zeroize(&mut self) {
        self.0.zeroize();
    }
}

impl Drop for ZeroizingKey {
    fn drop(&mut self) {
        self.zeroize();
    }
}

impl std::ops::Deref for ZeroizingKey {
    type Target = [u8; 32];
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl std::ops::DerefMut for ZeroizingKey {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

// Internal structure to handle DB + Key
struct DbState(Mutex<Option<(Connection, ZeroizingKey)>>);

#[derive(Serialize, Deserialize, Clone)]
struct StartupPayload {
    title: String,
    content: String,
    file_path: Option<String>,
}

struct AppState {
    minimize_to_tray: Mutex<bool>,
    tray_available: AtomicBool,
    last_config_hash: AtomicU64,
    startup_payload: Mutex<Option<StartupPayload>>,
}

fn hash_str(s: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    s.hash(&mut hasher);
    hasher.finish()
}

fn validate_and_write_config_file(config_path: &std::path::Path, content: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(content)
        .map_err(|e| format!("Invalid JSON: {}", e))?;

    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let tmp_path = config_path.with_extension("json.tmp");
    fs::write(&tmp_path, content).map_err(|e| format!("Failed to write temp config: {}", e))?;
    fs::rename(&tmp_path, config_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to save config.json: {}", e)
    })?;
    Ok(())
}

#[tauri::command]
fn read_config(app_handle: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let config_path = get_app_dir(&app_handle)?.join("config.json");
    if !config_path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&config_path).map_err(|e| e.to_string())?;
    state.last_config_hash.store(hash_str(&content), Ordering::Relaxed);
    Ok(Some(content))
}

#[tauri::command]
fn write_config(
    content: String,
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let config_path = get_app_dir(&app_handle)?.join("config.json");
    validate_and_write_config_file(&config_path, &content)?;
    state.last_config_hash.store(hash_str(&content), Ordering::Relaxed);
    Ok("Config saved".to_string())
}

#[tauri::command]
fn get_config_path(app_handle: tauri::AppHandle) -> Result<String, String> {
    let config_path = get_app_dir(&app_handle)?.join("config.json");
    Ok(config_path.to_string_lossy().to_string())
}

#[tauri::command]
fn list_external_themes(app_handle: tauri::AppHandle) -> Result<Vec<String>, String> {
    let themes_dir = get_app_dir(&app_handle)?.join("themes");
    if !themes_dir.exists() {
        return Ok(vec![]);
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(themes_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("json") {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                names.push(stem.to_string());
            }
        }
    }
    names.sort();
    Ok(names)
}

#[tauri::command]
fn read_external_theme(name: String, app_handle: tauri::AppHandle) -> Result<String, String> {
    let safe = sanitize_font_name(&name)?;
    let themes_dir = get_app_dir(&app_handle)?.join("themes");
    let path = themes_dir.join(format!("{}.json", safe));
    verify_safe_font_path(&path, &themes_dir)?;
    fs::read_to_string(&path).map_err(|e| format!("Failed to read theme '{}': {}", safe, e))
}

#[tauri::command]
fn read_external_file(path: String) -> Result<String, String> {
    let expanded = integrations::expand_tilde(&path);
    fs::read_to_string(&expanded).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn read_user_css(app_handle: tauri::AppHandle) -> Result<Option<String>, String> {
    let css_path = get_app_dir(&app_handle)?.join("user.css");
    if !css_path.exists() {
        return Ok(None);
    }
    let css = fs::read_to_string(&css_path).map_err(|e| e.to_string())?;
    Ok(Some(css))
}

#[tauri::command]
fn list_system_fonts() -> Result<Vec<String>, String> {
    #[cfg(target_os = "linux")]
    {
        if let Ok(output) = std::process::Command::new("fc-list")
            .args([":spacing=mono", "family"])
            .output()
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                let mut set = std::collections::BTreeSet::new();
                for line in text.lines() {
                    if let Some(first) = line.split(',').next() {
                        let trimmed = first.trim();
                        if !trimmed.is_empty() {
                            set.insert(trimmed.to_string());
                        }
                    }
                }
                return Ok(set.into_iter().collect());
            }
        }
    }
    Ok(vec![])
}

#[tauri::command]
fn take_startup_payload(state: State<'_, AppState>) -> Option<StartupPayload> {
    state
        .startup_payload
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
}

#[tauri::command]
fn mirror_pad_to_folder(
    folder_path: String,
    id: i64,
    title: String,
    content: String,
    extension: Option<String>,
) -> Result<(), String> {
    let dir = integrations::expand_tilde(&folder_path);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let base = sanitize_export_filename(&title, id);
    let ext = extension
        .as_deref()
        .map(|s| s.trim_start_matches('.'))
        .filter(|s| matches!(*s, "md" | "txt"))
        .unwrap_or("md");
    let filename = base.trim_end_matches(".txt").to_string() + "." + ext;
    fs::write(dir.join(filename), content).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
enum AuthStatus {
    SetupRequired,
    Locked,
    Unlocked,
}

fn lock_db<'a>(
    state: &'a DbState,
) -> Result<std::sync::MutexGuard<'a, Option<(Connection, ZeroizingKey)>>, String> {
    state
        .0
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())
}

fn get_app_dir(app_handle: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app_handle.path().app_data_dir().map_err(|e| e.to_string())
}

fn try_decrypt_str(cipher: &Aes256Gcm, nonce_bytes: &[u8], ciphertext: &[u8]) -> Option<String> {
    if nonce_bytes.len() != 12 {
        return None;
    }
    let nonce = Nonce::from_slice(nonce_bytes);
    let plaintext = cipher.decrypt(nonce, ciphertext).ok()?;
    String::from_utf8(plaintext).ok()
}

fn encrypt_str(cipher: &Aes256Gcm, plaintext: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_bytes())
        .map_err(|e| format!("Encryption failed: {}", e))?;
    Ok((nonce_bytes.to_vec(), ciphertext))
}

fn map_pad_row(cipher: &Aes256Gcm, row: &rusqlite::Row<'_>) -> rusqlite::Result<Pad> {
    let id: i64 = row.get(0)?;
    let title_nonce_bytes: Vec<u8> = row.get(1)?;
    let title_ciphertext: Vec<u8> = row.get(2)?;
    let content_nonce_bytes: Vec<u8> = row.get(3)?;
    let content_ciphertext: Vec<u8> = row.get(4)?;
    let created_at: String = row.get(5).unwrap_or_default();
    let updated_at: String = row.get(6).unwrap_or_default();
    let is_deleted: bool = row.get(7).unwrap_or(false);
    let is_open: bool = row.get(8).unwrap_or(false);
    let is_active: bool = row.get(9).unwrap_or(false);
    let tab_index: i32 = row.get(10).unwrap_or(0);
    let file_path: Option<String> = row.get(11).unwrap_or(None);

    let (title, content) = decrypt_pad_fields(
        cipher,
        &title_nonce_bytes,
        &title_ciphertext,
        &content_nonce_bytes,
        &content_ciphertext,
    );

    Ok(Pad {
        id,
        title,
        content,
        created_at,
        updated_at,
        is_deleted,
        is_open,
        is_active,
        tab_index,
        file_path,
    })
}

fn cleanup_legacy_persistent_file(app_dir: &std::path::Path) {
    let persistent_path = app_dir.join("vault_persistent.txt");
    if persistent_path.exists() {
        let _ = fs::remove_file(persistent_path);
    }
}

fn get_machine_key(app_dir: &std::path::Path) -> Result<ZeroizingKey, String> {
    let seed_path = app_dir.join(".machine_seed");
    let mut seed = Vec::new();
    if seed_path.exists() {
        if let Ok(data) = fs::read(&seed_path) {
            seed = data;
        }
    }
    if seed.len() != 32 {
        seed = vec![0u8; 32];
        OsRng.fill_bytes(&mut seed);
        let _ = fs::write(&seed_path, &seed);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&seed_path, fs::Permissions::from_mode(0o600));
        }
    }

    let username = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).unwrap_or_default();
    let app_path_str = app_dir.to_string_lossy();

    let mut info = Vec::new();
    info.extend_from_slice(&seed);
    info.extend_from_slice(username.as_bytes());
    info.extend_from_slice(app_path_str.as_bytes());

    let mut machine_key = [0u8; 32];
    let argon2 = Argon2::default();
    let res = argon2
        .hash_password_into(&info, b"bilet-machine-bound-salt-2026", &mut machine_key)
        .map_err(|e| format!("Machine key derivation failed: {}", e));

    seed.zeroize();
    info.zeroize();

    res?;
    let z_key = ZeroizingKey(machine_key);
    machine_key.zeroize();
    Ok(z_key)
}

fn save_persistent_key(app_dir: &std::path::Path, vault_key: &ZeroizingKey) -> Result<(), String> {
    cleanup_legacy_persistent_file(app_dir);

    let m_key = get_machine_key(app_dir)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&m_key.0));

    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, vault_key.0.as_ref())
        .map_err(|e| format!("Persistent key encryption failed: {}", e))?;

    let mut payload = nonce_bytes.to_vec();
    payload.extend(ciphertext);

    let enc_path = app_dir.join("vault_persistent.enc");
    fs::write(&enc_path, payload).map_err(|e| e.to_string())?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&enc_path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

fn load_persistent_key(app_dir: &std::path::Path) -> Result<ZeroizingKey, String> {
    cleanup_legacy_persistent_file(app_dir);

    let enc_path = app_dir.join("vault_persistent.enc");
    if !enc_path.exists() {
        return Err("No persistent session key found".to_string());
    }

    let payload = fs::read(&enc_path).map_err(|e| e.to_string())?;
    if payload.len() < 13 {
        return Err("Invalid persistent payload length".to_string());
    }

    let (nonce_bytes, ciphertext) = payload.split_at(12);
    let nonce = Nonce::from_slice(nonce_bytes);

    let m_key = get_machine_key(app_dir)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&m_key.0));

    let mut decrypted = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Failed to decrypt persistent session key".to_string())?;

    if decrypted.len() != 32 {
        decrypted.zeroize();
        return Err("Invalid decrypted vault key length".to_string());
    }

    let mut key = [0u8; 32];
    key.copy_from_slice(&decrypted);
    decrypted.zeroize();

    let res = ZeroizingKey(key);
    key.zeroize();
    Ok(res)
}

fn open_and_init_db(
    key: ZeroizingKey,
    state: &DbState,
    app_dir: &std::path::Path,
) -> Result<(), String> {
    let db_path = app_dir.join("notes_encrypted.db");
    let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;

    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
        .map_err(|e| format!("Failed to configure SQLite pragmas: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&db_path, fs::Permissions::from_mode(0o600));
    }

    conn.execute(
        "CREATE TABLE IF NOT EXISTS secure_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nonce BLOB NOT NULL,
            ciphertext BLOB NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_pinned BOOLEAN DEFAULT 0,
            is_deleted BOOLEAN DEFAULT 0
        )",
        [],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS secure_pads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title_nonce BLOB NOT NULL,
            title_ciphertext BLOB NOT NULL,
            content_nonce BLOB NOT NULL,
            content_ciphertext BLOB NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            is_deleted BOOLEAN DEFAULT 0,
            is_open BOOLEAN DEFAULT 0,
            is_active BOOLEAN DEFAULT 0,
            tab_index INTEGER DEFAULT 0,
            file_path TEXT
        )",
        [],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS pad_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pad_id INTEGER NOT NULL,
            content_nonce BLOB NOT NULL,
            content_ciphertext BLOB NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            label TEXT,
            FOREIGN KEY (pad_id) REFERENCES secure_pads(id) ON DELETE CASCADE
        )",
        [],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_pad_versions_pad_id ON pad_versions(pad_id)",
        [],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_secure_pads_status ON secure_pads(is_deleted, is_open)",
        [],
    )
    .map_err(|e| e.to_string())?;

    let _ = conn.execute("DROP TABLE IF EXISTS secure_session", []);

    {
        let mut has_is_pinned = false;
        let mut has_created_at = false;
        let mut has_is_deleted = false;
        {
            let mut stmt = conn
                .prepare("PRAGMA table_info(secure_notes)")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let name: String = row.get(1).map_err(|e| e.to_string())?;
                if name == "is_pinned" {
                    has_is_pinned = true;
                }
                if name == "created_at" {
                    has_created_at = true;
                }
                if name == "is_deleted" {
                    has_is_deleted = true;
                }
            }
        }
        if !has_created_at {
            let _ = conn.execute(
                "ALTER TABLE secure_notes ADD COLUMN created_at DATETIME",
                [],
            );
            let _ = conn.execute(
                "UPDATE secure_notes SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL",
                [],
            );
        }
        if !has_is_pinned {
            let _ = conn.execute(
                "ALTER TABLE secure_notes ADD COLUMN is_pinned BOOLEAN DEFAULT 0",
                [],
            );
        }
        if !has_is_deleted {
            let _ = conn.execute(
                "ALTER TABLE secure_notes ADD COLUMN is_deleted BOOLEAN DEFAULT 0",
                [],
            );
        }

        let mut has_is_open = false;
        let mut has_is_active = false;
        let mut has_tab_index = false;
        {
            let mut stmt = conn
                .prepare("PRAGMA table_info(secure_pads)")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let name: String = row.get(1).map_err(|e| e.to_string())?;
                if name == "is_open" {
                    has_is_open = true;
                }
                if name == "is_active" {
                    has_is_active = true;
                }
                if name == "tab_index" {
                    has_tab_index = true;
                }
            }
        }
        if !has_is_open {
            let _ = conn.execute(
                "ALTER TABLE secure_pads ADD COLUMN is_open BOOLEAN DEFAULT 0",
                [],
            );
        }
        if !has_is_active {
            let _ = conn.execute(
                "ALTER TABLE secure_pads ADD COLUMN is_active BOOLEAN DEFAULT 0",
                [],
            );
        }
        if !has_tab_index {
            let _ = conn.execute(
                "ALTER TABLE secure_pads ADD COLUMN tab_index INTEGER DEFAULT 0",
                [],
            );
        }

        let mut has_file_path = false;
        {
            let mut stmt = conn
                .prepare("PRAGMA table_info(secure_pads)")
                .map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                let name: String = row.get(1).map_err(|e| e.to_string())?;
                if name == "file_path" {
                    has_file_path = true;
                }
            }
        }
        if !has_file_path {
            let _ = conn.execute("ALTER TABLE secure_pads ADD COLUMN file_path TEXT", []);
        }
    }

    let mut db_lock = lock_db(state)?;
    *db_lock = Some((conn, key));

    Ok(())
}

#[tauri::command]
async fn check_auth_status(
    app_handle: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<AuthStatus, String> {
    let app_dir = get_app_dir(&app_handle)?;
    fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    cleanup_legacy_persistent_file(&app_dir);

    // Check if already unlocked in state
    {
        let db_lock = lock_db(&state)?;
        if db_lock.is_some() {
            return Ok(AuthStatus::Unlocked);
        }
    }

    // Auto-open database transparently using persistent key, or generate one on first run.
    // Never overwrite an existing persistent key if an encrypted database already exists.
    let enc_path = app_dir.join("vault_persistent.enc");
    let db_path = app_dir.join("notes_encrypted.db");

    let key = match load_persistent_key(&app_dir) {
        Ok(k) => k,
        Err(load_err) => {
            if enc_path.exists() && db_path.exists() {
                return Err(format!(
                    "Unable to unlock existing local storage without risking data loss: {}",
                    load_err
                ));
            }
            let mut raw_key = [0u8; 32];
            OsRng.fill_bytes(&mut raw_key);
            let z_key = ZeroizingKey(raw_key);
            raw_key.zeroize();
            save_persistent_key(&app_dir, &z_key)?;
            z_key
        }
    };

    open_and_init_db(key, &state, &app_dir)?;
    Ok(AuthStatus::Unlocked)
}

fn get_or_create_vault_salt(app_dir: &std::path::Path) -> Result<String, String> {
    let salt_path = app_dir.join("vault_salt.txt");
    if salt_path.exists() {
        if let Ok(salt) = fs::read_to_string(&salt_path) {
            let trimmed = salt.trim().to_string();
            if !trimmed.is_empty() {
                return Ok(trimmed);
            }
        }
    }

    let mut salt_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut salt_bytes);
    let salt_str = hex::encode(salt_bytes);

    fs::write(&salt_path, &salt_str).map_err(|e| e.to_string())?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&salt_path, fs::Permissions::from_mode(0o600));
    }

    Ok(salt_str)
}

#[allow(dead_code)]
fn reencrypt_db(conn: &Connection, old_key: &ZeroizingKey, new_key: &ZeroizingKey) -> Result<(), String> {
    let old_cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&old_key.0));
    let new_cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&new_key.0));

    let decrypt = |nonce_bytes: Vec<u8>, ciphertext: Vec<u8>| -> Result<String, String> {
        let nonce = Nonce::from_slice(&nonce_bytes);
        let dec = old_cipher
            .decrypt(nonce, ciphertext.as_ref())
            .map_err(|_| "Decryption error")?;
        String::from_utf8(dec).map_err(|_| "UTF8 error".to_string())
    };

    let encrypt = |content: String| -> Result<(Vec<u8>, Vec<u8>), String> {
        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ct = new_cipher
            .encrypt(nonce, content.as_bytes())
            .map_err(|e| format!("Encryption failed: {}", e))?;
        Ok((nonce_bytes.to_vec(), ct))
    };

    let mut notes = Vec::new();
    let mut stmt = conn.prepare("SELECT id, nonce, ciphertext FROM secure_notes").map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        notes.push((
            row.get::<_, i64>(0).map_err(|e| e.to_string())?,
            decrypt(
                row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
            )?,
        ));
    }

    let mut pads = Vec::new();
    let mut stmt = conn.prepare("SELECT id, title_nonce, title_ciphertext, content_nonce, content_ciphertext FROM secure_pads").map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        pads.push((
            row.get::<_, i64>(0).map_err(|e| e.to_string())?,
            decrypt(
                row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
            )?,
            decrypt(
                row.get::<_, Vec<u8>>(3).map_err(|e| e.to_string())?,
                row.get::<_, Vec<u8>>(4).map_err(|e| e.to_string())?,
            )?,
        ));
    }

    let mut versions = Vec::new();
    let mut stmt = conn.prepare("SELECT id, content_nonce, content_ciphertext FROM pad_versions").map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        versions.push((
            row.get::<_, i64>(0).map_err(|e| e.to_string())?,
            decrypt(
                row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
            )?,
        ));
    }

    for (id, content) in notes {
        let (n, ct) = encrypt(content)?;
        conn.execute("UPDATE secure_notes SET nonce = ?1, ciphertext = ?2 WHERE id = ?3", params![n, ct, id]).map_err(|e| e.to_string())?;
    }

    for (id, title, content) in pads {
        let (tn, tct) = encrypt(title)?;
        let (cn, cct) = encrypt(content)?;
        conn.execute("UPDATE secure_pads SET title_nonce = ?1, title_ciphertext = ?2, content_nonce = ?3, content_ciphertext = ?4 WHERE id = ?5", params![tn, tct, cn, cct, id]).map_err(|e| e.to_string())?;
    }

    for (id, content) in versions {
        let (n, ct) = encrypt(content)?;
        conn.execute("UPDATE pad_versions SET content_nonce = ?1, content_ciphertext = ?2 WHERE id = ?3", params![n, ct, id]).map_err(|e| e.to_string())?;
    }

    Ok(())
}

fn derive_key(password: &str, salt_str: &str) -> Result<ZeroizingKey, String> {
    let mut key = [0u8; 32];
    let argon2 = Argon2::default();
    let res = argon2
        .hash_password_into(password.as_bytes(), salt_str.as_bytes(), &mut key)
        .map_err(|e| format!("Key derivation failed: {}", e));

    if let Err(e) = res {
        key.zeroize();
        return Err(e);
    }

    let z_key = ZeroizingKey(key);
    key.zeroize();
    Ok(z_key)
}

#[allow(dead_code)]
async fn unlock_db_internal(
    password: String,
    state: State<'_, DbState>,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    let mut password = password;
    let app_dir = get_app_dir(&app_handle)?;
    fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;
    cleanup_legacy_persistent_file(&app_dir);

    let master_path = app_dir.join("vault_master.txt");
    let salt_path = app_dir.join("vault_salt.txt");

    let argon2 = Argon2::default();

    // Verify or setup master password
    let res = if !master_path.exists() {
        let salt = SaltString::generate(&mut OsRng);
        let password_hash = argon2
            .hash_password(password.as_bytes(), &salt)
            .map_err(|e| e.to_string())?
            .to_string();
        fs::write(&master_path, password_hash).map_err(|e| e.to_string())
    } else {
        let stored_hash = fs::read_to_string(&master_path).map_err(|e| e.to_string())?;
        let parsed_hash = PasswordHash::new(&stored_hash).map_err(|e| e.to_string())?;
        argon2
            .verify_password(password.as_bytes(), &parsed_hash)
            .map_err(|_| "Incorrect password".to_string())
    };

    if let Err(e) = res {
        password.zeroize();
        return Err(e);
    }

    let is_legacy = !salt_path.exists() && master_path.exists();

    if is_legacy {
        let legacy_key = derive_key(&password, "fixed-derivation-salt-123")?;
        open_and_init_db(legacy_key.clone(), &state, &app_dir)?;

        let new_salt = get_or_create_vault_salt(&app_dir)?;
        let new_key = derive_key(&password, &new_salt)?;

        let mut db_lock = state.0.lock().unwrap();
        if let Some((ref conn, ref mut active_key)) = *db_lock {
            let _ = reencrypt_db(conn, &legacy_key, &new_key);
            *active_key = new_key;
        }
    } else {
        let salt = get_or_create_vault_salt(&app_dir)?;
        let key = derive_key(&password, &salt)?;
        open_and_init_db(key, &state, &app_dir)?;
    }

    password.zeroize();
    Ok("Unlocked".to_string())
}

#[tauri::command]
async fn unlock_db(
    _password: String,
    _persist: bool,
    state: State<'_, DbState>,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    let _ = check_auth_status(app_handle, state).await;
    Ok("Unlocked".to_string())
}

#[tauri::command]
fn get_notes(state: State<'_, DbState>) -> Result<Vec<Note>, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare(
            "SELECT id, nonce, ciphertext, created_at, is_pinned, is_deleted FROM secure_notes WHERE is_deleted = 0 ORDER BY is_pinned DESC, created_at DESC",
        )
        .map_err(|e| e.to_string())?;

    let note_iter = stmt
        .query_map(params![], |row| {
            let id: i64 = row.get(0)?;
            let nonce_bytes: Vec<u8> = row.get(1)?;
            let ciphertext: Vec<u8> = row.get(2)?;
            let timestamp: String = row.get(3).unwrap_or_default();
            let is_pinned: bool = row.get(4).unwrap_or(false);
            let is_deleted: bool = row.get(5).unwrap_or(false);

            let nonce = Nonce::from_slice(&nonce_bytes);
            let decrypted = cipher
                .decrypt(nonce, ciphertext.as_ref())
                .map_err(|_| rusqlite::Error::InvalidQuery)?;

            let content =
                String::from_utf8(decrypted).map_err(|_| rusqlite::Error::InvalidQuery)?;

            Ok(Note {
                id,
                content,
                timestamp,
                is_pinned,
                is_deleted,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut notes = Vec::new();
    for note in note_iter {
        notes.push(note.map_err(|e| format!("Decryption error: {}", e))?);
    }
    Ok(notes)
}

#[tauri::command]
fn get_bin_notes(state: State<'_, DbState>) -> Result<Vec<Note>, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT id, nonce, ciphertext, created_at, is_pinned, is_deleted FROM secure_notes WHERE is_deleted = 1 ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;

    let note_iter = stmt
        .query_map(params![], |row| {
            let id: i64 = row.get(0)?;
            let nonce_bytes: Vec<u8> = row.get(1)?;
            let ciphertext: Vec<u8> = row.get(2)?;
            let timestamp: String = row.get(3).unwrap_or_default();
            let is_pinned: bool = row.get(4).unwrap_or(false);
            let is_deleted: bool = row.get(5).unwrap_or(false);

            let nonce = Nonce::from_slice(&nonce_bytes);
            let decrypted = cipher
                .decrypt(nonce, ciphertext.as_ref())
                .map_err(|_| rusqlite::Error::InvalidQuery)?;
            let content =
                String::from_utf8(decrypted).map_err(|_| rusqlite::Error::InvalidQuery)?;

            Ok(Note {
                id,
                content,
                timestamp,
                is_pinned,
                is_deleted,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut notes = Vec::new();
    for note in note_iter {
        notes.push(note.map_err(|e| e.to_string())?);
    }
    Ok(notes)
}

#[tauri::command]
fn add_note(content: String, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, content.as_bytes())
        .map_err(|e| format!("Encryption failed: {}", e))?;

    conn.execute(
        "INSERT INTO secure_notes (nonce, ciphertext, created_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)",
        params![nonce_bytes.to_vec(), ciphertext],
    )
    .map_err(|e| e.to_string())?;

    Ok("Added".to_string())
}

#[tauri::command]
fn update_note(id: i64, content: String, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, content.as_bytes())
        .map_err(|e| format!("Encryption failed: {}", e))?;

    conn.execute(
        "UPDATE secure_notes SET nonce = ?1, ciphertext = ?2 WHERE id = ?3",
        params![nonce_bytes.to_vec(), ciphertext, id],
    )
    .map_err(|e| e.to_string())?;

    Ok("Updated".to_string())
}

#[tauri::command]
fn delete_note(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_notes SET is_deleted = 1 WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok("Deleted to Bin".to_string())
}

#[tauri::command]
fn restore_note(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_notes SET is_deleted = 0 WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok("Restored".to_string())
}

#[tauri::command]
fn permanent_delete_note(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute("DELETE FROM secure_notes WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok("Permanently Deleted".to_string())
}

#[tauri::command]
fn clear_bin(state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute("DELETE FROM secure_pads WHERE is_deleted = 1", [])
        .map_err(|e| e.to_string())?;
    let _ = conn.execute("DELETE FROM secure_notes WHERE is_deleted = 1", []);
    Ok("Bin Cleared".to_string())
}

#[tauri::command]
fn toggle_pin(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_notes SET is_pinned = NOT is_pinned WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;

    Ok("Toggled".to_string())
}

// ===== Notepad Commands =====

#[tauri::command]
fn get_pads(state: State<'_, DbState>) -> Result<Vec<Pad>, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT id, title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at, is_deleted, is_open, is_active, tab_index, file_path FROM secure_pads WHERE is_deleted = 0 ORDER BY tab_index ASC")
        .map_err(|e| e.to_string())?;

    let pad_iter = stmt
        .query_map(params![], |row| map_pad_row(&cipher, row))
        .map_err(|e| e.to_string())?;

    let mut pads = Vec::new();
    for pad in pad_iter {
        pads.push(pad.map_err(|e| e.to_string())?);
    }
    Ok(pads)
}

// Returns (title, content). If decryption fails (bad key, bad nonce length, corrupt
// ciphertext), returns a placeholder so the row is still visible and recoverable
// instead of taking down the whole get_pads call.
fn decrypt_pad_fields(
    cipher: &Aes256Gcm,
    title_nonce_bytes: &[u8],
    title_ciphertext: &[u8],
    content_nonce_bytes: &[u8],
    content_ciphertext: &[u8],
) -> (String, String) {
    const PLACEHOLDER_TITLE: &str = "\u{26A0} Corrupted (undecryptable)";
    const PLACEHOLDER_CONTENT: &str =
        "This note could not be decrypted with the current vault key. It may be left over from a \
         prior password or an interrupted re-encryption. You can delete it from the tab bar.";

    match (
        try_decrypt_str(cipher, title_nonce_bytes, title_ciphertext),
        try_decrypt_str(cipher, content_nonce_bytes, content_ciphertext),
    ) {
        (Some(t), Some(c)) => (t, c),
        (Some(t), None) => (t, PLACEHOLDER_CONTENT.to_string()),
        (None, Some(c)) => (PLACEHOLDER_TITLE.to_string(), c),
        (None, None) => (
            PLACEHOLDER_TITLE.to_string(),
            PLACEHOLDER_CONTENT.to_string(),
        ),
    }
}

#[tauri::command]
fn add_pad(title: String, content: String, state: State<'_, DbState>) -> Result<i64, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let (tn, title_ct) = encrypt_str(&cipher, &title)?;
    let (cn, content_ct) = encrypt_str(&cipher, &content)?;

    // Unset other active pads
    let _ = conn.execute("UPDATE secure_pads SET is_active = 0", []);

    conn.execute(
        "INSERT INTO secure_pads (title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at, is_open, is_active, tab_index) VALUES (?1, ?2, ?3, ?4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 1, 1, (SELECT COALESCE(MAX(tab_index), 0) + 1 FROM secure_pads))",
        params![tn, title_ct, cn, content_ct],
    ).map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(id)
}

#[tauri::command]
fn update_pad(
    id: i64,
    title: String,
    content: String,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let (tn, title_ct) = encrypt_str(&cipher, &title)?;
    let (cn, content_ct) = encrypt_str(&cipher, &content)?;

    conn.execute(
        "UPDATE secure_pads SET title_nonce = ?1, title_ciphertext = ?2, content_nonce = ?3, content_ciphertext = ?4, updated_at = CURRENT_TIMESTAMP WHERE id = ?5",
        params![tn, title_ct, cn, content_ct, id],
    ).map_err(|e| e.to_string())?;

    Ok("Updated".to_string())
}

#[tauri::command]
fn delete_pad(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_pads SET is_deleted = 1 WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok("Deleted".to_string())
}

#[tauri::command]
fn get_bin_pads(state: State<'_, DbState>) -> Result<Vec<Pad>, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT id, title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at, is_deleted, is_open, is_active, tab_index, file_path FROM secure_pads WHERE is_deleted = 1 ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;

    let pad_iter = stmt
        .query_map(params![], |row| map_pad_row(&cipher, row))
        .map_err(|e| e.to_string())?;

    let mut pads = Vec::new();
    for pad in pad_iter {
        pads.push(pad.map_err(|e| e.to_string())?);
    }
    Ok(pads)
}

#[tauri::command]
fn restore_pad(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_pads SET is_deleted = 0 WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok("Restored".to_string())
}

#[tauri::command]
fn permanent_delete_pad(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute("DELETE FROM secure_pads WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok("Deleted Forever".to_string())
}

#[tauri::command]
fn clear_pad_bin(state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute("DELETE FROM secure_pads WHERE is_deleted = 1", [])
        .map_err(|e| e.to_string())?;
    Ok("Bin Cleared".to_string())
}

#[tauri::command]
fn toggle_maximize(window: tauri::Window) -> Result<(), String> {
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|e| e.to_string())?;
    } else {
        window.maximize().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_minimize_to_tray(state: State<'_, AppState>, value: bool) {
    if let Ok(mut minimize) = state.minimize_to_tray.lock() {
        *minimize = value;
    }
}

#[tauri::command]
fn save_file_to_local(path: String, content: String) -> Result<String, String> {
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok("Saved".to_string())
}

#[tauri::command]
fn lock_vault(_state: State<'_, DbState>, _app_handle: tauri::AppHandle) -> Result<String, String> {
    Ok("Unlocked".to_string())
}

#[tauri::command]
fn clear_persistent_session(app_handle: tauri::AppHandle) -> Result<String, String> {
    let app_dir = get_app_dir(&app_handle)?;
    cleanup_legacy_persistent_file(&app_dir);

    let persistent_enc_path = app_dir.join("vault_persistent.enc");
    if persistent_enc_path.exists() {
        let _ = fs::remove_file(persistent_enc_path);
    }
    Ok("Session cleared".to_string())
}

#[tauri::command]
fn backup_vault(
    state: State<'_, DbState>,
    app_handle: tauri::AppHandle,
    dest_path: String,
) -> Result<String, String> {
    let app_dir = app_handle.path().app_data_dir().map_err(|e| e.to_string())?;
    let db_path = app_dir.join("notes_encrypted.db");

    if !db_path.exists() {
        return Err("Database file not found".to_string());
    }

    let dest_file_path = std::path::Path::new(&dest_path);
    if dest_file_path.exists() {
        fs::remove_file(dest_file_path).map_err(|e| format!("Failed to overwrite existing backup file: {}", e))?;
    }

    let db_lock = lock_db(&state)?;
    if let Some((conn, _)) = db_lock.as_ref() {
        conn.execute("VACUUM INTO ?1", params![dest_path])
            .map_err(|e| format!("Backup failed via active connection: {}", e))?;
    } else {
        let conn = rusqlite::Connection::open(&db_path)
            .map_err(|e| format!("Failed to open DB for backup: {}", e))?;
        conn.execute("VACUUM INTO ?1", params![dest_path])
            .map_err(|e| format!("Backup failed via temp connection: {}", e))?;
    }

    Ok("Backup successful".to_string())
}

#[tauri::command]
fn clear_all_version_history(state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;
    conn.execute("DELETE FROM pad_versions", [])
        .map_err(|e| e.to_string())?;
    Ok("All version history cleared".to_string())
}

#[tauri::command]
fn get_app_data_dir(app_handle: tauri::AppHandle) -> Result<String, String> {
    let app_dir = app_handle.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(app_dir.to_string_lossy().to_string())
}

fn sanitize_export_filename(title: &str, id: i64) -> String {
    let mut safe_title = title
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-' || *c == '_')
        .collect::<String>()
        .trim()
        .to_string();

    if safe_title.is_empty() {
        safe_title = "Untitled".to_string();
    }

    let upper = safe_title.to_uppercase();
    let reserved = [
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];

    if reserved.contains(&upper.as_str()) {
        safe_title = format!("_{}", safe_title);
    }

    format!("{} ({}).txt", safe_title, id)
}

#[tauri::command]
fn export_all_pads(state: State<'_, DbState>, dest_dir: String) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT id, title_nonce, title_ciphertext, content_nonce, content_ciphertext FROM secure_pads WHERE is_deleted = 0")
        .map_err(|e| e.to_string())?;

    let pad_iter = stmt
        .query_map(params![], |row| {
            let id: i64 = row.get(0)?;
            let tn: Vec<u8> = row.get(1)?;
            let tc: Vec<u8> = row.get(2)?;
            let cn: Vec<u8> = row.get(3)?;
            let cc: Vec<u8> = row.get(4)?;

            let (title, content) = decrypt_pad_fields(&cipher, &tn, &tc, &cn, &cc);
            Ok((id, title, content))
        })
        .map_err(|e| e.to_string())?;

    let mut exported = 0usize;
    for pad_res in pad_iter {
        let (id, title, content) = pad_res.map_err(|e| e.to_string())?;
        let filename = sanitize_export_filename(&title, id);
        let path = std::path::Path::new(&dest_dir).join(filename);
        std::fs::write(path, content).map_err(|e| e.to_string())?;
        exported += 1;
    }

    Ok(format!("Exported {} note{}", exported, if exported == 1 { "" } else { "s" }))
}

#[tauri::command]
async fn change_password(
    old_password: String,
    new_password: String,
    state: State<'_, DbState>,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    let _ = (old_password, new_password, state, app_handle);
    return Ok("Password no longer needed".to_string());
    #[allow(unreachable_code)]
    let res = (|| -> Result<String, String> {
        // 1. Verify old password
        let app_dir = get_app_dir(&app_handle)?;
        let master_path = app_dir.join("vault_master.txt");
        let stored_hash = fs::read_to_string(&master_path).map_err(|e| e.to_string())?;
        let parsed_hash = PasswordHash::new(&stored_hash).map_err(|e| e.to_string())?;
        let argon2 = Argon2::default();
        argon2
            .verify_password(old_password.as_bytes(), &parsed_hash)
            .map_err(|_| "Incorrect old password".to_string())?;

        // 2. Fetch all data from DB
        let (all_notes, all_pads, all_versions) = {
            let db_lock = lock_db(&state)?;
            let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
            let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

            // Helper to decrypt
            let decrypt = |nonce_bytes: Vec<u8>, ciphertext: Vec<u8>| -> Result<String, String> {
                let nonce = Nonce::from_slice(&nonce_bytes);
                let dec = cipher
                    .decrypt(nonce, ciphertext.as_ref())
                    .map_err(|_| "Decryption error")?;
                String::from_utf8(dec).map_err(|_| "UTF8 error".to_string())
            };

            let mut notes = Vec::new();
            let mut stmt = conn.prepare("SELECT id, nonce, ciphertext FROM secure_notes").map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                notes.push((
                    row.get::<_, i64>(0).map_err(|e| e.to_string())?,
                    decrypt(
                        row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                        row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
                    )?,
                ));
            }

            let mut pads = Vec::new();
            let mut stmt = conn.prepare("SELECT id, title_nonce, title_ciphertext, content_nonce, content_ciphertext FROM secure_pads").map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                pads.push((
                    row.get::<_, i64>(0).map_err(|e| e.to_string())?,
                    decrypt(
                        row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                        row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
                    )?,
                    decrypt(
                        row.get::<_, Vec<u8>>(3).map_err(|e| e.to_string())?,
                        row.get::<_, Vec<u8>>(4).map_err(|e| e.to_string())?,
                    )?,
                ));
            }

            let mut versions = Vec::new();
            let mut stmt = conn.prepare("SELECT id, content_nonce, content_ciphertext FROM pad_versions").map_err(|e| e.to_string())?;
            let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                versions.push((
                    row.get::<_, i64>(0).map_err(|e| e.to_string())?,
                    decrypt(
                        row.get::<_, Vec<u8>>(1).map_err(|e| e.to_string())?,
                        row.get::<_, Vec<u8>>(2).map_err(|e| e.to_string())?,
                    )?,
                ));
            }

            (notes, pads, versions)
        };

        // 3. Re-encrypt with new key
        let app_dir = get_app_dir(&app_handle)?;
        let salt = get_or_create_vault_salt(&app_dir)?;
        let new_key = derive_key(&new_password, &salt)?;
        let new_cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&new_key.0));

        let encrypt = |content: String| -> Result<(Vec<u8>, Vec<u8>), String> {
            let mut nonce_bytes = [0u8; 12];
            OsRng.fill_bytes(&mut nonce_bytes);
            let nonce = Nonce::from_slice(&nonce_bytes);
            let ct = new_cipher
                .encrypt(nonce, content.as_bytes())
                .map_err(|e| format!("Encryption failed: {}", e))?;
            Ok((nonce_bytes.to_vec(), ct))
        };

        // 4. Stage new master password hash to temporary file BEFORE committing DB changes
        let master_path = app_dir.join("vault_master.txt");
        let tmp_master_path = app_dir.join("vault_master.txt.tmp");
        let salt = SaltString::generate(&mut OsRng);
        let password_hash = Argon2::default()
            .hash_password(new_password.as_bytes(), &salt)
            .map_err(|e| e.to_string())?
            .to_string();

        fs::write(&tmp_master_path, &password_hash)
            .map_err(|e| format!("Failed to stage new master hash: {}", e))?;

        // 5. Perform atomic update in DB
        {
            let mut db_lock = state.0.lock().unwrap();
            let (conn, _) = db_lock.as_mut().ok_or("Vault is locked")?;
            let tx = conn.transaction().map_err(|e| {
                let _ = fs::remove_file(&tmp_master_path);
                e.to_string()
            })?;

            let db_update_res = (|| -> Result<(), String> {
                for (id, content) in all_notes {
                    let (n, ct) = encrypt(content)?;
                    tx.execute(
                        "UPDATE secure_notes SET nonce = ?1, ciphertext = ?2 WHERE id = ?3",
                        params![n, ct, id],
                    )
                    .map_err(|e| e.to_string())?;
                }

                for (id, title, content) in all_pads {
                    let (tn, tct) = encrypt(title)?;
                    let (cn, cct) = encrypt(content)?;
                    tx.execute(
                        "UPDATE secure_pads SET title_nonce = ?1, title_ciphertext = ?2, content_nonce = ?3, content_ciphertext = ?4 WHERE id = ?5",
                        params![tn, tct, cn, cct, id],
                    )
                    .map_err(|e| e.to_string())?;
                }

                for (id, content) in all_versions {
                    let (n, ct) = encrypt(content)?;
                    tx.execute(
                        "UPDATE pad_versions SET content_nonce = ?1, content_ciphertext = ?2 WHERE id = ?3",
                        params![n, ct, id],
                    )
                    .map_err(|e| e.to_string())?;
                }

                tx.commit().map_err(|e| e.to_string())?;
                Ok(())
            })();

            if let Err(err) = db_update_res {
                let _ = fs::remove_file(&tmp_master_path);
                return Err(err);
            }

            // 6. Atomically replace master hash file with staged file
            if let Err(err) = fs::rename(&tmp_master_path, &master_path) {
                let _ = fs::remove_file(&tmp_master_path);
                return Err(format!("Failed to commit new master hash file: {}", err));
            }

            // 7. Update state key
            let (_, actual_key) = db_lock.as_mut().unwrap();
            *actual_key = new_key.clone();

            // 8. Update vault_persistent.enc if it exists
            cleanup_legacy_persistent_file(&app_dir);
            let persistent_enc_path = app_dir.join("vault_persistent.enc");
            if persistent_enc_path.exists() {
                let _ = save_persistent_key(&app_dir, &new_key);
            }
        }

        Ok("Password changed successfully".to_string())
    })();

    old_password.zeroize();
    new_password.zeroize();

    res
}

#[tauri::command]
fn update_pad_metadata(
    id: i64,
    is_open: Option<bool>,
    is_active: Option<bool>,
    tab_index: Option<i32>,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    if let Some(active) = is_active {
        if active {
            // Unset other active pads
            conn.execute("UPDATE secure_pads SET is_active = 0", [])
                .map_err(|e| e.to_string())?;
        }
    }

    let mut query = String::from("UPDATE secure_pads SET ");
    let mut params_vec: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    let mut updates = Vec::new();

    if let Some(open) = is_open {
        updates.push("is_open = ?");
        params_vec.push(Box::new(open));
    }
    if let Some(active) = is_active {
        updates.push("is_active = ?");
        params_vec.push(Box::new(active));
    }
    if let Some(index) = tab_index {
        updates.push("tab_index = ?");
        params_vec.push(Box::new(index));
    }

    if updates.is_empty() {
        return Ok("No updates".to_string());
    }

    query.push_str(&updates.join(", "));
    query.push_str(" WHERE id = ?");
    params_vec.push(Box::new(id));

    let params_refs: Vec<&dyn rusqlite::ToSql> = params_vec.iter().map(|b| b.as_ref()).collect();

    conn.execute(&query, rusqlite::params_from_iter(params_refs))
        .map_err(|e| e.to_string())?;

    Ok("Metadata Updated".to_string())
}

#[tauri::command]
fn update_pad_file_path(
    id: i64,
    file_path: String,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_pads SET file_path = ?1 WHERE id = ?2",
        rusqlite::params![file_path, id],
    )
    .map_err(|e| e.to_string())?;

    Ok("File path updated".to_string())
}

#[tauri::command]
fn close_pad_tab(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE secure_pads SET is_open = 0, is_active = 0 WHERE id = ?1",
        rusqlite::params![id],
    )
    .map_err(|e| e.to_string())?;

    Ok("Tab closed".to_string())
}

#[tauri::command]
fn open_pad_tab(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    // Unset current active
    let _ = conn.execute("UPDATE secure_pads SET is_active = 0", []);

    conn.execute(
        "UPDATE secure_pads SET is_open = 1, is_active = 1 WHERE id = ?1",
        rusqlite::params![id],
    )
    .map_err(|e| e.to_string())?;

    Ok("Tab opened".to_string())
}

#[tauri::command]
fn save_session(_session: Session, _state: State<'_, DbState>) -> Result<String, String> {
    // Deprecated - metadata is now in pads table
    Ok("Deprecated".to_string())
}

#[tauri::command]
fn get_session(_state: State<'_, DbState>) -> Result<Option<Session>, String> {
    // Deprecated - metadata is now in pads table
    Ok(None)
}

fn sanitize_font_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Font name cannot be empty".to_string());
    }

    if trimmed.contains("..") || trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("Invalid characters or path traversal attempt in font name".to_string());
    }

    let sanitized: String = trimmed
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-' || *c == '_')
        .collect();

    if sanitized.is_empty() {
        return Err("Sanitized font name is empty".to_string());
    }

    Ok(sanitized)
}

fn verify_safe_font_path(target_path: &std::path::Path, fonts_dir: &std::path::Path) -> Result<(), String> {
    if let Some(parent) = target_path.parent() {
        if parent == fonts_dir {
            return Ok(());
        }
    }
    Err("Path traversal attempt detected".to_string())
}

#[tauri::command]
fn upload_custom_font(
    app_handle: tauri::AppHandle,
    name: String,
    src_path: String,
) -> Result<String, String> {
    let safe_name = sanitize_font_name(&name)?;
    let app_dir = get_app_dir(&app_handle)?;
    let fonts_dir = app_dir.join("custom_fonts");
    fs::create_dir_all(&fonts_dir).map_err(|e| e.to_string())?;

    let ext = std::path::Path::new(&src_path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_else(|| "ttf".to_string());
    let dest_path = fonts_dir.join(format!("{}.{}", safe_name, ext));
    verify_safe_font_path(&dest_path, &fonts_dir)?;

    fs::copy(&src_path, &dest_path).map_err(|e| e.to_string())?;

    Ok(dest_path.to_string_lossy().to_string())
}

#[tauri::command]
fn get_custom_fonts(app_handle: tauri::AppHandle) -> Result<Vec<(String, String)>, String> {
    let app_dir = get_app_dir(&app_handle)?;
    let fonts_dir = app_dir.join("custom_fonts");

    if !fonts_dir.exists() {
        return Ok(vec![]);
    }

    let mut fonts = Vec::new();
    for entry in fs::read_dir(fonts_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| {
                let lower = e.to_lowercase();
                lower == "ttf" || lower == "otf" || lower == "woff2"
            })
            .unwrap_or(false)
        {
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            fonts.push((name, path.to_string_lossy().to_string()));
        }
    }
    Ok(fonts)
}

#[tauri::command]
fn delete_custom_font(app_handle: tauri::AppHandle, name: String) -> Result<String, String> {
    let safe_name = sanitize_font_name(&name)?;
    let app_dir = get_app_dir(&app_handle)?;
    let fonts_dir = app_dir.join("custom_fonts");

    let ttf_path = fonts_dir.join(format!("{}.ttf", safe_name));
    let otf_path = fonts_dir.join(format!("{}.otf", safe_name));
    let woff2_path = fonts_dir.join(format!("{}.woff2", safe_name));

    verify_safe_font_path(&ttf_path, &fonts_dir)?;
    verify_safe_font_path(&otf_path, &fonts_dir)?;
    verify_safe_font_path(&woff2_path, &fonts_dir)?;

    if ttf_path.exists() {
        fs::remove_file(ttf_path).map_err(|e| e.to_string())?;
    }
    if otf_path.exists() {
        fs::remove_file(otf_path).map_err(|e| e.to_string())?;
    }
    if woff2_path.exists() {
        fs::remove_file(woff2_path).map_err(|e| e.to_string())?;
    }

    Ok("Deleted".to_string())
}

// ===== Version History Commands =====

#[tauri::command]
fn save_pad_version(
    pad_id: i64,
    content: String,
    label: Option<String>,
    retention: i32,
    state: State<'_, DbState>,
) -> Result<i64, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    // Check if the latest version has the same content (deduplication)
    {
        type LatestVersionRow = (i64, Vec<u8>, Vec<u8>, Option<String>);
        let mut stmt = conn
            .prepare("SELECT id, content_nonce, content_ciphertext, label FROM pad_versions WHERE pad_id = ?1 ORDER BY id DESC LIMIT 1")
            .map_err(|e| e.to_string())?;

        let latest: Option<LatestVersionRow> = stmt
            .query_row(params![pad_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .ok();

        if let Some((row_id, nonce_bytes, ciphertext, current_label)) = latest {
            if let Some(prev_content) = try_decrypt_str(&cipher, &nonce_bytes, &ciphertext) {
                if prev_content == content {
                    if let Some(ref new_label) = label {
                        if current_label.as_ref() != Some(new_label) {
                            conn.execute(
                                "UPDATE pad_versions SET label = ?1 WHERE id = ?2",
                                params![new_label, row_id],
                            )
                            .map_err(|e| e.to_string())?;
                            return Ok(row_id);
                        }
                    }
                    return Ok(-1); // No change, skip
                }
            }
        }
    }

    // Encrypt the content
    let (cn, content_ct) = encrypt_str(&cipher, &content)?;

    conn.execute(
        "INSERT INTO pad_versions (pad_id, content_nonce, content_ciphertext, created_at, label) VALUES (?1, ?2, ?3, CURRENT_TIMESTAMP, ?4)",
        params![pad_id, cn, content_ct, label],
    )
    .map_err(|e| e.to_string())?;

    let version_id = conn.last_insert_rowid();

    // Cleanup: keep only the latest N versions per pad
    conn.execute(
        "DELETE FROM pad_versions WHERE pad_id = ?1 AND id NOT IN (SELECT id FROM pad_versions WHERE pad_id = ?1 ORDER BY id DESC LIMIT ?2)",
        params![pad_id, retention.max(1)],
    )
    .map_err(|e| e.to_string())?;

    Ok(version_id)
}

#[tauri::command]
fn get_pad_versions(pad_id: i64, state: State<'_, DbState>) -> Result<Vec<PadVersion>, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT id, pad_id, content_nonce, content_ciphertext, created_at, label FROM pad_versions WHERE pad_id = ?1 ORDER BY id DESC")
        .map_err(|e| e.to_string())?;

    let version_iter = stmt
        .query_map(params![pad_id], |row| {
            let id: i64 = row.get(0)?;
            let pad_id: i64 = row.get(1)?;
            let content_nonce_bytes: Vec<u8> = row.get(2)?;
            let content_ciphertext: Vec<u8> = row.get(3)?;
            let timestamp: String = row.get(4).unwrap_or_default();
            let label: Option<String> = row.get(5).unwrap_or(None);

            let content = try_decrypt_str(&cipher, &content_nonce_bytes, &content_ciphertext)
                .unwrap_or_else(|| "[Undecryptable snapshot]".to_string());

            Ok(PadVersion {
                id,
                pad_id,
                content,
                timestamp,
                label,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut versions = Vec::new();
    for version in version_iter {
        versions.push(version.map_err(|e| e.to_string())?);
    }
    Ok(versions)
}

#[tauri::command]
fn delete_pad_version(id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute("DELETE FROM pad_versions WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok("Deleted".to_string())
}

#[tauri::command]
fn update_version_label(id: i64, label: Option<String>, state: State<'_, DbState>) -> Result<String, String> {
    let db_lock = lock_db(&state)?;
    let (conn, _) = db_lock.as_ref().ok_or("Vault is locked")?;

    conn.execute(
        "UPDATE pad_versions SET label = ?1 WHERE id = ?2",
        params![label, id],
    )
    .map_err(|e| e.to_string())?;
    Ok("Updated".to_string())
}

#[tauri::command]
fn run_user_command(
    cmd: String,
    stdin_text: Option<String>,
    env_vars: Option<Vec<(String, String)>>,
) -> Result<String, String> {
    integrations::run_shell_command(&cmd, stdin_text.as_deref(), &env_vars.unwrap_or_default())
}

#[tauri::command]
fn run_lifecycle_hook(cmd: String, env_vars: Option<Vec<(String, String)>>) -> Result<(), String> {
    let vars = env_vars.unwrap_or_default();
    std::thread::spawn(move || {
        let _ = integrations::run_shell_command(&cmd, None, &vars);
    });
    Ok(())
}

#[tauri::command]
fn list_templates(app_handle: tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = get_app_dir(&app_handle)?.join("templates");
    integrations::list_dir_files_with_exts(&dir, &["md", "txt"])
}

#[tauri::command]
fn read_template(name: String, app_handle: tauri::AppHandle) -> Result<String, String> {
    if name.contains("..") || name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err("Invalid template filename".to_string());
    }
    let dir = get_app_dir(&app_handle)?.join("templates");
    let path = dir.join(&name);
    verify_safe_font_path(&path, &dir)?;
    fs::read_to_string(&path).map_err(|e| format!("Failed to read template: {}", e))
}

#[tauri::command]
fn load_snippets(app_handle: tauri::AppHandle) -> Result<Vec<integrations::SnippetFile>, String> {
    let dir = get_app_dir(&app_handle)?.join("snippets");
    let files = integrations::list_dir_files_with_exts(&dir, &["json", "code-snippets"])?;
    let mut out = Vec::new();
    for file in files {
        if let Ok(content) = fs::read_to_string(dir.join(&file)) {
            out.push(integrations::SnippetFile {
                name: file,
                content,
            });
        }
    }
    Ok(out)
}

#[tauri::command]
fn load_plugins(app_handle: tauri::AppHandle) -> Result<Vec<integrations::PluginPackage>, String> {
    let dir = get_app_dir(&app_handle)?.join("plugins");
    integrations::load_plugins_from_dir(&dir)
}

#[tauri::command]
fn configure_local_api(
    enabled: bool,
    port: u16,
    token: Option<String>,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    integrations::configure_local_api_server(app_handle, enabled, port, token)
}

#[tauri::command]
fn import_markdown_folder(src_dir: String, state: State<'_, DbState>) -> Result<usize, String> {
    let dir = integrations::expand_tilde(&src_dir);
    let files = integrations::list_dir_files_with_exts(&dir, &["md", "txt"])?;
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut count = 0usize;
    for filename in files {
        let path = dir.join(&filename);
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let fallback = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");
        let (title, content) = integrations::parse_markdown_frontmatter(&raw, fallback);

        let (tn, title_ct) = encrypt_str(&cipher, &title)?;
        let (cn, content_ct) = encrypt_str(&cipher, &content)?;

        conn.execute(
            "INSERT INTO secure_pads (title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at, is_open, is_active, tab_index, file_path) VALUES (?1, ?2, ?3, ?4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 0, 0, (SELECT COALESCE(MAX(tab_index), 0) + 1 FROM secure_pads), ?5)",
            params![tn, title_ct, cn, content_ct, path.to_string_lossy().to_string()],
        )
        .map_err(|e| e.to_string())?;
        count += 1;
    }
    Ok(count)
}

#[tauri::command]
fn export_json_bundle(dest_path: String, state: State<'_, DbState>) -> Result<usize, String> {
    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut stmt = conn
        .prepare("SELECT title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at FROM secure_pads WHERE is_deleted = 0 ORDER BY tab_index ASC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![], |row| {
            let tn: Vec<u8> = row.get(0)?;
            let tc: Vec<u8> = row.get(1)?;
            let cn: Vec<u8> = row.get(2)?;
            let cc: Vec<u8> = row.get(3)?;
            let created_at: String = row.get(4).unwrap_or_default();
            let updated_at: String = row.get(5).unwrap_or_default();
            let (title, content) = decrypt_pad_fields(&cipher, &tn, &tc, &cn, &cc);
            Ok(integrations::PortableNote {
                title,
                content,
                created_at: Some(created_at),
                updated_at: Some(updated_at),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut notes = Vec::new();
    for r in rows {
        notes.push(r.map_err(|e| e.to_string())?);
    }

    let bundle = serde_json::json!({
        "app": "bilet",
        "format": "bilet-portable-v1",
        "notes": notes,
    });
    let json_str = serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())?;
    fs::write(&dest_path, json_str).map_err(|e| e.to_string())?;
    Ok(notes.len())
}

#[tauri::command]
fn import_json_bundle(src_path: String, state: State<'_, DbState>) -> Result<usize, String> {
    let raw = fs::read_to_string(&src_path).map_err(|e| e.to_string())?;
    let parsed: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON bundle: {}", e))?;

    let notes_val = if parsed.is_array() {
        parsed
    } else if let Some(arr) = parsed.get("notes") {
        arr.clone()
    } else {
        return Err("Expected JSON array or { \"notes\": [...] }".to_string());
    };

    let notes: Vec<integrations::PortableNote> =
        serde_json::from_value(notes_val).map_err(|e| format!("Invalid notes format: {}", e))?;

    let db_lock = lock_db(&state)?;
    let (conn, key) = db_lock.as_ref().ok_or("Vault is locked")?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key.0));

    let mut count = 0usize;
    for note in notes {
        let (tn, title_ct) = encrypt_str(&cipher, &note.title)?;
        let (cn, content_ct) = encrypt_str(&cipher, &note.content)?;

        conn.execute(
            "INSERT INTO secure_pads (title_nonce, title_ciphertext, content_nonce, content_ciphertext, created_at, updated_at, is_open, is_active, tab_index) VALUES (?1, ?2, ?3, ?4, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 0, 0, (SELECT COALESCE(MAX(tab_index), 0) + 1 FROM secure_pads))",
            params![tn, title_ct, cn, content_ct],
        )
        .map_err(|e| e.to_string())?;
        count += 1;
    }
    Ok(count)
}

fn collect_startup_payload() -> Option<StartupPayload> {
    use std::io::{IsTerminal, Read};

    let args: Vec<String> = std::env::args().skip(1).collect();
    for arg in &args {
        if let Some(uri) = integrations::parse_bilet_uri(arg) {
            if uri.action == "open" {
                if let Some(file) = uri.file {
                    let path = integrations::expand_tilde(&file);
                    if let Ok(content) = fs::read_to_string(&path) {
                        let title = path
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("Untitled")
                            .to_string();
                        return Some(StartupPayload {
                            title,
                            content,
                            file_path: Some(path.to_string_lossy().to_string()),
                        });
                    }
                }
            } else {
                let content = uri.content.unwrap_or_default();
                let title = uri
                    .title
                    .unwrap_or_else(|| content.lines().next().unwrap_or("Untitled").trim().to_string());
                return Some(StartupPayload {
                    title,
                    content,
                    file_path: None,
                });
            }
        }
    }
    if let Some(pos) = args.iter().position(|a| a == "--new" || a == "-n") {
        let content = args.get(pos + 1).cloned().unwrap_or_default();
        return Some(StartupPayload {
            title: content.lines().next().unwrap_or("Untitled").trim().to_string(),
            content,
            file_path: None,
        });
    }

    for arg in &args {
        if !arg.starts_with('-') {
            let path = std::path::PathBuf::from(arg);
            if path.is_file() {
                if let Ok(content) = fs::read_to_string(&path) {
                    let title = path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("Untitled")
                        .to_string();
                    return Some(StartupPayload {
                        title,
                        content,
                        file_path: Some(path.to_string_lossy().to_string()),
                    });
                }
            }
        }
    }

    let mut stdin = std::io::stdin();
    if !stdin.is_terminal() {
        let mut buf = String::new();
        if stdin.read_to_string(&mut buf).is_ok() && !buf.is_empty() {
            let title = buf
                .lines()
                .next()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty())
                .unwrap_or("Piped Input")
                .to_string();
            return Some(StartupPayload {
                title,
                content: buf,
                file_path: None,
            });
        }
    }

    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DbState(Mutex::new(None)))
        .manage(AppState {
            minimize_to_tray: Mutex::new(true),
            tray_available: AtomicBool::new(false),
            last_config_hash: AtomicU64::new(0),
            startup_payload: Mutex::new(collect_startup_payload()),
        })
        .manage(integrations::LocalApiServerState::default())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            check_auth_status,
            unlock_db,
            save_file_to_local,
            lock_vault,
            clear_persistent_session,
            get_notes,
            get_bin_notes,
            add_note,
            update_note,
            delete_note,
            toggle_pin,
            restore_note,
            permanent_delete_note,
            clear_bin,
            toggle_maximize,
            get_pads,
            add_pad,
            update_pad,
            delete_pad,
            get_bin_pads,
            restore_pad,
            permanent_delete_pad,
            clear_pad_bin,
            save_session,
            get_session,
            update_pad_metadata,
            update_pad_file_path,
            close_pad_tab,
            open_pad_tab,
            upload_custom_font,
            get_custom_fonts,
            delete_custom_font,
            save_pad_version,
            get_pad_versions,
            delete_pad_version,
            update_version_label,
            set_minimize_to_tray,
            backup_vault,
            change_password,
            clear_all_version_history,
            get_app_data_dir,
            export_all_pads,
            read_config,
            write_config,
            get_config_path,
            list_external_themes,
            read_external_theme,
            read_external_file,
            read_user_css,
            list_system_fonts,
            take_startup_payload,
            mirror_pad_to_folder,
            run_user_command,
            run_lifecycle_hook,
            list_templates,
            read_template,
            load_snippets,
            load_plugins,
            configure_local_api,
            import_markdown_folder,
            export_json_bundle,
            import_json_bundle
        ])
        .setup(|app| {
            let ctrl_shift_n =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyN);
            let _ =
                app.global_shortcut()
                    .on_shortcut(ctrl_shift_n, move |app, _shortcut, event| {
                        if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    });

            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let show_i = MenuItem::with_id(app, "show", "Show App", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => {
                        app.exit(0);
                    }
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            match tray_builder.build(app) {
                Ok(_) => {
                    app.state::<AppState>()
                        .tray_available
                        .store(true, Ordering::Relaxed);
                }
                Err(err) => {
                    eprintln!("Warning: failed to initialize system tray icon: {}", err);
                }
            }

            // Lightweight background watcher for external edits to config.json
            let watch_handle = app.handle().clone();
            std::thread::spawn(move || {
                let config_path = match watch_handle.path().app_data_dir() {
                    Ok(dir) => dir.join("config.json"),
                    Err(_) => return,
                };
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(1200));
                    if let Ok(content) = fs::read_to_string(&config_path) {
                        let new_hash = hash_str(&content);
                        let state = watch_handle.state::<AppState>();
                        let prev = state.last_config_hash.load(Ordering::Relaxed);
                        if prev != 0 && new_hash != prev {
                            state.last_config_hash.store(new_hash, Ordering::Relaxed);
                            let _ = watch_handle.emit("config-changed", content);
                        }
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let minimize = state.minimize_to_tray.lock().map(|g| *g).unwrap_or(false);
                let has_tray = state.tray_available.load(Ordering::Relaxed);
                if minimize && has_tray {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_try_decrypt_str_roundtrip_and_invalid_nonce() {
        let key = [7u8; 32];
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let nonce_bytes = [3u8; 12];
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), b"hello bilet".as_ref())
            .unwrap();

        assert_eq!(
            try_decrypt_str(&cipher, &nonce_bytes, &ciphertext).as_deref(),
            Some("hello bilet")
        );
        // Short/corrupt nonce must return None instead of panicking
        assert_eq!(try_decrypt_str(&cipher, &[1, 2, 3], &ciphertext), None);
        // Wrong key must return None
        let wrong_cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&[9u8; 32]));
        assert_eq!(try_decrypt_str(&wrong_cipher, &nonce_bytes, &ciphertext), None);
    }

    #[test]
    fn test_decrypt_pad_fields_graceful_fallback() {
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&[5u8; 32]));
        let (title, content) = decrypt_pad_fields(&cipher, &[0u8; 4], b"bad", &[0u8; 12], b"bad");
        assert!(title.contains("Corrupted"));
        assert!(content.contains("could not be decrypted"));
    }

    #[test]
    fn test_sanitize_export_filename() {
        assert_eq!(sanitize_export_filename("My Note/../../etc", 4), "My Noteetc (4).txt");
        assert_eq!(sanitize_export_filename("   ", 2), "Untitled (2).txt");
        assert_eq!(sanitize_export_filename("CON", 9), "_CON (9).txt");
        assert_eq!(sanitize_export_filename("nul", 1), "_nul (1).txt");
    }

    #[test]
    fn test_sanitize_font_name_and_path_traversal() {
        assert_eq!(sanitize_font_name("JetBrains_Mono-1").unwrap(), "JetBrains_Mono-1");
        assert!(sanitize_font_name("../evil").is_err());
        assert!(sanitize_font_name("dir/font").is_err());
        assert!(sanitize_font_name("   ").is_err());

        let base = std::path::Path::new("/tmp/custom_fonts");
        assert!(verify_safe_font_path(&base.join("Safe.ttf"), base).is_ok());
        assert!(verify_safe_font_path(std::path::Path::new("/tmp/other/Safe.ttf"), base).is_err());
    }

    #[test]
    fn test_sqlite_foreign_key_cascade_on_pad_versions() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE secure_pads (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT);
             CREATE TABLE pad_versions (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 pad_id INTEGER NOT NULL,
                 FOREIGN KEY (pad_id) REFERENCES secure_pads(id) ON DELETE CASCADE
             );",
        )
        .unwrap();

        conn.execute("INSERT INTO secure_pads (title) VALUES ('test')", []).unwrap();
        let pad_id = conn.last_insert_rowid();
        conn.execute("INSERT INTO pad_versions (pad_id) VALUES (?1)", params![pad_id]).unwrap();

        conn.execute("DELETE FROM secure_pads WHERE id = ?1", params![pad_id]).unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM pad_versions", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[test]
    fn test_validate_and_write_config_file() {
        let dir = std::env::temp_dir().join("bilet_config_test");
        let path = dir.join("config.json");
        let _ = fs::remove_dir_all(&dir);

        assert!(validate_and_write_config_file(&path, "{ invalid json").is_err());
        assert!(!path.exists());

        let valid = r#"{"theme": {"mode": "dark"}}"#;
        assert!(validate_and_write_config_file(&path, valid).is_ok());
        assert_eq!(fs::read_to_string(&path).unwrap(), valid);
        let _ = fs::remove_dir_all(&dir);
    }
}
