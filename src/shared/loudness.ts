// Loudness of the voice that reads answers aloud: speech services deliver very different levels (some are 10 dB too
// quiet), so the audio is measured, lifted to a usual speech level and limited, so louder never means distorted. Used
// by the desktop (voice.ts) and the webapp (readAloud.ts). The calculation is pure; tested in loudness.test.ts.
import { encodeWav } from "./wav";

/** Usual level of speech (dBFS, only the parts where somebody speaks) */
const TARGET_DB = -16;
/** A very quiet recording is not lifted further than this: its noise would come along */
const MAX_GAIN_DB = 20;
/** Highest sample after the limiter (-1 dBFS) */
const CEILING = 0.89;
/** Parts this far below the loudest one are pauses and do not count for the level */
const GATE_DB = 25;

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));

/** Volume of the voice from the settings (1 = normal loudness, 2 = as loud as possible); anything else is 1 */
export function voiceVolume(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(2, Math.max(0.2, v)) : 1;
}

/** Level of the speech in dBFS without its pauses; -Infinity for silence */
export function speechLevel(samples: Float32Array, rate: number): number {
  const size = Math.max(1, Math.round(rate * 0.05));
  const parts: number[] = [];
  let loudest = 0;
  for (let from = 0; from < samples.length; from += size) {
    const to = Math.min(samples.length, from + size);
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    const power = sum / (to - from);
    parts.push(power);
    loudest = Math.max(loudest, power);
  }
  if (loudest < 1e-9) return -Infinity;
  const gate = loudest * Math.pow(10, -GATE_DB / 10);
  const voiced = parts.filter((p) => p >= gate);
  return 10 * Math.log10(voiced.reduce((a, b) => a + b, 0) / voiced.length);
}

/** Keep every sample below the ceiling: the gain falls smoothly around a loud spot and rises again slowly */
function limit(samples: Float32Array, rate: number) {
  const size = Math.max(1, Math.round(rate * 0.005));
  const count = Math.ceil(samples.length / size);
  const need = new Float32Array(count).fill(1);
  for (let b = 0; b < count; b++) {
    let peak = 0;
    for (let i = b * size; i < Math.min(samples.length, (b + 1) * size); i++)
      peak = Math.max(peak, Math.abs(samples[i]));
    if (peak > CEILING) need[b] = CEILING / peak;
  }
  const gain = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    let g = 1;
    for (let k = Math.max(0, b - 2); k <= Math.min(count - 1, b + 2); k++) g = Math.min(g, need[k]);
    gain[b] = b ? Math.min(g, gain[b - 1] * 1.06) : g;
  }
  for (let i = 0; i < samples.length; i++) {
    // between the middles of two blocks the gain moves in a straight line
    const at = (i + 0.5) / size - 0.5;
    const b = Math.max(0, Math.min(count - 1, Math.floor(at)));
    const next = Math.min(count - 1, b + 1);
    const part = Math.max(0, Math.min(1, at - b));
    samples[i] *= gain[b] + (gain[next] - gain[b]) * part;
  }
}

/** The speech at a usual loudness times `volume`; a voice that is loud enough already is not made quieter */
export function levelSpeech(samples: Float32Array, rate: number, volume = 1): Float32Array<ArrayBuffer> {
  const out = new Float32Array(samples);
  const level = speechLevel(out, rate);
  if (level === -Infinity) return out;
  const lift = Math.max(0, Math.min(MAX_GAIN_DB, TARGET_DB - level));
  const gain = Math.pow(10, (lift + db(volume)) / 20);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  limit(out, rate);
  return out;
}

/** The decoded audio as one channel (a voice needs no stereo) */
export function monoSamples(buf: AudioBuffer): Float32Array {
  const out = new Float32Array(buf.getChannelData(0));
  for (let c = 1; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += ch[i];
  }
  if (buf.numberOfChannels > 1) for (let i = 0; i < out.length; i++) out[i] /= buf.numberOfChannels;
  return out;
}

/** Sample rate of a WAV file (its header), 48 kHz for everything else: decoding then changes nothing */
export function audioRate(bytes: Uint8Array): number {
  if (bytes.length < 28 || String.fromCharCode(...bytes.subarray(0, 4)) !== "RIFF") return 48_000;
  const rate = new DataView(bytes.buffer, bytes.byteOffset).getUint32(24, true);
  return rate >= 8_000 && rate <= 96_000 ? rate : 48_000;
}

/** Audio of a speech service at a usual loudness, as WAV; the original when it cannot be decoded */
export async function levelAudio(audio: Blob, volume: number): Promise<Blob> {
  try {
    const data = await audio.arrayBuffer();
    const rate = audioRate(new Uint8Array(data));
    const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(data);
    return new Blob([encodeWav(levelSpeech(monoSamples(decoded), decoded.sampleRate, volume), decoded.sampleRate)], {
      type: "audio/wav",
    });
  } catch (e) {
    console.warn("voice level", e); // the voice is read as it came
    return audio;
  }
}
