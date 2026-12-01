// AI main referee, used when the human works as an assistant. Same Intent interface as the human referee.
import type { Command, Intent, MatchState } from '../sim/types';
import { clamp, rand } from '../sim/util';
import { idle, type OfficialController } from './assistant';

export class AIMainReferee implements OfficialController {
  readonly kind = 'ai';
  private handled = new Set<number>(); private wait = 0; private outAt = -1;
  constructor(private s: MatchState) {}
  poll(_: MatchState, dt: number): Intent {
    const s = this.s, i = idle(), r = s.ref, b = s.ball;
    const tx = b.x - 9, tz = b.z - (b.z > -5 ? 12 : -12);
    i.moveX = clamp((tx - r.x) / 4, -1, 1); i.moveZ = clamp((tz - r.z) / 4, -1, 1); i.sprint = Math.hypot(tx - r.x, tz - r.z) > 10; i.yaw = Math.atan2(b.x - r.x, b.z - r.z);
    this.wait -= dt;
    const send = (...c: Command[]) => { i.commands.push(...c); this.wait = 1.2; };
    const mine = s.ars[0]; // the human assistant
    for (const inc of s.incidents) {
      if (this.handled.has(inc.id) || inc.checked || s.t - inc.t < 0.8) continue;
      const flagged = mine.flagAt >= inc.t - 0.5 && ((inc.facts.kind === 'offside' && mine.flag === 'offside') || (inc.facts.kind !== 'offside' && mine.flag === 'foul'));
      if (inc.facts.kind === 'offside' && inc.x > 0 === (s.half === 1 ? inc.offender < 18 : inc.offender >= 18)) { // human's half: follow the flag
        if (flagged) { this.handled.add(inc.id); send({ name: 'offside', team: inc.team }, { name: 'ackAR' }); } else if (s.t - inc.t > 4) this.handled.add(inc.id);
        continue;
      }
      if (!flagged && s.t - inc.t < 1.1) continue;
      this.handled.add(inc.id);
      if (!flagged && rand(s) > 0.35 + inc.view.score * 0.65) continue;
      if (!inc.ruling.offence && !inc.ruling.mustStop) continue;
      if (inc.facts.kind === 'dissent' || inc.facts.kind === 'encroach') { if (inc.ruling.card !== 'none') send({ name: inc.ruling.card, target: inc.offender }); continue; }
      const cmds: Command[] = [{ name: 'shortWhistle' }];
      if (inc.ruling.restart) cmds.push({ name: inc.ruling.restart as Command['name'], team: inc.team });
      if (inc.ruling.card !== 'none') cmds.push({ name: inc.ruling.card, target: inc.offender });
      send(...cmds);
    }
    // a flag with nothing behind it still stops play, as a referee relies on the assistant
    if (s.phase === 'live' && mine.flag === 'offside' && s.t - mine.flagAt > 0.7 && s.t - mine.flagAt < 0.8 && !s.incidents.some((x) => x.facts.kind === 'offside' && s.t - x.t < 5)) send({ name: 'offside', team: mine.flagTeam });
    if (s.subRequest && s.phase !== 'live') i.commands.push({ name: 'sub' });
    if (this.wait <= 0) {
      if (s.phase === 'out' && s.outInfo) {
        const o = s.outInfo; if (this.outAt !== o.at) this.outAt = o.at;
        const mineToCall = (Math.abs(o.x) >= 52 && o.x > 0) || (o.z > 33.9 && o.x > 0);
        const flagged = mine.flag !== 'down' && mine.flagAt >= o.at;
        if (flagged ? s.t - mine.flagAt > 1 : s.t - o.at > (mineToCall ? 5 : 1.5)) send(o.type === 'goal' ? { name: 'goal' } : { name: o.type as Command['name'], team: o.team });
      } else if ((s.phase === 'restart' && !s.restart!.whistled && s.t - s.restart!.setAt > 2.5) || (s.phase === 'ready' && s.t > 2) || s.phase === 'halftime') send({ name: 'shortWhistle' });
      else if (s.phase === 'stopped' && s.t - s.stopAt > 2.5) send({ name: 'drop', team: b.lastTeam });
      else if (s.phase !== 'fulltime' && s.clock > s.half * 2700 - 120 && s.added === null) send({ name: 'addedTime' });
      else if (s.phase !== 'fulltime' && s.added !== null && s.clock > s.half * 2700 + s.added * 60 + 5 && s.restart?.type !== 'penalty') send({ name: 'endPeriod' });
    }
    return i;
  }
}
