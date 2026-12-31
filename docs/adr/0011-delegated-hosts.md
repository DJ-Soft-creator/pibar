# 0011 – Host-backed personal Pi sessions and delegated logins

Status: accepted  
Date: 2026-12-30

## Context

ADR 0010 separated personal organisation from operator access. It did not give users a Pi installation on an assigned machine. A HostRecord currently identifies an operator login, not just a machine. In particular the operator SSH runner may use shared SSH config, keys and multiplexed connections. Re-enabling legacy hostIds would make these privileges available to the wrong users.

## Decision for 2.6

1. Administrators may bind a pre-existing, dedicated unprivileged login or provision a new Linux login, private home, SSH public key and baseline Pi configuration. Provisioning is a separate, explicit, audited administrator operation on a trusted managed host. Show a plan before applying. Never run provisioning against an unverified submission, reuse an existing UID automatically, distribute a private key to the target, or grant sudo. For non-Linux hosts use existing logins. The locked nologin accounts in ADR 0010 are not SSH accounts.
2. A user may submit a dedicated login, its UID, an independently verified Ed25519 host key and a password or unencrypted private SSH key. Submission is inert. Admin approval authorizes a connection to the exact pinned identity; only a successful test through the preinstalled restricted worker activates the requester's grant. No operator credentials, SSH agent, default identity paths, forwarding or unrestricted remote commands. Secrets are encrypted in the service store, never returned via the API, and deleted from the active store when access is removed. An endpoint-only legacy request remains eligible for the separate static-profile flow.
3. Personal sessions and journals must run on an assigned Pi host. Keep the personal tree and settings. Without an active grant offer host requests, status, DMs and groups, not new personal sessions or a service-UID fallback. Existing 2.5 conversations remain readable under existing ACLs, with explicit migration to a chosen grant before continuing. Never silently copy private text to another host or silently switch a session to a different login. Admin operator sessions stay separate.

## Enforcement and rollout

- Separate machine, credential profile and revocable grant. Resolve (authenticated immutable user ID, grant ID) to an approved endpoint, dedicated login, pinned host key, independent server-owned key reference and capabilities. Never accept SSH arguments, key paths, executable commands or owner IDs from the user. No implicit grant from legacy metadata, Linux profile mapping, contacts or admin room membership.
- Partition Pi handles, caches, event subscriptions, session paths, files and jobs by grant and generation. No shared SSH control sockets. Authorize every operation and delayed result. Revoke active processes and subscriptions on removal, user deletion or change of identity. A working directory is not a security boundary: use host-side OS isolation and enforce restrictions on tools as well as direct commands.
- Sharing a session is not sharing a shell, Pi configuration, key or home. Retain the protected collaboration boundary for shared conversations. No collaborator may invoke the owner's unrestricted tools.
- Roll out inert requests first, then verified bindings/provisioning and isolated execution, then switch personal sessions and both clients together. Do not disable 2.5 functionality before a tested replacement exists. Test same-machine/different-user separation, stale handles, revocation, unverified hosts, no-host behaviour and legacy access before release.
