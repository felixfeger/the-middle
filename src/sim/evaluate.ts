// OfficiatingDecisionSystem scoring: compares what the referee did with the deterministic ruling.
import type { Category, Incident, Mark, MatchState, Tag } from './types';
import { RESTART_LABEL } from './laws';
import { clockText, label } from './util';

export function mark(s: MatchState, cat: Category, score: number, weight: number, tag: Tag, text: string, advice = '', incident: number | null = null, clock = s.clock) {
  if (s.mode !== 'ar') record(s, cat, score, weight, tag, text, advice, incident, clock); // in AR training only the assistant is graded
}
export function record(s: MatchState, cat: Category, score: number, weight: number, tag: Tag, text: string, advice = '', incident: number | null = null, clock = s.clock) {
  s.marks.push({ cat, score, weight, tag, text, advice, incident, clock: clockText(clock) });
}

export function describeRuling(s: MatchState, i: Incident): string {
  const r = i.ruling;
  if (!r.offence) return r.restart === 'drop' ? 'Stop play; dropped ball.' : 'No offence: play should continue.';
  const team = i.team === 0 ? s.settings.home : s.settings.away;
  const card = r.card === 'none' ? 'no card' : `${r.card} card`;
  return `${r.restart ? `${RESTART_LABEL[r.restart]} to ${team}` : 'Offence'}, ${card}.`;
}

export function evaluateIncident(s: MatchState, i: Incident, goalAfterAdvantage = false) {
  if (i.checked) return;
  i.checked = true; i.resolved = true;
  const r = i.ruling, a = i.response, k = i.facts.kind;
  const who = `${i.desc}.`;
  const why = `${r.why} (${r.law})`;
  const add = (cat: Category, score: number, weight: number, tag: Tag, text: string, advice = why) => mark(s, cat, score, weight, tag, `${who} ${text}`, advice, i.id, i.clock);
  const mainCat: Category = k === 'offside' ? 'offside' : 'foul';
  const stopped = a.whistleAt !== null && (a.restart !== null || a.cards.length > 0);
  const adv = a.advantageAt !== null;
  const pulledBack = adv && a.restart !== null;
  const cards = a.cards.filter((c) => c.player === i.offender).map((c) => c.color);
  const given = cards.includes('red') ? 'red' : cards.includes('yellow') ? 'yellow' : 'none';
  const weight = r.card === 'red' || r.restart === 'penalty' ? 4 : r.card === 'yellow' ? 3 : 2;

  if (s.mode !== 'ar' && !['dissent', 'encroach', 'gkhold', 'backpass'].includes(k)) {
    const v = i.view;
    add('positioning', v.score, 1, v.score > 0.6 ? 'correct' : 'positioning', `Your view: ${Math.round(v.dist)} m away, ${v.angle > 1.5 ? 'incident behind you' : v.angle > 0.75 ? 'at the edge of your vision' : 'facing it'}${v.blockers ? `, ${v.blockers} player(s) in the way` : ''}.`, 'Anticipate play, face it and keep a clear sight line from 10–18 m.');
  }

  if (k === 'dissent') {
    if (r.offence) add('control', given === r.card ? 1 : 0, 2, given === r.card ? 'correct' : 'card', given === r.card ? `Correctly sanctioned with ${r.card}.` : `Expected ${r.card}, you gave ${given}.`);
    else add('communication', given !== 'none' ? 0.2 : a.talked ? 1 : 0.6, 1, 'communication', given !== 'none' ? 'A card was not needed.' : a.talked ? 'Managed well with a word.' : 'A quiet word would have helped.');
    return;
  }
  if (k === 'encroach') { add('discipline', given === 'yellow' ? 1 : 0.2, 1.5, given === 'yellow' ? 'correct' : 'card', given === 'yellow' ? 'Encroachment cautioned.' : 'Encroachment was not cautioned.'); return; }

  if (!r.offence && r.restart !== 'drop') {
    if (stopped) add(mainCat, 0, 2.5, 'incorrect', 'You penalised something that was not an offence.');
    else if (adv) add(mainCat, 0.4, 1, 'incorrect', 'You signalled advantage, but there was no offence.');
    else add(mainCat, 1, 1, 'correct', 'Correctly allowed play to continue.');
    if (given !== 'none') add('discipline', 0, 3, 'card', `A ${given} card was shown with no offence.`);
    return;
  }
  if (!r.offence) { // stoppage required with a dropped ball
    const ok = stopped && a.restart === 'drop';
    add('control', ok ? 1 : stopped ? 0.4 : 0, 3, ok ? 'correct' : stopped ? 'restart' : 'missed', ok ? 'Play stopped and restarted correctly.' : stopped ? `Stopped, but the restart should be a dropped ball (you gave ${a.restart ? RESTART_LABEL[a.restart] : 'none'}).` : 'Play had to be stopped.');
    if (ok) add('compliance', a.team === i.team ? 1 : 0.3, 1, a.team === i.team ? 'correct' : 'restart', a.team === i.team ? 'Ball dropped to the correct team.' : 'Dropped ball given to the wrong team.');
    return;
  }

  if (!stopped && !adv) {
    if (i.advantageGood && !r.mustStop) {
      add(mainCat, a.playOnAt !== null ? 0.6 : 0.3, weight, a.playOnAt !== null ? 'advantage' : 'missed', a.playOnAt !== null ? 'You waved play on; the correct signal for a recognised offence is advantage.' : 'Play benefited the fouled team, but you never signalled that you saw the offence.');
      add('advantage', a.playOnAt !== null ? 0.5 : 0.2, 1, 'advantage', 'Signal advantage so players and officials know the offence was seen.');
    } else add(mainCat, 0, weight, k === 'offside' ? 'offside' : 'missed', `Missed. Correct: ${describeRuling(s, i)}${i.view.score < 0.35 ? ' Your view was poor (distance, angle or bodies in the way).' : ''}`);
    if (r.card !== 'none') add('discipline', 0, weight, 'card', `A ${r.card} card was required.`);
    return;
  }
  add(mainCat, 1, weight, k === 'offside' ? 'offside' : 'correct', 'Offence recognised.');
  if (adv) {
    const clearChance = i.facts.dogso || goalAfterAdvantage;
    const shouldPlay = i.advantageGood && !r.mustStop && (r.card !== 'red' || clearChance);
    if (pulledBack) add('advantage', shouldPlay ? 0.4 : 1, 2, 'advantage', shouldPlay ? 'Advantage was developing when you pulled play back.' : 'Correctly pulled play back when the advantage did not materialise.');
    else add('advantage', shouldPlay ? 1 : 0, 2.5, 'advantage', shouldPlay ? 'Advantage well applied.' : r.mustStop || r.card === 'red' ? 'Advantage should not be applied to this offence: stop play.' : 'No real advantage followed; you should have awarded the free kick.');
  } else if (i.advantageGood && !r.mustStop && r.card !== 'red') add('advantage', 0.25, 1.5, 'advantage', 'Missed advantage: the fouled team kept a promising position.', 'Delay the whistle briefly and signal advantage when the attack remains promising.');

  if (stopped) {
    if (r.mustStop && a.whistleAt! - i.t > 2) add('whistle', 0.3, 2, 'stoppage', 'This required an immediate stoppage.');
    else if (!pulledBack) { const d = a.whistleAt! - i.t; add('whistle', d <= 1.8 ? 1 : d <= 3.2 ? 0.7 : 0.35, 1, d <= 1.8 ? 'correct' : 'stoppage', d <= 1.8 ? 'Well-timed whistle.' : `Whistle came ${d.toFixed(1)} s after the offence.`, 'Decide within a second or two, unless you are waiting for advantage.'); }
    if (a.restart && r.restart) {
      const okType = a.restart === r.restart, okTeam = a.team === i.team;
      add('compliance', okType && okTeam ? 1 : okTeam ? 0.3 : 0, weight, okType && okTeam ? 'correct' : 'restart', okType && okTeam ? `${RESTART_LABEL[r.restart]} correct.` : `You gave ${RESTART_LABEL[a.restart]}${okTeam ? '' : ' to the wrong team'}; correct: ${describeRuling(s, i)}`);
    }
  }
  const expected = adv && !pulledBack ? (goalAfterAdvantage && i.facts.dogso ? 'none' : r.cardAfterAdvantage) : r.card;
  if (expected !== 'none' || given !== 'none') {
    const ok = expected === given;
    add('discipline', ok ? 1 : expected !== 'none' && given !== 'none' ? 0.3 : 0, weight, ok ? 'correct' : 'card', ok ? `${given === 'red' ? 'Sending-off' : 'Caution'} correct.` : `Expected ${expected === 'none' ? 'no card' : expected}, you gave ${given === 'none' ? 'no card' : given}${a.cards.length && !cards.length ? ' to the wrong player' : ''}.`);
  } else add('discipline', 1, 0.5, 'correct', 'Correctly no card.');
}

export const CATEGORIES: [Category, string][] = [
  ['foul', 'Foul Recognition'], ['discipline', 'Disciplinary Control'], ['offside', 'Offside'], ['positioning', 'Positioning'], ['whistle', 'Whistle Timing'], ['advantage', 'Advantage'],
  ['communication', 'Communication'], ['control', 'Match Control'], ['consistency', 'Consistency'], ['signals', 'Signals'], ['compliance', 'IFAB Compliance'],
];

export interface Report { overall: number | null; categories: { cat: Category; name: string; score: number | null; n: number }[]; lists: Record<string, Mark[]>; recommendations: string[]; stats: { distance: number; obstructions: number; incidents: number; offences: number } }

export function buildReport(s: MatchState): Report {
  const marks = [...s.marks];
  // Consistency: offences of equal seriousness should receive equal sanctions.
  const groups = new Map<string, number[]>();
  for (const i of s.incidents) {
    if (!i.checked || !i.ruling.offence || i.response.whistleAt === null) continue;
    const key = `${i.facts.force}/${i.ruling.card}`;
    const c = i.response.cards.some((x) => x.color === 'red') ? 2 : i.response.cards.length ? 1 : 0;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const [key, g] of groups) {
    if (g.length < 2) continue;
    const most = Math.max(...[0, 1, 2].map((v) => g.filter((x) => x === v).length));
    marks.push({ cat: 'consistency', score: most / g.length, weight: g.length, tag: most === g.length ? 'correct' : 'incorrect', text: `${most}/${g.length} comparable offences (${key.split('/')[0]}) received the same sanction.`, advice: 'Apply the same threshold to both teams throughout.', clock: '', incident: null });
  }
  const categories = CATEGORIES.map(([cat, name]) => {
    const m = marks.filter((x) => x.cat === cat), w = m.reduce((t, x) => t + x.weight, 0);
    return { cat, name, n: m.length, score: w ? Math.round((m.reduce((t, x) => t + x.score * x.weight, 0) / w) * 100) : null };
  });
  const w = marks.reduce((t, x) => t + x.weight, 0);
  const overall = w ? Math.round((marks.reduce((t, x) => t + x.score * x.weight, 0) / w) * 100) : null;
  const bad = (t: Tag) => marks.filter((m) => m.tag === t && m.score < 0.95);
  const lists = {
    'Correct decisions': marks.filter((m) => m.score >= 0.95 && m.cat !== 'positioning'), 'Incorrect decisions': bad('incorrect'), 'Missed incidents': bad('missed'), 'Incorrect cards': bad('card'),
    'Incorrect restarts': bad('restart'), 'Offside': bad('offside'), 'Unnecessary or late stoppages': bad('stoppage'), 'Advantage': bad('advantage'), 'Positioning mistakes': bad('positioning'), 'Communication mistakes': bad('communication'), 'Signal mistakes': bad('signal'),
  };
  const tips: Record<Category, string> = {
    foul: 'Judge the challenge, not the fall: look for contact, timing and whether the ball was played first.', discipline: 'Grade every offence: careless (no card), reckless (yellow), excessive force (red). Then check DOGSO and SPA.',
    offside: 'Watch for your assistant’s flag and confirm involvement before whistling.', positioning: 'Stay 10–20 m from play, side-on, with a clear line of sight. Move early.', whistle: 'Whistle promptly and with authority; use a long blast for serious offences.',
    advantage: 'Wait a moment: play on only if the fouled team keeps a better position.', communication: 'Acknowledge flags, consult assistants when unsighted and speak to frustrated players.', control: 'Act early on dissent and injuries; keep restarts moving.',
    consistency: 'Set a threshold early and hold it for both teams.', signals: 'Make every signal clearly and hold it long enough to be seen.', compliance: 'Check the restart type, team and spot before the ball is back in play.',
  };
  const recommendations = categories.filter((c) => c.score !== null && c.score < 75).sort((a, b) => a.score! - b.score!).slice(0, 4).map((c) => `${c.name}: ${tips[c.cat]}`);
  return { overall, categories, lists, recommendations, stats: { distance: Math.round(s.ref.distance), obstructions: s.obstructions, incidents: s.incidents.length, offences: s.incidents.filter((i) => i.ruling.offence).length } };
}
export const playerName = (s: MatchState, id: number) => label(s.players[id]);
