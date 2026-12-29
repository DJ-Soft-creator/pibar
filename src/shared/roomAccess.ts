import { errMsg, h, openModal, toast } from "./dom";
import { t } from "./i18n";
import type { AdminView, Identity, Policy, Room, Expert } from "../../webapp/src/server/roomTypes";
import { button, confirmDialog, field } from "./forms";
export type ChatRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export const base = "/api/rooms";
const access = `${base}/access`;
export const failure = (e: unknown) => toast(errMsg(e), "err");
export const aiLabels = () => ({ off: t("AI off"), mention: t("Only on mention"), always: t("Always") });
export function check(label: string, checked: boolean) {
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
export async function accessPanel(rest: ChatRequest, refresh: () => void) {
  const data = await rest<AdminView>("GET", access);
  const { users } = data;
  const userName = (id: string) => users.find((u) => u.id === id)?.username ?? "—";
  function decide(id: string, approve: boolean) {
    void rest("POST", access + "/contacts", { id, approve })
      .then(refresh)
      .catch(failure);
  }
  function edit(title: string, body: HTMLElement, save: () => Promise<unknown>) {
    body.classList.add("room-editor");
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
  function identity(user: AdminView["users"][number]) {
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
  function session(room?: Room, dm = room?.dm) {
    const folder = h("input", { value: room?.folder ?? "", maxlength: 80 });
    const project = h("textarea", { maxlength: 8000, rows: 3 }, room?.project ?? "");
    const experts: Expert[] = ["coach", "experte"];
    const toggles = experts.map((e) => ({ ...check("@" + e, !!room?.experts?.includes(e)), e }));
    const name = h("input", { value: room?.name ?? "", maxlength: 80 });
    const members = users.map((u) => ({ ...check(u.username, !!room?.members.includes(u.id)), id: u.id }));
    if (dm && room) for (const m of members) m.box.disabled = true;
    const policy = editor(
      data.dev,
      room?.policy ??
        (dm ? { models: ["prod"], tools: [], mcp: false, voice: false, attachments: false, ai: "off" } : undefined),
    );
    const body = h(
      "div",
      { class: "form" },
      dm ? h("strong", {}, t("Select two contacts")) : field(t("Name"), name),
      field(t("Shared folder"), folder),
      field(t("Project notes visible to all members"), project),
      ...toggles.map((x) => x.row),
      h("strong", {}, t("Members see the full chat history")),
      ...members.map((m) => m.row),
      policy.node,
    );
    edit(t("Protected sessions"), body, () =>
      rest("POST", `${access}/rooms`, {
        id: room?.id,
        name: dm ? "DM" : name.value.trim(),
        dm,
        folder: folder.value.trim() || undefined,
        project: project.value.trim() || undefined,
        experts: toggles.filter((x) => x.box.checked).map((x) => x.e),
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
    ...data.requests.map((c) =>
      h(
        "div",
        { class: "room-row" },
        h("strong", {}, userName(c.from) + " → " + userName(c.to)),
        button(t("Approve DM"), () => decide(c.id, true)),
        button(t("Decline"), () => decide(c.id, false)),
      ),
    ),
    ...users.map((u) => button(`${t("Permissions")} · ${u.username}`, () => identity(u))),
    ...data.rooms.map((room) =>
      h(
        "div",
        { class: "row-actions" },
        button(`${t("Edit")} · ${room.dm ? room.members.map(userName).join(" ↔ ") : room.name}`, () => session(room)),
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
    button(t("New DM"), () => session(undefined, true)),
    button(t("New session"), () => session(), "primary"),
  );
}

export function microphone(rest: ChatRequest, path: string, input: HTMLTextAreaElement) {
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
                  input.dispatchEvent(new Event("input"));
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
