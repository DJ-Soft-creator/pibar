import type {
  GrantRole,
  WorkspaceAction,
  WorkspaceItem,
  WorkspaceKind,
  WorkspaceView,
} from "../../webapp/src/server/workspaceTypes";
import { h, openModal, toast } from "./dom";
import { button, confirmDialog, field } from "./forms";
import { t } from "./i18n";
import { check, failure, type ChatRequest } from "./roomAccess";
import { hostFiles } from "./hostFiles";
import "./workspace.css";

const endpoint = "/api/rooms/workspace";
const kinds = { folder: "Folder", project: "Project", session: "Session" } as const;
const createLabels = { folder: "New folder", project: "New project", session: "New session" } as const;
const roles = { read: "Read only", write: "Participate", edit: "Edit", manage: "Manage access" } as const;
const disclosure = () =>
  t(
    "This shares the entire chat history and future messages, including attachments. For containers it also shares all existing and future contents.",
  );

// Date inputs use wall time, not UTC (including the offset on the reminder's date).
function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function row(...children: HTMLElement[]) {
  return h("div", { class: "ws-row" }, ...children);
}
function note(message: string) {
  return h("small", { class: "ws-note" }, message);
}
function dialog(title: string, contents: HTMLElement[], label?: string, submit?: () => void) {
  const actions = [button(label ? t("Cancel") : t("Close"), () => close())];
  if (label && submit) actions.push(button(label, submit, "primary"));
  const close = openModal(title, h("div", { class: "room-editor ws-form" }, ...contents), actions);
  return close;
}

export function createWorkspace(rest: ChatRequest, open: (sessionId: string) => void, extra: HTMLElement[], includeChats = true) {
  let items = new Map<string, WorkspaceItem>();
  let busy = false;
  const folded = new Set<string>();
  const account = h("strong");
  const tree = h("div", { class: "ws-tree" });
  const chats = h("section", { class: "ws-chats", tabindex: -1 });
  const jump = button(
    t("Shared chats"),
    () => {
      chats.focus();
      chats.scrollIntoView({ block: "start" });
    },
    "ws-jump",
  );
  const search = h("input", {
    type: "search",
    placeholder: t("Search by title"),
    "aria-label": t("Search by title"),
    oninput: render,
  });
  const filter = h(
    "select",
    { "aria-label": t("Workspace view"), onchange: render },
    h("option", { value: "active" }, t("Active items")),
    h("option", { value: "pinned" }, t("Pinned")),
    h("option", { value: "archive" }, t("Archive")),
  );
  let grants: WorkspaceView["grants"] = [];
  const selected = () => grants.find((g) => g.id === picker.value);
  const picker = h("select", { "aria-label": t("Host"), onchange: render });
  const hostRow = h("div", { class: "ws-row ws-search" }, h("strong", {}, t("Host")), picker);
  const hint = note("");
  const controls = h("div", { class: "ws-row ws-controls" });
  const personal = h("section", { class: "ws-personal" }, hostRow, hint, controls,
    h("div", { class: "ws-row ws-search" }, search, filter), tree);
  const node = h(
    "div",
    { class: "ws" },
    h("div", { class: "ws-row ws-head" }, account, ...extra, includeChats && jump),
    includeChats ? h("div", { class: "ws-columns" }, personal, chats) : personal,
  );

  function refresh(view: WorkspaceView) {
    account.textContent = `${t(includeChats ? "My workspace" : "Legacy workspace")} · ${view.username}`;
    items = new Map(view.items.map((item) => [item.id, item]));
    const previous = grants.length ? picker.value : undefined;
    grants = view.grants;
    picker.replaceChildren(
      ...grants.map((g) => h("option", { value: g.id }, g.name)),
      h("option", { value: "" }, t("Legacy and unavailable")),
    );
    if (previous !== undefined) picker.value = grants.some((g) => g.id === previous) ? previous : "";

    render();
  }
  async function mutate(action: WorkspaceAction, close: () => void) {
    if (busy) return;
    busy = true;
    try {
      const { id } = await rest<{ id: string }>("POST", endpoint, action);
      close();
      if ((action.action === "create" || action.action === "move") && action.parent) folded.delete(action.parent);
      try {
        refresh(await rest<WorkspaceView>("GET", endpoint));
      } catch {
        toast(t("Saved. Waiting for the workspace to refresh."));
      }
      if (
        node.isConnected &&
        (action.action === "journal" || (action.action === "create" && action.kind === "session"))
      )
        open(id);
    } catch (e) {
      failure(e);
    } finally {
      busy = false;
    }
  }

  function journal() {
    const host = selected();
    if (!host) return;
    const date = h("input", { type: "date", required: true, value: localTime(new Date()).slice(0, 10) });
    const close = dialog(`${t("Journal")} · ${host.name}`, [field(t("Date"), date)], t("Open"), () => {
      if (date.reportValidity()) void mutate({ action: "journal", grantId: host.id, day: date.value }, close);
    });
  }
  function path(item: WorkspaceItem) {
    const chain = [item];
    let parent = item.parent;
    while (parent) {
      const ancestor = items.get(parent);
      if (!ancestor) break;
      chain.unshift(ancestor);
      parent = ancestor.parent;
    }
    return chain;
  }
  function destination(grantId: string, current?: WorkspaceItem, moving?: WorkspaceItem) {
    const select = h("select", {}, h("option", { value: "" }, t("Top level")));
    for (const entry of items.values()) {
      if (entry.grantId !== grantId || entry.role !== "owner" || entry.kind === "session") continue;
      const ancestors = path(entry);
      if (moving && ancestors.includes(moving)) continue;
      select.append(
        h(
          "option",
          { value: entry.id, selected: entry.id === current?.id },
          ancestors.map((a) => a.name).join(" / ") + (entry.shared ? ` · ${t("Shared")}` : ""),
        ),
      );
    }
    const warning = note("");
    const update = () => {
      warning.textContent = items.get(select.value)?.shared ? `${t("Shared destination")} · ${disclosure()}` : "";
    };
    select.onchange = update;
    update();
    async function confirm() {
      const target = items.get(select.value);
      if (!grants.some((g) => g.id === grantId) || (select.value && target?.grantId !== grantId)) {
        toast(t("Destination no longer available."), "err");
        return;
      }
      if (target?.shared) {
        const recipients = path(target).flatMap((entry) =>
          (entry.grants ?? []).map((grant) => {
            const user = entry.contacts?.find((c) => c.id === grant.userId)?.username ?? grant.userId;
            return `${user} (${t(roles[grant.role])})`;
          }),
        );
        const warning = [recipients.join(", "), disclosure()].filter(Boolean).join(" — ");
        if (!(await confirmDialog(`${t("Shared destination")} · ${target.name}`, warning, t("Continue and share"))))
          return;
      }
      return { parent: target?.id, confirmShare: target?.shared === true };
    }
    return { field: field(t("Location"), select), warning, confirm };
  }
  function create(kind: WorkspaceKind, parent?: WorkspaceItem) {
    const name = h("input", { required: true, maxlength: 80, pattern: ".*\\S.*" });
    const host = selected();
    if (!host || (parent && parent.grantId !== host.id)) return;
    const dest = destination(host.id, parent);
    const close = dialog(
      `${t(createLabels[kind])} · ${host.name}`,
      [field(t("Name"), name), dest.field, dest.warning],
      t("Create"),
      async () => {
        if (!name.reportValidity()) return;
        const result = await dest.confirm();
        if (result)
          void mutate({ action: "create", grantId: host.id, kind, name: name.value.trim(), ...result }, close);
      },
    );
  }
  function move(item: WorkspaceItem) {
    if (!item.grantId) return;
    const dest = destination(item.grantId, items.get(item.parent ?? ""), item);
    const close = dialog(
      `${t("Move")} · ${item.name}`,
      [dest.field, dest.warning, note(t("Moving changes inherited access. Direct shares remain."))],
      t("Move"),
      async () => {
        const result = await dest.confirm();
        if (result) void mutate({ action: "move", id: item.id, ...result }, close);
      },
    );
  }
  function rename(item: WorkspaceItem) {
    const name = h("input", { value: item.name, required: true, maxlength: 80, pattern: ".*\\S.*" });
    const close = dialog(t("Rename"), [field(t("Name"), name)], t("Save"), () => {
      if (name.reportValidity()) void mutate({ action: "rename", id: item.id, name: name.value.trim() }, close);
    });
  }
  function share(item: WorkspaceItem, revokeOnly = false) {
    const contacts = item.contacts ?? [];
    const content = [
      note(disclosure()),
      note(t("Revoking a direct share does not remove inherited access or copies already delivered.")),
    ];
    for (const grant of item.grants ?? []) {
      const user = contacts.find((c) => c.id === grant.userId)?.username ?? grant.userId;
      content.push(
        row(
          h("span", {}, `${user} · ${t(roles[grant.role])}`),
          button(
            t("Revoke"),
            () => void mutate({ action: "share", id: item.id, userId: grant.userId, role: null }, close),
          ),
        ),
      );
    }
    if (revokeOnly) {
      dialog(t("Revoke"), content.slice(1));
      return;
    }
    const contact = h("select", {}, ...contacts.map((c) => h("option", { value: c.id }, c.username)));
    const role = h("select", {}, ...Object.entries(roles).map(([value, label]) => h("option", { value }, t(label))));
    if (contacts.length)
      content.push(
        field(t("Approved contact"), contact),
        field(t("Access level"), role),
        note(t("Editors can rename items. Managers can also share them with approved contacts.")),
      );
    else content.push(note(t("No approved contacts available.")));
    const close = dialog(
      `${t("Share")} · ${item.name}`,
      content,
      contacts.length ? t("Share") : undefined,
      async () => {
        const user = contacts.find((c) => c.id === contact.value);
        const level = role.value as GrantRole;
        if (
          user &&
          (await confirmDialog(`${user.username} · ${t(roles[level])}`, `${item.name} — ${disclosure()}`, t("Share")))
        )
          void mutate({ action: "share", id: item.id, userId: user.id, role: level }, close);
      },
    );
  }
  function migration(item: WorkspaceItem, closeOptions: () => void) {
    const parent = item.parent ? items.get(item.parent) : undefined;
    const targets = grants.filter((g) => !item.parent || g.id === parent?.grantId);
    if (!targets.length) return note(t("Migrate the parent first. Its host must be available."));
    const target = h("select", {}, ...targets.map((g) => h("option", { value: g.id }, g.name)));
    return row(
      field(t("Host"), target),
      button(t("Migrate item"), async () => {
        const grant = targets.find((g) => g.id === target.value);
        if (
          grant &&
          (await confirmDialog(
            item.name + " → " + grant.name,
            item.grantId
              ? t(
                  "Reconnect this item and its assigned descendants? Earlier conversations stay readable but will not be sent to the new host. Files are not copied.",
                )
              : t("Assign this item? Prior messages remain visible but the host starts with fresh AI context."),
            t("Migrate item"),
          ))
        )
          void mutate(
            { action: "migrate", id: item.id, grantId: grant.id, replace: item.grantId, confirm: true },
            closeOptions,
          );
      }),
    );
  }
  function options(item: WorkspaceItem) {
    const owner = item.role === "owner";
    const actions = row();
    function action(label: string, run: () => void) {
      actions.append(
        button(label, () => {
          close();
          run();
        }),
      );
    }
    const available = !owner || grants.some((g) => g.id === item.grantId);
    if (includeChats && available && owner && item.kind !== "session")
      for (const kind of ["session", "folder", "project"] as const)
        action(`+ ${t(kinds[kind])}`, () => create(kind, item));
    if (available && item.role !== "write" && item.role !== "read") action(t("Rename"), () => rename(item));
    if (available && owner && !item.day) action(t("Move"), () => move(item));
    if (!available && owner && item.grants?.length) action(t("Revoke"), () => share(item, true));
    if (available && (owner || item.role === "manage") && !item.day) action(t("Share"), () => share(item));
    const pinned = check(t("Pin"), !!item.pinned),
      archived = check(t("Archive"), !!item.archived);
    const reminder = h("input", {
      type: "datetime-local",
      value: item.reminder ? localTime(new Date(item.reminder)) : "",
    });
    const color = h("input", { type: "color", value: item.color ?? "#478bf5" });
    const useColor = check(t("Item color"), !!item.color);
    color.oninput = () => {
      useColor.box.checked = true;
    };
    color.setAttribute("aria-label", t("Item color"));
    const content = [
      actions,
      h("strong", {}, t("Only for me")),
      row(pinned.row, archived.row),
      row(useColor.row, color),
      field(t("Reminder"), reminder),
    ];
    if (owner) {
      if (!available && (!item.grantId || !item.parent) && grants.length)
        content.unshift(migration(item, () => close()));
      if ([...items.values()].some((child) => child.parent === item.id))
        content.push(note(t("Move or delete the contents before deleting this container.")));
      else
        content.push(
          button(
            t("Delete"),
            async () => {
              if (
                await confirmDialog(
                  t("Delete"),
                  t("Permanently delete “{name}” for everyone?", { name: item.name }),
                  t("Delete"),
                )
              )
                void mutate({ action: "delete", id: item.id }, close);
            },
            "danger",
          ),
        );
    }
    const close = dialog(item.name, content, t("Save"), () => {
      if (!reminder.reportValidity()) return;
      void mutate(
        {
          action: "mark",
          id: item.id,
          pinned: pinned.box.checked,
          archived: archived.box.checked,
          color: useColor.box.checked ? color.value : "",
          reminder: reminder.value ? new Date(reminder.value).getTime() : 0,
        },
        close,
      );
    });
  }

  function render() {
    const host = selected();
    hint.textContent = !includeChats ? "" : !grants.length
      ? t("No assigned host. Open Host requests → Propose host to request one.")
      : host
        ? ""
        : t("Read only. Use ••• to migrate one legacy item at a time.");
    controls.replaceChildren();
    if (host) {
      if (includeChats) controls.append(
        button(`+ ${t("Session")}`, () => create("session"), "primary"),
        button(`+ ${t("Folder")}`, () => create("folder")),
        button(`+ ${t("Project")}`, () => create("project")),
        button(t("Journal"), journal),
      );
      if (host.files !== "none")
        controls.append(
          button(t("Host files"), () =>
            hostFiles(
              rest,
              host,
              () => node.isConnected && selected()?.id === host.id && selected()?.files === host.files,
            ),
          ),
        );
    }
    function visible(item: WorkspaceItem) {
      return item.role !== "owner" || (host ? item.grantId === host.id : !grants.some((g) => g.id === item.grantId));
    }
    const query = search.value.trim().toLocaleLowerCase();
    const flat = !!query || filter.value === "pinned";
    const archive = filter.value === "archive";
    const children = new Map<string | undefined, WorkspaceItem[]>();
    const sorted = [...items.values()].sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (b.day ?? "").localeCompare(a.day ?? "") ||
        a.name.localeCompare(b.name),
    );
    for (const item of sorted) {
      if (!visible(item)) continue;
      if (query && !`${item.name} ${item.day ?? ""}`.toLocaleLowerCase().includes(query)) continue;
      if (filter.value === "pinned" && !item.pinned) continue;
      if (archive && !item.archived) continue;
      if (!flat && !archive && item.archived) continue;
      const ancestor = items.get(item.parent ?? "");
      const parent =
        flat || !ancestor || !visible(ancestor) || !!ancestor.archived !== archive ? undefined : item.parent;
      const group = children.get(parent) ?? [];
      group.push(item);
      children.set(parent, group);
    }
    const fragment = document.createDocumentFragment();
    function append(item: WorkspaceItem, depth: number) {
      const container = item.kind !== "session";
      const expanded = !folded.has(item.id);
      const title = item.name;
      const details = [
        item.day ?? t(kinds[item.kind]),
        item.role === "owner" ? (host?.name ?? (item.grantId ? t("Host unavailable") : t("Legacy"))) : "",
        item.role !== "owner" ? `${item.ownerName} · ${t(roles[item.role])}` : item.shared ? t("Shared") : "",
        item.archived ? t("Archive") : "",
        item.reminder ? `◷ ${new Date(item.reminder).toLocaleString()}` : "",
      ].filter(Boolean);
      if (flat && item.parent)
        details.push(
          path(item)
            .slice(0, -1)
            .map((a) => a.name)
            .join(" / "),
        );
      const main = button(
        h("span", { class: "ws-label" }, h("span", {}, item.pinned ? "★ " : "", title), note(details.join(" · "))),
        () => {
          if (!container) return open(item.id);
          if (flat) {
            search.value = "";
            filter.value = item.archived ? "archive" : "active";
            for (const entry of path(item)) folded.delete(entry.id);
          } else if (expanded) folded.add(item.id);
          else folded.delete(item.id);
          render();
          tree.querySelector<HTMLButtonElement>(`[data-item="${CSS.escape(item.id)}"] .ws-main`)?.focus();
        },
        "ws-main",
      );
      if (container && !flat) main.setAttribute("aria-expanded", String(expanded));
      main.prepend(
        h(
          "span",
          { class: "ws-symbol", "aria-hidden": "true" },
          container ? (expanded && !flat ? "▾" : "▸") : item.day ? "▦" : "◦",
        ),
      );
      const line = h("div", { class: "ws-line", "data-item": item.id }, main);
      line.style.marginInlineStart = `${Math.min(depth, 6) * 12}px`;
      if (item.color) line.style.borderInlineStartColor = item.color;
      if (item.role !== "read") {
        const more = button("•••", () => options(item), "ws-more");
        more.setAttribute("aria-label", `${t("Edit")} · ${title}`);
        line.append(more);
      }
      fragment.append(line);
      if (expanded) for (const child of children.get(item.id) ?? []) append(child, depth + 1);
    }
    const roots = children.get(undefined) ?? [];
    for (const personal of [true, false]) {
      const group = roots.filter((item) => (item.role === "owner") === personal);
      if (!group.length) continue;
      fragment.append(h("strong", { class: "ws-heading" }, personal ? t("My items") : t("Shared with me")));
      for (const entry of group) append(entry, 0);
    }
    if (!roots.length)
      fragment.append(
        note(!includeChats || !host || flat || archive ? t("No matching items.") : t("Start a session or open your daily journal.")),
      );
    tree.replaceChildren(fragment);
  }
  return {
    node,
    update(view: WorkspaceView, shared: HTMLElement) {
      refresh(view);
      chats.replaceChildren(shared);
    },
  };
}
