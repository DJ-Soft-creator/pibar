// Opening links from the chat: on the desktop a browser/PDF-viewer picker (the WKWebView swallows target=_blank),
// in a browser (webapp) a normal window.open. The choice per kind is remembered for the app session only (module
// memory, nothing persisted). dom.ts imports openLink and this module imports dom's helpers — an ESM cycle that
// is fine because nothing runs at module level besides the Map below.
import { api, type OpenApp } from "./api";
import { errMsg, h, openModal, toast } from "./dom";
import { t } from "./i18n";

export type OpenKind = "web" | "pdf";

/** "pdf" when the URL path (without query/hash, case-insensitive) ends in .pdf, else "web"; broken URLs are "web" */
export function kindForUrl(url: string): OpenKind {
  try {
    return new URL(url).pathname.toLowerCase().endsWith(".pdf") ? "pdf" : "web";
  } catch {
    return "web";
  }
}

// Remembered choice per kind: OpenApp = that app, null = system default, no entry = ask again.
const remembered = new Map<OpenKind, OpenApp | null>();

/** For tests and the picker: the remembered choice of a kind (undefined = none, null = system default) */
export function _getRemembered(kind: OpenKind): OpenApp | null | undefined {
  return remembered.get(kind);
}

/** Remember the choice for this app session (null = system default) */
export function _setRemembered(kind: OpenKind, app: OpenApp | null): void {
  remembered.set(kind, app);
}

/** Forget the choice of a kind, so the next link asks again */
export function _forget(kind: OpenKind): void {
  remembered.delete(kind);
}

/** Tauri v2 injects __TAURI_INTERNALS__ into the WebView; the webapp runs in a real browser without it */
function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Open a chat link: picker or remembered app on the desktop, window.open in a browser */
export async function openLink(url: string): Promise<void> {
  if (!isDesktop()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return; // not a URL we could open
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return; // other schemes stay with the WebView
  const kind = kindForUrl(url);
  const choice = remembered.get(kind);
  if (choice !== undefined) {
    await openWith(url, kind, choice, true);
    return;
  }
  await showPicker(url, kind);
}

/** Open through Rust; with a remembered choice a toast offers to change it */
async function openWith(url: string, kind: OpenKind, app: OpenApp | null, offerChange: boolean): Promise<void> {
  try {
    await api.openExternal(url, app ? app.path : null);
  } catch (e) {
    toast(errMsg(e), "err");
    return;
  }
  if (offerChange)
    toast(t("Opened with {name}", { name: app?.name ?? t("System default") }), "info", 5000, {
      label: t("Change"),
      run: () => {
        _forget(kind);
        void showPicker(url, kind);
      },
    });
}

/** Vertical list of apps (system default first), a "remember" checkbox (on by default) and Cancel */
async function showPicker(url: string, kind: OpenKind): Promise<void> {
  let close: () => void = () => {};
  const list = h("div", { class: "open-app-list" });
  const remember = h("input", { type: "checkbox", checked: true });
  const pick = (app: OpenApp | null) => {
    close();
    if (remember.checked) _setRemembered(kind, app);
    void openWith(url, kind, app, false);
  };
  const appButton = (name: string, app: OpenApp | null) =>
    h("button", { type: "button", class: "open-app-btn", onclick: () => pick(app) }, name);
  list.append(appButton(t("System default"), null));
  const body = h("div", {}, list, h("label", { class: "check" }, remember, t("Remember choice for this session")));
  close = openModal(kind === "pdf" ? t("Open PDF in…") : t("Open link in…"), body, [
    h("button", { type: "button", onclick: () => close() }, t("Cancel")),
  ]);
  try {
    const apps = await api.openListApps(kind);
    for (const app of apps) list.append(appButton(app.name, app));
  } catch (e) {
    toast(errMsg(e), "err"); // the system default button still works
  }
}
