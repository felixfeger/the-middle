// MatchEngine: owns the simulation tick. It consumes Intents from official controllers and never needs to
// know whether an official is human or AI.
import type { CardColor, Command, Incident, Intent, MatchState, Player, Restart, RestartType, SignalName, Team } from './types';
import { COMPETITION, PITCH, RESTART_LABEL } from './laws';
import { active, attackDir, clamp, clockText, dist, gauss, inAreaOf, keeper, label, other, rand, range, squad, viewOf, wrap, yawTo } from './util';
import { passSpeed, stepBall } from './physics';
import { onBall, updatePlayers } from './ai';
import { createIncident, offBallEvents, randomChallenge, setAnim } from './incidents';
import { answer, AIAssistant, observeOffside, observeOut, updateAssistantFlags, type OfficialController } from '../officials/assistant';
import { evaluateIncident, mark } from './evaluate';

export type SoundName = 'whistleShort' | 'whistleLong' | 'whistleDouble' | 'whistleTriple' | 'kick' | 'impact' | 'post' | 'bounce' | 'cheer' | 'boo' | 'ooh' | 'announce' | 'voice';
export interface Controllers { main: OfficialController; ar1?: OfficialController; ar2?: OfficialController; fourth?: OfficialController }
const SIG_FOR: Partial<Record<RestartType, SignalName>> = { dfk: 'dfk', ifk: 'ifk', penalty: 'penalty', goalkick: 'goalkick', corner: 'corner', throw: 'throw', drop: 'drop' };

export class MatchEngine {
  sounds: { name: SoundName; text?: string; x?: number; z?: number }[] = [];
  toast = ''; toastAt = -9;
  private ais = [new AIAssistant(0), new AIAssistant(1)];
  constructor(public s: MatchState, public controllers: Controllers) {
    s.ars[0].human = controllers.ar1?.kind === 'human'; s.ars[1].human = controllers.ar2?.kind === 'human';
  }
  private sound(name: SoundName, text?: string) { this.sounds.push({ name, text }); }
  private say(text: string) { this.toast = text; this.toastAt = this.s.t; }
  log(text: string) { this.s.log.push({ clock: clockText(this.s.clock), text }); if (this.s.log.length > 200) this.s.log.shift(); }
  signal(name: SignalName, dx = 0, dz = 0, dur = 2.2) {
    const s = this.s;
    if (!dx && !dz) { dx = Math.sin(s.ref.yaw); dz = Math.cos(s.ref.yaw); }
    s.signal = { name, t: 0, dur, dx, dz, hold: name === 'ifk' };
    if (s.restart) s.restart.shown.push(name);
  }
  private offsideCall = false;
  private auto(name: SignalName, dx = 0, dz = 0, dur?: number) { if (this.s.settings.autoSignals) this.signal(name, dx, dz, dur); }

  step(dt: number) {
    const s = this.s;
    if (s.paused) return;
    s.t += dt;
    if (!['ready', 'halftime', 'fulltime'].includes(s.phase)) s.clock += dt * (s.scenario ? 1 : 2700 / (s.settings.halfMinutes * 60));
    const main = this.controllers.main.poll(s, dt);
    this.moveReferee(main, dt);
    for (const c of main.commands) this.command(c);
    [0, 1].forEach((i) => {
      const ctl = (i === 0 ? this.controllers.ar1 : this.controllers.ar2) ?? this.ais[i];
      this.moveAssistant(i as 0 | 1, ctl.poll(s, dt), dt);
    });
    s.signal.t += dt;
    if (s.signal.name !== 'none' && !s.signal.hold && s.signal.t > s.signal.dur) s.signal.name = 'none';
    if (s.ifkArm && s.signal.name === 'ifk' && s.ball.last !== null && s.phase === 'live' && s.ball.last !== s.ifkArm.taker) { s.ifkArm = null; s.signal.name = 'none'; }

    if (s.scenario) this.runScenario?.(dt);
    updatePlayers(s, dt);
    if (s.phase === 'live') this.live(dt);
    else this.dead(dt);
    updateAssistantFlags(s);
    this.housekeeping();
  }
  runScenario?: (dt: number) => void;

  private moveReferee(i: Intent, dt: number) {
    const r = this.s.ref;
    if (i.yaw !== null) r.yaw = wrap(i.yaw);
    const len = Math.hypot(i.moveX, i.moveZ);
    const sprint = i.sprint && r.stamina > 0.05 && len > 0.1;
    const speed = len > 0.05 ? (sprint ? 9.2 : 6.2) * (0.85 + 0.15 * r.stamina) : 0;
    const k = Math.min(1, dt * (len > 0.05 ? 12 : 18)); // quick to start, quicker to stop
    r.vx += ((len ? (i.moveX / Math.max(1, len)) * speed : 0) - r.vx) * k;
    r.vz += ((len ? (i.moveZ / Math.max(1, len)) * speed : 0) - r.vz) * k;
    r.x = clamp(r.x + r.vx * dt, -54, 54); r.z = clamp(r.z + r.vz * dt, -35.5, 35.5);
    r.distance += Math.hypot(r.vx, r.vz) * dt;
    r.stamina = clamp(r.stamina + dt * (sprint ? -0.03 : speed ? 0.012 : 0.045), 0, 1);
  }
  private moveAssistant(id: 0 | 1, i: Intent, dt: number) {
    const a = this.s.ars[id];
    a.vx += (i.moveX * (i.sprint ? 7 : 4) - a.vx) * Math.min(1, dt * 6);
    a.x = clamp(a.x + a.vx * dt, id === 0 ? -1 : -53, id === 0 ? 53 : 1);
    const inward = id === 0 ? Math.PI : 0;
    a.yaw = inward + clamp(wrap(yawTo(this.s.ball.x - a.x, this.s.ball.z - a.z) - inward), -1.1, 1.1);
    for (const c of i.commands) if (c.name === 'flag' && c.flag) {
      a.flag = c.flag; a.flagAt = this.s.t; a.flagTeam = c.team ?? 0; a.acked = false;
      this.onHumanFlag?.(id, c.flag, c.team);
    }
  }
  onHumanFlag?: (id: 0 | 1, flag: string, team?: Team) => void;

  // ---------------------------------------------------------------- live play
  private live(dt: number) {
    const s = this.s, b = s.ball;
    if (!s.scenario) {
      if (b.owner !== null) {
        const p = s.players[b.owner];
        if (p.downFor > 0 || p.sentOff || !p.onPitch) b.owner = null;
        else if (p.role === 'GK' && p.anim === 'gkholding') this.keeperHolding(p);
        else {
          b.x = p.x + Math.sin(p.yaw) * 0.62; b.z = p.z + Math.cos(p.yaw) * 0.62; b.y = 0.11; b.vx = p.vx; b.vz = p.vz; b.vy = 0;
          if (rand(s) < dt * 1.6) onBall(s, p, (q) => this.kicked(q));
          if (b.owner === p.id) {
            const o = squad(s, other(p.team)).find((q) => q.tackleCool <= 0 && q.downFor <= 0 && q.role !== 'GK' && dist(q, p) < 1.7);
            if (o && rand(s) < dt * (0.45 + o.attrs.aggression * 0.8)) {
              const inc = randomChallenge(s, o, p);
              if (inc) this.incidentSound();
              else this.sound('impact');
              if (b.owner === null) this.checkOffsideClear();
            }
          }
        }
      }
      if (b.owner === null) {
        const snd = stepBall(b, dt, s.settings.environment === 'rain');
        if (snd) this.sound(snd);
        b.noCtl -= dt;
        this.handballCheck();
        this.control();
        this.refContact();
      }
      const off = offBallEvents(s, dt);
      if (off) this.incidentSound();
    } else if (b.owner !== null) {
      const p = s.players[b.owner]; b.x = p.x + Math.sin(p.yaw) * 0.62; b.z = p.z + Math.cos(p.yaw) * 0.62; b.y = 0.11;
    } else { const snd = stepBall(b, dt); if (snd) this.sound(snd); }
    this.checkOut();
    // referee positioning sample, once per second
    if (Math.floor(s.t) !== Math.floor(s.t - dt)) this.samplePosition();
  }

  private incidentSound() { this.sound('impact'); this.sound('ooh'); }

  private keeperHolding(p: Player) {
    const s = this.s, b = s.ball, d = attackDir(s, p.team);
    b.x = p.x + Math.sin(p.yaw) * 0.4; b.z = p.z + Math.cos(p.yaw) * 0.4; b.y = 1.15; p.animT = Math.min(p.animT, 1);
    p.tx = -d * (PITCH.HL - 10); p.tz = p.z * 0.9;
    const held = s.t - s.gkSince;
    if (held > COMPETITION.gkSeconds - 5 && held < COMPETITION.gkSeconds + 0.5 && s.signal.name !== 'countdown') this.auto('countdown', 0, 0, COMPETITION.gkSeconds + 0.5 - held);
    if (held > COMPETITION.gkSeconds + 0.5 && s.gkLimit > COMPETITION.gkSeconds && !s.incidents.some((i) => i.facts.kind === 'gkhold' && i.t > s.gkSince)) createIncident(s, { kind: 'gkhold', offender: p });
    if (held > s.gkLimit) { setAnim(p, 'move', 0); b.y = 0.3; onBall(s, p, (q) => this.kicked(q)); s.gkSince = -1; }
  }

  kicked(p: Player) {
    const s = this.s, d = attackDir(s, p.team);
    this.sound('kick');
    const opp = squad(s, other(p.team)).map((q) => q.x * d).sort((a, c) => c - a);
    const line = Math.max(opp[1] ?? 0, s.ball.x * d, 0);
    const flagged = squad(s, p.team).filter((q) => q.id !== p.id && q.x * d > Math.max(0, s.ball.x * d) - 1)
      .map((q) => ({ id: q.id, margin: q.x * d - line, line: line * d }));
    s.offsideSnap = { passer: p.id, team: p.team, at: s.t, flagged, arX: s.ars.map((a) => a.x) };
  }

  private checkOffsideClear() { this.s.offsideSnap = null; }

  /** A player became involved in active play: judge offside against the snapshot taken at the pass. */
  involve(p: Player): boolean {
    const s = this.s, snap = s.offsideSnap;
    if (!snap) return false;
    if (p.team !== snap.team) { if (p.role !== 'GK') s.offsideSnap = null; return false; }
    const f = snap.flagged.find((x) => x.id === p.id);
    s.offsideSnap = null;
    if (!f) return false;
    const offence = f.margin > 0.05;
    const inc = offence ? createIncident(s, { kind: 'offside', offender: p, team: other(p.team), at: { x: p.x, z: p.z } }) : null;
    // clear offsides are flagged too; only obviously onside players need no judgement
    if (f.margin > -4) observeOffside(s, p.id, f.margin, f.line, inc?.id ?? null, other(p.team), snap.arX);
    return offence;
  }

  private control() {
    const s = this.s, b = s.ball;
    if (b.noCtl > 0) return;
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    for (const p of active(s)) {
      if (p.downFor > 0 || (p.id === b.ctlBlock && b.noCtl > -0.6)) continue;
      const isGk = p.role === 'GK' && inAreaOf(s, p.team, b.x, b.z);
      const reach = isGk ? 1.5 : 0.9;
      if (Math.hypot(p.x - b.x, p.z - b.z) > reach || b.y > (isGk ? 2.5 : 2.0)) continue;
      if (b.y > 1.35 && !isGk) {
        const d = attackDir(s, p.team);
        this.involve(p); setAnim(p, 'header', 0.55); this.sound('kick');
        const gx = d * PITCH.HL, l = Math.hypot(gx - b.x, b.z) || 1;
        b.vx = ((gx - b.x) / l) * 11 + gauss(s) * 3; b.vz = (-b.z / l) * 11 + gauss(s) * 3; b.vy = 2; b.noCtl = 0.35; b.last = p.id; b.lastTeam = p.team; b.ctlBlock = p.id;
        return;
      }
      const chance = isGk ? clamp(1.1 - sp / 40, 0.45, 1) : clamp(1.15 - sp / 22 + p.attrs.technique * 0.3, 0.15, 1);
      b.last = p.id;
      const passerTeam = b.lastTeam; b.lastTeam = p.team;
      this.involve(p);
      if (rand(s) < chance) {
        if (isGk) {
          const backpass = passerTeam === p.team && sp > 3 && rand(s) < 0.12;
          if (passerTeam !== p.team || backpass) {
            setAnim(p, 'gkholding', 99); s.gkSince = s.t;
            s.gkLimit = rand(s) < 0.12 ? COMPETITION.gkSeconds + range(s, 1.5, 5) : range(s, 2, 6);
            if (backpass) createIncident(s, { kind: 'backpass', offender: p });
          }
        }
        b.owner = p.id; b.ctlBlock = null;
      } else { b.vx = b.vx * 0.25 + gauss(s) * 3; b.vz = b.vz * 0.25 + gauss(s) * 3; b.vy = Math.abs(b.vy) * 0.3 + 1; b.noCtl = 0.25; b.ctlBlock = p.id; this.sound('kick'); }
      return;
    }
  }

  private handballCheck() {
    const s = this.s, b = s.ball;
    const sp = Math.hypot(b.vx, b.vz);
    if (sp < 10 || b.y < 0.55 || b.y > 1.75 || b.noCtl > 0) return;
    const p = active(s).find((q) => q.role !== 'GK' && q.id !== b.last && q.team !== b.lastTeam && q.downFor <= 0 && Math.hypot(q.x - b.x, q.z - b.z) < 0.75);
    if (!p || rand(s) > 0.16) return;
    const deliberate = rand(s) < 0.5;
    const goalBound = Math.abs(b.x + b.vx) > PITCH.HL - 2 && Math.abs(b.z + b.vz * 0.5) < 6;
    p.yaw = yawTo(-b.vx, -b.vz);
    setAnim(p, deliberate ? 'handball' : 'block', 1.1);
    createIncident(s, { kind: 'handball', offender: p, deliberate, goalBound: goalBound && deliberate, at: { x: p.x, z: p.z }, context: { dogso: false, spa: deliberate && goalBound } });
    b.vx = -b.vx * 0.2 + gauss(s) * 2; b.vz = -b.vz * 0.2 + gauss(s) * 2; b.vy = 1.5; b.noCtl = 0.4; b.last = p.id; b.lastTeam = p.team; s.offsideSnap = null; this.incidentSound();
  }

  private refContact() {
    const s = this.s, b = s.ball, r = s.ref;
    if (b.noCtl > 0 || b.y > 1.85 || Math.hypot(b.x - r.x, b.z - r.z) > 0.5 || Math.hypot(b.vx, b.vz) < 4) return;
    s.obstructions++;
    mark(s, 'positioning', 0, 2, 'positioning', 'The ball struck you.', 'Stay out of passing lanes and anticipate the next ball.');
    const near = active(s).reduce((m, p) => (dist(p, r) < dist(m, r) ? p : m));
    const changed = near.team !== b.lastTeam && dist(near, r) < 6;
    b.vx *= -0.3; b.vz = b.vz * -0.3 + gauss(s); b.noCtl = 0.3; s.offsideSnap = null;
    if (changed) createIncident(s, { kind: 'refTouch', offender: near, team: b.lastTeam, at: { x: r.x, z: r.z } });
    this.sound('impact');
  }

  private checkOut() {
    const s = this.s, b = s.ball, m = 0.11;
    const overGoal = Math.abs(b.x) > PITCH.HL + m, overTouch = Math.abs(b.z) > PITCH.HW + m;
    if (!overGoal && !overTouch) return;
    const end = Math.sign(b.x) || 1;
    const defending: Team = attackDir(s, 0) === end ? 1 : 0;
    if (b.owner !== null) b.owner = null;
    let type: RestartType | 'goal', team: Team, x = clamp(b.x, -PITCH.HL, PITCH.HL), z = clamp(b.z, -PITCH.HW, PITCH.HW);
    if (overGoal && Math.abs(b.z) < PITCH.GOAL_W && b.y < PITCH.GOAL_H) { type = 'goal'; team = other(defending); x = end * PITCH.HL; this.sound('cheer'); squad(s, team).filter((p) => p.role !== 'GK').slice(-4).forEach((p) => setAnim(p, 'celebrate', 6)); }
    else if (overGoal) {
      const corner = b.lastTeam === defending;
      type = corner ? 'corner' : 'goalkick'; team = corner ? other(defending) : defending;
      x = end * (corner ? PITCH.HL - 0.3 : PITCH.HL - PITCH.GA_D); z = corner ? (Math.sign(b.z) || 1) * (PITCH.HW - 0.3) : (Math.sign(b.z) || 1) * 5;
    } else { type = 'throw'; team = other(b.lastTeam); z = Math.sign(b.z) * PITCH.HW; }
    s.outInfo = { type, team, x, z, at: s.t }; s.phase = 'out'; s.offsideSnap = null; s.ifkArm = null; if (s.signal.name === 'ifk') s.signal.name = 'none';
    observeOut(s);
  }

  private samplePosition() {
    const s = this.s, r = s.ref, b = s.ball;
    if (s.mode === 'ar') return;
    const d = Math.hypot(b.x - r.x, b.z - r.z);
    const v = viewOf(s, r.x, r.z, r.yaw, b.x, b.z, [b.owner]);
    let q = d < 3 ? 0.35 : d < 8 ? 0.75 : d <= 22 ? 1 : clamp(1 - (d - 22) / 28, 0, 1);
    q *= v.angle < 1 ? 1 : v.angle < 1.7 ? 0.6 : 0.25;
    s.posSum += q; s.posN++;
    if (s.posN % 20 === 0) {
      const avg = s.posSum / 20; s.posSum = 0;
      mark(s, 'positioning', avg, 1, avg > 0.75 ? 'correct' : 'positioning', `20 s of live play: ${avg > 0.75 ? 'good' : avg > 0.5 ? 'uneven' : 'poor'} positioning (now ${Math.round(d)} m from the ball).`, 'Keep 8–22 m from the ball with it in your field of view.');
    }
  }

  // ---------------------------------------------------------------- stoppages and restarts
  private dead(dt: number) {
    const s = this.s, b = s.ball;
    if (s.phase === 'out') { if (b.owner === null) stepBall(b, dt); const o = s.outInfo!; if (s.t - o.at > 14 && s.t - o.at - dt <= 14) { mark(s, 'control', 0.2, 1, 'incorrect', 'Play was left waiting with the ball out.', 'Signal the restart promptly.'); this.sound('boo'); } }
    if (s.phase === 'restart' && s.restart) this.runRestart(s.restart);
    else if (s.phase === 'stopped' && b.owner === null) { b.vx *= 0.9; b.vz *= 0.9; stepBall(b, dt); }
  }

  private currentCandidates(window = 6): Incident[] { return this.s.incidents.filter((i) => !i.checked && this.s.t - i.t <= window); }

  /** Blow for a stoppage. Records which recent incidents the whistle can refer to. */
  private stopPlay(sound: SoundName) {
    const s = this.s;
    this.sound(sound);
    const list = this.currentCandidates();
    for (const i of list) if (i.response.whistleAt === null) i.response.whistleAt = s.t;
    if (s.phase !== 'live') return;
    const p = this.primary();
    s.stopAt = s.t; s.stopX = clamp(p?.x ?? s.ball.x, -52, 52); s.stopZ = clamp(p?.z ?? s.ball.z, -33.5, 33.5);
    if (!list.length && !s.ars.some((a) => a.flag === 'offside')) this.log('Play stopped.');
    s.phase = 'stopped'; s.advantage = null; s.offsideSnap = null;
    if (s.ball.owner !== null) { const o = s.players[s.ball.owner]; if (o.anim === 'gkholding') setAnim(o, 'move', 0); s.ball.owner = null; s.ball.vx = s.ball.vz = 0; }
    for (const q of active(s)) { q.tx = q.x; q.tz = q.z; }
    this.auto('stop', 0, 0, 1);
    this.maybeProtest();
  }

  primary(): Incident | null {
    const rank = (i: Incident) => (i.ruling.card === 'red' ? 100 : 0) + (i.ruling.restart === 'penalty' ? 80 : 0) + (i.ruling.card === 'yellow' ? 50 : 0) + (i.ruling.offence ? 30 : i.ruling.mustStop ? 20 : 0) + i.t / 1e4;
    const s = this.s;
    return s.incidents.filter((i) => !i.checked && i.facts.kind !== 'dissent' && (i.response.whistleAt !== null ? s.t - i.response.whistleAt < 60 : s.t - i.t <= 6)).sort((a, b) => rank(b) - rank(a))[0] ?? null;
  }

  private award(type: RestartType, team: Team | undefined) {
    const s = this.s;
    if (s.phase === 'halftime' || s.phase === 'fulltime') return;
    if (s.phase === 'live') this.stopPlay('whistleShort');
    const out = s.outInfo;
    let x = s.stopX, z = s.stopZ;
    if (s.restart) { x = s.restart.x; z = s.restart.z; }
    if (out) { x = out.x; z = out.z; }
    const end = (Math.sign(x) || Math.sign(s.ball.x) || 1);
    const defending: Team = attackDir(s, 0) === end ? 1 : 0;
    if (type === 'penalty') { team = other(defending); x = end * (PITCH.HL - PITCH.SPOT); z = 0; }
    if (type === 'corner') { team = other(defending); x = end * (PITCH.HL - 0.3); z = (Math.sign(z) || Math.sign(s.ball.z) || 1) * (PITCH.HW - 0.3); }
    if (type === 'goalkick') { team = defending; x = end * (PITCH.HL - PITCH.GA_D); z = (Math.sign(z) || 1) * 5; }
    const p = this.primary();
    if (team === undefined) team = type === 'drop' ? s.ball.lastTeam : p ? p.team : other(s.ball.lastTeam);
    if (type === 'throw') { z = (Math.sign(z) || 1) * PITCH.HW; }
    else if (type === 'ifk' || type === 'dfk') { x = clamp(x, -51, 51); z = clamp(z, -33, 33); }
    // the ball is placed at the right spot even if the original out-of-play type differs
    if (p) { p.response.restart = type; p.response.team = team; }
    if (out && out.type !== 'goal' && !s.restart) {
      const ok = out.type === type && out.team === team;
      if (!p) mark(s, 'compliance', ok ? 1 : 0, 1, ok ? 'correct' : 'restart', ok ? `${RESTART_LABEL[type]} correctly awarded.` : `Ball out: you gave ${RESTART_LABEL[type]} to ${this.teamName(team)}; correct was ${RESTART_LABEL[out.type]} to ${this.teamName(out.team)}.`, 'Law 9 and Laws 15–17: judge who touched the ball last and which line it crossed.');
    }
    if (out?.type === 'goal' && !s.restart) mark(s, 'compliance', p ? 1 : 0, p ? 1 : 4, p ? 'correct' : 'incorrect', p ? 'Goal disallowed for an offence.' : 'A valid goal was not awarded.', 'Law 10: the whole ball crossed the line between the posts and under the bar.');
    const ars = s.ars.filter((a) => a.flag !== 'down');
    for (const a of ars) a.acked = true;
    if (!p && !out && s.phase === 'stopped' && type !== 'kickoff') mark(s, 'whistle', 0, 2, 'stoppage', 'Play was stopped when there was nothing to penalise.', 'Let play continue unless you are sure. After an inadvertent stoppage the restart is a dropped ball.');
    if (type === 'drop' && inAreaOf(s, 0, x, z)) team = 0; else if (type === 'drop' && inAreaOf(s, 1, x, z)) team = 1;
    this.setRestart(type, team, x, z, p?.id ?? null);
    const dir = attackDir(s, team);
    let dx = dir, dz = 0;
    if (type === 'penalty' || type === 'corner' || type === 'goalkick') { dx = x - s.ref.x; dz = z - s.ref.z; }
    if (SIG_FOR[type]) this.auto(SIG_FOR[type]!, dx, dz, type === 'ifk' ? 99 : 2.5);
    this.log(`${RESTART_LABEL[type]} to ${this.teamName(team)}.`);
    this.say(`${RESTART_LABEL[type]} — ${this.teamName(team)}`);
  }
  teamName(t: Team) { return t === 0 ? this.s.settings.home : this.s.settings.away; }

  setRestart(type: RestartType, team: Team, x: number, z: number, incident: number | null) {
    const s = this.s, prev = s.restart;
    const list = squad(s, team).filter((p) => p.downFor < 1);
    const taker = type === 'goalkick' || (type === 'drop' && inAreaOf(s, team, x, z)) ? keeper(s, team)
      : list.filter((p) => p.role !== 'GK').sort((a, c) => (type === 'penalty' ? c.attrs.technique - a.attrs.technique : dist(a, { x, z }) - dist(c, { x, z })))[0];
    const losing = s.score[team] > s.score[other(team)];
    s.restart = { type, team, x, z, taker: taker.id, setAt: s.t, whistled: false, whistledAt: 0, placed: prev?.placed ?? false, shown: prev?.shown ?? [], delayer: (type === 'throw' || type === 'goalkick') && rand(s) < (losing ? 0.4 : 0.12), countdown: null, incident, encroacher: null };
    // throw-ins, offside and most penalties restart on the signal alone; a taker may ask for the whistle
    const viaSignal = type === 'throw' || (type === 'ifk' && this.offsideCall) || type === 'penalty';
    if (viaSignal) {
      if (type === 'penalty' && rand(s) < 0.25) this.shout(taker, 'Whistle, ref?');
      else { s.restart.whistled = true; s.restart.whistledAt = s.t; }
    }
    this.offsideCall = false;
    s.outInfo = null; s.phase = type === 'kickoff' ? 'ready' : 'restart';
    s.ball.owner = null; s.ball.x = x; s.ball.z = z; s.ball.y = 0.11; s.ball.vx = s.ball.vy = s.ball.vz = 0;
    this.arrange(s.restart);
  }

  private arrange(r: Restart) {
    const s = this.s, d = attackDir(s, r.team), opp = other(r.team);
    const goal = { x: d * PITCH.HL, z: 0 };
    let wall = 0, box = 0;
    for (const p of active(s)) {
      const dp = attackDir(s, p.team);
      let tx = p.hu * 34 * dp + r.x * 0.55, tz = p.hv * 26 + r.z * 0.2;
      if (p.role === 'GK') { tx = -dp * (PITCH.HL - 1); tz = 0; }
      if (r.type === 'kickoff') { tx = (p.hu * 40 - 14) * dp; if (tx * dp > -1) tx = -dp * (2 + Math.abs(p.hv) * 2); if (p.team !== r.team && Math.hypot(tx, tz) < 10) tx = -dp * 10.5; }
      else if (r.type === 'penalty' && p.id !== r.taker && !(p.team === opp && p.role === 'GK')) { tx = d * (PITCH.HL - 19 - (p.id % 4) * 2); tz = ((p.id % 11) - 5) * 4; }
      else if ((r.type === 'corner' || (r.type === 'dfk' && Math.hypot(r.x - goal.x, r.z) < 32)) && p.role !== 'GK') {
        if (r.type === 'dfk' && p.team === opp && wall < 4) { const l = Math.hypot(goal.x - r.x, r.z) || 1; tx = r.x + ((goal.x - r.x) / l) * 9.4 - (r.z / l) * (wall - 1.5) * 0.7; tz = r.z + (-r.z / l) * 9.4 + ((r.x - goal.x) / l) * (wall - 1.5) * -0.7; wall++; }
        else if (box < 12 && p.id % 3 !== 0) { tx = d * (PITCH.HL - 5 - (box % 4) * 3); tz = (((box * 7) % 11) - 5) * 2.4; box++; }
      }
      if (p.id === r.taker) { tx = r.x - d * (r.type === 'throw' ? 0 : 1); tz = r.z + (r.type === 'throw' ? Math.sign(r.z) * 0.4 : 0); }
      else if (r.type !== 'throw' && r.type !== 'kickoff') {
        const min = r.type === 'drop' ? 4.2 : PITCH.R, dd = Math.hypot(tx - r.x, tz - r.z);
        if (p.team === opp && dd < min) { tx = r.x + ((tx - r.x || d) / (dd || 1)) * min; tz = r.z + ((tz - r.z) / (dd || 1)) * min; }
      }
      p.tx = clamp(tx, -52, 52); p.tz = p.id === r.taker ? tz : clamp(tz, -33.5, 33.5);
    }
    // occasionally a defender stands too close
    if ((r.type === 'dfk' || r.type === 'ifk') && !s.scenario && rand(s) < 0.06) {
      const e = squad(s, opp).filter((p) => p.role !== 'GK').sort((a, c) => dist(a, r) - dist(c, r))[0];
      if (e) { e.tx = r.x + d * 3.5; e.tz = r.z; r.encroacher = e.id; }
    }
    const t = s.players[r.taker]; if (t) { t.downFor = 0; }
  }

  private runRestart(r: Restart) {
    const s = this.s, t = s.players[r.taker], age = s.t - r.setAt;
    if (s.scenario && !r.whistled) return; // drills only restart on your whistle
    if (t.sentOff || !t.onPitch) { this.setRestart(r.type, r.team, r.x, r.z, r.incident); return; }
    if (r.type === 'throw') { s.ball.x = t.x; s.ball.z = t.z; s.ball.y = 2.1; if (dist(t, r) < 1.5) setAnim(t, 'throwin', 0.8); }
    const there = Math.hypot(t.x - t.tx, t.z - t.tz) < 1.4;
    if (r.encroacher !== null && age > 3 && !s.incidents.some((i) => !i.checked && i.facts.kind === 'encroach')) createIncident(s, { kind: 'encroach', offender: s.players[r.encroacher] });
    if (r.countdown !== null) {
      const left = COMPETITION.countdownSeconds - (s.t - r.countdown);
      if (left <= 0) {
        this.log('Countdown expired.'); this.sound('whistleShort');
        const opp = other(r.team);
        if (r.type === 'throw') this.setRestart('throw', opp, r.x, r.z, null);
        else this.setRestart('corner', opp, Math.sign(r.x) * (PITCH.HL - 0.3), (Math.sign(r.z) || 1) * (PITCH.HW - 0.3), null);
        s.restart!.delayer = false; return;
      }
      if (r.delayer && left < 1.4) { r.delayer = false; r.whistledAt = s.t - 7; }
    }
    // nothing restarts until the referee blows
    if (!r.whistled) { if (age > 25 && age - 1 / 60 <= 25) mark(s, 'control', 0.4, 1, 'incorrect', 'The restart was left waiting too long.', 'Whistle once players are set.'); return; }
    const since = s.t - r.whistledAt;
    if (r.delayer && since < 7) return; // a time-waster dawdles: you can start the countdown
    const settle = r.type === 'penalty' || r.type === 'corner' || r.type === 'kickoff' ? 2.5 : 0.8;
    if ((since > 0.35 && age > settle && there) || since > 6) this.takeRestart(r);
  }

  /** The ball goes into play. This is the moment the stoppage's decisions become final. */
  private takeRestart(r: Restart) {
    const s = this.s, t = s.players[r.taker], d = attackDir(s, r.team);
    const spot = s.incidents.find((i) => i.id === r.incident);
    if (r.placed && spot && (r.type === 'dfk' || r.type === 'ifk')) { const off = Math.hypot(r.x - spot.x, r.z - spot.z); mark(s, 'compliance', off < 2 ? 1 : off < 5 ? 0.6 : 0.15, 1, off < 2 ? 'correct' : 'restart', `Free kick placed ${off.toFixed(1)} m from where the offence happened.`, 'Law 13: free kicks are generally taken from the place of the offence.'); }
    this.finalize(false);
    this.applyInjuries();
    t.x = r.x - (r.type === 'throw' ? 0 : d * 0.7); t.z = r.z;
    s.phase = 'live'; s.restart = null; s.ball.x = r.x; s.ball.z = r.z;
    if (r.type === 'ifk') s.ifkArm = { taker: t.id };
    else if (s.signal.name === 'ifk') s.signal.name = 'none';
    for (const p of active(s)) p.tackleCool = 1.5;
    if (s.scenario) { s.ball.owner = t.id; return; }
    const mates = squad(s, r.team).filter((p) => p.id !== t.id && p.role !== 'GK');
    if (r.type === 'drop') { s.ball.owner = t.id; return; }
    if (r.type === 'penalty') {
      const side = rand(s) < 0.5 ? -1 : 1, gk = keeper(s, other(r.team));
      this.kicked(t); s.offsideSnap = null; setAnim(t, 'kick', 0.5); setAnim(gk, 'gkdive', 1.2); gk.yaw = yawTo(-d, 0); gk.vz = (rand(s) < 0.5 ? -1 : 1) * 5; gk.downFor = 1.2;
      const speed = 22;
      s.ball.vx = d * speed; s.ball.vz = side * range(s, 1.2, 4.3) * speed / PITCH.SPOT; s.ball.vy = range(s, 0.5, 4); s.ball.last = t.id; s.ball.lastTeam = r.team; s.ball.noCtl = 0.4; s.ball.ctlBlock = t.id; return;
    }
    let target = mates.sort((a, c) => dist(a, r) - dist(c, r))[Math.floor(rand(s) * 3)];
    if (r.type === 'corner') target = mates.filter((p) => Math.abs(p.x - d * 45) < 9 && Math.abs(p.z) < 14)[0] ?? target;
    const l = dist(target, r);
    this.sound('kick');
    if (r.type !== 'goalkick' && r.type !== 'throw' && r.type !== 'corner') { this.kicked(t); } else s.offsideSnap = null;
    const tx = r.type === 'kickoff' ? -d * 12 - r.x : target.x - r.x, tz = r.type === 'kickoff' ? (rand(s) - 0.5) * 16 : target.z - r.z, tl = Math.hypot(tx, tz) || 1;
    const sp = r.type === 'corner' ? passSpeed(l, 8) * 0.85 : passSpeed(tl, 5);
    s.ball.vx = (tx / tl) * sp; s.ball.vz = (tz / tl) * sp; s.ball.vy = r.type === 'corner' ? l * 0.2 : r.type === 'throw' ? 2.5 : 0.2; s.ball.y = r.type === 'throw' ? 2 : 0.11;
    s.ball.last = t.id; s.ball.lastTeam = r.team; s.ball.noCtl = 0.25; s.ball.ctlBlock = t.id; setAnim(t, r.type === 'throw' ? 'throwin' : 'kick', 0.5);
  }

  /** Evaluate incidents whose decisions can no longer change. */
  finalize(all: boolean) {
    const s = this.s;
    for (const i of s.incidents) {
      if (i.checked) continue;
      const a = i.response, age = s.t - i.t;
      const awaiting = a.advantageAt !== null && i.ruling.cardAfterAdvantage !== 'none' && s.phase === 'live';
      if (!all && awaiting) continue;
      if (a.whistleAt !== null || all || age > 8 || s.phase !== 'live') {
        const goal = a.advantageAt !== null && s.log.some((l) => l.text.startsWith(`GOAL ${this.teamName(i.team)}`) && l.clock >= clockText(i.clock));
        evaluateIncident(s, i, goal);
      }
    }
    const r = s.restart;
    if (r && !s.settings.autoSignals && SIG_FOR[r.type] && r.type !== 'drop') {
      const ok = r.shown.includes(SIG_FOR[r.type]!);
      mark(s, 'signals', ok ? 1 : 0, 1, ok ? 'correct' : 'signal', ok ? `Correct ${RESTART_LABEL[r.type].toLowerCase()} signal.` : `No ${RESTART_LABEL[r.type].toLowerCase()} signal (you showed: ${r.shown.join(', ') || 'nothing'}).`, r.type === 'ifk' ? 'Raise an arm straight up and hold it until the ball touches another player.' : 'Point clearly to show the decision and direction.');
    }
  }

  private housekeeping() {
    const s = this.s;
    for (const i of s.incidents) {
      const age = s.t - i.t;
      if (!i.checked && age >= 3 && age - 1 / 60 < 3 && s.phase === 'live' && i.victim !== null) {
        const b = s.ball, holder = b.owner !== null ? s.players[b.owner].team : b.lastTeam;
        const fouled = i.team;
        i.advantageGood = holder === fouled && b.x * attackDir(s, fouled) > -5 && (i.facts.spa || i.facts.dogso);
        const v = s.players[i.victim];
        if (i.ruling.offence && i.response.whistleAt === null && i.response.advantageAt === null) v.frustration = Math.min(1, v.frustration + 0.15);
        if (i.ruling.offence && i.response.whistleAt === null && i.response.advantageAt === null && !i.advantageGood && rand(s) < 0.4) { this.shout(v, 'Ref! That’s a foul!'); this.sound('boo'); }
      }
    }
    if (s.phase === 'live') this.finalize(false);
    for (const p of s.players) if (p.offUntil && s.clock >= p.offUntil && !p.sentOff) { p.offUntil = 0; p.onPitch = true; p.z = -33; this.log(`${label(p)} returns.`); }
    if (s.protest && s.t - s.protest.at > 0) {
      const p = s.players[s.protest.player], r = s.ref;
      if (s.phase !== 'live' && s.t - s.protest.at < 7) { const d = Math.hypot(p.x - r.x, p.z - r.z) || 1; p.tx = r.x + ((p.x - r.x) / d) * 1.6; p.tz = r.z + ((p.z - r.z) / d) * 1.6; if (d < 3 && p.anim === 'move') { p.yaw = yawTo(r.x - p.x, r.z - p.z); setAnim(p, 'argue', 2); } }
      else s.protest = null;
    }
    if (!s.subRequest && !s.scenario && s.clock > 2900 && s.phase !== 'live' && rand(s) < 0.004) {
      const team = (rand(s) < 0.5 ? 0 : 1) as Team;
      const bench = s.players.filter((p) => p.team === team && !p.onPitch && !p.sentOff && !p.offUntil && p.energy === 1 && p.num > 11);
      const out = squad(s, team).filter((p) => p.role !== 'GK').sort((a, c) => a.energy - c.energy)[0];
      const inn = bench.find((p) => p.role === out?.role) ?? bench.find((p) => p.role !== 'GK');
      if (out && inn && s.subsUsed[team] < s.settings.maxSubs) { s.subRequest = { team, out: out.id, in: inn.id, at: s.t }; this.say(`Fourth official: ${this.teamName(team)} request a substitution`); this.sound('voice', 'Substitution request'); }
    }
    if (!s.scenario && s.phase !== 'halftime' && s.phase !== 'fulltime' && ([0, 1] as Team[]).some((t) => s.players.filter((p) => p.team === t && !p.sentOff && (p.onPitch || p.offUntil)).length < COMPETITION.minPlayers)) { s.phase = 'fulltime'; this.log('Match abandoned: fewer than seven players.'); }
  }

  private shout(p: Player, text: string) { p.say = text; p.sayT = 4; this.sound('voice', text); }
  private maybeProtest() {
    const s = this.s;
    if (s.protest || s.scenario || rand(s) > 0.16) return;
    const against = this.primary();
    const off = against ? s.players[against.offender] : null;
    const pool = off ? squad(s, off.team) : active(s);
    const p = pool.sort((a, c) => c.frustration + (1 - c.attrs.discipline) - a.frustration - (1 - a.attrs.discipline))[Math.floor(rand(s) * 2)];
    if (!p || p.downFor > 0) return;
    const heat = (1 - p.attrs.discipline) * 0.7 + p.frustration * 0.5 + rand(s) * 0.4;
    this.startProtest(p, heat > 1.15 ? 2 : heat > 0.75 ? 1 : 0);
  }
  startProtest(p: Player, level: 0 | 1 | 2) {
    const s = this.s;
    const lines = [['Ref, can you explain that one?', 'Come on, ref, he got there first.'], ['That is a disgrace! Every single time! (waving arms, following you)', 'Are you blind?! Book yourself! (clapping sarcastically in your face)'], ['[abusive, insulting language aimed directly at you]', '[personal insults shouted in your face]']];
    this.shout(p, lines[level][Math.floor(rand(s) * 2)]);
    const i = createIncident(s, { kind: 'dissent', offender: p, abusive: level });
    s.protest = { player: p.id, incident: i.id, at: s.t };
  }

  // ---------------------------------------------------------------- referee commands
  command(c: Command) {
    const s = this.s;
    const sel = c.target ?? s.selected;
    const dead = s.phase === 'halftime' || s.phase === 'fulltime';
    switch (c.name) {
      case 'shortWhistle': case 'longWhistle': case 'stop': case 'restart': {
        const long = c.name === 'longWhistle', snd: SoundName = long ? 'whistleLong' : 'whistleShort';
        this.auto('whistle', 0, 0, long ? 1.2 : 0.7);
        if (s.phase === 'halftime') { this.sound(snd); this.secondHalf(); return; }
        if (s.phase === 'fulltime') { this.sound(snd); return; }
        if ((s.phase === 'ready' || s.phase === 'restart') && s.restart) {
          this.sound(snd);
          const r = s.restart;
          if (r.whistled) return;
          r.whistled = true; r.whistledAt = s.t; s.protest = null; s.phase = 'restart';
          return;
        }
        if (s.phase === 'ready') { this.sound(snd); this.setRestart('kickoff', s.kickoffTeam, 0, 0, null); s.restart!.whistled = true; s.restart!.whistledAt = s.t; s.phase = 'restart'; return; }
        if (c.name === 'restart') { this.say('Award a restart first'); return; }
        if (s.phase === 'live') {
          const p = this.primary();
          if (p) { const serious = p.ruling.card === 'red' || p.ruling.restart === 'penalty'; mark(s, 'whistle', serious === long ? 1 : 0.7, 0.4, serious === long ? 'correct' : 'stoppage', serious === long ? 'Whistle strength matched the offence.' : serious ? 'A serious offence deserved a long, strong blast.' : 'A short blast is enough for a routine offence.', 'Vary the whistle to communicate seriousness.', p.id); }
          this.stopPlay(snd);
        } else {
          this.sound(snd);
          if (s.phase === 'out') this.say('No whistle needed: signal the restart (throw-in, goal kick, corner or goal)');
          else if (s.phase === 'stopped') this.say('First choose the restart, then whistle again');
        }
        return;
      }
      case 'dfk': case 'ifk': case 'penalty': case 'drop': case 'goalkick': case 'corner': case 'throw':
        if (dead || s.phase === 'ready') return;
        if ((c.name === 'dfk' || c.name === 'ifk' || c.name === 'throw') && c.team === undefined) { this.say('Choose which team gets it'); return; }
        return this.award(c.name, c.team);
      case 'place': return this.place(c.x ?? s.ref.x, c.z ?? s.ref.z);
      case 'offside': {
        if (dead || s.phase === 'ready') return;
        const p = s.incidents.filter((i) => !i.checked && i.facts.kind === 'offside').pop();
        const flagged = s.ars.find((a) => a.flag === 'offside' || a.flag === 'offsidePos');
        const team = c.team ?? p?.team ?? flagged?.flagTeam ?? other(s.ball.lastTeam);
        if (s.phase === 'live') this.stopPlay('whistleShort');
        if (p) { s.stopX = p.x; s.stopZ = p.z; }
        this.log('Offside.'); this.offsideCall = true; this.award('ifk', team); this.offsideCall = false; return;
      }
      case 'goal': return this.awardGoal();
      case 'advantage': case 'playOn': {
        if (dead) return;
        this.auto(c.name === 'advantage' ? 'advantage' : 'playon', attackDir(s, this.primary()?.team ?? s.ball.lastTeam), 0, 2);
        if (s.phase !== 'live') { this.say('Play is already stopped'); return; }
        const list = this.currentCandidates(4).filter((i) => i.facts.kind !== 'dissent');
        for (const i of list) { if (c.name === 'advantage') i.response.advantageAt = s.t; else i.response.playOnAt = s.t; }
        if (!list.length && c.name === 'advantage') mark(s, 'advantage', 0.4, 0.5, 'advantage', 'Advantage signalled with no recent offence.', 'Signal advantage only when you have seen an offence.');
        for (const a of s.ars) if (a.flag !== 'down' && a.flag !== 'goal') { a.acked = true; mark(s, 'communication', 1, 0.5, 'correct', `You responded to AR${a.id + 1}'s flag.`); }
        this.sound('voice', c.name === 'advantage' ? 'Advantage!' : 'Play on!'); return;
      }
      case 'yellow': case 'red': case 'secondYellow': return this.card(c.name === 'red' ? 'red' : 'yellow', sel, c.name === 'secondYellow');
      case 'select': s.selected = c.target ?? null; return;
      case 'talk': {
        if (sel === null) { this.say('Select a player first (Tab or click)'); return; }
        const p = s.players[sel];
        if (dist(p, s.ref) > 8) { this.say('Move closer to talk to him'); return; }
        const tone = c.tone ?? 'calm';
        this.signal(tone === 'warn' ? 'warning' : 'talk', p.x - s.ref.x, p.z - s.ref.z, 1.8);
        p.frustration = Math.max(0, p.frustration - (tone === 'calm' ? 0.4 : 0.25)); if (tone === 'warn') p.attrs.aggression = Math.max(0.1, p.attrs.aggression - 0.12);
        const mine = s.incidents.filter((i) => !i.checked && i.offender === p.id);
        for (const i of mine) i.response.talked = true;
        if (mine.some((i) => i.facts.kind === 'dissent')) s.protest = null;
        this.shout(p, p.attrs.discipline > 0.55 ? 'Okay, ref. Understood.' : 'Fine… but watch it both ways.');
        this.sound('voice', tone === 'warn' ? 'That is your warning.' : tone === 'explain' ? 'I saw it clearly. Here is why.' : 'Calm down, let’s play.');
        return;
      }
      case 'askAR': { const text = answer(s, c.ar ?? 0, c.topic ?? 'foul'); this.say(text); this.sound('voice', text.replace(/^AR\d: /, '')); const p = this.primary(); if (p && p.view.score < 0.55) mark(s, 'communication', 1, 1, 'correct', 'Consulted an assistant on an incident you were poorly placed to see.', '', p.id); return; }
      case 'ackAR': {
        const up = s.ars.filter((a) => a.flag !== 'down' && !a.acked);
        if (!up.length) { this.say('No flag to acknowledge'); return; }
        for (const a of up) { a.acked = true; mark(s, 'communication', 1, 0.7, 'correct', `Acknowledged AR${a.id + 1}'s flag.`); }
        this.signal('talk', up[0].x - s.ref.x, up[0].z - s.ref.z, 1.2); return;
      }
      case 'watch': this.signal('watch', 0, 0, 1.8); this.say(`Time ${clockText(s.clock)}${s.added ? ` (+${s.added})` : ''} — time lost: about ${Math.ceil(s.lost / 60)} min`); return;
      case 'sub': return this.substitute();
      case 'addedTime': {
        if (dead || s.scenario) return;
        const end = s.half * 2700, n = c.value ?? Math.max(1, Math.ceil(s.lost / 60));
        s.added = n; this.signal('addedtime', 0, 1, 2.5);
        const ideal = Math.max(1, Math.ceil(s.lost / 60)), timely = s.clock > end - 240 && s.clock < end + 30;
        mark(s, 'compliance', (Math.abs(n - ideal) <= 1 ? 0.7 : 0.2) + (timely ? 0.3 : 0), 1.5, Math.abs(n - ideal) <= 1 && timely ? 'correct' : 'incorrect', `Added time ${n} min (time lost about ${ideal} min)${timely ? '' : ', signalled at the wrong moment'}.`, 'Law 7: show the minimum added time at the end of the 45th and 90th minute.');
        this.sound('announce', `Minimum of ${n} minute${n > 1 ? 's' : ''} added time`); return;
      }
      case 'endPeriod': return this.endPeriod();
      case 'var': {
        if (!s.settings.var) { this.say('VAR is not in use in this competition'); return; }
        this.signal('var', 0, 0, 2.5);
        const p = this.primary();
        const material = p && (p.ruling.restart === 'penalty' || p.ruling.card === 'red' || p.response.cards.some((x) => x.color === 'red'));
        this.say(material ? `VAR replay: ${p!.facts.contact ? 'contact' : 'no contact'}, force looks ${p!.facts.force}. Final decision is yours.` : 'VAR: nothing reviewable'); return;
      }
      case 'countdown': {
        const r = s.restart;
        if (!r || (r.type !== 'throw' && r.type !== 'goalkick')) { this.say('Countdown applies to a delayed throw-in or goal kick'); return; }
        const fair = r.delayer;
        r.countdown = s.t; this.signal('countdown', 0, 0, 5);
        mark(s, 'control', fair ? 1 : 0.4, 1, fair ? 'correct' : 'incorrect', fair ? 'Countdown used against a delayed restart.' : 'Countdown started without clear delay.', 'Laws 15–16: count down only when the restart is being delayed.'); return;
      }
      case 'signal': if (c.signal) this.signal(c.signal, c.team !== undefined ? attackDir(s, c.team) : 0, 0, c.signal === 'ifk' ? 99 : 2.5); if (c.signal === 'ifk' && s.signal.name === 'ifk') s.signal.hold = true; return;
    }
  }

  /** The referee chooses exactly where a free kick (or dropped ball) is taken. */
  private place(x: number, z: number) {
    const s = this.s, r = s.restart;
    if (!r || s.phase !== 'restart' || !['dfk', 'ifk', 'drop'].includes(r.type)) { this.say('You can place the ball after awarding a free kick'); return; }
    if (r.whistled) { this.say('You have already whistled for this restart'); return; }
    x = clamp(x, -PITCH.HL + 0.3, PITCH.HL - 0.3); z = clamp(z, -PITCH.HW + 0.3, PITCH.HW - 0.3);
    const defence = other(r.team);
    if (r.type === 'dfk' && inAreaOf(s, defence, x, z)) { this.say('That is inside the penalty area: award a penalty, or place it outside'); return; }
    // an indirect free kick near the goal is taken on the goal area line
    if (r.type === 'ifk' && inAreaOf(s, defence, x, z) && Math.abs(x) > PITCH.HL - PITCH.GA_D && Math.abs(z) < PITCH.GA_W) x = Math.sign(x) * (PITCH.HL - PITCH.GA_D);
    Object.assign(r, { x, z, placed: true, encroacher: null });
    const near = squad(s, r.team).filter((p) => p.role !== 'GK' && p.downFor < 1).sort((a, c) => dist(a, r) - dist(c, r))[0];
    if (near) r.taker = near.id;
    s.ball.x = x; s.ball.z = z; s.ball.y = 0.11; s.ball.vx = s.ball.vy = s.ball.vz = 0;
    this.arrange(r);
    this.say('Ball placed. Whistle when ready');
  }

  private card(color: CardColor, sel: number | null, second: boolean) {
    const s = this.s;
    if (sel === null) { this.say('Select a player first (Tab or click)'); return; }
    const p = s.players[sel];
    if (p.sentOff || (!p.onPitch && !p.offUntil)) return;
    if (second && p.cautions !== 1) { this.say('That player has no previous caution'); return; }
    if (s.phase === 'live') this.stopPlay('whistleShort');
    const second2 = color === 'yellow' && p.cautions >= 1;
    if (color === 'yellow') p.cautions++;
    const final: CardColor = second2 ? 'red' : color;
    // attach to this player's open incident, else it is an unjustified card
    const fit = (i: Incident) => (i.ruling.card === color ? 4 : 0) + (i.response.cards.length ? 0 : 2) + (i.ruling.card !== 'none' ? 1 : 0);
    const inc = s.incidents.filter((i) => !i.checked && i.offender === p.id).sort((a, b) => fit(b) - fit(a))[0];
    if (inc) inc.response.cards.push({ player: p.id, color });
    else { const pr = this.primary(); if (pr) pr.response.cards.push({ player: p.id, color }); else mark(s, 'discipline', 0, 3, 'card', `${color} card to ${label(p)} with no offence to support it.`, 'Identify the offender before showing a card.'); }
    this.signal(second2 ? 'secondyellow' : color, p.x - s.ref.x, p.z - s.ref.z, second2 ? 4 : 2.5);
    setAnim(p, 'carded', 2.5); p.vx = p.vz = 0; s.lost += 25;
    this.log(`${second2 ? 'Second yellow → RED' : color.toUpperCase() + ' card'}: ${label(p)} (${this.teamName(p.team)})`);
    this.say(this.s.log[s.log.length - 1].text);
    if (final === 'red') { p.sentOff = true; p.onPitch = false; this.sound('boo'); if (s.restart?.taker === p.id) this.setRestart(s.restart.type, s.restart.team, s.restart.x, s.restart.z, s.restart.incident); }
    if (s.restart) s.restart.whistled = false;
    if (s.protest?.player === p.id) s.protest = null;
  }

  private awardGoal() {
    const s = this.s;
    if (s.phase !== 'out' && s.phase !== 'live') { this.say('There is no goal to award'); return; }
    const o = s.outInfo, real = o?.type === 'goal';
    const end = Math.sign(s.ball.x) || 1;
    const team: Team = real ? o!.team : attackDir(s, 0) === end ? 0 : 1;
    this.sound('whistleShort'); this.signal('goal', -s.ref.x, -s.ref.z, 2.5);
    const bad = this.primary();
    const clean = real && !(bad && bad.ruling.offence && bad.offender !== null && s.players[bad.offender].team === team && bad.response.advantageAt === null);
    mark(s, 'compliance', clean ? 1 : 0, 4, clean ? 'correct' : 'incorrect', clean ? 'Goal correctly awarded.' : real ? `Goal awarded despite an offence by the scoring team (${bad!.desc}).` : 'Goal awarded when the ball had not wholly crossed the line in the goal.', 'Law 10.');
    s.score[team]++; s.lost += 45;
    this.log(`GOAL ${this.teamName(team)} ${s.score[0]}–${s.score[1]}`); this.say(`Goal: ${this.teamName(team)}`); this.sound('announce', `Goal for ${this.teamName(team)}`);
    s.stopX = 0; s.stopZ = 0; s.outInfo = null; s.phase = 'stopped';
    this.finalize(true);
    for (const a of s.ars) a.acked = true;
    this.setRestart('kickoff', other(team), 0, 0, null); s.phase = 'ready';
  }

  private substitute() {
    const s = this.s, q = s.subRequest;
    if (!q) { this.say('No substitution requested'); return; }
    if (s.phase === 'live') { mark(s, 'compliance', 0, 1, 'incorrect', 'Substitution attempted while the ball was in play.', 'Law 3: substitutions happen during a stoppage.'); this.say('Wait for a stoppage'); return; }
    const out = s.players[q.out], inn = s.players[q.in];
    this.signal('sub', out.x - s.ref.x, out.z - s.ref.z, 2.5);
    if (out.onPitch && !out.sentOff) {
      Object.assign(inn, { onPitch: true, x: 0, z: -34, hu: out.hu, hv: out.hv, role: out.role }); out.onPitch = false; out.energy = 0.99; s.subsUsed[q.team]++; s.lost += 30;
      this.log(`Substitution ${this.teamName(q.team)}: ${label(inn)} for ${label(out)}`); this.sound('announce', `Substitution for ${this.teamName(q.team)}`);
      mark(s, 'communication', 1, 1, 'correct', 'Substitution authorised at a stoppage.');
      if (s.restart) { s.restart.whistled = false; if (s.restart.taker === out.id) this.setRestart(s.restart.type, s.restart.team, s.restart.x, s.restart.z, s.restart.incident); else { const keep = s.restart.setAt; this.arrange(s.restart); s.restart.setAt = keep; } }
    }
    s.subRequest = null;
  }

  private endPeriod() {
    const s = this.s;
    if (s.phase === 'halftime' || s.phase === 'fulltime' || s.scenario) return;
    this.sound(s.half === 1 ? 'whistleDouble' : 'whistleTriple'); this.auto('whistle', 0, 0, 2);
    const min = s.half * 2700 + (s.added ?? Math.ceil(s.lost / 60)) * 60;
    const over = s.clock - min;
    mark(s, 'compliance', over < -30 ? 0 : over > 150 ? 0.4 : 1, 3, over >= -30 && over <= 150 ? 'correct' : 'incorrect', `Half ended at ${clockText(s.clock)} (expected from ${clockText(min)}).`, 'Law 7: play at least the full half plus the announced added time.');
    if (s.added === null) mark(s, 'signals', 0.3, 1, 'signal', 'Added time was never signalled.', 'Show the minimum added time before the half ends.');
    if (s.restart?.type === 'penalty') mark(s, 'compliance', 0, 3, 'incorrect', 'The half ended with a penalty still to be taken.', 'Law 7: allow time for a penalty to be completed.');
    this.finalize(true);
    s.phase = s.half === 1 ? 'halftime' : 'fulltime'; s.restart = null; s.outInfo = null; s.advantage = null; s.protest = null; s.signal.name = 'whistle';
    for (const a of s.ars) { a.flag = 'down'; a.pending = null; }
    this.log(s.half === 1 ? 'Half-time.' : 'Full-time.'); this.sound('announce', s.half === 1 ? 'Half time' : 'Full time');
  }
  private secondHalf() {
    const s = this.s;
    s.half = 2; s.clock = 2700; s.lost = 0; s.added = null;
    for (const p of s.players) { p.energy = Math.min(1, p.energy + (p.onPitch ? 0.25 : 0)); p.downFor = 0; p.anim = 'move'; }
    this.setRestart('kickoff', other(s.kickoffTeam), 0, 0, null); s.phase = 'ready';
    for (const p of active(s)) { p.x = p.tx; p.z = p.tz; }
    this.log('Second half: whistle again to kick off.');
  }

  /** Injured players leave after the restart and may return one minute later (2026/27 off-field protocol). */
  applyInjuries() {
    const s = this.s;
    for (const i of s.incidents) if (i.facts.kind === 'injury' && i.resolved && s.t - i.t < 40) { i.resolved = false; const p = s.players[i.offender]; if (p.role !== 'GK' && !p.offUntil && p.onPitch) { p.onPitch = false; p.offUntil = s.clock + 60; p.downFor = 0; p.anim = 'move'; s.lost += 90; } }
  }
}
export function startMatch(e: MatchEngine) {
  e.setRestart('kickoff', e.s.kickoffTeam, 0, 0, null); e.s.phase = 'ready';
  for (const p of active(e.s)) { p.x = p.tx; p.z = p.tz; }
}
