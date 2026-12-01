// FoulsAndMisconduct: turns player actions into physical events plus the facts the Laws are applied to.
import type { Anim, Facts, Incident, IncidentKind, MatchState, Player, Severity, Team } from './types';
import { adjudicate, PITCH } from './laws';
import { active, attackDir, clockText, dist, inAreaOf, label, other, rand, range, squad, viewOf, wrap, yawTo } from './util';
import { observeIncident } from '../officials/assistant';

export const setAnim = (p: Player, anim: Anim, dur: number) => { p.anim = anim; p.animT = 0; p.animDur = dur; };

/** How promising was the attack? Distance, direction, control and covering defenders. */
export function attackContext(s: MatchState, victim: Player, offender: Player) {
  const d = attackDir(s, victim.team);
  const progress = victim.x * d;
  const goalDist = Math.hypot(PITCH.HL - progress, victim.z);
  const b = s.ball;
  const hasBall = b.owner === victim.id || Math.hypot(b.x - victim.x, b.z - victim.z) < 3;
  const covering = squad(s, offender.team).filter((q) => q.id !== offender.id && q.role !== 'GK' && q.x * d > progress + 0.5 && Math.abs(q.z - victim.z * 0.5) < 18).length;
  const dogso = hasBall && goalDist < 28 && Math.abs(victim.z) < 18 && covering === 0;
  const spa = !dogso && hasBall && progress > -5 && covering <= 2;
  return { dogso, spa };
}

export interface Spec {
  kind: IncidentKind; offender: Player; victim?: Player | null; force?: Severity; contact?: boolean; attemptBall?: boolean;
  deliberate?: boolean; abusive?: 0 | 1 | 2; goalBound?: boolean; context?: { dogso: boolean; spa: boolean }; team?: Team; at?: { x: number; z: number };
}

export function createIncident(s: MatchState, c: Spec): Incident {
  const o = c.offender, v = c.victim ?? null;
  const x = c.at?.x ?? (v ? (o.x + v.x) / 2 : o.x), z = c.at?.z ?? (v ? (o.z + v.z) / 2 : o.z);
  const ctx = c.context ?? (v && ['tackle', 'push', 'hold', 'charge', 'highfoot', 'impede'].includes(c.kind) ? attackContext(s, v, o) : { dogso: false, spa: false });
  const facts: Facts = {
    kind: c.kind, contact: c.contact ?? true, force: c.force ?? 'none', attemptBall: c.attemptBall ?? false, deliberate: c.deliberate ?? false,
    inArea: inAreaOf(s, o.team, x, z), dogso: ctx.dogso, spa: ctx.spa, abusive: c.abusive ?? 0, goalBound: c.goalBound ?? false,
  };
  const ruling = adjudicate(facts);
  let team = c.team ?? other(o.team);
  if (c.kind === 'injury') team = s.ball.owner !== null ? s.players[s.ball.owner].team : s.ball.lastTeam;
  const view = viewOf(s, s.ref.x, s.ref.z, s.ref.yaw, x, z, [o.id, v?.id ?? null]);
  const descs: Record<IncidentKind, string> = {
    tackle: 'Challenge', push: 'Push', hold: 'Holding', charge: 'Shoulder challenge', handball: 'Ball strikes hand/arm', simulation: 'Player goes down without contact', highfoot: 'High boot',
    impede: 'Blocking run', violent: 'Off-ball strike', dissent: 'Protest', offside: 'Offside involvement', gkhold: 'Goalkeeper holds ball too long', backpass: 'Goalkeeper handles back-pass', injury: 'Clash of heads', encroach: 'Encroachment', refTouch: 'Ball hits referee',
  };
  const inc: Incident = {
    id: s.nextId++, t: s.t, clock: s.clock, half: s.half, facts, ruling, offender: o.id, victim: v?.id ?? null, team, x, z,
    desc: `${descs[c.kind]}: ${label(o)}${v ? ` on ${label(v)}` : ''}`, view, advantageGood: false, checked: false, resolved: false,
    response: { whistleAt: null, advantageAt: null, playOnAt: null, restart: null, team: null, cards: [], talked: false },
  };
  s.incidents.push(inc);
  observeIncident(s, inc);
  return inc;
}

const fall = (p: Player, dur: number, anim: Anim = 'fall') => { setAnim(p, anim, dur); p.downFor = dur; };

/** Play out a challenge physically so that the referee can judge it by watching. */
export function performChallenge(s: MatchState, c: Spec): Incident {
  const o = c.offender, v = c.victim!;
  const force = c.force ?? 'none', contact = c.contact ?? true, kind = c.kind;
  const ctx = attackContext(s, v, o);
  const dx = v.x - o.x, dz = v.z - o.z, d = Math.hypot(dx, dz) || 1;
  const gap = !contact ? 1.7 : kind === 'tackle' ? 0.95 : 0.65;
  if (kind === 'simulation') { v.x = o.x + (dx / d) * gap; v.z = o.z + (dz / d) * gap; v.yaw = yawTo(-dx, -dz); }
  else { o.x = v.x - (dx / d) * gap; o.z = v.z - (dz / d) * gap; o.yaw = yawTo(dx, dz); }
  o.vx *= 0.2; o.vz *= 0.2;
  const b = s.ball, ad = attackDir(s, kind === 'simulation' ? o.team : v.team);
  const loose = (vx: number, vz: number) => { b.owner = null; b.vx = vx; b.vz = vz; b.vy = 0.5; b.noCtl = 0.45; b.ctlBlock = null; };
  switch (kind) {
    case 'simulation': setAnim(v, 'tackle', 0.5); fall(o, 2.4, 'dive'); v.tackleCool = 3; loose(ad * 4, range(s, -2, 2)); break;
    case 'push': setAnim(o, 'push', 0.9); fall(v, force === 'reckless' ? 2.4 : force === 'none' ? 0 : 1.3); if (force === 'none') setAnim(v, 'move', 0); break;
    case 'hold': setAnim(o, 'hold', 1.4); if (force !== 'none') fall(v, 1.5); v.vx *= 0.1; v.vz *= 0.1; break;
    case 'charge': setAnim(o, 'charge', 0.8); if (force !== 'none') fall(v, force === 'reckless' ? 2.6 : 1.2); break;
    case 'impede': setAnim(o, 'block', 1.3); v.vx = 0; v.vz = 0; if (contact) fall(v, 0.9); break;
    case 'violent': setAnim(o, 'strike', 0.9); fall(v, 5.5); break;
    case 'highfoot': setAnim(o, 'high', 1.1); if (contact) fall(v, force === 'excessive' ? 7 : 2.2); loose(range(s, -4, 4), range(s, -4, 4)); break;
    default: {
      const slide = force === 'reckless' || (force !== 'excessive' && rand(s) < 0.5);
      setAnim(o, force === 'excessive' ? 'high' : slide ? 'slide' : 'tackle', force === 'excessive' ? 1.4 : slide ? 1.5 : 0.8);
      if (slide || force === 'excessive') o.downFor = o.animDur;
      if (force === 'none') {
        loose((dx / d) * 6 + range(s, -2, 2), (dz / d) * 6 + range(s, -2, 2)); // clean: the ball is played first
        if (c.attemptBall === false) fall(v, 0.9);
      } else {
        fall(v, force === 'excessive' ? 7.5 : force === 'reckless' ? 3 : 1.3);
        loose(v.vx * 1.1 + ad * 2.5, v.vz * 1.1);
      }
    }
  }
  if (['hold', 'push', 'charge'].includes(kind) && v.downFor > 0 && b.owner === v.id) loose(ad * 3, range(s, -2, 2));
  o.tackleCool = 4;
  if (force !== 'none') { v.frustration = Math.min(1, v.frustration + (force === 'careless' ? 0.12 : 0.3)); }
  return createIncident(s, { ...c, context: ctx, at: { x: (o.x + v.x) / 2, z: (o.z + v.z) / 2 } });
}

/** Live-match incident generation: attributes, fatigue and temper shape how a challenge goes. */
export function randomChallenge(s: MatchState, def: Player, att: Player): Incident | null {
  const risk = def.attrs.aggression * 0.6 + (1 - def.attrs.discipline) * 0.25 + (1 - def.energy) * 0.25 + def.frustration * 0.2 - def.cautions * 0.2;
  const harsh = (s.settings.difficulty - 2) * 0.02;
  const r = rand(s);
  const foulP = 0.13 + risk * 0.18 + harsh;
  if (r < foulP) {
    const f = rand(s);
    const force: Severity = f < 0.035 + risk * 0.03 ? 'excessive' : f < 0.2 + risk * 0.1 ? 'reckless' : 'careless';
    const k = rand(s);
    let kind: IncidentKind = k < 0.62 ? 'tackle' : k < 0.72 ? 'push' : k < 0.82 ? 'hold' : k < 0.88 ? 'charge' : k < 0.94 ? 'highfoot' : 'impede';
    if (force === 'excessive') kind = 'tackle';
    return performChallenge(s, { kind, offender: def, victim: att, force, attemptBall: kind === 'tackle' || kind === 'charge' || kind === 'highfoot', contact: kind === 'highfoot' ? rand(s) < 0.6 : kind === 'impede' ? rand(s) < 0.4 : true });
  }
  if (r < foulP + 0.035 && att.attrs.discipline < 0.6) return performChallenge(s, { kind: 'simulation', offender: att, victim: def, contact: false });
  if (r < foulP + 0.11) return performChallenge(s, { kind: rand(s) < 0.75 ? 'tackle' : 'charge', offender: def, victim: att, force: 'none', attemptBall: rand(s) < 0.6, contact: true });
  // Uneventful: the defender either wins the ball cleanly or is beaten.
  setAnim(def, 'tackle', 0.5); def.tackleCool = 3;
  if (rand(s) < 0.4 + (def.attrs.technique - att.attrs.technique) * 0.35) {
    const b = s.ball; b.owner = null; b.last = def.id; b.lastTeam = def.team; b.vx = (def.x - att.x) * 3 + range(s, -9, 9); b.vz = (def.z - att.z) * 3 + (Math.abs(att.z) > 20 ? Math.sign(att.z) * range(s, 4, 14) : range(s, -9, 9)); b.noCtl = 0.3; b.ctlBlock = att.id; s.offsideSnap = null;
  }
  return null;
}
export function offBallEvents(s: MatchState, dt: number): Incident | null {
  if (rand(s) < dt * 0.0035) {
    const hot = active(s).filter((p) => p.frustration > 0.45 && p.attrs.discipline < 0.55 && p.downFor <= 0);
    if (hot.length) {
      const o = hot[Math.floor(rand(s) * hot.length)];
      const v = squad(s, other(o.team)).find((q) => dist(o, q) < 3 && q.downFor <= 0 && s.ball.owner !== q.id);
      if (v) return performChallenge(s, { kind: 'violent', offender: o, victim: v, force: 'excessive' });
    }
  }
  if (rand(s) < dt * 0.0016) {
    const list = active(s);
    for (const a of list) {
      const b = list.find((q) => q.team !== a.team && dist(a, q) < 1.2 && q.role !== 'GK' && a.role !== 'GK' && a.downFor <= 0 && q.downFor <= 0);
      if (b) { setAnim(a, 'header', 0.6); fall(b, 9, 'down'); a.yaw = yawTo(b.x - a.x, b.z - a.z); return createIncident(s, { kind: 'injury', offender: b, victim: null }); }
    }
  }
  return null;
}
export const behind = (s: MatchState, x: number, z: number) => Math.abs(wrap(yawTo(x - s.ref.x, z - s.ref.z) - s.ref.yaw)) > 1.6;
export const clockStamp = (s: MatchState) => clockText(s.clock);
