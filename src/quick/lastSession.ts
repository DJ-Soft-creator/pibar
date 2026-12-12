// The session the quick bar sent to last (mode "last"): the dropdown value that is preselected the next time and what
// is needed to show a session that the lists do not have (a new one, maybe without a file yet).
import type { QuickTarget } from "../shared/api";
import { choiceValue, type Choice } from "../shared/barView";
import { store } from "./state";

export const LAST_TARGET = "pibar.quick.lastTarget";
const LAST_SENT = "pibar.quick.lastSent";

export interface LastSent {
  value: string;
  hostId: string;
  cwd: string;
  title: string;
}

export function lastSent(): LastSent | null {
  try {
    const o = JSON.parse(store(LAST_SENT) ?? "null") as Partial<LastSent> | null;
    if (o && typeof o.value === "string" && o.value) {
      return { value: o.value, hostId: o.hostId ?? "", cwd: o.cwd ?? "", title: o.title ?? "" };
    }
  } catch {
    /* nothing remembered */
  }
  return null;
}

/** quick-sent: the session a message really went to becomes the last one (false = it is no session the bar can address) */
export function rememberSent(q: QuickTarget): boolean {
  const choice: Choice | null =
    q.kind === "session" && q.hostId && q.path
      ? { kind: "sess", hostId: q.hostId, path: q.path }
      : q.kind === "tab" && q.key
        ? { kind: "tab", key: q.key, hostId: q.hostId ?? q.key.split("|")[0] ?? "" }
        : null;
  if (!choice) return false;
  const value = choiceValue(choice);
  store(LAST_TARGET, value);
  store(LAST_SENT, JSON.stringify({ value, hostId: q.hostId ?? "", cwd: q.cwd ?? "", title: q.title ?? "" }));
  return true;
}
