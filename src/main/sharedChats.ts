import { localAccountConflict } from "../../webapp/src/server/roomTypes";
import { api } from "../shared/api";
import { h, openModal } from "../shared/dom";
import { button, field } from "../shared/forms";
import { t } from "../shared/i18n";
import { accessPanel, failure, type ChatRequest } from "../shared/roomAccess";
import { renderChats } from "../shared/roomChat";
import { webappUrl } from "./configExchange";

// A room login is not the desktop sync credential. Never persist it or upgrade a guest to host access.
export function openChats() {
  const address = h("input", { type: "url", value: webappUrl(), placeholder: "https://…" });
  const user = h("input", { autocomplete: "username" });
  const password = h("input", { type: "password", autocomplete: "current-password" });
  const root = h(
    "div",
    { class: "room-login" },
    field(t("Webapp URL"), address),
    field(t("Username"), user),
    field(t("Password"), password),
    h("small", {}, t("Separate workspace login. Desktop host access stays unchanged.")),
  );
  let token = "",
    base = "";
  const rest: ChatRequest = async <T>(_method: string, path: string, body?: unknown) => {
    const response = await api.webappRequest(base, path, token, JSON.stringify(body));
    if (response.status === 401 && token) close();
    if (response.status === 409 && path.startsWith("/api/rooms/access/users/")) throw Error(localAccountConflict);
    if (response.status === 409) throw Error(t("The room is busy. Try again shortly."));
    if (response.status < 200 || response.status >= 300)
      throw Error(t("Chat request failed") + " · HTTP " + response.status);
    return JSON.parse(response.body) as T;
  };
  function logout() {
    if (token) void api.webappRequest(base, "/api/logout", token).catch(failure);
    token = "";
  }
  const close = openModal(t("Workspace and chats"), root, [button(t("Close"), () => close())], logout, "room-window");
  function admin() {
    const panel = h("div", { class: "room-admin" });
    const dismiss = openModal(t("Permissions"), panel, [button(t("Close"), () => dismiss())]);
    function refresh() {
      void accessPanel(rest, refresh)
        .then((node) => panel.replaceChildren(node))
        .catch(failure);
    }
    refresh();
  }
  async function login() {
    submit.disabled = true;
    base = address.value.trim();
    try {
      const auth = await rest<{ token: string; role: string }>("POST", "/api/login", {
        username: user.value.trim(),
        password: password.value,
      });
      token = auth.token;
      if (!root.isConnected) {
        logout();
        return;
      }
      root.className = "room-desktop";
      renderChats(
        root,
        rest,
        button(t("Log out"), close),
        auth.role === "admin" ? button(t("Permissions"), admin) : undefined,
      );
    } catch (e) {
      failure(e);
    } finally {
      password.value = "";
      submit.disabled = false;
    }
  }
  const submit = button(t("Log in"), () => void login(), "primary");
  password.onkeydown = (e) => {
    if (e.key === "Enter" && !submit.disabled) void login();
  };
  root.append(submit);
}
