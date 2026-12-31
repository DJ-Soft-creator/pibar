# Delegated SSH (PiBar 2.6)

This is a separate trust store, not an import of operator hosts. Leave `PIBAR_DELEGATED_DIR` unset to disable it. Approval of a user request does **not** verify the destination. Independently check the exact address, port, network policy, account, UID and Ed25519 host key out of band. Do not trust an unauthenticated key scan.

## Webapp configuration

Use a trusted service `PATH` containing modern OpenSSH. Set `PIBAR_DELEGATED_DIR` to a canonical absolute directory such as `/etc/pibar/delegated` (ASCII letters, digits, dot, underscore, slash and hyphen only). Protect all ancestors; mount read-only to the non-root webapp. Stop the service before changing files: OpenSSH reopens them by path. Keep backups and staging **outside** this tree.

Create one directory per profile, e.g. `lab1/` (1–64 alphanumerics, `_` or `-`, alphanumeric first). Use root or service ownership, directories 0700 and files 0600, readable by the service; no links or group/other writes. Each file is at most 16 KiB. Example `lab1/profile.json`:

```json
{
  "name": "Lab",
  "address": "lab.example.invalid",
  "port": 2222,
  "login": "pibar_alice",
  "uid": 1800,
  "provision": false
}
```

- Use a plain DNS name or IP, port 1–65535 and dedicated unprivileged login (lowercase letter then up to 31 lowercase letters, digits, `_` or `-`, UID 1000–59999 on Linux, 501–59999 on macOS for existing accounts). No root, service, operator or shared accounts. Verify no sudo, private home and host-side tool isolation. Never share a login or UID on a host.
- `id_ed25519` and `id_ed25519.pub`: fresh dedicated unencrypted OpenSSH Ed25519 pair. Never copy a private key to the target or reuse any operator, host, user or provisioning key. No certificates.
- `known_hosts`: exactly one plain line `[lab.example.invalid]:2222 ssh-ed25519 BASE64` with the verified key. For port 22 use `lab.example.invalid` without brackets or port. No aliases, patterns or additional pins.
- For an existing account, authorize only the normal public key with `restrict,command="/usr/local/libexec/pibar-host"` in a protected authorized-keys file. Install the trusted host helper and its Pi configuration separately. Require public-key authentication, prohibit password/empty logins, forwarding, PTYs and user RC files; protect helper code and SSH policy from users.
- Only on trusted managed Linux hosts, `provision: true` requires a fresh separate `provision_key` (same private format, optional matching `.pub`). Restrict its public key to login `pibar_provision` with a forced `/usr/local/libexec/pibar-provision` helper via a narrowly scoped privileged wrapper; no interactive shell or general sudo. Configure the helper's exact login (`pibar_` plus a lowercase letter and up to 23 lowercase letters/digits/underscores), UID and normal public-key allowlist first. Review the admin plan before explicit apply. Test the normal login before assignment.

One invalid profile, duplicate client key, conflicting account or more than 256 profiles disables discovery. Each operation rereads the store. Changes to profile JSON, pin or key material invalidate the fingerprint; revoke, independently reverify and rebind after rotation.

## Normal Pi host sessions in the webapp

Use a dedicated SSH login with a UID of at least 1000. Under **More → Users → Host requests**, an admin can explicitly **Enable Pi sessions** for a new or previously approved request with SSH credentials. No separate profile is needed for that path. Alternatively, install a separately verified profile with `"native": true` and `"provision": false`. Existing host IDs and worker-only approvals do **not** confer native access automatically.

On the target, use an isolated non-admin account (preferably in a dedicated VM/container) with Bash and Pi configured. Authorize the profile's key with `restrict` but **without** the worker's forced command for this native account. Do not give the login sudo, shared homes, access to operator keys, Docker sockets, or network access it should not have. Native Pi tools can execute with all privileges of that account; a read-only Files switch would not sandbox Pi. The service verifies the pinned host key and the expected OS login/UID, and tests that Pi is available before assignment. Operator SSH keys are never used as a fallback.

For the profile route, open **More → Users → Personal host access**, select the account and the profile marked **Native host sessions**, and assign it explicitly. Reopen or reload the webapp as that user. The normal host appears in **Sessions** and **Files**. Revoking the grant removes API and live-event access and closes the service's SSH connections. It cannot undo completed changes or stop arbitrary jobs that have detached on the host. For emergency revocation also disable the key/login on the target.

## Wire contract

Each SSH invocation sends one JSON object then EOF. All include `login`, `uid`, `action`. `test` returns `{ok:true}`; `answer` adds `turn: HostTurn` and returns `{answer:string}`; `files` adds the server-generated `grantId` and `file: FileAction` and returns `FileResult` (see `webapp/src/server/delegationTypes.ts`). Only `plan` and `apply` use the provisioning identity; they add `publicKey` (normal public key without comment) and return `{plan:string}`. Emit only JSON on stdout. Transport limit 16 MiB per stream; connect timeout 10 s, total 60 s (answer 300 s). Cancellation kills local SSH, not necessarily remote work: inspect host state before retrying an interrupted apply. No fallback or forwarding of stderr.
