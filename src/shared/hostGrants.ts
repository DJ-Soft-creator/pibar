import type { AdminGrants, GrantAction, GrantView, Profile } from "../../webapp/src/server/delegationTypes";
import type { AdminView } from "../../webapp/src/server/roomTypes";
import type { ChatRequest } from "./roomAccess";
import { errMsg, h, toast } from "./dom";
import { button, confirmDialog, field } from "./forms";
import { t } from "./i18n";
import "./hostGrants.css";

const path = "/api/rooms/delegation";
type Result = { ok: true; plan?: string; confirmation?: string };

function describe(p: Profile) {
  const host = p.address.includes(":") ? `[${p.address}]` : p.address;
  return `${p.name} · ${p.login}@${host}:${p.port} · UID ${p.uid}${p.native ? ` · ${t("Native host sessions")}` : ""}`;
}

export async function hostGrantsPanel(rest: ChatRequest, data: AdminView, refresh: () => void): Promise<HTMLElement> {
  const title = t("Personal host access");
  const panel = h("fieldset", { class: "host-grants stack", "aria-label": title }, h("h2", {}, title));
  let state: AdminGrants;
  try {
    state = await rest<AdminGrants>("GET", path);
  } catch (e) {
    panel.append(h("span", { role: "alert" }, errMsg(e)), button(t("Reload host access"), refresh));
    return panel;
  }
  const { profiles, grants } = state;
  const roles = { none: t("No file access"), read: t("Read only"), write: t("Read and write") };
  const preview = h("div", { "aria-live": "polite" });
  const status = h("span", { role: "status" });
  const post = (body: GrantAction) => rest<Result>("POST", path, body);

  function action(label: string, run: () => Promise<void>, cls = "") {
    const trigger = button(
      label,
      async () => {
        if (panel.disabled || !trigger.isConnected) return;
        panel.disabled = true;
        status.textContent = t("Working on host access…");
        try {
          await run();
        } catch (e) {
          toast(errMsg(e), "err");
        } finally {
          status.textContent = "";
          panel.disabled = false;
        }
      },
      cls,
    );
    return trigger;
  }

  function target(userId: string, p: Profile, requestId?: string) {
    return { userId, profile: p.id, fingerprint: p.fingerprint, ...(requestId ? { requestId } : {}) };
  }
  function test(binding: ReturnType<typeof target>) {
    return action(t("Test connection"), async () => {
      await post({ action: "test", ...binding });
      toast(t("Host connection verified."));
    });
  }
  const matches = (userId: string, p: Profile) =>
    (p.native ? [] : data.hostRequests ?? []).filter(
      (r) => r.status === "approved" && r.userId === userId && r.address === p.address && r.port === p.port && !r.login,
    );

  for (const grant of grants) {
    const user = data.users.find((u) => u.id === grant.userId);
    const p = profiles.find((p) => p.id === grant.profile && p.fingerprint === grant.fingerprint);
    const current = user && p && (!grant.requestId || matches(user.id, p).some((r) => r.id === grant.requestId));
    const personal = data.hostRequests?.find(
      (r) => r.id === grant.requestId && r.login && grant.profile === `user-${r.id}`,
    );
    const summary = `${user?.username ?? grant.userId} → ${p ? describe(p) : personal ? `${personal.name} · ${personal.login}@${personal.address}:${personal.port}` : `${grant.name} · ${grant.profile}`} · ${roles[grant.files]}`;
    const revoke = action(
      t("Revoke"),
      async () => {
        if ((await confirmDialog(t("Revoke host access?"), summary, t("Revoke"))) && panel.isConnected) {
          await post({ action: "revoke", id: grant.id });
          refresh();
        }
      },
      "danger",
    );
    revoke.setAttribute("aria-label", `${t("Revoke")} · ${summary}`);
    panel.append(
      h(
        "div",
        { class: "room-row" },
        h("strong", {}, summary),
        current && p
          ? test(target(grant.userId, p, grant.requestId))
          : personal?.status === "approved"
            ? h("span", {}, t("Approved"))
            : h("span", {}, t("Outdated grant")),
        revoke,
      ),
    );
  }
  if (!grants.length) panel.append(h("small", {}, t("No hosts assigned yet.")));
  panel.append(
    h(
      "small",
      {},
      t(
        "The operator verifies the destination and host key, then installs a static profile for each dedicated login under PIBAR_DELEGATED_DIR on the server. Never use the operator login.",
      ),
    ),
  );
  if (!profiles.length || !data.users.length) {
    panel.append(h("strong", {}, profiles.length ? t("No accounts available.") : t("No verified profiles installed.")));
    return panel;
  }

  const option = (value: string, label: string) => h("option", { value }, label);
  const account = h(
    "select",
    {},
    option("", t("Choose an account")),
    ...data.users.map((u) => option(u.id, u.username)),
  );
  const profile = h("select", {}, option("", t("Choose a profile")), ...profiles.map((p) => option(p.id, describe(p))));
  const details = h("div", { class: "form" });
  function selection() {
    details.replaceChildren();
    preview.replaceChildren();
    const user = data.users.find((u) => u.id === account.value);
    const p = profiles.find((p) => p.id === profile.value);
    if (!user || !p) return;
    const summary = `${user.username} → ${describe(p)}`;
    const proposals = matches(user.id, p);
    const request = h("select", {}, option("", t("No linked request")), ...proposals.map((r) => option(r.id, r.name)));
    const files = h("select", {}, ...Object.entries(roles).map(([id, label]) => option(id, label)));
    if (p.native) files.value = "write";
    const nativeWarning = p.native ? t("Native sessions grant full access as this dedicated SSH login. Never use an operator login.") : "";
    const actions = h("div", { class: "room-row" });
    const controls = () => {
      preview.replaceChildren();
      const binding = target(user.id, p, request.value);
      const role = files.value as GrantView["files"];
      actions.replaceChildren(test(binding));
      if (p.provision)
        actions.append(
          action(t("Preview setup"), async () => {
            preview.replaceChildren();
            const { plan, confirmation } = await post({ action: "plan", ...binding });
            if (!plan?.trim() || !confirmation?.trim()) throw Error(t("Incomplete setup plan. Preview again."));
            const apply = action(
              t("Apply setup"),
              async () => {
                if (
                  !(await confirmDialog(t("Apply setup?"), `${summary} — ${warning}`, t("Apply setup"))) ||
                  !apply.isConnected
                )
                  return;
                preview.replaceChildren();
                await post({ action: "apply", ...binding, confirmation });
                toast(t("Setup complete. Test the connection before assigning access."));
              },
              "danger",
            );
            const warning = t(
              "This changes the Linux host and can create a login and home directory. Check the target and plan first.",
            );
            preview.replaceChildren(h("strong", {}, summary), h("pre", {}, plan), h("p", {}, warning), apply);
          }),
        );
      actions.append(
        action(
          t("Assign host"),
          async () => {
            if (
              (await confirmDialog(t("Assign host"), `${summary} · ${nativeWarning || roles[role]}`, t("Assign host"))) &&
              actions.isConnected
            ) {
              preview.replaceChildren();
              await post({ action: "assign", ...binding, files: role });
              refresh();
            }
          },
          "primary",
        ),
      );
    };
    request.onchange = files.onchange = controls;
    details.append(h("strong", {}, summary));
    if (proposals.length) details.append(field(t("Approved request (optional)"), request));
    details.append(p.native ? h("p", {}, nativeWarning) : field(t("File access"), files), actions);
    controls();
  }
  account.onchange = profile.onchange = selection;
  panel.append(field(t("Account"), account), field(t("Verified login profile"), profile), details, preview, status);
  return panel;
}
