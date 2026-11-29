// Admin page for the LLM limits: how many prompts may run at the same time per provider ("macmini" = 1, "pc" = 2, a
// cloud provider = 4), optionally capped per user. The queue itself is the server's (webapp/src/server/llmGate.ts);
// this page edits AppSettings.llmLimits and shows what each provider is busy with right now.
import { api, type LlmLimit } from "@shared/api";
import { h } from "@shared/dom";
import { t } from "@shared/i18n";
import { MAX_PARALLEL } from "@shared/llmLimits";
import { invoke } from "../bridge";
import { state } from "../state";
import { button, field } from "../ui";
import type { AdminSettings, SaveSettings } from "./adminConfig";
import { iconButton, saveBar, textInput } from "./adminForm";

/** What a provider is busy with (llm_status of the server; max 0 = no limit) */
interface ProviderStatus {
  provider: string;
  max: number;
  perUser: number;
  active: number;
  waiting: number;
}

/** A row as typed: numbers stay text until they are saved, so a half-typed value is not lost */
interface Row {
  provider: string;
  max: string;
  perUser: string;
}

/** Providers the hosts offer ("provider" of "provider/model id"), for the pick list of the provider field */
async function hostProviders(): Promise<string[]> {
  const lists = await Promise.all(state.hosts.map((host) => api.listModels(host.id).catch(() => [])));
  return [...new Set(lists.flat().map((m) => m.provider))].filter(Boolean).sort();
}

function statusLine(s: ProviderStatus): string {
  if (s.max === 0) return t("{provider}: {active} running, {waiting} waiting (no limit)", { provider: s.provider, active: s.active, waiting: s.waiting });
  return t("{provider}: {active} of {max} running, {waiting} waiting", { provider: s.provider, active: s.active, max: s.max, waiting: s.waiting });
}

export function renderLimits(root: HTMLElement, settings: AdminSettings, save: SaveSettings) {
  const draft: Row[] = (settings.llmLimits ?? []).map((l) => ({ provider: l.provider, max: String(l.max), perUser: l.perUser ? String(l.perUser) : "" }));
  const list = h("div", { class: "cfg-list" });
  const providers = h("datalist", { id: "llm-providers" });
  const status = h("div", { class: "stack" });

  const render = () => {
    list.replaceChildren(
      ...draft.map((r, idx) =>
        h(
          "section",
          { class: "card cfg-row", "data-idx": String(idx) },
          field(t("Provider"), textInput(r.provider, (v) => (r.provider = v), { placeholder: t("e.g. macmini"), list: "llm-providers" })),
          field(t("At the same time"), textInput(r.max, (v) => (r.max = v), { inputmode: "numeric", placeholder: "1" }), t("All users together, 1–{max}", { max: MAX_PARALLEL })),
          field(t("Per user"), textInput(r.perUser, (v) => (r.perUser = v), { inputmode: "numeric", placeholder: t("no extra limit") }), t("Optional, below the total")),
          h("div", { class: "cfg-row-actions" }, iconButton("×", t("Remove"), () => (draft.splice(idx, 1), render()))),
        ),
      ),
    );
    if (!draft.length) list.append(h("p", { class: "muted cfg-none" }, t("No limits yet – every provider runs without a limit.")));
  };

  const refresh = () =>
    invoke<ProviderStatus[]>("llm_status")
      .then((rows) => {
        status.replaceChildren(
          ...(rows.length ? rows.map((s) => h("p", { class: "small" }, statusLine(s))) : [h("p", { class: "muted small" }, t("Nothing is running right now."))]),
        );
      })
      .catch(() => status.replaceChildren());

  render();
  void refresh();
  void hostProviders().then((names) => providers.replaceChildren(...names.map((n) => h("option", { value: n }))));

  root.replaceChildren(
    h("p", { class: "hint" }, t("How many prompts may run at the same time per provider (the part before the / in the model name). A prompt keeps its place for a whole answer; more wait in a queue that serves the users in turn. A provider without a row has no limit.")),
    h("p", { class: "hint" }, t("The limits count on this server only: the desktop app and runs in the background are not counted.")),
    h("section", { class: "card" }, h("h2", {}, t("Running now")), status, button(t("Refresh"), () => void refresh())),
    list,
    providers,
    h(
      "div",
      { class: "row-actions" },
      button(t("+ Add limit"), () => {
        draft.push({ provider: "", max: "1", perUser: "" });
        render();
        list.querySelector<HTMLInputElement>(".cfg-row:last-of-type input")?.focus();
      }),
    ),
    saveBar(async () => {
      // rows without a provider are dropped; the server checks the numbers and answers with what is wrong
      const rows = draft.filter((r) => r.provider.trim() !== "");
      const llmLimits: LlmLimit[] = rows.map((r) => ({
        provider: r.provider.trim(),
        max: Number(r.max),
        ...(r.perUser.trim() === "" ? {} : { perUser: Number(r.perUser) }),
      }));
      const saved = await save({ llmLimits });
      draft.splice(0, draft.length, ...saved.llmLimits.map((l) => ({ provider: l.provider, max: String(l.max), perUser: l.perUser ? String(l.perUser) : "" })));
      render();
      void refresh();
    }),
  );
}
