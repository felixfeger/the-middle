import { useMemo, useState } from 'react';
import { buildReport, describeRuling } from '../sim/evaluate';
import type { MatchState, Incident } from '../sim/types';
import type { Clip } from '../modes/recorder';
import type { Quality } from '../gl/scene';
import { clockText } from '../sim/util';
import { Replay } from './Replay';

export function Explain({ s, i }: { s: MatchState; i: Incident }) {
  const [text, setText] = useState('');
  const ask = async () => {
    setText('Asking the assistant instructor…');
    try {
      const res = await fetch('/api/explain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ incident: i.desc, facts: i.facts, correct: describeRuling(s, i), reason: i.ruling.why, response: i.response }) });
      const data = await res.json() as { text?: string };
      if (!res.ok || !data.text) throw new Error();
      setText(data.text);
    } catch { setText('AI commentary is not available on this deployment. The rule-based explanation above is the authoritative assessment.'); }
  };
  return text ? <p className="ai">{text}</p> : <button className="link" onClick={ask}>Ask for AI coaching commentary</button>;
}
export function ReportView({ s, clips, quality, note, onClose }: { s: MatchState; clips: Map<number, Clip>; quality: Quality; note?: string; onClose: () => void }) {
  const r = useMemo(() => buildReport(s), [s]);
  const [open, setOpen] = useState<number | null>(null);
  const inc = s.incidents.find((i) => i.id === open);
  return (
    <div className="screen report">
      <header><h1>Performance report</h1><button onClick={onClose}>Back to menu</button></header>
      <div className="score"><strong>{r.overall ?? '–'}</strong><span>Overall referee score<br />{s.settings.home} {s.score[0]}–{s.score[1]} {s.settings.away} · {(r.stats.distance / 1000).toFixed(2)} km covered · {r.stats.offences} offences in {r.stats.incidents} incidents</span></div>
      {note && <p className="note">{note}</p>}
      <div className="cats">{r.categories.map((c) => <div key={c.cat}><span>{c.name}</span><i><b style={{ width: `${c.score ?? 0}%`, background: (c.score ?? 0) >= 75 ? '#35c46a' : (c.score ?? 0) >= 50 ? '#e5b32b' : '#e0503f' }} /></i><em>{c.score ?? 'not tested'}</em></div>)}</div>
      {r.recommendations.length > 0 && <section><h2>Recommendations</h2><ul>{r.recommendations.map((t) => <li key={t}>{t}</li>)}</ul></section>}
      <section><h2>Decision log</h2>
        {Object.entries(r.lists).filter(([, m]) => m.length).map(([name, m]) => (
          <details key={name}><summary>{name} ({m.length})</summary>
            <ul>{m.map((x, n) => <li key={n}><b>{x.clock}</b> {x.text}{x.advice && x.score < 0.95 && <small>{x.advice}</small>}{x.incident !== null && <button className="link" onClick={() => setOpen(x.incident)}>Review</button>}</li>)}</ul>
          </details>
        ))}
      </section>
      <section><h2>Incident review</h2>
        <div className="chips">{s.incidents.map((i) => <button key={i.id} className={open === i.id ? 'on' : ''} onClick={() => setOpen(i.id)}>{clockText(i.clock)} {i.desc.split(':')[0]}</button>)}</div>
        {inc && <div className="card">
          <h3>{inc.desc}</h3><p><b>Correct:</b> {describeRuling(s, inc)} {inc.ruling.why} ({inc.ruling.law})</p>
          <Explain key={inc.id} s={s} i={inc} />
          {clips.get(inc.id) ? <Replay key={`r${inc.id}`} frames={clips.get(inc.id)!.frames} focus={clips.get(inc.id)!} env={s.settings.environment} stadium={s.settings.stadium} quality={quality} /> : <p><small>No replay stored for this incident (replays are kept for the current session only).</small></p>}
        </div>}
      </section>
    </div>
  );
}
