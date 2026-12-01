// Skinned human meshes. Each body is one continuous surface whose vertices follow two bones,
// so knees, elbows, hips and shoulders bend smoothly instead of showing separate parts.
import { Builder } from './renderer';

/** Bone numbers, shared with the rig and the vertex shader. */
export const B = { pelvis: 0, spine: 1, chest: 2, head: 3, armL: 4, foreL: 5, handL: 6, armR: 7, foreR: 8, handR: 9, thighL: 10, shinL: 11, footL: 12, thighR: 13, shinR: 14, footR: 15 };
/** Palette slots. A player's colours are supplied at draw time. */
export const M = { skin: 0, shirt: 1, shorts: 2, socks: 3, trim: 4, boot: 5, sole: 6, hair: 7, forearm: 8, hand: 9, white: 10, dark: 11, lip: 12, stubble: 13 };
export const SLOTS = 14;

export const BODY = { pelvisY: 0.963, spineY: 1.06, chestY: 1.23, headY: 1.753, shoulderX: 0.178, shoulderY: 1.488, upperArm: 0.3, forearm: 0.31, hipX: 0.088, hipDrop: 0.025, thigh: 0.43, shin: 0.42, ankle: 0.095 };

/** Position of every bone in the standing bind pose. */
export const BIND: number[][] = (() => {
  const out: number[][] = [[0, BODY.pelvisY, 0], [0, BODY.spineY, 0], [0, BODY.chestY, 0], [0, BODY.headY, 0.004]];
  for (const s of [1, -1]) out.push([s * BODY.shoulderX, BODY.shoulderY, -0.004], [s * BODY.shoulderX, BODY.shoulderY - BODY.upperArm, -0.004], [s * BODY.shoulderX, BODY.shoulderY - BODY.upperArm - BODY.forearm, -0.004]);
  const hy = BODY.pelvisY - BODY.hipDrop;
  for (const s of [1, -1]) out.push([s * BODY.hipX, hy, 0], [s * BODY.hipX, hy - BODY.thigh, 0], [s * BODY.hipX, hy - BODY.thigh - BODY.shin, 0]);
  return out;
})();

/** height, half width, half depth, forward offset, palette slot, bone A, bone B, weight of B */
type Ring = [number, number, number, number, number, number, number, number];

function skin(b: Builder, rings: Ring[], x: number, seg: number, square = 1, shade = 1) {
  const same = (i: number, j: number) => Math.abs(rings[i][0] - rings[j][0]) < 1e-6 && Math.abs(rings[i][1] - rings[j][1]) < 1e-6 && Math.abs(rings[i][2] - rings[j][2]) < 1e-6;
  const step = (i: number, d: number) => { let j = i; while (rings[j + d] && same(i, j)) j += d; return j; };
  const point = (i: number, a: number) => {
    const [y, rx, rz, cz] = rings[i], s = Math.sin(a), c = Math.cos(a);
    return [x + Math.sign(s) * Math.pow(Math.abs(s), square) * rx, y, Math.sign(c) * Math.pow(Math.abs(c), square) * rz + cz];
  };
  const vert = (i: number, k: number) => {
    const a = (k / seg) * Math.PI * 2, p = point(i, a), l = point(i, a - 0.12), r = point(i, a + 0.12), d = point(step(i, -1), a), u = point(step(i, 1), a);
    const t = [r[0] - l[0], r[1] - l[1], r[2] - l[2]], v = [u[0] - d[0], u[1] - d[1], u[2] - d[2]];
    let n = [t[1] * v[2] - t[2] * v[1], t[2] * v[0] - t[0] * v[2], t[0] * v[1] - t[1] * v[0]];
    let len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-8) { const end = rings[i][0] > rings[step(i, i === 0 ? 1 : -1)][0] ? 1 : -1; n = [0, end, 0]; len = 1; }
    else if (n[0] * Math.sin(a) + n[2] * Math.cos(a) < 0) len = -len;
    const [, , , , mat, ba, bb, w] = rings[i];
    b.vert(p, [n[0] / len, n[1] / len, n[2] / len], [mat, ba, bb], w, shade);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    if (same(i, i + 1)) continue; // colour boundary
    for (let k = 0; k < seg; k++) for (const [di, dk] of [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]]) vert(i + di, k + dk);
  }
}

/** Small ellipsoid fixed to one bone. */
function blob(b: Builder, x: number, y: number, z: number, rx: number, ry: number, rz: number, mat: number, bone: number, seg = 8, shade = 1) {
  const rings: Ring[] = [-1, -0.72, -0.28, 0.28, 0.72, 1].map((k) => { const r = Math.sqrt(Math.max(0, 1 - k * k)); return [y + k * ry, rx * r, rz * r, z, mat, bone, bone, 0]; });
  skin(b, rings, x, seg, 1, shade);
}

export function buildBody(seg: number): number[] {
  const b = new Builder(), { pelvis: P, spine: S, chest: C, head: H } = B;
  // Trunk: seat of the shorts, waistband, shirt and neck as one surface.
  const T = (y: number, rx: number, rz: number, cz: number, mat: number, a: number, c: number, w: number): Ring => [y, rx, rz, cz, mat, a, c, w];
  skin(b, [
    T(0.855, 0, 0, 0, M.shorts, P, P, 0), T(0.872, 0.062, 0.06, 0, M.shorts, P, P, 0), T(0.905, 0.13, 0.098, -0.008, M.shorts, P, P, 0), T(0.955, 0.15, 0.108, -0.012, M.shorts, P, P, 0),
    T(1.02, 0.14, 0.1, -0.005, M.shorts, P, S, 0.2), T(1.052, 0.137, 0.097, -0.002, M.shorts, P, S, 0.45),
    T(1.052, 0.137, 0.097, -0.002, M.trim, P, S, 0.45), T(1.068, 0.136, 0.096, -0.001, M.trim, P, S, 0.55),
    T(1.068, 0.136, 0.096, -0.001, M.shirt, P, S, 0.55), T(1.12, 0.131, 0.092, 0, M.shirt, S, S, 0), T(1.18, 0.136, 0.095, 0.003, M.shirt, S, C, 0.25), T(1.25, 0.147, 0.104, 0.006, M.shirt, S, C, 0.65),
    T(1.31, 0.163, 0.116, 0.01, M.shirt, S, C, 0.92), T(1.38, 0.176, 0.124, 0.013, M.shirt, C, C, 0), T(1.44, 0.19, 0.115, 0.008, M.shirt, C, C, 0), T(1.49, 0.188, 0.096, 0, M.shirt, C, C, 0),
    T(1.535, 0.165, 0.082, -0.007, M.shirt, C, C, 0), T(1.575, 0.115, 0.07, -0.01, M.shirt, C, C, 0), T(1.6, 0.073, 0.064, -0.008, M.shirt, C, C, 0),
    T(1.6, 0.073, 0.064, -0.008, M.trim, C, C, 0), T(1.617, 0.055, 0.056, -0.006, M.trim, C, H, 0.1),
    T(1.617, 0.055, 0.056, -0.006, M.skin, C, H, 0.1), T(1.645, 0.047, 0.049, -0.003, M.skin, C, H, 0.35), T(1.675, 0.046, 0.049, 0, M.skin, C, H, 0.75), T(1.715, 0.044, 0.048, 0, M.skin, H, H, 0), T(1.73, 0, 0, 0, M.skin, H, H, 0),
  ], 0, seg + 4, 0.84);

  for (const side of [1, -1]) {
    const L = side > 0, TH = L ? B.thighL : B.thighR, SH = L ? B.shinL : B.shinR, FT = L ? B.footL : B.footR;
    const AR = L ? B.armL : B.armR, FO = L ? B.foreL : B.foreR, HA = L ? B.handL : B.handR;
    const x = side * BODY.hipX;
    // Shorts leg, looser than the thigh inside it.
    skin(b, [
      [0.705, 0.066, 0.07, 0.004, M.trim, TH, TH, 0], [0.722, 0.078, 0.083, 0.005, M.trim, TH, TH, 0], [0.722, 0.078, 0.083, 0.005, M.shorts, TH, TH, 0],
      [0.79, 0.084, 0.09, 0.003, M.shorts, TH, TH, 0], [0.87, 0.087, 0.093, 0, M.shorts, TH, P, 0.15], [0.93, 0.08, 0.088, -0.005, M.shorts, TH, P, 0.45], [0.975, 0.058, 0.07, -0.006, M.shorts, TH, P, 0.8], [0.995, 0, 0, 0, M.shorts, P, P, 0],
    ], x * 1.03, seg);
    // Leg from mid-thigh to ankle, blending through the knee, with sock and turn-over band.
    skin(b, [
      [0.07, 0, 0, 0, M.socks, SH, FT, 0.8], [0.085, 0.031, 0.036, 0, M.socks, SH, FT, 0.6], [0.12, 0.031, 0.035, 0, M.socks, SH, FT, 0.15], [0.17, 0.034, 0.038, -0.003, M.socks, SH, SH, 0],
      [0.26, 0.046, 0.052, -0.009, M.socks, SH, SH, 0], [0.345, 0.055, 0.064, -0.014, M.socks, SH, SH, 0], [0.41, 0.052, 0.058, -0.008, M.socks, SH, SH, 0], [0.435, 0.049, 0.054, -0.003, M.socks, SH, TH, 0.08],
      [0.435, 0.0515, 0.0565, -0.003, M.trim, SH, TH, 0.08], [0.458, 0.0505, 0.055, 0, M.trim, SH, TH, 0.18],
      [0.458, 0.047, 0.051, 0, M.skin, SH, TH, 0.18], [0.485, 0.047, 0.051, 0.003, M.skin, SH, TH, 0.34], [0.508, 0.048, 0.053, 0.006, M.skin, SH, TH, 0.5], [0.535, 0.049, 0.054, 0.004, M.skin, SH, TH, 0.7], [0.575, 0.054, 0.059, 0.004, M.skin, SH, TH, 0.92],
      [0.64, 0.066, 0.072, 0.006, M.skin, TH, TH, 0], [0.74, 0.074, 0.079, 0.004, M.skin, TH, TH, 0], [0.86, 0.074, 0.078, 0, M.skin, TH, TH, 0], [0.9, 0, 0, 0, M.skin, TH, TH, 0],
    ], x, seg);
    // Boot: sole, upper and ankle collar.
    skin(b, [
      [-0.004, 0, 0, 0.05, M.sole, FT, FT, 0], [-0.002, 0.041, 0.115, 0.052, M.sole, FT, FT, 0], [0.012, 0.048, 0.126, 0.052, M.sole, FT, FT, 0],
      [0.012, 0.048, 0.126, 0.052, M.boot, FT, FT, 0], [0.038, 0.05, 0.124, 0.049, M.boot, FT, FT, 0], [0.062, 0.043, 0.098, 0.031, M.boot, FT, FT, 0], [0.088, 0.036, 0.054, -0.003, M.boot, FT, FT, 0], [0.108, 0.034, 0.039, -0.004, M.boot, FT, SH, 0.5], [0.112, 0, 0, -0.004, M.boot, FT, SH, 0.5],
    ], x, seg, 0.8);
    // Arm from inside the shoulder to the wrist, with short sleeve.
    const ax = side * BODY.shoulderX, a = (y: number, rx: number, rz: number, mat: number, p: number, q: number, w: number, cz = -0.004): Ring => [BODY.shoulderY + y, rx, rz, cz, mat, p, q, w];
    skin(b, [
      a(-0.605, 0, 0, M.forearm, HA, HA, 0), a(-0.595, 0.019, 0.025, M.forearm, FO, HA, 0.6), a(-0.56, 0.022, 0.025, M.forearm, FO, FO, 0), a(-0.49, 0.028, 0.029, M.forearm, FO, FO, 0), a(-0.41, 0.037, 0.038, M.forearm, FO, FO, 0), a(-0.355, 0.038, 0.039, M.forearm, FO, AR, 0.1),
      a(-0.32, 0.033, 0.035, M.forearm, FO, AR, 0.32), a(-0.3, 0.032, 0.034, M.forearm, FO, AR, 0.5), a(-0.275, 0.033, 0.036, M.forearm, FO, AR, 0.72), a(-0.235, 0.038, 0.042, M.forearm, AR, AR, 0), a(-0.17, 0.042, 0.047, M.forearm, AR, AR, 0), a(-0.15, 0.043, 0.047, M.forearm, AR, AR, 0),
      a(-0.15, 0.049, 0.053, M.trim, AR, AR, 0), a(-0.128, 0.05, 0.054, M.trim, AR, AR, 0), a(-0.128, 0.05, 0.054, M.shirt, AR, AR, 0),
      a(-0.065, 0.056, 0.059, M.shirt, AR, AR, 0), a(-0.005, 0.059, 0.062, M.shirt, AR, C, 0.25), a(0.035, 0.05, 0.054, M.shirt, AR, C, 0.55), a(0.058, 0.03, 0.036, M.shirt, AR, C, 0.8), a(0.066, 0, 0, M.shirt, C, C, 0),
    ], ax, seg);
    const hy = BODY.shoulderY - BODY.upperArm - BODY.forearm;
    const h = (y: number, rx: number, rz: number, cz = -0.004): Ring => [hy + y, rx, rz, cz, M.hand, HA, HA, 0];
    skin(b, [h(-0.098, 0, 0, 0.004), h(-0.09, 0.006, 0.016, 0.003), h(-0.065, 0.01, 0.026, 0), h(-0.035, 0.014, 0.031), h(-0.005, 0.017, 0.027), h(0.025, 0.018, 0.023), h(0.035, 0, 0)], ax, Math.max(6, seg - 4), 0.75);
    blob(b, ax - side * 0.006, hy - 0.03, 0.026, 0.01, 0.027, 0.011, M.hand, HA, 6);
  }
  return b.data;
}

/** Head with face and hair. `style`: 0 short, 1 cropped, 2 full, 3 close shave, 4 shaved. */
export function buildHead(style: number, beard: boolean, mouthOpen: boolean, headset: boolean, detail: boolean): number[] {
  const b = new Builder(), H = B.head, cy = BODY.headY, seg = detail ? 20 : 10;
  const rings = (list: number[][], mat: number): Ring[] => list.map(([y, rx, rz, cz]) => [cy + y, rx, rz, cz + 0.004, mat, H, H, 0]);
  skin(b, rings([[-0.116, 0, 0, 0.03], [-0.11, 0.026, 0.026, 0.034], [-0.097, 0.044, 0.048, 0.025], [-0.08, 0.056, 0.067, 0.015], [-0.055, 0.064, 0.081, 0.007], [-0.03, 0.07, 0.088, 0.003], [-0.005, 0.0745, 0.0915, 0.001], [0.025, 0.077, 0.094, -0.002], [0.058, 0.076, 0.092, -0.006], [0.09, 0.063, 0.077, -0.008], [0.111, 0.04, 0.049, -0.008], [0.121, 0, 0, -0.008]], M.skin), 0, seg);
  const hairSlot = style === 3 ? M.stubble : M.hair;
  if (style === 0) skin(b, rings([[0.034, 0.0805, 0.083, -0.022], [0.062, 0.0815, 0.097, -0.007], [0.095, 0.068, 0.083, -0.009], [0.117, 0.042, 0.052, -0.008], [0.128, 0, 0, -0.008]], hairSlot), 0, seg);
  if (style === 1 || style === 3) skin(b, rings([[0.044, 0.0794, 0.09, -0.015], [0.065, 0.0788, 0.095, -0.008], [0.095, 0.0648, 0.0795, -0.009], [0.115, 0.0415, 0.0505, -0.009], [0.1245, 0, 0, -0.009]], hairSlot), 0, seg);
  if (style === 2) skin(b, rings([[0.038, 0.084, 0.09, -0.019], [0.066, 0.09, 0.108, -0.006], [0.104, 0.08, 0.097, -0.002], [0.135, 0.052, 0.065, 0.002], [0.148, 0, 0, 0.002]], hairSlot), 0, seg);
  if (style !== 4) skin(b, rings([[-0.064, 0, 0, -0.06], [-0.052, 0.046, 0.03, -0.055], [-0.018, 0.073, 0.052, -0.047], [0.034, 0.0805, 0.071, -0.031], [0.062, 0.0785, 0.062, -0.034]], hairSlot), 0, seg);
  for (const x of [-1, 1]) {
    blob(b, x * 0.0765, cy - 0.01, -0.004, 0.009, 0.027, 0.017, M.skin, H, 8, 0.9); // ears
    if (!detail) continue;
    blob(b, x * 0.029, cy + 0.005, 0.0885, 0.0165, 0.0105, 0.007, M.skin, H, 8, 0.8); // eye socket
    blob(b, x * 0.029, cy + 0.0045, 0.0935, 0.0108, 0.0052, 0.0034, M.white, H);
    blob(b, x * 0.0283, cy + 0.0045, 0.0965, 0.0046, 0.0047, 0.002, M.dark, H, 6);
    blob(b, x * 0.029, cy + 0.0125, 0.0935, 0.0145, 0.0035, 0.006, M.skin, H, 8, 0.93); // upper lid
    blob(b, x * 0.031, cy + 0.026, 0.0915, 0.019, 0.0038, 0.006, M.hair, H, 8, 0.85); // brow
  }
  if (detail) {
    skin(b, rings([[-0.043, 0, 0, 0.092], [-0.037, 0.0165, 0.012, 0.093], [-0.024, 0.0105, 0.0135, 0.092], [-0.002, 0.0068, 0.0085, 0.09], [0.018, 0.0055, 0.005, 0.087], [0.024, 0, 0, 0.086]], M.skin), 0, 10);
    if (mouthOpen) blob(b, 0, cy - 0.064, 0.087, 0.019, 0.013, 0.007, M.dark, H);
    else { blob(b, 0, cy - 0.0605, 0.088, 0.021, 0.0036, 0.006, M.lip, H); blob(b, 0, cy - 0.0675, 0.0865, 0.017, 0.004, 0.0055, M.lip, H, 8, 0.9); }
  }
  if (beard) skin(b, rings([[-0.118, 0, 0, 0.031], [-0.112, 0.029, 0.03, 0.034], [-0.097, 0.047, 0.051, 0.0255], [-0.08, 0.058, 0.069, 0.014], [-0.072, 0.0575, 0.065, 0.012]], M.stubble), 0, seg);
  if (headset) { blob(b, -0.085, cy - 0.01, -0.002, 0.011, 0.022, 0.019, M.dark, H); for (let i = 0; i < 5; i++) { const k = i / 4; blob(b, -0.08 + k * 0.055, cy - 0.03 - Math.sin(k * 2) * 0.034, 0.02 + k * 0.078, 0.005, 0.005, 0.011, M.dark, H, 5); } }
  return b.data;
}
