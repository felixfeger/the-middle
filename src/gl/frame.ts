// Render snapshot. The renderer only sees Frames, so live play and replays share one path.
import type { MatchState, SignalName, Anim, FlagName } from '../sim/types';
import { attackDir } from '../sim/util';
export interface Figure {
  id: number; x: number; z: number; yaw: number; vx: number; vz: number; anim: Anim; t: number; dur: number; kit: number[][]; skin: number; hair: number; h: number; num: number;
  role: 'player' | 'ref' | 'ar'; sig?: { name: SignalName; t: number; dx: number; dz: number }; flag?: { name: FlagName; t: number; zone: number; dir: number }; injured?: boolean;
}
export interface Frame { t: number; ball: number[]; figs: Figure[]; selected: number | null }
export const KITS: number[][][] = [
  [[0.78, 0.08, 0.1], [0.95, 0.95, 0.95], [0.78, 0.08, 0.1]], [[0.08, 0.24, 0.72], [0.06, 0.1, 0.3], [0.08, 0.24, 0.72]],
  [[0.1, 0.62, 0.35], [0.05, 0.25, 0.15], [0.1, 0.62, 0.35]], [[0.95, 0.5, 0.05], [0.12, 0.12, 0.12], [0.95, 0.5, 0.05]],
];
const REF_KIT = [[0.96, 0.9, 0.05], [0.04, 0.04, 0.05], [0.04, 0.04, 0.05]];
export function frameOf(s: MatchState): Frame {
  const figs: Figure[] = [];
  for (const p of s.players) {
    if (!p.onPitch && !(p.sentOff && p.animT < p.animDur)) continue;
    figs.push({ id: p.id, x: p.x, z: p.z, yaw: p.yaw, vx: p.vx, vz: p.vz, anim: p.anim, t: p.animT, dur: p.animDur, kit: KITS[p.role === 'GK' ? 2 + p.team : p.team], skin: p.skin, hair: p.hair, h: p.height, num: p.num, role: 'player' });
  }
  const r = s.ref;
  figs.push({ id: 100, x: r.x, z: r.z, yaw: r.yaw, vx: r.vx, vz: r.vz, anim: 'move', t: 0, dur: 0, kit: REF_KIT, skin: 1, hair: 1, h: 1.01, num: 0, role: 'ref', sig: s.signal.name === 'none' ? undefined : { name: s.signal.name, t: s.signal.t, dx: s.signal.dx, dz: s.signal.dz } });
  for (const a of s.ars) figs.push({ id: 101 + a.id, x: a.x, z: a.z, yaw: a.yaw, vx: a.vx, vz: 0, anim: 'move', t: 0, dur: 0, kit: REF_KIT, skin: a.id * 2, hair: a.id, h: 0.99, num: 0, role: 'ar', flag: { name: a.flag, t: s.t - a.flagAt, zone: a.zone, dir: attackDir(s, a.flagTeam) } });
  return { t: s.t, ball: [s.ball.x, s.ball.y, s.ball.z], figs, selected: s.selected };
}
