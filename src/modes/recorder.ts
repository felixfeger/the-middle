import type { Frame } from '../gl/frame';
export interface Clip { incident: number; frames: Frame[]; x: number; z: number }
/** Rolling buffer of render frames; a clip is cut a few seconds after each incident. */
export class Recorder {
  private buf: Frame[] = []; private next = 0; clips = new Map<number, Clip>();
  /** True when the next frame is due, so callers only build the ones that are kept. */
  due(t: number) { return t >= this.next || t < this.next - 1; }
  add(f: Frame) { if (f.t >= this.next || f.t < this.next - 1) { this.next = f.t + 1 / 20; this.buf.push(f); if (this.buf.length > 200) this.buf.shift(); } }
  cut(incident: number, at: number, x: number, z: number, now: number) { if (!this.clips.has(incident) && now >= at + 3) this.clips.set(incident, { incident, x, z, frames: this.buf.filter((f) => f.t >= at - 3.5 && f.t <= at + 3) }); }
  recent(from = 0): Frame[] { return this.buf.filter((f) => f.t >= from); }
}
