import { errMsg, h, openModal, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import type { Access, Identity, Policy, Room, VisibleRoom } from "../../../src/server/access";
import { rest, type PublicUser } from "../rest";
import { button, confirmDialog, empty, field, header } from "../ui";

const base = "/api/rooms";
const access = `${base}/access`;
const failure = (e: unknown) => toast(errMsg(e), "err");
const aiLabels = () => ({ off: t("AI off"), mention: t("Only @pi"), always: t("Always") });
function check(label: string, checked: boolean) {
  const box = h("input", { type: "checkbox", checked });
  return { box, row: h("label", { class: "check" }, box, ` ${label}`) };
}
function editor(dev: string, policy?: Policy) {
  const prod = check("Prod (code-vt)", policy?.models.includes("prod") ?? true);
  const test = check(`Dev (${dev})`, policy?.models.includes("dev") ?? false);
  const clock = check("clock", !!policy?.tools.includes("clock"));
  const lookup = check("MCP · lookup", !!policy?.tools.includes("lookup"));
  const mcp = check("MCP", !!policy?.mcp);
  const voice = check(t("Voice"), !!policy?.voice);
  const attachments = check(t("Text attachments"), !!policy?.attachments);
  const mode = h(
    "select",
    {},
    ...Object.entries(aiLabels()).map(([value, label]) =>
      h("option", { value, selected: value === (policy?.ai ?? "always") }, label),
    ),
  );
  const node = h(
    "div",
    { class: "form" },
    field(t("AI replies"), mode),
    prod.row,
    h("span", { class: "muted" }, t("QS (unassigned)")),
    test.row,
    clock.row,
    mcp.row,
    lookup.row,
    voice.row,
    attachments.row,
  );
  function read(): Policy {
    const models: Policy["models"] = [],
      tools: Policy["tools"] = [];
    if (prod.box.checked) models.push("prod");
    if (test.box.checked) models.push("dev");
    if (clock.box.checked) tools.push("clock");
    if (lookup.box.checked) tools.push("lookup");
    return {
      models,
      tools,
      ai: mode.value as Policy["ai"],
      voice: voice.box.checked,
      attachments: attachments.box.checked,
      mcp: mcp.box.checked,
    };
  }
  return { node, read };
}
export async function accessPanel(users: PublicUser[], refresh: () => void) {
  const data = await rest<Access & { dev: string }>("GET", access);
  function edit(title: string, body: HTMLElement, save: () => Promise<unknown>) {
    const close = openModal(title, body, [
      button(t("Cancel"), () => close()),
      button(
        t("Save"),
        () =>
          void save()
            .then(() => {
              close();
              refresh();
            })
            .catch(failure),
        "primary",
      ),
    ]);
  }
  function identity(user: PublicUser) {
    const item = data.identities.find((x) => x.userId === user.id);
    const policy = editor(data.dev, item?.policy);
    const login = h("input", { value: item?.local?.login ?? "", placeholder: "pibar_…" });
    const uid = h("input", { type: "number", min: 1000, max: 59999, value: item?.local?.uid ?? "" });
    const body = h(
      "div",
      { class: "form" },
      field(t("Local account (optional)"), login),
      field("UID", uid),
      policy.node,
    );
    edit(user.username, body, () => {
      const next: Identity = { userId: user.id, policy: policy.read() };
      if (login.value || uid.value) next.local = { login: login.value.trim(), uid: Number(uid.value) };
      return rest("PUT", `${access}/users/${user.id}`, next);
    });
  }
  function session(room?: Room) {
    const name = h("input", { value: room?.name ?? "", maxlength: 80 });
    const members = users.map((u) => ({ ...check(u.username, !!room?.members.includes(u.id)), id: u.id }));
    const policy = editor(data.dev, room?.policy);
    const body = h(
      "div",
      { class: "form" },
      field(t("Name"), name),
      h("strong", {}, t("Members see the full chat history")),
      ...members.map((m) => m.row),
      policy.node,
    );
    edit(t("Protected sessions"), body, () =>
      rest("POST", `${access}/rooms`, {
        id: room?.id,
        name: name.value.trim(),
        members: members.filter((m) => m.box.checked).map((m) => m.id),
        policy: policy.read(),
      }),
    );
  }
  return h(
    "section",
    { class: "card stack" },
    h("h2", {}, t("Protected sessions")),
    h("p", {}, t("Select members explicitly. The strictest permissions apply to everyone, including admins.")),
    ...users.map((u) => button(`${t("Permissions")} · ${u.username}`, () => identity(u))),
    ...data.rooms.map((room) =>
      h(
        "div",
        { class: "row-actions" },
        button(`${t("Edit")} · ${room.name}`, () => session(room)),
        button(
          t("Delete"),
          () => {
            void confirmDialog(t("Delete"), room.name, t("Delete"))
              .then((ok) => {
                if (ok) return rest("DELETE", `${access}/rooms/${room.id}`).then(refresh);
              })
              .catch(failure);
          },
          "danger",
        ),
      ),
    ),
    button(t("New session"), () => session(), "primary"),
  );
}

function microphone(path: string, input: HTMLTextAreaElement) {
  let recorder: MediaRecorder | undefined;
  const mic = button(t("Voice"), () => {
    if (recorder?.state === "recording") {
      recorder.stop();
      return;
    }
    mic.disabled = true;
    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        const release = () => stream.getTracks().forEach((track) => track.stop());
        if (!input.isConnected) {
          release();
          return;
        }
        try {
          const rec = (recorder = new MediaRecorder(stream));
          const chunks: Blob[] = [];
          rec.ondataavailable = (e) => chunks.push(e.data);
          rec.onstop = () => {
            clearInterval(timer);
            release();
            mic.textContent = t("Voice");
            if (!input.isConnected) return;
            const reader = new FileReader();
            reader.onload = () =>
              void rest<{ text: string }>("POST", path + "/voice", { audio: String(reader.result).split(",")[1] })
                .then(({ text }) => {
                  input.value += text;
                })
                .catch(failure);
            reader.readAsDataURL(new Blob(chunks));
          };
          rec.start();
          mic.textContent = t("Stop");
          const started = Date.now();
          const timer = setInterval(() => {
            if ((!input.isConnected || Date.now() - started > 30000) && rec.state === "recording") rec.stop();
          }, 300);
        } catch (e) {
          release();
          throw e;
        }
      })
      .catch(failure)
      .finally(() => {
        mic.disabled = false;
      });
  });
  return mic;
}

// A separate shell, not a filtered version of the operator UI. No session paths, stored drafts, sockets or HTML.
export async function renderRooms(root: HTMLElement, action: HTMLElement) {
  const frame = h("section", { class: "protected-chat" });
  root.replaceChildren(frame);
  const title = header(t("Protected sessions"), [action]);
  frame.append(title);
  try {
    const rooms = await rest<VisibleRoom[]>("GET", base);
    if (!rooms.length) {
      frame.append(empty(t("No sessions yet")));
      return;
    }
    const pick = h(
      "select",
      { "aria-label": t("Sessions") },
      ...rooms.map((r) => h("option", { value: r.id }, r.name)),
    );
    const body = h("div", { class: "protected-body" });
    frame.append(pick, body);
    function open(room: VisibleRoom) {
      const path = `${base}/${room.id}`;
      const log = h("div", { class: "protected-log", role: "log" });
      const input = h("textarea", { rows: 3, maxlength: 16000, "aria-label": t("Chat") });
      const file = h("input", { type: "file", accept: "text/plain,text/markdown,.md,.txt" });
      const model = h(
        "select",
        { "aria-label": t("Model") },
        ...room.models.map((m) => h("option", { value: m.role }, `${m.role === "prod" ? "Prod" : "Dev"} (${m.id})`)),
      );
      const send = button(t("Send"), () => void submit(), "primary");
      const unavailable = room.ai !== "off" && !room.models.length;
      send.disabled = unavailable && room.ai === "always";
      body.replaceChildren(
        h(
          "div",
          { class: "row-actions" },
          h("small", {}, `${t("Public")} · ${aiLabels()[room.ai]}`),
          room.models.length ? model : null,
          unavailable ? t("no model configured") : null,
        ),
        log,
        input,
        room.attachments ? field(t("Text attachments"), file) : h("span"),
        h(
          "div",
          { class: "row-actions" },
          room.voice && navigator.mediaDevices && typeof MediaRecorder !== "undefined" ? microphone(path, input) : null,
          send,
        ),
      );
      let count = -1,
        pending = false;
      async function load() {
        if (!log.isConnected || pending) return;
        pending = true;
        try {
          const { lines, ...fresh } = await rest<
            VisibleRoom & { lines: { role: string; text: string; mine: boolean }[] }
          >("GET", path);
          if (!log.isConnected) return;
          if (JSON.stringify(fresh) !== JSON.stringify(room)) {
            void renderRooms(root, action);
            return;
          }
          if (count !== lines.length) {
            log.replaceChildren(
              ...lines.map((l) =>
                h(
                  "article",
                  { class: "card" },
                  h("strong", {}, l.role === "assistant" ? "Pi" : l.mine ? t("You") : t("User")),
                  h("div", {}, l.text),
                ),
              ),
            );
            count = lines.length;
            log.scrollTop = log.scrollHeight;
          }
        } catch (e) {
          if (log.isConnected) {
            body.replaceChildren(empty(errMsg(e)));
          }
        } finally {
          pending = false;
        }
      }
      async function submit() {
        if (!input.value.trim() || send.disabled) return;
        send.disabled = true;
        input.disabled = true;
        send.textContent = "…";
        try {
          const f = file.files?.[0];
          if (f && f.size > 32000) throw Error(t("Text attachments") + " ≤ 32 KB");
          await rest("POST", path + "/send", {
            text: input.value,
            model: model.value || undefined,
            attachment: await f?.text(),
          });
          input.value = "";
          file.value = "";
          await load();
        } catch (e) {
          failure(e);
        } finally {
          input.disabled = false;
          send.disabled = false;
          send.textContent = t("Send");
          input.focus();
        }
      }
      void load();
      const timer = setInterval(() => {
        if (!log.isConnected) clearInterval(timer);
        else if (!document.hidden) void load();
      }, 4000);
    }
    pick.onchange = () => open(rooms[pick.selectedIndex]);
    open(rooms[0]);
  } catch (e) {
    frame.append(empty(errMsg(e)));
  }
}
