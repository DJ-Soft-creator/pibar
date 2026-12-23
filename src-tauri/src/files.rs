//! List, read and write Markdown and HTML files (images: read only) in a session's folders, optionally with the Git status.
//! Locally and over SSH with the same shell commands. Uploads take any file type (e.g. PDF) as base64 from the UI,
//! downloads read any file type as base64 for a native save dialog on this computer.

use crate::config::HostCfg;
use crate::hostexec::{self, shell_path, sq};
use crate::i18n::tr;
use base64::Engine;
use serde::{Deserialize, Serialize};

/// Paths for the file commands: absolute (or "~/"), without ".." segments or control characters, so nothing
/// can be smuggled into the shell commands or out of the given folder by "..".
pub fn check_path_shape(path: &str) -> Result<(), String> {
    let bad =
        |why: &str| Err(tr(format!("Path not allowed ({why}): {path}"), format!("Pfad nicht erlaubt ({why}): {path}")));
    if path.chars().any(char::is_control) {
        return bad("control character");
    }
    if !(path.starts_with('/') || path.starts_with("~/")) {
        return bad("not absolute");
    }
    if path.split('/').any(|seg| seg == "..") {
        return bad("..");
    }
    Ok(())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FolderListing {
    /// Folder as given (e.g. "~/notes")
    pub folder: String,
    /// Resolved absolute path
    pub root: String,
    /// Markdown, HTML and image files relative to root; folders end with "/"
    pub files: Vec<String>,
    /// The folder does not exist on the host
    pub missing: bool,
    pub error: Option<String>,
    /// Git status when asked for: the repository containing the folder and repositories in subfolders
    pub git: Vec<GitInfo>,
}

/// Branch, sync state with the upstream and changed files (from `git status --porcelain --branch`).
/// Ahead/behind refer to the last fetch; PiBar does not fetch itself.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    /// Repository folder relative to the listed folder; "" = the listed folder itself (or a parent of it)
    pub dir: String,
    pub branch: String,
    pub upstream: Option<String>,
    /// Commits not pushed yet
    pub ahead: u32,
    /// Commits on the upstream not pulled yet
    pub behind: u32,
    pub changes: Vec<GitChange>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct GitChange {
    /// Relative to the listed folder; folders end with "/"
    pub path: String,
    /// Two-letter porcelain code, e.g. " M", "A ", "??"
    pub code: String,
}

/// First output line when the folder does not exist
const MISSING: &str = "__PIBAR_MISSING__";

/// Lists the current folder: its absolute path, then all files (or only documents and images, [`DOCS_FILTER`]), then folders (with a trailing "/", so empty
/// folders show in the tree too). Build output, dependencies and hidden folders are skipped.
const LIST: &str = r#"pwd
find . -maxdepth 6 \( -name node_modules -o -name .git -o -name target -o -name dist -o -name build -o -name '.*' ! -name . \) -prune -o -type f __FILTER__ -print | sed 's|^\./||' | sort | head -n 3000
find . -mindepth 1 -maxdepth 4 \( -name node_modules -o -name target -o -name '.*' \) -prune -o -type d -print | sed 's|^\./||; s|$|/|' | sort | head -n 500"#;

/// Only documents and images (option "Markdown, HTML and images only" of the file panel)
const DOCS_FILTER: &str = r#"\( -name '*.md' -o -name '*.markdown' -o -name '*.html' -o -name '*.htm' -o -iname '*.png' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.gif' -o -iname '*.webp' \)"#;

/// Marks the start of the Git part of the output
const GIT_MARK: &str = "__PIBAR_GIT__";

/// Appended when the Git status is wanted. One block per repository: marker, folder (relative, "" = listed folder),
/// prefix of the listed folder inside that repository, then `git status`. First the repository the folder is in,
/// then repositories in subfolders (up to 30, depth 5). `core.quotePath=false`: names with umlauts come as they are
/// (otherwise Git writes them as "\303\274…" and they never match the tree).
const GIT: &str = r#"
if p=$(git rev-parse --show-prefix 2>/dev/null); then
  echo __PIBAR_GIT__; echo ""; echo "$p"
  git -c core.quotePath=false status --porcelain=v1 --branch --untracked-files=all 2>/dev/null | head -n 2000
fi
find . -mindepth 2 -maxdepth 5 \( -name node_modules -o -name target \) -prune -o -name .git -prune -print 2>/dev/null | head -n 30 | while IFS= read -r g; do
  d=$(dirname "$g"); d=${d#./}
  echo __PIBAR_GIT__; echo "$d"; echo ""
  git -C "$d" -c core.quotePath=false status --porcelain=v1 --branch --untracked-files=all 2>/dev/null | head -n 500
done"#;

/// "## main...origin/main [ahead 2, behind 1]" → branch, upstream, ahead, behind
pub fn parse_branch(line: &str) -> (String, Option<String>, u32, u32) {
    let rest = line.trim_start_matches("## ").trim();
    let (names, counts) = match rest.find(" [") {
        Some(i) => (&rest[..i], rest[i + 2..].trim_end_matches(']')),
        None => (rest, ""),
    };
    let names = names.trim_start_matches("No commits yet on ");
    let (branch, upstream) = match names.split_once("...") {
        Some((b, u)) => (b.to_string(), Some(u.to_string())),
        None => (names.to_string(), None),
    };
    let mut ahead = 0;
    let mut behind = 0;
    for part in counts.split(',') {
        let part = part.trim();
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.parse().unwrap_or(0);
        }
    }
    (branch, upstream, ahead, behind)
}

/// One Git block: folder line, prefix line, branch line, then "XY path" lines (paths relative to the repository
/// root). Paths in the result are relative to the listed folder.
pub fn parse_git(lines: &[&str]) -> Option<GitInfo> {
    let dir = lines.first()?.trim();
    let prefix = lines.get(1)?.trim();
    let mut info = GitInfo { dir: dir.to_string(), ..Default::default() };
    for line in &lines[2..] {
        if line.starts_with("## ") {
            (info.branch, info.upstream, info.ahead, info.behind) = parse_branch(line);
        } else if line.len() > 3 {
            let code = line[..2].to_string();
            let mut path = &line[3..];
            // renames: "R  old -> new"
            if let Some((_, new)) = path.split_once(" -> ") {
                path = new;
            }
            let path = path.trim_matches('"');
            if let Some(rel) = path.strip_prefix(prefix) {
                let path = if dir.is_empty() { rel.to_string() } else { format!("{dir}/{rel}") };
                info.changes.push(GitChange { path, code });
            }
        }
    }
    Some(info)
}

/// Turn the output of the list script into a listing
fn parse_listing(folder: &str, out: &str) -> FolderListing {
    let all: Vec<&str> = out.lines().collect();
    let mut blocks = all.split(|l| *l == GIT_MARK);
    let main = blocks.next().unwrap_or_default();
    let git: Vec<GitInfo> = blocks.filter_map(parse_git).collect();
    let first = main.first().map(|s| s.trim().to_string()).unwrap_or_default();
    if first == MISSING {
        return FolderListing {
            folder: folder.into(),
            root: String::new(),
            files: vec![],
            missing: true,
            error: None,
            git: vec![],
        };
    }
    let files = main.iter().skip(1).map(|l| l.to_string()).filter(|l| !l.is_empty()).collect();
    FolderListing { folder: folder.into(), root: first, files, missing: false, error: None, git }
}

pub fn list(host: &HostCfg, folders: &[String], with_git: bool, docs_only: bool) -> Vec<FolderListing> {
    let git = if with_git { GIT } else { "" };
    let list = LIST.replace("__FILTER__", if docs_only { DOCS_FILTER } else { "" });
    folders
        .iter()
        .map(|folder| {
            let script =
                format!("if ! cd {} 2>/dev/null; then echo {MISSING}; exit 0; fi; {list}{git}", shell_path(folder));
            match hostexec::run_shell(host, &script, None) {
                Ok(out) => parse_listing(folder, &out),
                Err(e) => FolderListing {
                    folder: folder.clone(),
                    root: String::new(),
                    files: vec![],
                    missing: false,
                    error: Some(e),
                    git: vec![],
                },
            }
        })
        .collect()
}

/// Images the file panel shows (read only): extension → MIME type
const IMAGE_TYPES: &[(&str, &str)] = &[
    (".png", "image/png"),
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
    (".gif", "image/gif"),
    (".webp", "image/webp"),
];

/// Largest image the panel loads (it travels base64-encoded through the UI)
const MAX_IMAGE: u64 = 20_000_000;

/// MIME type of an image path the panel may show; same path rules as [`check_path_shape`] otherwise
pub fn image_type(path: &str) -> Result<&'static str, String> {
    let lower = path.to_lowercase();
    let Some((_, mime)) = IMAGE_TYPES.iter().find(|(ext, _)| lower.ends_with(ext)) else {
        return Err(tr(format!("Not an image: {path}"), format!("Kein Bild: {path}")));
    };
    check_path_shape(path)?;
    Ok(mime)
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImageData {
    pub mime_type: String,
    /// base64
    pub data: String,
}

/// Read an image from the host as base64 (works the same locally and over SSH)
pub fn read_image(host: &HostCfg, path: &str) -> Result<ImageData, String> {
    let mime = image_type(path)?;
    let p = sq(path);
    let script = format!(
        "s=$(wc -c < {p} | tr -d ' ') && [ -n \"$s\" ] || exit 1; if [ \"$s\" -gt {MAX_IMAGE} ]; then echo TOO_LARGE; exit 0; fi; base64 < {p} | tr -d '\\n'"
    );
    let out = hostexec::run_shell(host, &script, None)?;
    if out.trim() == "TOO_LARGE" {
        return Err(tr("Image too large (max. 20 MB)", "Bild zu groß (max. 20 MB)"));
    }
    Ok(ImageData { mime_type: mime.into(), data: out.trim().to_string() })
}

/// Largest text file the panel opens
const MAX_TEXT: u64 = 2_000_000;
const BINARY: &str = "__PIBAR_BINARY__";
const TOO_LARGE: &str = "__PIBAR_TOO_LARGE__";

/// Read a text file for the editor (any file in the tree; binary files and files over 2 MB are refused)
pub fn read(host: &HostCfg, path: &str) -> Result<String, String> {
    check_path_shape(path)?;
    let p = sq(path);
    let script = format!(
        "s=$(wc -c < {p} | tr -d ' ') && [ -n \"$s\" ] || exit 1; \
         if [ \"$s\" -gt {MAX_TEXT} ]; then echo {TOO_LARGE}; elif [ \"$s\" -gt 0 ] && ! grep -Iq '' {p}; then echo {BINARY}; \
         else printf x; cat {p}; fi"
    );
    let out = hostexec::run_shell(host, &script, None)?;
    match out.trim_end() {
        TOO_LARGE => Err(tr("File too large to show (max. 2 MB)", "Datei zu groß zum Anzeigen (max. 2 MB)")),
        BINARY => Err(tr("Binary file – cannot be shown", "Binärdatei – kann nicht angezeigt werden")),
        // "x" in front keeps content that happens to look like a marker apart from the markers
        _ => Ok(out.strip_prefix('x').unwrap_or(&out).to_string()),
    }
}

/// Version of a file in Git (HEAD), for the diff view
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeadVersion {
    /// The file lies in a Git repository
    pub in_git: bool,
    /// Content in HEAD; None if the file is new (not yet committed)
    pub text: Option<String>,
}

const HEAD_MARK: &str = "__PIBAR_HEAD__";
const NOGIT_MARK: &str = "__PIBAR_NOGIT__";
const NEW_MARK: &str = "__PIBAR_NEW__";

/// First line: marker; with HEAD_MARK the rest is the file content in HEAD
pub fn parse_head(out: &str) -> HeadVersion {
    let (first, rest) = out.split_once('\n').unwrap_or((out, ""));
    match first.trim() {
        HEAD_MARK => HeadVersion { in_git: true, text: Some(rest.to_string()) },
        NEW_MARK => HeadVersion { in_git: true, text: None },
        _ => HeadVersion { in_git: false, text: None },
    }
}

pub fn read_head(host: &HostCfg, path: &str) -> Result<HeadVersion, String> {
    check_path_shape(path)?;
    let (dir, name) = path.rsplit_once('/').unwrap_or((".", path));
    let dir = if dir.is_empty() { "/" } else { dir };
    let script = format!(
        "cd {} 2>/dev/null && git rev-parse --is-inside-work-tree >/dev/null 2>&1 || {{ echo {NOGIT_MARK}; exit 0; }}; \
         if git cat-file -e HEAD:./{n} 2>/dev/null; then echo {HEAD_MARK}; git show HEAD:./{n}; else echo {NEW_MARK}; fi",
        shell_path(dir),
        n = sq(name)
    );
    hostexec::run_shell(host, &script, None).map(|out| parse_head(&out))
}

pub fn write(host: &HostCfg, path: &str, content: &str) -> Result<(), String> {
    check_path_shape(path)?;
    let p = sq(path);
    // write to a temp file, then rename: no half-written files on failure
    let script = format!("cat > {p}.pibar-tmp && mv {p}.pibar-tmp {p}");
    hostexec::run_shell(host, &script, Some(content.as_bytes())).map(|_| ())
}

/// Largest file the panel uploads (in pieces, see [`Chunk`])
const MAX_UPLOAD: u64 = 2_000_000_000;
/// Most bytes in one call (they travel base64-encoded through the UI)
const MAX_PIECE: u64 = 50_000_000;
const EXISTS: &str = "__PIBAR_EXISTS__";

/// Decode and check the base64 payload of an upload before anything runs on the host
pub fn decode_upload(data: &str) -> Result<Vec<u8>, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| tr("Invalid upload data", "Ungültige Upload-Daten"))?;
    if bytes.len() as u64 > MAX_PIECE {
        return Err(tr("Too much data in one call (max. 50 MB)", "Zu viele Daten in einem Aufruf (max. 50 MB)"));
    }
    Ok(bytes)
}

/// One piece of a big upload (src/shared/upload.ts); `id` names the temp file, `abort` deletes it
#[derive(Deserialize, Debug, Clone)]
pub struct Chunk {
    pub id: String,
    pub offset: u64,
    pub total: u64,
    #[serde(default)]
    pub abort: bool,
}

/// Check a piece of `len` bytes before anything runs on the host (the id becomes part of a file name)
pub fn check_chunk(c: &Chunk, len: u64) -> Result<(), String> {
    if c.total > MAX_UPLOAD {
        return Err(tr("File too large to upload (max. 2 GB)", "Datei zu groß zum Hochladen (max. 2 GB)"));
    }
    let id_ok = (8..=64).contains(&c.id.len()) && c.id.chars().all(|x| x.is_ascii_alphanumeric());
    let fits = c.offset.checked_add(len).is_some_and(|end| end <= c.total);
    if !id_ok || !fits || (len == 0 && !c.abort) {
        return Err(tr("Invalid upload data", "Ungültige Upload-Daten"));
    }
    Ok(())
}

/// Shell script for one piece: append stdin to the temp file, check its size (a cut connection must not leave a
/// broken file behind), and rename it after the last piece. A failed piece removes the temp file.
pub fn chunk_script(path: &str, c: &Chunk, len: u64, overwrite: bool) -> String {
    let p = sq(path);
    let tmp = sq(&format!("{path}.{}.pibar-tmp", c.id));
    if c.abort {
        return format!("rm -f {tmp}");
    }
    let end = c.offset + len;
    let (first, last) = (c.offset == 0, end == c.total);
    let guard = if !overwrite && (first || last) {
        format!("if [ -e {p} ]; then rm -f {tmp}; echo {EXISTS}; exit 0; fi; ")
    } else {
        String::new()
    };
    let size_is = |n: u64| format!("[ \"$(wc -c < {tmp} | tr -d ' ')\" = {n} ]");
    let write = if first { format!("cat > {tmp}") } else { format!("{} && cat >> {tmp}", size_is(c.offset)) };
    let finish = if last { format!(" && mv {tmp} {p}") } else { String::new() };
    format!("{guard}{write} && {}{finish} || {{ rm -f {tmp}; echo 'Upload incomplete' >&2; exit 1; }}", size_is(end))
}

/// Shell script that writes stdin to `path` (temp file, then rename, like [`write`]);
/// without `overwrite` an existing file is kept and reported with a marker
pub fn upload_script(path: &str, overwrite: bool) -> String {
    let p = sq(path);
    let guard = if overwrite { String::new() } else { format!("if [ -e {p} ]; then echo {EXISTS}; exit 0; fi; ") };
    format!("{guard}cat > {p}.pibar-tmp && mv {p}.pibar-tmp {p}")
}

/// Upload a file of any type (e.g. PDF) into a folder on the host; `data` is base64. Works over SSH too:
/// the bytes go through stdin of the same shell Pi uses, no extra tools needed on the host.
/// Returns false when the file exists and `overwrite` is off (the UI asks and tries again).
pub fn upload(host: &HostCfg, path: &str, data: &str, overwrite: bool, chunk: Option<&Chunk>) -> Result<bool, String> {
    check_path_shape(path)?;
    if path.ends_with('/') {
        return Err(tr(format!("Not a file path: {path}"), format!("Kein Dateipfad: {path}")));
    }
    let bytes = decode_upload(data)?;
    let script = match chunk {
        Some(c) => {
            check_chunk(c, bytes.len() as u64)?;
            chunk_script(path, c, bytes.len() as u64, overwrite)
        }
        None => upload_script(path, overwrite),
    };
    let out = hostexec::run_shell(host, &script, Some(&bytes))?;
    Ok(out.trim() != EXISTS)
}

/// Largest file the panel downloads (it travels base64-encoded through the UI)
const MAX_DOWNLOAD: u64 = 50_000_000;
const DL_TOO_LARGE: &str = "__PIBAR_DL_TOO_LARGE__";

/// Shell script that prints a file as base64 on one line; a file over the limit comes back as a marker
pub fn download_script(path: &str) -> String {
    let p = sq(path);
    format!(
        "s=$(wc -c < {p} | tr -d ' ') && [ -n \"$s\" ] || exit 1; if [ \"$s\" -gt {MAX_DOWNLOAD} ]; then echo {DL_TOO_LARGE}; exit 0; fi; base64 < {p} | tr -d '\\n'"
    )
}

/// Decode the base64 answer of [`download_script`]; the too-large marker becomes an error
pub fn parse_download(out: &str) -> Result<Vec<u8>, String> {
    let out = out.trim();
    if out == DL_TOO_LARGE {
        return Err(tr("File too large to download (max. 50 MB)", "Datei zu groß zum Herunterladen (max. 50 MB)"));
    }
    base64::engine::general_purpose::STANDARD
        .decode(out)
        .map_err(|_| tr("Invalid download data", "Ungültige Download-Daten"))
}

/// Read a file of any type from the host as bytes (base64 through the same shell, so it works over SSH too);
/// the UI saves it to this computer through a native save dialog (`download_file` in lib.rs)
pub fn download(host: &HostCfg, path: &str) -> Result<Vec<u8>, String> {
    check_path_shape(path)?;
    if path.ends_with('/') {
        return Err(tr(format!("Not a file path: {path}"), format!("Kein Dateipfad: {path}")));
    }
    parse_download(&hostexec::run_shell(host, &download_script(path), None)?)
}

pub fn create(host: &HostCfg, path: &str) -> Result<(), String> {
    check_path_shape(path)?;
    let p = sq(path);
    let script = format!("mkdir -p \"$(dirname {p})\" && [ ! -e {p} ] && : > {p}");
    hostexec::run_shell(host, &script, None).map(|_| ())
}

/// Subfolders of a folder on the host, for the folder picker
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    /// Resolved absolute path
    pub path: String,
    /// Home folder of the host (to show and store paths as "~/…")
    pub home: String,
    /// Names of the subfolders, sorted
    pub dirs: Vec<String>,
}

/// Output: absolute path, home folder, then one subfolder name per line
pub fn parse_dirs(out: &str) -> Option<DirListing> {
    let mut lines = out.lines();
    let path = lines.next()?.trim().to_string();
    let home = lines.next()?.trim().to_string();
    let mut dirs: Vec<String> = lines.map(str::to_string).filter(|l| !l.is_empty()).collect();
    dirs.sort_by_key(|d| d.to_lowercase());
    Some(DirListing { path, home, dirs })
}

pub fn list_dirs(host: &HostCfg, folder: &str, hidden: bool) -> Result<DirListing, String> {
    let filter = if hidden { "" } else { "! -name '.*'" };
    let script = format!(
        "cd {} && pwd && echo \"$HOME\" && find . -mindepth 1 -maxdepth 1 -type d {filter} 2>/dev/null | sed 's|^\\./||' | head -n 2000",
        shell_path(folder)
    );
    let out = hostexec::run_shell(host, &script, None)?;
    parse_dirs(&out).ok_or_else(|| "empty answer".into())
}

/// Create a folder (with parents), e.g. a session folder that does not exist yet
pub fn create_dir(host: &HostCfg, path: &str) -> Result<(), String> {
    hostexec::run_shell(host, &format!("mkdir -p {}", shell_path(path)), None).map(|_| ())
}

/// Paths that may be deleted: the usual shape, and never a root ("/", "~", "~/") or a "." segment
pub fn check_delete_path(path: &str) -> Result<(), String> {
    check_path_shape(path)?;
    let bad =
        |why: &str| Err(tr(format!("Path not allowed ({why}): {path}"), format!("Pfad nicht erlaubt ({why}): {path}")));
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() || trimmed == "~" {
        return bad("root folder");
    }
    if path.split('/').any(|seg| seg == ".") {
        return bad(".");
    }
    Ok(())
}

/// May `path` be deleted under these session folders? It must lie strictly inside one of them, never be the folder
/// itself, so a root of the tree can never be deleted. The UI passes the resolved roots of the listings.
pub fn deletable_under(path: &str, roots: &[String]) -> bool {
    let p = path.trim_end_matches('/');
    roots.iter().any(|r| {
        let r = r.trim_end_matches('/');
        !r.is_empty() && p.len() > r.len() + 1 && p.starts_with(&format!("{r}/"))
    })
}

/// First output line when the path does not exist (anymore)
const GONE: &str = "__PIBAR_GONE__";

/// Delete a file or folder (with its content) on the host, locally or over SSH. Only paths strictly inside one of
/// the session folders (`roots`) go through; a symlink loses only the link, never its target. The UI asks twice
/// before calling this (src/main/deleteDialog.ts).
pub fn delete(host: &HostCfg, path: &str, roots: &[String]) -> Result<(), String> {
    check_delete_path(path)?;
    if !deletable_under(path, roots) {
        return Err(tr(
            format!("Only files and folders inside the session folders can be deleted: {path}"),
            format!("Nur Dateien und Ordner innerhalb der Session-Ordner können gelöscht werden: {path}"),
        ));
    }
    let p = sq(path);
    // -h first: a symlink to a folder must lose only the link, not its target
    let script = format!(
        "if [ -h {p} ]; then rm -f -- {p}; elif [ -d {p} ]; then rm -rf -- {p}; elif [ -e {p} ]; then rm -f -- {p}; else echo {GONE}; fi"
    );
    let out = hostexec::run_shell(host, &script, None)?;
    if out.trim() == GONE {
        return Err(tr("File or folder does not exist (anymore)", "Datei oder Ordner existiert nicht (mehr)"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_listing() {
        let l = parse_listing("~/notes", "/home/u/notes\na.md\nsub/b.md\nempty/\nsub/\n");
        assert_eq!(l.root, "/home/u/notes");
        assert_eq!(l.files, vec!["a.md", "sub/b.md", "empty/", "sub/"]);
        assert!(!l.missing);
    }

    #[test]
    fn parses_git_status() {
        let out = "/repo/docs\na.md\n__PIBAR_GIT__\n\ndocs/\n## main...origin/main [ahead 2, behind 1]\n M docs/a.md\n?? docs/new/\n M src/x.rs\nR  docs/old.md -> docs/b.md\n";
        let l = parse_listing("~/repo/docs", out);
        assert_eq!(l.files, vec!["a.md"]);
        let g = &l.git[0];
        assert_eq!(g.dir, "");
        assert_eq!((g.branch.as_str(), g.upstream.as_deref(), g.ahead, g.behind), ("main", Some("origin/main"), 2, 1));
        let paths: Vec<_> = g.changes.iter().map(|c| (c.code.as_str(), c.path.as_str())).collect();
        assert_eq!(paths, vec![(" M", "a.md"), ("??", "new/"), ("R ", "b.md")]);
    }

    #[test]
    fn parses_branch_lines() {
        assert_eq!(parse_branch("## main"), ("main".into(), None, 0, 0));
        assert_eq!(parse_branch("## No commits yet on main"), ("main".into(), None, 0, 0));
        assert_eq!(parse_branch("## dev...origin/dev [behind 3]"), ("dev".into(), Some("origin/dev".into()), 0, 3));
    }

    #[test]
    fn no_git_part_means_none() {
        assert!(parse_listing("~/x", "/x\na.md\n").git.is_empty());
    }

    #[test]
    fn finds_repositories_in_subfolders() {
        let out = "/home/u\nnotes/a.md\n__PIBAR_GIT__\nprojects/app\n\n## dev...origin/dev [ahead 1]\n M README.md\n__PIBAR_GIT__\nnotes\n\n## main\n";
        let l = parse_listing("~", out);
        assert_eq!(l.files, vec!["notes/a.md"]);
        assert_eq!(l.git.len(), 2);
        assert_eq!((l.git[0].dir.as_str(), l.git[0].ahead), ("projects/app", 1));
        assert_eq!(l.git[0].changes[0].path, "projects/app/README.md");
        assert_eq!(l.git[1].branch, "main");
    }

    #[test]
    fn parses_head_version() {
        let v = parse_head("__PIBAR_HEAD__\n# Title\n\ntext\n");
        assert_eq!(v, HeadVersion { in_git: true, text: Some("# Title\n\ntext\n".into()) });
        assert_eq!(parse_head("__PIBAR_NEW__\n"), HeadVersion { in_git: true, text: None });
        assert_eq!(parse_head("__PIBAR_NOGIT__\n"), HeadVersion { in_git: false, text: None });
    }

    #[test]
    fn parses_dir_listing() {
        let d = parse_dirs("/home/u/proj\n/home/u\nsrc\nDocs\nassets\n").unwrap();
        assert_eq!(d.path, "/home/u/proj");
        assert_eq!(d.home, "/home/u");
        assert_eq!(d.dirs, vec!["assets", "Docs", "src"]);
        assert!(parse_dirs("").is_none());
    }

    #[test]
    fn detects_missing_folder() {
        let l = parse_listing("~/gone", "__PIBAR_MISSING__\n");
        assert!(l.missing);
        assert!(l.files.is_empty());
        assert_eq!(l.root, "");
    }

    #[test]
    fn paths_must_be_absolute_and_plain() {
        for ok in ["/home/u/notes/a.md", "~/notes/Plan.MD", "/a b/ä.ts", "/r/report.html"] {
            assert!(check_path_shape(ok).is_ok(), "{ok}");
        }
        for bad in ["notes/a.md", "/home/u/notes/../.ssh/x", "~/../etc/passwd", "/home/u/a.md\nrm -rf ~"] {
            assert!(check_path_shape(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn delete_paths_never_point_at_a_root() {
        for ok in ["/home/u/notes/a.md", "~/notes/sub", "/home/u/notes/sub/"] {
            assert!(check_delete_path(ok).is_ok(), "{ok}");
        }
        for bad in ["", "/", "~", "~/", "/home/u/./notes", "notes/a.md", "/a/../b", "/a\nb"] {
            assert!(check_delete_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_paths_strictly_inside_a_session_folder_are_deletable() {
        let roots = vec!["/home/u/notes".to_string(), "~/work/".to_string()];
        assert!(deletable_under("/home/u/notes/a.md", &roots));
        assert!(deletable_under("/home/u/notes/sub/", &roots));
        assert!(deletable_under("~/work/a.md", &roots));
        // the roots themselves and look-alike siblings stay
        assert!(!deletable_under("/home/u/notes", &roots));
        assert!(!deletable_under("/home/u/notes/", &roots));
        assert!(!deletable_under("/home/u/notes2/a.md", &roots));
        assert!(!deletable_under("/home/u/a.md", &roots));
        assert!(!deletable_under("/home/u/notes/a.md", &[]));
    }

    #[test]
    fn git_script_keeps_umlauts() {
        assert_eq!(GIT.matches("core.quotePath=false").count(), 2);
        let out = "/repo\n__PIBAR_GIT__\n\n\n## main\n M \"Über uns.md\"\n?? neu/Ärger.md\n";
        let l = parse_listing("~/repo", out);
        let paths: Vec<_> = l.git[0].changes.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, vec!["Über uns.md", "neu/Ärger.md"]);
    }

    #[test]
    fn upload_guards_existing_files() {
        let s = upload_script("/a b/x.pdf", false);
        assert!(s.starts_with("if [ -e '/a b/x.pdf' ]; then echo __PIBAR_EXISTS__; exit 0; fi; "));
        assert!(s.ends_with("cat > '/a b/x.pdf'.pibar-tmp && mv '/a b/x.pdf'.pibar-tmp '/a b/x.pdf'"));
        let o = upload_script("/x.pdf", true);
        assert!(!o.contains(EXISTS));
        assert!(o.starts_with("cat > "));
    }

    #[test]
    fn upload_payload_is_checked() {
        assert_eq!(decode_upload("aGk=").unwrap(), b"hi");
        assert!(decode_upload("!!!").is_err());
        let big = base64::engine::general_purpose::STANDARD.encode(vec![0u8; MAX_PIECE as usize + 1]);
        assert!(decode_upload(&big).is_err());
    }

    fn chunk(offset: u64, total: u64) -> Chunk {
        Chunk { id: "abcdef0123456789".into(), offset, total, abort: false }
    }

    #[test]
    fn chunks_are_checked() {
        assert!(check_chunk(&chunk(0, 10), 10).is_ok());
        assert!(check_chunk(&chunk(0, 125_000_000), 8_000_000).is_ok());
        assert!(check_chunk(&chunk(8, 10), 3).is_err()); // beyond the end
        assert!(check_chunk(&chunk(u64::MAX, 10), 3).is_err());
        assert!(check_chunk(&chunk(0, 10), 0).is_err());
        assert!(check_chunk(&chunk(0, MAX_UPLOAD + 1), 10).is_err());
        assert!(check_chunk(&Chunk { id: "../../etc/x".into(), ..chunk(0, 10) }, 5).is_err());
        assert!(check_chunk(&Chunk { abort: true, ..chunk(0, 10) }, 0).is_ok());
    }

    #[test]
    fn chunks_build_the_file_and_clean_up() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("pibar-chunks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = format!("{}/it's groß.bin", dir.to_string_lossy());
        // (success, "exists" marker)
        let run = |c: &Chunk, len: u64, bytes: &[u8], overwrite: bool| {
            let mut p = std::process::Command::new("sh")
                .arg("-c")
                .arg(chunk_script(&path, c, len, overwrite))
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let _ = p.stdin.take().unwrap().write_all(bytes);
            let out = p.wait_with_output().unwrap();
            (out.status.success(), String::from_utf8_lossy(&out.stdout).trim() == EXISTS)
        };
        let files = || std::fs::read_dir(&dir).unwrap().count();
        assert_eq!(run(&chunk(0, 5), 3, &[0, 159, 10], false), (true, false));
        assert!(!std::path::Path::new(&path).exists()); // only the temp file so far
        assert_eq!(run(&chunk(3, 5), 2, &[255, 0], false), (true, false));
        assert_eq!(std::fs::read(&path).unwrap(), [0, 159, 10, 255, 0]);
        assert_eq!(files(), 1);
        // exists: kept, or replaced with overwrite
        assert_eq!(run(&chunk(0, 5), 3, b"abc", false), (true, true));
        assert_eq!(run(&chunk(0, 4), 3, b"abc", true), (true, false));
        // cut off in the middle, then a piece at the wrong place: error, temp file gone, old file kept
        assert!(!run(&chunk(3, 5), 2, b"d", true).0);
        assert_eq!(files(), 1);
        assert!(!run(&chunk(3, 5), 2, b"de", true).0);
        assert_eq!(std::fs::read(&path).unwrap(), [0, 159, 10, 255, 0]);
        // abort
        assert!(run(&chunk(0, 5), 3, b"abc", true).0);
        assert_eq!(files(), 2);
        assert!(run(&Chunk { abort: true, ..chunk(0, 5) }, 0, b"", true).0);
        assert_eq!(files(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn download_payload_is_checked() {
        assert_eq!(parse_download("aGk=\n").unwrap(), b"hi");
        assert_eq!(parse_download("").unwrap(), b"");
        assert!(parse_download(DL_TOO_LARGE).is_err());
        assert!(parse_download("!!!").is_err());
    }

    #[test]
    fn download_script_quotes_and_guards_size() {
        let s = download_script("/a b/x.pdf");
        assert!(s.contains(&format!("-gt {MAX_DOWNLOAD}")));
        assert!(s.contains(DL_TOO_LARGE));
        assert!(s.ends_with("base64 < '/a b/x.pdf' | tr -d '\\n'"));
    }

    #[test]
    fn download_reads_binary_bytes_through_the_shell() {
        let dir = std::env::temp_dir().join(format!("pibar-download-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = format!("{}/Dokument ä.pdf", dir.to_string_lossy());
        let bytes = vec![0u8, 159, 146, 100]; // binary, not text
        std::fs::write(&path, &bytes).unwrap();
        // the real script through sh, like the host shell runs it (run_shell needs the app binary)
        let out = std::process::Command::new("sh").arg("-c").arg(download_script(&path)).output().unwrap();
        assert!(out.status.success());
        assert_eq!(parse_download(&String::from_utf8_lossy(&out.stdout)).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn upload_writes_bytes_and_keeps_existing_files() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("pibar-upload-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = format!("{}/Dokument ä.pdf", dir.to_string_lossy());
        // the real script through sh with stdin, like the host shell runs it (run_shell needs the app binary)
        let run = |overwrite: bool, bytes: &[u8]| {
            let mut c = std::process::Command::new("sh")
                .arg("-c")
                .arg(upload_script(&path, overwrite))
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let mut stdin = c.stdin.take().unwrap();
            // the "exists" guard exits before reading stdin: a broken pipe is expected then, not a failure
            if let Err(e) = stdin.write_all(bytes) {
                assert_eq!(e.kind(), std::io::ErrorKind::BrokenPipe);
            }
            drop(stdin);
            let out = c.wait_with_output().unwrap();
            assert!(out.status.success());
            String::from_utf8_lossy(&out.stdout).trim() != EXISTS
        };
        let bytes = vec![0u8, 159, 146, 100]; // binary, not text
        assert!(run(false, &bytes));
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(!run(false, b"new")); // exists: kept
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(run(true, b"new")); // overwritten
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn images_are_read_only_and_typed() {
        assert_eq!(image_type("/home/u/Bilder/Foto.JPG"), Ok("image/jpeg"));
        assert_eq!(image_type("~/a.png"), Ok("image/png"));
        assert!(image_type("/home/u/../x.png").is_err());
        assert!(image_type("/home/u/a.svg").is_err());
    }
}
