// Dialog to create or edit a project or subproject (AppConfig.projects): name, host and folder (main projects only),
// preset, view, context mode, Pi's system prompt (default, own, none), the project specification, the colour names
// and – for a main project – its day sessions (Project.daily, spec 2.2/2.3: switch, name pattern, night rule).
// A subproject inherits each setting from its parent unless "Inherit" is cleared (src/shared/subprojects.ts);
// the day sessions are not inherited – only a main project has them.
// The project list itself is drawn in projects.ts.
import { type DailyCfg, type Project } from "../shared/api";
import { VIEWS, isChatMode } from "../shared/chatViews";
import { isContextMode } from "../shared/contextMode";
import { h, openModal, toast } from "../shared/dom";
import { DEFAULT_DAILY_PATTERN, NIGHT_RULES, cleanDaily, dailyName, switchMinutes } from "../shared/daily";
import { baseName, shortPath } from "../shared/format";
import { type Msg, t } from "../shared/i18n";
import { isSystemPromptChoice, SYSTEM_PROMPTS, systemPromptLabel } from "../shared/projectPrompt";
import { cleanColorLabels, COLOR_NAMES, COLORS } from "../shared/sessionColors";
import {
  descendants,
  mainOf,
  ownsSetting,
  PROJECT_SETTINGS,
  resolveProject,
  type ProjectSetting,
} from "../shared/subprojects";
import { folderField } from "./folderPicker";
import { sessionColorEditor } from "./sessionColorSettings";
import { defaultHostId, renderHosts } from "./sessions";
import { saveConfig, state } from "./state";

/** Field of the dialog to edit first */
export type ProjectField = "name" | "dir" | "preset" | "view" | "mode" | "system" | "spec" | "colors";

/** Label of Pi's system prompt chosen for a project, for its menu */
export function systemPromptName(p: Project): string {
  return t(systemPromptLabel(p));
}

/** Labels of the three night rules (spec 2.2) */
const NIGHT_LABELS: Record<DailyCfg["night"], Msg> = {
  ask: "Ask once a night",
  keep: "Continue the previous day",
  new: "Start a new session at midnight",
};

/** A select with "Default of the settings" first */
function choice(options: [string, string][], value: string | undefined): HTMLSelectElement {
  return h(
    "select",
    {},
    h("option", { value: "", selected: !value }, t("Default of the settings")),
    ...options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)),
  ) as HTMLSelectElement;
}

/**
 * Create a project or change it; with `parent` (or an existing subproject) the dialog edits a subproject. A main
 * project needs a folder: sessions that run there appear under the project, and a new session started from the
 * project runs there. `focus` picks the field to edit first.
 */
export function projectDialog(existing?: Project, hostId?: string, focus: ProjectField = "name", parent?: Project) {
  const hosts = state.config.hosts;
  if (!hosts.length) return toast(t("Add a host first in the settings."), "err");
  const list = (state.config.projects ??= []);
  const up = parent ?? (existing?.parentId ? list.find((x) => x.id === existing.parentId) : undefined);
  const sub = !!up;
  const main = up ? mainOf(list, up) : undefined;
  if (sub && !main) return toast(t("The parent project is gone."), "err");
  // what the parent hands down (its own settings or what it inherits itself)
  const inherited = up ? resolveProject(list, up) : undefined;
  const ownNow = (s: ProjectSetting) => (existing ? ownsSetting(existing, s) : !sub);
  const start = existing?.hostId ?? hostId ?? defaultHostId() ?? hosts[0].id;
  const inName = h("input", {
    type: "text",
    value: existing?.name ?? "",
    placeholder: sub ? t("e.g. Webapp or 1.2") : t("e.g. PiBar"),
  }) as HTMLInputElement;
  const selHost = h(
    "select",
    {},
    ...hosts.map((x) => h("option", { value: x.id, selected: x.id === start }, x.name)),
  ) as HTMLSelectElement;
  const inDir = h("input", { type: "text", value: existing?.dir ?? "", placeholder: "~/project" }) as HTMLInputElement;
  // the value a field starts with: an inherited setting shows the parent's
  const from = (s: ProjectSetting): Project | undefined => (ownNow(s) ? existing : inherited);
  // fixed inference preset: every session started from the project begins with this model and thinking level
  const presets = state.config.presets ?? [];
  const selPreset = choice(
    presets.map((x) => [x.id, x.name]),
    from("preset")?.preset,
  );
  selPreset.disabled = !presets.length;
  // default chat view of the sessions here: they start with it until one is switched in the header
  const view = from("view")?.view;
  const selView = choice(
    VIEWS.map(([v, label]) => [v, t(label)]),
    isChatMode(view) ? view : "",
  );
  // default context mode of the sessions here (Pi extension mode-guard): private = full, public = reduced context
  const mode = from("contextMode")?.contextMode;
  const selMode = choice(
    [
      ["private", t("Private – full context")],
      ["public", t("Public – reduced context")],
    ],
    isContextMode(mode) ? mode : "",
  );
  // notification for the sessions here (spec 2.7): standard (session → project → ui.notifyDone), on or off;
  // a subproject inherits it like the preset unless it keeps its own (PROJECT_SETTINGS)
  const notifyNow = from("notify")?.notify;
  const selNotify = h(
    "select",
    {},
    h("option", { value: "", selected: notifyNow !== "on" && notifyNow !== "off" }, t("Default")),
    h("option", { value: "on", selected: notifyNow === "on" }, t("On")),
    h("option", { value: "off", selected: notifyNow === "off" }, t("Off")),
  ) as HTMLSelectElement;
  const row = (label: string, el: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), el);
  const hint = (text: string) => h("p", { class: "hint" }, text);
  // day sessions (journal) of a main project (spec 2.2/2.3): a switch, then the pattern, the switch time, the
  // night rule and the name for today. A subproject has none of its own – the main project's day session is used.
  const dailyNow: DailyCfg | undefined = existing?.daily;
  const dailyOn = h("input", { type: "checkbox", checked: !!dailyNow, style: "width:auto" }) as HTMLInputElement;
  const inPattern = h("input", {
    type: "text",
    value: cleanDaily(dailyNow).pattern,
    placeholder: DEFAULT_DAILY_PATTERN,
    "data-testid": "daily-pattern",
  }) as HTMLInputElement;
  const inSwitchAt = h("input", {
    type: "time",
    value: cleanDaily(dailyNow).switchAt,
    step: "300",
    "data-testid": "daily-switch",
  }) as HTMLInputElement;
  const selNight = h(
    "select",
    { "data-testid": "daily-night" },
    ...NIGHT_RULES.map((n) =>
      h("option", { value: n, selected: cleanDaily(dailyNow).night === n }, t(NIGHT_LABELS[n])),
    ),
  ) as HTMLSelectElement;
  const dailyPreview = h("p", { class: "hint", "data-testid": "daily-preview" }, "");
  const dailyBox = h(
    "div",
    { "data-testid": "daily-box" },
    row(t("Name of a day session"), inPattern),
    hint(
      t("Tokens YYYY, MM and DD are filled in with the date – today would be {example}.", {
        example: "2026-12-11_Journal",
      }),
    ),
    row(t("Day changes at"), inSwitchAt),
    hint(t("Until that time a message still belongs to the previous day.")),
    row(t("At night"), selNight),
    hint(t("00:00 … {time}: ask once, keep the previous day's session, or start a new one.", { time: "06:00" })),
    dailyPreview,
  );
  const dailyShow = () => {
    dailyBox.style.display = dailyOn.checked ? "" : "none";
    // the name for today, so the pattern can be tried out right away
    const name = dailyName(inPattern.value, new Date());
    dailyPreview.textContent = `${t("Today")}: ${name}`;
  };
  dailyOn.addEventListener("change", dailyShow);
  inPattern.addEventListener("input", dailyShow);

  // own colour of the project in the session list (rail and heading band)
  const selColor = h(
    "select",
    {},
    h("option", { value: "", selected: !existing?.color }, t("No colour")),
    ...COLORS.map((c) => h("option", { value: c, selected: c === existing?.color }, t(COLOR_NAMES[c] ?? "No colour"))),
  ) as HTMLSelectElement;
  // Pi's own system prompt: kept (the specification is appended), replaced by the project's own one, or none
  const promptFrom = from("systemPrompt");
  const current: string =
    promptFrom?.systemPrompt && isSystemPromptChoice(promptFrom.systemPrompt) ? promptFrom.systemPrompt : "";
  const selSystem = h(
    "select",
    {},
    ...SYSTEM_PROMPTS.map(([v, label]) => h("option", { value: v, selected: v === current }, t(label))),
  ) as HTMLSelectElement;
  const inCustom = h(
    "textarea",
    { rows: 8, placeholder: t("e.g. You are a careful senior developer. Answer briefly and in German. …") },
    promptFrom?.customPrompt ?? "",
  ) as HTMLTextAreaElement;
  const customRow = h("div", { class: "row" }, h("label", {}, t("Own system prompt")), inCustom);
  const showCustom = () => (customRow.style.display = selSystem.value === "custom" ? "" : "none");
  showCustom();
  selSystem.addEventListener("change", showCustom);
  // project specification: part of Pi's system prompt in every session of the project
  const inSpec = h(
    "textarea",
    {
      rows: 10,
      placeholder: t(
        "e.g. goal, tech stack, conventions, what to avoid – Pi gets this in every session of the project",
      ),
    },
    existing?.spec ?? "",
  ) as HTMLTextAreaElement;
  // own names of the session colours: over those of the settings, colour by colour
  const colors = sessionColorEditor({
    initial: cleanColorLabels(from("colors")?.colorLabels),
    fallback: cleanColorLabels(state.config.ui.sessionColorLabels),
    hint: t(
      'Own names of the session colours in this project (1–3 words, e.g. "Bug"). An empty field keeps the name of the settings.',
    ),
  });
  const colorBox = h(
    "details",
    {
      class: "proj-colors",
      open: focus === "colors" || Object.keys(cleanColorLabels(from("colors")?.colorLabels)).length > 0,
    },
    h("summary", {}, t("Colour names")),
    colors.el,
  ) as HTMLDetailsElement;

  // a subproject: one "Inherit" switch per setting; an inherited field shows the parent's value and is locked
  const inherit = new Map<ProjectSetting, HTMLInputElement>();
  const lock: Record<ProjectSetting, (off: boolean) => void> = {
    preset: (off) => {
      selPreset.disabled = off || !presets.length;
      if (off) selPreset.value = inherited?.preset ?? "";
    },
    view: (off) => {
      selView.disabled = off;
      if (off) selView.value = inherited?.view ?? "";
    },
    contextMode: (off) => {
      selMode.disabled = off;
      if (off) selMode.value = inherited?.contextMode ?? "";
    },
    systemPrompt: (off) => {
      selSystem.disabled = off;
      inCustom.disabled = off;
      if (off) {
        const v = inherited?.systemPrompt;
        selSystem.value = isSystemPromptChoice(v) ? v : "";
        inCustom.value = inherited?.customPrompt ?? "";
        showCustom();
      }
    },
    // the specification stays editable: inheriting means the parents' come first
    spec: () => {},
    colors: (off) => {
      colors.setDisabled(off);
      if (off) colors.set(cleanColorLabels(inherited?.colorLabels));
    },
    notify: (off) => {
      selNotify.disabled = off;
      if (off) selNotify.value = notifyNow ?? "";
    },
  };
  const inheritRow = (s: ProjectSetting) => {
    if (!sub) return null;
    const box = h("input", { type: "checkbox", style: "width:auto" }) as HTMLInputElement;
    box.checked = !ownNow(s);
    inherit.set(s, box);
    lock[s](box.checked);
    box.addEventListener("change", () => lock[s](box.checked));
    const label =
      s === "spec"
        ? t("Put the specification of {parent} first", { parent: inherited?.name ?? "" })
        : t("Inherit from {parent}", { parent: inherited?.name ?? "" });
    return h("div", { class: "row" }, h("label", {}, ""), h("label", { class: "check" }, box, ` ${label}`));
  };

  // a new main project follows the default folder of its host until the user types or picks another one
  let follow = !existing && !sub;
  const fill = () => {
    if (follow) inDir.value = hosts.find((x) => x.id === selHost.value)?.defaultDir || "~";
  };
  fill();
  selHost.addEventListener("change", fill);
  inDir.addEventListener("input", () => (follow = false));
  const done = () => {
    const owns = (s: ProjectSetting) => !sub || !inherit.get(s)?.checked;
    // only the settings this dialog shows a switch for: a setting without one stays inherited
    const kept = (s: ProjectSetting) => inherit.has(s) && owns(s);
    const dir = sub ? (main?.dir ?? "") : inDir.value.trim();
    if (!dir) return toast(t("Choose a folder for the project."), "err");
    const system = owns("systemPrompt") && isSystemPromptChoice(selSystem.value) ? selSystem.value : undefined;
    // only the two real values are stored; anything else (an emptied select) counts as "standard"
    const notify =
      owns("notify") && (selNotify.value === "on" || selNotify.value === "off") ? selNotify.value : undefined;
    const custom = owns("systemPrompt") ? inCustom.value.trim() : "";
    if (system === "custom" && !custom) {
      inCustom.focus();
      return toast(t("Enter the own system prompt or choose another option."), "err");
    }
    // day sessions of a main project (a subproject has none); the fields are only read while the switch is on
    const dailyRaw =
      !sub && dailyOn.checked
        ? { pattern: inPattern.value, switchAt: inSwitchAt.value, night: selNight.value as DailyCfg["night"] }
        : undefined;
    // rule 2a: a switch time that is no time is refused and nothing is written
    if (dailyRaw && !Number.isFinite(switchMinutes(dailyRaw.switchAt)))
      return toast(t("Enter a time like 06:00."), "err");
    const daily = dailyRaw ? cleanDaily(dailyRaw) : undefined;
    const name = inName.value.trim() || (sub ? "" : baseName(dir)) || t("Project");
    const labels = owns("colors") ? colors.get() : {};
    const fields: Omit<Project, "id" | "collapsed"> = {
      name,
      // a subproject lies in the folder of its main project
      hostId: sub ? (main?.hostId ?? selHost.value) : selHost.value,
      dir,
      preset: owns("preset") ? selPreset.value : undefined,
      view: owns("view") ? selView.value : undefined,
      contextMode: owns("contextMode") && isContextMode(selMode.value) ? selMode.value : undefined,
      systemPrompt: system,
      // the own prompt is kept while another option is chosen, so switching back does not lose it
      customPrompt: custom,
      spec: inSpec.value.trim(),
      colorLabels: Object.keys(labels).length ? labels : undefined,
      notify,
      daily,
      color: selColor.value || undefined,
      parentId: up?.id,
      own: sub ? PROJECT_SETTINGS.filter(kept) : undefined,
      updatedAt: Date.now(),
    };
    if (existing) {
      const moved = existing.hostId !== fields.hostId || existing.dir !== fields.dir;
      Object.assign(existing, fields);
      // subprojects follow their main project's host and folder
      if (moved && !sub)
        for (const d of descendants(list, existing.id))
          Object.assign(d.project, { hostId: fields.hostId, dir: fields.dir, updatedAt: Date.now() });
    } else {
      // a new subproject goes after its parent's last subproject (the list order is the order on screen)
      const p: Project = { id: `p${Date.now()}`, collapsed: false, ...fields };
      const family = up ? [up, ...descendants(list, up.id).map((d) => d.project)] : [];
      const at = family.length ? Math.max(...family.map((x) => list.indexOf(x))) + 1 : list.length;
      list.splice(at, 0, p);
      if (up?.collapsed) up.collapsed = false;
    }
    saveConfig();
    close();
    renderHosts();
  };
  for (const i of [inName, inDir])
    i.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.isComposing) done();
    });
  const title = sub
    ? existing
      ? t("Edit subproject")
      : t("New subproject in {project}", { project: inherited?.name ?? "" })
    : existing
      ? t("Edit project")
      : t("New project");
  const close = openModal(
    title,
    h(
      "div",
      {},
      row(t("Name"), inName),
      sub
        ? hint(
            t("Subproject of {parent} in the folder {dir} – its full name is {parent}.Name", {
              parent: inherited?.name ?? "",
              dir: shortPath(main?.dir ?? "") || "~",
            }),
          )
        : null,
      sub ? null : row(t("Host"), selHost),
      sub
        ? null
        : row(
            t("Folder"),
            folderField(
              inDir,
              () => selHost.value,
              () => (follow = false),
            ),
          ),
      row(t("Colour"), selColor),
      row(t("Session notifications"), selNotify),
      inheritRow("notify"),
      sub
        ? hint(t("Day sessions belong to the main project – a subproject writes into its day session."))
        : h(
            "div",
            { class: "row" },
            h("label", {}, t("Day sessions (journal)")),
            h("label", { class: "check" }, dailyOn, ` ${t("On")}`),
          ),
      dailyBox,
      row(t("Inference preset"), selPreset),
      inheritRow("preset"),
      row(t("View"), selView),
      inheritRow("view"),
      row(t("Context mode"), selMode),
      inheritRow("contextMode"),
      row(t("Pi system prompt"), selSystem),
      customRow,
      inheritRow("systemPrompt"),
      hint(
        t(
          "Pi's default keeps Pi's own instructions. An own system prompt replaces them, with none only the project specification is left. Pi still adds AGENTS.md, skills and the working folder.",
        ),
      ),
      row(t("Project specification"), inSpec),
      inheritRow("spec"),
      hint(
        t(
          "The project specification goes into Pi's system prompt in every session of the project – from the next start of Pi (new session or reopened).",
        ),
      ),
      colorBox,
      inheritRow("colors"),
      sub
        ? hint(t("Put sessions into the subproject from their menu or by dragging them onto its heading."))
        : hint(
            t(
              "Sessions whose working folder lies in this folder appear under the project. A new session started here runs in this folder, with the preset chosen here.",
            ),
          ),
      hint(t("The view applies to every session in the project – a session keeps the view you switch in the header.")),
      hint(
        t(
          "The context mode applies to new sessions in the project (needs the mode-guard extension) – a session keeps the mode you switch in the header.",
        ),
      ),
      presets.length ? null : hint(t("No preset yet – create one in the settings under Models.")),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: done }, t("Save")),
    ],
  );
  const focusable: Record<ProjectField, HTMLElement> = {
    name: inName,
    dir: sub ? inName : inDir,
    preset: selPreset,
    view: selView,
    mode: selMode,
    system: selSystem,
    spec: inSpec,
    colors: colorBox,
  };
  dailyShow();
  setTimeout(() => {
    focusable[focus].focus();
    if (focus === "colors") colorBox.scrollIntoView({ block: "nearest" });
  }, 0);
}
