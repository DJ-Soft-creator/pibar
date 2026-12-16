//! What happened to an open session on the host since the last look: size of its file, number of messages in it, whether
//! a run in the background works on it, and whether another live Pi (the webapp) holds its lock. The UI asks every few
//! seconds for the session on screen and then decides what to do (src/shared/sessionSync.ts). Same script as the
//! webapp's webapp/src/server/host/watch.ts.

use crate::config::HostCfg;
use crate::hostexec::{self, sq};
use crate::i18n::tr;
use crate::{bg, lock, sessions};
use serde::Serialize;

const MARK: &str = "PIBAR-WATCH";

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionWatch {
    /// Bytes of the session file
    pub size: u64,
    /// Messages in the file, of all branches
    pub messages: u64,
    /// A run in the background works on it
    pub background: bool,
    /// Another live Pi holds the session: "webapp", "desktop" or "subsession"; empty = free or held by this app
    pub holder: String,
    /// Since when (unix seconds), 0 = unknown
    pub since: u64,
}

/// Prints "MARK <bytes> <messages>", then yes/no (run in the background), then the holder of a live lock
fn script(host: &HostCfg, session: &str) -> String {
    format!(
        "s={}; n=0; c=0; if [ -f \"$s\" ]; then n=$(wc -c < \"$s\"); c=$(grep -cF '\"type\":\"message\"' \"$s\"); fi; \
         echo {MARK} $n $c; {}; {}",
        sq(session),
        bg::running_script(host, session),
        lock::check_script(session)
    )
}

/// The output of [`script`]; a lock of `owner` itself does not count
fn parse(out: &str, owner: &str) -> Option<SessionWatch> {
    let mut lines = out.lines().map(str::trim).skip_while(|l| !l.starts_with(MARK));
    let mut head = lines.next()?.split_whitespace().skip(1);
    let size = head.next()?.parse().ok()?;
    let messages = head.next()?.parse().ok()?;
    let background = lines.next() == Some("yes");
    let holder = lines.next().and_then(lock::parse).filter(|h| h.owner != owner);
    let since = holder.as_ref().map_or(0, |h| h.since);
    Some(SessionWatch { size, messages, background, holder: holder.map(|h| h.kind).unwrap_or_default(), since })
}

pub fn look(host: &HostCfg, session: &str) -> Result<SessionWatch, String> {
    if !sessions::is_session_file(session) {
        return Err(tr(format!("Not a Pi session file: {session}"), format!("Keine Pi-Session-Datei: {session}")));
    }
    let out = hostexec::run_shell(host, &script(host, session), None)?;
    parse(&out, lock::owner()).ok_or_else(|| tr("No answer about the session file", "Keine Antwort zur Session-Datei"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_answer_behind_a_login_banner() {
        let w = parse("welcome\nPIBAR-WATCH 1200 7\nno\nwebapp:ab 42 1700000000\n", "desktop:1").unwrap();
        assert_eq!(
            w,
            SessionWatch { size: 1200, messages: 7, background: false, holder: "webapp".into(), since: 1700000000 }
        );
        assert!(parse("PIBAR-WATCH 1 0\nyes\n", "desktop:1").unwrap().background);
        assert_eq!(parse("bash: error\n", "desktop:1"), None);
    }

    #[test]
    fn the_own_lock_does_not_count() {
        let w = parse("PIBAR-WATCH 1 0\nno\ndesktop:1 42 1700000000\n", "desktop:1").unwrap();
        assert_eq!((w.holder.as_str(), w.since), ("", 0));
    }
}
