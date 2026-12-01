// Grades a human assistant referee: flag accuracy, speed and alignment with the second-last defender.
import type { MatchEngine } from '../sim/engine';
import type { FlagName, Team } from '../sim/types';
import { record } from '../sim/evaluate';
import { arTargetX } from '../officials/assistant';
import { attackDir } from '../sim/util';

export class ARGrader {
  private flags: { flag: FlagName; team?: Team; t: number; used: boolean }[] = [];
  private done = new Set<string>(); private samples: number[] = []; last = '';
  constructor(private e: MatchEngine) { e.onHumanFlag = (_, flag, team) => { if (flag !== 'down') this.flags.push({ flag: flag as FlagName, team, t: e.s.t, used: false }); }; }
  private take(flags: FlagName[], since: number) { const f = this.flags.find((x) => !x.used && flags.includes(x.flag) && x.t >= since - 0.2); if (f) f.used = true; return f; }
  private note(score: number, cat: 'offside' | 'positioning' | 'communication' | 'compliance' | 'foul', text: string, advice: string) { this.last = `${score > 0.7 ? '✔' : '✘'} ${text}`; record(this.e.s, cat, score, cat === 'positioning' ? 1 : 2, score > 0.7 ? 'correct' : cat === 'offside' ? 'offside' : cat === 'positioning' ? 'positioning' : 'incorrect', text, advice); }
  update(dt: number) {
    const s = this.e.s, a = s.ars[0];
    if (s.phase === 'live' && Math.floor(s.t) !== Math.floor(s.t - dt)) {
      this.samples.push(Math.max(0, 1 - Math.max(0, Math.abs(a.x - arTargetX(s, 0)) - 0.8) / 6));
      if (this.samples.length >= 15) { const v = this.samples.reduce((x, y) => x + y, 0) / this.samples.length; this.samples = []; this.note(v, 'positioning', `Alignment over 15 s: ${Math.round(v * 100)}%.`, 'Stay level with the second-last defender or the ball, whichever is nearer the goal line.'); }
    }
    for (const i of s.incidents) {
      const key = `i${i.id}`; if (this.done.has(key)) continue;
      const myOffside = i.facts.kind === 'offside' && attackDir(s, s.players[i.offender].team) === 1;
      const nearFoul = i.facts.kind !== 'offside' && i.facts.kind !== 'dissent' && i.ruling.offence && Math.hypot(i.x - a.x, i.z - a.z) < 16;
      if (!myOffside && !nearFoul) continue;
      const f = this.take([myOffside ? 'offside' : 'foul'], i.t);
      if (f) { this.done.add(key); const d = f.t - i.t; this.note(d < 2.5 ? 1 : 0.7, myOffside ? 'offside' : 'foul', `${myOffside ? 'Offside' : 'Foul'} flagged after ${d.toFixed(1)} s.`, ''); }
      else if (s.t - i.t > 4.5) { this.done.add(key); this.note(0, myOffside ? 'offside' : 'foul', `Missed: ${i.desc}.`, i.ruling.why); }
    }
    const o = s.outInfo;
    if (o) {
      const key = `o${o.at}`, mine = o.x > 0 && (Math.abs(o.x) >= 52 || o.z > 33.9);
      if (mine && !this.done.has(key)) {
        const f = this.take(['throw', 'goalkick', 'corner', 'goal'], o.at);
        if (f) { this.done.add(key); const ok = f.flag === o.type && (o.type !== 'throw' || f.team === o.team); this.note(ok ? 1 : 0, 'compliance', ok ? `Correct ${o.type} signal.` : `Wrong signal: it was ${o.type}${o.type === 'throw' ? ` to ${this.e.teamName(o.team)}` : ''}.`, 'Judge the last touch and which line the whole ball crossed.'); }
        else if (s.t - o.at > 4.5) { this.done.add(key); this.note(0, 'communication', `No signal for a ${o.type} in your area.`, 'Signal promptly whenever the ball leaves play in your area.'); }
      }
    }
    for (const f of this.flags) if (!f.used && s.t - f.t > 1.5) { f.used = true; if (f.flag === 'offside') this.note(0, 'offside', 'Offside flag with no offside offence.', 'Wait for involvement; level is onside.'); else if (f.flag === 'foul') this.note(0.2, 'foul', 'Foul flag with no offence nearby.', 'Flag only clear offences in your area.'); }
  }
}
