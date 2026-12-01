// Scripted drills. Players follow a script, then the same incident, signal and evaluation code as a match runs.
import { MatchEngine } from '../sim/engine';
import { createState, defaultSettings } from '../sim/state';
import { createIncident, performChallenge, setAnim, type Spec } from '../sim/incidents';
import { HumanController, type OfficialController } from '../officials/assistant';
import { mark } from '../sim/evaluate';
import type { IncidentKind, MatchSettings, MatchState, Player, Severity } from '../sim/types';
import { passSpeed } from '../sim/physics';

type Script = { at: number; run: (e: MatchEngine) => void }[];
export interface Variant { name: string; setup: (e: MatchEngine) => Script }
export interface Drill { id: string; title: string; brief: string; variants: Variant[] }

/** Place named actors; everyone else leaves the pitch. Team 0 attacks +x. */
function cast(e: MatchEngine, list: [number, number, number][], ref: [number, number], ballOn: number) {
  const s = e.s;
  for (const p of s.players) p.onPitch = false;
  for (const [id, x, z] of list) { const p = s.players[id]; Object.assign(p, { onPitch: true, x, z, tx: x, tz: z, yaw: p.team === 0 ? Math.PI / 2 : -Math.PI / 2 }); }
  const b = s.players[ballOn]; s.ball.owner = ballOn; s.ball.x = b.x + 0.6; s.ball.z = b.z; s.ball.last = ballOn; s.ball.lastTeam = b.team;
  s.ref.x = ref[0]; s.ref.z = ref[1]; s.ref.yaw = Math.atan2(b.x + 10 - ref[0], b.z - ref[1]); s.phase = 'live';
}
const go = (p: Player, x: number, z: number) => { p.tx = x; p.tz = z; };
const A = 9, A2 = 10, D = 20, D2 = 21, D3 = 22, GK1 = 18;

interface C { kind: IncidentKind; force?: Severity; contact?: boolean; attempt?: boolean; x?: number; z?: number; cover?: boolean; advantage?: boolean; ref?: [number, number] }
function challenge(name: string, c: C): Variant {
  return {
    name,
    setup: (e) => {
      const x = c.x ?? 12, z = c.z ?? 4, cover = c.cover ?? true, p = e.s.players;
      const actors: [number, number, number][] = [[A, x - 11, z - 1], [D, x + 4, z + 6], [GK1, 51, 0], [0, -50, 0], [A2, x - 9, z - 15]];
      if (cover) actors.push([D2, Math.min(48, x + 17), z - 5], [D3, Math.min(46, x + 15), z + 7], [23, Math.min(45, x + 14), z - 13]);
      cast(e, actors, c.ref ?? [x - 12, z + 11], A);
      go(p[A], x + 1.5, z); go(p[D], x + 0.5, z + 0.6); go(p[A2], x + 14, z - 12);
      return [
        { at: 2.5, run: () => {
          const offender = c.kind === 'simulation' ? p[A] : p[D], victim = c.kind === 'simulation' ? p[D] : p[A];
          const spec: Spec = { kind: c.kind, offender, victim, force: c.force ?? 'none', contact: c.contact ?? true, attemptBall: c.attempt ?? true };
          p[D].x = p[A].x + 0.8; p[D].z = p[A].z + 0.8;
          performChallenge(e.s, spec); e.sounds.push({ name: c.contact === false ? 'ooh' : 'impact' });
          go(p[D], p[D].x, p[D].z); go(p[A], p[A].x + (c.force && c.force !== 'none' ? 1 : 8), p[A].z);
          if (c.advantage) { const b = e.s.ball; b.owner = null; p[A2].x = p[A].x + 3; p[A2].z = p[A].z - 5; b.vx = (p[A2].x + 5 - b.x) * 1.3; b.vz = (p[A2].z - b.z) * 1.3; go(p[A2], 44, -6); }
          else if (c.force && c.force !== 'none') { e.s.ball.vx *= 0.3; e.s.ball.vz *= 0.3; }
        } },
        ...(c.advantage ? [{ at: 3.4, run: (en: MatchEngine) => { en.s.ball.owner = A2; go(en.s.players[A2], 46, -5); } }] : [{ at: 3.8, run: (en: MatchEngine) => { if ((c.force ?? 'none') === 'none' && c.kind !== 'simulation') { if (en.s.players[D2].onPitch) en.s.ball.owner = D2; } } }]),
      ];
    },
  };
}
function offside(name: string, margin: number, ref: [number, number] = [8, 10]): Variant {
  return {
    name,
    setup: (e) => {
      const p = e.s.players;
      cast(e, [[A2, 4, -6], [A, 24, 9], [D, 31, 2], [D2, 31, -10], [GK1, 50, 0], [0, -50, 0]], ref, A2);
      go(p[A2], 12, -5); go(p[A], 31 + margin, 12); go(p[D], 31, 3); go(p[D2], 31, -9);
      e.s.ars[0].x = 31;
      return [
        { at: 2.6, run: () => { p[D].x = 31; p[D2].x = 31; p[A].x = 31 + margin; p[A].vx = 0; e.kicked(p[A2]); setAnim(p[A2], 'kick', 0.45); const b = e.s.ball, tx = 38, tz = 14; const d = Math.hypot(tx - b.x, tz - b.z), v = passSpeed(d, 7); b.owner = null; b.vx = ((tx - b.x) / d) * v; b.vz = ((tz - b.z) / d) * v; b.last = A2; go(p[A], 38, 14); go(p[D], 36, 9); } },
        { at: 4.2, run: () => { const b = e.s.ball; if (e.s.phase !== 'live') return; e.involve(p[A]); b.owner = A; go(p[A], 46, 10); } },
      ];
    },
  };
}
function handball(name: string, deliberate: boolean, inArea: boolean): Variant {
  return {
    name,
    setup: (e) => {
      const p = e.s.players, x = inArea ? 41 : 26;
      cast(e, [[A, x - 18, -3], [D, x, 2], [D2, x + 5, -8], [GK1, 50, 0], [0, -50, 0], [A2, x - 6, 10]], [x - 15, 10], A);
      go(p[A], x - 11, -1);
      return [
        { at: 2, run: () => { const b = e.s.ball; setAnim(p[A], 'kick', 0.45); b.owner = null; const t = 0.55; b.vx = (p[D].x - b.x) / t; b.vz = (p[D].z - b.z) / t; b.vy = 4.5; b.last = A; e.sounds.push({ name: 'kick' }); p[D].yaw = Math.atan2(b.x - p[D].x, b.z - p[D].z); } },
        { at: 2.35, run: () => setAnim(p[D], deliberate ? 'handball' : 'block', 1.4) },
        { at: 2.55, run: () => { const b = e.s.ball; createIncident(e.s, { kind: 'handball', offender: p[D], deliberate, goalBound: deliberate && inArea, at: { x: p[D].x, z: p[D].z }, context: { dogso: false, spa: false } }); b.vx = -3; b.vz = 4; b.vy = 1; e.sounds.push({ name: 'impact' }, { name: 'ooh' }); } },
      ];
    },
  };
}
function ballOut(name: string, vx: number, vz: number, from: [number, number], last: number): Variant {
  return {
    name,
    setup: (e) => {
      cast(e, [[A, from[0] - 3, from[1] - 2], [D, from[0] + 2, from[1] - 3], [GK1, 50, 0], [0, -50, 0]], [from[0] - 14, from[1] - 14], A);
      e.s.ars[0].x = Math.max(0, from[0]);
      return [{ at: 2, run: () => { const b = e.s.ball; b.owner = null; b.x = from[0]; b.z = from[1]; b.vx = vx; b.vz = vz; b.vy = 3; b.last = last; b.lastTeam = e.s.players[last].team; setAnim(e.s.players[last], 'kick', 0.45); e.sounds.push({ name: 'kick' }); } }];
    },
  };
}
function protest(name: string, level: 0 | 1 | 2): Variant {
  return { name, setup: (e) => { cast(e, [[D, 14, 6], [A, 9, 2], [GK1, 50, 0], [0, -50, 0], [D2, 22, -5]], [6, 7], A); e.s.phase = 'stopped'; e.s.stopAt = 0; e.s.ball.owner = null; return [{ at: 1, run: () => e.startProtest(e.s.players[D], level) }]; } };
}

const careless = challenge('Late tackle', { kind: 'tackle', force: 'careless' });
const reckless = challenge('Sliding lunge', { kind: 'tackle', force: 'reckless' });
const violentTackle = challenge('Studs-up leap', { kind: 'tackle', force: 'excessive' });
const fair = challenge('Challenge on the ball', { kind: 'tackle', force: 'none' });
const fairFall = challenge('Contact and a fall', { kind: 'tackle', force: 'none', attempt: false });
const dive = challenge('Attacker goes down', { kind: 'simulation', contact: false, x: 41, z: 6, ref: [28, 14] });
const push = challenge('Two-handed push', { kind: 'push', force: 'careless', attempt: false });
const shoulder = challenge('Shoulder to shoulder', { kind: 'charge', force: 'none' });
const hold = challenge('Shirt pull on a break', { kind: 'hold', force: 'careless', attempt: false });
const highNo = challenge('High boot, no contact', { kind: 'highfoot', contact: false });
const strike = challenge('Off-ball strike', { kind: 'violent', force: 'excessive' });
const dogsoOut = challenge('Last defender trips attacker', { kind: 'tackle', force: 'careless', cover: false, x: 29, z: 3, ref: [16, 13] });
const dogsoPenPlay = challenge('Trip in the area, clean through', { kind: 'tackle', force: 'careless', cover: false, x: 41, z: 3, ref: [28, 14] });
const dogsoPenHold = challenge('Holding in the area, clean through', { kind: 'hold', force: 'careless', attempt: false, cover: false, x: 41, z: -2, ref: [28, 12] });
const penCareless = challenge('Careless trip in the area', { kind: 'tackle', force: 'careless', x: 42, z: 12, ref: [30, 16] });
const penReckless = challenge('Reckless tackle in the area', { kind: 'tackle', force: 'reckless', x: 41, z: -9, ref: [29, 6] });
const edge = challenge('Foul just outside the area', { kind: 'tackle', force: 'careless', x: 34.5, z: 8, ref: [22, 17] });
const adv = challenge('Foul, but a team-mate breaks free', { kind: 'push', force: 'careless', advantage: true, x: 8 });
const advNo = challenge('Foul and the attack dies', { kind: 'tackle', force: 'careless', x: -8 });

export const DRILLS: Drill[] = [
  { id: 'foul', title: 'Foul recognition', brief: 'Offence or fair challenge? A fall alone proves nothing.', variants: [careless, fair, push, fairFall, shoulder, dive] },
  { id: 'severity', title: 'Careless or reckless', brief: 'Grade the challenge and sanction it.', variants: [careless, reckless] },
  { id: 'force', title: 'Excessive force', brief: 'Recognise serious foul play and violent conduct.', variants: [violentTackle, reckless, strike] },
  { id: 'offside', title: 'Offside', brief: 'Watch the line when the pass is played, and your assistant.', variants: [offside('Run beyond the line', 1.4), offside('Timed run', -1.1), offside('Marginal: beyond', 0.45), offside('Marginal: behind', -0.4)] },
  { id: 'handball', title: 'Handball', brief: 'Was the arm unnaturally positioned or used deliberately?', variants: [handball('Arm out wide', true, false), handball('Arm by the side', false, false), handball('Block in the area', true, true), handball('Ball to arm in the area', false, true)] },
  { id: 'advantage', title: 'Advantage', brief: 'Press advantage if the fouled team keeps a better position; otherwise whistle.', variants: [adv, advNo] },
  { id: 'discipline', title: 'Disciplinary decisions', brief: 'Choose no card, yellow or red.', variants: [reckless, violentTackle, dive, hold, strike, careless] },
  { id: 'restart', title: 'Restart decisions', brief: 'Award the correct restart to the correct team.', variants: [highNo, edge, penCareless, ballOut('Over the touchline', 3, 9, [18, 28], D), ballOut('Wide of the goal off a defender', 12, 4, [44, 14], D), ballOut('Wide of the goal off an attacker', 13, -5, [42, -12], A)] },
  { id: 'whistle', title: 'Whistle timing', brief: 'Whistle promptly and match the blast to the offence.', variants: [careless, violentTackle, adv] },
  { id: 'position', title: 'Positioning', brief: 'Move before the incident so you can see it side-on.', variants: [challenge('Starting far away', { kind: 'tackle', force: 'careless', x: 26, z: -18, ref: [-10, 14] }), challenge('Diving or tripped?', { kind: 'simulation', contact: false, x: 38, z: -16, ref: [4, 12] })] },
  { id: 'comms', title: 'Assistant communication', brief: 'Turn to your assistants: watch the flag, ask (7 / 8), then acknowledge (F).', variants: [offside('Check the flag', 0.9, [-4, 4]), challenge('Near the touchline, behind you', { kind: 'tackle', force: 'reckless', x: 24, z: 27, ref: [36, 4] })] },
  { id: 'protest', title: 'Managing protests', brief: 'Select the player (Tab). Talk (E), caution or dismiss as the behaviour demands.', variants: [protest('A question', 0), protest('Public dissent', 1), protest('Abuse', 2)] },
  { id: 'penalty', title: 'Penalty decisions', brief: 'Inside or outside? Offence or dive?', variants: [penCareless, penReckless, edge, dive, handball('Block in the area', true, true)] },
  { id: 'dogso', title: 'DOGSO and SPA', brief: 'Count the covering defenders and consider whether the ball was played.', variants: [dogsoOut, dogsoPenPlay, dogsoPenHold, hold] },
];
const D_ = (id: string) => DRILLS.find((d) => d.id === id)!;
export const DISCIPLINE_DRILLS = [D_('penalty'), D_('dogso'), D_('force'), D_('protest'), D_('discipline'),
  { id: 'secondyellow', title: 'Second caution', brief: 'The defender is already on a yellow card.', variants: [{ name: 'Booked player lunges', setup: (e: MatchEngine) => { const sc = reckless.setup(e); e.s.players[D].cautions = 1; return sc; } }] }];

export interface IncidentCase { title: string; drill: string; variant: number }
export const INCIDENT_ROOM: IncidentCase[] = DRILLS.filter((d) => !['restart', 'whistle', 'position', 'comms', 'protest'].includes(d.id)).flatMap((d) => d.variants.map((v, i) => ({ title: v.name, drill: d.id, variant: i })))
  .filter((c, i, all) => all.findIndex((x) => x.title === c.title) === i);

/** Open practice used by the first tutorial lessons: a few players on a quiet pitch, nothing scripted. */
const FREE: Drill = { id: 'free', title: 'Practice pitch', brief: '', variants: [{ name: 'Practice', setup: (e) => { cast(e, [[A, 8, 2], [A2, 2, -12], [D, 14, 6], [D2, 18, -7], [GK1, 50, 0], [0, -50, 0]], [-10, 8], A); return [{ at: 1e9, run: () => {} }]; } }] };
const find = (id: string) => [FREE, ...DRILLS, ...DISCIPLINE_DRILLS].find((d) => d.id === id)!;
/** Seconds allowed to finish a decision before a drill closes. */
export const DECIDE = 18;

function attach(e: MatchEngine, script: Script) {
  e.runScenario = () => {
    const s = e.s, sc = s.scenario!;
    if (sc.done) return;
    while (sc.fired < script.length && s.t >= script[sc.fired].at) script[sc.fired++].run(e);
    const last = script[script.length - 1].at;
    const inc = s.incidents[0];
    let end = last + 8;
    // time to finish the job: the drill ends shortly after your restart whistle
    if (s.restart) end = s.restart.whistled ? s.restart.whistledAt + 7 : s.restart.setAt + DECIDE;
    else if (s.phase === 'stopped') end = Math.max(end, s.stopAt + DECIDE);
    else if (inc?.response.talked) end = s.t > last + 3 ? s.t - 1 : end;
    else if (inc?.response.cards.length) end = last + 10;
    if (sc.fired >= script.length && s.t > end) {
      e.finalize(true); sc.done = true;
      if (!s.marks.length) mark(s, sc.id === 'offside' || sc.id === 'comms' ? 'offside' : 'foul', 1, 2, 'correct', 'No offence occurred and you correctly allowed play to continue.', 'Law 11: level is onside, and position alone is not an offence.');
    }
  };
}
export function startDrill(drillId: string, variant: number, settings: MatchSettings = defaultSettings(), main: OfficialController = new HumanController()): MatchEngine {
  const d = find(drillId), v = variant % d.variants.length;
  const s: MatchState = createState(settings, 4242 + v * 13 + drillId.length, 'scenario');
  s.scenario = { id: drillId, variant: v, fired: 0, endAt: null, done: false };
  const e = new MatchEngine(s, { main });
  attach(e, d.variants[v].setup(e));
  return e;
}
/** Re-attach the script to a loaded save: build it against the live state, then restore the saved values in place. */
export function resumeDrill(s: MatchState, main: OfficialController): MatchEngine {
  const sc = s.scenario!, e = new MatchEngine(s, { main });
  const backup = structuredClone(s);
  const script = find(sc.id).variants[sc.variant].setup(e);
  // keep player object identity (the script holds references) while restoring every saved value
  backup.players.forEach((p, i) => Object.assign(s.players[i], p));
  Object.assign(s, { ...backup, players: s.players });
  attach(e, script);
  return e;
}
export const drillInfo = (id: string, v: number) => { const d = find(id); return { drill: d, variant: d.variants[v % d.variants.length] }; };
