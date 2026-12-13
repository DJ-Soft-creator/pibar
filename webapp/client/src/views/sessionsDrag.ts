// Sorting the webapp's session list by dragging a grip (touch and mouse, pointer events – HTML drag and drop does not
// work on phones): sessions in "Own order", projects, subprojects and project folders. A target is any element with
// data-drag-kind / data-drag-id; the caller decides which targets take the dragged item and what a drop does. The
// list scrolls along near its top and bottom edge. Up/down entries in the sheets do the same without dragging.
import { t } from "@shared/i18n";
import { h } from "@shared/dom";

export interface DragSpec {
  /** Kind of the dragged item, e.g. "session", "project", "folder" */
  kind: string;
  id: string;
  /** Element moved (dimmed while dragging) */
  el: () => HTMLElement | null;
  /** Whether `target` takes the item */
  accepts: (target: HTMLElement) => boolean;
  /** The drop: before or after `target` */
  drop: (target: HTMLElement, after: boolean) => void;
}

const EDGE = 56;
const STEP = 14;

/** Mark an element as a drop target of a kind */
export function dragTarget<T extends HTMLElement>(el: T, kind: string, id: string): T {
  el.dataset.dragKind = kind;
  el.dataset.dragId = id;
  return el;
}

function clearMarks() {
  document.querySelectorAll(".drop-before, .drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
}

/** Nearest scrolling ancestor */
function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let x = el?.parentElement ?? null; x; x = x.parentElement) {
    const o = getComputedStyle(x).overflowY;
    if ((o === "auto" || o === "scroll") && x.scrollHeight > x.clientHeight) return x;
  }
  return document.scrollingElement as HTMLElement | null;
}

/** Grip (≡) that starts a drag of `spec` */
export function dragGrip(spec: DragSpec, label: string): HTMLElement {
  const grip = h(
    "span",
    { class: "sl-grip", role: "button", tabindex: -1, title: `${t("Drag to move")} · ${label}`, "aria-label": t("Drag to move") },
    "≡",
  );
  grip.addEventListener("click", (e) => e.stopPropagation());
  grip.addEventListener("pointerdown", (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const moving = spec.el();
    moving?.classList.add("dragging");
    grip.setPointerCapture(e.pointerId);
    const box = scroller(moving);
    let y = e.clientY;
    let x = e.clientX;
    let target: HTMLElement | null = null;
    let after = false;
    let raf = 0;
    const find = () => {
      clearMarks();
      target = null;
      const hit = document.elementFromPoint(x, y) as HTMLElement | null;
      // the innermost element that takes the item (a project inside a folder before the folder)
      for (let el = hit?.closest<HTMLElement>("[data-drag-kind]") ?? null; el; el = el.parentElement?.closest<HTMLElement>("[data-drag-kind]") ?? null) {
        if (el === moving || moving?.contains(el)) break;
        if (!spec.accepts(el)) continue;
        const r = el.getBoundingClientRect();
        after = y > r.top + r.height / 2;
        el.classList.add(after ? "drop-after" : "drop-before");
        target = el;
        break;
      }
    };
    const tick = () => {
      if (box) {
        const r = box === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect();
        if (y < r.top + EDGE) box.scrollTop -= STEP;
        else if (y > r.bottom - EDGE) box.scrollTop += STEP;
      }
      find();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const move = (ev: PointerEvent) => {
      x = ev.clientX;
      y = ev.clientY;
    };
    const end = (ev: PointerEvent) => {
      cancelAnimationFrame(raf);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      moving?.classList.remove("dragging");
      const done = ev.type === "pointerup" ? target : null;
      clearMarks();
      if (done) spec.drop(done, after);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  });
  return grip;
}
