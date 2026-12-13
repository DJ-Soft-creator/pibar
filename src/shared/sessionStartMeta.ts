// Meta patch for a session started from the "New session" dialog (src/main/sessions.ts, webapp newSession.ts): the
// group, colour and the notification choice made there go onto the session's key before the first message. Pure
// logic, no DOM; tested in sessionStartMeta.test.ts.
import type { NotifySetting, SessionMeta } from "./api";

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
 * The notification patch of the dialog's hook (spec 2.7): the hook stores the setting **only while it deviates**
 * from the value that was pre-filled into it (the project's, else the standard) – an untouched hook keeps the
 * existing flows exactly as they were. `effective` is the pre-filled value (the dialog computes it with
 * notifyFor, src/shared/barTarget.ts), `checked` the state the hook is in now.
 */
export function notifyPatch(effective: NotifySetting, checked: boolean): { notify: NotifySetting } | null {
  if ((effective === "on") === checked) return null;
  return { notify: checked ? "on" : "off" };
}
