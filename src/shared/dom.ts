// DOM helpers for both windows: element builder (h), Markdown rendering, toasts, modals
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { openLink } from "./openExternal";

marked.setOptions({ gfm: true, breaks: false });

export function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- handlers get the concrete event type of their DOM event
type Attrs = Record<string, string | boolean | number | ((ev: any) => void) | undefined>;

/** Keys of T whose fields accept a value of type V, e.g. the free text fields of a settings object */
export type KeysWith<T, V> = { [K in keyof T]-?: V extends T[K] ? K : never }[keyof T];

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === "class") {
      el.className = String(v);
    } else if (v === true) {
      el.setAttribute(k, "");
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

/**
 * Model output is untrusted: no styles, forms or embedded frames. The page's CSP (tauri.conf.json) is the second
 * line of defence, e.g. it blocks remote images that could leak data.
 */
const PURIFY = { FORBID_TAGS: ["style", "form", "iframe", "frame", "object", "embed", "base", "meta", "link"] };

export function renderMarkdown(target: HTMLElement, text: string) {
  const html = marked.parse(text, { async: false }) as string;
  target.innerHTML = DOMPurify.sanitize(html, PURIFY);
  target.querySelectorAll("pre code").forEach((code) => {
    try {
      hljs.highlightElement(code as HTMLElement);
    } catch {
      /* highlighting is optional */
    }
  });
  target.querySelectorAll("a").forEach((a) => {
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    // The WKWebView swallows target=_blank: open through the picker (desktop) or window.open (webapp)
    a.addEventListener("click", (e) => {
      e.preventDefault();
      void openLink(a.href);
    });
  });
}

/** So many notices at once at most; the oldest makes room, an error stays as long as there is a plain one */
const MAX_TOASTS = 3;

/** Notice in the corner. The same text again only keeps the notice that is already there a little longer. */
export function toast(
  msg: string,
  kind: "info" | "err" = "info",
  ms = 5000,
  action?: { label: string; run: () => void },
) {
  const box = $("toasts");
  const shown = [...box.children] as HTMLElement[];
  shown.find((x) => x.dataset.key === `${kind}|${msg}`)?.remove();
  while (box.children.length >= MAX_TOASTS) (box.querySelector(".toast:not(.err)") ?? box.firstElementChild)?.remove();
  const t = h("div", { class: `toast ${kind === "err" ? "err" : ""}`, "data-key": `${kind}|${msg}` }, msg);
  if (action)
    t.append(
      h(
        "button",
        {
          class: "toast-act",
          onclick: () => {
            t.remove();
            action.run();
          },
        },
        action.label,
      ),
    );
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Simple modal dialog. Returns a function that closes it. */
export function openModal(
  title: string,
  body: HTMLElement,
  actions: HTMLElement[],
  /** Called once when the dialog closes, however (button, Escape, click outside) */
  onClose?: () => void,
  /** Extra class on the dialog, e.g. for a wider one (settings) */
  cls?: string,
): () => void {
  const root = $("modal-root");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener("keydown", onKey);
    onClose?.();
  };
  // Only the topmost dialog closes on Escape (a picker opened from a dialog)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && root.lastElementChild === backdrop) close();
  };
  const backdrop = h(
    "div",
    { class: "modal-backdrop", onmousedown: (e: MouseEvent) => e.target === backdrop && close() },
    h(
      "div",
      { class: cls ? `modal ${cls}` : "modal" },
      h("h3", {}, title),
      body,
      h("div", { class: "actions" }, ...actions),
    ),
  );
  root.append(backdrop);
  document.addEventListener("keydown", onKey);
  const first = backdrop.querySelector("input, select, textarea") as HTMLElement | null;
  first?.focus();
  return close;
}

let imageZoomWired = false;

/**
 * Chat images (own attachments, tool screenshots, Markdown images) open in an in-app viewer.
 * `window.open` on a data: URL is swallowed by the WKWebView and blocked by browsers, so the
 * old click did nothing. Delegated: works for images rendered later too. Click on the image
 * toggles fit / original size, click beside it or Escape closes. Idempotent; call once.
 */
export function wireImageZoom() {
  if (imageZoomWired) return;
  imageZoomWired = true;
  document.addEventListener("click", (e) => {
    const img = (e.target as Element | null)?.closest?.("img.msg-img, .md img") as HTMLImageElement | null;
    if (!img || img.closest("a") || !img.src) return;
    e.preventDefault();
    openImageViewer(img.src, img.alt);
  });
}

/** Full-window image viewer above everything; returns a function that closes it */
export function openImageViewer(src: string, alt = ""): () => void {
  const pic = h("img", { src, alt });
  Object.assign(pic.style, {
    maxWidth: "95vw",
    maxHeight: "95vh",
    objectFit: "contain",
    borderRadius: "6px",
    boxShadow: "0 10px 40px rgba(0,0,0,0.5)",
    cursor: "zoom-in",
    margin: "auto",
  });
  const overlay = h("div", { class: "image-viewer", role: "dialog" }, pic);
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "1000",
    background: "rgba(0,0,0,0.8)",
    display: "flex",
    overflow: "auto",
    padding: "2.5vh 2.5vw",
    boxSizing: "border-box",
    cursor: "zoom-out",
  });
  let full = false;
  pic.addEventListener("click", (e) => {
    e.stopPropagation();
    full = !full;
    pic.style.maxWidth = full ? "none" : "95vw";
    pic.style.maxHeight = full ? "none" : "95vh";
    pic.style.cursor = full ? "zoom-out" : "zoom-in";
  });
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close();
  };
  overlay.addEventListener("click", close);
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  return close;
}

let cardToggleWired = false;

/**
 * WebKit (Tauri on macOS, Safari) does not toggle a <details> reliably when its summary has
 * `display: flex`: clicks on the preview text or the empty summary area do nothing, only the
 * label works. Toggle every chat card (thinking, tool, OCR, files) explicitly on summary click.
 * Idempotent; call once from the app shell.
 */
export function wireCardToggle() {
  if (cardToggleWired) return;
  cardToggleWired = true;
  document.addEventListener("click", (e) => {
    const summary = (e.target as Element | null)?.closest?.("details.card > summary");
    const details = summary?.parentElement as HTMLDetailsElement | null;
    if (!details) return;
    e.preventDefault(); // stop the native toggle so it does not flip back
    details.open = !details.open;
  });
}

/** Copy text to the clipboard; falls back to a hidden textarea where the Clipboard API is not allowed */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    /* WebKit may refuse without permission: classic way below */
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("Clipboard not available");
}
