// Meta patch for a session started from the "New session" dialog (src/main/sessions.ts): the group and colour
// chosen there go onto the session's key before the first message. Pure logic, no DOM.
import type { SessionMeta } from "./api";

/**
 * The notification choice of the dialog as a meta value: only when the box differs from what it started with (the
 * value of the project or the settings), else undefined – nothing is saved and existing flows stay as they are
 */
export function notifyChoice(checked: boolean, suggested: boolean): "on" | "off" | undefined {
  return checked === suggested ? undefined : checked ? "on" : "off";
}

/**
 * Patch for setMeta after openSession: only the chosen values; null = nothing chosen, no meta write. `notify` comes
 * from notifyChoice (undefined = box unchanged).
 */
export function startMetaPatch(group: string, color: string, notify?: "on" | "off"): SessionMeta | null {
  const patch: SessionMeta = {};
  if (group) {
    patch.group = group;
    patch.pinned = false;
  }
  if (color) patch.color = color;
  if (notify) patch.notify = notify;
  return patch.group || patch.color || patch.notify ? patch : null;
}
