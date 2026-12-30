import type { GrantView } from "./delegationTypes.js";

// Data transferred between the workspace API and both unprivileged clients.
export type WorkspaceRole = "read" | "write" | "edit" | "manage" | "owner";
export type GrantRole = Exclude<WorkspaceRole, "owner">;
export type WorkspaceKind = "folder" | "project" | "session";
export interface WorkspaceItem {
  id: string;
  kind: WorkspaceKind;
  name: string;
  parent?: string;
  // Host binding is visible only to the owner.
  readonly grantId?: string;
  role: WorkspaceRole;
  shared: boolean;
  ownerName: string;
  day?: string;
  pinned?: boolean;
  archived?: boolean;
  color?: string;
  reminder?: number;
  // Only for people allowed to manage this item. Direct grants only, inherited rights apply separately.
  grants?: { userId: string; role: GrantRole }[];
  contacts?: { id: string; username: string }[];
}
export interface WorkspaceView {
  username: string;
  items: WorkspaceItem[];
  grants: GrantView[];
}
export type WorkspaceAction =
  | { action: "create"; grantId: string; kind: WorkspaceKind; name: string; parent?: string; confirmShare?: boolean }
  | { action: "journal"; grantId: string; day: string }
  | { action: "migrate"; replace?: string; id: string; grantId: string; confirm: true }
  | { action: "rename"; id: string; name: string }
  | { action: "move"; id: string; parent?: string; confirmShare?: boolean }
  | { action: "mark"; id: string; pinned?: boolean; archived?: boolean; color?: string; reminder?: number }
  | { action: "share"; id: string; userId: string; role: GrantRole | null }
  | { action: "delete"; id: string };
// POST /api/rooms/workspace accepts WorkspaceAction, returns {id:string}; GET returns WorkspaceView.
// A mark of color:"" or reminder:0 clears it. Color is a CSS #rrggbb. Day is YYYY-MM-DD.
