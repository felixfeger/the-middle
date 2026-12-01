import type { Volumes } from '../audio/audio';
import type { Quality } from '../gl/scene';
import { newCareer, type Career } from '../modes/career';

export const KEY_LABELS = {
  forward: 'Move forward', back: 'Move back', left: 'Move left', right: 'Move right', sprint: 'Sprint', camera: 'Change camera', interact: 'Interact / talk', context: 'Context action (whistle)', follow: 'Watch the ball (hold)', select: 'Cycle nearby players',
  shortWhistle: 'Short whistle', longWhistle: 'Long whistle', endPeriod: 'End half / match', stop: 'Stop play', playOn: 'Play on', advantage: 'Advantage', dfk: 'Direct free kick', ifk: 'Indirect free kick', penalty: 'Penalty', offside: 'Offside', goalkick: 'Goal kick', corner: 'Corner kick', throw: 'Throw-in', goal: 'Award goal', drop: 'Dropped ball', placeBall: 'Place free kick where you stand',
  yellow: 'Yellow card', red: 'Red card', secondYellow: 'Second yellow', askAR1: 'Talk to AR1', askAR2: 'Talk to AR2', ackAR: 'Acknowledge flag', watch: 'Check watch', restart: 'Restart play', sub: 'Authorise substitution', addedTime: 'Signal added time', var: 'VAR review', countdown: '5-second countdown',
} as const;
export type Action = keyof typeof KEY_LABELS;
export const DEFAULT_KEYS: Record<Action, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', sprint: 'ShiftLeft', camera: 'KeyC', interact: 'KeyE', context: 'Space', follow: 'KeyQ', select: 'Tab',
  shortWhistle: 'KeyZ', longWhistle: 'KeyX', endPeriod: 'KeyH', stop: 'Backspace', playOn: 'KeyB', advantage: 'KeyV', dfk: 'KeyJ', ifk: 'KeyN', penalty: 'KeyP', offside: 'KeyM', goalkick: 'KeyG', corner: 'KeyK', throw: 'KeyT', goal: 'KeyO', drop: 'KeyL', placeBall: 'Digit6',
  yellow: 'KeyY', red: 'KeyU', secondYellow: 'KeyI', askAR1: 'Digit7', askAR2: 'Digit8', ackAR: 'KeyF', watch: 'KeyR', restart: 'Enter', sub: 'Digit9', addedTime: 'Digit0', var: 'Period', countdown: 'Comma',
};
export const keyName = (c: string) => c.replace(/^Key|^Digit/, '').replace('ShiftLeft', 'Shift').replace('Period', '.').replace('Comma', ',');
export interface Settings { keys: Record<Action, string>; volumes: Volumes; quality: Quality; sensitivity: number; flagAlert: boolean }
const defaults: Settings = { keys: DEFAULT_KEYS, volumes: { master: 0.8, whistle: 0.8, crowd: 0.6, effects: 0.8, voice: 0.6 }, quality: 'high', sensitivity: 1, flagAlert: true };
function read<T>(k: string, d: T): T { try { const v = localStorage.getItem(`refsim.${k}`); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }
export function write(k: string, v: unknown) { try { localStorage.setItem(`refsim.${k}`, JSON.stringify(v)); } catch { /* storage unavailable */ } }
export const loadSettings = (): Settings => { const s = read<Partial<Settings>>('settings', {}); return { ...defaults, ...s, keys: { ...DEFAULT_KEYS, ...s.keys }, volumes: { ...defaults.volumes, ...s.volumes } }; };
export const loadCareer = () => read<Career>('career', newCareer());
export const loadLessons = () => read<number[]>('lessons', []);
