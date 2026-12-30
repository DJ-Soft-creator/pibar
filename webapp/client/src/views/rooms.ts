import { h, errMsg } from "@shared/dom";
import { t } from "@shared/i18n";
import { accessPanel as permissions, base } from "@shared/roomAccess";
import { renderChats, roomList } from "@shared/roomChat";
import type { VisibleRoom } from "../../../src/server/roomTypes";
import { rest } from "../rest";
import { go, isAdmin } from "../state";
import { button } from "../ui";

export const accessPanel = (refresh: () => void) => permissions(rest, refresh);
let pending = "";
// Mounted outside the host list renderer: unrelated host activity must not start more polls.
export function sessionRooms() {
  const slot = h("div");
  const launch = button(t("My workspace"), () => go("rooms"));
  let previous = "";
  async function poll() {
    if (!slot.isConnected) return;
    if (!document.hidden) {
      try {
        const rooms = await rest<VisibleRoom[]>("GET", base);
        const signature = JSON.stringify(rooms);
        if (signature !== previous) {
          previous = signature;
          slot.replaceChildren(launch,
            roomList(rooms, (id) => {
              pending = id;
              go("rooms");
            }),
          );
        }
      } catch (e) {
        previous = "";
        slot.replaceChildren(launch,h("small", { class: "error" }, errMsg(e)));
      }
    }
    if (slot.isConnected) setTimeout(() => void poll(), 8000);
  }
  queueMicrotask(() => void poll());
  return slot;
}
export function renderRooms(root: HTMLElement, action: HTMLElement) {
  const initial = pending;
  pending = "";
  renderChats(root, rest, initial ? button(t("Back"), () => go("sessions")) : action, undefined, initial, !isAdmin());
}
