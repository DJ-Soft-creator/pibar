// Entry of the webapp client: check the login (/api/me), then the app shell – page area plus a tab bar at the
// bottom (Sessions · Chat · Files · More) – and the WebSocket. Routes live in the URL hash (state.ts).
import "./style.css";
import { initViewport } from "./viewport";
import { h, wireCardToggle, wireImageZoom } from "@shared/dom";
import { t } from "@shared/i18n";
import { icon, type IconName } from "@shared/icons";
import { checkVersion, watchVersion } from "./freshVersion";
import { setDevModel } from "@shared/format";
import { account, hosts, onUnauthorized, rest, bindAccount } from "./rest";
import { connectSocket, type SocketHandle } from "./socket";
import { notifySocketMessage, notifySocketOpen, setSocket } from "./socketBus";
import { applySettings, currentRoute, go, isAdmin, restoreChat, state, type Route } from "./state";
import { renderHostsAdmin, renderUsersAdmin } from "./views/admin";
import { initExtras } from "./extras";
import { renderAdminConfig } from "./views/adminConfig";
import { renderChat } from "./views/chat";
import { renderFiles } from "./views/files";
import { renderTokens } from "./views/tokens";
import { renderLogin } from "./views/login";
import { renderRooms } from "./views/rooms";
import { button } from "./ui";
import { renderMore } from "./views/more";
import { renderSessions } from "./views/sessions";

initViewport();
const app = document.getElementById("app") as HTMLElement;
let socket: SocketHandle | null = null;
let page: HTMLElement | null = null;
let tabs: HTMLElement | null = null;
let offline: HTMLElement | null = null;

const TABS: { route: Route; label: () => string; icon: IconName }[] = [
  { route: "sessions", label: () => t("Sessions"), icon: "list" },
  { route: "chat", label: () => t("Chat"), icon: "chat" },
  { route: "files", label: () => t("Files"), icon: "folder" },
  { route: "more", label: () => t("More"), icon: "more" },
];

function showLogin() {
  if (state.me) {
    // Dispose all listeners, open dialogs (including private chat text) and cached session objects.
    history.replaceState(null,"",location.pathname);
    location.reload();
    return;
  }
  socket?.close();
  socket = null;
  setSocket(null);
  page = tabs = offline = null;
  state.hosts = [];
  state.me = null;
  state.chat = null;
  state.sessions.clear();
  renderLogin(app, () => void boot());
}

function renderTabs() {
  if (!tabs) return;
  const route = currentRoute();
  const active: Route = route.startsWith("admin/") ? "more" : route;
  tabs.replaceChildren(
    ...TABS.map((tab) =>
      h(
        "button",
        {
          class: tab.route === active ? "tab active" : "tab",
          "aria-current": tab.route === active ? "page" : undefined,
          onclick: () => go(tab.route),
        },
        icon(tab.icon, 22, "tab-icon"),
        h("span", { class: "tab-label" }, tab.label()),
      ),
    ),
  );
}

function renderPage() {
  if (!page || !isAdmin()) return;
  page.scrollTop = 0;
  const route = currentRoute();
  renderTabs();
  // the chat brings its own scrolling area and input at the bottom
  page.classList.toggle("chat-page", route === "chat");
  document.body.classList.toggle("in-chat", route === "chat");
  switch (route) {
    case "rooms":
      void renderRooms(page, button(t("Back"), () => go("more")));
      break;
    case "sessions":
      renderSessions(page);
      break;
    case "chat":
      renderChat(page);
      break;
    case "files":
      renderFiles(page);
      break;
    case "more":
      renderMore(page, showLogin, renderPage);
      break;
    case "admin/hosts":
      if (isAdmin()) void renderHostsAdmin(page);
      else go("more");
      break;
    case "admin/users":
      if (isAdmin()) void renderUsersAdmin(page);
      else go("more");
      break;
    case "admin/presets":
    case "admin/quick-actions":
    case "admin/colors":
    case "admin/voice":
    case "admin/llm-limits":
      if (isAdmin()) void renderAdminConfig(page, route);
      else go("more");
      break;
    case "desktops":
      void renderTokens(page);
      break;
  }
}

function shell() {
  wireCardToggle();
  wireImageZoom();
  page = h("div", { class: "page" });
  tabs = h("nav", { class: "tabbar", "aria-label": "Navigation" });
  offline = h("div", { class: "offline", hidden: true }, t("Connection lost – reconnecting …"));
  app.replaceChildren(h("div", { class: "shell" }, offline, page, tabs));
  renderPage();
}

async function boot() {
  try {
    state.me = await account.me();
    bindAccount(state.me.user.id);
  } catch {
    showLogin();
    return;
  }
  applySettings();
  if (!isAdmin()) {
    const workspace = h("div", { class: "page" });
    app.replaceChildren(h("div", { class: "shell" }, workspace));
    void renderRooms(workspace, button(t("Log out"), () => void account.logout().finally(showLogin)));
    return;
  }
  try {
    state.hosts = await hosts.list();
    setDevModel((await rest<{dev:string}>("GET","/api/rooms/access")).dev);
  } catch {
    state.hosts = [];
  }
  restoreChat();
  socket?.close();
  socket = connectSocket({
    onState: (open) => {
      state.online = open;
      if (offline) offline.hidden = open;
      if (open) {
        notifySocketOpen();
        void checkVersion(); // after a deploy the connection comes back to a newer server
      }
    },
    onMessage: notifySocketMessage,
  });
  setSocket(socket);
  shell();
  initExtras();
}

onUnauthorized(showLogin);
window.addEventListener("hashchange", renderPage);
watchVersion();
applySettings();
void boot();
