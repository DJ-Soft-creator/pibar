import { errMsg, h, openModal, toast } from "./dom";
import { t } from "./i18n";
import {
  localAccountError,
  localAccountConflict,
  type AdminView,
  type Identity,
  type Policy,
  type Room,
  type Expert,
} from "../../webapp/src/server/roomTypes";
import { button, confirmDialog, field } from "./forms";
export type ChatRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export const base = "/api/rooms";
const access = `${base}/access`;
export const failure = (e: unknown) => toast(errMsg(e), "err");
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
    ...Object.entries({ off: t("AI blocked"), mention: t("Allow mentions only"), always: t("Allow all AI modes") }).map(
      ([value, label]) => h("option", { value, selected: value === (policy?.ai ?? "always") }, label),
    ),
  );
  const node = h(
    "div",
    { class: "form" },
    field(t("AI permissions"), mode, t("This is a limit. Members switch AI on or off in the chat.")),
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
    const alert = h("div", { class: "room-account-error", role: "alert" });
    body.append(alert);
    body.addEventListener("input", () => {
      alert.textContent = "";
    });
    const submit = button(
      t("Save"),
      async () => {
        submit.disabled = true;
        try {
          await save();
          close();
          refresh();
        } catch (e) {
          const message = errMsg(e);
          alert.textContent = message === localAccountConflict ? t(localAccountConflict) : message;
          alert.scrollIntoView({ block: "nearest" });
        } finally {
          submit.disabled = false;
        }
      },
      "primary",
    );
    const close = openModal(title, body, [button(t("Cancel"), () => close()), submit]);
  }
  function pushover(user: AdminView["users"][number]) {
    const path = access + "/pushover/" + user.id;
    const key = h("input", {
      type: "password",
      autocomplete: "new-password",
      autocapitalize: "none",
      spellcheck: "false",
    });
    const info = h(
      "p",
      {},
      user.pushover ? t("A User Key is saved. Enter a new one to replace it.") : t("No User Key saved."),
    );
    const remove = check(t("Remove User Key and stop DM alerts"), false);
    remove.box.onchange = () => {
      key.disabled = remove.box.checked;
    };
    const test = button(t("Test saved key"), async () => {
      test.disabled = true;
      try {
        await rest("POST", path, { action: "test" });
        toast(t("Pushover accepted the test notification."));
      } catch {
        toast(t("Pushover test failed. Check both keys and the server connection."), "err");
      } finally {
        test.disabled = false;
      }
    });
    const body = h(
      "div",
      { class: "form" },
      h(
        "p",
        {},
        t("Notify this user about incoming DMs, even when the webapp is closed. No names or message text are sent."),
      ),
      !data.pushoverAvailable ? h("strong", {}, t("Set PIBAR_PUSHOVER_TOKEN on the server to enable delivery.")) : null,
      info,
      field("Pushover User Key", key),
      user.pushover ? remove.row : null,
      user.pushover && data.pushoverAvailable ? test : null,
    );
    edit("Pushover · " + user.username, body, async () => {
      if (remove.box.checked) await rest("POST", path, { action: "remove" });
      else {
        const value = key.value.trim();
        if (!/^[a-zA-Z0-9]{30}$/.test(value)) throw Error(t("Enter a 30-character Pushover User Key."));
        await rest("POST", path, { action: "save", key: value });
      }
      key.value = "";
    });
  }
  function identity(user: AdminView["users"][number]) {
    const item = data.identities.find((x) => x.userId === user.id);
    const policy = editor(data.dev, item?.policy);
    const link = check(t("Link an existing Linux account (optional)"), !!item?.local);
    const login = h("input", {
      type: "text",
      autocomplete: "off",
      autocapitalize: "none",
      value: item?.local?.login ?? "",
      placeholder: "pibar_sample",
    });
    const uid = h("input", {
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      value: item?.local?.uid ?? "",
      placeholder: "1000–59999",
    });
    const mapping = h(
      "div",
      { hidden: !link.box.checked },
      field(t("Linux login (not the webapp username)"), login),
      field("UID", uid),
    );
    link.box.onchange = () => {
      mapping.hidden = !link.box.checked;
    };
    const body = h(
      "div",
      { class: "form" },
      policy.node,
      link.row,
      h(
        "small",
        {},
        item?.local
          ? t("Unchecking this removes the link, not the Linux account.")
          : t("Webapp permissions work without a Linux account."),
      ),
      mapping,
    );
    edit(user.username, body, async () => {
      const next: Identity = { userId: user.id, policy: policy.read() };
      if (link.box.checked) {
        const name = login.value.trim();
        const number = /^\d+$/.test(uid.value.trim()) ? Number(uid.value) : NaN;
        const issue = localAccountError(name, number);
        if (issue) throw Error(t(issue));
        next.local = { login: name, uid: number };
      }
      await rest("PUT", `${access}/users/${user.id}`, next);
      toast(t("Permissions saved"));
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
        (dm ? { models: ["prod"], tools: [], mcp: false, voice: false, attachments: false, ai: "mention" } : undefined),
    );
    const body = h(
      "div",
      { class: "form" },
      dm ? h("strong", {}, t("Select two contacts")) : field(t("Name"), name),
      dm ? h("small", {}, t("Only the two selected accounts see this DM in Sessions.")) : null,
      dm && !room ? h("small", {}, t("New DMs start with AI off.")) : null,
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
    ...users.map((u) =>
      h(
        "div",
        { class: "room-row" },
        button(`${t("Permissions")} · ${u.username}`, () => identity(u)),
        button(`Pushover · ${u.username}${u.pushover ? " ✓" : ""}`, () => pushover(u)),
      ),
    ),
    ...data.rooms.map((room) =>
      h(
        "div",
        { class: "row-actions" },
        button(`${t("Edit")} · ${room.dm ? "DM · " + room.members.map(userName).join(" ↔ ") : room.name}`, () =>
          session(room),
        ),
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

export function microphone(rest: ChatRequest, path: string, input: HTMLTextAreaElement, audience?: string) {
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
              void rest<{ text: string }>("POST", path + "/voice", {
                audience,
                audio: String(reader.result).split(",")[1],
              })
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
