import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createState, defaultSettings } from '../sim/state';
import { MatchEngine, startMatch } from '../sim/engine';
import type { MatchSettings, MatchState } from '../sim/types';
import { LAWS, EDITION, RESTART_LABEL } from '../sim/laws';
import { adjudicate } from '../sim/laws';
import { HumanController } from '../officials/assistant';
import { AIMainReferee } from '../officials/mainReferee';
import { DRILLS, DISCIPLINE_DRILLS, INCIDENT_ROOM, startDrill, resumeDrill, drillInfo } from '../modes/scenarios';
import { LESSONS } from '../modes/tutorial';
import { LEVELS, careerSettings, newCareer, recordMatch, type Career } from '../modes/career';
import { Recorder } from '../modes/recorder';
import { frameOf, type Frame } from '../gl/frame';
import { ENVIRONMENTS, STADIUMS } from '../gl/stadium';
import { Scene } from '../gl/scene';
import { buildReport, describeRuling } from '../sim/evaluate';
import { getSave, parseSave, type SaveFile } from '../save/save';
import { MatchView, type Session } from './MatchView';
import { ReportView } from './Report';
import { Replay } from './Replay';
import { DEFAULT_KEYS, KEY_LABELS, keyName, loadCareer, loadLessons, loadSettings, write, type Action, type Settings } from './store';

type Run = { session: Session; key: number; origin: string; drill?: { id: string; v: number }; recorded?: boolean };
const seed = () => (Math.random() * 2 ** 31) | 0;

function useRoute() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener('popstate', f); return () => removeEventListener('popstate', f); }, []);
  return [path, (p: string) => { history.pushState({}, '', p); setPath(p); }] as const;
}

/** Slow broadcast pan over a stadium behind the menus. */
function Backdrop({ quality }: { quality: Settings['quality'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let id = 0;
    try {
      const scene = new Scene(ref.current!, 'night', 0, quality);
      const s = createState(defaultSettings(), 3, 'match'), e = new MatchEngine(s, { main: new AIMainReferee(createState(defaultSettings(), 3, 'match')) });
      e.controllers.main = new AIMainReferee(s); startMatch(e);
      let last = performance.now();
      const loop = (now: number) => { const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now; e.step(dt || 0.016); e.sounds.length = 0; scene.render(frameOf(s), { mode: 'broadcast', yaw: 0, pitch: 0, zoom: 0.85, focus: { x: s.ball.x * 0.6, z: 0 } }, 0, now / 1000); id = requestAnimationFrame(loop); };
      id = requestAnimationFrame(loop);
    } catch { /* menus still work without WebGL */ }
    return () => cancelAnimationFrame(id);
  }, [quality]);
  return <canvas ref={ref} className="backdrop" />;
}

export function App() {
  const [path, go] = useRoute();
  const [settings, setSettings] = useState(loadSettings);
  const [career, setCareer] = useState<Career>(loadCareer);
  const [lessons, setLessons] = useState<number[]>(loadLessons);
  const [match, setMatch] = useState<MatchSettings>(defaultSettings);
  const [run, setRun] = useState<Run | null>(null);
  const [report, setReport] = useState<{ s: MatchState; rec: Recorder; note?: string } | null>(null);
  const [auto, setAuto] = useState<SaveFile | null>(null);
  const [error, setError] = useState('');
  const saveSettings = (s: Settings) => { setSettings(s); write('settings', s); };
  const saveCareer = (c: Career) => { setCareer(c); write('career', c); };
  useEffect(() => { if (path === '/') getSave('auto').then((t) => setAuto(t ? parseSave(t) : null)).catch(() => setAuto(null)); }, [path, run]);

  const launch = (session: Session, origin: string, drill?: Run['drill']) => { setError(''); setRun({ session, origin, drill, key: Date.now() }); go('/play'); };
  const newGame = (cfg: MatchSettings, mode: 'match' | 'career' | 'ar') => {
    const s = createState(cfg, seed(), mode), human = new HumanController();
    if (mode === 'career') s.ref.stamina = 0.6 + career.fitness / 250;
    const engine = new MatchEngine(s, mode === 'ar' ? { main: new AIMainReferee(s), ar1: human } : { main: human });
    startMatch(engine);
    launch({ engine, human, career: mode === 'career' ? career : null }, mode === 'career' ? '/career' : '/');
  };
  const drill = (id: string, v: number, origin: string) => { const human = new HumanController(); launch({ engine: startDrill(id, v, { ...defaultSettings(), environment: match.environment, stadium: match.stadium }, human), human, career: null }, origin, { id, v }); };
  const lesson = (n: number) => { const l = LESSONS[n], human = new HumanController(); launch({ engine: startDrill(l.drill, l.variant, { ...defaultSettings(), autoSignals: !l.manual }, human), human, career: null, lesson: n }, '/tutorial'); };
  const load = (f: SaveFile) => {
    try {
      const s = structuredClone(f.state), human = new HumanController();
      if (f.career) saveCareer(f.career);
      const engine = s.scenario ? resumeDrill(s, human) : new MatchEngine(s, s.mode === 'ar' ? { main: new AIMainReferee(s), ar1: human } : { main: human });
      if (s.phase === 'fulltime') { setReport({ s, rec: new Recorder() }); go('/report'); return; }
      launch({ engine, human, career: f.career }, '/', s.scenario ? { id: s.scenario.id, v: s.scenario.variant } : undefined);
    } catch (e) { setError((e as Error).message); }
  };
  const loadFile = (file?: File) => { if (file) file.text().then((t) => load(parseSave(t))).catch((e: Error) => setError(e.message)); };
  const finish = (rec: Recorder) => {
    const s = run!.session.engine.s; let note: string | undefined;
    s.phase = 'fulltime'; run!.session.engine.finalize(true);
    if (s.mode === 'career') { const r = recordMatch(run!.session.career ?? career, buildReport(s), s); saveCareer(r.career); note = r.message; }
    setReport({ s, rec, note }); setRun(null); go('/report');
  };

  if (path === '/play' && run) return (
    <MatchView key={run.key} session={run.session} settings={settings} onExit={() => { setRun(null); go(run.origin); }} onFinish={finish}
      onRetry={() => (run.session.lesson !== undefined ? lesson(run.session.lesson) : drill(run.drill!.id, run.drill!.v, run.origin))}
      onNext={() => {
        const n = run.session.lesson;
        if (n !== undefined) { const done = [...new Set([...lessons, n])]; setLessons(done); write('lessons', done); if (n + 1 < LESSONS.length) lesson(n + 1); else { setRun(null); go('/tutorial'); } }
        else if (run.drill) drill(run.drill.id, (run.drill.v + 1) % drillInfo(run.drill.id, 0).drill.variants.length, run.origin);
      }} />
  );
  if (path === '/report' && report) return <ReportView s={report.s} clips={report.rec.clips} quality={settings.quality} note={report.note} onClose={() => go('/')} />;

  const page = (title: string, body: ReactNode, wide = false) => (
    <div className="root"><Backdrop quality="low" /><div className={`screen ${wide ? '' : 'narrow'}`}><header><h1>{title}</h1><button onClick={() => go('/')}>Main menu</button></header>{error && <p className="error">{error}</p>}{body}</div></div>
  );
  const select = (label: string, value: string | number, options: [string | number, string][], on: (v: string) => void) => <label>{label}<select value={value} onChange={(e) => on(e.target.value)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;
  const setM = (p: Partial<MatchSettings>) => setMatch({ ...match, ...p });
  const matchForm = <div className="form">
    <label>Home team<input value={match.home} maxLength={24} onChange={(e) => setM({ home: e.target.value })} /></label>
    <label>Away team<input value={match.away} maxLength={24} onChange={(e) => setM({ away: e.target.value })} /></label>
    {select('Half length (real minutes)', match.halfMinutes, [3, 5, 10, 20, 45].map((v) => [v, v === 45 ? '45 (real time)' : `${v}`]), (v) => setM({ halfMinutes: +v }))}
    {select('Conditions', match.environment, Object.keys(ENVIRONMENTS).map((k) => [k, k[0].toUpperCase() + k.slice(1)]), (v) => setM({ environment: v as MatchSettings['environment'] }))}
    {select('Stadium', match.stadium, STADIUMS.map((n, i) => [i, n]), (v) => setM({ stadium: +v }))}
    {select('Match temperature', match.difficulty, [[1, 'Calm'], [2, 'Competitive'], [3, 'Heated'], [4, 'Derby']], (v) => setM({ difficulty: +v }))}
    {select('Substitutes allowed', match.maxSubs, [[3, '3'], [5, '5'], [7, '7']], (v) => setM({ maxSubs: +v }))}
    {select('Referee signals', String(match.autoSignals), [['true', 'Automatic'], ['false', 'Manual (assessed)']], (v) => setM({ autoSignals: v === 'true' }))}
    {select('VAR', String(match.var), [['false', 'Not in use'], ['true', 'Available (basic)']], (v) => setM({ var: v === 'true' }))}
  </div>;
  const drillList = (list: typeof DRILLS, origin: string) => <div className="grid">{list.map((d) => <button key={d.id} className="tile" onClick={() => drill(d.id, Math.floor(Math.random() * d.variants.length), origin)}><b>{d.title}</b><span>{d.brief}</span><small>{d.variants.length} situations</small></button>)}</div>;

  if (path === '/new') return page('New match', <>{matchForm}<button className="primary" onClick={() => newGame(match, 'match')}>Walk out onto the pitch</button></>);
  if (path === '/ar') return page('Assistant referee training', <><p>Run the line as AR1: hold alignment with the second-last defender, flag offsides, fouls near you and the ball leaving play.</p>{matchForm}<button className="primary" onClick={() => newGame(match, 'ar')}>Take the flag</button></>);
  if (path === '/academy') return page('Training Academy', drillList(DRILLS, '/academy'), true);
  if (path === '/discipline') return page('Penalty and disciplinary training', drillList(DISCIPLINE_DRILLS, '/discipline'), true);
  if (path === '/incidents') return page('Incident Room', <IncidentRoom settings={settings} />, true);
  if (path === '/tutorial') return page('Tutorial', <><p>{lessons.length} of {LESSONS.length} lessons completed.</p><button className="primary" onClick={() => lesson(LESSONS.findIndex((_, i) => !lessons.includes(i)) === -1 ? 0 : LESSONS.findIndex((_, i) => !lessons.includes(i)))}>{lessons.length ? 'Continue tutorial' : 'Start tutorial'}</button><div className="grid">{LESSONS.map((l, i) => <button key={l.title} className="tile" onClick={() => lesson(i)}><b>{i + 1}. {l.title}</b><small>{lessons.includes(i) ? '✔ Completed' : 'Not yet completed'}</small></button>)}</div></>, true);
  if (path === '/career') {
    const l = LEVELS[career.level];
    return page('Career', <>
      <ol className="ladder">{LEVELS.map((x, i) => <li key={x.name} className={i === career.level ? 'on' : i < career.level ? 'ok' : ''}>{x.name}</li>)}</ol>
      <p>Next appointment: <b>{l.name}</b>, {l.half}-minute halves, {l.env}. Promotion needs a {l.need}+ average over three matches, consistency and fitness. Fitness: {career.fitness}/100.</p>
      <button className="primary" onClick={() => newGame(careerSettings(career, match), 'career')}>Accept appointment</button>
      <button onClick={() => { if (confirm('Erase your career progress?')) saveCareer(newCareer()); }}>Restart career</button>
      {career.history.length > 0 && <table><thead><tr><th>#</th><th>Level</th><th>Overall</th><th>Fouls</th><th>Positioning</th><th>Comms</th><th>km</th></tr></thead><tbody>{career.history.map((h, i) => <tr key={i}><td>{i + 1}</td><td>{LEVELS[h.level].name}</td><td>{h.overall}</td><td>{h.foul}</td><td>{h.positioning}</td><td>{h.communication}</td><td>{h.km.toFixed(2)}</td></tr>)}</tbody></table>}
    </>);
  }
  if (path === '/load') return page('Load save', <><label className="file">Choose a save file (.json)<input type="file" accept=".json,application/json" onChange={(e) => loadFile(e.target.files?.[0])} /></label>
    <button onClick={() => getSave('manual').then((t) => { if (t) load(parseSave(t)); else setError('No manual save in this browser yet.'); }).catch((e: Error) => setError(e.message))}>Load last manual save from this browser</button></>);
  if (path === '/laws') return page('Laws of the Game', <><p>Edition used by the simulator: <b>{EDITION}</b>. These are summaries; the official text is at <a href="https://www.theifab.com/laws/latest/" target="_blank" rel="noreferrer">theifab.com</a>.</p>{LAWS.map((l) => <details key={l.n}><summary>Law {l.n}: {l.title}</summary><p>{l.summary}</p></details>)}</>);
  if (path === '/settings') return page('Settings', <SettingsPage settings={settings} save={saveSettings} />);

  const item = (label: string, to: string, sub: string) => <button className="menu-item" onClick={() => go(to)}><b>{label}</b><span>{sub}</span></button>;
  return (
    <div className="root"><Backdrop quality={settings.quality === 'low' ? 'low' : 'medium'} />
      <main className="menu">
        <h1>THE MIDDLE<small>3D football referee simulator</small></h1>
        {error && <p className="error">{error}</p>}
        {!lessons.length && <button className="menu-item primary" onClick={() => go('/tutorial')}><b>First time? Start the tutorial</b><span>13 lessons on the pitch</span></button>}
        <button className="menu-item" disabled={!auto} onClick={() => auto && load(auto)}><b>Continue Match</b><span>{auto ? `${auto.state.settings.home} ${auto.state.score[0]}–${auto.state.score[1]} ${auto.state.settings.away}` : 'No autosave yet'}</span></button>
        {item('New Match', '/new', 'Full match with two assistants')}{item('Career Mode', '/career', LEVELS[career.level].name)}{item('Training Academy', '/academy', 'Focused drills')}{item('Incident Room', '/incidents', 'Review and decide')}{item('Penalty & Discipline', '/discipline', 'DOGSO, SPA, misconduct')}{item('Assistant Referee Training', '/ar', 'Run the line')}{item('Load Save', '/load', 'Resume from a file')}{item('Tutorial', '/tutorial', `${lessons.length}/${LESSONS.length} complete`)}{item('Laws of the Game', '/laws', EDITION.slice(-7))}{item('Settings', '/settings', 'Controls, audio, graphics')}
      </main>
    </div>
  );
}

function IncidentRoom({ settings }: { settings: Settings }) {
  const [open, setOpen] = useState<{ n: number; frames: Frame[]; s: MatchState } | null>(null);
  const [a, setA] = useState({ offence: '', restart: 'none', team: '0', card: 'none' });
  const [shown, setShown] = useState(false);
  const pick = (n: number) => {
    const c = INCIDENT_ROOM[n], e = startDrill(c.drill, c.variant), rec: Frame[] = [];
    for (let i = 0; i < 6.5 * 60; i++) { e.step(1 / 60); if (i % 3 === 0) rec.push(structuredClone(frameOf(e.s))); }
    setOpen({ n, frames: rec, s: e.s }); setA({ offence: '', restart: 'none', team: '0', card: 'none' }); setShown(false);
  };
  if (!open) return <div className="grid">{INCIDENT_ROOM.map((_, i) => <button key={i} className="tile" onClick={() => pick(i)}><b>Incident {i + 1}</b><span>Review the footage and rule on it</span></button>)}</div>;
  const inc = open.s.incidents[0];
  const truth = inc?.ruling ?? adjudicate({ kind: 'tackle', contact: false, force: 'none', attemptBall: true, deliberate: false, inArea: false, dogso: false, spa: false, abusive: 0, goalBound: false });
  const rows: [string, string, string][] = [['Offence', a.offence === 'yes' ? 'Yes' : 'No', truth.offence ? 'Yes' : 'No'], ['Restart', a.restart === 'none' ? 'Play on' : RESTART_LABEL[a.restart as 'dfk'], truth.restart ? RESTART_LABEL[truth.restart] : 'Play on'], ...(inc && truth.restart ? [['Awarded to', a.team === '0' ? open.s.settings.home : open.s.settings.away, inc.team === 0 ? open.s.settings.home : open.s.settings.away] as [string, string, string]] : []), ['Card', a.card, truth.card]];
  const sel = (k: keyof typeof a, label: string, opts: [string, string][]) => <label>{label}<select value={a[k]} disabled={shown} onChange={(e) => setA({ ...a, [k]: e.target.value })}>{opts.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;
  return <div>
    <button onClick={() => setOpen(null)}>← All incidents</button>
    <Replay key={open.n} frames={open.frames} focus={inc ?? { x: 31, z: 8 }} env={open.s.settings.environment} stadium={0} quality={settings.quality} />
    <p>{open.s.settings.home} play in red and attack to the right of the broadcast view.</p>
    <div className="form">{sel('offence', 'Was there an offence?', [['', 'Choose…'], ['yes', 'Yes'], ['no', 'No']])}{sel('restart', 'Restart', [['none', 'Play on'], ['dfk', 'Direct free kick'], ['ifk', 'Indirect free kick'], ['penalty', 'Penalty kick'], ['drop', 'Dropped ball']])}{sel('team', 'To', [['0', open.s.settings.home], ['1', open.s.settings.away]])}{sel('card', 'Card', [['none', 'none'], ['yellow', 'yellow'], ['red', 'red']])}</div>
    {!shown ? <button className="primary" disabled={!a.offence} onClick={() => setShown(true)}>Submit decision</button> :
      <div className="card"><table><thead><tr><th /><th>You</th><th>Correct</th></tr></thead><tbody>{rows.map(([k, y, c]) => <tr key={k} className={y === c ? 'ok' : 'no'}><td>{k}</td><td>{y}</td><td>{c}</td></tr>)}</tbody></table>
        <p>{inc ? <><b>{inc.desc}.</b> {describeRuling(open.s, inc)} {truth.why} ({truth.law})</> : 'No offence: the attacker was level or behind the second-last opponent when the ball was played (Law 11), or nothing punishable happened.'}</p>
        <button onClick={() => pick((open.n + 1) % INCIDENT_ROOM.length)}>Next incident</button></div>}
  </div>;
}

function SettingsPage({ settings, save }: { settings: Settings; save: (s: Settings) => void }) {
  const [binding, setBinding] = useState<Action | null>(null);
  useEffect(() => {
    if (!binding) return;
    const f = (e: KeyboardEvent) => {
      e.preventDefault(); setBinding(null);
      if (e.code === 'Escape') return;
      const keys = { ...settings.keys }, clash = (Object.keys(keys) as Action[]).find((k) => keys[k] === e.code);
      if (clash) keys[clash] = keys[binding];
      keys[binding] = e.code; save({ ...settings, keys });
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [binding, settings]);
  const range = (label: string, value: number, max: number, on: (v: number) => void) => <label>{label}<input type="range" min={0} max={max} step={0.05} value={value} onChange={(e) => on(+e.target.value)} /></label>;
  return <>
    <div className="form">
      <label>Graphics quality<select value={settings.quality} onChange={(e) => save({ ...settings, quality: e.target.value as Settings['quality'] })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      <label>Assistant flag buzzer and HUD alert<select value={String(settings.flagAlert)} onChange={(e) => save({ ...settings, flagAlert: e.target.value === 'true' })}><option value="true">On (like a flag buzzer)</option><option value="false">Off: watch the flags</option></select></label>
      {range('Mouse sensitivity', settings.sensitivity, 3, (v) => save({ ...settings, sensitivity: Math.max(0.1, v) }))}
      {(['master', 'whistle', 'crowd', 'effects', 'voice'] as const).map((k) => <div key={k}>{range(`${k[0].toUpperCase() + k.slice(1)} volume`, settings.volumes[k], 1, (v) => save({ ...settings, volumes: { ...settings.volumes, [k]: v } }))}</div>)}
    </div>
    <h2>Keyboard controls</h2>
    <div className="keys">{(Object.keys(KEY_LABELS) as Action[]).map((a) => <button key={a} onClick={() => setBinding(a)}>{KEY_LABELS[a]}<kbd>{binding === a ? 'press a key…' : keyName(settings.keys[a])}</kbd></button>)}</div>
    <button onClick={() => save({ ...settings, keys: DEFAULT_KEYS })}>Reset controls</button>
  </>;
}
