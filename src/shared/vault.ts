import { h, openModal } from "./dom";
import { button, confirmDialog, field } from "./forms";
import { t } from "./i18n";
import { base, failure, type ChatRequest } from "./roomAccess";
import "./vault.css";

const path = base + "/vault";
const textLimit = 32000;
interface Entry {
  id: string;
  name: string;
  size: number;
}
interface Listing {
  files: Entry[];
  limits: { file: number; total: number; count: number };
}

function bytes(n: number) {
  return n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KiB` : `${+(n / 1024 ** 2).toFixed(2)} MiB`;
}
function readData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}
function textOnly(data: Uint8Array) {
  let value = "";
  if (data.length <= textLimit) {
    try {
      value = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      /* not UTF-8 */
    }
  }
  if (!value.trim() || /\p{Cc}/u.test(value.replace(/[\t\r\n]/g, ""))) throw Error(t("Text only: UTF-8, up to 32 KB."));
  return value;
}

// Never preview, navigate to the file, or reuse its original content type.
function save(name: string, data: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  const link = h("a", { download: name, href: url, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function show(rest: ChatRequest, trigger: HTMLButtonElement, onText?: (text: string) => void) {
  const title = onText ? t("Attach private text") : t("Private files");
  const body = h("div", { class: "vault-list" }, t("Loading files …"));
  const close = openModal(title, body, [button(t("Close"), () => close())]);
  const active = () => body.isConnected && trigger.isConnected;
  let busy = false;
  async function run(task: () => Promise<void>) {
    if (busy || !active()) return;
    busy = true;
    body.inert = true;
    try {
      await task();
    } catch (e) {
      if (active()) failure(e);
    } finally {
      busy = false;
      body.inert = false;
    }
  }
  async function change(body: unknown) {
    if (!active()) return;
    await rest("POST", path, body);
    if (active()) await refresh();
  }
  async function refresh() {
    const { files, limits } = await rest<Listing>("GET", path);
    if (!active()) return;
    const used = files.reduce((n, f) => n + f.size, 0);
    const warning = t(
      "Sending shares a copy with this chat, including future members and any AI used here. Deleting the private file does not remove that copy.",
    );
    const checkName = (name: string, id?: string) => {
      if (
        !name ||
        name !== name.trim() ||
        new TextEncoder().encode(name).length > 150 ||
        /[\p{C}\p{Zl}\p{Zp}<>:"/\\|?*]/u.test(name) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ||
        name.startsWith(".") ||
        name.endsWith(".") ||
        files.some((f) => f.id !== id && f.name === name)
      )
        throw Error(t("Choose a unique, short file name without path or special characters."));
    };
    function rename(file: Entry) {
      const input = h("input", { value: file.name, maxlength: 150 });
      const done = openModal(t("Rename"), field(t("Name"), input), [
        button(t("Cancel"), () => done()),
        button(
          t("Save"),
          () =>
            run(async () => {
              checkName(input.value, file.id);
              await change({ action: "rename", id: file.id, name: input.value });
              done();
            }),
          "primary",
        ),
      ]);
      input.select();
    }
    function row({ id, name, size }: Entry) {
      const download = button(onText ? t("Attach a copy") : t("Download"), () =>
        run(async () => {
          if (onText && !(await confirmDialog(title, `${name} — ${warning}`, t("Attach a copy")))) return;
          if (!active()) return;
          const result = await rest<Entry & { data: string }>("POST", path, { action: "download", id });
          if (!active()) return;
          const data = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
          if (!onText) return save(result.name, data);
          const text = textOnly(data);
          close();
          onText(text);
        }),
      );
      download.disabled = !!onText && (!size || size > textLimit);
      const line = h(
        "div",
        { class: "vault-row" },
        h("strong", {}, h("bdi", {}, name)),
        h("small", {}, bytes(size)),
        download,
      );
      if (!onText)
        line.append(
          button(t("Rename"), () => rename({ id, name, size })),
          button(
            t("Delete"),
            () =>
              run(async () => {
                if (await confirmDialog(t("Delete file?"), name, t("Delete"))) await change({ action: "delete", id });
              }),
            "danger",
          ),
        );
      return line;
    }
    body.replaceChildren();
    if (onText) body.append(h("strong", {}, t("Text only: UTF-8, up to 32 KB.")), h("p", {}, warning));
    else {
      const input = h("input", { type: "file", hidden: true });
      input.onchange = () => {
        const file = input.files?.[0];
        input.value = "";
        if (file)
          void run(async () => {
            checkName(file.name);
            if (file.size > limits.file || used + file.size > limits.total || files.length >= limits.count)
              throw Error(t("This file exceeds your storage limits."));
            await change({ action: "upload", name: file.name, data: await readData(file) });
          });
      };
      body.append(
        h("small", {}, t("Private to your account. Up to {max} per file.", { max: bytes(limits.file) })),
        h(
          "div",
          { class: "vault-row" },
          h(
            "strong",
            {},
            t("{count} of {limit} files · {used} of {total}", {
              count: files.length,
              limit: limits.count,
              used: bytes(used),
              total: bytes(limits.total),
            }),
          ),
          input,
          button(t("Upload"), () => input.click(), "primary"),
        ),
      );
    }
    if (!files.length) body.append(h("p", { class: "muted" }, t("No files")));
    body.append(...files.sort((a, b) => a.name.localeCompare(b.name)).map(row));
  }
  void run(async () => {
    try {
      await refresh();
    } catch (e) {
      close();
      failure(e);
    }
  });
}

export function vaultButton(rest: ChatRequest): HTMLButtonElement {
  const trigger = button(t("Private files"), () => show(rest, trigger));
  return trigger;
}
export function vaultAttachment(rest: ChatRequest, onText: (text: string) => void): HTMLButtonElement {
  const trigger = button(t("Attach private text"), () => show(rest, trigger, onText));
  return trigger;
}
