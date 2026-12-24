// Pi process commands with the Tauri names (lib.rs: pi_open, pi_send, pi_reply, pi_stderr, pi_close). Commands with a
// handle check that the user may use the host the process runs on. pi_open joins a session that already runs in the
// webapp instead of starting it twice (see host/pi.ts); a session another Pi holds (desktop app, lock file on the
// host, host/lock.ts) fails with "session-locked:…" (409) unless `force: true` takes it over.
import { argOptBool, argOptString, argOptStringArray, argString, CommandError, type CommandContext, type CommandRegistry } from "../commands.js";
import { canUseHost } from "../helpers.js";
import type { PiManager } from "../host/pi.js";
import { watchSession } from "../host/watch.js";
import type { LlmGate } from "../llmGate.js";
import { isSessionFile } from "../host/sessions.js";
import { isRecord } from "../validation.js";

function handleOf(ctx: CommandContext, pi: PiManager, args: Record<string, unknown>): number {
  const handle = args.handle;
  if (typeof handle !== "number" || !Number.isInteger(handle)) throw new CommandError(400, "handle must be a number");
  const info = pi.info(handle);
  // an unknown handle and one of a foreign host look the same
  if (!info || !canUseHost(ctx.user, info.hostId)) throw new CommandError(404, "Pi process not found");
  return handle;
}

export function registerPiCommands(registry: CommandRegistry, pi: PiManager, gate?: LlmGate) {
  registry.register("pi_open", {
    host: true,
    run: async (ctx, args) => {
      const cwd = argOptString(args, "cwd", "~") || "~";
      const sessionPath = argOptString(args, "sessionPath") || null;
      if (sessionPath && !isSessionFile(sessionPath)) throw new CommandError(400, `Not a Pi session file: ${sessionPath}`);
      const opened = await pi.openChecked(ctx.host, cwd, {
        sessionPath,
        tools: argOptStringArray(args, "tools"),
        appendPrompt: argOptString(args, "appendPrompt") || null,
        systemPrompt: argOptString(args, "systemPrompt") || null,
        force: argOptBool(args, "force", false),
      });
      return opened.handle;
    },
  });
  /** Webapp only: like pi_open, but also says whether a running process was joined and how far its events are */
  registry.register("pi_attach", {
    host: true,
    run: async (ctx, args) => {
      const cwd = argOptString(args, "cwd", "~") || "~";
      const sessionPath = argOptString(args, "sessionPath") || null;
      if (sessionPath && !isSessionFile(sessionPath)) throw new CommandError(400, `Not a Pi session file: ${sessionPath}`);
      // tools (plan mode, a subagent's allowlist) and an agent's system prompt only count when Pi starts;
      // the session lock refuses a session another live Pi holds unless `force` takes it over
      const { handle, joined } = await pi.openChecked(ctx.host, cwd, {
        sessionPath,
        tools: argOptStringArray(args, "tools"),
        appendPrompt: argOptString(args, "appendPrompt") || null,
        systemPrompt: argOptString(args, "systemPrompt") || null,
        force: argOptBool(args, "force", false),
      });
      const info = pi.info(handle);
      const seq = pi.replay(handle, Number.MAX_SAFE_INTEGER).seq;
      // `queue`: a message that still waits (its notice came before this page joined)
      return { handle, joined, streaming: info?.streaming ?? false, seq, queue: gate?.waitingNotice(handle) ?? null };
    },
  });
  /** Webapp only: the Pi processes running on the user's hosts (session list marks, "working" badges) */
  registry.register("pi_list", {
    run: (ctx) => pi.list().filter((p) => canUseHost(ctx.user, p.hostId)),
  });
  registry.register("pi_send", {
    run: async (ctx, args) => {
      const handle = handleOf(ctx, pi, args);
      if (!isRecord(args.cmd) || typeof args.cmd.type !== "string") throw new CommandError(400, "cmd must be a Pi command");
      // "queue message": the prompt waits for the other sessions that work or wait right now (webapp only)
      const { pibarAfter, ...cmd } = args.cmd;
      const own = pi.info(handle);
      const others = pi
        .list()
        .filter((p) => p.handle !== handle && canUseHost(ctx.user, p.hostId))
        .filter((p) => !(p.hostId === own?.hostId && p.sessionPath && p.sessionPath === own.sessionPath))
        .filter((p) => (p.alive && p.streaming) || gate?.waiting(p.handle));
      // a prompt that starts a turn waits for a free slot of its provider (llmGate.ts)
      return gate ? gate.send(handle, ctx.user.id, cmd, pibarAfter === true ? others.map((p) => p.handle) : []) : pi.send(handle, cmd);
    },
  });
  /** What the LLM limits are busy with now: per provider the limit, running and waiting prompts (admins) */
  registry.register("llm_status", {
    admin: true,
    run: () => gate?.status() ?? [],
  });
  registry.register("pi_reply", {
    run: (ctx, args) => {
      const handle = handleOf(ctx, pi, args);
      if (!isRecord(args.msg)) throw new CommandError(400, "msg must be an object");
      pi.reply(handle, args.msg);
      return null;
    },
  });
  /** What happened to an open session on the host since the last look (host/watch.ts, src/shared/sessionSync.ts) */
  registry.register("session_watch", {
    host: true,
    run: (ctx, args) => {
      const path = argString(args, "path");
      if (!isSessionFile(path)) throw new CommandError(400, `Not a Pi session file: ${path}`);
      return watchSession(ctx.exec, ctx.host, pi, path);
    },
  });
  registry.register("pi_stderr", {
    run: (ctx, args) => pi.stderr(handleOf(ctx, pi, args)),
  });
  registry.register("pi_close", {
    run: (ctx, args) => {
      pi.close(handleOf(ctx, pi, args));
      return null;
    },
  });
}
