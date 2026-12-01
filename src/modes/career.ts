import type { MatchSettings, MatchState } from '../sim/types';
import { defaultSettings } from '../sim/state';
import type { Report } from '../sim/evaluate';

export const LEVELS: { name: string; need: number; half: number; difficulty: number; env: MatchSettings['environment']; stadium: number; var: boolean }[] = [
  { name: 'Beginner referee', need: 55, half: 3, difficulty: 1, env: 'day', stadium: 2, var: false },
  { name: 'Youth football', need: 60, half: 3, difficulty: 1, env: 'overcast', stadium: 2, var: false },
  { name: 'Amateur football', need: 65, half: 4, difficulty: 2, env: 'day', stadium: 2, var: false },
  { name: 'Regional competitions', need: 70, half: 5, difficulty: 2, env: 'evening', stadium: 0, var: false },
  { name: 'Semi-professional', need: 75, half: 5, difficulty: 3, env: 'rain', stadium: 0, var: false },
  { name: 'Professional', need: 80, half: 7, difficulty: 3, env: 'night', stadium: 0, var: true },
  { name: 'Elite level', need: 85, half: 10, difficulty: 4, env: 'night', stadium: 1, var: true },
];
export interface CareerRecord { level: number; overall: number; foul: number; positioning: number; communication: number; km: number }
export interface Career { level: number; fitness: number; history: CareerRecord[] }
export const newCareer = (): Career => ({ level: 0, fitness: 50, history: [] });
const CLUBS = ['Harbour City', 'Northgate Rovers', 'Eastfield Athletic', 'Sutton Vale', 'Redmoor United', 'Lakeside Albion', 'Ironworks FC', 'Kingsbridge Town'];
export function careerSettings(c: Career, base: MatchSettings = defaultSettings()): MatchSettings {
  const l = LEVELS[c.level], n = c.history.length;
  return { ...base, halfMinutes: l.half, difficulty: l.difficulty, environment: l.env, stadium: l.stadium, var: l.var, home: CLUBS[n % 8], away: CLUBS[(n + 3) % 8], competition: l.name };
}
/** Promotion needs three matches at a level averaging the target, with no single poor outlier. */
export function recordMatch(c: Career, r: Report, s: MatchState): { career: Career; message: string } {
  const get = (k: string) => r.categories.find((x) => x.cat === k)?.score ?? r.overall ?? 0;
  const rec: CareerRecord = { level: c.level, overall: r.overall ?? 0, foul: get('foul'), positioning: get('positioning'), communication: get('communication'), km: s.ref.distance / 1000 };
  const history = [...c.history, rec], fitness = Math.max(10, Math.min(100, c.fitness + (rec.km > 0.8 ? 4 : -3)));
  const here = history.filter((h) => h.level === c.level).slice(-3), l = LEVELS[c.level];
  const avg = here.reduce((t, h) => t + h.overall, 0) / here.length;
  const consistent = here.every((h) => h.overall >= l.need - 12);
  if (here.length >= 3 && avg >= l.need && consistent && fitness >= 40 + c.level * 4 && c.level < LEVELS.length - 1) return { career: { level: c.level + 1, fitness, history }, message: `Promoted to ${LEVELS[c.level + 1].name}!` };
  return { career: { level: c.level, fitness, history }, message: here.length < 3 ? `${3 - here.length} more assessed match(es) at this level before review.` : `Review: average ${Math.round(avg)} (need ${l.need}), fitness ${fitness}.` };
}
