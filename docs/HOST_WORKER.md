# Delegated SSH worker (2.6.0)

Use a dedicated **non-admin** login per binding on a verified host. Check the destination, pinned SSH host key, login and numeric UID independently ([ADR 0011](adr/0011-delegated-hosts.md)). The worker requires UID ≥1000 on Linux or ≥501 on macOS. No shared accounts, sudo, other writers, login scripts, credentials or user-installed plugins. Use a private, login-owned home (0700), real directories without inherited ACL grants, and trusted ancestors. Apply host quotas and process limits.

## Install on the target

1. Install a trusted Node 22.18+ supporting extensionless ESM and `import.meta.main`. As administrator copy `scripts/delegated-host/host.mjs` to `/usr/local/libexec/pibar-host` (0755, regular file) and matching `webapp/src/server/roomWorker.mjs` to `/usr/local/libexec/roomWorker.mjs` (0644). Adjust the installed shebang to the absolute trusted Node binary if not `/usr/bin/node`. Keep both files, SDK, dependencies and installation directories root-controlled, outside user homes.
2. Install root-owned `/etc/pibar-host.json` (0644, no secrets), for example:

   ```json
   { "sdk": "/opt/pi/dist/index.js", "baseUrl": "http://127.0.0.1:8080/v1", "dev": "code3-vt" }
   ```

   Point `sdk` to the compatible Pi SDK entry point. Match the server's dev model; only that and `code-vt` are accepted. Restrict model egress to the trusted inference service. Only `clock` is permitted; omit lookup and all other tools.

3. Follow the [SSH restrictions](HOST_PROVISION.md) for the exact target login. Allow only the dedicated public key in a root-managed file with `restrict,command="/usr/local/libexec/pibar-host"`. Force that command without arguments, shell access, forwarding, PTY, user rc, alternate keys or client environment imports (especially Node options). Never transfer private keys. Test the binding before assignment. Revoke the grant, remove the key and stop outstanding processes before retiring a login.

## Contract

One UTF-8 JSON object on stdin through EOF (≤4 MiB), one JSON result, nonzero exit on failure. All requests carry `login`, numeric `uid` and `action`:

- `test` → `{"ok":true}` verifies the OS binding, not model connectivity.
- `answer` with `turn: HostTurn` → `{"answer":"…"}`. Persistent login-owned `~/.pi/pibar-rooms/<roomId>` working directory, fresh temporary HOME and agent config under `~/.pi` per turn. PiBar owns sessions and supplies approved text history; no local replay or file tools.
- `files` with `grantId` and `file: FileAction` → `FileResult` ([types](../webapp/src/server/delegationTypes.ts)). Flat private `~/pibar-files/<grantId>` (0700), regular private files only, 256-entry scan, 2 MiB per file, canonical base64, exclusive uploads. Never use as a code or configuration directory.

`plan` and `apply` with `publicKey` → `{"plan":"…"}` belong **only** to the [separate Linux provisioner](HOST_PROVISION.md); the login worker rejects both.
