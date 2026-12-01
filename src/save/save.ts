// SaveManager: versioned, validated, checksummed JSON saves plus IndexedDB autosave.
import type { MatchState } from '../sim/types';
import type { Career } from '../modes/career';

export const SAVE_VERSION = 1;
export interface SaveFile { format: 'refsim-save'; version: number; savedAt: string; checksum: string; state: MatchState; career: Career | null }
const hash = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16); };
/** Upgraders from version n to n+1 go here when the format changes. */
const MIGRATIONS: Record<number, (f: SaveFile) => SaveFile> = {};

export function serialise(state: MatchState, career: Career | null): string {
  const body = JSON.stringify({ state, career });
  return JSON.stringify({ format: 'refsim-save', version: SAVE_VERSION, savedAt: new Date().toISOString(), checksum: hash(body), state, career });
}
export function parseSave(text: string): SaveFile {
  if (text.length > 8_000_000) throw new Error('That file is too large to be a save game.');
  let f: SaveFile;
  try { f = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  if (!f || f.format !== 'refsim-save') throw new Error('That file is not a Referee Simulator save.');
  if (!Number.isInteger(f.version) || f.version < 1) throw new Error('The save has no valid version number.');
  if (f.version > SAVE_VERSION) throw new Error(`This save was made by a newer version (format ${f.version}). Update the game to load it.`);
  if (hash(JSON.stringify({ state: f.state, career: f.career })) !== f.checksum) throw new Error('The save is damaged or was edited: checksum mismatch.');
  while (f.version < SAVE_VERSION) f = MIGRATIONS[f.version](f);
  validate(f.state);
  return f;
}
function validate(s: MatchState) {
  const bad = (what: string): never => { throw new Error(`The save is invalid: ${what}.`); };
  const num = (v: unknown, what: string) => { if (typeof v !== 'number' || !Number.isFinite(v)) bad(what); };
  if (!s || typeof s !== 'object') bad('missing match state');
  if (!['match', 'career', 'scenario', 'ar'].includes(s.mode)) bad('unknown game mode');
  if (!['ready', 'live', 'out', 'stopped', 'restart', 'halftime', 'fulltime'].includes(s.phase)) bad('unknown match phase');
  if (!Array.isArray(s.players) || s.players.length !== 36) bad('player list');
  s.players.forEach((p, i) => { if (p.id !== i) bad('player order'); num(p.x, 'player position'); num(p.z, 'player position'); });
  for (const k of ['t', 'clock', 'rng'] as const) num(s[k], k);
  num(s.ball?.x, 'ball'); num(s.ref?.x, 'referee');
  if (!Array.isArray(s.ars) || s.ars.length !== 2) bad('assistant referees');
  for (const k of ['incidents', 'marks', 'log'] as const) if (!Array.isArray(s[k])) bad(k);
  if (!Array.isArray(s.score) || s.score.length !== 2 || !s.settings) bad('score or settings');
  if (s.restart && !s.players[s.restart.taker]) bad('restart taker');
}
const db = () => new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open('refsim', 1); q.onupgradeneeded = () => q.result.createObjectStore('saves'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
export async function putSave(slot: 'auto' | 'manual', text: string) { const d = await db(); await new Promise<void>((res, rej) => { const t = d.transaction('saves', 'readwrite'); t.objectStore('saves').put(text, slot); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); d.close(); }
export async function getSave(slot: 'auto' | 'manual'): Promise<string | null> { const d = await db(); const v = await new Promise<string | null>((res, rej) => { const q = d.transaction('saves').objectStore('saves').get(slot); q.onsuccess = () => res((q.result as string) ?? null); q.onerror = () => rej(q.error); }); d.close(); return v; }
export function download(name: string, text: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
