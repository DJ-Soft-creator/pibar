// Boundary shared by clients and server. Only a safe summary crosses to regular accounts.
export interface GrantView {
  id: string;
  name: string;
  files: "none" | "read" | "write";
}
export interface Grant extends GrantView {
  userId: string;
  profile: string;
  fingerprint: string;
  requestId?: string;
}
// Independently verified, immutable deployment profile. No path or key from HTTP.
export interface Profile {
  subject?: string; // server-only stable host-key + UID identity
  id: string;
  name: string;
  address: string;
  port: number;
  login: string;
  uid: number;
  fingerprint: string; // digest of profile, pinned host key and dedicated public key
  provision: boolean; // separate, fixed restricted provisioning identity is configured
  native?: true; // explicit full Pi/SSH access as this dedicated OS account, not the workspace worker
}
export interface AdminGrants {
  profiles: Profile[];
  grants: Grant[];
}
export type GrantAction =
  | {
      action: "assign";
      userId: string;
      profile: string;
      fingerprint: string;
      requestId?: string;
      files: GrantView["files"];
    }
  | { action: "revoke"; id: string }
  | {
      action: "test" | "plan" | "apply";
      profile: string;
      fingerprint: string;
      userId: string;
      requestId?: string;
      confirmation?: string;
    };
// GET /api/rooms/delegation admin -> AdminGrants. POST same path admin -> {ok:true,plan?:string,confirmation?:string}.
// GET /api/rooms/workspace adds grants:GrantView[]; each owned item has grantId?:string (missing = legacy), never expose to collaborators.
// POST workspace create/journal requires grantId; {action:"migrate",id,grantId,confirm:true} binds one legacy item.
// GET/POST /api/rooms/host-files via POST only, JSON payload {grantId, ...FileAction}.
export type FileAction =
  | { action: "list" }
  | { action: "download" | "delete"; name: string }
  | { action: "upload"; name: string; data: string };
export interface FileResult {
  files?: { name: string; size: number }[];
  data?: string;
  ok?: boolean;
}
export interface HostTurn {
  roomId: string;
  modelId: string;
  prompt: string;
  speaker?: string;
  instructions?: string;
  history: { role: "assistant" | "user"; text: string }[];
  tools: string[];
}
export interface DelegatedRuntime {
  profiles(): Profile[];
  test(profile: Profile, signal: AbortSignal): Promise<void>;
  provision(profile: Profile, apply: boolean, signal: AbortSignal): Promise<string>;
  answer(profile: Profile, turn: HostTurn, signal: AbortSignal): Promise<string>;
  files(profile: Profile, action: FileAction, signal: AbortSignal, grantId: string): Promise<FileResult>;
}
