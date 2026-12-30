// Protected chat deliberately does not import the operator session, tools, drafts or Markdown renderer.
import {
  modes,
  type DisplayLine,
  type RoomView,
  type Topic,
  type VisibleRoom,
} from "../../webapp/src/server/roomTypes";
import { h, openModal, toast, errMsg } from "./dom";
import { button, confirmDialog, field } from "./forms";
import { t } from "./i18n";
import { base, check, failure, microphone, type ChatRequest } from "./roomAccess";
import "./roomChat.css";

const row = (...children: (HTMLElement | string | null)[]) => h("div", { class: "room-row" }, ...children);
const option = (value: string, label: string) => h("option", { value }, label);
function ask(title: string, fields: HTMLElement[], submit: () => Promise<unknown>) {
  const save = button(
    t("Save"),
    () => {
      save.disabled = true;
      void submit()
        .then(close)
        .catch(failure)
        .finally(() => {
          save.disabled = false;
        });
    },
    "primary",
  );
  const close = openModal(title, h("div", { class: "room-form" }, ...fields), [
    button(t("Cancel"), () => close()),
    save,
  ]);
}
function contact(rest: ChatRequest) {
  const username = h("input", { maxlength: 128, autocomplete: "off" });
  ask(
    t("Request contact"),
    [field(t("Username"), username), h("small", {}, t("Only an admin can approve a connection."))],
    async () => {
      await rest("POST", base + "/contacts", { username: username.value });
      toast(t("Request submitted. A DM appears after approval."));
    },
  );
}
// Render only explicit memberships. No host paths, search index, transcript previews or client cache.
export function roomList(rooms: VisibleRoom[], open: (id: string) => void) {
  const list = h("div", { class: "room-list" });
  for (const direct of [true, false]) {
    const group = rooms.filter((room) => !!room.dm === direct);
    if (!group.length) continue;
    list.append(h("strong", {}, direct ? t("Direct messages") : t("Protected sessions")));
    for (const room of group) {
      const label = button((room.folder ? room.folder + " / " : "") + (room.dm ? "DM · " : "") + room.name, () =>
        open(room.id),
      );
      list.append(label);
    }
  }
  return list;
}

// A revoked or missing membership always returns to the list, never a different conversation.
export function renderChats(
  root: HTMLElement,
  rest: ChatRequest,
  action: HTMLElement,
  admin?: HTMLElement,
  initial = "",
) {
  const title = h("strong", {}, t("Sessions"));
  const back = button("← " + t("Sessions"), () => open(""));
  back.hidden = true;
  const body = h("div", { class: "room-body" });
  const frame = h(
    "section",
    { class: "room-chat" },
    row(
      back,
      title,
      button(t("Request contact"), () => contact(rest)),
      admin ?? null,
      action,
    ),
    body,
  );
  root.replaceChildren(frame);
  let selected = initial,
    signature = "",
    version = 0;
  let active: ReturnType<typeof session> | undefined;
  function open(id: string) {
    selected = id;
    active = undefined;
    signature = "";
    body.replaceChildren();
    void load();
  }
  async function load() {
    const serial = ++version;
    const current = () => serial === version && frame.isConnected;
    try {
      const list = await rest<VisibleRoom[]>("GET", base);
      if (!current()) return;
      const chosen = list.find((r) => r.id === selected);
      back.hidden = !chosen;
      if (!chosen) {
        selected = "";
        active = undefined;
        title.textContent = t("Sessions");
        const next = JSON.stringify(list);
        if (signature !== next) {
          signature = next;
          const rows = roomList(list, open);
          if (!list.length)
            rows.append(
              h("p", {}, t("No sessions yet")),
              h("small", {}, t("Only sessions you belong to appear here.")),
            );
          body.replaceChildren(rows);
        }
        return;
      }
      signature = "";
      title.textContent = (chosen.dm ? "DM · " : "") + chosen.name;
      const data = await rest<RoomView>("GET", base + "/" + selected);
      if (!current()) return;
      if (!Array.isArray(data.threads) || !Array.isArray(data.todos))
        throw Error(t("Update the webapp server to 2.4.0 or later."));
      if (!active) active = session(body, rest, data.id, load);
      active.update(data);
    } catch (e) {
      if (current()) {
        active = undefined;
        signature = "";
        body.replaceChildren(
          h("p", {}, errMsg(e)),
          button(t("Reload"), () => void load()),
        );
      }
    }
  }
  async function poll() {
    if (!frame.isConnected) return;
    if (!document.hidden) await load();
    if (frame.isConnected) setTimeout(() => void poll(), 4000);
  }
  void poll();
}

function session(body: HTMLElement, rest: ChatRequest, id: string, load: () => Promise<void>) {
  const path = base + "/" + id;
  const log = h("div", { class: "room-log", role: "log" });
  const controls = h("div", { class: "room-row" });
  const composer = h("div", { class: "room-composer" });
  body.replaceChildren(controls, log, composer);
  let data: RoomView, selected: string | undefined, input: HTMLTextAreaElement | undefined;
  let previous = "",
    config = "";
  const drafts = new Map<string | undefined, string>();
  const expanded = new Set<string>();
  const current = () => data.threads.find((t) => t.id === selected);
  async function post(action: string, payload: unknown) {
    if (!log.isConnected) throw Error(t("Session closed"));
    const result = await rest<{ id?: string }>("POST", path + "/" + action, payload);
    if (log.isConnected) await load();
    return result;
  }
  const act = (action: string, payload: unknown) => void post(action, payload).catch(failure);
  function switchTo(thread?: string) {
    if (input) drafts.set(selected, input.value);
    input = undefined;
    selected = thread;
    config = "";
    draw(true);
  }
  function newThread(line: DisplayLine) {
    const title = h("input", { value: line.text.trim().slice(0, 60), maxlength: 100 });
    const mode = h(
      "select",
      {},
      option("isolated", t("Only this message")),
      option("history", t("Main chat up to this message")),
      data.project ? option("project", t("Message and shared project notes")) : null,
    );
    ask(
      t("New thread"),
      [field(t("Name"), title), field(t("AI context"), mode), h("small", {}, t("Thread visible to all members"))],
      async () => {
        const result = await post("thread", {
          action: "create",
          title: title.value,
          mode: mode.value,
          anchor: line.id,
        });
        if (result.id && data.threads.some((x) => x.id === result.id)) switchTo(result.id);
      },
    );
  }
  function finish(topic: Topic) {
    const choice = h(
      "select",
      {},
      option("archive", t("Archive only")),
      option("summary", t("Add summary to main chat")),
      option("merge", t("Copy all shared replies to main chat")),
    );
    const summary = h("textarea", { maxlength: 16000, rows: 4, placeholder: t("Summary"), hidden: true });
    choice.onchange = () => {
      summary.hidden = choice.value !== "summary";
    };
    ask(t("Finish thread"), [choice, summary], async () => {
      await post("thread", { id: topic.id, action: choice.value, text: summary.value });
      if (selected === topic.id) switchTo();
    });
  }
  function addTodo(line?: DisplayLine) {
    const thread = selected;
    const todo = h("input", { value: line?.text.slice(0, 500) ?? "", maxlength: 500 });
    const personal = check(t("Only me"), !!line?.private);
    if (line?.private) personal.box.disabled = true;
    ask(t("New todo"), [field(t("Todo"), todo), personal.row], () =>
      post("todo", { action: "create", text: todo.value, thread, private: personal.box.checked }),
    );
  }
  function park(todoId: string) {
    const date = h("input", { type: "datetime-local" });
    ask(t("Park until"), [date], () =>
      post("todo", { id: todoId, status: "parked", due: new Date(date.value).getTime() }),
    );
  }
  function tasks() {
    const items = data.todos.filter((x) => x.thread === selected);
    const rows = items.map((todo) => {
      const set = (status: string) => act("todo", { id: todo.id, status });
      const done = todo.status === "done";
      const item = h(
        "div",
        { class: "room-todo", "data-status": todo.status },
        button(done ? "✓" : "☐", () => set(done ? "open" : "done")),
        h("span", {}, (todo.private ? "🔒 " : "") + todo.text),
        todo.status === "open" ? button(t("Minimize"), () => set("minimized")) : null,
        todo.status === "parked" ? h("small", {}, new Date(todo.due!).toLocaleString()) : null,
        todo.status === "open"
          ? button(t("Park"), () => park(todo.id))
          : !done
            ? button(t("Restore todo"), () => set("open"))
            : null,
      );
      item.querySelector("button")?.setAttribute("aria-label", done ? t("Restore todo") : t("Complete todo"));
      return item;
    });
    return h("div", { class: "room-todos" }, ...rows);
  }
  function article(line: DisplayLine, archived: boolean) {
    const who =
      line.role === "assistant" ? "@" + (line.speaker ?? "pi") : line.mine ? t("You") : (line.name ?? t("User"));
    const card = h(
      "article",
      { class: "room-line" + (line.private ? " room-private" : "") },
      h("strong", {}, who + (line.private ? " · 🔒 " + t("Only me") : "")),
      h("div", {}, line.text),
    );
    if (!archived) {
      const actions = row(button("+ " + t("Todo"), () => addTodo(line)));
      if (!line.thread && !line.private) actions.prepend(button(t("New thread"), () => newThread(line)));
      if (line.private && line.role === "assistant" && !line.published)
        actions.append(
          button(t("Share answer"), () => {
            void confirmDialog(t("Share answer"), t("Publish this answer to all members?"), t("Share answer")).then(
              (ok) => {
                if (ok) act("publish", { id: line.id });
              },
            );
          }),
        );
      card.append(actions);
    }
    return card;
  }
  function badge(topic: Topic) {
    const badge = button((topic.pinned ? "📌 " : topic.archived ? "✓ " : "↳ ") + topic.title, () => switchTo(topic.id));
    badge.style.borderLeft = `5px solid hsl(${parseInt(topic.id.slice(0, 4), 16) % 360} 62% 52%)`;
    return badge;
  }
  function compose(topic?: Topic) {
    if (input) drafts.set(selected, input.value);
    const thread = selected;
    composer.replaceChildren();
    input = undefined;
    if (topic?.archived) return;
    const area = (input = h(
      "textarea",
      { rows: 2, maxlength: 16000, "aria-label": t("Chat") },
      drafts.get(thread) ?? "",
    ));
    const model = h(
      "select",
      { "aria-label": t("Model") },
      ...data.models.map((m) => option(m.role, `${m.role === "prod" ? "Prod" : "Dev"} (${m.id})`)),
    );
    const file = h("input", { type: "file", accept: "text/plain,text/markdown,.md,.txt" });
    const send = button(t("Send"), () => void submit(), "primary");
    const enabled = !!data.models.length;
    const hint = enabled
      ? ["@pi", ...(data.experts ?? []).map((e) => "@" + e), "/privat"].join(" · ")
      : t("no model configured");
    area.placeholder = data.ai === "off" ? t("AI off") : hint;
    const mode = h("small");
    const expectedAi = data.aiLimit ? data.ai : undefined;
    const limit = data.aiLimit ?? data.ai;
    const ai = h(
      "select",
      {
        "aria-label": t("AI for everyone in this session"),
        title: t("AI for everyone in this session"),
        disabled: limit === "off" || !data.aiLimit,
      },
      ...modes
        .slice(0, modes.indexOf(limit) + 1)
        .map((m) => option(m, m === "off" ? t("AI off") : m === "mention" ? t("AI on mention") : t("AI always on"))),
    );
    ai.value = data.ai;
    ai.onchange = async () => {
      const target = ai.value;
      ai.value = data.ai;
      ai.disabled = true;
      try {
        await post("ai", { mode: target });
      } catch (e) {
        failure(e);
      } finally {
        ai.disabled = false;
      }
    };
    const updateMode = () => {
      const privateTurn = /^\s*\/privat(?:e)?(?:\s|$)/i.test(area.value);
      mode.textContent = privateTurn ? "🔒 " + t("Only me") : t("AI for all");
      area.classList.toggle("room-private", privateTurn);
    };
    area.oninput = updateMode;
    updateMode();
    const priv = button("🔒 /privat", () => {
      if (!/^\s*\/privat\b/i.test(area.value)) area.value = "/privat " + area.value;
      updateMode();
      area.focus();
    });
    send.disabled = data.ai === "always" && !enabled;
    if (limit === "off") composer.append(h("small", {}, t("AI is blocked by the permissions for this session.")));
    composer.append(
      area,
      row(
        mode,
        ai,
        enabled ? model : null,
        enabled ? priv : null,
        data.voice && navigator.mediaDevices && typeof MediaRecorder !== "undefined"
          ? microphone(rest, path, area)
          : null,
        send,
      ),
    );
    if (data.attachments) composer.append(field(t("Text attachments"), file));
    async function submit() {
      if (!area.value.trim() || send.disabled) return;
      send.disabled = area.disabled = true;
      send.textContent = "…";
      try {
        const f = file.files?.[0];
        if (f && f.size > 32000) throw Error(t("Text attachments") + " ≤ 32 KB");
        const text = area.value;
        await post("send", { text, thread, expectedAi, model: model.value || undefined, attachment: await f?.text() });
        if (drafts.get(thread) === text) drafts.delete(thread);
        if (area.isConnected) {
          area.value = "";
          updateMode();
          file.value = "";
          log.scrollTop = log.scrollHeight;
        }
      } catch (e) {
        failure(e);
      } finally {
        area.disabled = send.disabled = false;
        send.textContent = t("Send");
      }
    }
  }
  function draw(scroll = false) {
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const top = log.scrollTop;
    const topic = current();
    const key = JSON.stringify([
      selected,
      topic?.archived,
      data.models,
      data.ai,
      data.aiLimit,
      data.attachments,
      data.voice,
      data.experts,
    ]);
    if (config !== key) {
      compose(topic);
      config = key;
    }
    controls.replaceChildren();
    const entries: HTMLElement[] = [];
    if (topic) {
      controls.append(
        button("← " + t("Main chat"), () => switchTo()),
        h("strong", {}, topic.title),
      );
      if (!topic.archived)
        controls.append(
          button(topic.pinned ? t("Unpin topic") : t("Pin topic"), () =>
            act("thread", { action: "pin", id: topic.id, pinned: !topic.pinned }),
          ),
          button(t("Finish thread"), () => finish(topic)),
        );
      const anchor = data.lines.find((l) => l.id === topic.anchor);
      entries.push(
        h(
          "blockquote",
          {},
          anchor?.text ?? "",
          h(
            "small",
            {},
            topic.mode === "history"
              ? t("Main chat up to this message")
              : topic.mode === "project"
                ? t("Message and shared project notes")
                : t("Only this message"),
          ),
          topic.project ? h("p", {}, topic.project) : null,
        ),
      );
    } else {
      for (const pin of data.threads.filter((t) => t.pinned)) controls.append(badge(pin));
    }
    if (!topic?.archived) controls.append(button("+ " + t("Todo"), () => addTodo()));
    const children = new Map<string, Topic[]>();
    const byThread = new Map<string, DisplayLine[]>();
    if (!topic) {
      for (const thread of data.threads) {
        if (!children.has(thread.anchor)) children.set(thread.anchor, []);
        children.get(thread.anchor)!.push(thread);
      }
      for (const line of data.lines) {
        if (!line.thread) continue;
        if (!byThread.has(line.thread)) byThread.set(line.thread, []);
        byThread.get(line.thread)!.push(line);
      }
    }
    for (const line of data.lines) {
      if (line.thread !== selected) continue;
      entries.push(article(line, !!topic?.archived));
      for (const child of children.get(line.id) ?? []) {
        const replies = byThread.get(child.id) ?? [];
        const open = expanded.has(child.id);
        const toggle = button(`${open ? "▾" : "▸"} ${replies.length}`, () => {
          if (open) expanded.delete(child.id);
          else expanded.add(child.id);
          draw();
        });
        toggle.setAttribute("aria-expanded", String(open));
        entries.push(
          h(
            "div",
            { class: "room-topic" },
            row(badge(child), toggle),
            ...(open ? replies.map((l) => h("p", {}, l.private ? "🔒 " : "", l.text)) : []),
          ),
        );
      }
    }
    log.replaceChildren(...entries, tasks());
    log.scrollTop = scroll || atBottom ? log.scrollHeight : top;
  }
  return {
    id,
    update(next: RoomView) {
      const signature = JSON.stringify(next);
      if (signature === previous) return;
      data = next;
      draw(!previous);
      previous = signature;
    },
  };
}
