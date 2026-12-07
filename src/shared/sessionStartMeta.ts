// Meta patch for a session started from the "New session" dialog (src/main/sessions.ts): the group and colour
// chosen there go onto the session's key before the first message. Pure logic, no DOM.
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
