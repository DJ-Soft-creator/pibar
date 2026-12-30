import type { FileAction, FileResult, GrantView } from "../../webapp/src/server/delegationTypes";
import { toBase64 } from "./attach";
import { h, openModal } from "./dom";
import { button, confirmDialog, field } from "./forms";
import { t } from "./i18n";
import { failure, type ChatRequest } from "./roomAccess";

export function hostFiles(rest: ChatRequest, grant: GrantView, current: () => boolean) {
  if (grant.files === "none") return;
  const write = grant.files === "write";
  const body = h("div", { class: "room-editor ws-form ws-files" }, t("Loading files …"));
  const close = openModal(`${t("Host files")} · ${grant.name}`, body, [button(t("Close"), () => close())]);
  const active = () => body.isConnected && current();
  async function request(action: FileAction) {
    if (!active()) throw Error(t("Host unavailable"));
    return rest<FileResult>("POST", "/api/rooms/host-files", { grantId: grant.id, ...action });
  }
  async function run(task: () => Promise<void>) {
    if (body.inert) return;
    if (!active()) return close();
    body.inert = true;
    try {
      await task();
    } catch (e) {
      if (active()) failure(e);
    } finally {
      body.inert = false;
      if (!active()) close();
    }
  }
  async function list() {
    const { files = [] } = await request({ action: "list" });
    if (!active()) return;
    body.replaceChildren(
      h("small", { class: "ws-note" }, t("Separate from private files. Single files up to 2 MiB. No overwriting.")),
    );
    if (write) {
      const input = h("input", { type: "file" });
      body.append(
        field(t("Host files"), input),
        button(
          t("Upload"),
          () =>
            run(async () => {
              const file = input.files?.[0];
              if (!file) return;
              if (file.size > 2 * 1024 ** 2) throw Error(t("Maximum file size: 2 MiB."));
              const name = file.name;
              if (
                !name ||
                name === "." ||
                name === ".." ||
                /[\\/\p{C}]/u.test(name) ||
                files.some((f) => f.name === name)
              )
                throw Error(t("Choose a unique, short file name without path or special characters."));
              await request({ action: "upload", name, data: toBase64(await file.arrayBuffer()) });
              await list();
            }),
          "primary",
        ),
      );
    } else body.append(h("strong", {}, t("Read only")));
    if (!files.length) body.append(h("span", {}, t("No files")));
    for (const { name, size } of files) {
      const row = h(
        "div",
        { class: "ws-row" },
        h("span", {}, `${name} · ${size} B`),
        button(t("Download"), () =>
          run(async () => {
            const { data } = await request({ action: "download", name });
            if (!active() || data === undefined) return;
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            const href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
            const link = h("a", { download: name, href, hidden: true });
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(href), 60000);
          }),
        ),
      );
      if (write)
        row.append(
          button(
            t("Delete"),
            () =>
              run(async () => {
                if (await confirmDialog(t("Delete"), `${grant.name} · ${name}`, t("Delete"))) {
                  await request({ action: "delete", name });
                  await list();
                }
              }),
            "danger",
          ),
        );
      body.append(row);
    }
  }
  void run(list);
}
