import { useEffect, useRef, useState } from 'react';
import { Scene, type CameraMode, type Quality } from '../gl/scene';
import type { Frame } from '../gl/frame';

const ANGLES: [CameraMode, string][] = [['first', 'Referee view'], ['broadcast', 'Broadcast'], ['side', 'Close touchline'], ['goal', 'Behind goal'], ['overhead', 'Overhead']];
export function Replay({ frames, focus, env, stadium, quality, firstOnly }: { frames: Frame[]; focus: { x: number; z: number }; env: string; stadium: number; quality: Quality; firstOnly?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [angle, setAngle] = useState<CameraMode>(firstOnly ? 'first' : 'broadcast');
  const [speed, setSpeed] = useState(firstOnly ? 1 : 0.5);
  const [playing, setPlaying] = useState(true);
  const [pos, setPos] = useState(0);
  const live = useRef({ angle, speed, playing, t: 0, zoom: 1 });
  Object.assign(live.current, { angle, speed, playing });
  useEffect(() => {
    if (!frames.length) return;
    const scene = new Scene(canvas.current!, env, stadium, quality);
    let id = 0, last = performance.now(), shown = 0;
    const start = frames[0].t, len = frames[frames.length - 1].t - start;
    const loop = (now: number) => {
      const l = live.current, dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (l.playing) l.t = l.t + dt * l.speed > len + 0.6 ? 0 : l.t + dt * l.speed;
      let i = frames.findIndex((f) => f.t >= start + l.t); if (i < 0) i = frames.length - 1;
      const f = frames[i], ref = f.figs.find((x) => x.id === 100)!;
      // referee view: look where the referee was looking
      scene.render(f, { mode: l.angle, yaw: ref.yaw, pitch: 0.1, zoom: l.zoom, focus: l.angle === 'first' ? undefined : focus }, 0, now / 1000);
      if (now - shown > 100) { shown = now; setPos(len ? Math.min(1, l.t / len) : 0); }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [frames, env, stadium, quality]);
  const len = frames.length ? frames[frames.length - 1].t - frames[0].t : 0;
  return (
    <div className="replay">
      <canvas ref={canvas} onWheel={(e) => { live.current.zoom = Math.max(0.6, Math.min(3, live.current.zoom * (e.deltaY < 0 ? 1.12 : 0.89))); }} />
      <div className="bar">
        <button onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</button>
        <input type="range" min={0} max={1000} value={Math.round(pos * 1000)} aria-label="Replay position" onChange={(e) => { live.current.t = (+e.target.value / 1000) * len; setPlaying(false); setPos(+e.target.value / 1000); }} />
        {(firstOnly ? [1] : [0.25, 0.5, 1]).map((v) => <button key={v} className={speed === v ? 'on' : ''} onClick={() => setSpeed(v)}>{v}×</button>)}
        {!firstOnly && ANGLES.map(([a, n]) => <button key={a} className={angle === a ? 'on' : ''} onClick={() => setAngle(a)}>{n}</button>)}
      </div>
    </div>
  );
}
