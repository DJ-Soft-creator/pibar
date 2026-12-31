import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Grant, Profile } from "./delegationTypes.js";
import type { HostRequest } from "./roomTypes.js";
import { userProfile, type userHostRuntime } from "./userHosts.js";
import type { HostTarget, ShellRunner } from "./host/hostexec.js";
import type { HostRecord } from "./hosts.js";
import type { Store, UserRecord } from "./store.js";

import { isNativeHost, NATIVE_HOST_PREFIX } from "./nativeHostId.js";

// Explicit policy: future operator commands are NOT available to delegated accounts by default.
const nativeCommands = new Set([
  "ping", "test_host", "list_sessions", "delete_sessions", "copy_session", "session_outlines",
  "search_sessions", "read_session_file", "session_touches", "list_models", "list_agents",
  "agent_prompt_file", "project_prompt_file", "pi_open", "pi_attach", "pi_list", "pi_send",
  "pi_reply", "pi_stderr", "pi_close", "session_watch", "bg_start", "bg_follow", "bg_running", "bg_stop",
  "list_files", "read_file", "read_image", "read_file_head", "write_file", "create_file", "upload_file",
  "download_file", "list_dirs", "create_dir", "delete_path", "git_log", "git_commit", "git_diff",
  "git_create_commit", "snapshot_take", "rewind_preview", "rewind_restore", "rewind_undo",
  "diagnose", "subsession_install", "temp_install",
  "meta_get", "meta_set_session", "meta_save_group", "meta_delete_group", "meta_save_project",
  "meta_delete_project", "meta_save_folder", "meta_delete_folder", "meta_save_places", "app_config_get",
]);
export const isNativeCommand = (name: string) => nativeCommands.has(name);

interface NativeRuntime {
  profiles(): Profile[];
  spawnNative(profile: Profile, script: string): ChildProcessWithoutNullStreams;
}

/** A grant is a separate, pinned SSH identity. It never falls back to operator credentials or old hostIds. */
export class NativeHosts {
  constructor(
    private readonly store: Store,
    private readonly runtime: NativeRuntime,
    private readonly requested?: Pick<ReturnType<typeof userHostRuntime>, "spawnNative">,
  ) {}

  private bindings(userId?: string) {
    const grants = this.store.grants.active(userId).filter((g) => this.store.users.has(g.userId));
    const profiles = grants.some((g) => !g.requestId && g.files === "write") ? this.runtime.profiles().filter((p) => p.native) : [];
    return grants.flatMap<{ id: string; grant: Grant; profile: Profile; request?: HostRequest }>((grant) => {
      const id = NATIVE_HOST_PREFIX + grant.id;
      if (grant.requestId) {
        const request = this.store.hostRequests.byId(grant.requestId);
        if (!this.requested || !request?.native || request.status !== "approved" || request.userId !== grant.userId) return [];
        const profile = userProfile(request);
        return profile?.id === grant.profile && profile.fingerprint === grant.fingerprint ? [{ id, grant, profile, request }] : [];
      }
      if (grant.files !== "write") return [];
      const profile = profiles.find((p) => p.id === grant.profile && p.fingerprint === grant.fingerprint);
      return profile ? [{ id, grant, profile }] : [];
    });
  }

  list(user: UserRecord): HostRecord[] {
    return this.bindings(user.id).map(({ id, profile: p }) => ({
      id, name: p.name, sshTarget: "", sshUser: "", sshPort: null, piCommand: "", defaultDir: "", colorProfile: "",
    }));
  }

  canUse(user: UserRecord, id: string) {
    return isNativeHost(id) && this.bindings(user.id).some((b) => b.id === id);
  }

  target(id: string): HostTarget | null {
    const binding = isNativeHost(id) ? this.bindings().find((b) => b.id === id) : undefined;
    if (!binding) return null;
    return { id, name: binding.profile.name, sshTarget: "", sshUser: "", sshPort: null, piCommand: "" };
  }

  runner(operator: ShellRunner): ShellRunner {
    const jobs = new Map<string, Set<ChildProcessWithoutNullStreams>>();
    const invalidate = () => {
      if (!jobs.size) return;
      const active = new Set(this.bindings().map((b) => b.id));
      for (const [id, children] of jobs) {
        if (active.has(id)) continue;
        for (const child of children) child.kill("SIGKILL");
        jobs.delete(id);
      }
    };
    this.store.grants.onChange(invalidate);
    this.store.onAuthChange(invalidate);
    return {
      spawnShell: (host, script) => {
        if (!isNativeHost(host.id)) return operator.spawnShell(host, script);
        const binding = this.bindings().find((b) => b.id === host.id);
        if (!binding) throw Error("No access to this host");
        const children = jobs.get(host.id) ?? new Set<ChildProcessWithoutNullStreams>();
        if (children.size >= 24) throw Error("Too many active connections to this host");
        const child = binding.request
          ? this.requested!.spawnNative(binding.request, script)
          : this.runtime.spawnNative(binding.profile, script);
        jobs.set(host.id, children);
        children.add(child);
        child.once("close", () => {
          children.delete(child);
          if (!children.size && jobs.get(host.id) === children) jobs.delete(host.id);
        });
        return child;
      },
    };
  }
}
