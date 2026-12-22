// Start a new session (task E5): a sheet with the folder (default: the project's folder, else the given one, else the
// host's default folder; a folder picker over list_dirs like src/main/folderPicker.ts, typing a path always works),
// the preset it starts with (project preset, else the user's last choice) and the name (own name or date and time,
// src/shared/sessionNames.ts). Then the chat opens;
// Pi creates the session file with the first message. Used by the session list ("+", projects) and the chat.
import { api, type DirListing, type NotifySetting, type Project, type SessionGroup } from "@shared/api";
import { notifyFor } from "@shared/barTarget";
import { errMsg, h, openModal, toast } from "@shared/dom";
import { icon } from "@shared/icons";
import { shortModel, thinkingLabel } from "@shared/format";
import { t } from "@shared/i18n";
import { presetForNewSession } from "@shared/presets";
import { newSessionName, timestampName, type SessionNaming } from "@shared/sessionNames";
import { openChat, state, type ChatTarget } from "../state";
import { button } from "../ui";
import "./chat.css";
import { mainOf, resolveProject } from "@shared/subprojects";
import { setStartOptions } from "./chatSession";
import { COLOR_NAMES, COLORS } from "@shared/sessionColors";
import { notifyPatch, startMetaPatch } from "@shared/sessionStartMeta";
import { invoke } from "../bridge";
import { newFolderDialog } from "./filesActions";
import { chatSettings, loadMeta, saveChatSettings, sharedConfig } from "./chatStore";

export interface NewSessionOptions {
  hostId: string;
  hostName: string;
  /** Folder to start in; without it the user picks one (default: the host's default folder) */
  cwd?: string;
  /** Project the session belongs to (its folder is used); a subproject: the session goes into it */
  projectId?: string;
}

/** Absolute path as "~/…" if it lies in the home folder (folderPicker.ts tildePath) */
export function tildePath(path: string, home: string): string {
  if (!home || home === "/") return path;
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** Parent of an absolute path (folderPicker.ts parentDir) */
export function parentDir(path: string): string {
  const p = path.replace(/\/+$/, "");
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

/** Browse the folders of a host, "＋" creates one in the shown folder; resolves with the chosen folder or null */
export function pickFolder(hostId: string, start: string): Promise<string | null> {
  return new Promise((resolve) => {
    let cur: DirListing | null = null;
    let result: string | null = null;
    // the start of a long path is cut (rtl box), the path itself stays left-to-right
    const pathText = h("bdi", {}, start);
    const pathEl = h("div", { class: "fp-path" }, pathText);
    const list = h("div", { class: "fp-list" });
    const status = h("p", { class: "muted small" });
    const load = async (path: string, fallback = true) => {
      status.textContent = t("Loading …");
      try {
        cur = await api.listDirs(hostId, path || "~");
        const listing = cur;
        pathText.textContent = tildePath(listing.path, listing.home);
        status.textContent = listing.dirs.length ? "" : t("No subfolders");
        list.replaceChildren(
          ...listing.dirs.map((d) => h("button", { type: "button", class: "fp-item", onclick: () => void load(`${listing.path}/${d}`) }, icon("folder", 18), h("span", {}, d))),
        );
        list.scrollTop = 0;
      } catch (e) {
        if (fallback && path !== "~") return load("~", false);
        status.textContent = `${errMsg(e)} – ${t("Type the path instead.")}`;
      }
    };
    const add = button(icon("plus", 18), () => cur && newFolderDialog(hostId, cur.path, (p) => void load(p, false)), "icon");
    add.title = t("New folder");
    add.setAttribute("aria-label", t("New folder"));
    const close = openModal(
      t("Choose folder"),
      h(
        "div",
        { class: "fp" },
        h(
          "div",
          { class: "fp-bar" },
          button("↑", () => cur && void load(parentDir(cur.path)), "icon"),
          button("~", () => void load("~"), "icon"),
          pathEl,
          add,
        ),
        list,
        status,
      ),
      [
        button(t("Cancel"), () => close()),
        button(
          t("Choose"),
          () => {
            if (cur) result = tildePath(cur.path, cur.home);
            close();
          },
          "primary",
        ),
      ],
      () => resolve(result),
      "sheet-tall",
    );
    void load(start);
  });
}

export function startNewSession(o: NewSessionOptions) {
  void (async () => {
    const emptyMeta = { sessionMeta: {}, projects: [] as Project[], groups: [] as SessionGroup[] };
    const [shared, meta] = await Promise.all([
      sharedConfig(),
      // a read failure is told to the user (spec rule 2b): the project pre-fill then counts as unset, not as a
      // silently empty project list
      loadMeta().catch((e) => {
        toast(`${t("New session")}: ${errMsg(e)}`, "err");
        return emptyMeta;
      }),
    ]);
    // a subproject (@shared/subprojects): folder of its main project, its inherited preset, the session goes into it
    const chosen = o.projectId ? meta.projects.find((p) => p.id === o.projectId) : undefined;
    const project = chosen ? resolveProject(meta.projects, chosen) : undefined;
    const subproject = chosen?.parentId ? chosen.id : undefined;
    const host = state.hosts.find((x) => x.id === o.hostId);
    const folder = h("input", { type: "text", spellcheck: false, autocapitalize: "off", "aria-label": t("Folder") });
    folder.value = (chosen ? mainOf(meta.projects, chosen)?.dir : undefined) || o.cwd || host?.defaultDir || "~";
    const name = h("input", { type: "text", "aria-label": t("Name") });
    // Naming like the desktop: own name, or date and time of the start (remembered for the next new session)
    let naming: SessionNaming = chatSettings().sessionNaming === "timestamp" ? "timestamp" : "manual";
    let typed = "";
    const namingSwitch = h("div", { class: "seg" });
    const renderNaming = () => {
      const btn = (mode: SessionNaming, label: string) =>
        h(
          "button",
          {
            type: "button",
            class: naming === mode ? "on" : "",
            "aria-pressed": naming === mode ? "true" : "false",
            onclick: () => {
              if (naming === mode) return;
              if (naming === "manual") typed = name.value;
              naming = mode;
              void saveChatSettings({ sessionNaming: mode });
              renderNaming();
            },
          },
          label,
        );
      namingSwitch.replaceChildren(btn("manual", t("Manual")), btn("timestamp", t("Date & time")));
      const stamp = naming === "timestamp";
      name.disabled = stamp;
      name.value = stamp ? timestampName() : typed;
      name.placeholder = stamp ? "" : t("optional, e.g. Release 1.5 – empty: date & time");
    };
    renderNaming();
    let preset = presetForNewSession(shared.presets, project?.preset, chatSettings().defaultPreset)?.id ?? "";
    const presetBox = h("div", { class: "preset-grid" });
    const renderPresets = () => {
      const all: { id: string; name: string; sub: string }[] = [
        { id: "", name: t("Pi's default"), sub: t("Model of the host") },
        ...shared.presets.map((p) => ({
          id: p.id,
          name: p.name,
          sub: [p.model ? shortModel(p.model.split("/").slice(1).join("/")) : "", p.thinking ? thinkingLabel(p.thinking) : ""].filter(Boolean).join(" · "),
        })),
      ];
      presetBox.replaceChildren(
        ...all.map((p) =>
          h(
            "button",
            {
              type: "button",
              class: `preset-btn ${p.id === preset ? "on" : ""}`,
              "aria-pressed": p.id === preset ? "true" : "false",
              onclick: () => {
                preset = p.id;
                renderPresets();
              },
            },
            h("span", { class: "preset-name" }, p.name),
            h("span", { class: "preset-sub" }, p.sub),
          ),
        ),
      );
    };
    renderPresets();
    // started from a project: the picked preset can become the project's default (like the desktop)
    const remember = h("input", { type: "checkbox" });
    const rememberRow = chosen
      ? h("label", { class: "check" }, remember, ` ${t("Remember as default preset for project {project}", { project: chosen.name })}`)
      : null;
    const syncRemember = () => {
      const same = preset === (project?.preset ?? "");
      remember.disabled = same;
      if (same) remember.checked = false;
    };
    presetBox.addEventListener("click", () => setTimeout(syncRemember, 0));
    syncRemember();
    // group and colour right away, like the desktop's dialog (@shared/sessionStartMeta)
    const groupSel = h(
      "select",
      { "aria-label": t("Group") },
      h("option", { value: "" }, t("No group")),
      ...meta.groups.map((g) => h("option", { value: g.id }, g.name)),
    );
    let color = "";
    const colorBox = h("div", { class: "sl-swatches" });
    const renderColors = () =>
      colorBox.replaceChildren(
        ...["", ...COLORS].map((c) =>
          h(
            "button",
            {
              type: "button",
              class: `sl-swatch ${c ? `c-${c}` : "none"} ${c === color ? "on" : ""}`,
              title: t(COLOR_NAMES[c] ?? "No colour"),
              "aria-label": t(COLOR_NAMES[c] ?? "No colour"),
              onclick: () => {
                color = c;
                renderColors();
              },
            },
            c === color ? "✓" : "",
          ),
        ),
      );
    renderColors();
    // Notification hook (spec 2.7): pre-filled from the project (subprojects inherit via resolveProject) else the
    // standard – today's webapp rule pushes by default, so nothing set means "on" here; the hook stores only the
    // deviation (notifyPatch), so an untouched sheet leaves the existing flows unchanged.
    const notifyPrefill: NotifySetting = notifyFor(undefined, project, meta.projects, "on") ?? "on";
    const notifyBox = h("input", { type: "checkbox" });
    notifyBox.checked = notifyPrefill === "on";
    const start = () => {
      const cwd = folder.value.trim() || "~";
      close();
      const title = newSessionName(naming, name.value);
      const target: ChatTarget = { hostId: o.hostId, hostName: o.hostName, path: null, cwd, title };
      const extra = { ...(startMetaPatch(groupSel.value, color) ?? {}), ...(notifyPatch(notifyPrefill, notifyBox.checked) ?? {}) };
      setStartOptions(target, {
        preset: preset || undefined,
        meta: subproject ? { name: title, subproject, ...extra } : { name: title, ...extra },
      });
      if (chosen && remember.checked && !remember.disabled) {
        const own = chosen.parentId && !(chosen.own ?? []).includes("preset") ? [...(chosen.own ?? []), "preset"] : chosen.own;
        void invoke("meta_save_project", { project: { ...chosen, preset, own } }).catch(() => {});
      }
      // the last choice is the default of the next new session (a project's preset does not count as a choice)
      if (!project?.preset && preset !== (chatSettings().defaultPreset ?? "")) void saveChatSettings({ defaultPreset: preset });
      openChat(target);
    };
    folder.addEventListener("keydown", (e) => e.key === "Enter" && start());
    const close = openModal(
      project ? t("New session in {name}", { name: project.name }) : t("New session on {host}", { host: o.hostName }),
      h(
        "div",
        { class: "form new-session" },
        h(
          "label",
          { class: "field" },
          h("span", { class: "field-label" }, t("Folder")),
          h(
            "div",
            { class: "fp-field" },
            folder,
            button(t("Choose …"), () => {
              void pickFolder(o.hostId, folder.value.trim() || "~").then((v) => {
                if (v) folder.value = v;
              });
            }),
          ),
        ),
        shared.presets.length ? h("div", { class: "field" }, h("span", { class: "field-label" }, t("Preset")), presetBox) : null,
        rememberRow,
        h("div", { class: "field" }, h("span", { class: "field-label" }, t("Name")), namingSwitch, name),
        meta.groups.length ? h("label", { class: "field" }, h("span", { class: "field-label" }, t("Group")), groupSel) : null,
        h("div", { class: "field" }, h("span", { class: "field-label" }, t("Colour")), colorBox),
        h("label", { class: "check" }, notifyBox, ` ${t("Notify when Pi is done")}`),
      ),
      [button(t("Cancel"), () => close()), button(t("Start"), start, "primary")],
    );
  })();
}
