import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SentenceSpeech, splitSentences, type SynthControl } from "./speechQueue";

describe("splitSentences", () => {
  it("splits at . ! ? followed by a space", () => {
    expect(splitSentences("First sentence here. Second one! Is this the third? Yes, it is.")).toEqual([
      "First sentence here.",
      "Second one!",
      "Is this the third?",
      "Yes, it is.",
    ]);
  });
  it("keeps numbers, versions and file names whole", () => {
    expect(splitSentences("Version 2.0.1 needs 3.5 litres of src/app.ts today. Done now.")).toEqual([
      "Version 2.0.1 needs 3.5 litres of src/app.ts today.",
      "Done now.",
    ]);
  });
  it("joins very short fragments with the next sentence", () => {
    expect(splitSentences("Use z. B. the first file. Then stop here.")).toEqual([
      "Use z. B. the first file.",
      "Then stop here.",
    ]);
    expect(splitSentences("Ok. This works fine.")).toEqual(["Ok. This works fine."]);
  });
  it("treats ?! and ... as one end", () => {
    expect(splitSentences("Really?! Yes it is really so... And then more text follows.")).toEqual([
      "Really?! Yes it is really so...",
      "And then more text follows.",
    ]);
  });
  it("keeps a short last fragment and a text without end mark", () => {
    expect(splitSentences("A longer first sentence. ok")).toEqual(["A longer first sentence.", "ok"]);
    expect(splitSentences("no end mark at all")).toEqual(["no end mark at all"]);
  });
  it("cuts a very long sentence at a comma or space", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const parts = splitSentences(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 240)).toBe(true);
    expect(parts.join(" ")).toBe(long);
  });
  it("returns nothing for empty text", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("  \n ")).toEqual([]);
  });
});

/** An engine that does what the browsers do, with switches for the broken cases */
class FakeSynth implements SynthControl {
  speaking = false;
  paused = false;
  /** resume() does not bring the voice back (the WebKit quirk) */
  brokenResume = false;
  calls: string[] = [];
  private current: ((ok: boolean) => void) | null = null;

  cancel() {
    this.calls.push("cancel");
    this.speaking = false;
    this.current = null;
  }
  pause() {
    this.calls.push("pause");
    this.paused = true;
  }
  resume() {
    this.calls.push("resume");
    if (!this.brokenResume) this.paused = false;
  }
  /** The speak function handed to SentenceSpeech */
  say = (sentence: string, done: (ok: boolean) => void) => {
    this.calls.push(`say:${sentence}`);
    this.speaking = true;
    this.current = done;
  };
  /** The voice finished the sentence it is on */
  end(ok = true) {
    const done = this.current;
    this.current = null;
    this.speaking = false;
    done?.(ok);
  }
  said() {
    return this.calls.filter((c) => c.startsWith("say:")).map((c) => c.slice(4));
  }
}

const TEXT = "First sentence is here. Second sentence follows. Third sentence ends it.";

describe("SentenceSpeech", () => {
  let synth: FakeSynth;
  let speech: SentenceSpeech;
  beforeEach(() => {
    vi.useFakeTimers();
    synth = new FakeSynth();
    speech = new SentenceSpeech(synth, synth.say, 350);
  });
  afterEach(() => vi.useRealTimers());

  it("reads the sentences one after the other and resolves at the end", async () => {
    let done = false;
    void speech.speak(TEXT).then(() => (done = true));
    expect(synth.said()).toEqual(["First sentence is here."]);
    synth.end();
    expect(synth.said()).toEqual(["First sentence is here.", "Second sentence follows."]);
    synth.end();
    synth.end();
    await Promise.resolve();
    expect(done).toBe(true);
    expect(speech.active).toBe(false);
  });

  it("pause holds, resume goes on at the same place (engine honours resume)", () => {
    void speech.speak(TEXT);
    synth.end(); // now in sentence 2
    speech.pause();
    expect(speech.paused).toBe(true);
    expect(synth.paused).toBe(true);
    speech.resume();
    expect(speech.paused).toBe(false);
    vi.advanceTimersByTime(1000);
    // nothing was spoken again: sentence 2 just continues
    expect(synth.said()).toEqual(["First sentence is here.", "Second sentence follows."]);
    synth.end();
    expect(synth.said()).toHaveLength(3);
  });

  it("speaks the current sentence again when the engine ignores resume", () => {
    synth.brokenResume = true;
    void speech.speak(TEXT);
    synth.end(); // sentence 2
    speech.pause();
    speech.resume();
    vi.advanceTimersByTime(349);
    expect(synth.said()).toHaveLength(2);
    vi.advanceTimersByTime(2);
    expect(synth.said()).toEqual(["First sentence is here.", "Second sentence follows.", "Second sentence follows."]);
    // the repeated sentence goes on to the third one as usual
    synth.paused = false;
    synth.end();
    expect(synth.said()[synth.said().length - 1]).toBe("Third sentence ends it.");
  });

  it("speaks again when the voice is silent after resume although not flagged as paused", () => {
    void speech.speak(TEXT);
    speech.pause();
    synth.speaking = false; // the engine dropped the utterance
    speech.resume();
    vi.advanceTimersByTime(400);
    expect(synth.said()).toEqual(["First sentence is here.", "First sentence is here."]);
  });

  it("a sentence that ends while paused starts the next one on resume", () => {
    void speech.speak(TEXT);
    speech.pause();
    synth.end(); // the engine finished the sentence just as we paused
    expect(synth.said()).toHaveLength(1);
    speech.resume();
    expect(synth.said()).toEqual(["First sentence is here.", "Second sentence follows."]);
  });

  it("ignores late events of an abandoned sentence", () => {
    synth.brokenResume = true;
    void speech.speak(TEXT);
    const late = synth["current"]; // done() of sentence 1
    speech.pause();
    speech.resume();
    vi.advanceTimersByTime(400); // repeats sentence 1
    late?.(false); // the cancelled voice reports an error afterwards
    expect(speech.active).toBe(true);
    expect(synth.said()).toHaveLength(2);
  });

  it("stop resolves at once and clears a paused engine", async () => {
    let done = false;
    void speech.speak(TEXT).then(() => (done = true));
    speech.pause();
    speech.stop();
    await Promise.resolve();
    expect(done).toBe(true);
    expect(speech.paused).toBe(false);
    expect(synth.calls.slice(-2)).toEqual(["cancel", "resume"]);
    synth.end(); // late event of the stopped sentence
    expect(synth.said()).toHaveLength(1);
  });

  it("an error of the voice ends the reading", async () => {
    let done = false;
    void speech.speak(TEXT).then(() => (done = true));
    synth.end(false);
    await Promise.resolve();
    expect(done).toBe(true);
    expect(synth.said()).toHaveLength(1);
  });

  it("pause and resume without reading do nothing", () => {
    speech.pause();
    speech.resume();
    expect(synth.calls).toEqual([]);
  });

  it("starting a new text stops the old one", async () => {
    let first = false;
    void speech.speak(TEXT).then(() => (first = true));
    void speech.speak("Another text to read.");
    await Promise.resolve();
    expect(first).toBe(true);
    expect(synth.said()).toEqual(["First sentence is here.", "Another text to read."]);
  });
});
