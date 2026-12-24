// Following the end of a growing scroll area: when the user's scrolling pauses it and when it goes on. Used by the
// chat (main/autoScroll.ts) and the boxes of running tool calls (toolArgsView.ts); tested in followEnd.test.ts.

/** A scroll position: top, the top before it, and the distance to the end (pixels) */
export interface ScrollStep {
  top: number;
  last: number;
  gap: number;
}

/**
 * Follow the end after the user scrolled? Away from the end: no. At the end: only when the scroll went down – the
 * first pixels of a slow scroll up are still "at the end" and must not pull the view back.
 */
export function followAfterScroll(follow: boolean, { top, last, gap }: ScrollStep): boolean {
  if (gap > 40) return false;
  if (gap < 4 && top > last) return true;
  return follow;
}
