//! The subsession extension for Pi: its bundled source and the installation on a host (local or SSH).
//! PiBar writes it to ~/.pi/agent/extensions/pibar-subsession.ts; Pi loads it on the next start of a session and
//! then offers the tool "subsession" (next to Pi's own "subagent" tool) and the command /subsession-parallel. Every
//! run of the tool is a session of its own whose header names its parent (`pibarParent`, read by sessions.rs), so it
//! appears under the calling session and can be opened like any other.

use crate::config::HostCfg;
use crate::hostexec;

/// Source of the extension, written to the host unchanged.
pub const EXTENSION: &str = include_str!("../extensions/pibar-subsession.ts");

/// Shell script that writes the extension (its content arrives on stdin) into Pi's extensions folder.
pub fn install_script() -> String {
    "mkdir -p \"$HOME/.pi/agent/extensions\" && cat > \"$HOME/.pi/agent/extensions/pibar-subsession.ts\"".into()
}

/// Install (or update) the extension on the host. Pi picks it up on the next start of a session.
pub fn install(h: &HostCfg) -> Result<(), String> {
    hostexec::run_shell(h, &install_script(), Some(EXTENSION.as_bytes())).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn script_writes_into_the_extensions_folder() {
        let s = install_script();
        assert!(s.contains("mkdir -p \"$HOME/.pi/agent/extensions\""));
        assert!(s.contains("cat > \"$HOME/.pi/agent/extensions/pibar-subsession.ts\""));
    }

    #[test]
    fn extension_registers_tool_command_and_parent_link() {
        assert!(EXTENSION.contains("name: \"subsession\""));
        assert!(EXTENSION.contains("registerCommand(\"subsession-parallel\""));
        assert!(EXTENSION.contains("registerFlag(\"subsession-parallel\""));
        assert!(EXTENSION.contains("pibarParent"));
        // every task can choose its model and thinking level
        assert!(EXTENSION.contains("cleanModel(input.model)"));
        assert!(EXTENSION.contains("cleanThinking(input.thinking)"));
        // a model name Pi does not know must not fall back to Pi's default silently
        assert!(EXTENSION.contains("resolveModelName(wanted, parent.models)"));
        // the lock file name must match bg::hash (same FNV-1a 64 as src-tauri/src/bg.rs)
        assert!(EXTENSION.contains("0xcbf29ce484222325n"));
        assert!(EXTENSION.contains("0x100000001b3n"));
    }
}
