import { h, openModal, toast } from "./dom";
import { button, field } from "./forms";
import { getLang, resolveLang, setLang, t } from "./i18n";
import { base, type ChatRequest } from "./roomAccess";
import "./workspaceProfile.css";

const path = `${base}/profile`;
type Entry = { name: string; text: string };
interface Settings {
  language: string;
  theme: string;
  textSize: string;
  model: string;
  assistants: Entry[];
  active: number;
  quickActions: Entry[];
}

function select(value: string, labels: Record<string, string>) {
  return h(
    "select",
    {},
    ...Object.entries(labels).map(([key, label]) => h("option", { value: key, selected: key === value }, label)),
  );
}

// Keep edits in the dialog until the server confirms the whole profile.
function entries(items: Entry[], active?: number) {
  const assistants = active !== undefined;
  const limit = assistants ? 8 : 12;
  const rows = h("div", { class: "room-editor" });
  const off = h("input", { type: "radio", name: "assistant", checked: active === -1 });
  const add = button(t("Add"), () => append({ name: "", text: "" }).focus());
  const editors: { name: HTMLInputElement; text: HTMLTextAreaElement; radio: HTMLInputElement }[] = [];
  function append(item: Entry, checked = false) {
    const name = h("input", { type: "text", value: item.name, maxlength: 48, autocomplete: "off", required: true });
    const text = h(
      "textarea",
      { rows: assistants ? 4 : 2, maxlength: assistants ? 4000 : 2000, required: true },
      item.text,
    );
    const radio = h("input", { type: "radio", name: "assistant", checked });
    const editor = { name, text, radio };
    editors.push(editor);
    const row = h(
      "div",
      { class: "profile-entry" },
      field(t("Name"), name),
      field(assistants ? t("Custom instructions") : t("Prompt"), text),
      h(
        "div",
        { class: "room-row" },
        assistants && h("label", {}, radio, " ", t("Use this profile")),
        button(t("Remove"), () => {
          if (radio.checked) off.checked = true;
          editors.splice(editors.indexOf(editor), 1);
          row.remove();
          add.disabled = false;
        }),
      ),
    );
    rows.append(row);
    add.disabled = editors.length >= limit;
    return name;
  }
  items.forEach((item, index) => append(item, index === active));
  return {
    node: h(
      "fieldset",
      { class: "room-editor" },
      h("legend", {}, assistants ? t("Assistant profiles") : t("Quick actions")),
      h(
        "small",
        {},
        assistants
          ? t(
              "Only the selected instructions go to the AI in private sessions. Replies remain in the history if you share later.",
            )
          : t("Insert a prompt into a private draft without sending it."),
      ),
      assistants && h("label", {}, off, " ", t("Off")),
      rows,
      add,
    ),
    active: () => editors.findIndex((e) => e.radio.checked),
    read: () => editors.map((e) => ({ name: e.name.value.trim(), text: e.text.value })),
  };
}

export function createProfile(rest: ChatRequest, frame: HTMLElement, allowGlobalLanguage: boolean) {
  let profile: Settings | undefined;
  let updateQuick: (() => void) | undefined;
  const settings = button(t("Personal settings"), async () => {
    if (!profile) await load();
    if (profile && frame.isConnected) edit(profile);
  });

  function apply(next: Settings) {
    profile = next;
    frame.dataset.profileTheme = next.theme;
    frame.dataset.profileSize = next.textSize;
    updateQuick?.();
    if (allowGlobalLanguage && resolveLang(next.language) !== getLang()) {
      setLang(next.language);
      settings.textContent = t("Personal settings");
      frame.dispatchEvent(new Event("workspace-language"));
    }
  }
  async function load() {
    settings.disabled = true;
    try {
      const next = await rest<Settings>("GET", path);
      if (frame.isConnected) apply(next);
    } catch {
      if (frame.isConnected) toast(t("Could not load personal settings. Select Personal settings to retry."), "err");
    } finally {
      settings.disabled = false;
    }
  }

  function edit(current: Settings) {
    const model = select(current.model, { prod: "Prod", dev: "Dev" });
    const language = select(current.language, { auto: t("Automatic"), en: "English", de: "Deutsch" });
    const theme = select(current.theme, { auto: t("Default"), light: t("Light"), dark: t("Dark") });
    const size = select(current.textSize, { small: t("Smaller"), normal: t("Normal"), large: t("Larger") });
    const assistants = entries(current.assistants, current.active);
    const actions = entries(current.quickActions);
    const error = h("div", { class: "room-account-error", role: "alert" });
    const body = h(
      "form",
      { class: "room-editor workspace-profile", onsubmit: (e: Event) => e.preventDefault() },
      field(t("Preferred model"), model, t("Only models allowed in the chat are available.")),
      field(
        t("Language"),
        language,
        allowGlobalLanguage ? undefined : t("Applies in the web workspace, not to the operator interface."),
      ),
      h("div", { class: "room-row" }, field(t("Theme"), theme), field(t("Text size"), size)),
      assistants.node,
      actions.node,
      error,
    );
    const save = button(
      t("Save"),
      async () => {
        if (!frame.isConnected || !body.reportValidity()) return;
        const next: Settings = {
          model: model.value,
          language: language.value,
          theme: theme.value,
          textSize: size.value,
          assistants: assistants.read(),
          active: assistants.active(),
          quickActions: actions.read(),
        };
        if ([...next.assistants, ...next.quickActions].some((e) => !e.name || !e.text.trim())) {
          error.textContent = t("Enter a name and text for each entry.");
          return;
        }
        save.disabled = settings.disabled = true;
        body.inert = true;
        try {
          await rest("POST", path, next);
          close();
          if (frame.isConnected) apply(next);
        } catch {
          error.textContent = t("Could not save personal settings.");
          if (!body.isConnected && frame.isConnected) toast(error.textContent, "err");
        } finally {
          body.inert = save.disabled = settings.disabled = false;
        }
      },
      "primary",
    );
    // The modal root outlives the login frame. Close private fields on logout.
    const observer = new MutationObserver(() => {
      if (!frame.isConnected) close();
    });
    const close = openModal(t("Personal settings"), body, [button(t("Cancel"), () => close()), save], () =>
      observer.disconnect(),
    );
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function quick(input: HTMLTextAreaElement) {
    const bar = h("div", { class: "profile-quick" });
    updateQuick = () => {
      bar.replaceChildren(
        ...(profile?.quickActions ?? []).map((action) =>
          button(action.name, () => {
            if (input.disabled || input.readOnly) return;
            input.setRangeText(action.text, input.selectionStart, input.selectionEnd, "end");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
          }),
        ),
      );
    };
    updateQuick();
    return bar;
  }
  return { button: settings, load, model: () => profile?.model ?? "prod", quick };
}
