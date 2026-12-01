// Draws articulated humans: a skinned body and head per person, plus kit numbers and equipment.
import { identity, rx, ry, rz, scale, translate, type M4 } from './math';
import { Builder, type Mesh, type Renderer, type RGB } from './renderer';
import { BIND, BODY, B, M, SLOTS, buildBody, buildHead } from './body';
import type { Pose, Limb } from './anim';
import type { Figure } from './frame';

const SKIN: RGB[] = [[0.93, 0.73, 0.6], [0.82, 0.6, 0.45], [0.65, 0.45, 0.32], [0.46, 0.3, 0.21], [0.33, 0.22, 0.16]];
const HAIR: RGB[] = [[0.07, 0.055, 0.045], [0.25, 0.15, 0.08], [0.66, 0.5, 0.25], [0.13, 0.085, 0.055]];
const SEG: Record<string, number[]> = { '0': [1, 1, 1, 0, 1, 1, 1], '1': [0, 0, 1, 0, 0, 1, 0], '2': [1, 0, 1, 1, 1, 0, 1], '3': [1, 0, 1, 1, 0, 1, 1], '4': [0, 1, 1, 1, 0, 1, 0], '5': [1, 1, 0, 1, 0, 1, 1], '6': [1, 1, 0, 1, 1, 1, 1], '7': [1, 0, 1, 0, 0, 1, 0], '8': [1, 1, 1, 1, 1, 1, 1], '9': [1, 1, 1, 1, 0, 1, 1] };

export class FigureRenderer {
  private near: Mesh; private far: Mesh; private silhouette: Mesh; private cache = new Map<number, { frame: number; joints: M4[]; bones: Float32Array; palette: Float32Array }>(); private frame = 0; private heads = new Map<string, Mesh>(); private ball: Mesh; private box: Mesh; private disc: Mesh; private numbers = new Map<number, Mesh>();
  constructor(private r: Renderer) {
    this.near = r.mesh(buildBody(14)); this.far = r.mesh(buildBody(8)); this.silhouette = r.mesh(buildBody(5));
    const sph: [number, number][] = Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + (Math.PI * i) / 12; return [Math.max(0, Math.cos(a)), Math.sin(a)]; });
    this.ball = r.mesh(new Builder().lathe(sph, 16).data);
    const b = new Builder(); b.box(0, 0, 0, 1, 1, 1, [1, 1, 1]); this.box = r.mesh(b.data);
    const d = new Builder(); for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2, c = ((i + 1) / 18) * Math.PI * 2; for (const p of [[0, 0, 0], [Math.sin(a), 0, Math.cos(a)], [Math.sin(c), 0, Math.cos(c)]]) d.vert(p, [0, 1, 0], [1, 1, 1]); } this.disc = r.mesh(d.data);
  }
  /** Soft contact shade that grounds a player or the ball on the grass. */
  contact(x: number, z: number, radius: number) {
    const gl = this.r.gl; gl.depthMask(false);
    this.r.draw(this.disc, scale(translate(identity(), x, 0.008, z), radius * 0.75, 1, radius * 0.75), [0, 0.015, 0], { alpha: 0.24, emit: 0 });
    gl.depthMask(true);
  }
  private number(n: number) {
    let mesh = this.numbers.get(n);
    if (!mesh) {
      const b = new Builder(), str = String(n), w = 0.06;
      str.split('').forEach((d, i) => {
        const x = (i - (str.length - 1) / 2) * 0.085;
        const bars = [[0, 0.075, w, 0.018], [-w / 2, 0.037, 0.018, 0.075], [w / 2, 0.037, 0.018, 0.075], [0, 0, w, 0.018], [-w / 2, -0.037, 0.018, 0.075], [w / 2, -0.037, 0.018, 0.075], [0, -0.075, w, 0.018]];
        // seen from behind, +x is on the viewer's left, so mirror horizontally
        SEG[d].forEach((on, k) => { if (on) b.box(-(x + bars[k][0]), bars[k][1], 0, bars[k][2], bars[k][3], 0.006, [1, 1, 1]); });
      });
      mesh = this.r.mesh(b.data); this.numbers.set(n, mesh);
    }
    return mesh;
  }
  private head(style: number, beard: boolean, open: boolean, headset: boolean, detail: boolean) {
    const key = [style, beard, open, headset, detail].join();
    let m = this.heads.get(key);
    if (!m) { m = this.r.mesh(buildHead(style, beard, open, headset, detail)); this.heads.set(key, m); }
    return m;
  }
  /** World matrix of every joint for this pose. */
  private rig(f: Figure, p: Pose): M4[] {
    const build = 0.95 + ((f.id * 37) % 11) * 0.01; // individual breadth
    const root = scale(ry(translate(identity(), f.x, 0, f.z), p.yaw), f.h * build, f.h, f.h * build);
    // keep the lower boot on the grass for upright actions
    const drop = (l: Limb) => -BODY.hipDrop - Math.cos(l[1]) * (BODY.thigh * Math.cos(l[0]) + BODY.shin * Math.cos(l[0] - l[2]));
    const grounded = BODY.ankle - BODY.pelvisY - Math.min(drop(p.ll), drop(p.rl)) + p.jump;
    const y = p.y + (grounded - p.y) * p.ground;
    const pelvis = ry(rz(rx(translate(root, p.x, BODY.pelvisY + y, 0), p.tip), p.roll), p.hipYaw);
    const spine = rz(rx(ry(translate(pelvis, 0, BODY.spineY - BODY.pelvisY, 0), p.twist * 0.45 - p.hipYaw), p.lean), p.side * 0.5);
    const chest = rz(rx(ry(translate(spine, 0, BODY.chestY - BODY.spineY, 0), p.twist * 0.55), p.bend), p.side * 0.5);
    const out: M4[] = [pelvis, spine, chest, rx(ry(translate(chest, 0, BODY.headY - BODY.chestY, 0.004), p.look - p.twist * 0.8), p.head)];
    for (const [side, l, wrist] of [[1, p.la, p.wl], [-1, p.ra, p.wr]] as const) {
      const upper = rx(rz(translate(chest, side * BODY.shoulderX, BODY.shoulderY - BODY.chestY, -0.004), side * l[1]), -l[0]);
      const fore = rx(translate(upper, 0, -BODY.upperArm, 0), -l[2]);
      out.push(upper, fore, rx(translate(fore, 0, -BODY.forearm, 0), wrist));
    }
    for (const [side, l, foot] of [[1, p.ll, p.fl], [-1, p.rl, p.fr]] as const) {
      const thigh = rx(rz(translate(pelvis, side * BODY.hipX, -BODY.hipDrop, 0), side * l[1]), -l[0]);
      const shin = rx(translate(thigh, 0, -BODY.thigh, 0), l[2]);
      out.push(thigh, shin, rx(translate(shin, 0, -BODY.shin, 0), foot));
    }
    return out;
  }
  nextFrame() { this.frame++; }
  /** `detail` uses the high-resolution body and face for people near the camera; `shadow` draws a simple silhouette. */
  draw(f: Figure, p: Pose, hideHead = false, detail = true, shadow = false) {
    const r = this.r, d = (m: Mesh, mat: M4, c: RGB, emit = 0) => r.draw(m, mat, c, { emit, soft: 1 });
    const [shirt, shorts, socks] = f.kit as RGB[], skin = SKIN[f.skin], hair = HAIR[f.hair], black: RGB = [0.035, 0.035, 0.04], white: RGB = [0.94, 0.94, 0.94];
    const official = f.role !== 'player', keeper = f.role === 'player' && (f.num === 1 || f.num === 12);
    const trim: RGB = shirt[0] + shirt[1] + shirt[2] > 1.9 || official ? black : white;
    const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
    const blend = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    const boot: RGB = !official && f.id % 3 === 0 ? [0.9, 0.92, 0.95] : !official && f.id % 7 === 0 ? [0.95, 0.35, 0.08] : black;
    const colours: Record<keyof typeof M, RGB> = { skin, shirt, shorts, socks, trim, boot, sole: [0.1, 0.1, 0.11], hair, forearm: keeper ? shirt : skin, hand: keeper ? [0.9, 0.92, 0.9] : skin, white: [0.82, 0.8, 0.78], dark: [0.07, 0.045, 0.04], lip: blend(shade(skin, 0.82), [0.55, 0.22, 0.2], 0.3), stubble: blend(skin, hair, 0.55) };
    // joints are solved once per frame and reused by the shadow pass
    let c = this.cache.get(f.id);
    if (!c) { c = { frame: -1, joints: [], bones: new Float32Array(16 * 16), palette: new Float32Array(SLOTS * 3) }; this.cache.set(f.id, c); }
    if (c.frame !== this.frame) {
      c.frame = this.frame; c.joints = this.rig(f, p);
      for (let i = 0; i < c.joints.length; i++) c.bones.set(translate(c.joints[i], -BIND[i][0], -BIND[i][1], -BIND[i][2]), i * 16);
      for (const key of Object.keys(M) as (keyof typeof M)[]) c.palette.set(colours[key], M[key] * 3);
    }
    const joints = c.joints;
    r.skinned(shadow ? this.silhouette : detail ? this.near : this.far, c.bones, c.palette);
    if (!hideHead) {
      const style = (f.id * 5 + f.hair) % 5, shouting = f.anim === 'argue' || f.anim === 'protest' || f.anim === 'celebrate';
      r.skinned(this.head(style, !official && f.id % 4 === 1, detail && shouting, official, detail), c.bones, c.palette);
    }
    if (shadow && !p.flag) return;
    const chest = joints[B.chest], hand = joints[B.handR], handL = joints[B.handL];
    if (f.num) d(this.number(f.num), translate(chest, 0, 0.14, -0.117), trim, 0.25);
    if (detail) {
      d(this.box, scale(rz(translate(chest, 0.072, 0.175, 0.1245), 0.78), 0.024, 0.024, 0.003), official ? [0.1, 0.25, 0.6] : shade(trim, 0.85)); // badge
      if (official) d(this.box, scale(translate(chest, -0.07, 0.15, 0.1245), 0.062, 0.058, 0.004), shade(shirt, 0.72));
    }
    if (f.role === 'ref') {
      const fore = joints[B.foreL];
      d(this.box, scale(translate(fore, 0, -0.26, 0), 0.056, 0.028, 0.06), black);
      if (p.card) d(this.box, scale(translate(hand, 0, -0.12, 0), 0.085, 0.125, 0.006), p.card, 0.75); else d(this.box, scale(translate(hand, 0, -0.05, 0.03), 0.026, 0.028, 0.052), black);
    }
    if (p.flag) {
      const h = p.wave === 2 ? handL : hand;
      d(this.box, scale(translate(h, 0, -0.29, 0), 0.018, 0.55, 0.018), [0.85, 0.85, 0.85]);
      const a: RGB = f.id === 101 ? [1, 0.25, 0.05] : [1, 0.9, 0.05];
      d(this.box, scale(translate(h, 0, -0.42, -0.17), 0.008, 0.28, 0.32), a, 0.55); d(this.box, scale(translate(h, 0, -0.49, -0.25), 0.012, 0.13, 0.15), [0.95, 0.08, 0.08], 0.55);
    }
  }
  sphere(x: number, y: number, z: number, s: number, c: RGB, emit = 0) { this.r.draw(this.ball, scale(translate(identity(), x, y, z), s, s, s), c, { emit }); }
  marker(x: number, z: number, t: number, c: RGB) { for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2 + t; this.r.draw(this.box, scale(ry(translate(identity(), x + Math.sin(a) * 0.7, 0.03, z + Math.cos(a) * 0.7), a), 0.17, 0.015, 0.06), c, { emit: 1 }); } }
  spin(x: number, y: number, z: number, a: number) {
    const base = rx(ry(translate(identity(), x, y, z), a * 0.7), a);
    this.r.draw(this.ball, scale(base, 0.115, 0.115, 0.115), [0.97, 0.97, 0.97], { emit: 0.15 });
    for (const [px, py, pz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) this.r.draw(this.ball, scale(translate(base, px * 0.095, py * 0.095, pz * 0.095), 0.036, 0.036, 0.036), [0.07, 0.07, 0.09]);
  }
}
