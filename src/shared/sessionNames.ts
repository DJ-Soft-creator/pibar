// Names for new sessions: typed by hand, or date and time of the start (desktop and webapp use the same logic).

/** How the "New session" dialog names a session: own name, or date and time of the start */
export type SessionNaming = "manual" | "timestamp";

const pad = (n: number) => String(n).padStart(2, "0");

/** Date and time in local time as a session name: YYYY-MM-DD_hh-mm-ss */
export function timestampName(d: Date = new Date()): string {
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

/**
 * Name a new session starts with: in "timestamp" mode always date and time, in "manual" mode the typed name, or
 * date and time if the field stays empty.
 */
export function newSessionName(mode: SessionNaming | undefined, typed: string, d: Date = new Date()): string {
  const name = typed.trim();
  return mode === "timestamp" || !name ? timestampName(d) : name;
}
