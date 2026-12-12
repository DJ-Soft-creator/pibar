// Project dialog and project sheet of the webapp's session list (like src/main/projectDialog.ts): name, host and
// folder (main projects; folder picker over list_dirs), colour, preset, view, context mode, the notification, Pi's system prompt, the
// project specification and the colour names; a subproject (@shared/subprojects) gets "Inherit" switches and lives in its main project's folder. The sheet
// offers a new session or subproject, editing and deleting.
import { type Project } from "@shared/api";
import { h, toast, openModal } from "@shared/dom";
import { baseName, shortPath } from "@shared/format";
import { t } from "@shared/i18n";
import { isSystemPromptChoice, SYSTEM_PROMPTS } from "@shared/projectPrompt";
import { cleanColorLabels, COLOR_NAMES, COLORS, LABEL_MAX } from "@shared/sessionColors";
import { descendants, mainOf, ownsSetting, pathName, resolveProject, type ProjectSetting } from "@shared/subprojects";
import { state } from "../state";
import { button } from "../ui";
import { startNewSession } from "./newSession";
import { data, prefs, projects, saveProject } from "./sessionsData";
import { pickFolder } from "./sessionsOrg";
import { deleteProjectTree } from "./sessionsProjects";
import { hostName } from "./sessionsRows";
import { actionSheet, run, swatches } from "./sessionsUi";
import { stepProjectBy } from "./sessionsArrange";
import { folderItems } from "./sessionsFolders";
import { loadSharedConfig, sharedConfig } from "../sharedConfig";
import { isChatMode, VIEWS } from "@shared/chatViews";
import { isContextMode } from "@shared/contextMode";
import { cleanDaily, dailyName, dateKey, defaultDaily } from "@shared/daily";

/** The settings this dialog edits (all of them, like the desktop's dialog) */
const EDITED: ProjectSetting[] = ["preset", "view", "contextMode", "systemPrompt", "spec", "colors", "notify"];

/** A select with "Default of the settings" first */
function choice(options: [string, string][], value: string | undefined): HTMLSelectElement {
  return h(
    "select",
    {},
    h("option", { value: "", selected: !value }, t("Default of the settings")),
    ...options.map(([v, label]) => h("option", { value: v, selected: v === value }, label)),
  );
}

const field = (label: string, el: HTMLElement) => h("label", { class: "field" }, h("span", { class: "field-label" }, label), el);

/** Create a project or subproject (with `parent`) or change one */
export function projectDialog(existing?: Project, hostId?: string, dir?: string, parent?: Project) {
  const hosts = state.hosts;
  if (!hosts.length) return;
  const list = projects();
  const up = parent ?? (existing?.parentId ? list.find((x) => x.id === existing.parentId) : undefined);
  const sub = !!up;
  const main = up ? mainOf(list, up) : undefined;
  if (sub && !main) return toast(t("The parent project is gone."), "err");
  const inherited = up ? resolveProject(list, up) : undefined;
  const ownNow = (s: ProjectSetting) => (existing ? ownsSetting(existing, s) : !sub);
  const from = (s: ProjectSetting) => (ownNow(s) ? existing : inherited);
  const start = existing?.hostId ?? hostId ?? (prefs().host || hosts[0]?.id || "");
  const inName = h("input", {
    type: "text",
    value: existing?.name ?? (dir ? baseName(dir) : ""),
    placeholder: sub ? t("e.g. Webapp or 1.2") : t("e.g. PiBar"),
  });
  const selHost = h(
    "select",
    { disabled: hosts.length < 2 },
    ...hosts.map((x) => h("option", { value: x.id, selected: x.id === start }, x.name)),
  );
  const inDir = h("input", { type: "text", value: existing?.dir ?? (dir ? shortPath(dir) : ""), placeholder: "~/project" });
  // a new main project follows the default folder of its host until the user types or picks another one
  let follow = !existing && !dir && !sub;
  const fill = () => {
    if (follow) inDir.value = hosts.find((x) => x.id === selHost.value)?.defaultDir || "~";
  };
  fill();
  selHost.addEventListener("change", fill);
  inDir.addEventListener("input", () => (follow = false));
  const browse = button(t("Choose …"), () =>
    run(async () => {
      const picked = await pickFolder(selHost.value, inDir.value.trim());
      if (picked) {
        inDir.value = picked;
        follow = false;
        if (!inName.value.trim()) inName.value = baseName(picked);
      }
    }),
  );
  // own colour of the project in the list; preset, view and context mode its sessions start with
  const selColor = h(
    "select",
    {},
    h("option", { value: "", selected: !existing?.color }, t("No colour")),
    ...COLORS.map((c) => h("option", { value: c, selected: c === existing?.color }, t(COLOR_NAMES[c] ?? "No colour"))),
  );
  const presetNow = from("preset")?.preset;
  const selPreset = choice(
    (sharedConfig()?.presets ?? []).map((x) => [x.id, x.name]),
    presetNow,
  );
  // the shared settings may still be loading: their presets come in afterwards
  if (!sharedConfig())
    void loadSharedConfig().then((c) => {
      for (const x of c?.presets ?? []) selPreset.append(h("option", { value: x.id, selected: x.id === presetNow }, x.name));
    });
  const viewNow = from("view")?.view;
  const selView = choice(
    VIEWS.map(([v, label]) => [v, t(label)]),
    isChatMode(viewNow) ? viewNow : "",
  );
  const modeNow = from("contextMode")?.contextMode;
  const selMode = choice(
    [
      ["private", t("Private – full context")],
      ["public", t("Public – reduced context")],
    ],
    isContextMode(modeNow) ? modeNow : "",
  );
  // Pi's system prompt and the specification (@shared/projectPrompt)
  const promptFrom = from("systemPrompt");
  const current = promptFrom?.systemPrompt && isSystemPromptChoice(promptFrom.systemPrompt) ? promptFrom.systemPrompt : "";
  const sel = h("select", {}, ...SYSTEM_PROMPTS.map(([v, label]) => h("option", { value: v, selected: v === current }, t(label))));
  const custom = h(
    "textarea",
    { rows: 6, placeholder: t("e.g. You are a careful senior developer. Answer briefly and in German. …") },
    promptFrom?.customPrompt ?? "",
  );
  const spec = h(
    "textarea",
    { rows: 6, placeholder: t("e.g. goal, tech stack, conventions, what to avoid – Pi gets this in every session of the project") },
    existing?.spec ?? "",
  );
  const customField = field(t("Own system prompt"), custom);
  const showCustom = () => (customField.style.display = sel.value === "custom" ? "" : "none");
  showCustom();
  sel.addEventListener("change", showCustom);
  // notification when Pi is done in the sessions of the project: default, on or off (inherited by subprojects)
  const notifyNow = from("notify")?.notify;
  const notifySel = h(
    "select",
    {},
    h("option", { value: "", selected: !notifyNow }, t("Default")),
    h("option", { value: "on", selected: notifyNow === "on" }, t("On")),
    h("option", { value: "off", selected: notifyNow === "off" }, t("Off")),
  );
  // day sessions (journal, @shared/daily): own to a main project, never inherited by a subproject
  const dailyNow = existing?.daily ? cleanDaily(existing.daily) : defaultDaily();
  const dailyOn = h("input", { type: "checkbox" });
  dailyOn.checked = !!existing?.daily;
  const dailyPattern = h("input", { type: "text", value: dailyNow.pattern, spellcheck: false, autocapitalize: "off" });
  const dailySwitch = h("input", { type: "time", value: dailyNow.switchAt });
  const dailyNight = h(
    "select",
    {},
    h("option", { value: "ask", selected: dailyNow.night === "ask" }, t("Ask me")),
    h("option", { value: "keep", selected: dailyNow.night === "keep" }, t("Continue yesterday's")),
    h("option", { value: "new", selected: dailyNow.night === "new" }, t("Start a new one at midnight")),
  );
  const dailyExample = h("p", { class: "hint" });
  const dailyBox = h(
    "div",
    { class: "sl-daily" },
    field(t("Name of the day session"), dailyPattern),
    dailyExample,
    field(t("The day changes at"), dailySwitch),
    field(t("Between midnight and then"), dailyNight),
  );
  const showDaily = () => {
    dailyBox.style.display = dailyOn.checked ? "" : "none";
    dailyExample.textContent = t("e.g. {name} (YYYY, MM, DD = year, month, day)", {
      name: dailyName(cleanDaily({ pattern: dailyPattern.value }).pattern, dateKey(new Date())),
    });
  };
  showDaily();
  dailyOn.addEventListener("change", showDaily);
  dailyPattern.addEventListener("input", showDaily);
  // colour names: the project's own over those of the settings
  const startLabels = cleanColorLabels(from("colors")?.colorLabels);
  const colorInputs = COLORS.map((c) =>
    h("input", { type: "text", value: startLabels[c] ?? "", placeholder: data.labels[c] || t(COLOR_NAMES[c] ?? "No colour"), maxlength: String(LABEL_MAX) }),
  );
  const colorBox = h(
    "details",
    { class: "sl-proj-colors", open: Object.keys(startLabels).length > 0 },
    h("summary", {}, t("Colour names")),
    h(
      "p",
      { class: "hint" },
      t('Own names of the session colours in this project (1–3 words, e.g. "Bug"). An empty field keeps the name of the settings.'),
    ),
    ...COLORS.map((c, i) =>
      h("label", { class: "field sl-color-name" }, h("span", { class: "field-label" }, h("span", { class: `sl-dot c-${c}` }), ` ${t(COLOR_NAMES[c] ?? "No colour")}`), colorInputs[i]!),
    ),
  );

  // a subproject: "Inherit" switches; an inherited field shows the parent's value and is locked
  const inherit = new Map<ProjectSetting, HTMLInputElement>();
  const lock: Partial<Record<ProjectSetting, (off: boolean) => void>> = {
    preset: (off) => {
      selPreset.disabled = off;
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
      sel.disabled = off;
      custom.disabled = off;
      if (off) {
        const v = inherited?.systemPrompt;
        sel.value = isSystemPromptChoice(v) ? v : "";
        custom.value = inherited?.customPrompt ?? "";
        showCustom();
      }
    },
    notify: (off) => {
      notifySel.disabled = off;
      if (off) notifySel.value = inherited?.notify ?? "";
    },
    colors: (off) => {
      const labels = cleanColorLabels(inherited?.colorLabels);
      colorInputs.forEach((input, i) => {
        input.disabled = off;
        if (off) input.value = labels[COLORS[i]!] ?? "";
      });
    },
  };
  const inheritSwitch = (s: ProjectSetting) => {
    if (!sub) return null;
    const box = h("input", { type: "checkbox" });
    box.checked = !ownNow(s);
    inherit.set(s, box);
    lock[s]?.(box.checked);
    box.addEventListener("change", () => lock[s]?.(box.checked));
    const parentName = inherited?.name ?? "";
    const label = s === "spec" ? t("Put the specification of {parent} first", { parent: parentName }) : t("Inherit from {parent}", { parent: parentName });
    return h("label", { class: "check" }, box, ` ${label}`);
  };

  const done = () => {
    const owns = (s: ProjectSetting) => !sub || !inherit.get(s)?.checked;
    const folder = sub ? (main?.dir ?? "") : inDir.value.trim();
    if (!folder) return toast(t("Choose a folder for the project."), "err");
    const systemPrompt = owns("systemPrompt") && isSystemPromptChoice(sel.value) ? sel.value : undefined;
    const customPrompt = owns("systemPrompt") ? custom.value.trim() : "";
    if (systemPrompt === "custom" && !customPrompt) {
      custom.focus();
      return toast(t("Enter the own system prompt or choose another option."), "err");
    }
    const name = inName.value.trim() || (sub ? "" : baseName(folder)) || t("Project");
    const labels = owns("colors") ? cleanColorLabels(Object.fromEntries(COLORS.map((c, i) => [c, colorInputs[i]!.value]))) : {};
    // the settings this dialog does not show keep their state (own or inherited)
    const kept = (existing?.own ?? []).filter((s) => !EDITED.includes(s as ProjectSetting));
    const values: Omit<Project, "id" | "collapsed"> = {
      ...(existing ?? {}),
      name,
      hostId: sub ? (main?.hostId ?? selHost.value) : selHost.value,
      dir: folder,
      systemPrompt,
      customPrompt,
      notify: owns("notify") && (notifySel.value === "on" || notifySel.value === "off") ? notifySel.value : undefined,
      spec: spec.value.trim(),
      daily: !sub && dailyOn.checked ? cleanDaily({ pattern: dailyPattern.value, switchAt: dailySwitch.value, night: dailyNight.value }) : undefined,
      colorLabels: Object.keys(labels).length ? labels : undefined,
      color: selColor.value || undefined,
      preset: owns("preset") ? selPreset.value : undefined,
      view: owns("view") ? selView.value : undefined,
      contextMode: owns("contextMode") && isContextMode(selMode.value) ? selMode.value : undefined,
      parentId: up?.id,
      own: sub ? [...kept, ...EDITED.filter(owns)] : undefined,
    };
    close();
    run(async () => {
      await saveProject(existing ? { ...existing, ...values } : { id: `p${Date.now()}`, collapsed: false, ...values });
      // subprojects follow their main project's host and folder
      if (existing && !sub && (existing.hostId !== values.hostId || existing.dir !== values.dir))
        for (const d of descendants(projects(), existing.id)) await saveProject({ ...d.project, hostId: values.hostId, dir: values.dir });
    });
  };
  const close = openModal(
    sub
      ? existing
        ? t("Edit subproject")
        : t("New subproject in {project}", { project: inherited?.name ?? "" })
      : existing
        ? t("Edit project")
        : t("New project"),
    h(
      "div",
      { class: "form" },
      field(t("Name"), inName),
      sub
        ? h(
            "p",
            { class: "hint" },
            t("Subproject of {parent} in the folder {dir} – its full name is {parent}.Name", {
              parent: inherited?.name ?? "",
              dir: shortPath(main?.dir ?? "") || "~",
            }),
          )
        : null,
      sub ? null : field(t("Host"), selHost),
      sub ? null : h("div", { class: "field" }, h("span", { class: "field-label" }, t("Folder")), h("div", { class: "sl-folder-row" }, inDir, browse)),
      field(t("Colour"), selColor),
      field(t("Inference preset"), selPreset),
      inheritSwitch("preset"),
      field(t("View"), selView),
      inheritSwitch("view"),
      field(t("Context mode"), selMode),
      inheritSwitch("contextMode"),
      field(t("Notification for sessions"), notifySel),
      inheritSwitch("notify"),
      sub ? null : h("label", { class: "check" }, dailyOn, ` ${t("Day sessions (journal)")}`),
      sub ? null : dailyBox,
      field(t("Pi system prompt"), sel),
      customField,
      inheritSwitch("systemPrompt"),
      field(t("Project specification"), spec),
      inheritSwitch("spec"),
      h(
        "p",
        { class: "hint" },
        t(
          "Pi's default keeps Pi's own instructions. An own system prompt replaces them, with none only the project specification is left. Pi still adds AGENTS.md, skills and the working folder.",
        ),
      ),
      colorBox,
      inheritSwitch("colors"),
      h(
        "p",
        { class: "hint" },
        sub
          ? t("Put sessions into the subproject with “Move to project” in their sheet.")
          : t(
              "Sessions whose working folder lies in this folder appear under the project. A new session started here runs in this folder, with the preset chosen here.",
            ),
      ),
    ),
    [button(t("Cancel"), () => close()), button(t("Save"), done, "primary")],
  );
}

/** New session in a (sub)project: the main project's folder; started from a subproject, the session goes into it */
export function newSessionInProject(p: Project) {
  const main = mainOf(projects(), p) ?? p;
  startNewSession({ hostId: main.hostId, hostName: hostName(main.hostId), cwd: main.dir, projectId: p.id });
}

/** "⋯" of a (sub)project: new session or subproject in it, edit, delete */
export function projectSheet(p: Project) {
  const list = projects();
  const sub = !!p.parentId;
  const name = pathName(list, p);
  const pickColor = (close: () => void) =>
    h(
      "div",
      { class: "sl-sheet-top" },
      h("p", { class: "sl-sheet-where" }, t("Colour of the project")),
      swatches(p.color ?? "", (c) => {
        close();
        run(() => saveProject({ ...p, color: c || undefined }));
      }),
    );
  actionSheet(name, [
    { label: t("New session in {project}", { project: name }), onSelect: () => newSessionInProject(p) },
    {
      label: t("New subproject …"),
      desc: t("A drawer inside {project}", { project: name }),
      onSelect: () => projectDialog(undefined, undefined, undefined, p),
    },
    {
      label: sub ? t("Edit subproject") : t("Edit project"),
      desc: `${hostName(p.hostId)} · ${shortPath(p.dir)}`,
      onSelect: () => projectDialog(p),
    },
    { label: t("Move up"), onSelect: () => stepProjectBy(p, -1) },
    { label: t("Move down"), onSelect: () => stepProjectBy(p, 1) },
    ...(sub ? [] : folderItems(p)),
    {
      label: sub ? t("Delete subproject") : t("Delete project"),
      desc: sub
        ? t("Its sessions and subprojects move one level up.")
        : descendants(list, p.id).length
          ? t("The sessions stay, only without a project; its subprojects are deleted too.")
          : t("The sessions stay, only without a project."),
      danger: true,
      onSelect: () => deleteProjectTree(p),
    },
  ], pickColor);
}
