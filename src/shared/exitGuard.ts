// Guard for pi-exit events: an ending process may only end the tab that still owns its handle.
// restart() drops the old handle before pi_close, but Rust emits its pi-exit asynchronously afterwards —
// without this guard that late event would mark the new, living Pi as stopped.

/** The part of SessionTab the guard needs; a run in the background has its own handle (bg) */
export interface ExitTarget {
  handle: number;
  alive: boolean;
  bg: { handle: number } | null;
}

/** true only when the event names the tab's current live handle (or the handle of its background run) */
export function exitTargetsTab<T extends ExitTarget>(tab: T | undefined, handle: number): tab is T {
  return !!tab && tab.alive && (tab.handle === handle || tab.bg?.handle === handle);
}
