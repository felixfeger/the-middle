export type M4 = Float32Array;
export const identity = (): M4 => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };
export function mul(a: M4, b: M4): M4 { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; }
export function translate(m: M4, x: number, y: number, z: number): M4 { const o = m.slice(); for (let r = 0; r < 4; r++) o[12 + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]; return o; }
export function scale(m: M4, x: number, y: number, z: number): M4 { const o = m.slice(); for (let r = 0; r < 4; r++) { o[r] *= x; o[4 + r] *= y; o[8 + r] *= z; } return o; }
function rot(m: M4, i: number, j: number, a: number): M4 { const o = m.slice(), c = Math.cos(a), s = Math.sin(a); for (let r = 0; r < 4; r++) { o[i * 4 + r] = m[i * 4 + r] * c + m[j * 4 + r] * s; o[j * 4 + r] = m[j * 4 + r] * c - m[i * 4 + r] * s; } return o; }
export const rx = (m: M4, a: number) => (a ? rot(m, 1, 2, a) : m);
export const ry = (m: M4, a: number) => (a ? rot(m, 2, 0, a) : m);
export const rz = (m: M4, a: number) => (a ? rot(m, 0, 1, a) : m);
export function perspective(fov: number, aspect: number, near: number, far: number): M4 { const m = new Float32Array(16), f = 1 / Math.tan(fov / 2); m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far); return m; }
export function lookAt(e: number[], t: number[]): M4 {
  let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2]; let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = zz, xz = -zx; l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;
  const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
  return new Float32Array([xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
}
