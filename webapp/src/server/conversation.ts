import { randomUUID } from "node:crypto";
import type { Expert, Line, Room, RoomView, Speaker, Topic, Transcript } from "./roomTypes.js";

type Body = Record<string, unknown>;
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= max;
const visible = (owner: string | undefined, user: string) => !owner || owner === user;

// Never return internal user IDs, including those on private records.
export function conversation(
  data: Transcript,
  user: string,
  name: (id: string) => string | undefined,
): Pick<RoomView, "lines" | "threads" | "todos"> {
  return {
    threads: data.threads.map(({ hostScope, ...topic }) => topic),
    lines: data.lines
      .filter((l) => visible(l.owner, user))
      .map(({ hostScope, author, owner, ...l }) => ({
        ...l,
        id: l.id!,
        mine: author === user,
        name: author ? name(author) : undefined,
        private: owner ? true : undefined,
      })),
    todos: data.todos
      .filter((t) => visible(t.owner, user))
      .map(({ owner, ...t }) => ({
        ...t,
        private: owner ? true : undefined,
        status: t.status === "parked" && t.due! <= Date.now() ? "open" : t.status,
      })),
  };
}

// Construct a new SDK history from text only. Private prompts/answers are never replayed,
// not even on the next public turn by the same person.
export function context(data: Transcript, topic?: Topic, hostScope?: string): Line[] {
  // Never replay shared/legacy text on a private destination, or private context in a shared turn.
  const allowed = (l: Line) => !l.noAI && l.hostScope === hostScope;
  const main = data.lines.filter((l) => !l.thread && !l.owner);
  const clean = (l: Line): Line => ({ role: l.role, text: l.text, author: "" });
  if (!topic) return main.filter(allowed).slice(-40).map(clean);
  const index = main.findIndex((l) => l.id === topic.anchor);
  if (index < 0) throw Error("Unknown anchor");
  const seed = main
    .slice(topic.mode === "history" ? Math.max(0, index - 19) : index, index + 1)
    .filter(allowed)
    .map(clean);
  if (topic.mode === "project" && topic.project && topic.hostScope === hostScope)
    seed.unshift({ role: "user", author: "", text: topic.project });
  const replies = data.lines.filter((l) => l.thread === topic.id && !l.owner && allowed(l));
  return [...seed, ...replies.slice(seed.length - 40).map(clean)];
}

export function invocation(value: string, experts: Expert[] = [], enabled = true) {
  const privateTurn = /^\s*\/privat(?:e)?(?=\s|$)/i.test(value);
  const prompt = privateTurn ? value.replace(/^\s*\/privat(?:e)?\s*/i, "") : value;
  const mention = /(?:^|\s)@(pi|coach|experte)\b|^\s*\/(pi|coach|experte)\b/i.exec(prompt);
  const speaker = ((mention?.[1] ?? mention?.[2])?.toLowerCase() ?? "pi") as Speaker;
  if (
    (enabled && speaker !== "pi" && !experts.includes(speaker)) ||
    !prompt.trim() ||
    (!privateTurn && /^\s*\/privat/i.test(value))
  )
    return null;
  return { privateTurn, prompt, speaker, requested: privateTurn || !!mention };
}

function threadAction(data: Transcript, room: Room, user: string, b: Body): number {
  if (b.action === "create") {
    const anchor = data.lines.find((l) => l.id === b.anchor && !l.thread && !l.owner);
    if (!anchor || !text(b.title, 100) || (b.mode !== "isolated" && b.mode !== "history" && b.mode !== "project"))
      return 400;
    if (b.mode === "project" && !room.project) return 403;
    data.threads.push({
      id: randomUUID(),
      title: b.title.trim(),
      anchor: anchor.id!,
      mode: b.mode,
      pinned: false,
      archived: false,
      project: b.mode === "project" ? room.project : undefined,
    });
    return 200;
  }
  const topic = data.threads.find((t) => t.id === b.id);
  if (!topic || topic.archived) return 404;
  if (b.action === "pin" && typeof b.pinned === "boolean") {
    topic.pinned = b.pinned;
    return 200;
  }
  const noAI = data.lines.find((l) => l.id === topic.anchor)?.noAI;
  if (b.action === "summary") {
    if (!text(b.text, 16000)) return 400;
    data.lines.push({ id: randomUUID(), role: "user", author: user, noAI, text: `↳ ${topic.title}\n${b.text}` });
  } else if (b.action === "merge") {
    data.lines.push({ id: randomUUID(), role: "user", author: user, noAI, text: `↳ ${topic.title}` });
    const replies = data.lines.filter((l) => l.thread === topic.id && !l.owner);
    for (const line of replies) data.lines.push({ ...line, id: randomUUID(), thread: undefined });
  } else if (b.action !== "archive") return 400;
  topic.archived = true;
  topic.pinned = false;
  return 200;
}

// Synchronous read/modify/write under the same room lock as an AI turn.
export function change(data: Transcript, room: Room, user: string, action: string, b: Body): number {
  if (action === "thread") return threadAction(data, room, user, b);
  if (action === "publish") {
    const line = data.lines.find((l) => l.id === b.id && l.owner === user && l.role === "assistant" && !l.published);
    if (!line || data.threads.some((t) => t.id === line.thread && t.archived)) return 404;
    line.published = true;
    data.lines.push({
      id: randomUUID(),
      text: line.text,
      role: "assistant",
      author: "",
      speaker: line.speaker,
      thread: line.thread,
    });
    return 200;
  }
  if (action !== "todo") return 400;
  if (b.action === "create") {
    if (!text(b.text, 500) || typeof b.private !== "boolean") return 400;
    const topic = data.threads.find((t) => t.id === b.thread && !t.archived);
    if (b.thread !== undefined && !topic) return 404;
    data.todos.push({
      id: randomUUID(),
      text: b.text.trim(),
      thread: topic?.id,
      owner: b.private ? user : undefined,
      status: "open",
    });
    return 200;
  }
  const todo = data.todos.find((t) => t.id === b.id && visible(t.owner, user));
  if (!todo) return 404;
  if (b.status === "parked") {
    if (typeof b.due !== "number" || !Number.isSafeInteger(b.due) || b.due <= Date.now() || b.due > 8640000000000000)
      return 400;
    todo.due = b.due;
  } else if (b.status === "open" || b.status === "done" || b.status === "minimized") delete todo.due;
  else return 400;
  todo.status = b.status;
  return 200;
}
