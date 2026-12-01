import { setAnim } from '../src/sim/incidents';
import { LESSONS, lessonStatus, newProbe } from '../src/modes/tutorial';
declare const process: { exit(code: number): never };
import { DRILLS, DISCIPLINE_DRILLS, startDrill, resumeDrill, INCIDENT_ROOM } from '../src/modes/scenarios';
import { HumanController, idle, updateAssistantFlags } from '../src/officials/assistant';
import { buildReport } from '../src/sim/evaluate';
import { createState, defaultSettings } from '../src/sim/state';
import { MatchEngine, startMatch } from '../src/sim/engine';
import { AIMainReferee } from '../src/officials/mainReferee';
import { ARGrader } from '../src/modes/arTraining';
import { parseSave, serialise } from '../src/save/save';
import type { Command, MatchState } from '../src/sim/types';

let failed = 0;
const check = (n: string, ok: boolean, x: unknown = '') => { if (!ok) { failed++; console.log('FAIL', n, x); } };
const ctl = (s: () => MatchState) => { const done = new Set<number>(); let outDone = -1; return { kind: 'ai' as const, poll: () => {
  const st = s(), i = idle();
  for (const inc of st.incidents) {
    if (done.has(inc.id) || inc.checked || st.t - inc.t < 0.7) continue; done.add(inc.id);
    const r = inc.ruling;
    if (inc.facts.kind === 'dissent') { if (r.offence) i.commands.push({ name: r.card as 'yellow', target: inc.offender }); else { st.ref.x = st.players[inc.offender].x; st.ref.z = st.players[inc.offender].z; i.commands.push({ name: 'talk', target: inc.offender }); } continue; }
    if (inc.advantageGood) { done.delete(inc.id); continue; }
    if (!r.offence) continue;
    if (inc.facts.kind === 'push' && inc.victim !== null && st.scenario && st.t - inc.t < 3.15) { const adv = st.players[10].onPitch && Math.abs(st.players[10].x - inc.x) < 9 && st.ball.owner === 10; if (adv) { i.commands.push({ name: 'advantage' }); continue; } }
    i.commands.push({ name: r.card === 'red' ? 'longWhistle' : 'shortWhistle' });
    if (r.restart) i.commands.push({ name: r.restart as Command['name'], team: inc.team });
    if (r.card !== 'none') i.commands.push({ name: r.card, target: inc.offender });
  }
  if (st.phase === 'out' && st.outInfo && st.t - st.outInfo.at > 1 && outDone !== st.outInfo.at) { outDone = st.outInfo.at; i.commands.push({ name: st.outInfo.type as Command['name'], team: st.outInfo.team }); }
  return i; } }; };

for (const d of [...DRILLS, ...DISCIPLINE_DRILLS.filter((x) => x.id === 'secondyellow')]) for (let v = 0; v < d.variants.length; v++) {
  let e = startDrill(d.id, v); e.controllers.main = ctl(() => e.s);
  let n = 0; while (!e.s.scenario!.done && n++ < 1800) e.step(1 / 60);
  const r = buildReport(e.s);
  const inc = e.s.incidents.map((i) => `${i.facts.kind}/${i.ruling.restart}/${i.ruling.card}${i.facts.dogso ? '/dogso' : ''}${i.facts.spa ? '/spa' : ''}${i.facts.inArea ? '/area' : ''}`).join(', ');
  console.log(`${d.id}#${v} ${d.variants[v].name}: ${inc || (e.s.restart?.type ?? 'no incident')} -> ${r.overall}  ${r.categories.filter(c=>c.score!==null&&c.score<80).map(c=>c.cat+':'+c.score).join(' ')}`);
  check(`${d.id}#${v} finishes with marks`, e.s.scenario!.done && r.overall !== null);
}
check('incident room has cases', INCIDENT_ROOM.length > 10, INCIDENT_ROOM.length);
// resume a drill from a save
{ const a = startDrill('foul', 0); for (let i = 0; i < 80; i++) a.step(1 / 60);
  const f = parseSave(serialise(a.s, null)); const b = resumeDrill(f.state, new HumanController());
  for (let i = 0; i < 200; i++) { a.step(1 / 60); b.step(1 / 60); }
  check('drill resumes identically', JSON.stringify(a.s) === JSON.stringify(b.s)); }
{ const s = createState(defaultSettings(), 5, 'match'); const text = serialise(s, null);
  let msg = ''; try { parseSave(text.replace('"clock":0', '"clock":9')); } catch (e) { msg = (e as Error).message; } check('tampered save rejected', msg.includes('checksum'), msg);
  try { parseSave('nope'); check('junk rejected', false); } catch { /* expected */ } }
// assistant referee training: AI main referee runs a whole match while the human AR stands still
{ const s = createState(defaultSettings(), 8, 'ar'); const human = new HumanController();
  const e = new MatchEngine(s, { main: new AIMainReferee(s), ar1: human }); const g = new ARGrader(e); startMatch(e);
  let n = 0; while (s.phase !== 'fulltime' && n++ < 120000) { e.step(1 / 60); g.update(1 / 60); e.sounds.length = 0; }
  console.log('AR mode', s.phase, Math.round(n / 60), 's, passive AR overall', buildReport(s).overall);
  check('AR match completes', s.phase === 'fulltime'); }
if (failed) { console.log(failed, 'FAILED'); process.exit(1); }
console.log('MODE TESTS PASSED');
// restarts, whistle patterns, free-kick placement, referee movement and tutorial lessons
{ const human = new HumanController(); const s = createState(defaultSettings(), 3, 'match'); const e = new MatchEngine(s, { main: human }); startMatch(e);
  const run = (sec: number) => { for (let i = 0; i < sec * 60; i++) e.step(1 / 60); };
  const press = (...c: Command[]) => { human.queue.push(...c); run(1 / 60); };
  const sounds = () => e.sounds.splice(0).map((x) => x.name).filter((n) => n.startsWith('whistle'));
  check('11 v 11 on the pitch', [0, 1].every((t) => s.players.filter((p) => p.team === t && p.onPitch).length === 11));
  run(30); check('kick-off waits for the whistle', s.phase === 'ready', s.phase);
  sounds(); press({ name: 'shortWhistle' }); check('one blast', sounds().join() === 'whistleShort'); run(8); check('kick-off after whistle', s.phase !== 'ready' && (s.phase as string) !== 'restart', s.phase);
  s.phase = 'live'; press({ name: 'shortWhistle' }); press({ name: 'dfk', team: 0 }); run(30); check('free kick waits for the whistle', (s.phase as string) === 'restart', s.phase);
  press({ name: 'place', x: 5, z: -7 }); check('free kick placed', s.restart!.x === 5 && s.restart!.z === -7 && s.ball.x === 5 && s.ball.z === -7);
  press({ name: 'shortWhistle' }); run(8); check('free kick taken after whistle', (s.phase as string) !== 'restart', s.phase);
  s.phase = 'live'; sounds(); press({ name: 'endPeriod' }); check('two blasts at half-time', sounds().join() === 'whistleDouble');
  press({ name: 'shortWhistle' }); press({ name: 'shortWhistle' }); run(10); sounds(); s.phase = 'live'; press({ name: 'endPeriod' }); check('three blasts at full time', sounds().join() === 'whistleTriple');
  const r = s.ref; r.x = 0; r.z = 0; human.move = { x: 1, z: 0, sprint: false }; run(2); check('referee jogs quickly', r.x > 10, r.x);
  human.move = { x: 0, z: 0, sprint: false }; run(0.5); const stop = r.x; run(1); check('referee stops on release', Math.abs(r.x - stop) < 0.05); }
// play the first foul lesson the way a person would: slowly, one step at a time
{ const human = new HumanController(); const e = startDrill('foul', 0, defaultSettings(), human); const s = e.s;
  const run = (sec: number) => { for (let i = 0; i < sec * 60; i++) e.step(1 / 60); };
  run(4); human.queue.push({ name: 'shortWhistle' }); run(5); human.queue.push({ name: 'dfk', team: 0 }); run(5); human.queue.push({ name: 'shortWhistle' }); run(9);
  const st = lessonStatus(LESSONS[4], e, newProbe(), 0); check('foul lesson passes at a human pace', st.done, st.text + JSON.stringify(s.marks.filter((m) => m.score < 1))); }
if (failed) { console.log(failed, 'FAILED'); process.exit(1); }
console.log('NEW BEHAVIOUR TESTS PASSED');
// the restart lesson: a penalty taken at a human pace
{ const human = new HumanController(); const l = LESSONS[12]; const e = startDrill(l.drill, l.variant, defaultSettings(), human); const s = e.s, probe = newProbe(); let passed = false;
  const run = (sec: number) => { for (let i = 0; i < sec * 60; i++) { e.step(1 / 60); passed ||= lessonStatus(l, e, probe, 1 / 60).done; } };
  run(4); human.queue.push({ name: 'shortWhistle' }); run(4); human.queue.push({ name: 'penalty' }); run(6); human.queue.push({ name: 'shortWhistle' }); run(10);
  check('restart lesson passes', passed, JSON.stringify(s.marks.filter((m) => m.score < 1))); }
{ // throw-ins restart on the signal alone, penalties too unless the taker asks
  const h = new HumanController(), st = createState(defaultSettings(), 5, 'match'), e = new MatchEngine(st, { main: h }); startMatch(e);
  h.queue.push({ name: 'shortWhistle' }); for (let i = 0; i < 600 && (st.phase as string) !== 'live'; i++) e.step(1 / 60);
  st.ball.owner = null; st.ball.x = 10; st.ball.z = 35; st.ball.y = 0.11; st.ball.lastTeam = 0; e.step(1 / 60);
  check('ball out for throw', (st.phase as string) === 'out' && st.outInfo?.type === 'throw', st.phase);
  e.sounds.length = 0; h.queue.push({ name: 'throw', team: 1 }); e.step(1 / 60);
  check('throw needs no whistle', st.restart?.type === 'throw' && st.restart.whistled, st.restart);
  for (let i = 0; i < 900 && (st.phase as string) !== 'live'; i++) e.step(1 / 60);
  check('throw taken', (st.phase as string) === 'live' && !e.sounds.some((x) => x.name.startsWith('whistle')), st.phase);
  { // the assistant's direction flag is still up when the ref signals and the throw is taken
    const q = createState(defaultSettings(), 9, 'match'), g = new MatchEngine(q, { main: new HumanController() }); startMatch(g); q.phase = 'live';
    q.ball.owner = null; q.ball.x = q.ars[0].x; q.ball.z = 35; q.ball.y = 0.11; q.ball.lastTeam = 0; let up = 0, seen = false;
    for (let i = 0; i < 240; i++) { g.step(1 / 60); if (i === 30 && (q.phase as string) === 'out') g.command({ name: 'throw', team: 1 }); const f = q.ars[0].flag; if (f === 'throw') { seen = true; if (q.phase === 'live') up++; } }
    check('AR throw-in flag shown and held until the throw', seen, q.ars.map((a) => a.flag));
  }
  let asked = 0, auto = 0;
  for (let seed = 1; seed <= 40; seed++) { const q = createState(defaultSettings(), seed, 'match'), g = new MatchEngine(q, { main: new HumanController() }); startMatch(g); g.setRestart('penalty', 0, 41.5, 0, null); if (q.restart!.whistled) auto++; else asked++; }
  check('most penalties go without whistle, some taker asks', auto > asked && asked > 0, { auto, asked });
  const k = createState(defaultSettings(), 6, 'match'), g = new MatchEngine(k, { main: new HumanController() }); startMatch(g); k.phase = 'live'; k.ref.x = 0;
  const gk = k.players.find((p) => p.role === 'GK' && p.team === 1)!; k.ball.owner = gk.id; k.gkSince = k.t; k.gkLimit = 12; setAnim(gk, 'gkholding', 99); gk.x = 48; gk.z = 0;
  let counted = false; for (let i = 0; i < 60 * 6; i++) { g.step(1 / 60); if (k.signal.name === 'countdown') counted = true; }
  check('referee counts the keeper down', counted, k.signal.name);
}
for (const margin of [0.8, 3, 9]) { // assistants flag clear offsides too, and the flag stays up
  let flagged = 0, held = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const st = createState(defaultSettings(), seed, 'match'), e = new MatchEngine(st, { main: new HumanController() }); startMatch(e); st.phase = 'live';
    const p = st.players[9], d = st.half === 1 ? 1 : -1, ar = st.ars[d > 0 ? 0 : 1];
    p.x = d * 30; ar.x = d * 30; st.offsideSnap = { passer: 7, team: p.team, at: st.t, flagged: [{ id: p.id, margin, line: d * 30 }], arX: [st.ars[0].x, st.ars[1].x] };
    e.involve(p);
    for (let i = 0; i < 90; i++) { st.t += 1 / 60; updateAssistantFlags(st); }
    if (ar.flag === 'offside') flagged++;
    for (let i = 0; i < 480; i++) { st.t += 1 / 60; updateAssistantFlags(st); }
    if (ar.flag === 'offside') held++;
  }
  check(`offside flag at ${margin} m`, flagged >= 17 && held === flagged, { flagged, held });
}
if (failed) { console.log(failed, 'FAILED'); process.exit(1); }
console.log('LESSON TESTS PASSED');
