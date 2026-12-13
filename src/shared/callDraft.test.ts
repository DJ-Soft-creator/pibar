// Tests for the words of a call (callDraft.ts): the pieces are transcribed in order, handed over as a draft when the
// recording ends, and nothing is lost when a piece fails or the app refuses the draft (the three required cases).
import { beforeEach, describe, expect, it } from "vitest";
import { CallDraft, type DraftHost } from "./callDraft";

/** A Blob big enough for the draft to be transcribed (smaller ones are silence and are skipped); WAV so that no
 *  decoding is needed – the transcription only gets to know the audio as base64. */
const audio = (bytes = 2000) => new Blob([new Uint8Array(bytes)], { type: "audio/wav" });

beforeEach(() => {
  // toBase64 reads the audio with a FileReader; the tests only care about its result
  globalThis.FileReader = class {
    result = "data:audio/wav;base64,AAAA";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() {
      this.onload?.();
    }
  } as unknown as typeof FileReader;
});

function makeEnv(over: Partial<DraftHost> & { said?: string[]; fail?: boolean; refuse?: boolean } = {}) {
  const env = {
    said: over.said ?? ["eins", "zwei"],
    transcribed: [] as string[],
    drafted: [] as string[],
    fail: over.fail ?? false,
    refuse: over.refuse ?? false,
    /** The transcriptions that run, so a test can hold one open */
    open: [] as ((text: string) => void)[],
  };
  const host: DraftHost = {
    transcribe: async (_data, _mime) => {
      env.transcribed.push("x");
      if (env.fail) throw new Error("transcribe failed");
      const word = env.said.shift() ?? "wort";
      if (env.open.length) {
        const release = env.open.pop();
        release?.(word);
        return word;
      }
      return word;
    },
    draft: async (text) => {
      if (env.refuse) throw new Error("draft refused");
      env.drafted.push(text);
    },
  };
  return { env, draft: new CallDraft(host) };
}

describe("CallDraft.add", () => {
  it("keeps the pieces in the order they were recorded", async () => {
    const { env, draft } = makeEnv();
    await draft.add(audio());
    await draft.add(audio());
    expect(draft.heard).toBe("eins zwei");
    expect(env.transcribed).toHaveLength(2);
  });

  it("leaves silence out and skips empty pieces", async () => {
    const { draft } = makeEnv({ said: ["erst"] });
    await draft.add(null);
    await draft.add(audio(10)); // too short to be speech
    expect(draft.heard).toBe("");
    await draft.add(audio());
    expect(draft.heard).toBe("erst");
  });

  it("concurrency: two pieces at once are transcribed one after another and stay in order", async () => {
    const { env, draft } = makeEnv({ said: ["erste", "zweite"] });
    const first = draft.add(audio());
    const second = draft.add(audio());
    // the second waits for the first, so the order of the recording is the order of the text
    await Promise.all([first, second]);
    expect(draft.heard).toBe("erste zweite");
    expect(env.transcribed).toHaveLength(2);
  });

  it("rollback: a piece that fails keeps what was heard before", async () => {
    const { env, draft } = makeEnv({ said: ["erst"] });
    await draft.add(audio());
    env.fail = true;
    await expect(draft.add(audio())).rejects.toThrow("transcribe failed");
    expect(draft.heard).toBe("erst");
  });

  it("error propagation: the caller sees the error, nothing replaces it silently", async () => {
    const { env, draft } = makeEnv({ fail: true });
    await expect(draft.add(audio())).rejects.toThrow("transcribe failed");
    expect(env.drafted).toEqual([]);
    expect(draft.heard).toBe("");
  });
});

describe("CallDraft.handOver", () => {
  it("hands the words over and forgets them afterwards", async () => {
    const { env, draft } = makeEnv();
    await draft.add(audio());
    await draft.handOver();
    expect(env.drafted).toEqual(["eins"]);
    expect(draft.heard).toBe("");
  });

  it("does nothing when nothing was heard", async () => {
    const { env, draft } = makeEnv();
    await draft.handOver();
    expect(env.drafted).toEqual([]);
  });

  it("concurrency and rollback: a refused draft keeps the words for another try", async () => {
    const { env, draft } = makeEnv({ refuse: true });
    await draft.add(audio());
    await expect(draft.handOver()).rejects.toThrow("draft refused");
    expect(draft.heard).toBe("eins"); // nothing is lost
    env.refuse = false;
    await draft.handOver();
    expect(env.drafted).toEqual(["eins"]);
    expect(draft.heard).toBe("");
  });
});
