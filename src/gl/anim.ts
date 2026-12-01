// Procedural motion: planted-foot walking and running (inverse kinematics), momentum lean,
// keyframed football actions, blending between actions, and official signals.
import { BODY } from './body';
import type { Figure } from './frame';
import type { RGB } from './renderer';

export type Limb = [number, number, number]; // forward swing, outward raise, elbow/knee bend
export interface Pose {
  yaw: number; x: number; y: number; jump: number; ground: number; tip: number; roll: number; hipYaw: number; lean: number; bend: number; twist: number; side: number; head: number; look: number;
  la: Limb; ra: Limb; ll: Limb; rl: Limb; fl: number; fr: number; wl: number; wr: number;
  card?: RGB; flag?: boolean; wave?: number;
}
const NUM = ['x', 'y', 'jump', 'ground', 'tip', 'roll', 'hipYaw', 'lean', 'bend', 'twist', 'side', 'head', 'look', 'fl', 'fr', 'wl', 'wr'] as const;
const LIMBS = ['la', 'ra', 'll', 'rl'] as const;
type Part = Partial<Pick<Pose, (typeof NUM)[number] | (typeof LIMBS)[number]>>;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => { const c = clamp(k); return c * c * (3 - 2 * c); };
const mix = (a: Limb, b: Limb, k: number): Limb => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const footFor = (l: Limb) => clamp((l[0] - l[2]) * 0.65, -0.7, 0.6);

/** Interpolate keyframes [time, pose] with easing. Every frame should list the same fields. */
function keys(k: number, frames: [number, Part][]): Part {
  let i = 0; while (i < frames.length - 2 && k > frames[i + 1][0]) i++;
  const [t0, a] = frames[i], [t1, b] = frames[i + 1], u = ease((k - t0) / (t1 - t0 || 1)), out: Record<string, unknown> = {};
  for (const key of Object.keys(a) as (keyof Part)[]) {
    const x = a[key]!, y = (b[key] ?? x) as typeof x;
    out[key] = Array.isArray(x) ? mix(x, y as Limb, u) : lerp(x as number, y as number, u);
  }
  return out as Part;
}
/** Blend a partial pose over the current one. */
function set(p: Pose, o: Part, w: number) {
  if (w <= 0) return;
  for (const key of LIMBS) if (o[key]) p[key] = mix(p[key], o[key]!, w);
  for (const key of NUM) if (o[key] !== undefined) p[key] = lerp(p[key], o[key]!, w);
  if (o.ll && o.fl === undefined) p.fl = lerp(p.fl, footFor(o.ll), w);
  if (o.rl && o.fr === undefined) p.fr = lerp(p.fr, footFor(o.rl), w);
}
/** Two-bone leg solver: hip angles and knee bend that put the ankle at (dx, dy, dz) from the hip. */
export function legIK(dx: number, dy: number, dz: number, side: number): Limb {
  const A = BODY.thigh, C = BODY.shin, abduct = Math.atan2(dx, -dy), a = Math.hypot(dx, dy);
  const d = clamp(Math.hypot(a, dz), 0.2, A + C - 0.0015);
  const knee = Math.PI - Math.acos(clamp((A * A + C * C - d * d) / (2 * A * C), -1, 1));
  const swing = Math.atan2(dz, a) + Math.acos(clamp((A * A + d * d - C * C) / (2 * A * d), -1, 1));
  return [swing, abduct * side, knee];
}

interface State { phase: number; vx: number; vz: number; ax: number; az: number; yaw: number; turn: number; look: number; anim: string; age: number; from: Pose | null; last: Pose | null }

export class Animator {
  private states = new Map<number, State>(); private t = 0;
  /** Call once per drawn frame, before `pose`. Returns the simulation time step. */
  tick(t: number) {
    let dt = t - this.t; this.t = t;
    if (dt < -0.001 || dt > 0.5) { this.states.clear(); dt = 0; } // replay scrubbing or a new match
    return clamp(dt, 0, 0.1);
  }
  pose(f: Figure, dt: number, wall: number, ball: number[]): Pose {
    let s = this.states.get(f.id);
    if (!s) { s = { phase: (f.id * 0.377) % 1, vx: f.vx, vz: f.vz, ax: 0, az: 0, yaw: f.yaw, turn: 0, look: 0, anim: f.anim, age: 1, from: null, last: null }; this.states.set(f.id, s); }
    if (dt > 0) {
      const k = 1 - Math.exp(-dt * 10), ox = s.vx, oz = s.vz;
      s.vx = lerp(s.vx, f.vx, k); s.vz = lerp(s.vz, f.vz, k);
      s.ax = lerp(s.ax, (s.vx - ox) / dt, 1 - Math.exp(-dt * 6)); s.az = lerp(s.az, (s.vz - oz) / dt, 1 - Math.exp(-dt * 6));
      const turned = wrap(f.yaw - s.yaw) * (1 - Math.exp(-dt * 13)); s.yaw += turned; s.turn = lerp(s.turn, turned / dt, 1 - Math.exp(-dt * 8));
    } else { s.vx = f.vx; s.vz = f.vz; s.yaw = f.yaw; }
    const speed = Math.hypot(s.vx, s.vz);
    s.phase = (s.phase + (speed * dt) / clamp(0.95 + speed * 0.48, 1.05, 4.3)) % 1; // cycles travelled
    const p = this.locomotion(f, s, speed, wall, ball);
    // heads follow the ball
    const to = wrap(Math.atan2(ball[0] - f.x, ball[2] - f.z) - s.yaw), want = f.role === 'ref' || Math.abs(to) > 2.2 ? 0 : clamp(to, -1, 1);
    s.look = dt > 0 ? lerp(s.look, want, 1 - Math.exp(-dt * 7)) : want; p.look = s.look;
    action(p, f, speed);
    if (f.role === 'ref' && f.sig) signalPose(p, f);
    if (f.role === 'ar' && f.flag) flagPose(p, f, wall);
    // cross-fade from the previous action so nothing snaps
    if (f.anim !== s.anim) { s.from = dt > 0 ? s.last : null; s.age = 0; s.anim = f.anim; }
    s.age += dt;
    const blend = f.anim === 'move' ? 0.28 : f.anim === 'kick' || f.anim === 'header' ? 0.1 : 0.16;
    if (s.from && s.age < blend) {
      const a = s.from, u = ease(s.age / blend);
      for (const key of NUM) p[key] = lerp(a[key], p[key], u);
      for (const key of LIMBS) p[key] = mix(a[key], p[key], u);
      p.yaw = a.yaw + wrap(p.yaw - a.yaw) * u;
    }
    s.last = p;
    return p;
  }
  private locomotion(f: Figure, s: State, speed: number, wall: number, ball: number[]): Pose {
    const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
    const fwd = s.vx * sin + s.vz * cos, lat = s.vx * cos - s.vz * sin; // body-relative velocity
    const accF = clamp(s.ax * sin + s.az * cos, -8, 8);
    const moving = ease((speed - 0.12) / 0.7), run = ease((speed - 1.9) / 2.2), sprint = ease((speed - 4.5) / 3);
    const dirZ = speed > 0.05 ? fwd / speed : 1, dirX = speed > 0.05 ? lat / speed : 0, back = clamp(-dirZ), strafe = Math.abs(dirX);
    const duty = lerp(0.62, 0.36 - sprint * 0.06, run), cycle = clamp(0.95 + speed * 0.48, 1.05, 4.3);
    const travel = Math.min(duty * cycle, lerp(0.74, 0.92, run)) * (1 - back * 0.3) * (1 - strafe * 0.45);
    const lift = lerp(0.09, 0.2 + sprint * 0.2, run) * (1 - back * 0.5) * (1 - strafe * 0.4);
    const idle = 1 - moving, sway = Math.sin(wall * 0.55 + f.id * 1.9), breath = Math.sin(wall * 1.8 + f.id);
    const keeper = f.role === 'player' && (f.num === 1 || f.num === 12);
    const ready = keeper ? idle * ease((30 - Math.hypot(ball[0] - f.x, ball[2] - f.z)) / 12) : 0;
    // hips rise over a planted leg when walking and sink onto it when running
    const beat = Math.cos((s.phase - duty / 2) * Math.PI * 4);
    const bob = moving * lerp(beat * 0.022 - 0.025, -beat * (0.035 + sprint * 0.012) - 0.045, run);
    const y = bob - ready * 0.17 - idle * 0.004 + breath * 0.003 * idle;
    const x = sway * 0.03 * idle * (1 - ready) + moving * Math.sin(s.phase * Math.PI * 2) * 0.022 * (1 - run);
    const hipY = BODY.pelvisY - BODY.hipDrop + y;
    const legs = [1, -1].map((side) => {
      const c = (s.phase + (side > 0 ? 0 : 0.5)) % 1;
      let along: number, up = 0, pitch = 0;
      if (c < duty) { const u = c / duty; along = travel * (0.5 - u); pitch = u < 0.2 ? -0.28 * (1 - u / 0.2) : u > 0.65 ? ease((u - 0.65) / 0.35) * (0.5 + run * 0.25) : 0; up = Math.max(0, pitch) * 0.08; }
      else {
        const q = (c - duty) / (1 - duty); along = travel * (-0.5 + ease(q));
        up = Math.sin(Math.PI * Math.pow(q, lerp(1, 0.68, run))) * lift + (1 - q) * (1 - q) * (0.04 + run * 0.05);
        along -= Math.sin(Math.PI * q) * (1 - q) * run * 0.28; // heel kicks up behind
        pitch = lerp(0.65 + run * 0.35, -0.28, ease(q));
      }
      pitch *= 1 - back; along *= moving; up *= moving; pitch *= moving;
      const stance = side * (0.105 + strafe * moving * 0.07 + idle * 0.025 + ready * 0.14);
      const footX = stance + dirX * along, footZ = dirZ * along + idle * (side > 0 ? 0.035 : -0.025) * (1 - ready) + run * moving * 0.03;
      const leg = legIK(footX - (side * BODY.hipX + x), BODY.ankle + up - hipY, footZ, side);
      return { leg, foot: leg[0] - leg[2] + pitch };
    });
    const swing = Math.cos(s.phase * Math.PI * 2) * moving * (1 - strafe * 0.7) * (back > 0.5 ? -0.6 : 1); // +1 when the left foot leads
    const amp = lerp(0.3, 0.72 + sprint * 0.28, run), elbow = lerp(0.28, 1.5, run);
    const arm = (side: number): Limb => {
      const w = -side * swing; // arms oppose the legs
      return [w * amp + run * 0.08 + side * sway * 0.03 * idle + ready * 0.55, 0.1 + strafe * moving * 0.35 + back * run * 0.2 + ready * 0.42 + sprint * 0.04, elbow * moving + 0.2 * idle + w * (0.1 + run * 0.35) + ready * 0.8];
    };
    const lean = moving * (run * 0.17 + sprint * 0.12) * (dirZ >= 0 ? dirZ : dirZ * 0.35) + accF * 0.028 + 0.015 + ready * 0.34;
    return {
      yaw: s.yaw, x, y, jump: 0, ground: 0, tip: 0,
      roll: clamp(-s.turn * speed * 0.016, -0.2, 0.2) + moving * dirX * -0.05,
      hipYaw: swing * lerp(0.09, 0.15, run), lean: lean * 0.55, bend: lean * 0.45 + breath * 0.008 * idle,
      twist: -swing * lerp(0.17, 0.3, run), side: -sway * 0.02 * idle + Math.sin(s.phase * Math.PI * 2) * 0.02 * moving, head: -lean * 0.65 + breath * 0.006, look: 0,
      la: arm(1), ra: arm(-1), ll: legs[0].leg, rl: legs[1].leg, fl: legs[0].foot, fr: legs[1].foot, wl: 0, wr: 0,
    };
  }
}

/** Football actions. `k` runs from 0 to 1 over the action, `t` is in seconds. */
function action(p: Pose, f: Figure, speed: number) {
  const t = f.t, k = f.dur > 0 && f.dur < 90 ? clamp(t / f.dur) : 0, odd = f.id % 2;
  const inOut = ease(t / 0.14) * ease((f.dur - t) / 0.25 + 0.15);
  const flat = { hipYaw: 0, twist: 0, side: 0, roll: 0, x: 0 };
  switch (f.anim) {
    case 'kick': // contact comes early because the ball has just left the foot
      set(p, keys(k, [
        [0, { ground: 1, jump: 0, rl: [-0.75, 0.12, 1.75], ll: [0.38, 0.06, 0.4], lean: 0.08, bend: 0.12, twist: 0.38, hipYaw: -0.22, side: 0.14, la: [0.5, 1.25, 0.25], ra: [-0.55, 0.55, 0.6], head: 0.3, fr: 0.7 }],
        [0.2, { ground: 1, jump: 0, rl: [0.35, 0.05, 0.55], ll: [0.12, 0.08, 0.32], lean: 0, bend: 0.04, twist: 0, hipYaw: 0.08, side: 0.17, la: [0.15, 1.35, 0.25], ra: [-0.2, 0.6, 0.5], head: 0.35, fr: 0.75 }],
        [0.52, { ground: 1, jump: 0.06, rl: [1.5, -0.12, 0.22], ll: [-0.18, 0.04, 0.24], lean: -0.12, bend: -0.08, twist: -0.38, hipYaw: 0.34, side: 0.08, la: [-0.35, 0.95, 0.4], ra: [0.8, 0.5, 0.7], head: 0.05, fr: 0.35 }],
        [1, { ground: 1, jump: 0, rl: [0.45, 0.04, 0.5], ll: [-0.05, 0.04, 0.15], lean: 0.06, bend: 0.04, twist: -0.1, hipYaw: 0.08, side: 0, la: [0, 0.35, 0.4], ra: [0.15, 0.25, 0.5], head: 0, fr: 0 }],
      ]), ease(t / 0.04) * ease((1 - k) / 0.25)); break;
    case 'tackle':
      set(p, { ...flat, ...keys(k, [
        [0, { ground: 1, lean: 0.25, bend: 0.15, rl: [0.45, 0.08, 0.7], ll: [-0.15, 0.1, 0.55], la: [-0.2, 0.5, 0.8], ra: [0.4, 0.6, 0.6], head: -0.1 }],
        [0.4, { ground: 1, lean: 0.36, bend: 0.2, rl: [1.35, 0.1, 0.22], ll: [-0.05, 0.16, 1.45], la: [-0.55, 0.95, 0.5], ra: [0.55, 0.9, 0.4], head: -0.25 }],
        [1, { ground: 1, lean: 0.18, bend: 0.1, rl: [0.7, 0.08, 0.65], ll: [-0.1, 0.1, 0.7], la: [-0.1, 0.45, 0.6], ra: [0.2, 0.45, 0.6], head: 0 }],
      ]) }, inOut); break;
    case 'slide': // drop onto the hip and thigh, leading leg extended, trailing hand on the grass
      set(p, { ...flat, ...keys(t, [
        [0, { ground: 0, y: -0.12, tip: -0.15, lean: 0.1, bend: 0.1, rl: [0.9, 0.05, 0.4], ll: [-0.5, 0.1, 1.1], la: [-0.2, 0.8, 0.4], ra: [0.5, 0.9, 0.4], head: 0, roll: 0 }],
        [0.28, { ground: 0, y: -0.7, tip: -0.7, lean: 0.12, bend: 0.2, rl: [2.1, 0.02, 0.1], ll: [0.95, 0.35, 2.15], la: [-1.15, 0.55, 0.15], ra: [0.1, 1.45, 0.25], head: 0.4, roll: 0.32 }],
        [0.85, { ground: 0, y: -0.76, tip: -0.82, lean: 0.14, bend: 0.22, rl: [2.05, 0.02, 0.18], ll: [1.05, 0.3, 2.2], la: [-1.2, 0.5, 0.25], ra: [0.4, 1.1, 0.5], head: 0.45, roll: 0.36 }],
        [1.5, { ground: 0, y: -0.36, tip: -0.2, lean: 0.35, bend: 0.2, rl: [1.2, 0.05, 1.5], ll: [0.1, 0.15, 1.9], la: [-0.3, 0.5, 0.4], ra: [0.5, 0.5, 0.6], head: 0, roll: 0.05 }],
      ]) }, ease((f.dur - t) / 0.3)); break;
    case 'high':
      set(p, { ...flat, ground: 1, ...keys(k, [
        [0, { jump: 0, lean: 0.1, bend: 0, rl: [0.1, 0.1, 1.3], ll: [0.2, 0.1, 0.4], la: [0.2, 0.7, 0.5], ra: [-0.3, 0.7, 0.6] }],
        [0.35, { jump: 0.42, lean: -0.42, bend: -0.1, rl: [2.1, 0.1, 0.08], ll: [0.75, 0.2, 1.6], la: [0.5, 1.55, 0.3], ra: [-1.0, 1.25, 0.3] }],
        [0.65, { jump: 0.25, lean: -0.35, bend: -0.08, rl: [1.85, 0.1, 0.15], ll: [0.6, 0.2, 1.3], la: [0.3, 1.4, 0.4], ra: [-0.8, 1.1, 0.4] }],
        [1, { jump: 0, lean: 0.2, bend: 0.1, rl: [0.4, 0.1, 0.8], ll: [0, 0.1, 0.7], la: [0.1, 0.5, 0.4], ra: [0.1, 0.5, 0.4] }],
      ]) }, inOut); break;
    case 'push':
      set(p, { ground: 1, ...keys(k, [
        [0, { lean: 0.05, bend: 0, la: [0.5, 0.3, 1.9], ra: [0.5, 0.3, 1.9], ll: [0.35, 0.08, 0.45], rl: [-0.3, 0.08, 0.35], wl: -0.5, wr: -0.5 }],
        [0.35, { lean: 0.3, bend: 0.12, la: [1.55, 0.12, 0.05], ra: [1.45, 0.14, 0.1], ll: [0.62, 0.06, 0.65], rl: [-0.5, 0.06, 0.12], wl: -1.1, wr: -1.1 }],
        [1, { lean: 0.08, bend: 0, la: [0.5, 0.25, 0.8], ra: [0.5, 0.25, 0.8], ll: [0.25, 0.06, 0.35], rl: [-0.2, 0.06, 0.2], wl: 0, wr: 0 }],
      ]) }, inOut); break;
    case 'hold': { const tug = Math.sin(t * 9) * 0.12;
      set(p, { twist: -0.35 + tug, la: [1.2 + tug, 0.38, 0.65], ra: [0.8 - tug, -0.05, 1.05 + tug], lean: -0.14, bend: -0.04 }, inOut); break; }
    case 'charge':
      set(p, keys(k, [
        [0, { lean: 0.15, side: 0.1, roll: 0.05, twist: 0.2, la: [0.1, 0.05, 1.5], ra: [0.2, 0.15, 1.5] }],
        [0.4, { lean: 0.24, side: -0.28, roll: -0.26, twist: 0.85, la: [0.1, -0.12, 1.7], ra: [0.35, 0.3, 1.7] }],
        [1, { lean: 0.1, side: 0, roll: 0, twist: 0, la: [0.1, 0.15, 0.8], ra: [0.1, 0.15, 0.8] }],
      ]), inOut); break;
    case 'block': set(p, { ...flat, ground: 1, la: [0.15, 0.16, 0.55], ra: [0.15, 0.16, 0.55], ll: [0.12, 0.24, 0.35], rl: [0.12, 0.24, 0.35], lean: 0.08 }, inOut); break;
    case 'handball': set(p, { la: [0.35, 1.72, 0.18], ra: [0.1, 0.45, 0.35], twist: 0.28, side: -0.16, head: 0.1 }, inOut); break;
    case 'strike':
      set(p, keys(k, [
        [0, { twist: 0.2, ra: [0.5, 0.3, 1.8], la: [0.5, 0.3, 1.6], lean: 0 }],
        [0.28, { twist: 0.75, ra: [-0.55, 0.9, 1.9], la: [0.7, 0.35, 1.3], lean: -0.05 }],
        [0.5, { twist: -0.75, ra: [1.7, 0.4, 0.2], la: [-0.1, 0.35, 1.6], lean: 0.2 }],
        [1, { twist: 0, ra: [0.3, 0.2, 0.6], la: [0.2, 0.2, 0.6], lean: 0.05 }],
      ]), inOut); break;
    case 'header':
      set(p, { ...flat, ground: 1, ...keys(k, [
        [0, { jump: 0, lean: 0.25, bend: 0.1, head: 0, ll: [0.55, 0.06, 1.1], rl: [0.5, 0.06, 1.05], la: [-0.7, 0.35, 0.5], ra: [-0.7, 0.35, 0.5] }],
        [0.4, { jump: 0.5, lean: -0.22, bend: -0.22, head: -0.3, ll: [-0.15, 0.08, 1.15], rl: [-0.3, 0.08, 1.35], la: [0.9, 0.85, 1.1], ra: [0.9, 0.85, 1.1] }],
        [0.58, { jump: 0.46, lean: 0.25, bend: 0.28, head: 0.35, ll: [0.25, 0.08, 0.7], rl: [0.1, 0.08, 0.8], la: [-0.2, 1.0, 0.8], ra: [-0.2, 1.0, 0.8] }],
        [0.85, { jump: 0, lean: 0.3, bend: 0.15, head: 0, ll: [0.65, 0.08, 1.15], rl: [0.5, 0.08, 1.0], la: [0.2, 0.7, 0.5], ra: [0.2, 0.7, 0.5] }],
        [1, { jump: 0, lean: 0.08, bend: 0.03, head: 0, ll: [0.18, 0.05, 0.32], rl: [0.15, 0.05, 0.3], la: [0.1, 0.25, 0.4], ra: [0.1, 0.25, 0.4] }],
      ]) }, ease(t / 0.06)); break;
    case 'fall': { // trip, reach for the ground, land, then roll and clutch if badly hurt
      set(p, { ...flat, ground: 0, ...keys(t, [
        [0, { y: 0, tip: 0.1, lean: 0.15, bend: 0.1, head: 0, la: [0.6, 0.7, 0.5], ra: [0.2, 0.9, 0.5], ll: [0.3, 0.1, 0.8], rl: [-0.4, 0.1, 0.9] }],
        [0.2, { y: -0.22, tip: 0.6, lean: 0.05, bend: 0, head: -0.3, la: [2.1, 0.55, 0.35], ra: [1.8, 0.75, 0.4], ll: [0.55, 0.1, 1.3], rl: [-0.55, 0.12, 0.75] }],
        [0.42, { y: -0.72, tip: 1.38, lean: -0.05, bend: -0.1, head: -0.55, la: [2.0, 0.55, 1.1], ra: [1.55, 0.75, 1.25], ll: [0.1, 0.14, 0.75], rl: [-0.28, 0.1, 1.25] }],
        [0.58, { y: -0.68, tip: 1.3, lean: -0.1, bend: -0.12, head: -0.45, la: [1.9, 0.6, 1.35], ra: [1.5, 0.8, 1.4], ll: [0.2, 0.14, 1.0], rl: [-0.2, 0.1, 1.6] }],
        [0.85, { y: -0.78, tip: 1.47, lean: 0, bend: -0.03, head: -0.15, la: [2.1, 0.6, 1.2], ra: [1.2, 0.5, 1.5], ll: [0.25, 0.14, 0.45], rl: [-0.05, 0.1, 0.8] }],
      ]) }, 1);
      if (t > 1.1 && f.dur > 2) { const hurt = f.dur > 4, rock = Math.sin(t * 3.2);
        set(p, { roll: (odd ? 1 : -1) * (hurt ? 0.9 + rock * 0.5 : 0.35), tip: 1.42, y: -0.79, ll: [1.35 + (hurt ? rock * 0.2 : 0), 0.1, 2.05], rl: [0.35, 0.08, hurt ? 1.1 : 0.5], la: [1.35, 0.05, 1.55], ra: [hurt ? 1.15 : 1.7, 0.2, 1.7], lean: 0.28, bend: 0.2, head: hurt ? 0.25 + rock * 0.15 : -0.2 }, ease((t - 1.1) / 0.55)); }
      break;
    }
    case 'dive': // simulation: a theatrical arched launch, then rolling
      set(p, { ...flat, ground: 0, ...keys(t, [
        [0, { y: 0, tip: 0, lean: 0, bend: 0, head: 0, la: [0.5, 0.8, 0.4], ra: [0.5, 0.8, 0.4], ll: [0.2, 0.08, 0.5], rl: [-0.4, 0.08, 0.7] }],
        [0.16, { y: 0.02, tip: 0.25, lean: -0.25, bend: -0.2, head: -0.35, la: [2.4, 0.9, 0.2], ra: [2.4, 0.9, 0.2], ll: [0.25, 0.08, 0.7], rl: [-0.55, 0.08, 1.2] }],
        [0.42, { y: -0.08, tip: 1.0, lean: -0.42, bend: -0.3, head: -0.55, la: [3.0, 0.65, 0.1], ra: [3.0, 0.65, 0.1], ll: [-0.55, 0.18, 1.5], rl: [-0.7, 0.18, 2.0] }],
        [0.68, { y: -0.74, tip: 1.45, lean: -0.3, bend: -0.2, head: -0.5, la: [2.9, 0.6, 0.35], ra: [2.9, 0.6, 0.35], ll: [-0.35, 0.15, 1.4], rl: [-0.45, 0.12, 1.85] }],
      ]) }, 1);
      if (t > 1.15) set(p, { roll: Math.sin(t * 4.5) * 0.75, y: -0.78, tip: 1.42, ll: [1.2, 0.1, 1.95], rl: [0.3, 0.08, 0.8], la: [1.3, 0.1, 1.6], ra: [2.5, 0.5, 1.2], lean: 0.2, bend: 0.1 }, ease((t - 1.15) / 0.4));
      break;
    case 'down': { const a = ease(t / 0.5);
      set(p, { ...flat, ground: 0, tip: -1.5, y: -0.78, lean: 0, bend: 0.04 + Math.sin(t * 2.4) * 0.025, ra: [2.3, 0.2, 2.15], ll: [0.75, 0.1, 1.35], rl: [0.08, 0.08, 0.12], la: [0.15, 0.75, 0.35], head: Math.sin(t * 1.3) * 0.15 }, a); break; }
    case 'getup': // sit up, plant a hand, come to one knee, push to standing
      set(p, { ...flat, ...keys(k, [
        [0, { ground: 0, y: -0.76, tip: 1.35, lean: 0, bend: 0, head: -0.35, ll: [0.25, 0.12, 0.6], rl: [-0.1, 0.1, 0.9], la: [1.7, 0.5, 1.3], ra: [1.5, 0.5, 1.4] }],
        [0.32, { ground: 0, y: -0.52, tip: 0.8, lean: 0.1, bend: 0.1, head: -0.3, ll: [0.9, 0.15, 1.9], rl: [-0.25, 0.1, 1.7], la: [1.35, 0.4, 0.25], ra: [1.2, 0.4, 0.3] }],
        [0.62, { ground: 0, y: -0.4, tip: 0.15, lean: 0.35, bend: 0.2, head: -0.2, ll: [1.35, 0.1, 1.65], rl: [-0.2, 0.08, 1.75], la: [0.85, 0.2, 0.6], ra: [0.2, 0.4, 0.5] }],
        [0.85, { ground: 1, y: -0.1, tip: 0, lean: 0.28, bend: 0.1, head: 0, ll: [0.6, 0.06, 0.9], rl: [0.2, 0.06, 0.7], la: [0.4, 0.15, 0.45], ra: [0.1, 0.2, 0.4] }],
        [1, { ground: 1, y: 0, tip: 0, lean: 0.03, bend: 0, head: 0, ll: [0.14, 0.05, 0.24], rl: [0.1, 0.05, 0.2], la: [0, 0.1, 0.2], ra: [0, 0.1, 0.2] }],
      ]) }, 1); break;
    case 'gkdive': { // load, spring sideways, full stretch, land on the side
      const dir = f.vx * Math.cos(f.yaw) - f.vz * Math.sin(f.yaw) < 0 ? 1 : -1;
      const d = keys(t, [
        [0, { ground: 0, y: -0.2, roll: 0, jump: 0, ll: [0.55, 0.3, 1.05], rl: [0.55, 0.3, 1.05], la: [0.7, 0.55, 1.0], ra: [0.7, 0.55, 1.0], side: 0 }],
        [0.18, { ground: 0, y: -0.08, roll: 0.55, jump: 0, ll: [0.15, 0.2, 0.4], rl: [0.5, 0.35, 0.95], la: [2.3, 0.45, 0.35], ra: [2.3, 0.45, 0.35], side: 0.1 }],
        [0.46, { ground: 0, y: 0.05, roll: 1.4, jump: 0, ll: [-0.1, 0.06, 0.15], rl: [0.5, 0.22, 0.9], la: [3.0, 0.28, 0.05], ra: [3.0, 0.28, 0.05], side: 0.18 }],
        [0.74, { ground: 0, y: -0.76, roll: 1.52, jump: 0, ll: [0.1, 0.06, 0.35], rl: [0.65, 0.18, 1.15], la: [2.75, 0.25, 0.45], ra: [2.9, 0.2, 0.35], side: 0.05 }],
        [1.2, { ground: 0, y: -0.7, roll: 1.35, jump: 0, ll: [0.5, 0.06, 1.0], rl: [0.9, 0.18, 1.5], la: [1.5, 0.2, 1.4], ra: [1.7, 0.2, 1.3], side: 0 }],
      ]);
      d.roll! *= dir; d.side! *= dir; set(p, { hipYaw: 0, twist: 0, tip: 0, ...d }, ease((f.dur - t) / 0.25)); break;
    }
    case 'gkholding': set(p, { la: [0.72, 0.04, 1.2], ra: [0.72, 0.04, 1.2], wl: -0.4, wr: -0.4, head: 0 }, 1); break;
    case 'celebrate': {
      const running = ease((speed - 0.8) / 1.5), pump = Math.sin(t * 8.5);
      if (odd) set(p, { la: [0.15, 1.55, 0.15], ra: [0.15, 1.55, 0.15], bend: -0.12, head: -0.2 }, inOut); // arms wide
      else set(p, { ra: [2.55 + pump * 0.3, 0.35, 0.9 - pump * 0.65], la: [2.75, 0.6, 0.2], bend: -0.1, head: -0.15 }, inOut);
      set(p, { ground: 1, jump: Math.max(0, Math.sin(t * 5.2)) * 0.34, ll: [0.15, 0.08, 0.35 + Math.max(0, Math.sin(t * 5.2)) * 0.8], rl: [0.1, 0.08, 0.35 + Math.max(0, Math.sin(t * 5.2)) * 0.5] }, inOut * (1 - running));
      break;
    }
    case 'protest': case 'argue': {
      const a = Math.sin(t * 5.3 + f.id), c = Math.sin(t * 8.1), style = Math.floor(f.id + t / 1.6) % 3;
      if (style === 0) set(p, { la: [0.55 + a * 0.15, 0.85, 1.0 + c * 0.25], ra: [0.55 - a * 0.15, 0.85, 1.0 - c * 0.25], wl: -0.5, wr: -0.5 }, inOut); // palms up
      else if (style === 1) set(p, { ra: [1.35 + c * 0.35, 0.25, 0.35 + Math.abs(a) * 0.5], la: [0.2, 0.35, 0.7], twist: -0.15 }, inOut); // pointing back at the incident
      else set(p, { la: [2.1 + a * 0.2, 0.5, 2.15], ra: [2.1 - a * 0.2, 0.5, 2.15], side: a * 0.07 }, inOut); // hands to head
      set(p, { lean: 0.1 + c * 0.04, bend: 0.06, head: c * 0.09, look: a * 0.18 }, inOut); break;
    }
    case 'call': set(p, { ra: [2.85, 0.2, 0.1 + Math.abs(Math.sin(t * 7)) * 0.35], head: -0.1 }, inOut); break;
    case 'throwin':
      set(p, { ground: 1, ...flat, ...keys(k, [
        [0, { lean: -0.15, bend: -0.2, la: [3.2, 0.22, 1.6], ra: [3.2, 0.22, 1.6], ll: [0.35, 0.08, 0.25], rl: [-0.28, 0.08, 0.45], head: 0.1 }],
        [0.45, { lean: -0.24, bend: -0.28, la: [3.5, 0.22, 1.85], ra: [3.5, 0.22, 1.85], ll: [0.42, 0.08, 0.4], rl: [-0.32, 0.08, 0.55], head: 0.15 }],
        [0.7, { lean: 0.22, bend: 0.2, la: [2.25, 0.15, 0.2], ra: [2.25, 0.15, 0.2], ll: [0.45, 0.08, 0.55], rl: [-0.4, 0.08, 0.15], head: -0.05 }],
        [1, { lean: 0.18, bend: 0.12, la: [1.0, 0.18, 0.35], ra: [1.0, 0.18, 0.35], ll: [0.35, 0.08, 0.4], rl: [-0.25, 0.08, 0.2], head: 0 }],
      ]) }, 1); break;
    case 'carded': { const shake = t > 0.7 && t < 1.9 ? Math.sin(t * 8) * 0.35 : 0;
      set(p, { la: [-0.35, 0.06, 0.45], ra: [-0.35, 0.06, 0.45], head: 0.38, look: shake, lean: 0.06, bend: 0.08 }, ease(t / 0.3)); break; }
  }
}

/** Official referee signals, modelled on the figures in the Laws of the Game. */
function signalPose(p: Pose, f: Figure) {
  const g = f.sig!, k = ease(g.t / 0.28), dir = Math.atan2(g.dx, g.dz), base = p.yaw;
  const arm = (side: 'la' | 'ra', v: Limb) => { p[side] = mix(p[side], v, k); };
  const turn = (target: number) => { p.yaw = base + wrap(target - base) * k; p.look *= 1 - k; };
  const still = () => { for (const key of ['lean', 'bend', 'twist', 'hipYaw'] as const) p[key] *= 1 - k; };
  /** Stand side-on and extend the nearer arm along the direction. */
  const pointSide = (raise: number) => { const l = dir - Math.PI / 2, r = dir + Math.PI / 2, left = Math.abs(wrap(l - base)) < Math.abs(wrap(r - base)); turn(left ? l : r); arm(left ? 'la' : 'ra', [0, raise, 0.02]); arm(left ? 'ra' : 'la', [0, 0.1, 0.15]); p.look = (left ? 1 : -1) * 0.6 * k; still(); };
  switch (g.name) {
    case 'dfk': pointSide(1.62); break;
    case 'throw': pointSide(1.95); break;
    case 'ifk': arm('ra', [Math.PI - 0.02, 0.04, 0]); still(); break;
    case 'advantage': turn(dir); arm('la', [1.62, 0.22, 0.02]); arm('ra', [1.62, 0.22, 0.02]); break;
    case 'playon': turn(dir); { const w = Math.sin(g.t * 8) * 0.25; arm('la', [1.0 + w, 0.45, 0.15]); arm('ra', [1.0 + w, 0.45, 0.15]); } break;
    case 'penalty': turn(dir); arm('ra', [1.2, 0.02, 0]); still(); break;
    case 'goalkick': turn(dir); arm('ra', [1.5, 0.03, 0]); still(); break;
    case 'corner': turn(dir); arm('ra', [2.15, 0.1, 0]); still(); break;
    case 'goal': turn(dir); arm('ra', [1.65, 0.05, 0]); still(); break;
    case 'drop': arm('ra', [0.75, 0.1, 0.1]); break;
    case 'stop': arm('ra', [2.6, 0.15, 0.1]); arm('la', [0.9, 0, 2.2]); still(); break;
    case 'whistle': arm('ra', [0.95, -0.28, 2.3]); break;
    case 'yellow': case 'red': case 'secondyellow': {
      turn(dir); still();
      if (g.t < 0.55) arm('ra', [0.45, -0.35, 2.0]);
      else { const u = ease((g.t - 0.55) / 0.3); p.ra = mix([0.45, -0.35, 2.0], [Math.PI - 0.12, 0.06, 0], u); p.la = mix(p.la, [0, 0.1, 0.15], u); p.card = g.name === 'red' || (g.name === 'secondyellow' && g.t > 2.3) ? [0.92, 0.04, 0.04] : [1, 0.85, 0.02]; }
      break;
    }
    case 'warning': turn(dir); arm('la', [0.95, 0.35, 0.8]); arm('ra', [0.95, 0.35, 0.8]); p.ra[0] += Math.sin(g.t * 9) * 0.15; break;
    case 'talk': turn(dir); arm('ra', [0.8 + Math.sin(g.t * 6) * 0.2, 0.25, 1.0]); break;
    case 'watch': arm('la', [0.75, -0.35, 1.75]); arm('ra', [0.7, -0.45, 1.9]); p.head = lerp(p.head, 0.5, k); p.look *= 1 - k; break;
    case 'countdown': arm('ra', [2.75, 0.3, 0.25 + (g.t % 1) * 0.15]); still(); break;
    case 'addedtime': arm('ra', [2.4, 0.5, 0.5]); break;
    case 'fourth': arm('la', [0.5, 1.2, 1.4]); break;
    case 'sub': turn(dir); arm('ra', [1.5, 0.35, g.t % 0.8 < 0.4 ? 0.2 : 1.5]); break;
    case 'var': { still(); const q = (g.t * 1.6) % 1, y = q < 0.5 ? 2.1 : 1.35, x = Math.abs(((q * 2) % 1) - 0.5) * 1.2; arm('la', [y, 0.1 + x, 0.25]); arm('ra', [y, 0.1 + x, 0.25]); break; }
  }
}
function flagPose(p: Pose, f: Figure, time: number) {
  const g = f.flag!, k = ease(g.t / 0.25), base = p.yaw;
  p.flag = true; p.ra = [0.18 + p.ra[0] * 0.2, 0.2, 0.12];
  if (g.name === 'down') return;
  const along = g.dir > 0 ? Math.PI / 2 : -Math.PI / 2, toField = f.z > 0 ? Math.PI : 0;
  const face = () => { p.yaw = base + wrap(toField - base) * k; p.look *= 1 - k; p.twist *= 1 - k; };
  // which arm points along the line in direction `dir` when facing the field
  const left = wrap(along - toField) > 0;
  const use = (v: Limb) => { const side = left ? 'la' : 'ra'; p[side] = mix(p[side], v, k); if (left) p.ra = [0.2, 0.15, 0.1]; };
  switch (g.name) {
    case 'offside': face(); p.ra = mix(p.ra, [Math.PI - 0.05, 0.05, 0], k); break;
    case 'offsidePos': face(); p.ra = mix(p.ra, [[0.75, 1.57, 2.35][g.zone], 0.04, 0], k); break;
    case 'foul': face(); p.ra = mix(p.ra, [2.85, 0.35 + Math.sin(time * 24) * 0.28, 0.1], k); break;
    case 'throw': face(); use([0.1, 2.25, 0]); break;
    case 'goalkick': face(); use([0.05, 1.57, 0]); break;
    case 'corner': face(); use([0.2, 0.7, 0]); break;
    case 'goal': p.ra = mix(p.ra, [0.15, 0.2, 0.1], k); break;
    case 'sub': face(); p.la = mix(p.la, [2.9, 0.45, 0.9], k); p.ra = mix(p.ra, [2.9, 0.45, 0.9], k); break;
  }
  p.wave = left ? 1 : 0;
  if (left && ['throw', 'goalkick', 'corner'].includes(g.name)) p.wave = 2; // flag swaps hands
}
