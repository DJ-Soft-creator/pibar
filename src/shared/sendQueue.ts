// Messages sent "to the queue" (desktop: src/main/sendQueue.ts): they wait until their session is idle, the sessions
// that ran when they were queued are done and no other session works with the same provider, then go out one by one. Pure choice of what may start now, tested in
// sendQueue.test.ts; the order is first come, first served, and a session's messages keep their order.

export interface QueueView<T> {
  /** Provider the session works with ("" = not known yet; also counts as one provider) */
  provider(tab: T): string;
  /** The session may take a new message now (alive, not working, not running in the background, not read only) */
  idle(tab: T): boolean;
  /** The item at this place still waits for sessions that ran when it was queued */
  held?(index: number): boolean;
  /** Providers busy right now (another session works with them), lower case */
  busy: Set<string>;
}

/**
 * Indexes of the queued items that may start now, in queue order. Per session only its first item is a candidate; a
 * provider takes one item per round (and none while it is busy), so with one Mac mini the queue runs one by one.
 */
export function nextToStart<T>(items: { tab: T }[], view: QueueView<T>): number[] {
  const busy = new Set(view.busy);
  const seen = new Set<T>();
  const out: number[] = [];
  items.forEach((it, i) => {
    if (seen.has(it.tab)) return;
    seen.add(it.tab);
    if (!view.idle(it.tab) || view.held?.(i)) return;
    const p = view.provider(it.tab).toLowerCase();
    if (busy.has(p)) return;
    busy.add(p);
    out.push(i);
  });
  return out;
}

/** Place of an item among the waiting ones of its provider (1 = next), for the "waiting, place n" label */
export function placeOf<T>(items: { tab: T }[], index: number, provider: (tab: T) => string): number {
  const p = provider(items[index]!.tab).toLowerCase();
  let n = 0;
  for (let i = 0; i <= index; i++) if (provider(items[i]!.tab).toLowerCase() === p) n++;
  return n;
}
