// The words of a call as one text (spec 2.4, package P2): the pieces of a long recording are transcribed one after
// another, kept in the order they were recorded, and handed over as a draft when the recording ends (hang up, or the
// question after 30 minutes). Nothing is thrown away silently: a draft the app refuses keeps the words for another try.
import { toWavBase64 } from "./callAudio";
import { SegmentTexts } from "./callSegments";

/** What the app does with the words: transcribe a piece and put a text into the input */
export interface DraftHost {
  transcribe(data: string, mime: string): Promise<string>;
  /** Put the text into the input as a draft (never sent) */
  draft(text: string): void | Promise<void>;
}

export class CallDraft {
  private texts = new SegmentTexts();
  /** One piece at a time: a pause, a hang-up or the end of an utterance waits for a running transcription */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private host: DraftHost) {}

  /** What was heard so far, in order (the call bar shows it) */
  get heard(): string {
    return this.texts.joined();
  }

  /** Transcribe the audio of one piece and keep it in order; empty audio (a cut inside a silence) changes nothing */
  add(blob: Blob | null | Promise<Blob | null>): Promise<string> {
    return this.queue(async () => {
      const audio = await blob;
      if (!audio || audio.size < 800) return "";
      const { data, mime } = await toWavBase64(audio);
      const text = (await this.host.transcribe(data, mime)).trim();
      this.texts.push(text);
      return text;
    });
  }

  /** The text of all pieces in order, for sending; the pieces are gone afterwards */
  take(): string {
    return this.texts.take();
  }

  /**
   * Hand what was heard over as a draft. Rejects when the app refused it: the words then stay and the call can try
   * again, so nothing is lost when a call ends.
   */
  async handOver(): Promise<void> {
    const text = this.texts.joined();
    if (!text) return;
    await this.host.draft(text);
    this.texts.clear();
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
