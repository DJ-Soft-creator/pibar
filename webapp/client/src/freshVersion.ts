// A webapp on the iPhone home screen stays in memory for days: iOS brings the old page back instead of loading it
// again, so a deploy did not show until the app was closed. Whenever the page comes back (or the server does, after a
// deploy) this compares the files the server names now with the ones that run here. Is there something newer, the
// page loads itself again when nothing gets lost, otherwise a bar offers it.
import { h } from "@shared/dom";
import { t } from "@shared/i18n";
import { buildOf, nextStep } from "./freshVersionPlan";

/** Remembers which version was already loaded for, so a page that stays old never reloads in a circle */
const TRIED_KEY = "pibar.reloaded-for";

/** The build this page was loaded from – taken at the start, later chunks add their own files to the head */
const running = buildOf(document.head.innerHTML);

function tried(): string {
  try {
    return sessionStorage.getItem(TRIED_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Nothing typed, no dialog, no call, no attachment: loading the page again loses nothing */
function safeToReload(): boolean {
  const typed = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input[type=text], input[type=search], input[type=password]")].some(
    (x) => x.value.trim() !== "",
  );
  return !typed && !document.querySelector("#modal-root > *, .call-bar, .chip, .vi-mic.rec");
}

function reload(served: string) {
  try {
    sessionStorage.setItem(TRIED_KEY, served);
  } catch {
    return offer(served); // without a note it could go round in circles
  }
  location.reload();
}

function offer(served: string) {
  if (document.querySelector(".new-version")) return;
  document.body.append(
    h("button", { type: "button", class: "new-version", onclick: () => reload(served) }, t("New version – tap to load")),
  );
}

let checking = false;

/** Ask the server once; offline or behind a login page nothing happens */
export async function checkVersion(): Promise<void> {
  if (checking || !running) return;
  checking = true;
  try {
    const res = await fetch("/index.html", { cache: "no-store" });
    if (!res.ok) return;
    const served = buildOf(await res.text());
    const step = nextStep(running, served, tried(), safeToReload());
    if (step === "reload") reload(served);
    else if (step === "offer") offer(served);
  } catch {
    /* offline: the next time */
  } finally {
    checking = false;
  }
}

/** Check when the page comes back to the front; main.ts also checks when the connection is there again */
export function watchVersion() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkVersion();
  });
  window.addEventListener("pageshow", () => void checkVersion());
}
