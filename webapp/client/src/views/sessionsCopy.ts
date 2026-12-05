// "Copy …" in the session sheet (the desktop's src/main/sessionCopy.ts): name of the copy, its model (like the original
// or a model preset) and whether the original's settings go along; copy_session copies the file on the host, the copy
// gets its metadata (src/shared/sessionCopy.ts) and opens in the chat.
import { api } from "@shared/api";
import { errMsg, h, openModal, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import { presetOptions, presetPicker } from "@shared/presetPicker";
import { COPIED_SETTINGS, SAME_MODEL, copiedMeta, modelOfMeta } from "@shared/sessionCopy";
import { openChat } from "../state";
import { button } from "../ui";
import { sharedConfig } from "./chatStore";
import { keyOf, loadHost, metaOf, restoreMeta } from "./sessionsData";
import { hostName, type ListRow } from "./sessionsRows";

/** Dialog "Copy session" for a row of the list; `title` is the name shown in the list */
export function copySessionDialog(r: ListRow, title: string) {
  void (async () => {
    const shared = await sharedConfig();
    const meta = metaOf(r.key);
    const name = h("input", { type: "text", "aria-label": t("Name"), value: t("{name} (copy)", { name: title }) });
    let pick = SAME_MODEL;
    const models = presetPicker(
      () => [
        {
          id: SAME_MODEL,
          name: t("Like the original"),
          sub: modelOfMeta(shared.presets, meta) || t("As in the session file"),
        },
        ...presetOptions(shared.presets),
      ],
      () => pick,
      (id) => {
        pick = id;
        models.render();
      },
    );
    const settings = h("input", { type: "checkbox", checked: true });
    const open = h("input", { type: "checkbox", checked: true });
    let started = false;
    const go = async () => {
      if (started) return;
      started = true;
      const n = name.value.trim() || t("{name} (copy)", { name: title });
      close();
      try {
        const copy = await api.copySession(r.hostId, r.s.path, n);
        // the webapp's own project assignment goes along too; written whole (restoreMeta), with a temperature of 0
        const m = copiedMeta(meta, { name: n, settings: settings.checked, model: pick }, [...COPIED_SETTINGS, "project"]);
        await restoreMeta(new Map([[keyOf(r.hostId, copy.path), m as Record<string, unknown>]]));
        await loadHost(r.hostId);
        toast(t("Session copied"));
        if (open.checked) openChat({ hostId: r.hostId, hostName: hostName(r.hostId), path: copy.path, cwd: copy.cwd || r.cwd, title: n });
      } catch (e) {
        toast(`${t("Copy session")}: ${errMsg(e)}`, "err");
      }
    };
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void go();
      }
    });
    const close = openModal(
      t("Copy session"),
      h(
        "div",
        { class: "form new-session" },
        h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name")), name),
        h("div", { class: "field" }, h("span", { class: "field-label" }, t("Model preset")), models.el),
        h("label", { class: "check" }, settings, ` ${t("Take the settings of the original along")}`),
        h("label", { class: "check" }, open, ` ${t("Open the copy")}`),
        h(
          "p",
          { class: "muted small" },
          t(
            "The copy gets the whole history and continues as a session of its own; the original stays as it is. Settings: colour, view, context and plan mode, tools, temperature, background, agent.",
          ),
        ),
      ),
      [button(t("Cancel"), () => close()), button(t("Copy"), () => void go(), "primary")],
    );
    name.select();
  })();
}
