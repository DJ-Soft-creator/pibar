# 0010 – Personal workspaces and explicit collaboration

Status: accepted  
Date: 2026-12-29

## Context

In 2.4 a regular account could only use chats that an administrator had already created. Enabling the operator shell for everyone would expose operator files, host metadata, SSH credentials and tools. A folder label or a Linux login field is not an access boundary. Users need their own PiBar first, with collaboration as an additional capability.

## Decision

1. Every authenticated account, including an administrator, has its own server-backed workspace, initially empty. Use the immutable authenticated account ID, never a client-supplied owner or a username. Both clients use the same workspace UI and API. No operator data is copied or implicitly migrated. The existing operator area remains separate. Administration and daily use can use different accounts. There is no implicit transfer of existing hosts to a regular user.
2. Folders and projects are virtual containers. Sessions, daily journals, personal marks (pin, colour, reminder, archive), files, preferences and AI instructions are not operator settings. Persist under the server data directory with atomic writes and restricted permissions. Do not send private metadata to other accounts, administrative grant lists, host sync or the model. A private file is not a host path. Explicitly attaching text places a copy in the selected conversation.
3. An owner may share a session or a container and its descendants with an approved contact (a current two-person DM). Direct grants are read, write, edit and manage. Read is view only; write includes participation; edit adds organisation changes; manage may delegate within the owner's approved contacts subject to the same contact constraint. Ownership, permanent deletion and moves remain with the owner. Never allow moving into a shared folder to silently disclose data. Show the implications for existing history and future descendants before a share. A revoked contact must not regain stale grants on reconnection. Private questions and personal todos remain private. Admin role alone does not grant application read access.
4. Workspace session IDs enter the existing protected conversation engine through server-side resolution, not by inserting private rooms in the admin-managed room list. Check membership and rights for every operation, enforce the intersection of member policies and recheck delayed work. Ordinary clients never gain the operator command bridge, terminal, arbitrary MCP endpoints, extension execution, host files or desktop sync credentials. Personal instructions are data, not executable configuration, and must not follow a session into a shared context.
5. Use the restricted Pi SDK worker with per-turn isolation, rehydrating only allowed context. For Linux deployments support an explicitly configured, separately provisioned per-account execution boundary; do not make the webapp root or let a browser choose a process UID. A configured isolated execution mode must fail closed, not silently use the operator's Pi. Without that deployment, isolation is at application level under the service UID, not separate OS users. Shared conversations never load a participant's personal Pi profile.

## Consequences

- Preserve existing DMs, approved contacts, Pushover, rooms, operator sessions and policies. Back up the data directory before changing versions. No account provisioning, production migration, host grants or external notifications are part of installing the code.
- A single trusted server owns plaintext persistence. Server administrators and backups remain a trust boundary. Revocation cannot retract delivered content. The native desktop on an operator OS account is not a kiosk: use a separate OS login or the webapp on shared devices.
- Prefer explicit, bounded personalisation and private file storage over allowing arbitrary executable skills or unrestricted shell access. General-purpose host delegation and migration of legacy operator sessions require separate security and migration decisions.
