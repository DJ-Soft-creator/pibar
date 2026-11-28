// Sound when Pi is done: off, a soft built-in tone (Web Audio, no file) or an own audio file. Set apart from the
// system notification, so either one can run alone.

/** "off", the built-in soft tone, or an own audio file (kept as a data URL in the settings) */
export type NotifySound = "off" | "soft" | "custom";

/** Largest own sound file (it is kept inside the settings) */
export const MAX_SOUND_BYTES = 1024 * 1024;

/** Volume between 0 and 1; anything else falls back to 0.5 */
export function soundVolume(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
}

/** Mode from the settings; unknown values are "off" */
export function soundMode(v: unknown): NotifySound {
  return v === "soft" || v === "custom" ? v : "off";
}

/** Why an own sound file cannot be used, or null if it can */
export function soundFileProblem(file: { size: number; type: string }): "type" | "size" | null {
  if (!file.type.startsWith("audio/")) return "type";
  if (file.size > MAX_SOUND_BYTES) return "size";
  return null;
}

let ctx: AudioContext | null = null;

/** Soft two-note chime (sine, short fade), built in, needs no file */
function playSoft(volume: number) {
  ctx ??= new AudioContext();
  const ac = ctx;
  void ac.resume();
  const now = ac.currentTime;
  for (const [freq, at] of [
    [880, 0],
    [1318.5, 0.14],
  ] as const) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + at);
    gain.gain.linearRampToValueAtTime(0.25 * volume, now + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.6);
    osc.connect(gain).connect(ac.destination);
    osc.start(now + at);
    osc.stop(now + at + 0.65);
  }
}

/** Play the chosen sound; errors (no audio device, broken file) are ignored */
export function playNotifySound(mode: NotifySound, volume: number, file?: string) {
  try {
    if (mode === "soft") playSoft(soundVolume(volume));
    else if (mode === "custom" && file) {
      const audio = new Audio(file);
      audio.volume = soundVolume(volume);
      void audio.play().catch(() => {});
    }
  } catch {
    /* no sound: the notification and the marks remain */
  }
}
