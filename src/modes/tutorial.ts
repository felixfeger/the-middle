import type { MatchEngine } from '../sim/engine';
import type { SignalName } from '../sim/types';
import { buildReport } from '../sim/evaluate';
import { viewOf, dist } from '../sim/util';

export interface Probe { cameras: Set<string>; zoomed: boolean; looked: number; commands: Set<string>; signals: Set<SignalName>; hold: number; marker: number }
export const newProbe = (): Probe => ({ cameras: new Set(), zoomed: false, looked: 0, commands: new Set(), signals: new Set(), hold: 0, marker: 0 });
export interface Lesson { title: string; drill: string; variant: number; text: string; law: string; manual?: boolean; markers?: [number, number][]; check?: (e: MatchEngine, p: Probe, dt: number) => { text: string; done: boolean } }
/** The decisions that went wrong; positioning is advice and does not fail a lesson. */
export const mistakes = (e: MatchEngine) => e.s.marks.filter((m) => m.cat !== 'positioning' && m.weight >= 1 && m.score < 0.5);
const drillPass = (e: MatchEngine) => e.s.scenario!.done && !mistakes(e).length && (buildReport(e.s).overall ?? 0) >= 50;

export const LESSONS: Lesson[] = [
  { title: 'Referee movement', drill: 'free', variant: 0, markers: [[-4, 14], [6, 18], [16, 14]], text: 'Move with W A S D and hold Shift to sprint. Run through the three yellow rings on the pitch.', law: 'The referee should stay close enough to judge play without interfering with it.',
    check: (e, p) => { const m = LESSONS[0].markers![p.marker]; if (m && dist(e.s.ref, { x: m[0], z: m[1] }) < 1.5) p.marker++; return { text: `Rings reached ${p.marker}/3`, done: p.marker >= 3 }; } },
  { title: 'Camera controls', drill: 'free', variant: 0, text: 'Drag with the mouse (or click “Mouse look”) to look around. Press C through all three views, and scroll to zoom. Hold Q to watch the ball.', law: 'Your gaze is what you judge with: incidents behind you are easy to miss.',
    check: (_, p) => ({ text: `Views ${p.cameras.size}/3 · zoom ${p.zoomed ? '✔' : '–'} · look ${p.looked > 1.5 ? '✔' : '–'}`, done: p.cameras.size >= 3 && p.zoomed && p.looked > 1.5 }) },
  { title: 'Positioning', drill: 'free', variant: 0, text: 'Take up a position 8–18 m from the player with the ball, facing him with a clear line of sight. Hold it for 4 seconds.', law: 'Best practice (Practical Guidelines): stay side-on to play and keep the ball and your assistant in view.',
    check: (e, p, dt) => { const b = e.s.ball, r = e.s.ref, v = viewOf(e.s, r.x, r.z, r.yaw, b.x, b.z, [b.owner]); const ok = v.dist >= 8 && v.dist <= 18 && v.angle < 0.6 && !v.blockers; p.hold = ok ? p.hold + dt : 0; return { text: `${Math.round(v.dist)} m · ${v.angle < 0.6 ? 'facing' : 'not facing'} · ${v.blockers ? 'blocked' : 'clear'} · held ${p.hold.toFixed(1)}/4 s`, done: p.hold >= 4 }; } },
  { title: 'Whistle mechanics', drill: 'free', variant: 0, text: 'Blow a short blast (Z or Space), then a long blast (X). Short is for routine stoppages; long and strong signals something serious.', law: 'Law 5 and the practical guidelines: the whistle is needed to start play, for penalties and after cards, injuries and substitutions.',
    check: (_, p) => ({ text: `Short ${p.commands.has('shortWhistle') ? '✔' : '–'} · long ${p.commands.has('longWhistle') ? '✔' : '–'}`, done: p.commands.has('shortWhistle') && p.commands.has('longWhistle') }) },
  { title: 'Recognising fouls', drill: 'foul', variant: 0, text: 'Watch the challenge. If it is an offence: whistle (Space), award the restart (J direct free kick), then choose the team (1 or 2). Finally whistle again to restart.', law: 'Law 12: careless, reckless or excessive challenges are direct free kick offences.' },
  { title: 'Determining restarts', drill: 'restart', variant: 0, text: 'Watch closely: was there contact? Dangerous play without contact is an indirect free kick (N).', law: 'Law 12 / 13: indirect free kick, signalled with a raised arm.' },
  { title: 'Applying advantage', drill: 'advantage', variant: 0, text: 'A foul will happen, but a team-mate breaks clear. Do not whistle: press V to signal advantage.', law: 'Law 5: allow play to continue when the non-offending team benefits; penalise if the advantage does not follow within a few seconds.' },
  { title: 'Issuing cards', drill: 'severity', variant: 1, text: 'Stop play, award the restart, select the offender (click him or press Tab), then show yellow (Y) or red (U).', law: 'Law 12: reckless is a caution; excessive force is a sending-off.' },
  { title: 'Hand signals', drill: 'free', variant: 0, manual: true, text: 'Perform each signal with the Signals buttons (or Alt + the decision key): direct free kick, indirect free kick, advantage, penalty, corner.', law: 'Law 5 illustrates the official signals; the indirect free kick arm stays up until the ball is touched again or goes out.',
    check: (_, p) => { const need: SignalName[] = ['dfk', 'ifk', 'advantage', 'penalty', 'corner']; const n = need.filter((x) => p.signals.has(x)).length; return { text: `Signals ${n}/5`, done: n === 5 }; } },
  { title: 'Recognising offside', drill: 'offside', variant: 0, text: 'Watch the attacker and your assistant. When the flag goes up and he is involved, whistle and press M.', law: 'Law 11: position is judged at the moment the ball is played; offence only on involvement.' },
  { title: 'Assistant communication', drill: 'comms', variant: 0, text: 'When AR1 raises the flag, press 7 and ask about offside, then press F to acknowledge, and make your decision (M).', law: 'Law 6: assistants advise; the referee decides.' },
  { title: 'Managing protests', drill: 'protest', variant: 1, text: 'A player comes at you. Press Tab to select him, judge the behaviour, and either talk (E) or show the right card, then restart (J).', law: 'Law 12: dissent by word or action is a caution; abusive language is a sending-off.' },
  { title: 'Restarting play', drill: 'penalty', variant: 0, text: 'Deal with this incident. Whistle, award the penalty (P), then whistle again to restart.', law: 'Law 14: the penalty is taken only after the referee’s signal.' },
];
/** Live coaching: what the simulator is waiting for right now. */
function nextStep(e: MatchEngine) {
  const s = e.s;
  if (s.phase === 'stopped') return 'Whistle heard ✔ Now award the restart, and any card.';
  if (s.phase === 'out') return 'Ball is out. Award the restart.';
  if (s.phase === 'restart') return s.restart!.whistled ? 'Restarting…' : 'Restart awarded ✔ Add any card, then whistle (Space) to restart.';
  return s.incidents.length ? 'Decide now: whistle, advantage, or play on.' : 'Watch play…';
}
export const lessonStatus = (l: Lesson, e: MatchEngine, p: Probe, dt: number) => {
  if (l.check) return l.check(e, p, dt);
  const done = drillPass(e) && (l.title !== 'Assistant communication' || (p.commands.has('askAR') && p.commands.has('ackAR'))) && (l.title !== 'Restarting play' || e.s.phase === 'live');
  return { text: e.s.scenario!.done ? (done ? '✔ Lesson passed' : mistakes(e).length ? '✖ Not passed. See what went wrong below, then replay.' : l.title === 'Assistant communication' ? '✖ Ask the assistant (7) and acknowledge the flag (F), then replay.' : l.title === 'Restarting play' ? '✖ Whistle to restart play to finish this lesson.' : '✖ Not passed. See the notes below, then replay.') : nextStep(e), done };
};
