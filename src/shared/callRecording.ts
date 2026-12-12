// The recording of one utterance in the call mode (call.ts): a MediaRecorder on the open microphone. A long recording
// is cut into segments (callSegments.ts) about every minute at a quiet moment; each segment is transcribed in the
// background while the recording goes on, so even half an hour stays small per upload and is ready soon after the
// end. Pause ends a segment, the clock does not count it. While listening the recorder runs ahead of the speech (so
// its first syllable is not lost); `begin()` marks where the utterance really starts.
import { RecordingClock, SegmentCutter, SegmentQueue, type Cut, type Transcript } from "./callSegments";

/** A recording smaller than this heard nothing */
const MIN_BYTES = 800;

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

/** A running recorder with the pieces it delivered so far */
interface Running {
  rec: MediaRecorder;
  chunks: Blob[];
}

export class CallRecording {
  /** How long the utterance has run (without pauses) */
  readonly clock = new RecordingClock();
  private cur: Running | null = null;
  private openedAt = 0;
  private paused = false;
  private readonly cutter = new SegmentCutter();
  /** Segments by their (still being finished) recording; transcribed as soon as they are added */
  private readonly queue: SegmentQueue<Promise<Blob>>;

  /** `stream`: the open microphone; `transcribe`: text of one segment (WAV conversion and upload are the caller's) */
  constructor(
    private readonly stream: () => MediaStream | null,
    transcribe: (audio: Blob) => Promise<string>,
  ) {
    this.queue = new SegmentQueue(async (pending) => {
      const blob = await pending;
      return blob.size >= MIN_BYTES ? transcribe(blob) : "";
    });
  }

  /** A recorder is running */
  get open(): boolean {
    return !!this.cur;
  }

  /** How long the recorder has been running (listening restarts it now and then, so uploads stay small) */
  get openMs(): number {
    return this.cur ? Date.now() - this.openedAt : 0;
  }

  /** Start the recorder (while listening, ahead of the speech) */
  start(): void {
    if (!this.cur) this.startRecorder();
  }

  /** The utterance begins now (speech heard, talk button pressed) */
  begin(now = Date.now()): void {
    this.start();
    this.queue.clear();
    this.paused = false;
    this.cutter.begin(now);
    this.clock.start(now);
  }

  /** One level reading while recording: `loud` = above the speech threshold; cuts a segment when it is time */
  level(loud: boolean, now = Date.now()): void {
    if (!this.clock.running) return;
    const cut = this.cutter.tick(now, loud);
    if (cut) this.cutSegment(cut, true);
  }

  /** Pause: what was recorded ends as a segment (transcribed already), the microphone is not recorded */
  pause(now = Date.now()): void {
    if (!this.clock.running) return;
    this.cutSegment(this.cutter.cut(now), false);
    this.clock.pause(now);
    this.paused = true;
  }

  /** Play: recording goes on in a new segment */
  resume(now = Date.now()): void {
    if (!this.paused) return;
    this.paused = false;
    this.startRecorder();
    this.cutter.begin(now);
    this.clock.resume(now);
  }

  /**
   * End of the utterance: the last segment is cut, then all texts are waited for. null = nothing was recorded.
   * The cut happens before the first `await`, so the caller may release the microphone right after calling.
   */
  async finish(now = Date.now()): Promise<Transcript | null> {
    if (this.clock.running) this.cutSegment(this.cutter.cut(now), false);
    this.clock.stop();
    this.paused = false;
    return this.queue.count ? this.queue.finish() : null;
  }

  /** Throw everything away (nothing heard, call over) */
  drop(): void {
    const cur = this.cur;
    this.cur = null;
    this.paused = false;
    this.clock.stop();
    this.queue.clear();
    if (!cur) return;
    cur.rec.ondataavailable = null;
    cur.rec.onstop = null;
    if (cur.rec.state !== "inactive") cur.rec.stop();
  }

  private startRecorder(): void {
    const stream = this.stream();
    if (!stream) return;
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.start(250);
    this.cur = { rec, chunks };
    this.openedAt = Date.now();
  }

  /**
   * End the running segment and queue it for transcription. `restart`: a new recorder starts first, so no sound
   * falls into the gap. A segment without any speech is left out (silence makes up text), except the first one.
   */
  private cutSegment(cut: Cut, restart: boolean): void {
    const old = this.cur;
    if (!old) return;
    this.cur = null;
    if (restart) this.startRecorder();
    const blob = new Promise<Blob>((resolve) => {
      const done = () => resolve(new Blob(old.chunks, { type: old.rec.mimeType || "audio/mp4" }));
      old.rec.onstop = done;
      try {
        old.rec.stop();
      } catch {
        done(); // already stopped (the microphone went away): what it delivered is all there is
      }
    });
    if (cut.hadSpeech || this.queue.count === 0) this.queue.add(blob);
  }
}
