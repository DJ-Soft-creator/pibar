// Express app factory: health, auth, user management (admin), hosts with SSH data (admin), the command router
// (/api/cmd/<name>, see commands.ts), API tokens and the desktop sync (routes/tokens.ts), static client + SPA
// fallback.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import { validateSettings, type AppConfigStore } from "./appConfig.js";
import { commandRouter, type CommandDeps } from "./commands.js";
import { canUseHost, createStoreUserHelpers, isSameOrigin, SESSION_COOKIE, tokenFromRequest } from "./helpers.js";
import { createToken, createUser, hashPassword, verifyPassword } from "./auth.js";
import { createLoginRateLimiter } from "./rateLimit.js";
import type { Notify } from "./pushover.js";
import { roomRoutes, roomRuntime, type RoomRuntime } from "./rooms.js";
import { fileRoutes, uploadJson } from "./routes/files.js";
import { TOKEN_TTL_MS, type Store, type UserRecord } from "./store.js";
import { validateHostInput, type HostRecord } from "./hosts.js";
import { isNativeCommand, type NativeHosts } from "./nativeHosts.js";
import { isNativeHost } from "./nativeHostId.js";
import { tokenRoutes, type TokenRouteDeps } from "./routes/tokens.js";
import type { PublicUser } from "./types.js";
import { isRecord, isRole, isString } from "./validation.js";

declare module "express-serve-static-core" {
  interface Request {
    authUser?: UserRecord;
    authToken?: string;
  }
}

export interface AppOptions {
  /** Absolute path of the static client directory (the Vite build, webapp/dist/client). */
  clientDir: string;
  rooms?: RoomRuntime;
  nativeHosts?: NativeHosts;
  notify?: Notify;
  /** Secure flag of the session cookie: auto = when the request came over HTTPS (also behind the proxy) */
  cookieSecure?: "auto" | "always" | "never";
  /** Shared settings (presets, quick actions, colour profiles, voice); without it /api/app-config answers 404 */
  appConfig?: AppConfigStore;
  /** Command router (/api/cmd/<name>); without it the route answers 404 for every command */
  commands?: Omit<CommandDeps, "store" | "requireAuth">;
  /** Desktop sign-in, API tokens and the desktop sync (/api/desktop/*, /api/me/tokens*, /api/tokens*, /api/sync/meta);
   * without it those routes answer 404 */
  sync?: Omit<TokenRouteDeps, "store" | "requireAuth" | "requireAdmin">;
}

function publicUser(u: UserRecord): PublicUser {
  return { id: u.id, username: u.username, role: u.role, hostIds: [...u.hostIds] };
}

/**
 * Host list of a user request: `hostIds` (array of strings) or the older `host` (one id, "" = none).
 * undefined = not given; null = invalid.
 */
function parseHostIds(body: Record<string, unknown>): string[] | undefined | null {
  if (body.hostIds !== undefined) {
    if (!Array.isArray(body.hostIds) || !body.hostIds.every(isString)) return null;
    return [...new Set(body.hostIds.filter((h) => h.trim() !== ""))];
  }
  if (body.host !== undefined) {
    if (!isString(body.host)) return null;
    return body.host ? [body.host] : [];
  }
  return undefined;
}

function adminCount(store: Store): number {
  let n = 0;
  for (const u of store.users.values()) if (u.role === "admin") n += 1;
  return n;
}

/** Express 4 does not catch rejected promises — forward them to the error handler. */
type AsyncHandler = (req: Request, res: Response) => Promise<void>;
function asyncRoute(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

// Only the PiBar desktop Tauri WebView may call the webapp cross-origin (older desktops synced from the WebView; the
// current one calls /api/desktop/* and /api/sync/meta from its Rust core, without an Origin).
// Same-origin requests (the webapp client itself) need no CORS headers at all.
const TAURI_ORIGINS = new Set([
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  // Dev mode: the Tauri WebView loads the Vite dev server (src-tauri/tauri.conf.json devUrl)
  "http://localhost:1420",
]);

export function createApp(store: Store, opts: AppOptions): express.Express {
  const app = express();
  // Behind Nginx Proxy Manager: req.secure / req.ip from X-Forwarded-* of proxies in private networks only
  app.set("trust proxy", "loopback, linklocal, uniquelocal");
  // The client is a Vite bundle without inline scripts. Styles: 'unsafe-inline' for style attributes in
  // rendered Markdown/highlighting. Images: data/blob URLs (read_image, previews). Frames: blob for HTML previews.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:", "blob:"],
          mediaSrc: ["'self'", "data:", "blob:"],
          connectSrc: ["'self'"],
          frameSrc: ["'self'", "blob:"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
      // the HTTPS decision belongs to the proxy (LAN access over plain HTTP must keep working)
      strictTransportSecurity: false,
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, origin !== undefined && TAURI_ORIGINS.has(origin));
      },
    }),
  );
  // upload_file carries a whole file as base64: its own body limit from MAX_UPLOAD_MB (routes/files.ts), parsed
  // first so the global 10 MB parser below skips it; every other request keeps the 10 MB limit
  app.use("/api/cmd/upload_file", uploadJson(store));
  app.use(express.json({ limit: "10mb" }));

  const { requireAuth, requireAdmin } = createStoreUserHelpers(store);
  // Refuse drafts/settings from a stale browser tab after another account replaced its cookie.
  app.use(["/api/cmd", "/api/files", "/api/me", "/api/hosts"], (req, res, next) => {
    const expected = req.get("X-PiBar-Account");
    if (expected !== undefined) {
      const token = tokenFromRequest(req);
      const user = token && store.userForToken(token.token);
      if (!user || expected !== encodeURIComponent(user.id)) return res.sendStatus(401);
    }
    next();
  });
  const loginLimiter = createLoginRateLimiter();
  /** A user's desktop sign-ins end with their password (changed, reset) and with the user */
  const revokeDesktops = (userId: string) => opts.sync?.apiTokens.revokeUser(userId);

  function setSessionCookie(req: Request, res: Response, token: string) {
    const mode = opts.cookieSecure ?? "auto";
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: mode === "always" || (mode === "auto" && req.secure),
      path: "/",
      maxAge: TOKEN_TTL_MS,
    });
  }

  function clearSessionCookie(res: Response) {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "strict", path: "/" });
  }

  // ---------------------------------------------------------------- health (no auth, Docker healthcheck)
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // ---------------------------------------------------------------- commands
  app.use("/api/rooms", roomRoutes(store, store.access, opts.rooms ?? roomRuntime(process.env), opts.notify));
  const native = opts.nativeHosts;
  app.use("/api/me/tokens", requireAuth, requireAdmin);
  app.use("/api/cmd", requireAuth, (req, res, next) => {
    const user = req.authUser!;
    if (user.role === "admin") return next();
    const command = /^\/([a-z][a-z0-9_]*)\/?$/.exec(req.path)?.[1];
    if (!command || !isNativeCommand(command) || !native?.list(user).length)
      return res.status(403).json({ error: "Forbidden" });
    next();
  });
  app.use("/api/files", requireAuth, (req, res, next) => {
    const user = req.authUser!;
    if (user.role !== "admin" && !native?.list(user).length) return res.status(403).json({ error: "Forbidden" });
    next();
  });
  if (opts.commands) {
    const operator = opts.commands;
    const deps: CommandDeps = {
      ...operator, store, requireAuth,
      resolveHost: (id) => isNativeHost(id) ? native?.target(id) ?? null : operator.resolveHost(id),
      canUseHost: (user, id) => isNativeHost(id)
        ? !!native?.canUse(user, id)
        : user.role === "admin" && operator.canUseHost(user, id),
    };
    app.use("/api/cmd", commandRouter(deps));
    app.use("/api/files", fileRoutes(deps));
  }
  if (opts.sync) app.use("/api", tokenRoutes({ ...opts.sync, store, requireAuth, requireAdmin }));

  // ---------------------------------------------------------------- auth
  app.post("/api/login", asyncRoute(async (req: Request, res: Response) => {
    if (!loginLimiter.allow(req.ip ?? "unknown")) {
      res.status(429).json({ error: "Too many login attempts, try again in a minute" });
      return;
    }
    // login CSRF: a foreign page must not log the browser into another account
    if (!isSameOrigin(req)) {
      res.status(403).json({ error: "Cross-site request refused" });
      return;
    }
    const body: unknown = req.body;
    if (!isRecord(body) || !isString(body.username) || !isString(body.password)) {
      res.status(400).json({ error: "username and password required" });
      return;
    }
    const user = store.findUserByName(body.username);
    const hash = user?.hash;
    if (!user || !(await verifyPassword(body.password, user.salt, user.hash)) || store.users.get(user.id) !== user || hash !== user.hash) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    const token = createToken();
    store.addToken(token, user.id);
    // the browser uses the HttpOnly cookie; the token in the body is for non-browser clients
    setSessionCookie(req, res, token);
    res.json({ token, username: user.username, role: user.role });
  }));

  app.post("/api/logout", requireAuth, (req: Request, res: Response) => {
    if (req.authToken !== undefined) store.removeToken(req.authToken);
    clearSessionCookie(res);
    res.json({ status: "ok" });
  });

  /** Log out everywhere: every token of the user dies (other phones, browsers) */
  app.post("/api/logout-all", requireAuth, (req: Request, res: Response) => {
    if (req.authUser) store.deleteUserTokens(req.authUser.id);
    clearSessionCookie(res);
    res.json({ status: "ok" });
  });

  // ------------------------------------------------------------ own account
  app.get("/api/me", requireAuth, (req: Request, res: Response) => {
    const user = req.authUser as UserRecord;
    res.set("Cache-Control", "no-store").json(user.role === "admin"
      ? { user: publicUser(user), settings: user.settings }
      : { user: { ...publicUser(user), hostIds: [] }, settings: user.settings });
  });

  /** Own UI settings, replaced as a whole (the client merges) */
  app.put("/api/me/settings", requireAuth, (req: Request, res: Response) => {
    const user = req.authUser as UserRecord;
    const body: unknown = req.body;
    if (!isRecord(body) || !isRecord(body.settings)) {
      res.status(400).json({ error: "settings must be an object" });
      return;
    }
    if (JSON.stringify(body.settings).length > 64 * 1024) {
      res.status(413).json({ error: "settings too large" });
      return;
    }
    user.settings = body.settings;
    store.saveUser(user);
    res.json({ settings: user.settings });
  });

  /** Change the own password: needs the current one, ends every session, logs this browser in again */
  app.post("/api/me/password", requireAuth, asyncRoute(async (req: Request, res: Response) => {
    const user = req.authUser as UserRecord;
    const body: unknown = req.body;
    if (!isRecord(body) || !isString(body.currentPassword) || !isString(body.newPassword)) {
      res.status(400).json({ error: "currentPassword and newPassword required" });
      return;
    }
    if (body.newPassword.length < 8) {
      res.status(400).json({ error: "The new password needs at least 8 characters" });
      return;
    }
    if (!(await verifyPassword(body.currentPassword, user.salt, user.hash))) {
      res.status(403).json({ error: "Current password is wrong" });
      return;
    }
    const { salt, hash } = await hashPassword(body.newPassword);
    if (!req.authToken || store.userForToken(req.authToken) !== user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    user.salt = salt;
    user.hash = hash;
    store.saveUser(user);
    store.deleteUserTokens(user.id);
    revokeDesktops(user.id);
    const token = createToken();
    store.addToken(token, user.id);
    setSessionCookie(req, res, token);
    res.json({ token });
  }));

  // ------------------------------------------------- user management (admin)
  app.get("/api/users", requireAuth, requireAdmin, (_req: Request, res: Response) => {
    res.json([...store.users.values()].map(publicUser));
  });

  app.post("/api/users", requireAuth, requireAdmin, asyncRoute(async (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (!isRecord(body) || !isString(body.username) || !body.username.trim() || !isString(body.password) || !body.password) {
      res.status(400).json({ error: "username and password required" });
      return;
    }
    if (body.role !== undefined && !isRole(body.role)) {
      res.status(400).json({ error: "role must be admin or user" });
      return;
    }
    const hostIds = parseHostIds(body);
    if (hostIds === null) {
      res.status(400).json({ error: "hostIds must be an array of strings" });
      return;
    }
    const username = body.username.trim();
    if (store.findUserByName(username)) {
      res.status(409).json({ error: "Username already exists" });
      return;
    }
    const user = await createUser(username, body.password, isRole(body.role) ? body.role : "user", hostIds ?? []);
    if (store.findUserByName(username) || !req.authToken || store.userForToken(req.authToken)?.role !== "admin") {
      res.status(409).json({ error: "Account changed" });
      return;
    }
    store.saveUser(user);
    res.status(201).json(publicUser(user));
  }));

  app.patch("/api/users/:id", requireAuth, requireAdmin, asyncRoute(async (req: Request, res: Response) => {
    const user = store.users.get(req.params.id ?? "");
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const body: unknown = req.body;
    if (!isRecord(body)) {
      res.status(400).json({ error: "Expected a JSON object" });
      return;
    }
    const hostIds = parseHostIds(body);
    if (hostIds === null) {
      res.status(400).json({ error: "hostIds must be an array of strings" });
      return;
    }
    if (body.role !== undefined && !isRole(body.role)) {
      res.status(400).json({ error: "role must be admin or user" });
      return;
    }
    if (body.password !== undefined && (!isString(body.password) || !body.password)) {
      res.status(400).json({ error: "password must be a non-empty string" });
      return;
    }
    const reset = isString(body.password) ? await hashPassword(body.password) : null;
    if (store.users.get(user.id) !== user || !req.authToken || store.userForToken(req.authToken)?.role !== "admin") {
      res.status(409).json({ error: "Account changed" });
      return;
    }
    if (body.role === "user" && user.role === "admin" && adminCount(store) === 1) {
      res.status(409).json({ error: "Cannot demote the last admin" });
      return;
    }
    if (hostIds !== undefined) user.hostIds = hostIds;
    const roleChanged = isRole(body.role) && body.role !== user.role;
    if (isRole(body.role)) user.role = body.role;
    if (reset) Object.assign(user, reset);
    if (reset || roleChanged) {
      store.deleteUserTokens(user.id);
      revokeDesktops(user.id);
    }
    store.saveUser(user);
    res.json(publicUser(user));
  }));

  app.delete("/api/users/:id", requireAuth, requireAdmin, (req: Request, res: Response) => {
    const user = store.users.get(req.params.id ?? "");
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (user.role === "admin" && adminCount(store) === 1) {
      res.status(409).json({ error: "Cannot delete the last admin" });
      return;
    }
    if (req.authUser && user.id === req.authUser.id) {
      res.status(400).json({ error: "Cannot delete yourself" });
      return;
    }
    store.deleteUser(user.id);
    revokeDesktops(user.id);
    opts.sync?.metas.remove(user.id);
    res.json({ status: "ok" });
  });

  // ------------------------------------------- shared settings (admin; users read them via app_config_get)
  app.get("/api/app-config", requireAuth, requireAdmin, (_req: Request, res: Response) => {
    if (!opts.appConfig) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(opts.appConfig.publicConfig());
  });

  /** Replaces the settings; an empty apiKey next to apiKeySet=true keeps the stored key */
  app.put("/api/app-config", requireAuth, requireAdmin, (req: Request, res: Response) => {
    if (!opts.appConfig) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const parsed = validateSettings(req.body);
    if (typeof parsed === "string") {
      res.status(400).json({ error: parsed });
      return;
    }
    opts.appConfig.save(parsed);
    res.json(opts.appConfig.publicConfig());
  });

  // ------------------------------------------- hosts (admin CRUD; users see the hosts they may use)
  app.get("/api/hosts", requireAuth, (req: Request, res: Response) => {
    const user = req.authUser as UserRecord;
    res.set("Cache-Control", "no-store").json(user.role === "admin"
      ? store.sortedHosts().filter((h) => canUseHost(user, h.id))
      : native?.list(user) ?? []);
  });

  app.post("/api/hosts", requireAuth, requireAdmin, (req: Request, res: Response) => {
    const body: unknown = req.body;
    if (!isRecord(body)) {
      res.status(400).json({ error: "Expected a JSON object" });
      return;
    }
    const input = validateHostInput(body, false);
    if (typeof input === "string") {
      res.status(400).json({ error: input });
      return;
    }
    if (input.name && store.findHostByName(input.name)) {
      res.status(409).json({ error: "Host name already exists" });
      return;
    }
    const host: HostRecord = {
      id: randomUUID(),
      name: input.name ?? "",
      sshTarget: input.sshTarget ?? "",
      sshUser: input.sshUser ?? "",
      sshPort: input.sshPort ?? null,
      piCommand: input.piCommand ?? "",
      defaultDir: input.defaultDir ?? "",
      colorProfile: input.colorProfile ?? "",
    };
    store.saveHost(host);
    res.status(201).json(host);
  });

  app.patch("/api/hosts/:id", requireAuth, requireAdmin, (req: Request, res: Response) => {
    const host = store.hosts.get(req.params.id ?? "");
    if (!host) {
      res.status(404).json({ error: "Host not found" });
      return;
    }
    const body: unknown = req.body;
    if (!isRecord(body)) {
      res.status(400).json({ error: "Expected a JSON object" });
      return;
    }
    const input = validateHostInput(body, true);
    if (typeof input === "string") {
      res.status(400).json({ error: input });
      return;
    }
    if (input.name !== undefined) {
      const other = store.findHostByName(input.name);
      if (other && other.id !== host.id) {
        res.status(409).json({ error: "Host name already exists" });
        return;
      }
    }
    const updated: HostRecord = { ...host, ...input, id: host.id };
    store.saveHost(updated);
    res.json(updated);
  });

  app.delete("/api/hosts/:id", requireAuth, requireAdmin, (req: Request, res: Response) => {
    const host = store.hosts.get(req.params.id ?? "");
    if (!host) {
      res.status(404).json({ error: "Host not found" });
      return;
    }
    store.deleteHost(host.id);
    res.json({ status: "ok" });
  });

  // ------------------------------------------------ static client + fallback
  // index.html (and sw.js) never from the cache, so a deploy shows at once; the Vite assets have hashed names → long cache
  const noCache = (res: Response) => res.setHeader("Cache-Control", "no-cache");
  app.use(
    express.static(opts.clientDir, {
      setHeaders: (res, path) => {
        if (/\/assets\//.test(path)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        else noCache(res);
      },
    }),
  );
  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "Not found" });
  });
  app.get("*", (req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/ws" || req.path.startsWith("/ws/")) return next();
    noCache(res);
    res.sendFile(join(opts.clientDir, "index.html"), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });

  // ---------------------------------------------------------- error handling
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({ error: "Invalid JSON" });
      return;
    }
    console.error("[pibar-webapp] Unhandled error:", err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
