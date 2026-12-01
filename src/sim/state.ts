import type { Assistant, MatchSettings, MatchState, Mode, Player, Team } from './types';
import { rand, range } from './util';

const NAMES = ['Adler', 'Brandt', 'Costa', 'Dubois', 'Eze', 'Ferreira', 'Grant', 'Haddad', 'Ito', 'Jansen', 'Kovac', 'Larsen', 'Moreno', 'Nwosu', 'Okafor', 'Petrov', 'Quinn', 'Rossi', 'Sato', 'Tavares', 'Ueda', 'Vidal', 'Weber', 'Xu', 'Yildiz', 'Zeman', 'Bakker', 'Choi', 'Diaz', 'Eriksen', 'Fofana', 'Gallo', 'Horvat', 'Ibarra', 'Keita', 'Lund'];
// hu: -1 own goal line .. +1 opponents'; hv: touchline to touchline
const FORMATIONS: [Player['role'], number, number][][] = [
  [['GK', -0.95, 0], ['DF', -0.55, -0.7], ['DF', -0.62, -0.25], ['DF', -0.62, 0.25], ['DF', -0.55, 0.7], ['MF', -0.15, -0.65], ['MF', -0.24, -0.2], ['MF', -0.24, 0.2], ['MF', -0.15, 0.65], ['FW', 0.22, -0.18], ['FW', 0.22, 0.2]],
  [['GK', -0.95, 0], ['DF', -0.55, -0.72], ['DF', -0.64, -0.24], ['DF', -0.64, 0.24], ['DF', -0.55, 0.72], ['MF', -0.34, 0], ['MF', -0.14, -0.32], ['MF', -0.14, 0.32], ['FW', 0.18, -0.68], ['FW', 0.27, 0], ['FW', 0.18, 0.68]],
];
export const defaultSettings = (): MatchSettings => ({ halfMinutes: 5, environment: 'day', stadium: 0, home: 'Harbour City', away: 'Northgate Rovers', difficulty: 2, maxSubs: 5, autoSignals: true, var: false, competition: 'Friendly' });

export function createState(settings: MatchSettings, seed: number, mode: Mode): MatchState {
  const s = {
    mode, settings: { ...settings }, rng: seed | 0, t: 0, clock: 0, half: 1, phase: 'ready', score: [0, 0], players: [] as Player[],
    ball: { x: 0, y: 0.11, z: 0, vx: 0, vy: 0, vz: 0, owner: null, last: null, lastTeam: 0, noCtl: 0, ctlBlock: null },
    ref: { x: -6, z: 9, vx: 0, vz: 0, yaw: Math.atan2(6, -9), stamina: 1, distance: 0 },
    ars: [0, 1].map((i): Assistant => ({ id: i as 0 | 1, x: 0, z: i === 0 ? 35.2 : -35.2, vx: 0, yaw: i === 0 ? Math.PI : 0, flag: 'down', flagTeam: 0, flagAt: 0, zone: 0, pending: null, obs: [], message: '', messageAt: -99, acked: false, human: false })) as [Assistant, Assistant],
    restart: null, stopAt: 0, stopX: 0, stopZ: 0, outInfo: null, incidents: [], marks: [], log: [], signal: { name: 'none', t: 0, dur: 0, dx: 0, dz: 1, hold: false },
    selected: null, lost: 0, added: null, subsUsed: [0, 0], subRequest: null, offsideSnap: null, gkSince: -1, gkLimit: 5, protest: null,
    posSum: 0, posN: 0, obstructions: 0, ifkArm: null, nextId: 1, paused: false, scenario: null, advantage: null, varUsed: false, kickoffTeam: 0,
  } as MatchState;
  for (const team of [0, 1] as Team[]) {
    const form = FORMATIONS[(Math.abs(seed) + team) % 2];
    for (let i = 0; i < 18; i++) {
      const slot = i < 11 ? form[i] : form[[0, 2, 4, 6, 7, 9, 10][i - 11]];
      const a = () => range(s, 0.35, 0.95);
      const p: Player = {
        id: s.players.length, team, num: i + 1, name: NAMES[(team * 18 + i + (Math.abs(seed) % 7)) % NAMES.length], role: slot[0], hu: slot[1], hv: slot[2],
        attrs: { speed: a(), stamina: a(), aggression: range(s, 0.15, 1), discipline: range(s, 0.2, 1), technique: a(), awareness: a(), decisions: a(), strength: a() },
        skin: Math.floor(rand(s) * 5), hair: Math.floor(rand(s) * 4), height: range(s, 0.94, 1.07),
        x: 0, z: 0, vx: 0, vz: 0, yaw: 0, energy: 1, anim: 'move', animT: 0, animDur: 0, downFor: 0, cautions: 0, sentOff: false,
        onPitch: i < 11, offUntil: 0, frustration: 0, tackleCool: 0, tx: 0, tz: 0, say: '', sayT: 0,
      };
      p.x = p.hu * 52 * (team === 0 ? 1 : -1); p.z = p.hv * 30;
      s.players.push(p);
    }
  }
  return s;
}
