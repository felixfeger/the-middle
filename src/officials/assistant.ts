// AssistantRefereeController: AI and human assistants share this interface. Each AI assistant has its own
// position, view, perception noise and confidence, and only ever produces Commands and Observations.
import type { Assistant, CardColor, Command, FlagName, Incident, Intent, MatchState, Observation, Team } from '../sim/types';
import { PITCH, RESTART_LABEL } from '../sim/laws';
import { attackDir, clamp, gauss, label, other, rand, squad, viewOf, clockText } from '../sim/util';

export interface OfficialController { readonly kind: 'ai' | 'human'; poll(s: MatchState, dt: number): Intent }
export const idle = (): Intent => ({ moveX: 0, moveZ: 0, sprint: false, yaw: null, commands: [] });

/** Human input source: the UI queues commands and sets movement; usable for any official role. */
export class HumanController implements OfficialController {
  readonly kind = 'human';
  move = { x: 0, z: 0, sprint: false }; yaw: number | null = null; queue: Command[] = [];
  poll(): Intent { const c = this.queue; this.queue = []; return { moveX: this.move.x, moveZ: this.move.z, sprint: this.move.sprint, yaw: this.yaw, commands: c }; }
}

/** AR id 0 covers the +x half from the +z touchline; id 1 the -x half from the -z touchline. */
export const arSide = (id: 0 | 1) => (id === 0 ? 1 : -1);
export function arTargetX(s: MatchState, id: 0 | 1): number {
  const side = arSide(id);
  const defending: Team = attackDir(s, 0) === side ? 1 : 0;
  const xs = squad(s, defending).map((p) => p.x * side).sort((a, b) => b - a);
  const line = Math.max(xs[1] ?? 0, s.ball.x * side, 0);
  return clamp(line, 0, PITCH.HL) * side;
}

export class AIAssistant implements OfficialController {
  readonly kind = 'ai';
  constructor(readonly id: 0 | 1) {}
  poll(s: MatchState): Intent {
    const a = s.ars[this.id];
    const dx = arTargetX(s, this.id) - a.x;
    return { moveX: clamp(dx * 1.6, -1, 1), moveZ: 0, sprint: Math.abs(dx) > 3, yaw: null, commands: [] };
  }
}

const describeSeen = (i: Incident) => {
  const f = i.facts;
  if (f.kind === 'handball') return 'handball';
  if (f.kind === 'simulation') return 'a dive, no contact';
  if (f.kind === 'violent') return 'a strike off the ball';
  return `${f.force === 'none' ? '' : f.force + ' '}${f.kind === 'highfoot' ? 'high foot' : f.kind}`;
};
const queueFlag = (s: MatchState, a: Assistant, flag: FlagName, team: Team, obs: Observation, delay: number, zone = 0) => {
  if (a.human) return;
  // a throw-in or goal kick signal never replaces an offside flag, raised or about to be raised
  if (flag !== 'offside' && (a.flag === 'offside' || a.flag === 'offsidePos' || a.pending?.flag === 'offside')) return;
  a.pending = { at: s.t + delay, flag, team, obs, zone };
};
const remember = (a: Assistant, o: Observation) => { a.obs.push(o); if (a.obs.length > 12) a.obs.shift(); };
const covers = (a: Assistant, x: number) => x * arSide(a.id) > -6;

/** An incident happened: each assistant independently perceives it (or not). */
export function observeIncident(s: MatchState, inc: Incident) {
  for (const a of s.ars) {
    if (inc.facts.kind === 'offside' || inc.facts.kind === 'dissent' || inc.facts.kind === 'injury') continue;
    const v = viewOf(s, a.x, a.z, a.yaw, inc.x, inc.z, [inc.offender, inc.victim]);
    const reach = clamp(1 - (v.dist - 12) / 30, 0, 1);
    const p = reach * Math.pow(0.7, v.blockers) * (covers(a, inc.x) ? 1 : 0.3);
    if (rand(s) > p * 1.15) continue;
    const accuracy = 0.55 + 0.4 * p;
    let offence = inc.ruling.offence, card: 'none' | CardColor = inc.ruling.card;
    if (rand(s) > accuracy) { if (rand(s) < 0.5) offence = !offence; else card = card === 'yellow' ? 'none' : card === 'red' ? 'yellow' : 'yellow'; }
    if (!offence) card = 'none';
    const off = s.players[inc.offender];
    const confidence = Math.round(clamp(p * 0.9 + 0.08 * gauss(s), 0.2, 0.97) * 100) / 100;
    const what = offence ? `an offence by ${label(off)}: ${describeSeen(inc)}${card !== 'none' ? `. I would show ${card}` : ''}` : `contact involving ${label(off)}, but nothing I would penalise`;
    const obs: Observation = { incident: inc.id, t: s.t, topic: 'foul', text: `I saw ${what}.`, confidence, team: offence ? inc.team : null, card };
    remember(a, obs);
    // Assistants only flag offences in their area that the referee may be poorly placed to judge, or serious ones.
    if (offence && covers(a, inc.x) && v.dist < 28 && confidence > 0.45 && (inc.view.score < 0.55 || card === 'red' || v.dist < inc.view.dist * 0.6))
      queueFlag(s, a, 'foul', inc.team, obs, 0.7 + rand(s) * 0.6);
  }
}

/** A flagged attacker became involved. `margin` is metres beyond the line at the moment of the pass. */
export function observeOffside(s: MatchState, playerId: number, margin: number, line: number, incident: number | null, team: Team, atPass?: number[]) {
  const p = s.players[playerId];
  for (const a of s.ars) {
    if (arSide(a.id) !== attackDir(s, p.team)) continue;
    // what matters is how level the assistant was when the ball was played
    const error = Math.abs((atPass?.[a.id] ?? a.x) - line);
    const perceived = margin + gauss(s) * (0.12 + error * 0.12);
    const confidence = Math.round(clamp(0.55 + Math.abs(perceived) * 0.4 - error * 0.07, 0.25, 0.97) * 100) / 100;
    const yes = perceived > 0.02;
    const obs: Observation = { incident, t: s.t, topic: 'offside', team: yes ? team : null, card: 'none', confidence, text: yes ? `${label(p)} was offside by about ${Math.max(0.1, perceived).toFixed(1)} m.` : `${label(p)} was onside.` };
    remember(a, obs);
    const zone = p.z * a.z > 0 && Math.abs(p.z) > 11 ? 0 : Math.abs(p.z) <= 11 ? 1 : 2;
    if (yes) queueFlag(s, a, 'offside', team, obs, 0.5 + rand(s) * 0.5, zone);
  }
}

/** The whole ball left the field. The responsible assistant signals what they believe. */
export function observeOut(s: MatchState) {
  const o = s.outInfo!;
  const goalLine = Math.abs(o.x) >= PITCH.HL - 0.05 && Math.abs(o.z) <= PITCH.HW;
  const a = goalLine ? s.ars[o.x > 0 ? 0 : 1] : s.ars[o.z > 0 ? 0 : 1];
  if (!goalLine && !covers(a, o.x)) return; // far half of this touchline belongs to the referee
  const d = Math.hypot(a.x - o.x, a.z - o.z);
  let type = o.type, team = o.team;
  const errorChance = type === 'goal' ? 0.01 : clamp((d - 12) / 160, 0.02, 0.3);
  if (rand(s) < errorChance) {
    if (type === 'throw') team = other(team);
    else if (type === 'corner' || type === 'goalkick') { type = type === 'corner' ? 'goalkick' : 'corner'; team = other(team); }
  }
  const confidence = Math.round(clamp(1 - errorChance * 2.2 - rand(s) * 0.08, 0.3, 0.99) * 100) / 100;
  const text = type === 'goal' ? 'The whole ball crossed the line: goal.' : `Ball out. ${RESTART_LABEL[type]} to ${team === 0 ? s.settings.home : s.settings.away}.`;
  const obs: Observation = { incident: null, t: s.t, topic: 'out', text, confidence, team, card: 'none' };
  remember(a, obs);
  queueFlag(s, a, type === 'goal' ? 'goal' : (type as FlagName), team, obs, 0.2);
}

export function updateAssistantFlags(s: MatchState) {
  for (const a of s.ars) {
    if (a.pending && s.t >= a.pending.at) {
      const p = a.pending; a.pending = null;
      a.flag = p.flag; a.flagTeam = p.team; a.flagAt = s.t; a.zone = p.zone; a.acked = false;
      a.message = p.obs.text; a.messageAt = s.t;
    }
    if (a.human || a.flag === 'down') continue;
    const age = s.t - a.flagAt;
    if (a.flag === 'offside' && s.phase !== 'live' && age > 2) a.flag = 'offsidePos';
    if (a.flag === 'throw' || a.flag === 'goalkick' || a.flag === 'corner') {
      // the direction stays shown until the restart is actually taken, whatever the referee signals
      if ((s.phase === 'live' && age > 1.5) || age > 14) a.flag = 'down';
      continue;
    }
    const done = a.acked || (s.phase === 'live' && age > (a.flag === 'offside' ? 14 : 6)) || (s.phase === 'restart' && age > 3) || age > 24;
    if (done) a.flag = 'down';
  }
}

export function answer(s: MatchState, id: 0 | 1, topic: 'offside' | 'foul' | 'out'): string {
  const a = s.ars[id];
  const o = [...a.obs].reverse().find((x) => x.topic === topic && s.t - x.t < 25);
  const who = `AR${id + 1}`;
  const reply = o ? `${o.text} Confidence ${Math.round(o.confidence * 100)}%.` : topic === 'offside' ? 'No offside to report from my side.' : topic === 'foul' ? "I didn't see it clearly. Your call." : "I couldn't judge that one.";
  a.message = reply; a.messageAt = s.t;
  s.log.push({ clock: clockText(s.clock), text: `${who}: ${reply}` });
  return `${who}: ${reply}`;
}
