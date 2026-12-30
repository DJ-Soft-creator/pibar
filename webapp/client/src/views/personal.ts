// Same four tabs as the operator UI, deliberately without its SSH bridge, host settings or socket.
import { h, errMsg } from "@shared/dom";
import { t } from "@shared/i18n";
import { icon, type IconName } from "@shared/icons";
import { renderChats } from "@shared/roomChat";
import { hostRequestButton } from "@shared/roomAccess";
import { hostFiles } from "@shared/hostFiles";
import { vaultButton } from "@shared/vault";
import type { WorkspaceView } from "../../../src/server/workspaceTypes";
import { account, rest } from "../rest";
import { button, header } from "../ui";
import { passwordDialog } from "./more";

export function personalShell(root: HTMLElement, logout: () => void) {
  const main = h("div", { class: "page" }),
    other = h("div", { class: "page", hidden: true });
  const tabs = h("nav", { class: "tabbar", "aria-label": "Navigation" });
  root.replaceChildren(h("div", { class: "shell" }, main, other, tabs));
  const signOut = () => void account.logout().finally(logout);
  let selected = "",
    last = "",
    section = "sessions",
    revision = 0;
  const chats = renderChats(main, rest, button(t("Log out"), signOut), undefined, "", true, (id) => {
    selected = id;
    if (id) last = id;
    if (!main.hidden) section = id ? "chat" : "sessions";
    renderTabs();
  });
  main.addEventListener(
    "workspace-language",
    () => {
      renderTabs();
      if (other.hidden === false) void show(section);
    },
    true,
  );
  function renderTabs() {
    const tab = (key: string, name: string, glyph: IconName) =>
      h(
        "button",
        {
          class: key === section ? "tab active" : "tab",
          "aria-current": key === section ? "page" : undefined,
          onclick: () => void show(key),
        },
        icon(glyph, 22, "tab-icon"),
        h("span", { class: "tab-label" }, name),
      );
    tabs.replaceChildren(
      tab("sessions", t("Sessions"), "list"),
      tab("chat", t("Chat"), "chat"),
      tab("files", t("Files"), "folder"),
      tab("more", t("More"), "more"),
    );
  }
  async function show(next: string) {
    const current = ++revision;
    section = next;
    main.hidden = next === "files" || next === "more";
    other.hidden = !main.hidden;
    other.replaceChildren();
    other.scrollTop = 0;
    if (!main.hidden) {
      if (next === "sessions" && selected) chats.open("");
      if (next === "chat" && !selected) {
        if (last) chats.open(last);
        else {
          section = "sessions";
          main.querySelector<HTMLElement>(".ws-chats")?.scrollIntoView({ block: "start" });
        }
      }
    } else if (next === "more") {
      other.append(
        header(t("More")),
        h(
          "section",
          { class: "card stack" },
          button(t("Personal settings"), chats.settings),
          hostRequestButton(rest),
          button(t("Change password"), passwordDialog),
          button(t("Log out"), signOut),
          button(t("Log out everywhere"), () => void account.logoutAll().finally(logout), "danger"),
        ),
      );
    } else {
      const list = h("section", { class: "card stack" }, t("Loading files …"));
      other.append(header(t("Files")), h("section", { class: "card stack" }, vaultButton(rest)), list);
      renderTabs();
      try {
        const { grants } = await rest<WorkspaceView>("GET", "/api/rooms/workspace");
        if (current !== revision || !list.isConnected) return;
        list.replaceChildren(h("h2", {}, t("Host files")));
        if (!grants.length) list.append(hostRequestButton(rest));
        for (const g of grants)
          list.append(
            g.files === "none"
              ? h("span", {}, g.name + " · " + t("No file access"))
              : button(g.name + " · " + (g.files === "read" ? t("Read only") : t("Read and write")), () =>
                  hostFiles(rest, g, () => list.isConnected && revision === current),
                ),
          );
      } catch (e) {
        list.replaceChildren(h("p", {}, errMsg(e)));
      }
    }
    renderTabs();
  }
  renderTabs();
}
