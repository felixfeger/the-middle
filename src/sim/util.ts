import type { MatchState, Player, Team } from './types';
import { PITCH } from './laws';
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const hyp = (x: number, z: number) => Math.hypot(x, z);
export const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Yaw convention: 0 faces +z, positive turns toward +x. */
export const yawTo = (dx: number, dz: number) => Math.atan2(dx, dz);
export function rand(s: MatchState): number { // mulberry32, state stored in the save
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const range = (s: MatchState, a: number, b: number) => a + (b - a) * rand(s);
export const gauss = (s: MatchState) => (rand(s) + rand(s) + rand(s) - 1.5) * 2;
/** Direction (+1/-1 on x) a team attacks in the current half. */
export const attackDir = (s: MatchState, team: Team) => ((team === 0) === (s.half === 1) ? 1 : -1);
export const other = (t: Team) => (1 - t) as Team;
export const active = (s: MatchState) => s.players.filter((p) => p.onPitch && !p.sentOff);
export const squad = (s: MatchState, t: Team) => s.players.filter((p) => p.team === t && p.onPitch && !p.sentOff);
export const keeper = (s: MatchState, t: Team) => squad(s, t).find((p) => p.role === 'GK') ?? squad(s, t)[0];
/** True if the point is inside the penalty area defended by `team`. */
export const inAreaOf = (s: MatchState, team: Team, x: number, z: number) => {
  const own = -attackDir(s, team) * PITCH.HL;
  return Math.abs(x - own) <= PITCH.PA_D && Math.abs(x) <= PITCH.HL && Math.abs(z) <= PITCH.PA_W;
};
export const label = (p: Player) => `#${p.num} ${p.name}`;
export const clockText = (c: number) => `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(Math.floor(c % 60)).padStart(2, '0')}`;
/** How well an observer at (ox,oz) facing `yaw` can see a spot: distance, angle and bodies in the way. */
export function viewOf(s: MatchState, ox: number, oz: number, yaw: number, x: number, z: number, ignore: (number | null)[]) {
  const dx = x - ox, dz = z - oz, d = Math.hypot(dx, dz) || 0.001;
  const angle = Math.abs(wrap(yawTo(dx, dz) - yaw));
  let blockers = 0;
  for (const p of active(s)) {
    if (ignore.includes(p.id)) continue;
    const t = ((p.x - ox) * dx + (p.z - oz) * dz) / (d * d);
    if (t > 0.08 && t < 0.92 && Math.hypot(p.x - ox - dx * t, p.z - oz - dz * t) < 0.5) blockers++;
  }
  const ds = d < 18 ? 1 : clamp(1 - (d - 18) / 32, 0.1, 1);
  const as = angle < 0.75 ? 1 : angle < 1.5 ? 1 - (angle - 0.75) * 0.9 : 0.05;
  return { dist: d, angle, blockers, score: ds * as * Math.pow(0.65, blockers) };
}
