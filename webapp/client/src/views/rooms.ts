import { accessPanel as permissions } from "@shared/roomAccess";
import { renderChats } from "@shared/roomChat";
import { rest } from "../rest";

export const accessPanel = (refresh: () => void) => permissions(rest, refresh);
export function renderRooms(root: HTMLElement, action: HTMLElement) {
  renderChats(root, rest, action);
}
