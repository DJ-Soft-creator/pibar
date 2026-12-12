// Target choice of the quick bar: the dropdown (the bar target of the settings first, then the current session, new
// sessions, the last used session, pinned and recent ones), the standard/alternative switch, the night question and the
// QuickTarget a send carries. A manual choice counts until the bar is closed; the next opening shows the target of the
// settings again. Decisions are pure (src/shared/barView.ts, barDay.ts); this file reads and writes the elements.
import { listen } from "@tauri-apps/api/event";
import type { QuickTarget } from "../shared/api";
import { dayView, readNightAnswer, type DayView } from "../shared/barDay";
import { cleanBar } from "../shared/barTarget";
import {
  activeSlot,
  barQuickTarget,
  barSwitchAt,
  choiceValue,
  isExistingChoice,
  parseChoice,
  parseSlotSaved,
  sendBlock,
  setsLast,
  slotTarget,
  type Choice,
  type SendBlock,
  type Slot,
} from "../shared/barView";
import { collectTarget } from "../shared/collectRules";
import { inNight, nightKey, type NightAnswer } from "../shared/daily";
import { cleanTitle, shortPath } from "../shared/format";
import { t } from "../shared/i18n";
import { LAST_TARGET, lastSent, rememberSent } from "./lastSession";
import { fresh, listsOpened, onListsChange, sessions, waitForList } from "./lists";
import { renderNight, wireNight } from "./night";
import { $, bar, input, store, target } from "./state";
import { fit } from "./window";

const SLOT = "pibar.quick.slot";

const slotBtn = $("q-slot") as HTMLButtonElement;
let activeSession: { hostId: string; path: string | null; title: string } | null = null;
/** The entry picked by hand since the bar opened */
let manual: string | null = null;
/** The last send came from an entry whose session the bar remembers once it knows it (quick-sent) */
let awaitingSent = false;
let shown = "";
let onChange: () => void = () => {};
let afterNight: () => void = () => {};

const cfgOf = () => cleanBar(bar.config?.ui.bar);
const projectsOf = () => bar.config?.projects ?? [];

/** What follows a change of the selected entry (preset and models of the new target) */
export function onTargetChange(fn: () => void) {
  onChange = fn;
}

/** What follows the answer to the night question (a call waited for it before it starts) */
export function onNightAnswered(fn: () => void) {
  afterNight = fn;
}

/** The bar was opened: forget the manual choice and the session lists of the last time as proof */
export function targetsOpened() {
  manual = null;
  listsOpened();
}

export function setActiveSession(s: typeof activeSession) {
  activeSession = s;
  renderTargets();
}

// ---------- The active target (standard or alternative) ----------

export function currentSlot(now = new Date()): Slot {
  const cfg = cfgOf();
  return activeSlot(parseSlotSaved(store(SLOT)), cfg, now, barSwitchAt(cfg, projectsOf()));
}

function dayFor(slot: Slot, now: Date) {
  const tgt = slotTarget(cfgOf(), slot);
  if (tgt?.mode !== "day") return null;
  return dayView({
    target: tgt,
    projects: projectsOf(),
    metas: bar.config?.sessionMeta ?? {},
    sessionsOf: (hostId) => (fresh.has(hostId) ? sessions.get(hostId) : undefined),
    now,
    answer: readNightAnswer(now, store),
  });
}

/** The day view of the selected entry when it is a day target that works */
function selectedDay(now = new Date()): DayView | null {
  const c = parseChoice(target.value);
  const v = c.kind === "bar" ? dayFor(c.slot, now) : null;
  return typeof v === "object" ? v : null;
}

function altName(): string {
  const alt = cfgOf().alternative;
  if (!alt) return "";
  const p = alt.projectId ? projectsOf().find((x) => x.id === alt.projectId) : undefined;
  if (p) return p.name;
  return alt.mode === "new" ? t("New") : alt.mode === "last" ? t("Last used session") : t("Choose a session …");
}

/** The label of the bar target in the dropdown: "📓 2026-12-11_Journal · Project" or "New · Project" */
function barLabel(slot: Slot, now: Date): string {
  const tgt = slotTarget(cfgOf(), slot) ?? cfgOf().standard;
  if (tgt.mode === "day") {
    const v = dayFor(slot, now);
    if (v === "no-project") return t("Day session: choose a project in Settings → PiBar");
    if (v === "project-gone") return t("Day session: the project no longer exists");
    return v ? `📓 ${v.name} · ${v.project.name}` : "";
  }
  const p = tgt.projectId ? projectsOf().find((x) => x.id === tgt.projectId) : undefined;
  return `${t("New")} · ${p?.name ?? bar.config?.hosts[0]?.name ?? ""}`;
}

/** The value the dropdown starts with for the active target */
function preselect(slot: Slot): string {
  const tgt = slotTarget(cfgOf(), slot) ?? cfgOf().standard;
  switch (tgt.mode) {
    case "day":
    case "new":
      return choiceValue({ kind: "bar", slot });
    case "pick":
      return "pick";
    default:
      return store(LAST_TARGET) ?? "";
  }
}

// ---------- Questions the models module asks ----------

/** The preset of the bar target's settings, for a new session (an unknown or deleted preset gives undefined) */
export function targetPreset(): string | undefined {
  const c = parseChoice(target.value);
  if (c.kind !== "bar") return undefined;
  const id = slotTarget(cfgOf(), c.slot)?.preset;
  return id && bar.config?.presets?.some((p) => p.id === id) ? id : undefined;
}

/** The message goes to a session that exists already (a day session only when it is not known to be missing) */
export function existingTarget(): boolean {
  const c = parseChoice(target.value);
  if (c.kind !== "bar") return isExistingChoice(c);
  const day = selectedDay();
  return !!day && day.exists !== false;
}

export function targetHostId(): string | undefined {
  const c = parseChoice(target.value);
  switch (c.kind) {
    case "active":
      return activeSession?.hostId;
    case "new":
    case "sess":
    case "tab":
      return c.hostId || undefined;
    case "bar": {
      const tgt = slotTarget(cfgOf(), c.slot);
      const p = tgt?.projectId ? projectsOf().find((x) => x.id === tgt.projectId) : undefined;
      return p?.hostId ?? bar.config?.hosts[0]?.id;
    }
    default:
      return undefined;
  }
}

// ---------- Dropdown ----------

const option = (value: string, label: string, title?: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  if (title) o.title = title;
  return o;
};

export function renderTargets() {
  const now = new Date();
  const cfg = cfgOf();
  const slot = currentSlot(now);
  const tgt = slotTarget(cfg, slot) ?? cfg.standard;
  const opts: HTMLElement[] = [];
  if (tgt.mode === "day" || tgt.mode === "new") {
    opts.push(option(choiceValue({ kind: "bar", slot }), barLabel(slot, now).slice(0, 70)));
  } else if (tgt.mode === "pick") {
    opts.push(option("pick", t("Choose a session …")));
  }
  if (activeSession) {
    opts.push(option("active", `${t("Current")}: ${cleanTitle(activeSession.title) || t("Session")}`.slice(0, 60)));
  }
  const gNew = document.createElement("optgroup");
  gNew.label = t("New session");
  for (const h of bar.config?.hosts ?? []) gNew.append(option(`new|${h.id}`, `${t("New")} · ${h.name}`));
  opts.push(gNew);

  // pinned sessions (sessionMeta, see src/main/sessionGroups.ts) get their own group, own names win
  const meta = (hostId: string, path: string) => bar.config?.sessionMeta?.[`${hostId}|${path}`] ?? {};
  const all = [...sessions.entries()].flatMap(([hostId, list]) => list.map((s) => ({ hostId, s })));
  const pinned = all.filter(({ hostId, s }) => meta(hostId, s.path).pinned);
  const recent = all
    .filter(({ hostId, s }) => !meta(hostId, s.path).pinned)
    .sort((a, b) => (b.s.timestamp > a.s.timestamp ? 1 : -1))
    .slice(0, 10);
  const group = (label: string, list: typeof all) => {
    if (!list.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const { hostId, s } of list) {
      const host = bar.config?.hosts.find((h) => h.id === hostId);
      const name = meta(hostId, s.path).name || s.name || s.title;
      g.append(
        option(
          `sess|${hostId}|${s.path}`,
          `${cleanTitle(name).slice(0, 44)} · ${host?.name ?? hostId}`,
          `${s.title}\n${shortPath(s.cwd)}`,
        ),
      );
    }
    opts.push(g);
  };
  group(t("Pinned"), pinned);
  group(t("Recent sessions"), recent);
  target.replaceChildren(...opts);

  // the session the bar sent to last, when the lists do not show it (a new one, maybe without a file yet)
  const values = [...target.options].map((o) => o.value);
  const last = lastSent();
  if (last && !values.includes(last.value)) {
    const host = bar.config?.hosts.find((h) => h.id === last.hostId)?.name ?? last.hostId;
    const g = document.createElement("optgroup");
    g.label = t("Last used session");
    g.append(option(last.value, `${cleanTitle(last.title) || t("Session")} · ${host}`.slice(0, 60)));
    target.insertBefore(g, gNew);
    values.push(last.value);
  }
  target.value =
    [manual, preselect(slot)].find((v) => !!v && values.includes(v)) ??
    values.find((v) => v.startsWith("new|")) ??
    values[0] ??
    "";
  update(now);
}

/** What depends on the selected entry: the switch button, the night question, preset and models */
function update(now: Date) {
  const cfg = cfgOf();
  const slot = currentSlot(now);
  slotBtn.hidden = !cfg.alternative;
  if (cfg.alternative) {
    const on = slot === "alternative";
    slotBtn.classList.toggle("set", on);
    slotBtn.textContent = `⇄ ${on ? altName() : t("Standard")}`;
    slotBtn.title = on
      ? t("Back to the standard target")
      : t("Switch to the alternative target: {name}", { name: altName() });
  }
  const day = selectedDay(now);
  renderNight(day);
  shown = signature(now);
  onChange();
  fit();
}

/** What the dropdown shows depends on this; when it changes by itself (day or switch time passes) the bar redraws */
function signature(now: Date): string {
  const c = parseChoice(target.value);
  const d = c.kind === "bar" ? dayFor(c.slot, now) : null;
  return [currentSlot(now), target.value, typeof d === "object" && d ? `${d.date}|${d.ask}|${d.pending}` : ""].join(
    "#",
  );
}

/** A minute passed: redraw when the day or the switch time changed what the bar shows (a pinned bar stays open all night) */
export function tick() {
  if (shown && signature(new Date()) !== shown) renderTargets();
}

// ---------- Sending ----------

/** Answer the night question: kept until the day changes */
function answerNight(a: NightAnswer) {
  store(nightKey(new Date()), a);
  renderTargets();
  input.focus();
  afterNight();
}

/** The target a message goes to, or what has to happen first (choose a session, answer the night question) */
export async function prepareSend(): Promise<{ target: QuickTarget; choice: Choice } | { block: SendBlock }> {
  let now = new Date();
  let day = selectedDay(now);
  let choice = parseChoice(target.value);
  if (sendBlock(choice, day) === "loading" && day) {
    // the night question depends on the session list: wait for it, then look again
    await waitForList(day.main.hostId);
    renderTargets();
    now = new Date();
    day = selectedDay(now);
    choice = parseChoice(target.value);
    // a list that did not come must not hold the message back
    if (day?.pending) day = { ...day, pending: false };
  }
  const block = sendBlock(choice, day);
  if (block) return { block };

  const sent = (q: QuickTarget) => ({ target: q, choice });
  switch (choice.kind) {
    case "active":
      return sent({ kind: "active" });
    case "sess": {
      const s = sessions.get(choice.hostId)?.find((x) => x.path === choice.path);
      const own = bar.config?.sessionMeta?.[`${choice.hostId}|${choice.path}`]?.name;
      return sent({
        kind: "session",
        hostId: choice.hostId,
        path: choice.path,
        cwd: s?.cwd ?? lastSent()?.cwd ?? "~",
        title: own || s?.name || s?.title || "",
      });
    }
    case "tab": {
      const last = lastSent();
      const same = last?.value === target.value;
      return sent({
        kind: "tab",
        key: choice.key,
        hostId: choice.hostId,
        ...(same ? { cwd: last.cwd, title: last.title } : {}),
      });
    }
    case "bar": {
      const answer = day && inNight(now, day.daily) ? readNightAnswer(now, store) : undefined;
      return sent(barQuickTarget(choice.slot, day, answer));
    }
    case "new": {
      const host = bar.config?.hosts.find((h) => h.id === choice.hostId);
      return sent({ kind: "new", hostId: choice.hostId, cwd: host?.defaultDir || "~" });
    }
    default:
      return { block: "pick" }; // nothing chosen (already caught above)
  }
}

/** A message was sent from this entry: remember it as the last one (the dropdown entries only), and where it really went */
export function noteSend(choice: Choice) {
  if (setsLast(choice)) store(LAST_TARGET, target.value);
  awaitingSent = choice.kind === "new" || choice.kind === "tab";
}

/**
 * The target a note is stored for (the message is not sent now): "Current session" is pinned to the session open now,
 * since that is another one by the time the note goes out. null = it cannot be pinned (a session without a file yet).
 */
export function pinnedTarget(q: QuickTarget): QuickTarget | null {
  const a = activeSession;
  const cwd = (a && sessions.get(a.hostId)?.find((s) => s.path === a.path)?.cwd) || "~";
  return collectTarget(q, a, cwd);
}

/** A note was stored from this entry: it counts as the last one like a send does (the dropdown entries only) */
export function noteCollected(choice: Choice) {
  if (setsLast(choice)) store(LAST_TARGET, target.value);
}

// ---------- Wiring ----------

export function wireTargets() {
  target.addEventListener("change", () => {
    manual = target.value;
    bar.touched = false;
    update(new Date());
    input.focus();
  });
  slotBtn.addEventListener("click", () => {
    const next: Slot = currentSlot() === "alternative" ? "standard" : "alternative";
    store(SLOT, JSON.stringify({ slot: next, at: Date.now() }));
    manual = null;
    bar.touched = false;
    renderTargets();
    input.focus();
  });
  wireNight(answerNight);
  onListsChange(renderTargets);
  // quick-sent: the session a message really went to; a new session (or one without a file) becomes the last one
  listen<QuickTarget>("quick-sent", (e) => {
    if (!awaitingSent) return;
    awaitingSent = false;
    rememberSent(e.payload);
  }).catch(() => {});
}
