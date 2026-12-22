// The bar's target row (spec 2.3): the dropdown with the configured target on top – the day session, the session
// the bar sent to last, the project or "choose in the bar" – and the usual manual choices below it (current
// session, new per host, pinned, recent). The ⇄ switch appears only when an alternative target is set, and the
// night question (spec 2.2) sits inline in the bar while it is due.
//
// A manual choice lasts until the bar closes (spec 2.3), so nothing about it is stored anywhere; the session sent
// to last comes from `quick-sent` of the main window (state.last). The settings stay the truth: this file only
// draws what src/quick/pick.ts worked out.

import { cleanBar } from "../shared/barTarget";
import { CONFIGURED, hasAlternative, parseValue, placeOf, targetLabel, type BarSlot } from "../shared/barPick";
import { cleanTitle, shortPath } from "../shared/format";
import { t } from "../shared/i18n";
import { pathName } from "../shared/subprojects";
import { fillSelect, nightKeep, nightNew, nightRow, nightText, sendBtn, setHint, switchBtn, target } from "./dom";
import type { PickPlan } from "./pick";
import { state } from "./state";

const option = (value: string, label: string, title?: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  if (title) o.title = title;
  return o;
};

/** What the ⇄ switch is labelled: "⇄ Standard" on the standard target, the name of the alternative on it */
function slotName(slot: BarSlot): string {
  if (slot !== "alternative") return t("Standard");
  const alt = cleanBar(state.config?.ui.bar).alternative;
  return alt ? targetLabel(alt, state.config?.projects ?? []) : t("Standard");
}

/** The dropdown: the configured target first, then the manual choices as they were in 2.0.0 */
export function renderTarget(plan: PickPlan) {
  const opts: HTMLElement[] = [option(CONFIGURED, plan.label || t("Choose in the bar"))];
  if (state.activeSession) {
    opts.push(
      option("active", `${t("Current")}: ${cleanTitle(state.activeSession.title) || t("Session")}`.slice(0, 60)),
    );
  }
  const gNew = document.createElement("optgroup");
  gNew.label = t("New session");
  for (const h of state.config?.hosts ?? []) gNew.append(option(`new|${h.id}`, `${t("New")} · ${h.name}`));
  opts.push(gNew);

  const projects = state.config?.projects ?? [];
  const gProj = document.createElement("optgroup");
  gProj.label = t("New session in a project");
  for (const p of projects)
    if (placeOf({ mode: "new", projectId: p.id }, projects).dir)
      gProj.append(option(`proj|${p.id}`, `${t("New")} · ${pathName(projects, p)}`));
  if (gProj.childElementCount) opts.push(gProj);

  // pinned sessions (sessionMeta, see src/main/sessionGroups.ts) get their own group, own names win
  const meta = (hostId: string, path: string) => state.config?.sessionMeta?.[`${hostId}|${path}`] ?? {};
  const all = [...state.sessions.entries()].flatMap(([hostId, list]) => list.map((s) => ({ hostId, s })));
  const group = (label: string, list: { hostId: string; s: (typeof all)[number]["s"] }[]) => {
    if (!list.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const { hostId, s } of list) {
      const host = state.config?.hosts.find((h) => h.id === hostId);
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
  // the choice is an older session that is in none of the groups: it still has to be shown, the bar sends there
  const picked = parseValue(plan.value);
  const has = opts.some((o) =>
    [o, ...o.querySelectorAll("option")].some((x) => (x as HTMLOptionElement).value === plan.value),
  );
  if (!has && picked.kind === "session" && picked.path) {
    const s = state.sessions.get(picked.hostId)?.find((x) => x.path === picked.path);
    const name = meta(picked.hostId, picked.path).name || s?.name || s?.title || t("Session");
    opts.splice(1, 0, option(plan.value, cleanTitle(name).slice(0, 60)));
  }
  // the plan says what is selected: the manual choice while it lasts, the configured target otherwise
  fillSelect(target, opts, plan.value);
}

/** The ⇄ switch: only with an alternative target, labelled "⇄ Standard" or the name of the alternative */
export function renderSwitch(plan: PickPlan) {
  if (!hasAlternative(state.config?.ui.bar)) {
    switchBtn.hidden = true;
    return;
  }
  switchBtn.hidden = false;
  switchBtn.textContent = `⇄ ${slotName(plan.slot)}`;
  switchBtn.title = t("Switch between the standard target and the alternative one");
  switchBtn.classList.toggle("on", plan.slot === "alternative");
  switchBtn.setAttribute("aria-pressed", String(plan.slot === "alternative"));
}

/** The night question inline while it is due (spec 2.2), with the two answers [Continue] [New] */
export function renderNight(plan: PickPlan) {
  if (!plan.ask || !plan.day) {
    nightRow.hidden = true;
    return;
  }
  nightRow.hidden = false;
  nightText.textContent = t("Continue yesterday's session ({yesterday}) or start a new one for today ({today})?", {
    yesterday: plan.day.yesterday,
    today: plan.day.today,
  });
}

/**
 * The send button follows the target: blocked with its reason while the bar cannot send (spec 2.3). The reason
 * stays in the hint line only while it is the one that counts, so a redraw does not wipe a note or an error the
 * user is still reading.
 */
let keptHint = "";
export function renderSend(plan: PickPlan) {
  sendBtn.disabled = !!plan.blocked;
  sendBtn.title = plan.blocked || t("Send (Enter)");
  if (plan.blocked === keptHint) return;
  keptHint = plan.blocked;
  setHint(plan.blocked);
}

/** What the bar draws from the user's actions on the target row */
export interface TargetHandlers {
  /** The dropdown changed: `CONFIGURED` means "back to the configured target" */
  pick(value: string): void;
  /** ⇄ pressed */
  switchSlot(): void;
  /** The night question answered */
  night(answer: "keep" | "new"): void;
}

export function wireTargets(h: TargetHandlers) {
  target.addEventListener("change", () => h.pick(target.value));
  switchBtn.addEventListener("click", () => h.switchSlot());
  nightKeep.addEventListener("click", () => h.night("keep"));
  nightNew.addEventListener("click", () => h.night("new"));
}
