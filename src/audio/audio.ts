// All audio is synthesised with the Web Audio API (no asset files). Speech uses the browser's voices.
import type { SoundName } from '../sim/engine';
export interface Volumes { master: number; whistle: number; crowd: number; effects: number; voice: number }
export class Audio {
  private ctx: AudioContext | null = null; private bus: Record<string, GainNode> = {}; private crowdGain!: GainNode; private noise!: AudioBuffer; excitement = 0;
  constructor(public vol: Volumes) {}
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx, master = c.createGain(); master.connect(c.destination); this.bus.master = master;
    for (const k of ['whistle', 'crowd', 'effects']) { const g = c.createGain(); g.connect(master); this.bus[k] = g; }
    this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = this.noise.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = last * 0.6 + w * 0.4; d[i] = last; }
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0; this.crowdGain.connect(this.bus.crowd);
    for (const [f, q, g] of [[320, 0.7, 0.8], [720, 1.1, 0.5], [1500, 1.5, 0.18]]) {
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const amp = c.createGain(); amp.gain.value = g; const lfo = c.createOscillator(), depth = c.createGain(); lfo.frequency.value = 0.07 + Math.random() * 0.2; depth.gain.value = g * 0.3; lfo.connect(depth).connect(amp.gain); lfo.start();
      src.connect(bp).connect(amp).connect(this.crowdGain); src.start(Math.random());
    }
    this.apply();
  }
  apply() { if (!this.ctx) return; for (const k of ['master', 'whistle', 'crowd', 'effects'] as const) this.bus[k].gain.value = this.vol[k]; }
  update(dt: number, tension: number, playing: boolean) {
    if (!this.ctx) return;
    this.excitement = Math.max(0, this.excitement - dt * 0.35);
    this.crowdGain.gain.setTargetAtTime(playing ? 0.16 + tension * 0.16 + this.excitement * 0.55 : 0.03, this.ctx.currentTime, 0.2);
  }
  private blast(at: number, len: number) {
    const c = this.ctx!, g = c.createGain(); g.connect(this.bus.whistle);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.28, at + 0.012); g.gain.setValueAtTime(0.28, at + len - 0.04); g.gain.linearRampToValueAtTime(0, at + len);
    const trill = c.createOscillator(), depth = c.createGain(); trill.frequency.value = 38; depth.gain.value = 90; trill.connect(depth); trill.start(at); trill.stop(at + len);
    for (const f of [2750, 3120, 3340]) { const o = c.createOscillator(); o.frequency.value = f; depth.connect(o.frequency); o.connect(g); o.start(at); o.stop(at + len); }
    this.burst(at, len, 3000, 3, 0.12, this.bus.whistle);
  }
  private burst(at: number, len: number, freq: number, q: number, gain: number, out: GainNode) {
    const c = this.ctx!, s = c.createBufferSource(); s.buffer = this.noise; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(gain, at); g.gain.exponentialRampToValueAtTime(0.001, at + len); s.connect(f).connect(g).connect(out); s.start(at, Math.random() * 2); s.stop(at + len);
  }
  private thud(freq: number, len: number, gain: number) {
    const c = this.ctx!, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.4, t + len); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + len); o.connect(g).connect(this.bus.effects); o.start(t); o.stop(t + len);
  }
  speak(text: string, pitch = 1) {
    if (!('speechSynthesis' in window) || this.vol.voice * this.vol.master <= 0) return;
    const u = new SpeechSynthesisUtterance(text.replace(/\[.*?\]|\(.*?\)/g, '')); u.volume = this.vol.voice * this.vol.master; u.pitch = pitch; u.rate = 1.1;
    if (speechSynthesis.pending) speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  play(name: SoundName, text?: string) {
    if (name === 'voice') { if (text) this.speak(text); return; }
    if (name === 'announce') { if (text) { if (this.ctx) { this.thud(880, 0.3, 0.12); } this.speak(text, 0.75); } return; }
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (name === 'whistleShort') this.blast(t, 0.28);
    else if (name === 'whistleLong') this.blast(t, 0.95);
    else if (name === 'whistleDouble') { this.blast(t, 0.2); this.blast(t + 0.3, 0.35); }
    else if (name === 'whistleTriple') { this.blast(t, 0.3); this.blast(t + 0.45, 0.3); this.blast(t + 0.9, 1.1); }
    else if (name === 'kick') { this.thud(150, 0.12, 0.5); this.burst(t, 0.06, 900, 1, 0.25, this.bus.effects); }
    else if (name === 'impact') { this.thud(90, 0.2, 0.6); this.burst(t, 0.15, 500, 0.8, 0.3, this.bus.effects); }
    else if (name === 'post') { this.thud(640, 0.5, 0.4); }
    else if (name === 'bounce') this.thud(110, 0.08, 0.15);
    else if (name === 'cheer') { this.excitement = 1.4; this.burst(t, 2.8, 900, 0.5, 0.5, this.bus.crowd); }
    else if (name === 'boo') { this.excitement = Math.max(this.excitement, 0.5); for (const f of [180, 215, 242]) { const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.025, t + 0.4); g.gain.linearRampToValueAtTime(0, t + 1.8); o.connect(g).connect(this.bus.crowd); o.start(t); o.stop(t + 1.9); } }
    else if (name === 'ooh') { this.excitement = Math.max(this.excitement, 0.8); this.burst(t, 1.1, 520, 2, 0.3, this.bus.crowd); }
  }
}
