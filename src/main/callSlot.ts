// The one call slot of the app (only one call at a time, there is one microphone): the call of the main window
// (callMode.ts) and the call of the quick bar (quickCall.ts) claim it when they start, which ends a call of the other
// side ("Other call ended"), and free it when they hang up. The menu bar's "🎙" follows whether the slot is taken, so
// it also shows for a call whose window is hidden. The rule itself is pure (claimSlot/releaseSlot in quickCall.ts).
import { api } from "../shared/api";
import { toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { type CallOwner, claimSlot, releaseSlot } from "../shared/quickCall";

let owner: CallOwner | null = null;
const enders: Partial<Record<CallOwner, () => void>> = {};

/** How the call of one side is ended when the other one starts (hang up, tell the bar) */
export function registerCaller(who: CallOwner, end: () => void) {
  enders[who] = end;
}

function mark() {
  void api.indicatorSet("call", owner !== null).catch(() => {});
}

/** `who` starts a call: the slot is theirs, a call of the other side ends */
export function claimCall(who: CallOwner) {
  const { owner: next, end } = claimSlot(owner, who);
  // taken first: the ender of the other side frees the slot as well, which must not free it for `who`
  owner = next;
  mark();
  if (!end) return;
  enders[end]?.();
  toast(t("Other call ended"));
}

/** `who` hung up (a call that was ended by the other side leaves the slot with it) */
export function releaseCall(who: CallOwner) {
  const next = releaseSlot(owner, who);
  if (next === owner) return;
  owner = next;
  mark();
}
