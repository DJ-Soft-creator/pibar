// Tests for reading aloud (voice.ts): the words that are read, and ⏸/▶ – a pause we asked for must not be taken for
// "finished" (the call mode used to think the reading was over), and WebKit's resume() that often does nothing is
// replaced by reading the sentence again. Includes the three required cases (concurrency, rollback, error).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { isSpeechPaused, isSpeaking, pauseSpeaking, resumeSpeaking, speak, speakableText, stopSpeaking } from "./voice";

vi.mock("./api", () => ({
  api: {
    speakText: vi.fn(async () => ({ data: "AAAA", mimeType: "audio/wav" })),
  },
}));

/** An audio element that reports what it is told to do */
class FakeAudio {
  static all: FakeAudio[] = [];
  src = "";
  paused = true;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onpause: (() => void) | null = null;
  constructor(src?: string) {
    this.src = src ?? "";
    FakeAudio.all.push(this);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.onpause?.();
  }
}

/** speechSynthesis with the known flaw: resume() does nothing */
class FakeSynth {
  static current: FakeSynth | null = null;
  speaking = false;
  paused = false;
  spoken: FakeUtterance[] = [];
  speak(u: FakeUtterance) {
    this.spoken.push(u);
    this.speaking = true;
  }
  pause() {
    this.paused = true;
  }
  resume() {
    // WebKit: nothing happens
  }
  cancel() {
    this.speaking = false;
    this.paused = false;
  }
  getVoices() {
    return [];
  }
}

class FakeUtterance {
  text: string;
  lang = "";
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onboundary: ((e: { charIndex?: number }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
  /** The voice has read the utterance */
  end() {
    FakeSynth.current!.speaking = false;
    this.onend?.();
  }
}

const SYSTEM = { tts: { provider: "system", voice: "" } } as never;
const API = { tts: { provider: "api", voice: "" } } as never;

/** Let the promise chains run */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  FakeAudio.all = [];
  const synth = new FakeSynth();
  FakeSynth.current = synth;
  const g = globalThis as unknown as Record<string, unknown>;
  g.speechSynthesis = synth;
  g.SpeechSynthesisUtterance = FakeUtterance;
  g.Audio = FakeAudio;
  g.window = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) };
});

afterEach(() => {
  stopSpeaking();
});

describe("speakableText", () => {
  it("drops code blocks and Markdown symbols", () => {
    expect(speakableText("# Title\n\nUse `npm i` and **bold**.\n\n```sh\nrm -rf x\n```\n- item")).toBe(
      "Title Use npm i and bold. item",
    );
  });
  it("keeps link text", () => expect(speakableText("See [docs](https://x.y)")).toBe("See docs"));
});

describe("pause and play while reading", () => {
  it("holds the system voice and reads the paused sentence again when resume does nothing", async () => {
    let done = false;
    const reading = speak(SYSTEM, "Erster Satz! Zweiter Satz!").then(() => (done = true));
    await settle();
    const synth = FakeSynth.current!;
    expect(synth.spoken.map((u) => u.text)).toEqual(["Erster Satz! Zweiter Satz!"]);
    synth.spoken[0].onboundary?.({ charIndex: 14 }); // the voice is at the second sentence
    pauseSpeaking();
    expect(isSpeechPaused()).toBe(true);
    expect(isSpeaking()).toBe(true);
    await settle();
    // ⏸ is not the end of the reading: the call must not listen again
    expect(done).toBe(false);
    resumeSpeaking();
    await new Promise((r) => setTimeout(r, 350)); // the fallback waits and sees that resume did nothing
    expect(synth.spoken.map((u) => u.text)).toEqual([
      "Erster Satz! Zweiter Satz!",
      "Zweiter Satz!", // the sentence that was paused, read again from its start
    ]);
    synth.spoken[synth.spoken.length - 1].end();
    await reading;
    expect(done).toBe(true);
  });

  it("holds the audio voice: our pause does not end the reading, play goes on", async () => {
    let done = false;
    const reading = speak(API, "Hallo").then(() => (done = true));
    await settle();
    const el = FakeAudio.all[FakeAudio.all.length - 1];
    expect(el.paused).toBe(false);
    pauseSpeaking();
    expect(el.paused).toBe(true);
    await settle();
    expect(done).toBe(false); // the bug: a pause we asked for ended the reading
    resumeSpeaking();
    expect(el.paused).toBe(false);
    el.onended?.();
    await reading;
    expect(done).toBe(true);
    expect(isSpeechPaused()).toBe(false);
  });

  it("concurrency: a second reading stops the first one and both promises settle", async () => {
    let first = false;
    const stopped = speak(SYSTEM, "Erste").then(() => (first = true));
    await settle();
    const b = speak(SYSTEM, "Zweite");
    await settle();
    expect(first).toBe(true); // the stopped reading resolves
    expect(FakeSynth.current!.spoken.map((u) => u.text)).toEqual(["Erste", "Zweite"]);
    FakeSynth.current!.spoken[FakeSynth.current!.spoken.length - 1].end();
    await Promise.all([stopped, b]);
    expect(isSpeaking()).toBe(false);
  });

  it("rollback: stopping ends the reading and forgets the pause", async () => {
    pauseSpeaking(); // ⏸ without a reading
    stopSpeaking();
    expect(isSpeechPaused()).toBe(false);
    let done = false;
    const reading = speak(API, "Hallo").then(() => (done = true));
    await settle();
    pauseSpeaking();
    expect(isSpeechPaused()).toBe(true);
    stopSpeaking();
    await reading;
    expect(done).toBe(true);
    expect(isSpeechPaused()).toBe(false);
  });

  it("error propagation: a voice that fails reaches the caller", async () => {
    vi.mocked(api.speakText).mockRejectedValueOnce(new Error("no voice"));
    await expect(speak(API, "Hallo")).rejects.toThrow("no voice");
    vi.mocked(api.speakText).mockResolvedValue({ data: "AAAA", mimeType: "audio/wav" });
  });

  it("without a system voice it says so", async () => {
    const g = globalThis as unknown as Record<string, unknown>;
    delete g.speechSynthesis;
    await expect(speak(SYSTEM, "Hallo")).rejects.toThrow("No system voice available.");
  });
});
