// Headless tests: run with `npm test`.
declare const process: { exit(code: number): never };
import { createState, defaultSettings } from '../src/sim/state';
import { MatchEngine, startMatch } from '../src/sim/engine';
import { HumanController, idle, type OfficialController } from '../src/officials/assistant';
import { adjudicate } from '../src/sim/laws';
import { buildReport } from '../src/sim/evaluate';
import type { Command, Facts, MatchState } from '../src/sim/types';

let failed = 0;
const check = (name: string, ok: boolean, extra: unknown = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) failed++; };
const f = (p: Partial<Facts>): Facts => ({ kind: 'tackle', contact: true, force: 'careless', attemptBall: true, deliberate: false, inArea: false, dogso: false, spa: false, abusive: 0, goalBound: false, ...p });
const r = (p: Partial<Facts>) => adjudicate(f(p));
check('careless: DFK, no card', r({}).restart === 'dfk' && r({}).card === 'none');
check('reckless: yellow', r({ force: 'reckless' }).card === 'yellow');
check('excessive: red + penalty in area', r({ force: 'excessive', inArea: true }).card === 'red' && r({ force: 'excessive', inArea: true }).restart === 'penalty');
check('DOGSO outside: red', r({ dogso: true }).card === 'red');
check('DOGSO penalty, playing ball: yellow', r({ dogso: true, inArea: true }).card === 'yellow');
check('DOGSO penalty, holding: red', r({ kind: 'hold', dogso: true, inArea: true, attemptBall: false }).card === 'red');
check('SPA penalty, playing ball: no card', r({ spa: true, inArea: true }).card === 'none');
check('SPA advantage: no card', r({ spa: true }).cardAfterAdvantage === 'none');
check('fair contact is not a foul', !r({ force: 'none' }).offence);
check('dangerous play without contact: IFK', r({ kind: 'highfoot', contact: false }).restart === 'ifk');
check('accidental handball: none', !r({ kind: 'handball' }).offence);
check('keeper 8 seconds: corner', r({ kind: 'gkhold' }).restart === 'corner');
check('simulation: yellow IFK', r({ kind: 'simulation', contact: false }).card === 'yellow');

/** A referee bot: 'perfect' reads the incident data, 'idle' only manages restarts. */
function bot(s: MatchState, perfect: boolean): OfficialController {
  const done = new Set<number>(); let wait = 0; const queue: Command[] = [];
  return {
    kind: 'ai',
    poll(_s, dt) {
      wait -= dt;
      const i = idle();
      const b = s.ball, r = s.ref;
      const tx = b.x - 8, tz = b.z > 0 ? b.z - 11 : b.z + 11;
      i.moveX = Math.max(-1, Math.min(1, (tx - r.x) / 3)); i.moveZ = Math.max(-1, Math.min(1, (tz - r.z) / 3)); i.sprint = Math.hypot(tx - r.x, tz - r.z) > 8; i.yaw = Math.atan2(b.x - r.x, b.z - r.z);
      if (perfect) {
        for (const inc of s.incidents) {
          if (done.has(inc.id) || inc.checked || s.t - inc.t < 0.6) continue;
          const ru = inc.ruling;
          if (inc.facts.kind === 'encroach') { i.commands.push({ name: 'yellow', target: inc.offender }); done.add(inc.id); continue; }
          if (inc.facts.kind === 'dissent') { if (ru.offence) i.commands.push({ name: ru.card as 'yellow', target: inc.offender }); else { r.x = s.players[inc.offender].x; r.z = s.players[inc.offender].z; i.commands.push({ name: 'talk', target: inc.offender }); } done.add(inc.id); continue; }
          done.add(inc.id);
          if (!ru.offence && !ru.mustStop) continue;
          i.commands.push({ name: ru.card === 'red' ? 'longWhistle' : 'shortWhistle' });
          if (ru.restart) i.commands.push({ name: ru.restart as Command['name'], team: inc.team });
          if (ru.card !== 'none') i.commands.push({ name: ru.card, target: inc.offender });
        }
      }
      if (s.subRequest && s.phase !== 'live') i.commands.push({ name: 'sub' });
      if (wait <= 0) {
        if (s.phase === 'out') { const o = s.outInfo!; i.commands.push(o.type === 'goal' ? { name: 'goal' } : { name: o.type as Command['name'], team: o.team }); wait = 1; }
        else if ((s.phase === 'restart' && !s.restart!.whistled && s.t - s.restart!.setAt > 3) || s.phase === 'ready' || s.phase === 'halftime') { i.commands.push({ name: 'shortWhistle' }); wait = 1.5; }
        else if (s.phase === 'stopped' && s.t - s.stopAt > 2) { i.commands.push({ name: 'drop', team: s.ball.lastTeam }); wait = 1; }
        else if (s.phase === 'live' && s.clock > s.half * 2700 - 150 && s.added === null) i.commands.push({ name: 'addedTime' });
        else if ((s.phase === 'live' || s.phase === 'restart') && s.added !== null && s.clock > s.half * 2700 + s.added * 60 + 5 && s.restart?.type !== 'penalty') i.commands.push({ name: 'endPeriod' });
      }
      return i;
    },
  };
}
function play(seed: number, perfect: boolean, maxSteps = 60 * 60 * 60) {
  const s = createState({ ...defaultSettings(), halfMinutes: 5 }, seed, 'match');
  const e = new MatchEngine(s, { main: new HumanController() });
  e.controllers.main = bot(s, perfect);
  startMatch(e);
  let n = 0, outs = 0, prev = '';
  while (s.phase !== 'fulltime' && n++ < maxSteps) { e.step(1 / 60); e.sounds.length = 0; if (s.phase === 'out' && prev !== 'out') outs++; prev = s.phase; }
  return { s, n, outs };
}
let sum = 0, sumIdle = 0;
for (const seed of [1, 2, 3, 4, 5, 6]) {
  const { s, n, outs } = play(seed, true);
  const rep = buildReport(s);
  sum += rep.overall!;
  const kinds: Record<string, number> = {}; for (const i of s.incidents) kinds[i.facts.kind] = (kinds[i.facts.kind] ?? 0) + 1;
  console.log(`seed ${seed}: ${s.phase} sim ${Math.round(n / 60)}s score ${s.score} incidents ${s.incidents.length} offences ${rep.stats.offences} outs ${outs} overall ${rep.overall}`, JSON.stringify(kinds));
  console.log('  ', rep.categories.map((c) => `${c.cat}:${c.score}`).join(' '));
  check(`seed ${seed} reaches full time`, s.phase === 'fulltime');
  check(`seed ${seed} positions finite`, s.players.every((p) => Number.isFinite(p.x + p.z)) && Number.isFinite(s.ball.x + s.ball.y));
  sumIdle += buildReport(play(seed, false).s).overall!;
}
console.log('average perfect', sum / 6, 'average passive', sumIdle / 6);
check('accurate referee scores far above a passive one', sum / 6 > 85 && sum - sumIdle > 6 * 20);

// exact resume: a JSON round trip mid-match must continue identically
{
  const run = (reload: boolean) => {
    const s0 = createState(defaultSettings(), 99, 'match');
    const mk = (s: MatchState) => { const e = new MatchEngine(s, { main: new HumanController() }); e.controllers.main = { kind: 'ai', poll: () => { const i = idle(); if ((s.phase === 'restart' || s.phase === 'ready') && Math.floor(s.t * 60) % 150 === 0) i.commands.push({ name: 'shortWhistle' }); if (s.phase === 'out' && Math.floor(s.t * 60) % 90 === 0) { const o = s.outInfo!; i.commands.push(o.type === 'goal' ? { name: 'goal' } : { name: o.type as Command['name'], team: o.team }); } return i; } }; return e; };
    let e = mk(s0); startMatch(e);
    for (let n = 0; n < 12000; n++) { if (reload && n % 977 === 500) e = mk(JSON.parse(JSON.stringify(e.s))); e.step(1 / 60); }
    return JSON.stringify(e.s);
  };
  check('save/load mid-match is deterministic', run(false) === run(true));
}
if (failed) { console.log(`${failed} FAILED`); process.exit(1); }
console.log('ALL TESTS PASSED');
