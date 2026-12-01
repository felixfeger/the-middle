import { COMPETITION } from '../sim/laws';
import { useEffect, useRef, useState } from 'react';
import type { MatchEngine } from '../sim/engine';
import type { Command, CommandName, SignalName, Team } from '../sim/types';
import { Scene, type CameraMode } from '../gl/scene';
import { frameOf } from '../gl/frame';
import { Audio } from '../audio/audio';
import { HumanController } from '../officials/assistant';
import { ARGrader } from '../modes/arTraining';
import { Recorder } from '../modes/recorder';
import { LESSONS, lessonStatus, mistakes, newProbe } from '../modes/tutorial';
import { drillInfo } from '../modes/scenarios';
import { describeRuling } from '../sim/evaluate';
import { clockText, dist, wrap, yawTo } from '../sim/util';
import { serialise, putSave, download } from '../save/save';
import type { Career } from '../modes/career';
import { keyName, type Action, type Settings } from './store';
import { Explain } from './Report';
import { Replay } from './Replay';

export interface Session { engine: MatchEngine; human: HumanController; lesson?: number; career: Career | null }
type Menu = null | { kind: 'team'; cmd: CommandName; signalOnly?: boolean } | { kind: 'talk'; player: number } | { kind: 'ar'; ar: 0 | 1 };
const STEP = 1 / 60;
const DECISIONS: [CommandName, string][] = [['dfk', 'Direct FK'], ['ifk', 'Indirect FK'], ['penalty', 'Penalty'], ['offside', 'Offside'], ['throw', 'Throw-in'], ['goalkick', 'Goal kick'], ['corner', 'Corner'], ['goal', 'Goal'], ['drop', 'Drop ball']];
const WHISTLE: [CommandName, string][] = [['shortWhistle', 'Short'], ['longWhistle', 'Long'], ['stop', 'Stop play'], ['advantage', 'Advantage'], ['playOn', 'Play on'], ['restart', 'Restart'], ['endPeriod', 'End half']];
const CARDS: [CommandName, string][] = [['yellow', 'Yellow'], ['red', 'Red'], ['secondYellow', '2nd yellow']];
const ADMIN: [CommandName, string][] = [['ackAR', 'Ack flag'], ['watch', 'Watch'], ['sub', 'Substitution'], ['addedTime', 'Added time'], ['countdown', 'Countdown'], ['var', 'VAR']];
const SIGNALS: [SignalName, string][] = [['dfk', 'Direct FK'], ['ifk', 'Indirect FK'], ['advantage', 'Advantage'], ['penalty', 'Penalty'], ['goalkick', 'Goal kick'], ['corner', 'Corner'], ['throw', 'Throw-in'], ['playon', 'Play on'], ['warning', 'Warning'], ['sub', 'Substitution'], ['addedtime', 'Added time'], ['var', 'VAR'], ['fourth', '4th official'], ['none', 'Lower arm']];
/** Physical key code, with a fallback for keyboards that report none. */
const codeOf = (e: KeyboardEvent) => e.code || (e.key === ' ' ? 'Space' : e.key.length === 1 ? `Key${e.key.toUpperCase()}` : e.key);
const AR_KEYS: [string, string, Command][] = [['KeyF', 'Offside flag', { name: 'flag', flag: 'offside' }], ['KeyG', 'Foul flag', { name: 'flag', flag: 'foul' }], ['Digit1', 'Throw: home', { name: 'flag', flag: 'throw', team: 0 }], ['Digit2', 'Throw: away', { name: 'flag', flag: 'throw', team: 1 }], ['KeyY', 'Goal kick', { name: 'flag', flag: 'goalkick' }], ['KeyU', 'Corner', { name: 'flag', flag: 'corner' }], ['KeyO', 'Goal', { name: 'flag', flag: 'goal' }], ['KeyX', 'Lower flag', { name: 'flag', flag: 'down' }]];

export function MatchView({ session, settings, onExit, onFinish, onRetry, onNext }: { session: Session; settings: Settings; onExit: () => void; onFinish: (clips: Recorder) => void; onRetry: () => void; onNext: () => void }) {
  const { engine, human, lesson } = session, s = engine.s, isAR = s.mode === 'ar', drill = !!s.scenario, L = lesson !== undefined ? LESSONS[lesson] : null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [, setTick] = useState(0);
  const [menu, setMenu] = useState<Menu>(null);
  const [paused, setPaused] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [panel, setPanel] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [status, setStatus] = useState({ text: '', done: false });
  const [review, setReview] = useState(false);
  const rec = useRef(new Recorder());
  const ui = useRef({ keys: new Set<string>(), yaw: isAR ? Math.PI : s.ref.yaw, pitch: 0.12, zoom: 1, cam: (isAR ? 'ar' : 'third') as CameraMode, menu: null as Menu, paused, speed, probe: newProbe(), labels: [] as { x: number; y: number; text: string }[], fps: 60 });
  Object.assign(ui.current, { menu, paused, speed });

  const send = (c: Command) => { ui.current.probe.commands.add(c.name); if (c.name === 'signal' && c.signal) ui.current.probe.signals.add(c.signal); human.queue.push(c); };
  /** Team-directed decisions first ask which way to point. */
  const decide = (name: CommandName, signalOnly = false) => {
    if (signalOnly) { const sig = (name === 'playOn' ? 'playon' : name) as SignalName; return send({ name: 'signal', signal: sig, team: ['dfk', 'throw', 'advantage'].includes(name) ? s.ball.lastTeam : undefined }); }
    if (name === 'dfk' || name === 'ifk' || name === 'throw') return setMenu({ kind: 'team', cmd: name });
    send({ name });
  };
  const chooseTeam = (team: Team) => { const m = ui.current.menu; if (m?.kind === 'team') { send({ name: m.cmd, team }); setMenu(null); } };

  const placeHere = () => send({ name: 'place', x: s.ref.x + Math.sin(ui.current.yaw) * 1.2, z: s.ref.z + Math.cos(ui.current.yaw) * 1.2 });
  const nearby = () => s.players.filter((p) => p.onPitch && !p.sentOff && dist(p, s.ref) < 22).sort((a, b) => dist(a, s.ref) + Math.abs(wrap(yawTo(a.x - s.ref.x, a.z - s.ref.z) - s.ref.yaw)) * 6 - dist(b, s.ref) - Math.abs(wrap(yawTo(b.x - s.ref.x, b.z - s.ref.z) - s.ref.yaw)) * 6).slice(0, 8);
  const interact = () => {
    const ar = s.ars.find((a) => dist(a, s.ref) < 6);
    if (ar) return setMenu({ kind: 'ar', ar: ar.id });
    const p = s.selected !== null ? s.players[s.selected] : nearby()[0];
    if (!p) return;
    send({ name: 'select', target: p.id }); setMenu({ kind: 'talk', player: p.id });
  };

  useEffect(() => {
    let scene: Scene;
    try { scene = new Scene(canvas.current!, s.settings.environment, s.settings.stadium, settings.quality); } catch (e) { setError((e as Error).message); return; }
    const audio = new Audio(settings.volumes), u = ui.current, K = settings.keys;
    const grader = isAR ? new ARGrader(engine) : null;
    const canPlace = () => s.phase === 'restart' && !!s.restart && !s.restart.whistled && ['dfk', 'ifk', 'drop'].includes(s.restart.type);
    let id = 0, last = performance.now(), acc = 0, hud = 0, autosave = 0, finished = false;
    const flags = [s.ars[0].flag, s.ars[1].flag];
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const held = (a: Action) => u.keys.has(K[a]);
      if (held('follow') && !isAR) { u.yaw += wrap(yawTo(s.ball.x - s.ref.x, s.ball.z - s.ref.z) - u.yaw) * Math.min(1, dt * 7); }
      const turn = (u.keys.has('ArrowLeft') ? 1 : 0) - (u.keys.has('ArrowRight') ? 1 : 0);
      if (turn && !isAR && !u.paused) { u.yaw = wrap(u.yaw + turn * 2.6 * dt); u.probe.looked += Math.abs(turn) * 2.6 * dt; }
      const f = (held('forward') ? 1 : 0) - (held('back') ? 1 : 0), r = (held('right') ? 1 : 0) - (held('left') ? 1 : 0);
      const sprint = held('sprint') || u.keys.has('ShiftRight');
      if (isAR) human.move = { x: r, z: 0, sprint };
      else { human.move = { x: Math.sin(u.yaw) * f - Math.cos(u.yaw) * r, z: Math.cos(u.yaw) * f + Math.sin(u.yaw) * r, sprint }; human.yaw = u.yaw; }
      s.paused = u.paused;
      if (!u.paused) {
        acc = Math.min(0.15, acc + dt * u.speed); // never spiral if the machine falls behind
        while (acc >= STEP) {
          engine.step(STEP); grader?.update(STEP); acc -= STEP;
          if (rec.current.due(s.t)) rec.current.add(frameOf(s));
          if (L) { const st = lessonStatus(L, engine, u.probe, STEP); u.probe.cameras.add(u.cam); if (st.done) (u as { passed?: boolean }).passed = true; (u as { status?: typeof st }).status = (u as { passed?: boolean }).passed ? { ...st, done: true } : st; }
        }
        for (const i of s.incidents) rec.current.cut(i.id, i.t, i.x, i.z, s.t);
        autosave += dt; if (autosave > 15 && s.mode !== 'scenario') { autosave = 0; void putSave('auto', serialise(s, session.career)).catch(() => {}); }
      }
      for (const snd of engine.sounds.splice(0)) audio.play(snd.name, snd.text);
      s.ars.forEach((a, i) => { if (a.flag !== flags[i]) { if (!isAR && settings.flagAlert && a.flag !== 'down' && flags[i] === 'down') audio.play('bounce'); flags[i] = a.flag; } });
      const goalDist = 52.5 - Math.abs(s.ball.x);
      audio.update(dt, s.phase === 'live' ? Math.max(0, 1 - goalDist / 30) : 0.1, !u.paused);
      scene.render(frameOf(s), { mode: u.cam, yaw: u.yaw, pitch: u.pitch, zoom: u.zoom, refId: isAR ? 101 : 100, spot: !isAR && canPlace() ? s.restart! : undefined }, audio.excitement, now / 1000);
      u.fps = scene.fps;
      if (L?.markers) { const m = L.markers[u.probe.marker]; const p = m && scene.project(m[0], 0.1, m[1]); u.labels = p ? [{ x: p.x, y: p.y, text: '◎' }] : []; } else u.labels = [];
      for (const p of s.players) if (p.say && p.onPitch && dist(p, s.ref) < 25) { const q = scene.project(p.x, 2.3, p.z); if (q) u.labels.push({ x: q.x, y: q.y, text: p.say }); }
      if (s.phase === 'fulltime' && !finished && !drill) { finished = true; setTimeout(() => onFinish(rec.current), 3500); }
      if (now - hud > 100) { hud = now; setTick((t) => t + 1); const st = (u as { status?: { text: string; done: boolean } }).status; if (st) setStatus(st); }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);

    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'SELECT') return;
      audio.start();
      if (e.metaKey || e.ctrlKey) { u.keys.clear(); return; } // browser shortcuts swallow the key release
      const code = codeOf(e), a = (Object.keys(K) as Action[]).find((k) => K[k] === code);
      if (code === 'Tab' || code === 'Space' || code.startsWith('Arrow') || e.altKey || a) e.preventDefault();
      if ((e.target as HTMLElement).tagName === 'BUTTON' && !u.paused) (e.target as HTMLElement).blur();
      if (code === 'Escape') { u.keys.clear(); if (u.menu) setMenu(null); else setPaused((p) => !p); return; }
      // the newest direction always wins, so a missed key release can never leave you running
      const opposite: Partial<Record<Action, Action>> = { forward: 'back', back: 'forward', left: 'right', right: 'left' };
      if (a && opposite[a]) u.keys.delete(K[opposite[a]!]);
      u.keys.add(code);
      if (e.repeat || u.paused) return;
      if (u.menu) {
        const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(code);
        if (n >= 0) { const m = u.menu; if (m.kind === 'team' && n < 2) chooseTeam(n as Team); else if (m.kind === 'talk') { send({ name: 'talk', target: m.player, tone: (['calm', 'explain', 'warn'] as const)[n] }); setMenu(null); } else if (m.kind === 'ar') { send({ name: 'askAR', ar: m.ar, topic: (['offside', 'foul', 'out'] as const)[n] }); setMenu(null); } return; }
      }
      if (a === 'camera' && !isAR) { const modes: CameraMode[] = ['third', 'first', 'tactical']; u.cam = modes[(modes.indexOf(u.cam) + 1) % 3]; return; }
      if (isAR) { const k = AR_KEYS.find((x) => x[0] === code); if (k) send(k[2]); return; }
      if (!a) return;
      if (['forward', 'back', 'left', 'right', 'sprint', 'follow'].includes(a)) return;
      if (a === 'select') { const list = nearby(); const i = list.findIndex((p) => p.id === s.selected); if (list.length) send({ name: 'select', target: list[(i + 1) % list.length].id }); }
      else if (a === 'interact') interact();
      else if (a === 'context') send({ name: 'shortWhistle' });
      else if (a === 'askAR1' || a === 'askAR2') setMenu({ kind: 'ar', ar: a === 'askAR1' ? 0 : 1 });
      else if (a === 'placeBall') placeHere();
      else decide(a as CommandName, e.altKey);
    };
    const up = (e: KeyboardEvent) => { if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt') u.keys.clear(); else u.keys.delete(codeOf(e)); };
    const blur = () => { u.keys.clear(); };
    const hidden = () => { u.keys.clear(); if (document.hidden) { setPaused(true); if (s.mode !== 'scenario') void putSave('auto', serialise(s, session.career)).catch(() => {}); } };
    let drag: { x: number; y: number; moved: number } | null = null;
    const c = canvas.current!;
    const mdown = (e: MouseEvent) => { audio.start(); drag = { x: e.clientX, y: e.clientY, moved: 0 }; };
    const mmove = (e: MouseEvent) => {
      const locked = document.pointerLockElement === c;
      if (!locked && !drag) return;
      const dx = locked ? e.movementX : e.clientX - drag!.x, dy = locked ? e.movementY : e.clientY - drag!.y;
      if (drag) { drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; }
      u.yaw = wrap(u.yaw - dx * 0.0035 * settings.sensitivity); u.pitch = Math.max(-0.2, Math.min(0.9, u.pitch + dy * 0.0025 * settings.sensitivity));
      u.probe.looked += Math.abs(dx) * 0.0035;
    };
    const mup = (e: MouseEvent) => {
      if (drag && drag.moved < 5 && e.target === c) {
        const locked = document.pointerLockElement === c, box = c.getBoundingClientRect();
        const mx = locked ? box.width / 2 : e.clientX - box.left, my = locked ? box.height / 2 : e.clientY - box.top;
        let best: number | null = null, bd = canPlace() ? 22 : 60;
        for (const p of s.players) { if (!p.onPitch) continue; const q = scene.project(p.x, 1, p.z); if (q) { const d = Math.hypot(q.x - mx, q.y - my); if (d < bd) { bd = d; best = p.id; } } }
        if (best !== null) send({ name: 'select', target: best });
        else if (canPlace() && !u.paused) { const g = scene.groundAt(mx, my); if (g) send({ name: 'place', x: g.x, z: g.z }); }
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => { u.zoom = Math.max(0.5, Math.min(2.6, u.zoom * (e.deltaY < 0 ? 1.1 : 0.91))); u.probe.zoomed = true; e.preventDefault(); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur); window.addEventListener('contextmenu', blur); document.addEventListener('pointerlockchange', blur); document.addEventListener('visibilitychange', hidden);
    c.addEventListener('mousedown', mdown); window.addEventListener('mousemove', mmove); window.addEventListener('mouseup', mup); c.addEventListener('wheel', wheel, { passive: false });
    (window as unknown as { __refsim: unknown }).__refsim = { engine, ui: u };
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); window.removeEventListener('contextmenu', blur); document.removeEventListener('pointerlockchange', blur); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('mousemove', mmove); window.removeEventListener('mouseup', mup); c.removeEventListener('mousedown', mdown); c.removeEventListener('wheel', wheel); if ('speechSynthesis' in window) speechSynthesis.cancel(); };
  }, [engine]);

  const save = async (file: boolean) => {
    const text = serialise(s, session.career);
    if (file) download(`referee-save-${s.settings.home.replace(/\W+/g, '-')}-${clockText(s.clock).replace(':', '-')}.json`, text);
    try { await putSave('manual', text); await putSave('auto', text); setSaved(file ? 'Saved and downloaded.' : 'Saved in this browser.'); } catch { setSaved(file ? 'Downloaded. Browser storage is unavailable.' : 'Browser storage is unavailable: use Download.'); }
  };
  const sel = s.selected !== null ? s.players[s.selected] : null;
  const arrow = (team: Team) => { const d = (team === 0) === (s.half === 1) ? 1 : -1, y = ui.current.yaw, right = -d * Math.cos(y), ahead = d * Math.sin(y); return Math.abs(right) > Math.abs(ahead) ? (right > 0 ? '→' : '←') : ahead > 0 ? '↑' : '↓'; };
  const k = (a: Action) => keyName(settings.keys[a]);
  const btn = ([n, label]: [CommandName, string]) => <button key={n} onClick={() => decide(n)}>{label}<kbd>{n in settings.keys ? k(n as Action) : ''}</kbd></button>;
  const done = s.scenario?.done;
  /** What the referee has to do to get play going again. */
  const prompt = () => s.phase === 'ready' ? `Blow your whistle (${k('context')}) to kick off`
    : s.phase === 'restart' && s.restart && !s.restart.whistled ? `Blow your whistle (${k('context')}) to restart`
      : s.phase === 'out' && s.outInfo?.type === 'throw' ? `Throw-in: no whistle, just signal. Press ${k('throw')}, then 1 or 2 for the direction`
      : s.phase === 'out' ? `Ball out: ${k('throw')} throw-in · ${k('goalkick')} goal kick · ${k('corner')} corner · ${k('goal')} goal`
        : s.phase === 'stopped' ? `Choose the restart: ${k('dfk')} direct · ${k('ifk')} indirect · ${k('penalty')} penalty · ${k('drop')} drop ball`
          : s.phase === 'halftime' ? `Half-time: whistle (${k('context')}) to set up the second half` : '';
  const gkCount = s.gkSince >= 0 && s.phase === 'live' ? Math.ceil(COMPETITION.gkSeconds - (s.t - s.gkSince)) : 99;
  const offsideUp = settings.flagAlert && !isAR && s.phase === 'live' ? s.ars.find((a) => a.flag === 'offside') : undefined;
  if (error) return <div className="screen"><h1>3D could not start</h1><p>{error}</p><button onClick={onExit}>Back</button></div>;
  return (
    <div className="match">
      <canvas ref={canvas} />
      {ui.current.labels.map((l, i) => <div key={i} className={l.text === '◎' ? 'ring' : 'bubble'} style={{ left: l.x, top: l.y }}>{l.text}</div>)}
      <div className="scoreboard"><span className="t0">{s.settings.home}</span><b>{s.score[0]} – {s.score[1]}</b><span className="t1">{s.settings.away}</span><time>{drill ? 'DRILL' : clockText(s.clock)}{s.added !== null && ` +${s.added}`}</time></div>
      <div className="officials">
        <div><b>{isAR ? 'You: AR1' : 'Referee'}</b> {isAR ? s.ars[0].flag.toUpperCase() : { ready: 'Ready for kick-off: whistle', live: 'Ball in play', out: 'Ball out of play', stopped: 'Play stopped: decide', restart: s.restart?.whistled ? 'Restart being taken' : 'Whistle to restart', halftime: 'Half-time: whistle to resume', fulltime: 'Full time' }[s.phase]}
          {!isAR && <i className="stamina"><i style={{ width: `${s.ref.stamina * 100}%` }} /></i>}</div>
        {!isAR && s.ars.map((a) => <div key={a.id} className={settings.flagAlert && a.flag !== 'down' ? 'up' : ''}><b>AR{a.id + 1}</b> {settings.flagAlert && a.flag !== 'down' ? 'Flag raised: look' : 'In position'}</div>)}
        {s.subRequest && !isAR && <div className="up">Substitution requested ({k('sub')})</div>}
      </div>
      <div className="log">{s.log.slice(-5).map((l, i) => <div key={i}><b>{l.clock}</b> {l.text}</div>)}</div>
      {!isAR && !paused && !done && !menu && gkCount <= 5 && gkCount > -1 && <div className="prompt">Goalkeeper has held the ball: {Math.max(gkCount, 0)} s of 8<small>{k('corner')} awards the corner if he goes over eight seconds</small></div>}
      {!isAR && !paused && !done && !menu && offsideUp && <div className="prompt">AR{offsideUp.id + 1} has raised the flag for offside<small>{k('offside')} gives offside (indirect free kick, no whistle to restart). {k('playOn')} waves the flag down.</small></div>}
      {!isAR && !paused && !done && !menu && prompt() && <div className="prompt">{prompt()}{s.phase === 'restart' && !s.restart?.whistled && ['dfk', 'ifk', 'drop'].includes(s.restart?.type ?? '') && <small>Click the pitch to move the ball, or press {k('placeBall')} to place it just in front of you</small>}</div>}
      {s.t - engine.toastAt < 4 && <div className="toast">{engine.toast}</div>}
      {isAR && <div className="toast ar">{(engine as unknown as object) && s.marks.length ? s.marks[s.marks.length - 1].text : 'Stay level with the second-last defender.'}</div>}
      {sel && !isAR && <div className="player"><b>#{sel.num} {sel.name}</b><br />{sel.team === 0 ? s.settings.home : s.settings.away} · {sel.role}<br />{sel.cautions > 0 && <span className="yc">■ {sel.cautions} caution </span>}{sel.sentOff && <span className="rc">Sent off </span>}{Math.round(dist(sel, s.ref))} m away<div><button onClick={interact}>Talk <kbd>{k('interact')}</kbd></button></div></div>}
      <div className="tools">
        <button onClick={() => setPaused(true)}>Menu <kbd>Esc</kbd></button>
        {!drill && [0.5, 1, 1.5, 2].map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => setSpeed(v)}>{v}×</button>)}
        <button onClick={() => canvas.current?.requestPointerLock()}>Mouse look</button>
        <span className="fps">{Math.round(ui.current.fps)} fps</span>
        <button className={panel ? 'on' : ''} onClick={() => setPanel(!panel)}>Commands</button>
      </div>
      {panel && !isAR && <div className="commands">
        <div><h4>Whistle & play</h4>{WHISTLE.map(btn)}</div><div><h4>Decisions</h4>{DECISIONS.map(btn)}</div><div><h4>Discipline</h4>{CARDS.map(btn)}</div>
        <div><h4>Officials</h4><button onClick={() => setMenu({ kind: 'ar', ar: 0 })}>Ask AR1<kbd>{k('askAR1')}</kbd></button><button onClick={() => setMenu({ kind: 'ar', ar: 1 })}>Ask AR2<kbd>{k('askAR2')}</kbd></button>{ADMIN.map(btn)}</div>
        <div><h4>Signals only (Alt + key)</h4>{SIGNALS.map(([n, label]) => <button key={n} onClick={() => send({ name: 'signal', signal: n, team: s.ball.lastTeam })}>{label}</button>)}</div>
      </div>}
      {isAR && <div className="commands ar"><div><h4>Flag (A / D move along the line)</h4>{AR_KEYS.map(([code, label, c]) => <button key={code} onClick={() => send(c)}>{label}<kbd>{keyName(code)}</kbd></button>)}</div></div>}
      {!panel && !isAR && <div className="hint">{k('context')} whistle · {k('advantage')} advantage · {k('dfk')}/{k('ifk')}/{k('penalty')} kicks · {k('yellow')}/{k('red')} cards · {k('select')} select · {k('camera')} camera · {k('follow')} watch ball</div>}
      {menu && <div className="popup">
        {menu.kind === 'team' && <><h3>Direction of the restart</h3>{([0, 1] as Team[]).map((t) => <button key={t} className={`t${t}`} onClick={() => chooseTeam(t)}><kbd>{t + 1}</kbd> {arrow(t)} {engine.teamName(t)}</button>)}</>}
        {menu.kind === 'talk' && <><h3>#{s.players[menu.player].num} {s.players[menu.player].name}</h3>{(['calm', 'explain', 'warn'] as const).map((t, i) => <button key={t} onClick={() => { send({ name: 'talk', target: menu.player, tone: t }); setMenu(null); }}><kbd>{i + 1}</kbd> {{ calm: 'Calm him down', explain: 'Explain the decision', warn: 'Formal warning' }[t]}</button>)}</>}
        {menu.kind === 'ar' && <><h3>Headset: AR{menu.ar + 1}</h3>{(['offside', 'foul', 'out'] as const).map((t, i) => <button key={t} onClick={() => { send({ name: 'askAR', ar: menu.ar, topic: t }); setMenu(null); }}><kbd>{i + 1}</kbd> {{ offside: 'Was it offside?', foul: 'Did you see a foul?', out: 'Did the ball cross the line?' }[t]}</button>)}</>}
        <button className="link" onClick={() => setMenu(null)}>Cancel (Esc)</button>
      </div>}
      {L && <div className="lesson"><small>Lesson {lesson! + 1} of {LESSONS.length}</small><h3>{L.title}</h3><p>{L.text}</p><p className={status.done ? 'ok' : ''}>{status.text}</p>
        <div>{status.done && <button className="primary" onClick={onNext}>{lesson! + 1 < LESSONS.length ? 'Next lesson' : 'Finish'}</button>}<button onClick={onRetry}>Replay lesson</button><button onClick={onExit}>Skip tutorial</button></div>
        {done && s.marks.length > 0 && <ul>{[...mistakes(engine), ...s.marks.filter((m) => !mistakes(engine).includes(m))].map((m, i) => <li key={i} className={m.score >= 0.5 ? 'ok' : 'no'}>{m.score >= 0.75 ? '✔' : m.score >= 0.5 ? '•' : '✖'} {m.text}{m.score < 0.75 && m.advice ? <><br /><small>{m.advice}</small></> : null}</li>)}</ul>}
        {done && s.incidents[0] && <p><b>Correct decision:</b> {describeRuling(s, s.incidents[0])}</p>}
        {(status.done || done) && <p className="law">{L.law}</p>}
</div>}
      {done && !L && !review && <div className="popup wide"><h2>{drillInfo(s.scenario!.id, s.scenario!.variant).variant.name}</h2>
        <ul>{s.marks.map((m, i) => <li key={i} className={m.score >= 0.75 ? 'ok' : 'no'}>{m.text}</li>)}</ul>
        {s.incidents.map((i) => <div key={i.id}><p><b>{describeRuling(s, i)}</b> {i.ruling.why} ({i.ruling.law})</p><Explain s={s} i={i} /></div>)}
        <div className="row"><button className="primary" onClick={onNext}>Next situation</button><button onClick={onRetry}>Try again</button><button onClick={() => { setReview(true); setPaused(true); }}>Watch replay</button><button onClick={onExit}>Back to menu</button></div></div>}
      {review && <div className="popup full"><Replay frames={rec.current.recent()} focus={s.incidents[0] ?? s.ball} env={s.settings.environment} stadium={s.settings.stadium} quality={settings.quality} /><button onClick={() => setReview(false)}>Close replay</button></div>}
      {paused && !review && !done && <div className="popup">
        <h2>{s.t < 0.1 ? (drill ? drillInfo(s.scenario!.id, s.scenario!.variant).drill.title : isAR ? 'Assistant referee' : 'Ready') : 'Paused'}</h2>
        {!drill && !isAR && s.t < 0.1 && <p>Press Start, then blow your whistle ({keyName(settings.keys.context)}) to kick off. Use Mouse look or drag to look around.</p>}
        {drill && !L && s.t < 0.1 && <p>{drillInfo(s.scenario!.id, s.scenario!.variant).drill.brief}</p>}
        {isAR && s.t < 0.1 && <p>You are AR1, covering the right-hand half. The AI referee relies on your flag.</p>}
        <button className="primary" onClick={() => setPaused(false)}>{s.t < 0.1 ? 'Start' : 'Resume'}</button>
        {!L && <><button onClick={() => save(false)}>Save game</button><button onClick={() => save(true)}>Download save file</button></>}
        {isAR && <button onClick={() => onFinish(rec.current)}>End session and see report</button>}
        <button onClick={onExit}>Quit to menu</button><small>{saved}</small>
      </div>}
    </div>
  );
}
