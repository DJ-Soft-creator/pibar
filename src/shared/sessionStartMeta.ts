// Meta patch for a session started from the "New session" dialog (src/main/sessions.ts): the group and colour
// chosen there go onto the session's key before the first message, and the notification checkbox (spec 2.7) is
// saved only when it differs from its pre-fill. Pure logic, no DOM.
import type { SessionMeta } from "./api";

/** Patch for setMeta after openSession: only the chosen values; null = nothing chosen, no meta write */
export function startMetaPatch(group: string, color: string): SessionMeta | null {
  const patch: SessionMeta = {};
  if (group) {
    patch.group = group;
    patch.pinned = false;
  }
  if (color) patch.color = color;
  return patch.group || patch.color ? patch : null;
}

/**
 * Pre-filled state of the "Notify me when Pi is done" checkbox (spec 2.7): checked when the session notifies –
 * the effective value "on", or nothing chosen anywhere and the default notifies (`defaultOn`: ui.notifyDone on
 * the desktop, on for the webapp).
 */
export function notifyPrefill(effective: "on" | "off" | null, defaultOn: boolean): boolean {
  return effective === "on" || (effective === null && defaultOn);
}

/**
 * Notify patch for a session started from the "New session" dialog (spec 2.7): `notify` is saved only when the
 * checkbox differs from its pre-fill (notifyPrefill), so an untouched checkbox changes nothing for existing
 * flows; null = no meta write.
 */
export function startNotifyPatch(checked: boolean, prefill: boolean): { notify: "on" | "off" } | null {
  if (checked === prefill) return null;
  return { notify: checked ? "on" : "off" };
}
