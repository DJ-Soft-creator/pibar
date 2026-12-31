import type { VisibleRoom } from "../../src/server/roomTypes.js";

export const maxChatDepth = 8;
export const maxChatFolders = 100;
export const chatFolderKey = (path: readonly string[]) => JSON.stringify(path);
export const validChatFolderName = (name: string) => !!name && name.trim() === name && name.length <= 64 && !/[\/\p{C}]/u.test(name);

export interface ChatLayout {
  folders: string[][];
  placements: Record<string, string[]>;
  collapsed: string[];
}

const readPath = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length <= maxChatDepth && value.every((part) => typeof part === "string" && validChatFolderName(part))
    ? [...value] as string[] : undefined;

export function readChatLayout(value: unknown): ChatLayout {
  const layout = value && typeof value === "object" ? value as Partial<ChatLayout> : {};
  const folders = (Array.isArray(layout.folders) ? layout.folders.slice(0, maxChatFolders) : [])
    .flatMap((f) => { const path = readPath(f); return path?.length ? [path] : []; });
  const placements = Object.create(null) as Record<string, string[]>;
  if (layout.placements && typeof layout.placements === "object") {
    for (const [id, value] of Object.entries(layout.placements).slice(0, 256)) {
      const path = readPath(value);
      if (id.length <= 128 && path) placements[id] = path;
    }
  }
  const collapsed = Array.isArray(layout.collapsed)
    ? layout.collapsed.filter((v) => typeof v === "string" && v.length <= 600).slice(0, 256)
    : [];
  return { folders, placements, collapsed };
}

export interface ChatFolder {
  path: string[];
  folders: Map<string, ChatFolder>;
  rooms: VisibleRoom[];
}

export function chatTree(rooms: readonly VisibleRoom[], layout: ChatLayout, directLabel: string): ChatFolder {
  const root: ChatFolder = { path: [], folders: new Map(), rooms: [] };
  function folder(path: string[]) {
    let at = root;
    for (const part of path) {
      let next = at.folders.get(part);
      if (!next) {
        next = { path: [...at.path, part], folders: new Map(), rooms: [] };
        at.folders.set(part, next);
      }
      at = next;
    }
    return at;
  }
  for (const path of layout.folders) folder(path);
  for (const room of rooms) {
    // `project` is shared AI context, not a folder path.
    const defaults = (room.folder ?? "").split("/").map((v) => v.trim()).filter(validChatFolderName).slice(0, maxChatDepth);
    folder(Object.prototype.hasOwnProperty.call(layout.placements, room.id) ? layout.placements[room.id]! :
      defaults.length ? defaults : room.dm ? [directLabel] : []).rooms.push(room);
  }
  return root;
}

export function chatFolderPaths(node: ChatFolder): string[][] {
  return [node.path, ...[...node.folders.values()].flatMap(chatFolderPaths)];
}
