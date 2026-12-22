// pibar-screen.ts — lets Pi look at the Mac on which PiBar runs and, if the user allows it, operate it. Installed by
// PiBar (screen_install in src-tauri/src/screen.rs). The tools exist only in a Pi that PiBar started with the
// environment variable PIBAR_SCREEN:
//   share   → screen_view (one screenshot per call)
//   control → screen_view, screen_click, screen_type, screen_key, screen_scroll
// Nothing is done here: every call goes to PiBar as a dialog request (title "pibar-screen", the request as JSON).
// PiBar asks the user to approve it (or the user allowed the session to go on without questions for a chosen time)
// and only then takes the screenshot or performs the action, see src/main/screenControl.ts. Without PiBar (Pi's own terminal, the webapp, runs in the background) the tools are
// not registered, and without a window to ask nothing can happen.

const TAG = "pibar-screen";
const env = (process.env.PIBAR_SCREEN ?? "").trim();
const MODE: "off" | "share" | "control" = env === "control" ? "control" : env === "share" ? "share" : "off";

/** Size of the last screenshot this Pi saw: coordinates of clicks and scrolls refer to it */
let last: { width: number; height: number } | null = null;

interface Answer {
  ok: boolean;
  error?: string;
  note?: string;
  image?: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

/** Ask PiBar (and through it the user); undefined from Pi = the dialog was cancelled */
async function ask(ctx: any, req: Record<string, unknown>): Promise<Answer> {
  if (!ctx?.hasUI || typeof ctx?.ui?.input !== "function")
    return { ok: false, error: "No PiBar window to ask the user – screen tools only work in PiBar on the Mac." };
  const model = ctx.model;
  if (model && Array.isArray(model.input) && !model.input.includes("image"))
    return {
      ok: false,
      error:
        `Pi has the current model (${model.provider ?? "?"}/${model.id ?? "?"}) listed as text only, so no screenshot was ` +
        "taken or sent. This says nothing about the model itself. Tell the user: switch to a model with image input, or, " +
        'if this one can see, add "input": ["text", "image"] to its entry in ~/.pi/agent/models.json on this host and ' +
        "restart the session.",
    };
  let raw: unknown;
  try {
    raw = await ctx.ui.input(TAG, JSON.stringify({ v: 1, ...req }));
  } catch (e) {
    return { ok: false, error: `PiBar did not answer: ${String(e)}` };
  }
  if (typeof raw !== "string" || !raw) return { ok: false, error: "The user cancelled the request." };
  try {
    return JSON.parse(raw) as Answer;
  } catch {
    return { ok: false, error: "PiBar sent an answer that could not be read." };
  }
}

/** Tool result: text (and the new screenshot, if there is one) */
function result(ans: Answer, done: string) {
  const content: any[] = [];
  if (ans.ok) {
    const parts = [done];
    if (ans.image && ans.width && ans.height) {
      last = { width: ans.width, height: ans.height };
      parts.push(`Screenshot ${ans.width}×${ans.height} px; coordinates are pixels from the top left of this image.`);
    }
    if (ans.note) parts.push(ans.note);
    content.push({ type: "text", text: parts.join("\n") });
    if (ans.image) content.push({ type: "image", data: ans.image, mimeType: ans.mimeType || "image/jpeg" });
  } else {
    content.push({ type: "text", text: ans.error || "Not done." });
  }
  return { content, details: { ok: ans.ok, mode: MODE } };
}

/** Clicks and scrolls need a screenshot to refer to */
function needShot() {
  return {
    content: [{ type: "text", text: "Take a screenshot with screen_view first – coordinates refer to it." }],
    details: { ok: false, mode: MODE },
  };
}

const reasonProp = {
  type: "string",
  description: "One short sentence for the user: why you want to do this. PiBar shows it in the approval dialog.",
};

const SHARE_HINT =
  "You can only look: the user shares the screen but you cannot click or type. Tell the user step by step what to " +
  "click or type (name buttons and menus as they appear on the screen), then ask for a new screenshot if needed.";
const CONTROL_HINT =
  "You may operate the Mac with screen_click, screen_type, screen_key and screen_scroll. PiBar asks the user to approve " +
  "each action unless the user allowed them for a while; a declined action means: ask what to do instead. After each " +
  "action you get a new screenshot. Before anything that sends, buys, deletes or cannot be undone, ask the user in the chat.";

export default function (pi: any) {
  // always there, so PiBar can tell that the extension is installed
  pi.registerCommand("pibar-screen", {
    description: "Screen tools of PiBar: shows whether this session may see or operate the Mac (set in PiBar)",
    handler: async (_args: string, ctx: any) => {
      const text =
        MODE === "control"
          ? "Screen: Pi may look and operate the Mac – every action needs your approval in PiBar."
          : MODE === "share"
            ? "Screen: Pi may ask for screenshots – each one needs your approval in PiBar."
            : "Screen: off. Turn it on in PiBar (session header → Screen).";
      ctx.ui?.notify?.(text, "info");
    },
  });

  if (MODE === "off") return;

  pi.registerTool({
    name: "screen_view",
    label: "Screen: screenshot",
    description: [
      "Take one screenshot of the user's Mac screen (main display). PiBar asks the user to approve it unless the user allowed screenshots for a while.",
      "Use it when the user asks you to look at their screen, to find where something is, or to check the result",
      "of a step. Do not call it repeatedly without a reason.",
      MODE === "control" ? CONTROL_HINT : SHARE_HINT,
    ].join(" "),
    parameters: { type: "object", properties: { reason: reasonProp } },
    async execute(_id: string, params: any, _signal: any, _onUpdate: any, ctx: any) {
      const ans = await ask(ctx, { action: "view", reason: params?.reason });
      return result(ans, "The user shared a screenshot.");
    },
  });

  if (MODE !== "control") return;

  pi.registerTool({
    name: "screen_click",
    label: "Screen: click",
    description:
      "Click at a point of the latest screenshot (x, y in pixels from its top left). button: left (default) or " +
      "right; double: true for a double click. The user approves the click in PiBar first.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number", description: "x in pixels of the latest screenshot" },
        y: { type: "number", description: "y in pixels of the latest screenshot" },
        button: { type: "string", enum: ["left", "right"] },
        double: { type: "boolean" },
        reason: reasonProp,
      },
      required: ["x", "y"],
    },
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      if (!last) return needShot();
      const ans = await ask(ctx, {
        action: "click",
        x: Number(p.x),
        y: Number(p.y),
        button: p.button === "right" ? "right" : "left",
        double: !!p.double,
        imgW: last.width,
        imgH: last.height,
        reason: p.reason,
      });
      return result(ans, "Clicked.");
    },
  });

  pi.registerTool({
    name: "screen_type",
    label: "Screen: type",
    description:
      "Type text into the focused field (click it first). Line breaks press Return. The user approves the text in " +
      "PiBar first. Never type passwords or other secrets – ask the user to type those themselves.",
    parameters: {
      type: "object",
      properties: { text: { type: "string", description: "Text to type (at most 2000 characters)" }, reason: reasonProp },
      required: ["text"],
    },
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      const ans = await ask(ctx, { action: "type", text: String(p.text ?? ""), reason: p.reason });
      return result(ans, "Typed.");
    },
  });

  pi.registerTool({
    name: "screen_key",
    label: "Screen: key",
    description:
      'Press a key or shortcut, e.g. "enter", "escape", "tab", "cmd+c", "cmd+shift+t", "down". Modifiers: cmd, ' +
      "shift, ctrl, alt. Keys are physical US key positions (on other layouts a letter may sit elsewhere). The user " +
      "approves it in PiBar first.",
    parameters: {
      type: "object",
      properties: { keys: { type: "string", description: "Key or shortcut" }, reason: reasonProp },
      required: ["keys"],
    },
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      const ans = await ask(ctx, { action: "key", keys: String(p.keys ?? ""), reason: p.reason });
      return result(ans, "Key pressed.");
    },
  });

  pi.registerTool({
    name: "screen_scroll",
    label: "Screen: scroll",
    description:
      "Scroll at a point of the latest screenshot (x, y in pixels). direction: up, down, left, right; amount: lines " +
      "(1–30, default 5). The user approves it in PiBar first.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        direction: { type: "string", enum: ["up", "down", "left", "right"] },
        amount: { type: "number" },
        reason: reasonProp,
      },
      required: ["x", "y", "direction"],
    },
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      if (!last) return needShot();
      const ans = await ask(ctx, {
        action: "scroll",
        x: Number(p.x),
        y: Number(p.y),
        direction: String(p.direction ?? "down"),
        amount: Number(p.amount ?? 5),
        imgW: last.width,
        imgH: last.height,
        reason: p.reason,
      });
      return result(ans, "Scrolled.");
    },
  });
}
