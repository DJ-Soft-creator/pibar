// Audio worklet of the call mode (call.ts): posts the microphone level in dBFS about every 50 ms. It runs in the
// audio thread, so the call keeps hearing while the window is in the background and its timers are throttled.
class CallLevel extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.n = 0;
    this.block = Math.round(sampleRate * 0.05);
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) this.sum += ch[i] * ch[i];
      this.n += ch.length;
    } else this.n += 128;
    if (this.n >= this.block) {
      const rms = Math.sqrt(this.sum / this.n);
      this.port.postMessage(rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100);
      this.sum = 0;
      this.n = 0;
    }
    return true;
  }
}

registerProcessor("pibar-call-level", CallLevel);
