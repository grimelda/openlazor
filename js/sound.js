// Sound mode: listens with the computer's microphone (the laser's own mic can't be read over Bluetooth).
// Not "loud = fast": the baseline is a calm flow style that drifts slowly; a sudden *change* in sound
// (an onset well above the recent level) opens a short window of something different: a hectic flow
// style, or a moment of static, single-colored light. Then it eases back. Quiet rooms stay serene.
import { styleOf, FLOW_MIN, FLOW_MAX } from './flow.js';

const KEY = 'ol.sound';
export const settings = {
  sensitivity: 50,        // 0-100: how big a jump in sound counts as an event
  statics: true,          // allow static moments
  hectics: true,          // allow hectic bursts
  calm: null, hectic: null, // flow style sets (null = automatic)
  ...JSON.parse(localStorage.getItem(KEY) || '{}'),
};
export const saveSettings = () => localStorage.setItem(KEY, JSON.stringify(settings));

/** How busy a flow style looks: 0 calm .. 1 hectic (from its color segment count; tuned with your notes). */
export function busyness(n) {
  const st = styleOf(n);
  if (st.override?.busy != null) return st.override.busy;
  if (st.kind === 'unknown') return 0.5;
  if (st.kind === 'solid') return 0;
  if (st.kind === 'cycle') return 0.7;
  if (st.kind === 'snake') return 1;
  if (st.kind === 'comet') return 0.5;
  return st.segs <= 2 ? 0.3 : st.segs <= 4 ? 0.45 : st.segs <= 8 ? 0.6 : 0.85;
}
const allFlows = () => Array.from({ length: FLOW_MAX - FLOW_MIN + 1 }, (_, i) => FLOW_MIN + i);
export const calmSet = () => settings.calm || allFlows().filter((n) => busyness(n) <= 0.35);
export const hecticSet = () => settings.hectic || allFlows().filter((n) => busyness(n) >= 0.8);

const STATIC_COLORS = [6, 7, 5, 2, 4, 1];   // blue, purple, cyan, red, green, white
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class SoundMode extends EventTarget {
  constructor() {
    super();
    this.on = false;
    this.state = 'calm';         // calm | burst | static | serene
    this.level = -90;            // dB, fast
    this.base = -60;             // dB, slow average
    this.overlay = null;         // look changes to apply on top of everything
    this.calmFlow = pick(calmSet());
    this._until = 0; this._cool = 0; this._nextDrift = 0;
  }

  async start() {
    if (this.on) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.ctx = new AudioContext();
    const src = this.ctx.createMediaStreamSource(stream);
    this.an = this.ctx.createAnalyser();
    this.an.fftSize = 1024; this.an.smoothingTimeConstant = 0;
    src.connect(this.an);
    this.stream = stream;
    this.buf = new Float32Array(this.an.fftSize);
    this.spec = new Float32Array(this.an.frequencyBinCount);
    this.prevSpec = null; this.flux = 0; this.fluxAvg = 0; this.fluxVar = 1;
    this.on = true;
    this._nextDrift = Date.now() + 30000;
    this._setState('calm');
    this._timer = setInterval(() => this._tick(), 50);
  }

  stop() {
    clearInterval(this._timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
    this.on = false; this.overlay = null; this.state = 'calm';
    this.dispatchEvent(new Event('change'));
  }

  _tick() {
    const now = Date.now();
    this.an.getFloatTimeDomainData(this.buf);
    let sum = 0; for (const v of this.buf) sum += v * v;
    const db = 10 * Math.log10(sum / this.buf.length + 1e-10);
    this.level = this.level * 0.6 + db * 0.4;                    // fast envelope
    this.base = this.base * 0.995 + db * 0.005;                  // ~10 s average
    // spectral flux: how much the sound *changes*, not how loud it is
    this.an.getFloatFrequencyData(this.spec);
    let flux = 0;
    if (this.prevSpec) for (let i = 2; i < this.spec.length / 2; i++) { const d = this.spec[i] - this.prevSpec[i]; if (d > 0) flux += d; }
    this.prevSpec = Float32Array.from(this.spec);
    this.fluxAvg = this.fluxAvg * 0.98 + flux * 0.02;
    this.fluxVar = this.fluxVar * 0.98 + (flux - this.fluxAvg) ** 2 * 0.02;
    const z = (flux - this.fluxAvg) / Math.sqrt(this.fluxVar + 1e-6);
    const jump = this.level - this.base;                         // dB above the recent level

    // sensitivity 0..100 -> thresholds
    const k = 1 - settings.sensitivity / 100;
    const zMin = 2 + 4 * k, jumpMin = 3 + 9 * k;
    const quiet = this.base < -55;

    if (this.state === 'burst' || this.state === 'static') {
      if (now > this._until) { this._cool = now + 5000; this._setState(quiet ? 'serene' : 'calm'); }
    } else if (now > this._cool && z > zMin && jump > jumpMin && (settings.hectics || settings.statics)) {
      const strength = Math.min(1, (jump - jumpMin) / 12 + (z - zMin) / 8);
      // a very hard hit sometimes freezes into static light; otherwise a short hectic window
      const useStatic = settings.statics && (!settings.hectics || Math.random() < 0.25 + 0.35 * strength);
      this._until = now + 1800 + 3500 * strength;
      this._setState(useStatic ? 'static' : 'burst');
    } else if (now > this._nextDrift) {
      // calm baseline drifts to another calm style now and then (slower when it is quiet)
      this.calmFlow = pick(calmSet().filter((n) => n !== this.calmFlow)) ?? this.calmFlow;
      this._nextDrift = now + (quiet ? 60000 : 30000) + Math.random() * 20000;
      this._setState(quiet ? 'serene' : 'calm');
    } else if ((this.state === 'serene') !== quiet && now > this._cool) {
      this._setState(quiet ? 'serene' : 'calm');
    }
    this.dispatchEvent(new Event('level'));
  }

  _setState(s) {
    this.state = s;
    if (s === 'burst') this.overlay = { color: 'flow', flow: pick(hecticSet()), cspeed: 70, ctype: 'run' };
    else if (s === 'static') this.overlay = { color: pick(STATIC_COLORS), speed: 40 };
    else if (s === 'serene') this.overlay = { color: 'flow', flow: this.calmFlow, cspeed: 5, ctype: 'fade', speed: 60 };
    else this.overlay = { color: 'flow', flow: this.calmFlow, cspeed: 20, ctype: 'fade' };
    this.dispatchEvent(new Event('change'));
  }
}
