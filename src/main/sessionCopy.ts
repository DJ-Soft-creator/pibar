// "Copy session …" in the session menu: the dialog asks for the name of the copy, its model (like the original or a
// model preset), its group and whether the original's settings go along; the host copies the session file
// (copy_session, src-tauri/src/sessions.rs), the copy gets its metadata and opens as a session of its own.
import { api, type SessionMeta } from "../shared/api";
import { errMsg, h, openModal, toast } from "../shared/dom";
import { cleanTitle, shortModel, thinkingLabel } from "../shared/format";
import { t } from "../shared/i18n";
import { SAME_MODEL, copiedMeta, modelOfMeta } from "../shared/sessionCopy";
import { presetOptions, presetPicker } from "../shared/presetPicker";
import { displayTitle, groups, metaOf, refKey, type SessionRef } from "./sessionGroups";
import { loadSessions, openSession } from "./sessions";
import { saveConfig, state } from "./state";

/** Model of the original for the "like the original" button: saved choice, else the open tab's model */
function originalModel(s: SessionRef, meta: SessionMeta): string {
  const saved = modelOfMeta(state.config.presets ?? [], meta);
  if (saved) return saved;
  const tab = s.tab;
  if (tab?.model)
    return [shortModel(tab.model.id), tab.thinkingLevel ? thinkingLabel(tab.thinkingLevel) : ""]
      .filter(Boolean)
      .join(" · ");
  return t("As in the session file");
}

/** Dialog "Copy session": a saved session becomes a new session with the same history and a name of its own */
export function copySessionDialog(s: SessionRef) {
  if (!s.path) return;
  const key = refKey(s);
  const meta = metaOf(key);
  const title = cleanTitle(displayTitle(key, s.title));
  const inName = h("input", { type: "text", value: t("{name} (copy)", { name: title }) }) as HTMLInputElement;
  let pick = SAME_MODEL;
  const models = presetPicker(
    () => [
      { id: SAME_MODEL, name: t("Like the original"), sub: originalModel(s, meta) },
      ...presetOptions(state.config.presets ?? []),
    ],
    () => pick,
    (id) => {
      pick = id;
      models.render();
    },
  );
  const groupSel = h(
    "select",
    {},
    h("option", { value: "" }, t("No group")),
    ...groups().map((g) => h("option", { value: g.id, selected: g.id === meta.group }, g.name)),
  ) as HTMLSelectElement;
  const settings = h("input", { type: "checkbox", style: "width:auto", checked: true }) as HTMLInputElement;
  const open = h("input", { type: "checkbox", style: "width:auto", checked: true }) as HTMLInputElement;
  let started = false;
  const go = async () => {
    if (started) return;
    started = true;
    const name = inName.value.trim() || t("{name} (copy)", { name: title });
    close();
    try {
      const copy = await api.copySession(s.hostId, s.path, name);
      const copyKey = `${s.hostId}|${copy.path}`;
      // written whole (setMeta would drop a temperature of 0)
      (state.config.sessionMeta ??= {})[copyKey] = copiedMeta(meta, {
        name,
        settings: settings.checked,
        model: pick,
        group: groupSel.value,
      });
      saveConfig();
      await loadSessions(s.hostId);
      if (open.checked) await openSession(s.hostId, copy.path, copy.cwd || s.cwd, name);
      toast(t("Session copied"));
    } catch (e) {
      toast(`${t("Copy session")}: ${errMsg(e)}`, "err");
    }
  };
  inName.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void go();
    }
  });
  const check = (box: HTMLInputElement, label: string) =>
    h("div", { class: "row" }, h("label", {}, ""), h("label", { class: "check" }, box, ` ${label}`));
  const close = openModal(
    t("Copy session"),
    h(
      "div",
      {},
      h("div", { class: "row" }, h("label", {}, t("Name")), inName),
      h("div", { class: "row" }, h("label", {}, t("Model preset")), models.el),
      h("div", { class: "row" }, h("label", {}, t("Group")), groupSel),
      check(settings, t("Take the settings of the original along")),
      check(open, t("Open the copy")),
      h(
        "p",
        { class: "hint" },
        t(
          "The copy gets the whole history and continues as a session of its own; the original stays as it is. Settings: colour, view, context and plan mode, tools, temperature, background, agent.",
        ),
      ),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: () => void go() }, t("Copy")),
    ],
  );
  inName.select();
}
