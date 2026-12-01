import { lookAt, mul, perspective, type M4 } from './math';
import { Builder, Renderer, type Mesh } from './renderer';
import { buildStadium, ENVIRONMENTS, SKIES, type Stadium } from './stadium';
import { FigureRenderer } from './figures';
import { Animator } from './anim';
import type { Frame } from './frame';

export type CameraMode = 'third' | 'first' | 'tactical' | 'broadcast' | 'goal' | 'side' | 'overhead' | 'ar';
export interface View { mode: CameraMode; yaw: number; pitch: number; zoom: number; focus?: { x: number; z: number }; refId?: number; spot?: { x: number; z: number } }
export type Quality = 'low' | 'medium' | 'high';

export class Scene {
  private r: Renderer; private fig: FigureRenderer; private stadium: Stadium; private rain: Mesh | null = null;
  private animator = new Animator(); private cam = { eye: [0, 10, 0], at: [0, 0, 1], fov: 1 };
  /** Render resolution scale, lowered automatically when the frame rate drops. */
  scale = 1; fps = 60; private lastWall = 0; private slow = 0; private frames = 0; private spent = 0;
  private vp: M4 = new Float32Array(16); private spin = 0; private lastBall = [0, 0, 0];
  constructor(public canvas: HTMLCanvasElement, public env: string, design: number, public quality: Quality) {
    this.r = new Renderer(canvas, quality !== 'low');
    canvas.style.background = SKIES[env];
    this.fig = new FigureRenderer(this.r);
    this.stadium = buildStadium(this.r, design, quality === 'high', quality === 'low' ? 0.28 : quality === 'medium' ? 0.55 : 0.82);
  }
  render(f: Frame, v: View, cheer: number, wallTime: number) {
    this.adapt(wallTime);
    const c = this.canvas, ratio = Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 1.5 : 1) * (this.quality === 'low' ? 0.75 : 1) * this.scale;
    const w = Math.round(c.clientWidth * ratio), h = Math.round(c.clientHeight * ratio);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const dt = this.animator.tick(f.t);
    const env = ENVIRONMENTS[this.env];
    const ref = f.figs.find((x) => x.id === (v.refId ?? 100)) ?? f.figs[0];
    const [bx, , bz] = f.ball, sy = Math.sin(v.yaw), cy = Math.cos(v.yaw);
    let eye: number[], at: number[], fov = 0.95;
    const focus = v.focus ?? { x: bx, z: bz };
    switch (v.mode) {
      case 'first': case 'ar': eye = [ref.x + sy * 0.14, 1.74, ref.z + cy * 0.14]; at = [eye[0] + sy * Math.cos(v.pitch), eye[1] - Math.sin(v.pitch - 0.12), eye[2] + cy * Math.cos(v.pitch)]; fov = 1.15 / v.zoom; break;
      case 'third': { const d = 6.5 / v.zoom, e = 0.28 + v.pitch * 0.8; eye = [ref.x - sy * d * Math.cos(e), 1.5 + d * Math.sin(e), ref.z - cy * d * Math.cos(e)]; at = [ref.x + sy * 5, 1.05 - Math.min(0, v.pitch) * 6, ref.z + cy * 5]; break; }
      case 'tactical': { const k = 1 / v.zoom; const mx = (ref.x + bx) / 2, mz = (ref.z + bz) / 2; eye = [mx - sy * 28 * k, 30 * k, mz - cy * 28 * k]; at = [mx, 0, mz]; break; }
      // in front of the near stand: any further back and its roof hides the whole pitch
      case 'broadcast': eye = [focus.x * 0.72, 18, 41]; at = [focus.x, 0.5, focus.z * 0.75]; fov = 0.62 / v.zoom; break;
      case 'goal': eye = [Math.sign(focus.x || 1) * 60, 7, focus.z * 0.4]; at = [focus.x, 0.8, focus.z]; fov = 0.42 / v.zoom; break;
      case 'side': { const s = focus.z > 0 ? -1 : 1; eye = [focus.x + 2, 1.8, focus.z + s * 10]; at = [focus.x, 0.8, focus.z]; fov = 0.75 / v.zoom; break; }
      case 'overhead': eye = [focus.x, 22, focus.z + 0.5]; at = [focus.x, 0, focus.z]; fov = 0.62 / v.zoom; break;
    }
    this.cam = { eye: eye!, at: at!, fov };
    this.vp = mul(perspective(fov, w / Math.max(1, h), 0.12, 600), lookAt(eye, at));
    this.r.begin(this.vp, eye, wallTime, cheer, env);
    this.stadium.draw(this.r, this.env);
    const posed = f.figs.map((p) => ({ p, pose: this.animator.pose(p, dt, wallTime, f.ball) }));
    this.spin += Math.hypot(f.ball[0] - this.lastBall[0], f.ball[2] - this.lastBall[2]) / 0.2; this.lastBall = f.ball;
    const near = (this.quality === 'high' ? 24 : this.quality === 'medium' ? 15 : 8) * (this.slow ? 0.6 : 1);
    let shadowPass = true; this.fig.nextFrame();
    const people = () => {
      // faces and the high-resolution body are only needed close to the camera
      for (const { p, pose } of posed) this.fig.draw(p, pose, (v.mode === 'first' || v.mode === 'ar') && p === ref, !shadowPass && Math.hypot(p.x - eye[0], p.z - eye[2]) * fov < near, shadowPass);
      this.fig.spin(f.ball[0], f.ball[1], f.ball[2], this.spin);
    };
    if (this.quality !== 'low' && this.slow < 3) this.r.shadows(people, env.sunDir);
    for (const { p, pose } of posed) this.fig.contact(p.x, p.z, 0.42 + Math.min(1.5, Math.abs(pose.tip) + Math.abs(pose.roll)) * 0.35);
    this.fig.contact(f.ball[0], f.ball[2], 0.17);
    shadowPass = false;
    people();
    if (v.spot) this.fig.marker(v.spot.x, v.spot.z, wallTime * 1.5, [1, 0.85, 0.05]);
    if (f.selected !== null) { const s = f.figs.find((p) => p.id === f.selected); if (s) this.fig.marker(s.x, s.z, wallTime * 2, [1, 1, 1]); }
    if (env.wet) this.drawRain(eye, wallTime);
  }
  /** Once a second, trade resolution (then shadows) for a smooth frame rate. */
  private adapt(now: number) {
    const d = now - this.lastWall; this.lastWall = now;
    if (d <= 0 || d > 0.5) return;
    this.frames++; this.spent += d;
    if (this.spent < 1) return;
    this.fps = this.frames / this.spent; this.frames = 0; this.spent = 0;
    if (this.fps < 45) { if (this.scale > 0.55) this.scale = Math.max(0.55, this.scale - (this.fps < 28 ? 0.2 : 0.1)); else this.slow = Math.min(3, this.slow + 1); }
    else if (this.fps > 55) { if (this.slow) this.slow--; else if (this.scale < 1) this.scale = Math.min(1, this.scale + 0.05); }
  }
  /** The point on the pitch under a screen position (CSS pixels), or null if it is above the horizon. */
  groundAt(sx: number, sy: number) {
    const { eye, at, fov } = this.cam, w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    let f = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]; const fl = Math.hypot(f[0], f[1], f[2]) || 1; f = f.map((x) => x / fl);
    const rl = Math.hypot(f[0], f[2]) || 1, right = [-f[2] / rl, 0, f[0] / rl];
    const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const t = Math.tan(fov / 2), a = ((sx / w) * 2 - 1) * t * (w / Math.max(1, h)), b = (1 - (sy / h) * 2) * t;
    const d = [0, 1, 2].map((i) => f[i] + right[i] * a + up[i] * b);
    if (d[1] > -0.01) return null;
    const k = -eye[1] / d[1];
    return { x: eye[0] + d[0] * k, z: eye[2] + d[2] * k };
  }
  private drawRain(eye: number[], t: number) {
    const b = new Builder(), n = this.quality === 'high' ? 1400 : 600;
    for (let i = 0; i < n; i++) {
      const x = eye[0] + (((i * 73.13) % 50) - 25), z = eye[2] + (((i * 31.77) % 50) - 25), y = 16 - ((t * 22 + i * 0.617) % 16);
      b.vert([x, y, z], [0, 1, 0], [0.75, 0.8, 0.9]); b.vert([x + 0.05, y + 0.55, z], [0, 1, 0], [0.75, 0.8, 0.9]);
    }
    this.rain = this.r.mesh(b.data, true, this.rain ?? undefined);
    this.r.draw(this.rain, undefined, [1, 1, 1], { alpha: 0.35, emit: 0.8 });
  }
  /** Screen position (CSS pixels) of a world point, or null if behind the camera. */
  project(x: number, y: number, z: number) {
    const m = this.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) return null;
    return { x: (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * 0.5 + 0.5) * this.canvas.clientWidth, y: (0.5 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5) * this.canvas.clientHeight, d: w };
  }
}
