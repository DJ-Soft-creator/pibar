//! Open links and local PDFs in a browser/viewer chosen by the user.
//! WKWebView does not follow target=_blank links, so the frontend asks for the installed
//! apps (`open_list_apps`) and hands the target back to `open_external`, which uses the
//! macOS `open` tool – no shell involved.

use std::path::Path;
#[cfg(any(test, target_os = "macos"))]
use std::path::PathBuf;

use crate::i18n::tr;

/// An installed application the user can pick as opener.
#[derive(serde::Serialize)]
pub struct OpenApp {
    pub name: String,
    pub path: String,
}

/// Known browser bundle names (file names inside an Applications folder).
#[cfg(target_os = "macos")]
const BROWSERS: &[&str] = &[
    "Safari.app",
    "Google Chrome.app",
    "Firefox.app",
    "Arc.app",
    "Brave Browser.app",
    "Microsoft Edge.app",
    "Opera.app",
    "Vivaldi.app",
    "Chromium.app",
    "Orion.app",
    "Zen.app",
    "Zen Browser.app",
    "Tor Browser.app",
];

/// Dedicated PDF viewers; browsers can open PDFs too, so both lists are combined for "pdf".
#[cfg(target_os = "macos")]
const PDF_VIEWERS: &[&str] = &[
    "Preview.app",
    "Skim.app",
    "PDF Expert.app",
    "Adobe Acrobat Reader.app",
    "Adobe Acrobat Reader DC.app",
    "Adobe Acrobat.app",
];

/// Collect the apps from `names` that exist as directories under any of `dirs`.
/// Duplicates (same bundle name in several folders) are removed, result sorted by name.
#[cfg(any(test, target_os = "macos"))]
pub fn scan_apps(dirs: &[PathBuf], names: &[&str]) -> Vec<OpenApp> {
    let mut apps = Vec::new();
    for bundle in names {
        for dir in dirs {
            let path = dir.join(bundle);
            if path.is_dir() {
                apps.push(OpenApp {
                    name: bundle.trim_end_matches(".app").to_string(),
                    path: path.to_string_lossy().into_owned(),
                });
                break;
            }
        }
    }
    apps.sort_by(|a, b| a.name.cmp(&b.name));
    apps
}

/// List installed opener candidates: "web" → browsers, "pdf" → viewers and browsers.
#[tauri::command]
pub fn open_list_apps(kind: String) -> Vec<OpenApp> {
    #[cfg(target_os = "macos")]
    {
        let names: Vec<&str> = match kind.as_str() {
            "web" => BROWSERS.to_vec(),
            "pdf" => BROWSERS.iter().chain(PDF_VIEWERS).copied().collect(),
            _ => return Vec::new(),
        };
        let mut dirs = vec![PathBuf::from("/Applications"), PathBuf::from("/System/Applications")];
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join("Applications"));
        }
        scan_apps(&dirs, &names)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Vec::new()
    }
}

/// True if `target` is an http(s) URL with a non-empty host.
fn has_http_host(target: &str) -> bool {
    let rest = match target.strip_prefix("https://").or_else(|| target.strip_prefix("http://")) {
        Some(r) => r,
        None => return false,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    !host.is_empty()
}

/// A target must be an http(s) URL with a host or an existing absolute file path.
/// Other schemes (file://, javascript:, data:, mailto: …), empty strings and control
/// characters are rejected.
pub fn validate_target(target: &str) -> Result<(), String> {
    if target.is_empty() || target.chars().any(char::is_control) {
        return Err(tr("Invalid link or path", "Ungültiger Link oder Pfad"));
    }
    if target.starts_with("http://") || target.starts_with("https://") {
        if has_http_host(target) {
            return Ok(());
        }
        return Err(tr("URL has no host", "URL ohne Host"));
    }
    if target.starts_with('/') && Path::new(target).exists() {
        return Ok(());
    }
    Err(tr(
        "Only http(s) links or existing local files can be opened",
        "Nur http(s)-Links oder vorhandene lokale Dateien können geöffnet werden",
    ))
}

/// An explicit opener must be an existing directory ending in .app.
pub fn validate_app_path(app_path: &str) -> Result<(), String> {
    if app_path.ends_with(".app") && Path::new(app_path).is_dir() {
        Ok(())
    } else {
        Err(tr("Opener is not an existing .app bundle", "Opener ist kein vorhandenes .app-Bundle"))
    }
}

/// Open a link or local file, optionally with a chosen app. macOS only.
#[tauri::command]
pub fn open_external(target: String, app_path: Option<String>) -> Result<(), String> {
    validate_target(&target)?;
    if let Some(app) = &app_path {
        validate_app_path(app)?;
    }
    open_target(&target, app_path.as_deref())
}

#[cfg(target_os = "macos")]
fn open_target(target: &str, app: Option<&str>) -> Result<(), String> {
    let mut cmd = std::process::Command::new("open");
    match app {
        Some(a) => cmd.args(["-a", a, target]),
        None => cmd.arg(target),
    };
    let out = cmd
        .output()
        .map_err(|e| tr(format!("Could not run open: {e}"), format!("open konnte nicht gestartet werden: {e}")))?;
    if out.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if stderr.is_empty() {
            Err(tr(format!("open failed ({})", out.status), format!("open fehlgeschlagen ({})", out.status)))
        } else {
            Err(stderr)
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn open_target(_target: &str, _app: Option<&str>) -> Result<(), String> {
    Err("only supported on macOS".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Unique temporary directory, removed by the caller via remove_dir_all.
    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pibar-opener-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn scan_finds_existing_apps_sorted_and_deduplicated() {
        let a = temp_dir("scan-a");
        let b = temp_dir("scan-b");
        for dir in [a.join("Safari.app"), a.join("Firefox.app"), b.join("Safari.app"), b.join("Arc.app")] {
            std::fs::create_dir_all(&dir).unwrap();
        }
        // A file (not a directory) must not count as an app.
        std::fs::write(a.join("Opera.app"), b"not a bundle").unwrap();

        let names = ["Safari.app", "Firefox.app", "Arc.app", "Opera.app", "Vivaldi.app"];
        let apps = scan_apps(&[a.clone(), b.clone()], &names);
        let found: Vec<(&str, &str)> = apps.iter().map(|x| (x.name.as_str(), x.path.as_str())).collect();
        assert_eq!(found.len(), 3);
        assert_eq!(found[0].0, "Arc");
        assert_eq!(found[1].0, "Firefox");
        assert_eq!(found[2].0, "Safari");
        // First scan directory wins for duplicates.
        assert_eq!(found[2].1, a.join("Safari.app").to_string_lossy());

        std::fs::remove_dir_all(&a).unwrap();
        std::fs::remove_dir_all(&b).unwrap();
    }

    #[test]
    fn scan_empty_when_nothing_exists() {
        let dir = temp_dir("scan-empty");
        let apps = scan_apps(std::slice::from_ref(&dir), &["Safari.app", "Firefox.app"]);
        assert!(apps.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn accepts_http_and_https_urls() {
        assert!(validate_target("https://example.com").is_ok());
        assert!(validate_target("http://example.com/path?q=1#frag").is_ok());
        assert!(validate_target("https://user@example.com:8443/x").is_ok());
    }

    #[test]
    fn rejects_other_schemes_empty_and_control_characters() {
        for bad in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "mailto:a@b.c",
            "https://",
            "http:///path",
            "https://example.com/\nopen",
            "https://example.com/\u{0}",
            "relative/path.pdf",
        ] {
            assert!(validate_target(bad).is_err(), "should reject: {bad:?}");
        }
    }

    #[test]
    fn accepts_existing_absolute_file_but_not_missing_or_relative() {
        let dir = temp_dir("target-file");
        let file = dir.join("doc.pdf");
        std::fs::write(&file, b"%PDF").unwrap();
        let abs = file.to_string_lossy().into_owned();
        assert!(validate_target(&abs).is_ok());
        assert!(validate_target(&format!("{abs}-missing")).is_err());
        assert!(validate_target("doc.pdf").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn app_path_must_be_existing_dot_app_directory() {
        let dir = temp_dir("app-path");
        let bundle = dir.join("Viewer.app");
        std::fs::create_dir_all(&bundle).unwrap();
        assert!(validate_app_path(&bundle.to_string_lossy()).is_ok());
        // Exists but no .app suffix.
        assert!(validate_app_path(&dir.to_string_lossy()).is_err());
        // .app suffix but missing.
        assert!(validate_app_path(&dir.join("Missing.app").to_string_lossy()).is_err());
        // .app suffix but a plain file.
        let fake = dir.join("Fake.app");
        std::fs::write(&fake, b"x").unwrap();
        assert!(validate_app_path(&fake.to_string_lossy()).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
