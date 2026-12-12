import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type VoiceCfg } from "./api";
import { isSpeaking, isSpeechPaused, pauseSpeaking, resumeSpeaking, speak, speakableText, stopSpeaking } from "./voice";

vi.mock("./api", () => ({ api: { speakText: vi.fn() } }));

describe("speakableText", () => {
  it("drops code blocks and Markdown symbols", () => {
    expect(speakableText("# Title\n\nUse `npm i` and **bold**.\n\n```sh\nrm -rf x\n```\n- item")).toBe(
      "Title Use npm i and bold. item",
    );
  });
  it("keeps link text", () => expect(speakableText("See [docs](https://x.y)")).toBe("See docs"));
});

describe("pause and resume of reading aloud", () => {
  /** The pieces of HTMLAudioElement that voice.ts uses */
  class FakeAudio {
    static last: FakeAudio | null = null;
    paused = true;
    ended = false;
    plays = 0;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onpause: (() => void) | null = null;
    constructor(readonly src: string) {
      FakeAudio.last = this;
    }
    play() {
      this.paused = false;
      this.plays++;
      return Promise.resolve();
    }
    pause() {
      if (this.paused) return;
      this.paused = true;
      queueMicrotask(() => this.onpause?.());
    }
    finish() {
      this.ended = true;
      this.paused = true;
      this.onpause?.();
      this.onended?.();
    }
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const apiVoice = { tts: { provider: "api", voice: "" } } as VoiceCfg;
  const speakText = vi.mocked(api.speakText);

  beforeEach(() => {
    FakeAudio.last = null;
    vi.stubGlobal("Audio", FakeAudio);
    speakText.mockReset();
    speakText.mockResolvedValue({ data: "AAAA", mimeType: "audio/mpeg" });
  });
  afterEach(() => {
    stopSpeaking();
    vi.unstubAllGlobals();
  });

  it("pauses the audio where it is and plays on from there", async () => {
    let done = false;
    void speak(apiVoice, "Hello there.").then(() => (done = true));
    await flush();
    const a = FakeAudio.last!;
    expect(a.paused).toBe(false);
    pauseSpeaking();
    await flush();
    expect(a.paused).toBe(true);
    expect(isSpeechPaused()).toBe(true);
    expect(isSpeaking()).toBe(true);
    expect(done).toBe(false); // the "pause" event of the element did not end the reading
    resumeSpeaking();
    expect(a.paused).toBe(false);
    expect(isSpeechPaused()).toBe(false);
    expect(a.plays).toBe(2);
    a.finish();
    await flush();
    expect(done).toBe(true);
    expect(isSpeaking()).toBe(false);
  });

  it("stopping a paused reading ends it", async () => {
    let done = false;
    void speak(apiVoice, "Hello there.").then(() => (done = true));
    await flush();
    pauseSpeaking();
    await flush();
    stopSpeaking();
    await flush();
    expect(done).toBe(true);
    expect(isSpeechPaused()).toBe(false);
    expect(isSpeaking()).toBe(false);
  });

  it("a pause while the audio is still being fetched holds back the start", async () => {
    let fetched!: (v: { data: string; mimeType: string }) => void;
    speakText.mockReturnValue(new Promise((r) => (fetched = r)));
    void speak(apiVoice, "Hello there.");
    await flush();
    pauseSpeaking();
    expect(isSpeechPaused()).toBe(true);
    fetched({ data: "AAAA", mimeType: "audio/mpeg" });
    await flush();
    const a = FakeAudio.last!;
    expect(a.plays).toBe(0);
    resumeSpeaking();
    expect(a.plays).toBe(1);
    expect(isSpeechPaused()).toBe(false);
  });

  it("pause and resume do nothing when nothing is read", () => {
    pauseSpeaking();
    resumeSpeaking();
    expect(isSpeechPaused()).toBe(false);
  });

  it("pauses the system voice and goes on sentence by sentence", async () => {
    const spoken: string[] = [];
    const ends: Array<() => void> = [];
    const synth = {
      speaking: false,
      paused: false,
      speak: vi.fn((u: { text: string; onend: () => void }) => {
        spoken.push(u.text);
        synth.speaking = true;
        ends.push(() => u.onend());
      }),
      cancel: vi.fn(() => (synth.speaking = false)),
      pause: vi.fn(() => (synth.paused = true)),
      resume: vi.fn(() => (synth.paused = false)),
      getVoices: () => [],
    };
    vi.stubGlobal("speechSynthesis", synth);
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        lang = "";
        voice = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(readonly text: string) {}
      },
    );
    let done = false;
    void speak(
      { tts: { provider: "system", voice: "" } } as VoiceCfg,
      "First sentence here. Second sentence here.",
    ).then(() => (done = true));
    expect(spoken).toEqual(["First sentence here."]);
    pauseSpeaking();
    expect(synth.pause).toHaveBeenCalled();
    expect(isSpeechPaused()).toBe(true);
    resumeSpeaking();
    expect(synth.resume).toHaveBeenCalled();
    expect(isSpeechPaused()).toBe(false);
    ends[0]!();
    expect(spoken).toEqual(["First sentence here.", "Second sentence here."]);
    ends[1]!();
    await flush();
    expect(done).toBe(true);
  });
});
