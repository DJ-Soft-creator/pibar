# Optional private AI runner (native Linux / systemd)

**Deutsch:** Die normale Webapp trennt Konten in der Anwendung. Nur diese zusätzliche, manuelle Einrichtung führt die KI einer ungeteilten persönlichen Session unter einer eigenen Linux-UID aus. Bei aktivierter Option gibt es bei Zuordnungsfehlern keinen Rückfall. Geteilte Sessions, Gruppen und DMs verwenden weiter den eingeschränkten gemeinsamen Worker. Der Webserver selbst bleibt vertrauenswürdig und hat Zugriff auf gespeicherte Inhalte. Die Option erstellt keine Benutzer und ist keine Docker-Standardkonfiguration.

**2.6:** This document applies to 2.5 only. See [host assignments](DELEGATION.md) instead.

## Boundary

With PIBAR_WORKSPACE_RUNNER unset, no system service is required. When set, **all** unshared personal AI turns require a matching static pin, matching admin mapping and matching systemd worker identity. An empty JSON array blocks them all. Invalid configuration stops startup; missing pins, missing sockets or failures return an error, never a fallback. Only generated text and the clock tool are supported by this worker; no lookup, MCP, extensions or persistent OS home. Shared sessions, DMs and groups always use the common protected worker. Transcription, storage and permission checks still run in the Webapp. The Webapp and deployment operator are trusted; this is not protection against a compromised server. Access revocation prevents committing late replies, not processing already submitted input.

## Setup checklist (examples, not an installer)

1. Use a dedicated **non-root** Webapp service account (example: pibar-web) with no sudo rights. Use one locked, non-interactive Linux account per workspace. Review [provisioning](../scripts/provision-local-user.sh); e.g. its dry run is `bash scripts/provision-local-user.sh pibar_example 1800`. Never reuse UIDs. No other workloads under those accounts. Record the actual login and UID in PiBar's user permissions.
2. Install Node 22+, a trusted pinned Pi SDK with its dependencies outside any home directory, [worker.mjs](../scripts/workspace-runner/worker.mjs) and [roomWorker.mjs](../webapp/src/server/roomWorker.mjs) side by side under /opt/pibar-runner. Keep binaries, code, dependencies, ancestors and units root-owned and non-writable by both service and mapped users. Do not copy secrets. The runner must not have read access to DATA_DIR, SSH keys, Webapp configuration or unrelated credentials. Restrict outbound access to the intended model service with deployment-level network controls.
3. For each login copy the [socket](../scripts/workspace-runner/pibar-example.socket) and [service](../scripts/workspace-runner/pibar-example@.service) examples as a uniquely named matching pair. Replace example names, fixed User/Group, SocketUser, paths, SDK, model endpoint and Dev model. Only the socket unit is enabled. Accept=yes starts a fresh service instance per connection. Never derive User from socket parameters. Keep /run/pibar-workspace root-owned, 0755, and each socket owned by the web UID, 0600. Validate adapted units with systemd-analyze verify and your service manager before use.
4. In the native Webapp service environment, pin immutable IDs from the store (not usernames), for example:

   ```text
   PIBAR_WORKSPACE_RUNNER=[{"userId":"REPLACE-WITH-ACCOUNT-ID","login":"pibar_example","uid":1800}]
   ```

   Keep these bindings outside the mutable Webapp data directory. Each ID, login and UID must be unique. Configure the normal protected runtime separately for shared conversations. The supplied Docker deployment is not wired for this mode; do not mount a host service manager or grant privileges to a container.
5. Test on a staging host: verify process UID and fresh temporary HOME, model response, rejection with stopped socket and mismatched mapping, no fallback, and unchanged shared chat behaviour. Repeat after any account, permission, endpoint or package change. Disable the socket and remove the pin before retiring any account. To revert to application-level isolation explicitly unset the variable and restart the Webapp.
