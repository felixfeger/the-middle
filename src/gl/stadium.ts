import { Builder, type Env, type Mesh, type Renderer, type RGB } from './renderer';
import { PITCH } from '../sim/laws';

export const ENVIRONMENTS: Record<string, Env> = {
  day: { sky: [0.62, 0.76, 0.9], sun: [0.64, 0.6, 0.52], sunDir: [0.42, 0.82, 0.38], ambient: [0.66, 0.69, 0.74], fog: 0.0006, flood: 0, shadow: 0.34, wet: 0 },
  evening: { sky: [0.78, 0.5, 0.38], sun: [0.85, 0.52, 0.28], sunDir: [0.74, 0.42, 0.52], ambient: [0.42, 0.4, 0.5], fog: 0.0012, flood: 0.18, shadow: 0.3, wet: 0 },
  night: { sky: [0.03, 0.045, 0.09], sun: [0.18, 0.2, 0.26], sunDir: [0.35, 0.85, 0.38], ambient: [0.34, 0.36, 0.42], fog: 0.001, flood: 0.62, shadow: 0.2, wet: 0 },
  rain: { sky: [0.33, 0.37, 0.43], sun: [0.2, 0.22, 0.25], sunDir: [0.3, 0.9, 0.3], ambient: [0.55, 0.58, 0.63], fog: 0.0065, flood: 0.2, shadow: 0.14, wet: 1 },
  overcast: { sky: [0.66, 0.69, 0.73], sun: [0.18, 0.18, 0.18], sunDir: [0.3, 0.9, 0.3], ambient: [0.72, 0.74, 0.77], fog: 0.0025, flood: 0, shadow: 0.14, wet: 0 },
};
export const SKIES: Record<string, string> = {
  day: 'linear-gradient(#4f86c6,#a9c8e8 42%,#dbe7ef 60%)', evening: 'linear-gradient(#2d3566,#b8667a 36%,#f3a35c 55%)', night: 'linear-gradient(#01030a,#0a1428 45%,#1b2a45 60%)',
  rain: 'linear-gradient(#3d444d,#6b747f 45%,#848d97 60%)', overcast: 'linear-gradient(#8d99a6,#b9c1c9 45%,#d3d8dc 60%)',
};
export const STADIUMS = ['Meridian Bowl', 'Foundry Park (two tiers)', 'Riverside Ground (compact)'];

function pitchTexture(high: boolean): HTMLCanvasElement {
  const W = 117, H = 80, k = high ? 28 : 16;
  const c = document.createElement('canvas'); c.width = high ? 3276 : 1872; c.height = Math.round(H * k);
  const g = c.getContext('2d')!; const X = (x: number) => ((x + W / 2) / W) * c.width, Y = (z: number) => ((z + H / 2) / H) * c.height, sx = c.width / W, sy = c.height / H;
  g.fillStyle = '#2f6b2c'; g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 18; i++) { g.fillStyle = i % 2 ? '#35792f' : '#3f8a37'; g.fillRect(X(-52.5 + (i * 105) / 18), Y(-34), (105 / 18) * sx + 1, 68 * sy); }
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < (high ? 90000 : 30000); i++) { g.strokeStyle = r() < 0.5 ? 'rgba(15,50,10,.16)' : 'rgba(170,220,110,.10)'; const x = r() * c.width, y = r() * c.height; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r() * 3 - 1.5, y - 2 - r() * 5); g.stroke(); }
  for (const e of [-1, 1]) { const gr = g.createRadialGradient(X(e * 50), Y(0), 5, X(e * 50), Y(0), 7 * sx); gr.addColorStop(0, 'rgba(120,100,60,.35)'); gr.addColorStop(1, 'rgba(120,100,60,0)'); g.fillStyle = gr; g.fillRect(X(e * 50) - 8 * sx, Y(-8), 16 * sx, 16 * sy); }
  g.strokeStyle = '#eef3ea'; g.fillStyle = '#eef3ea'; g.lineWidth = 0.13 * sx;
  const rect = (x0: number, z0: number, x1: number, z1: number) => g.strokeRect(X(x0), Y(z0), (x1 - x0) * sx, (z1 - z0) * sy);
  const arc = (x: number, z: number, rad: number, a0: number, a1: number) => { g.beginPath(); g.ellipse(X(x), Y(z), rad * sx, rad * sy, 0, a0, a1); g.stroke(); };
  const dot = (x: number, z: number) => { g.beginPath(); g.arc(X(x), Y(z), 0.16 * sx, 0, 7); g.fill(); };
  rect(-52.5, -34, 52.5, 34); g.beginPath(); g.moveTo(X(0), Y(-34)); g.lineTo(X(0), Y(34)); g.stroke(); arc(0, 0, PITCH.R, 0, Math.PI * 2); dot(0, 0);
  for (const e of [-1, 1]) {
    rect(Math.min(e * 52.5, e * 36), -PITCH.PA_W, Math.max(e * 52.5, e * 36), PITCH.PA_W); rect(Math.min(e * 52.5, e * 47), -PITCH.GA_W, Math.max(e * 52.5, e * 47), PITCH.GA_W); dot(e * 41.5, 0);
    const a = Math.acos(5.5 / 9.15); arc(e * 41.5, 0, 9.15, e > 0 ? Math.PI - a : -a, e > 0 ? Math.PI + a : a);
    for (const f of [-1, 1]) arc(e * 52.5, f * 34, 1, Math.atan2(-f, 0) - (e * f > 0 ? Math.PI / 2 : 0), Math.atan2(-f, 0) + (e * f > 0 ? 0 : Math.PI / 2));
  }
  return c;
}
function adTexture(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 64; const g = c.getContext('2d')!;
  const ads: [string, string, string][] = [['VOLTA ENERGY', '#0b3d91', '#ffd400'], ['KESTREL AIR', '#b00020', '#ffffff'], ['FAIR PLAY', '#ffffff', '#0a5c36'], ['NIMBUS BANK', '#111111', '#4de1ff'], ['RESPECT THE REFEREE', '#ffd400', '#111111']];
  ads.forEach(([t, bg, fg], i) => { const w = 2048 / ads.length; g.fillStyle = bg; g.fillRect(i * w, 0, w, 64); g.fillStyle = fg; g.font = 'bold 32px sans-serif'; g.textAlign = 'center'; g.fillText(t, i * w + w / 2, 43, w - 20); });
  return c;
}

export interface Stadium { draw(r: Renderer, envName: string): void }
export function buildStadium(r: Renderer, design: number, high: boolean, density: number): Stadium {
  const pitchTex = r.texture(pitchTexture(high)), adTex = r.texture(adTexture());
  const ground = new Builder(); ground.quad([-58.5, 0, 40], [58.5, 0, 40], [58.5, 0, -40], [-58.5, 0, -40], [1, 1, 1], 0, [0, 0, 1, 1]);
  const outer = new Builder(); outer.quad([-160, -0.03, 130], [160, -0.03, 130], [160, -0.03, -130], [-160, -0.03, -130], [0.24, 0.26, 0.27]);
  const solid = new Builder(), crowd = new Builder(), ads = new Builder(), lamps = new Builder(), net = new Builder();
  let seed = 11 + design; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const palette: RGB[] = [[0.8, 0.15, 0.15], [0.12, 0.3, 0.75], [0.9, 0.9, 0.9], [0.12, 0.12, 0.14], [0.95, 0.75, 0.1], [0.2, 0.55, 0.3], [0.5, 0.5, 0.55]];
  const seatCol: RGB = design === 0 ? [0.1, 0.22, 0.45] : design === 1 ? [0.45, 0.09, 0.1] : [0.12, 0.35, 0.2];
  /** A stand along one side. `place` maps (along, depth, height) to world coordinates. */
  const stand = (len: number, offset: number, rows: number, base: number, back: number, place: (a: number, d: number, h: number) => number[], roof: boolean) => {
    for (let row = 0; row < rows; row++) {
      const d0 = offset + back + row * 0.95, d1 = d0 + 0.95, h = base + row * 0.55;
      solid.quad(place(-len / 2, d0, h), place(len / 2, d0, h), place(len / 2, d1, h), place(-len / 2, d1, h), [0.5, 0.52, 0.54]);
      solid.quad(place(-len / 2, d0, h - 0.55), place(len / 2, d0, h - 0.55), place(len / 2, d0, h), place(-len / 2, d0, h), seatCol);
      for (let a = -len / 2 + 0.5; a < len / 2 - 0.4; a += 0.75) {
        if (Math.abs((a % 13)) < 0.8 || rnd() > density) continue;
        const base = rnd() < 0.35 ? palette[0] : palette[Math.floor(rnd() * palette.length)], shade = 0.38 + rnd() * 0.4, col = base.map((v) => v * shade + 0.07) as RGB, ph = 0.1 + rnd() * 6, d = d0 + 0.5;
        const q = (w: number, y0: number, y1: number, c: RGB) => crowd.quad(place(a - w, d, h + y0), place(a + w, d, h + y0), place(a + w, d, h + y1), place(a - w, d, h + y1), c, ph);
        q(0.26, 0.05, 0.72, col); q(0.13, 0.72, 0.99, rnd() < 0.5 ? [0.82, 0.6, 0.45] : [0.45, 0.3, 0.2]);
      }
    }
    const top = base + rows * 0.55, far = offset + back + rows * 0.95;
    solid.quad(place(-len / 2, far, 0), place(len / 2, far, 0), place(len / 2, far, top + 1), place(-len / 2, far, top + 1), [0.34, 0.37, 0.42]);
    if (roof) { solid.quad(place(-len / 2, far - rows * 0.7, top + 5), place(len / 2, far - rows * 0.7, top + 5), place(len / 2, far + 1, top + 6), place(-len / 2, far + 1, top + 6), [0.62, 0.65, 0.7]); for (let a = -len / 2; a <= len / 2; a += len / 6) { const p = place(a, far, top); solid.box(p[0], top / 2 + 3, p[2], 0.4, top + 6, 0.4, [0.7, 0.72, 0.76]); } }
  };
  const rows = design === 2 ? 8 : design === 1 ? 12 : 17;
  // sides facing inward; winding is chosen so normals face the pitch
  const sides: [number, number, (a: number, d: number, h: number) => number[]][] = [
    [design === 2 ? 80 : 118, 40, (a, d, h) => [a, h, -d]], [design === 2 ? 80 : 118, 40, (a, d, h) => [-a, h, d]],
    [design === 2 ? 46 : 80, 60, (a, d, h) => [d, h, a]], [design === 2 ? 46 : 80, 60, (a, d, h) => [-d, h, -a]],
  ];
  sides.forEach(([len, off, place], i) => {
    stand(len, off, rows, 1.2, 1.5, place, design !== 2 || i === 0);
    if (design === 1) stand(len, off + rows * 0.95 - 2, 9, 1.2 + rows * 0.55 + 3.2, 2, place, true);
    // perimeter boards
    const al = i < 2 ? 100 : 56, d = i < 2 ? 38.2 : 57.4;
    for (let a = -al / 2; a < al / 2; a += 20) { if (i >= 2 && Math.abs(a + 10) < 6) continue; const w = Math.min(20, al / 2 - a); ads.quad(place(a, d, 0.02), place(a + w, d, 0.02), place(a + w, d, 0.95), place(a, d, 0.95), [1, 1, 1], 0, [0, 0, w / 20, 1]); }
  });
  if (design === 0) for (const x of [-1, 1]) for (const z of [-1, 1]) for (let k = 0; k < 8; k++) { const px = x * (61 + k * 1.6), pz = z * (41 + (7 - k) * 1.6); solid.box(px, 3, pz, 2.4, 6, 2.4, [0.3, 0.33, 0.38]); }
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const px = x * 70, pz = z * 50, h = design === 1 ? 38 : 30;
    solid.box(px, h / 2, pz, 0.7, h, 0.7, [0.55, 0.57, 0.6]); solid.box(px, h, pz, 5, 2.8, 0.8, [0.3, 0.3, 0.32]);
    for (let i = -2; i <= 2; i++) for (let j = 0; j < 2; j++) lamps.box(px + i * 0.95 - x * 0.5, h - 0.6 + j * 1.2, pz - z * 0.6, 0.65, 0.8, 0.5, [1, 0.98, 0.9]);
  }
  // technical areas, dug-outs and goals
  for (const x of [-12, 12]) { solid.box(x, 1.45, 37.6, 7, 0.12, 1.4, [0.8, 0.85, 0.9]); solid.box(x, 0.45, 37.9, 6.4, 0.5, 0.5, [0.1, 0.1, 0.15]); }
  const W = PITCH.GOAL_W, H = PITCH.GOAL_H;
  for (const e of [-1, 1]) {
    const gx = e * PITCH.HL, bx = gx + e * 2;
    for (const z of [-W, W]) solid.box(gx, H / 2, z, 0.12, H, 0.12, [1, 1, 1]);
    solid.box(gx, H, 0, 0.12, 0.12, W * 2 + 0.12, [1, 1, 1]);
    const line = (a: number[], b: number[]) => { net.vert(a, [0, 1, 0], [0.9, 0.92, 0.95]); net.vert(b, [0, 1, 0], [0.9, 0.92, 0.95]); };
    for (let z = -W; z <= W + 0.01; z += 0.305) { line([gx, H, z], [bx, H * 0.75, z]); line([bx, H * 0.75, z], [bx + e * 0.2, 0, z]); }
    for (let y = 0; y <= H * 0.75 + 0.01; y += 0.305) { line([bx, y, -W], [bx, y, W]); for (const z of [-W, W]) line([gx, y * 1.33, z], [bx, y, z]); }
    for (let t = 0; t <= 1; t += 0.2) { line([gx + e * 2 * t, H - H * 0.25 * t, -W], [gx + e * 2 * t, H - H * 0.25 * t, W]); for (const z of [-W, W]) line([gx + e * 2 * t, 0, z], [gx + e * 2 * t, H - H * 0.25 * t, z]); }
    for (const z of [-34, 34]) { solid.box(gx, 0.75, z, 0.05, 1.5, 0.05, [0.95, 0.95, 0.95]); solid.box(gx - e * 0.2, 1.34, z, 0.4, 0.28, 0.03, [0.95, 0.8, 0.05]); }
  }
  const m: Record<string, Mesh> = { ground: r.mesh(ground.data), outer: r.mesh(outer.data), solid: r.mesh(solid.data), crowd: r.mesh(crowd.data), ads: r.mesh(ads.data), lamps: r.mesh(lamps.data), net: r.mesh(net.data, true) };
  return {
    draw(re, envName) {
      const wet = ENVIRONMENTS[envName].wet;
      re.draw(m.outer); re.draw(m.ground, undefined, wet ? [0.8, 0.85, 0.85] : [1, 1, 1], { tex: pitchTex, wet });
      re.gl.disable(re.gl.CULL_FACE); re.draw(m.solid); re.draw(m.crowd); re.draw(m.ads, undefined, [1, 1, 1], { tex: adTex, emit: 0.35 });
      re.draw(m.lamps, undefined, [1, 1, 1], { emit: envName === 'night' || envName === 'evening' ? 1 : 0.2 }); re.draw(m.net, undefined, [1, 1, 1], { alpha: 0.55, emit: 0.4 });
    },
  };
}
