export const modes = ["off", "mention", "always"] as const;
export const roles = ["prod", "dev"] as const; // QS deliberately unbound
export const tools = ["clock", "lookup"] as const;
export interface Policy {
  models: (typeof roles)[number][];
  tools: (typeof tools)[number][];
  mcp: boolean;
  voice: boolean;
  attachments: boolean;
  ai: (typeof modes)[number];
}
export function defaults(): Policy {
  return { models: ["prod"], tools: [], mcp: false, voice: false, attachments: false, ai: "always" };
}
// Shared by the permissions dialog and the server. Keep in sync with provision-local-user.sh.
export function localAccountError(login: unknown, uid: unknown) {
  if (typeof login !== "string" || !/^pibar_[a-z][a-z0-9_]{0,23}$/.test(login))
    return "Use a Linux login such as pibar_sample: pibar_ followed by 1–24 lowercase letters, digits or underscores, starting with a letter.";
  if (typeof uid !== "number" || !Number.isSafeInteger(uid) || uid < 1000 || uid >= 60000)
    return "Enter the Linux account’s numeric UID (1000–59999).";
  return null;
}
export const localAccountConflict = "This Linux login or UID is already linked to another user.";
export interface Identity {
  userId: string;
  policy: Policy;
  // Optional external subject, never a login mechanism or the source of a grant.
  local?: { login: string; uid: number };
}
export interface Room {
  /** Active mode for all members. policy.ai is the admin ceiling. */
  aiMode?: Policy["ai"];
  dm?: boolean;
  folder?: string;
  project?: string;
  experts?: Expert[];
  id: string;
  name: string;
  members: string[];
  policy: Policy;
}
export interface Access {
  requests: Contact[];
  identities: Identity[];
  rooms: Room[];
}
export interface Contact {
  id: string;
  from: string;
  to: string;
}
export type Expert = "coach" | "experte";
export type Speaker = "pi" | Expert;
export interface Line {
  hostScope?: string;
  id?: string;
  thread?: string;
  owner?: string;
  speaker?: Speaker;
  published?: boolean;
  noAI?: boolean;
  role: "user" | "assistant";
  text: string;
  author: string;
}
export interface VisibleRoom {
  dm?: boolean;
  folder?: string;
  project?: string;
  experts?: Expert[];
  id: string;
  name: string;
  ai: Policy["ai"];
  models: { role: Policy["models"][number]; id: string }[];
  voice: boolean;
  attachments: boolean;
}

export interface Topic {
  hostScope?: string;
  id: string;
  title: string;
  anchor: string;
  mode: "isolated" | "history" | "project";
  pinned: boolean;
  archived: boolean;
  project?: string;
}
export interface Todo {
  id: string;
  text: string;
  thread?: string;
  owner?: string;
  status: "open" | "minimized" | "done" | "parked";
  due?: number;
}
export interface Transcript {
  lines: Line[];
  threads: Topic[];
  todos: Todo[];
}
export interface DisplayLine extends Omit<Line, "author" | "owner" | "hostScope"> {
  id: string;
  name?: string;
  mine: boolean;
  private?: boolean;
}
export interface RoomView extends VisibleRoom {
  workspace?: { offline: boolean; readOnly: boolean; shared: boolean; audience: string };
  aiLimit: Policy["ai"];
  lines: DisplayLine[];
  threads: Topic[];
  todos: (Omit<Todo, "owner"> & { private?: boolean })[];
}
export interface HostRequest {
  id: string;
  userId: string;
  name: string;
  address: string;
  port: number;
  /** Login the requesting user supplied; used only after approval. */
  login?: string;
  authType?: "password" | "key";
  /** Verified OS identity for credential-backed requests. */
  uid?: number;
  /** Pinned ssh-ed25519 host key for credential-backed requests. */
  hostKey?: string;
  status: "pending" | "approved" | "declined";
  native?: true; // Admin verified and explicitly approved normal Pi access using this dedicated SSH login.
}
export interface AdminView extends Access {
  hostRequests?: HostRequest[];
  dev: string;
  pushoverAvailable: boolean;
  users: { id: string; username: string; pushover: boolean }[];
}
