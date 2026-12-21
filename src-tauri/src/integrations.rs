use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ParsedUriAction {
    pub action: String, // "new" | "open" | "append"
    pub title: Option<String>,
    pub content: Option<String>,
    pub file: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PluginPackage {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub code: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SnippetFile {
    pub name: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PortableNote {
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
}

pub struct LocalApiServerState {
    stop_flag: Mutex<Option<Arc<AtomicBool>>>,
}

impl Default for LocalApiServerState {
    fn default() -> Self {
        Self {
            stop_flag: Mutex::new(None),
        }
    }
}

pub fn expand_tilde(path: &str) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(path)
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let (Ok(h1), Ok(h2)) = (
                    std::str::from_utf8(&bytes[i + 1..i + 2]),
                    std::str::from_utf8(&bytes[i + 2..i + 3]),
                ) {
                    if let Ok(val) = u8::from_str_radix(&format!("{}{}", h1, h2), 16) {
                        out.push(val);
                        i += 3;
                        continue;
                    }
                }
                out.push(b'%');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Parses `bilet://new?title=...&content=...`, `bilet://open?file=...`, `bilet://append?text=...`
pub fn parse_bilet_uri(uri: &str) -> Option<ParsedUriAction> {
    let stripped = uri.strip_prefix("bilet://")?;
    let (action_part, query_part) = match stripped.split_once('?') {
        Some((a, q)) => (a.trim_matches('/'), Some(q)),
        None => (stripped.trim_matches('/'), None),
    };

    let action = match action_part {
        "new" | "open" | "append" => action_part.to_string(),
        _ => return None,
    };

    let mut params = HashMap::new();
    if let Some(q) = query_part {
        for pair in q.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                params.insert(percent_decode(k), percent_decode(v));
            }
        }
    }

    Some(ParsedUriAction {
        action,
        title: params.remove("title"),
        content: params.remove("content").or_else(|| params.remove("text")),
        file: params.remove("file"),
    })
}

pub fn run_shell_command(
    cmd: &str,
    stdin_text: Option<&str>,
    env_vars: &[(String, String)],
) -> Result<String, String> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return Err("Command cannot be empty".to_string());
    }

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = Command::new("cmd");
        c.args(["/C", trimmed]);
        c
    };

    #[cfg(not(target_os = "windows"))]
    let mut command = {
        let mut c = Command::new("sh");
        c.args(["-c", trimmed]);
        c
    };

    for (k, v) in env_vars {
        command.env(k, v);
    }

    command
        .stdin(if stdin_text.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = command
        .spawn()
        .map_err(|e| format!("Failed to spawn command: {}", e))?;

    if let Some(input) = stdin_text {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input.as_bytes());
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Command execution failed: {}", e))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            format!("Command exited with status {}", output.status)
        } else {
            stderr
        })
    }
}

pub fn parse_markdown_frontmatter(raw: &str, fallback_title: &str) -> (String, String) {
    if let Some(rest) = raw.strip_prefix("---\n").or_else(|| raw.strip_prefix("---\r\n")) {
        if let Some(end_idx) = rest.find("\n---") {
            let fm = &rest[..end_idx];
            let body_start = end_idx + 4;
            let body = rest[body_start..].trim_start_matches(['\r', '\n']);
            for line in fm.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("title") {
                        let t = v.trim().trim_matches('"').trim_matches('\'').trim();
                        if !t.is_empty() {
                            return (t.to_string(), body.to_string());
                        }
                    }
                }
            }
            return (fallback_title.to_string(), body.to_string());
        }
    }
    (fallback_title.to_string(), raw.to_string())
}

pub fn list_dir_files_with_exts(dir: &Path, exts: &[&str]) -> Result<Vec<String>, String> {
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            let ext_ok = path
                .extension()
                .and_then(|s| s.to_str())
                .map(|e| exts.iter().any(|allowed| allowed.eq_ignore_ascii_case(e)))
                .unwrap_or(false);
            if ext_ok {
                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    names.push(name.to_string());
                }
            }
        }
    }
    names.sort();
    Ok(names)
}

pub fn load_plugins_from_dir(plugins_dir: &Path) -> Result<Vec<PluginPackage>, String> {
    if !plugins_dir.exists() {
        return Ok(vec![]);
    }
    let mut plugins = Vec::new();
    for entry in fs::read_dir(plugins_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let manifest_path = dir.join("manifest.json");
        if !manifest_path.exists() {
            continue;
        }
        let Ok(manifest_str) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<serde_json::Value>(&manifest_str) else {
            continue;
        };

        let id = manifest
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                dir.file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("plugin")
                    .to_string()
            });
        let name = manifest
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&id)
            .to_string();
        let version = manifest
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or("0.1.0")
            .to_string();
        let description = manifest
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let main_file = manifest
            .get("main")
            .and_then(|v| v.as_str())
            .unwrap_or("index.js");

        if main_file.contains("..") || main_file.contains('/') || main_file.contains('\\') {
            continue;
        }
        let code_path = dir.join(main_file);
        if let Ok(code) = fs::read_to_string(&code_path) {
            plugins.push(PluginPackage {
                id,
                name,
                version,
                description,
                code,
            });
        }
    }
    plugins.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(plugins)
}

/// Opt-in localhost-only HTTP API (`127.0.0.1:<port>`) for Web Clippers, Rofi/Wofi, Raycast, curl
pub fn configure_local_api_server(
    app_handle: tauri::AppHandle,
    enabled: bool,
    port: u16,
    token: Option<String>,
) -> Result<String, String> {
    let api_state = app_handle.state::<LocalApiServerState>();
    {
        let mut guard = api_state
            .stop_flag
            .lock()
            .map_err(|_| "API state lock poisoned".to_string())?;
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::Relaxed);
        }
    }

    if !enabled {
        return Ok("Local API stopped".to_string());
    }

    let addr = format!("127.0.0.1:{}", port);
    let listener =
        TcpListener::bind(&addr).map_err(|e| format!("Failed to bind {}: {}", addr, e))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure API socket: {}", e))?;

    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut guard = api_state
            .stop_flag
            .lock()
            .map_err(|_| "API state lock poisoned".to_string())?;
        *guard = Some(stop.clone());
    }

    let expected_token = token.filter(|t| !t.trim().is_empty());
    let emit_handle = app_handle.clone();

    std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
                    handle_api_connection(&mut stream, expected_token.as_deref(), &emit_handle);
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(80));
                }
                Err(_) => break,
            }
        }
    });

    Ok(format!("Local API listening on http://{}", addr))
}

fn write_http_response(stream: &mut std::net::TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn handle_api_connection(
    stream: &mut std::net::TcpStream,
    expected_token: Option<&str>,
    app_handle: &tauri::AppHandle,
) {
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() || request_line.is_empty() {
        return;
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let path = parts[1];

    if method == "OPTIONS" {
        write_http_response(stream, "204 No Content", "");
        return;
    }

    let mut content_length: usize = 0;
    let mut auth_header: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse().unwrap_or(0).min(1_048_576);
            } else if k.eq_ignore_ascii_case("authorization") {
                auth_header = Some(v.trim().to_string());
            }
        }
    }

    if let Some(token) = expected_token {
        let expected = format!("Bearer {}", token);
        if auth_header.as_deref() != Some(expected.as_str()) {
            write_http_response(stream, "401 Unauthorized", r#"{"error":"Unauthorized"}"#);
            return;
        }
    }

    let mut body_bytes = vec![0u8; content_length];
    if content_length > 0 && reader.read_exact(&mut body_bytes).is_err() {
        write_http_response(stream, "400 Bad Request", r#"{"error":"Incomplete body"}"#);
        return;
    }
    let body_str = String::from_utf8_lossy(&body_bytes).to_string();

    match (method, path) {
        ("GET", "/health") => {
            write_http_response(stream, "200 OK", r#"{"status":"ok","app":"bilet"}"#);
        }
        ("POST", "/notes") => {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body_str) {
                let title = val
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                let content = val
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let payload = ParsedUriAction {
                    action: "new".to_string(),
                    title,
                    content: Some(content),
                    file: None,
                };
                let _ = app_handle.emit("bilet-uri", payload);
                write_http_response(stream, "200 OK", r#"{"status":"created"}"#);
            } else {
                write_http_response(stream, "400 Bad Request", r#"{"error":"Invalid JSON"}"#);
            }
        }
        ("POST", "/append") => {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body_str) {
                let content = val
                    .get("content")
                    .or_else(|| val.get("text"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let payload = ParsedUriAction {
                    action: "append".to_string(),
                    title: None,
                    content: Some(content),
                    file: None,
                };
                let _ = app_handle.emit("bilet-uri", payload);
                write_http_response(stream, "200 OK", r#"{"status":"appended"}"#);
            } else {
                write_http_response(stream, "400 Bad Request", r#"{"error":"Invalid JSON"}"#);
            }
        }
        _ => {
            write_http_response(stream, "404 Not Found", r#"{"error":"Not found"}"#);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_bilet_uri() {
        let parsed = parse_bilet_uri("bilet://new?title=My+Note&content=Hello%20World").unwrap();
        assert_eq!(parsed.action, "new");
        assert_eq!(parsed.title.as_deref(), Some("My Note"));
        assert_eq!(parsed.content.as_deref(), Some("Hello World"));

        let open = parse_bilet_uri("bilet://open?file=%2Ftmp%2Ftest.md").unwrap();
        assert_eq!(open.action, "open");
        assert_eq!(open.file.as_deref(), Some("/tmp/test.md"));

        assert!(parse_bilet_uri("https://example.com").is_none());
        assert!(parse_bilet_uri("bilet://unknown?x=1").is_none());
    }

    #[test]
    fn test_parse_markdown_frontmatter() {
        let md = "---\ntitle: \"Daily Log\"\ntags: [work]\n---\n\nHello world";
        let (title, body) = parse_markdown_frontmatter(md, "fallback");
        assert_eq!(title, "Daily Log");
        assert_eq!(body, "Hello world");

        let plain = "No frontmatter here";
        let (t2, b2) = parse_markdown_frontmatter(plain, "fallback");
        assert_eq!(t2, "fallback");
        assert_eq!(b2, plain);
    }

    #[test]
    fn test_run_shell_command_pipe() {
        #[cfg(not(target_os = "windows"))]
        {
            let out = run_shell_command("tr a-z A-Z", Some("hello bilet"), &[]).unwrap();
            assert_eq!(out, "HELLO BILET");
        }
    }
}
