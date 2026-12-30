# Optional delegated Linux provisioning (2.6.0)

Disabled unless explicitly installed and separately authorized. See [ADR 0011](adr/0011-delegated-hosts.md). Only use a trusted managed host after independently verifying the destination, pinned host key and account assignment. A proposal or approval is **not** provisioning authority. Existing logins use the separate binding workflow.

## Host prerequisites

- Use a dedicated Linux host with local authoritative account databases, shadow-utils, GNU getent/id, OpenSSH and `/usr/bin/node` (Node 22.18+ with `import.meta.main` and extensionless ESM detection). Reserve unused login, UID (1000–59999), private group and home; check for stale UID-owned resources, group memberships, access rules and privileged grants first. No concurrent account administration or automatic privilege grants.
- Install `scripts/delegated-host/provision.mjs` as root-owned executable `/usr/local/libexec/pibar-provision` and the isolated worker as `/usr/local/libexec/pibar-host`. Use real, root-controlled parent directories, including `/home`; no writable ancestors, symlinks or inherited ACL grants.
- Expose **only** the fixed provisioning executable, without arguments, via a separately authenticated forced-command gateway to a root-owned system service running as root. Use an independent pinned admin provisioning credential, not an operator or worker key. No shell, PTY, forwarding, user environment, user rc, original-command interpolation, sudoers changes or general root login. Start with a clean environment (including no Node options/preloads), serialize invocations, enforce time and input limits, and route stderr exclusively to the protected system journal. Record admin identity and outcome at the gateway; never log payloads.
- Configure sshd **before** enabling provisioning. Use a dedicated listener or equivalent isolation, with these restrictions and no alternate keys, certificate authorities, trusted principals or other login routes for these accounts:

```text
Match User pibar_provision
    AuthenticationMethods publickey
    AuthorizedKeysFile /etc/pibar-provision/gateway.pub
    AuthorizedKeysCommand none
    ForceCommand /usr/local/libexec/pibar-gateway
    DisableForwarding yes
    PermitTTY no
    PermitUserRC no
Match User pibar_*,!pibar_provision
    AuthenticationMethods publickey
    AuthorizedKeysFile /etc/pibar-provision/keys/%u
    AuthorizedKeysCommand none
    ForceCommand /usr/local/libexec/pibar-host
    DisableForwarding yes
    PermitTTY no
    PermitUserRC no
```

Set `PermitUserEnvironment no` globally and keep client environment imports disabled. Verify the effective configuration and PAM policy: locked passwords (`!`) must still permit restricted public-key authentication. `/bin/sh` is needed by sshd to launch the fixed command, never as an interactive endpoint. The worker must ignore `SSH_ORIGINAL_COMMAND` and enforce its own OS/tool isolation. The root-owned `restrict,command=...` key lives outside the writable home; never fall back to `~/.ssh/authorized_keys`.

### Dedicated gateway (example, not installed by PiBar)

Create a separate unprivileged, locked pibar_provision login with no sudo rights. It must not be a Pi workspace login. Install [gateway.mjs](../scripts/delegated-host/gateway.mjs) as root-owned /usr/local/libexec/pibar-gateway (0755). Install only the independent provisioning public key in /etc/pibar-provision/gateway.pub with restrict and a forced gateway command. Keep it root-owned and readable by the gateway login. A gateway key can request **any** locally allowlisted account on this host. Do not mix trust domains or let users control that login. Disable all other login paths. Verify the effective Match configuration, in particular the exclusion of pibar_provision from the workspace rule, before enabling SSH.

Review and install the [socket](../scripts/delegated-host/pibar-provision.socket) and [service](../scripts/delegated-host/pibar-provision@.service) examples as a matching pair under /etc/systemd/system. Enable only the socket on the managed host. One request at a time: the gateway forwards a single compact JSON line to the local socket, the service validates it independently and journals the result. Test with plan only first. An interrupted apply may already have modified the host: inspect manually, never auto-retry.

## Local approval and operation

Create root-owned `/etc/pibar-provision` and `keys/` beneath it (0755), and `/etc/pibar-provision/allow.json` (0600). Example schema only; replace the placeholder with the independently verified dedicated **public** key, canonical Ed25519 without comment:

```json
[{ "login": "pibar_sample", "uid": 42100, "publicKey": "ssh-ed25519 <base64>" }]
```

Send one JSON object then EOF (4096 bytes maximum): exactly one approved row plus `"action":"plan"`. Show the returned `{"plan":"..."}` including key fingerprint to the administrator. Only after explicit confirmation send the identical tuple with `"action":"apply"`. The caller enforces confirmation; the helper rechecks local approval and availability and returns the same plan on success. Failure exits nonzero. `test`, `answer` and `files` belong exclusively to the unprivileged worker.

Apply creates a fresh locked account, private group, 0700 home and directories, `~/pibar-files`, empty `~/.pi/agent/settings.json` (0600), then publishes the restricted key. No skeleton files, private keys, provider credentials or sudo access. Remove local approval after use; that does not revoke installed access. On error inspect the journal and host manually: partial creation is possible, with no automatic rollback, adoption or overwrite. To revoke, disable the grant, remove the root-managed key and terminate active sessions separately.
