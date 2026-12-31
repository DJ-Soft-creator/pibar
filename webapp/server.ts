// PiBar webapp backend entry point. Express + ws on a real http.Server, JSON-file persistence under DATA_DIR,
// commands over SSH (SSH_DIR: key, known_hosts), static client from dist/client (Vite build).
import { createServer } from "node:http";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { createApp } from "./src/server/app.js";
import { bootstrapAdmin } from "./src/server/auth.js";
import { createRegistry } from "./src/server/cmd/index.js";
import { canUseHost } from "./src/server/helpers.js";
import { delegatedSsh } from "./src/server/delegatedSsh.js";
import { NativeHosts } from "./src/server/nativeHosts.js";
import { roomRuntime } from "./src/server/rooms.js";
import { userHostRuntime } from "./src/server/userHosts.js";
import { HostExec, LocalRunner, SshRunner } from "./src/server/host/hostexec.js";
import { toTarget } from "./src/server/hosts.js";
import { PiManager } from "./src/server/host/pi.js";
import { AppConfigStore } from "./src/server/appConfig.js";
import { LlmGate } from "./src/server/llmGate.js";
import { ApiTokenStore } from "./src/server/apiTokens.js";
import { importLegacyConfig, MetaStore, UserMetaStores } from "./src/server/meta.js";
import { pushover } from "./src/server/pushover.js";
import { startWebPush } from "./src/server/push.js";
import { Store } from "./src/server/store.js";
import { createSocketHub, type SocketHub } from "./src/server/ws.js";

dotenv.config();
if (process.getuid?.() === 0) throw new Error("Run PiBar under an unprivileged service account, not root");

const dataDir = resolve(process.env.DATA_DIR ?? "./data");
const clientDir = resolve(process.env.CLIENT_DIR ?? "./dist/client");
const sshDir = process.env.SSH_DIR?.trim() ? resolve(process.env.SSH_DIR.trim()) : null;
// Development only: run host commands with bash on this machine against this $HOME instead of SSH (with
// dev/fake-pi.mjs as the host's Pi command there is no need for a real Pi host). Never set it in production.
const devLocalHome = process.env.DEV_LOCAL_HOME?.trim() ? resolve(process.env.DEV_LOCAL_HOME.trim()) : null;
const rawSecure = process.env.COOKIE_SECURE ?? "auto";
const cookieSecure = rawSecure === "always" || rawSecure === "never" ? rawSecure : "auto";

// Validate PORT: integer 1-65535, otherwise fall back to 8787 with a warning.
const rawPort = process.env.PORT ?? "8787";
const parsedPort = Number(rawPort);
const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 8787;
if (port !== parsedPort) {
  console.warn(`[pibar-webapp] Invalid PORT "${rawPort}" (expected integer 1-65535), falling back to 8787.`);
}

const store = new Store(dataDir);
await bootstrapAdmin(
  store,
  { ADMIN_USERNAME: process.env.ADMIN_USERNAME, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD },
  (msg) => console.log(msg),
);

let hub: SocketHub | null = null;
const delegated = delegatedSsh(process.env);
const nativeHosts = new NativeHosts(store, delegated, userHostRuntime(store.hostRequests, process.env.PATH));
const exec = new HostExec(nativeHosts.runner(devLocalHome ? new LocalRunner(devLocalHome) : new SshRunner({ dir: sshDir })));
// Pi processes belong to the server: they keep running while a phone is locked or offline
const pi = new PiManager(exec);
// organisation of the session list, one per user (synced with that user's desktops); the old shared meta.json (and
// before it the config of the first config exchange) only seeds a user's own store once
const legacyMeta = new MetaStore(dataDir);
if (!legacyMeta.exists && store.legacyConfig) {
  importLegacyConfig(legacyMeta, store.legacyConfig.payload, store.legacyConfig.receivedAt, store.sortedHosts());
}
const metas = new UserMetaStores(dataDir, legacyMeta);
const nativeMetas = new UserMetaStores(dataDir, null, "native-meta");
const appConfig = new AppConfigStore(dataDir);
// LLM limits (prompts at the same time per provider and user): the queue in front of Pi's prompts
const llmGate = new LlmGate(pi);
llmGate.setLimits(appConfig.settings.llmLimits);
llmGate.start();
appConfig.onChange(() => llmGate.setLimits(appConfig.settings.llmLimits));

const app = createApp(store, {
  clientDir,
  notify: pushover(process.env.PIBAR_PUSHOVER_TOKEN?.trim()),
  cookieSecure,
  appConfig,
  rooms: { ...roomRuntime(process.env), delegated },
  nativeHosts,
  commands: {
    registry: createRegistry({ pi, metas, nativeMetas, appConfig, llmGate }),
    exec,
    resolveHost: (id) => {
      const h = store.hosts.get(id);
      return h ? toTarget(h) : null;
    },
    canUseHost,
  },
  // sign-in of the desktop apps (API token per user) and their two-way sync of the user's session organisation
  sync: { metas, apiTokens: new ApiTokenStore(dataDir) },
});

const server = createServer(app);
hub = createSocketHub(server, store, pi, nativeHosts);
metas.onChange((userId) => hub?.broadcast({ type: "meta/updated" }, (u) => u.id === userId && u.role === "admin"));
nativeMetas.onChange((userId) => hub?.broadcast({ type: "meta/updated" }, (u) => u.id === userId && u.role === "user"));
appConfig.onChange(() => hub?.broadcast({ type: "config/app-updated" }));
const watched = hub;
startWebPush({ dataDir, store, pi, metas, subject: process.env.VAPID_SUBJECT });
pi.startSweeper((handle) => watched.isWatched(handle));

// stop the Pi processes with the container (docker stop sends SIGTERM)
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    llmGate.stop();
    pi.closeAll();
    process.exit(0);
  });
}

if (devLocalHome) console.warn(`[pibar-webapp] DEV_LOCAL_HOME set: host commands run locally in ${devLocalHome} (no SSH)`);

const bind = process.env.PIBAR_BIND?.trim() || undefined;
server.listen(port, bind, () => {
  console.log(`[pibar-webapp] Listening on http://${bind || "localhost"}:${port} (data: ${dataDir})`);
});
