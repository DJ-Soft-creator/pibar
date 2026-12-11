// Where the quick bar sends (spec 2.3): the target list, the preselection per target mode (day session, last
// session of the bar, new session, pick), the ⇄ switch between the standard and the alternative target, the night
// question of the journal day (spec 2.2) and the QuickTarget a send carries. Extracted from index.ts and extended
// by P6; every pure decision (label, journal day, slot after the switch time) lives in src/shared/barPick.ts.
import { DailyCfg, Project, QuickTarget } from "../shared/api";
import { dayMonth, nightPlan, pickLabel, sentTarget, switchAtOf, type NightAnswer } from "../shared/barPick";
import { slotForBar } from "../shared/barCall";
import { cleanDaily, dailyDate, dailyName, findDailySession } from "../shared/daily";
import { cleanTitle, shortPath } from "../shared/format";
import { t } from "../shared/i18n";
import { mainOf, pathName } from "../shared/subprojects";
import {
  input,
  nightKeep,
  nightNew,
  nightRow,
  nightText,
  restoreHint,
  sendBtn,
  showHint,
  slotBtn,
  slotWrap,
  targetSel,
} from "./dom";
import { loadModels, renderModels, renderPresets } from "./models";
import { fit } from "./size";
import {
  BAR_VALUE,
  bar,
  barTargetHostId,
  barTargetMode,
  isBarPick,
  isPickEmpty,
  PICK_VALUE,
  rememberNight,
  rememberSlot,
  S,
  slotTarget,
  storedNight,
  storedSent,
  storedSlot,
  today,
} from "./state";

const opt = (value: string, label: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
};

/** The project a bar target points at, with its main project and its day settings (a subproject shares both) */
interface TargetProject {
  project: Project;
  main: Project;
  daily: DailyCfg;
  projects: Project[];
}

/** The project of a bar target (null: no target, no mode "day" or no project) */
function projectOf(target: ReturnType<typeof slotTarget>): TargetProject | null {
  const cfg = S.config;
  if (!cfg || target.mode !== "day" || !target.projectId) return null;
  const projects = cfg.projects ?? [];
  const p = projects.find((x) => x.id === target.projectId);
  if (!p) return null;
  const main = mainOf(projects, p) ?? p;
  return { project: p, main, daily: cleanDaily(p.daily ?? main.daily), projects };
}

/** Dotted name of a project ("PiBar.Webapp"), "" when the target has no project */
function projectName(id: string | undefined): string {
  const projects = S.config?.projects ?? [];
  const p = id ? projects.find((x) => x.id === id) : undefined;
  return p ? pathName(projects, p) : "";
}

/** Host name of a target: its project's host, else the host the models are listed for */
function hostName(id: string | undefined): string {
  return S.config?.hosts?.find((h) => h.id === id)?.name ?? "";
}

/**
 * The journal day of a day target (spec 2.2): the stored night answer if there is one, and the night question
 * only when yesterday's day session really exists – otherwise today counts silently.
 */
export function nightInfo(
  target = slotTarget(),
): { date: string; ask: boolean; name: string; answer: NightAnswer | null } | null {
  const tp = projectOf(target);
  if (!tp) return null;
  const now = new Date();
  const answer = storedNight(today());
  const suggested = dailyDate(now, tp.daily, answer);
  const yesterdayName = dailyName(tp.daily.pattern, suggested.date);
  const hasYesterday =
    !suggested.ask ||
    !!findDailySession(
      S.sessions.get(tp.main.hostId) ?? [],
      S.config?.sessionMeta,
      tp.project,
      tp.projects,
      yesterdayName,
    );
  const r = nightPlan(now, tp.daily, { hasYesterday, answer });
  return { date: r.date, ask: r.ask, name: dailyName(tp.daily.pattern, r.date), answer };
}

/** The preselection text of a target (spec 2.3): "📓 2026-12-11_Journal · Projekt", "Neu · Projekt", … */
function labelOf(target: ReturnType<typeof slotTarget>): string {
  const info = target.mode === "day" ? nightInfo(target) : null;
  return pickLabel(target.mode, {
    dayName: info?.name,
    project: projectName(target.projectId),
    host: hostName(barTargetHostId()),
    last: S.sent ? cleanTitle(S.sent.title) : "",
    newWord: t("New"),
    pickWord: t("Choose a session …"),
  });
}

/**
 * The entry the target list shows for the bar's own target, or null when there is none: mode "last" without a
 * session yet (then the bar behaves as before P6 and the user picks a session).
 */
function barEntry(): { value: string; label: string } | null {
  const mode = barTargetMode();
  if (mode === "last" && !S.sent) return null;
  const label = labelOf(slotTarget());
  return { value: mode === "pick" ? PICK_VALUE : BAR_VALUE, label: label || t("Session") };
}

// ---------- target list ----------

/**
 * The target list: the bar's own target first (spec 2.3), then what the bar always offered – the current session,
 * a new session per host, and the pinned and recent sessions. `keepChoice` keeps what the user picked while the
 * bar is open; when the bar opens (or its target setting changes) the configured target is chosen again.
 */
export function renderTargets(keepChoice = true) {
  const prev = targetSel.value;
  const opts: HTMLElement[] = [];
  const entry = barEntry();
  if (entry) opts.push(opt(entry.value, entry.label));
  if (S.active) {
    opts.push(opt("active", `${t("Current")}: ${cleanTitle(S.active.title) || t("Session")}`.slice(0, 60)));
  }
  const gNew = document.createElement("optgroup");
  gNew.label = t("New session");
  for (const h of S.config?.hosts ?? []) gNew.append(opt(`new|${h.id}`, `${t("New")} · ${h.name}`));
  opts.push(gNew);

  // pinned sessions (sessionMeta, see src/main/sessionGroups.ts) get their own group, own names win
  const meta = (hostId: string, path: string) => S.config?.sessionMeta?.[`${hostId}|${path}`] ?? {};
  const all = [...S.sessions.entries()].flatMap(([hostId, list]) => list.map((s) => ({ hostId, s })));
  const group = (label: string, list: typeof all) => {
    if (!list.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const { hostId, s } of list) {
      const host = S.config?.hosts.find((h) => h.id === hostId);
      const o = opt(`sess|${hostId}|${s.path}`, "");
      const name = meta(hostId, s.path).name || s.name || s.title;
      o.textContent = `${cleanTitle(name).slice(0, 44)} · ${host?.name ?? hostId}`;
      o.title = `${s.title}\n${shortPath(s.cwd)}`;
      g.append(o);
    }
    opts.push(g);
  };
  group(
    t("Pinned"),
    all.filter(({ hostId, s }) => meta(hostId, s.path).pinned),
  );
  group(
    t("Recent sessions"),
    all
      .filter(({ hostId, s }) => !meta(hostId, s.path).pinned)
      .sort((a, b) => (b.s.timestamp > a.s.timestamp ? 1 : -1))
      .slice(0, 10),
  );

  targetSel.replaceChildren(...opts);
  const values = [...targetSel.options].map((o) => o.value);
  // a manual choice stays while the bar is open; on opening, the configured target is back (spec 2.3),
  // and without one (mode "last" without a session yet) the first entry as before P6
  const fallback = entry?.value ?? values.find((v) => v.startsWith("new|")) ?? values[0] ?? "";
  const wanted = keepChoice && values.includes(prev) ? prev : fallback;
  targetSel.value = values.includes(wanted) ? wanted : fallback;
  syncSendLock();
  renderNight();
}

/** Sending is locked in the pick mode until a session is chosen (spec 2.3); the hint only changes with the lock
 *  so an error message in the hint line is not overwritten by a re-render */
let locked = false;
export function syncSendLock() {
  const now = isPickEmpty();
  sendBtn.disabled = now;
  if (now === locked) return;
  locked = now;
  if (now) showHint(t("Choose a session in the bar first."));
  else restoreHint();
}

/** When the bar opens (and when the ⇄ switch is used): the configured target is back – a manual choice only
 *  lasts until the bar closes. The ⇄ slot jumps back to the standard target at the switch time (spec 2.3). */
export function applyBarTarget() {
  const cfg = bar();
  const stored = storedSlot();
  // when the day switches decides the reset: the alternative's switch time if there is an alternative, else the standard's
  const switchAt = switchAtOf(S.config?.projects ?? [], cfg.alternative ?? cfg.standard);
  // while a call runs its target holds (spec 1): the switch time does not bring the standard target back then
  const slot = slotForBar(stored, new Date(), switchAt, !!S.callTarget);
  S.slot = slot;
  if (stored && stored.slot !== slot) rememberSlot(slot); // the switch time put the standard target back
  S.sent = storedSent();
  S.touched = false;
  renderSlot();
  renderTargets(false);
}

// ---------- ⇄ standard / alternative ----------

/** The ⇄ switch: only with an alternative target set (spec 2.3), labelled "Standard" or the name of the other */
export function renderSlot() {
  const alt = bar().alternative;
  slotWrap.hidden = !alt;
  if (!alt) return;
  const isStd = S.slot === "standard";
  slotBtn.textContent = `⇄ ${isStd ? t("Standard") : labelOf(alt)}`;
  slotBtn.title = isStd ? t("Switch to the alternative target") : t("Switch to the standard target");
  slotBtn.classList.toggle("set", !isStd);
}

// ---------- night question (spec 2.2) ----------

/** The night question inline in the bar (asked when it opens, not when sending): continue yesterday's day
 *  session or start a new one for today. Only while the rule asks and yesterday's session exists. */
export function renderNight() {
  // only while the bar's own day target is what the send goes to (a manual choice replaces it)
  const info = isBarPick() && barTargetMode() === "day" ? nightInfo() : null;
  nightRow.hidden = !info?.ask;
  if (info?.ask) {
    nightText.textContent = t("Use yesterday's session ({name}) or a new one for today ({today})?", {
      name: dayMonth(info.date),
      today: dayMonth(today()),
    });
    nightKeep.textContent = t("Continue");
    nightNew.textContent = t("New");
  }
  fit();
}

/** Is the night question up right now (the bar's own day target asks and nothing is answered yet)? A call waits
 *  for that answer before it resolves its target (src/quick/call.ts, spec 2.2). */
export function nightPending(): boolean {
  return isBarPick() && barTargetMode() === "day" && !!nightInfo()?.ask;
}

/** What happens after an answer to the night question (a call start waits for it); null = nothing waits */
let nightContinuation: (() => void) | null = null;
export function afterNightAnswer(fn: (() => void) | null) {
  nightContinuation = fn;
}

/** An answer to the night question lasts until the next switch time (stored by the date of the night) */
export function answerNight(answer: NightAnswer) {
  rememberNight(today(), answer);
  renderTargets(); // the day name in the target changes with the answer
  input.focus();
  const go = nightContinuation;
  nightContinuation = null;
  go?.();
}

// ---------- send ----------

/**
 * The target a send carries: the bar's own target for the day and new modes (the main window finds or creates
 * the session, spec 2.3), the session the bar last sent to for the "last" mode, and the manual choice otherwise.
 * null = nothing chosen yet (pick mode) – sending is locked then.
 */
export function resolveTarget(): QuickTarget | null {
  if (isPickEmpty()) return null;
  if (isBarPick()) {
    const mode = barTargetMode();
    if (mode === "last") return sentTarget(S.sent) ?? { kind: "new", hostId: barTargetHostId(), cwd: "~" };
    if (mode === "day") {
      const info = nightInfo();
      return { kind: "bar", slot: S.slot, date: info?.date, night: info?.answer ?? undefined };
    }
    return { kind: "bar", slot: S.slot };
  }
  const v = targetSel.value;
  if (v === "active") return { kind: "active" };
  const [kind, hostId, ...rest] = v.split("|");
  if (kind === "sess") {
    const path = rest.join("|");
    const s = S.sessions.get(hostId)?.find((x) => x.path === path);
    const own = S.config?.sessionMeta?.[`${hostId}|${path}`]?.name;
    return { kind: "session", hostId, path, cwd: s?.cwd ?? "~", title: own || s?.name || s?.title || "" };
  }
  const host = S.config?.hosts.find((h) => h.id === hostId);
  return { kind: "new", hostId, cwd: host?.defaultDir || "~" };
}

/** Listeners of the bar row: the target list, the ⇄ switch and the night question */
export function wireTargets() {
  targetSel.addEventListener("change", () => {
    S.touched = false;
    syncSendLock();
    renderPresets();
    loadModels();
    renderModels();
    renderNight();
    input.focus();
  });
  slotBtn.addEventListener("click", () => {
    rememberSlot(S.slot === "standard" ? "alternative" : "standard");
    applyBarTarget();
    renderPresets();
    loadModels();
    renderModels();
    input.focus();
  });
  nightKeep.addEventListener("click", () => answerNight("keep"));
  nightNew.addEventListener("click", () => answerNight("new"));
}
