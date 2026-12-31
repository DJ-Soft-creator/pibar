import { h, errMsg } from "@shared/dom";
import { t } from "@shared/i18n";
import { icon, type IconName } from "@shared/icons";
import { accessPanel as permissions, base } from "@shared/roomAccess";
import { renderChats, requestContact } from "@shared/roomChat";
import type { VisibleRoom } from "../../../src/server/roomTypes";
import type { WorkspaceView } from "../../../src/server/workspaceTypes";
import { chatFolderKey, chatFolderPaths, chatTree, maxChatDepth, maxChatFolders, readChatLayout, validChatFolderName, type ChatFolder, type ChatLayout } from "../chatFolders";
import { rest } from "../rest";
import { go, isAdmin, saveSettings, settings, state } from "../state";
import { button } from "../ui";
import { actionSheet, run, textPrompt } from "./sessionsUi";
import "./rooms.css";

export const accessPanel = (refresh: () => void) => permissions(rest, refresh);
let selected: { roomId: string; userId: string } | undefined;
const iconBtn = (label: string, glyph: IconName, onclick: () => void) =>
  h("button", { type: "button", class: "icon-btn sl-add", title: label, "aria-label": label, onclick }, icon(glyph, 16));

// Worker-only grants do not belong in the host picker or its native session index.
export function workspaceHostStatus() {
  const slot = h("div", { hidden: true });
  void rest<WorkspaceView>("GET", base + "/workspace").then(({ grants }) => {
    if (!slot.isConnected || !grants?.length) return;
    slot.hidden = false;
    slot.append(h("section", { class: "sl-block shared-chat-tree" },
      h("div", { class: "sl-block-row" }, h("div", { class: "sl-block-head" }, icon("folder", 16),
        h("span", { class: "sl-block-name" }, grants.map((grant) => grant.name).join(" · ")))),
      h("p", { class: "sl-hint workspace-host-hint" }, t("These hosts are already assigned for the previous workspace. An admin must enable Pi sessions separately; do not submit the same request again.")),
    ));
  }).catch(() => { /* Keep the native host list available if the optional legacy lookup fails. */ });
  return slot;
}

// One sessions screen: shared chats are a separate tree, never mixed with host sessions or their search/index.
export function sessionRooms() {
  const slot = h("section", { class: "sl-block shared-chat-tree", "aria-label": t("Shared chats") });
  let rooms: VisibleRoom[] = [];
  let warning = "";
  let previous = "";
  async function save(change: (layout: ChatLayout) => void, focus?: string) {
    if (!slot.isConnected) return;
    const next = readChatLayout(settings().chatLayout);
    change(next);
    const saved = saveSettings({ chatLayout: next });
    render(focus);
    await saved;
  }
  async function createFolder(parent: string[]) {
    const name = await textPrompt(t(parent.length ? "New subfolder" : "New folder"), t("Name"), "");
    if (!name || !slot.isConnected) return;
    if (!validChatFolderName(name)) throw Error(t("Choose a shorter folder name without a slash."));
    await save((layout) => {
      if (parent.length >= maxChatDepth || layout.folders.length >= maxChatFolders) throw Error(t("Chat folder limit reached."));
      const path = [...parent, name];
      if (chatFolderPaths(chatTree(rooms, layout, t("Direct messages"))).some((p) => chatFolderKey(p) === chatFolderKey(path)))
        throw Error(t("This chat folder already exists."));
      layout.folders.push(path);
      layout.collapsed = layout.collapsed.filter((key) => key !== chatFolderKey(parent));
    });
  }
  function render(focus?: string) {
    const layout = readChatLayout(settings().chatLayout);
    const tree = chatTree(rooms, layout, t("Direct messages"));
    const paths = chatFolderPaths(tree);
    const folders = (node: ChatFolder) => [...node.folders.values()]
      .sort((a, b) => a.path.at(-1)!.localeCompare(b.path.at(-1)!));
    function moveRoom(room: VisibleRoom, path: string[]) {
      actionSheet(t("Move chat to folder"), paths.map((target) => ({
        label: target.length ? target.join(" / ") : t("Remove from folder"),
        selected: chatFolderKey(target) === chatFolderKey(path),
        onSelect: () => save((next) => {
          next.placements[room.id] = target;
          next.collapsed = next.collapsed.filter((key) => key !== chatFolderKey(target));
        }),
      })));
    }
    function row(room: VisibleRoom, path: string[]) {
      return h("div", { class: "sl-block-row shared-chat-row" },
        h("button", { class: "sl-block-head", type: "button", onclick: () => {
          if (!state.me) return;
          selected = { roomId: room.id, userId: state.me.user.id };
          go("shared-chat");
        } }, icon("chat", 15), h("span", { class: "sl-block-name" }, room.name),
        room.ai === "off" ? h("small", { class: "muted" }, t("AI off")) : null),
        paths.length > 1 ? iconBtn(t("Move chat to folder"), "more", () => moveRoom(room, path)) : null,
      );
    }
    function group(node: ChatFolder): HTMLElement {
      const key = chatFolderKey(node.path);
      const root = !node.path.length;
      const name = node.path.at(-1) ?? t("Shared chats");
      const closed = layout.collapsed.includes(key);
      const toggle = h("button", {
        type: "button", class: "sl-block-head", "aria-expanded": String(!closed), "data-chat-folder": key,
        onclick: () => run(() => save((next) => {
          const folded = new Set(next.collapsed);
          if (folded.has(key)) folded.delete(key);
          else folded.add(key);
          next.collapsed = [...folded];
        }, key)),
      }, h("span", { class: "sl-chev", "aria-hidden": "true" }, closed ? "▸" : "▾"),
      root ? null : icon("folder", 15), h("span", { class: "sl-block-name" }, name),
      root ? h("span", { class: "sl-count" }, String(rooms.length)) : null);
      const menu = root
        ? iconBtn(t("Chat folder options"), "plus", () => actionSheet(name, [
          { label: t("Request contact"), onSelect: () => requestContact(rest) },
          { label: t("New folder"), onSelect: () => createFolder([]) },
          ...(isAdmin() ? [{ label: t("Manage shared chats"), onSelect: () => go("admin/users") }] : []),
        ]))
        : node.path.length < maxChatDepth ? iconBtn(t("New subfolder"), "plus", () => run(() => createFolder(node.path))) : null;
      return h("div", { class: root ? "shared-chat-top" : "shared-chat-folder" },
        h("div", { class: "sl-block-row" }, toggle, menu),
        closed ? null : h("div", { class: "shared-chat-items" },
          root && warning ? h("p", { class: "sl-error", role: "alert" }, warning) : null,
          ...folders(node).map(group),
          ...[...node.rooms].sort((a, b) => a.name.localeCompare(b.name)).map((room) => row(room, node.path)),
          root && !rooms.length && !warning ? h("p", { class: "sl-hint" }, t("Only chats you belong to appear here.")) : null,
        ),
      );
    }
    slot.replaceChildren(group(tree));
    if (focus !== undefined) Array.from(slot.querySelectorAll<HTMLButtonElement>("[data-chat-folder]"))
      .find((el) => el.dataset.chatFolder === focus)?.focus();
  }
  async function poll() {
    if (!slot.isConnected) return;
    if (!document.hidden) {
      try {
        const list = await rest<VisibleRoom[]>("GET", base);
        if (!slot.isConnected) return;
        const signature = JSON.stringify(list);
        if (signature !== previous || warning) {
          previous = signature;
          rooms = list;
          warning = "";
          render();
        }
      } catch (e) {
        if (!slot.isConnected) return;
        rooms = [];
        previous = "";
        warning = errMsg(e);
        render();
      }
    }
    if (slot.isConnected) setTimeout(() => void poll(), 8000);
  }
  render();
  queueMicrotask(() => void poll());
  return slot;
}

export function renderSharedChat(root: HTMLElement) {
  if (!selected || selected.userId !== state.me?.user.id) return go("sessions");
  renderChats(root, rest, button(t("Back"), () => go("sessions")), undefined, selected.roomId, {
    closeConversation: () => go("sessions"),
  });
}

export function renderRooms(root: HTMLElement, action: HTMLElement) {
  renderChats(root, rest, action, undefined, "", { workspaceOnly: true });
}
