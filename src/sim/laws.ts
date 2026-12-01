// Deterministic officiating rules. Edit this file (and EDITION) when IFAB publishes a new edition.
// Texts are plain-language summaries, not quotations. Authoritative source: https://www.theifab.com/laws/latest/
import type { Facts, Ruling, RestartType } from './types';

export const EDITION = 'IFAB Laws of the Game 2026/27';
export const PITCH = { L: 105, W: 68, HL: 52.5, HW: 34, PA_D: 16.5, PA_W: 20.16, GA_D: 5.5, GA_W: 9.16, SPOT: 11, R: 9.15, GOAL_W: 3.66, GOAL_H: 2.44 };
export const COMPETITION = { gkSeconds: 8, countdownSeconds: 5, injuryOffMinutes: 1, minPlayers: 7 };

export const LAWS: { n: number; title: string; summary: string }[] = [
  { n: 1, title: 'The Field of Play', summary: 'A marked rectangle (international: 100–110 m by 64–75 m). Lines belong to the areas they bound. Goals are 7.32 m wide and 2.44 m high.' },
  { n: 2, title: 'The Ball', summary: 'Spherical and approved. If it becomes defective during play, play stops and restarts with a dropped ball.' },
  { n: 3, title: 'The Players', summary: 'Two teams of up to 11, one a goalkeeper; fewer than 7 cannot continue. Substitutions need the referee to be informed and happen during a stoppage. A substituted player has 10 seconds to leave.' },
  { n: 4, title: "The Players' Equipment", summary: 'Compulsory kit must be worn and nothing dangerous. Non-dangerous accessories must be safely covered.' },
  { n: 5, title: 'The Referee', summary: 'Has full authority; decisions on facts are final. Manages advantage, discipline, injuries and signals. A decision cannot be changed after play has restarted, apart from limited exceptions.' },
  { n: 6, title: 'The Other Match Officials', summary: 'Assistant referees indicate ball out of play, restart direction, offside and offences the referee has not seen. They assist; the referee decides.' },
  { n: 7, title: 'The Duration of the Match', summary: 'Two equal 45-minute halves. Time lost to substitutions, injuries, discipline, delays, reviews and celebrations is added. The fourth official shows the minimum added time.' },
  { n: 8, title: 'The Start and Restart of Play', summary: 'Kick-off needs the whistle. A dropped ball goes to the team that had, or would have gained, possession; in the penalty area it goes to the defending goalkeeper. Others stay 4 m away.' },
  { n: 9, title: 'The Ball In and Out of Play', summary: 'Out only when wholly over a line, or when play is stopped. If it touches a match official and goes into goal, starts a promising attack or changes possession, play restarts with a dropped ball.' },
  { n: 10, title: 'Determining the Outcome', summary: 'A goal is scored when the whole ball crosses the goal line between the posts and under the bar with no offence by the scoring team.' },
  { n: 11, title: 'Offside', summary: 'Offside position: in the opponents\' half and nearer their goal line than both the ball and the second-last opponent. Level is onside. Penalise only on involvement in active play. No offence direct from a goal kick, throw-in or corner. Restart: indirect free kick.' },
  { n: 12, title: 'Fouls and Misconduct', summary: 'Careless: no card. Reckless: caution. Excessive force: send off. Direct free kick (penalty in own area) for physical offences and handball; indirect for dangerous play without contact, impeding without contact, dissent and goalkeeper technical offences. DOGSO is a sending-off, reduced to a caution for a penalty when the defender tried to play the ball. Stopping a promising attack is a caution, reduced to none for a penalty when trying to play the ball.' },
  { n: 13, title: 'Free Kicks', summary: 'Ball stationary; opponents 9.15 m away. For indirect kicks the referee keeps an arm raised until the ball touches another player, goes out or clearly cannot score.' },
  { n: 14, title: 'The Penalty Kick', summary: 'From the penalty mark after the whistle. Goalkeeper on the line; other players outside the area and arc, behind the mark.' },
  { n: 15, title: 'The Throw-in', summary: 'To opponents of the last toucher. If a throw-in is delayed the referee may start a visible 5-second countdown; if not taken it passes to the opponents.' },
  { n: 16, title: 'The Goal Kick', summary: 'When attackers last touch the ball over the goal line without a goal. A delayed goal kick may be counted down for 5 seconds; if not taken, a corner is awarded.' },
  { n: 17, title: 'The Corner Kick', summary: 'When defenders last touch the ball over their goal line. Also awarded if a goalkeeper controls the ball with hands for more than 8 seconds, or for an expired goal-kick countdown.' },
];

export const RESTART_LABEL: Record<RestartType, string> = { kickoff: 'Kick-off', dfk: 'Direct free kick', ifk: 'Indirect free kick', penalty: 'Penalty kick', throw: 'Throw-in', goalkick: 'Goal kick', corner: 'Corner kick', drop: 'Dropped ball' };

const R = (offence: boolean, restart: RestartType | null, card: Ruling['card'], law: string, why: string, mustStop = false, cardAfterAdvantage: Ruling['card'] = card): Ruling =>
  ({ offence, restart, card, law, why, mustStop, cardAfterAdvantage });

/** The single source of truth for what the correct decision is. Pure function of the incident facts. */
export function adjudicate(f: Facts): Ruling {
  const direct: RestartType = f.inArea ? 'penalty' : 'dfk';
  switch (f.kind) {
    case 'offside': return R(true, 'ifk', 'none', 'Law 11', 'A player in an offside position became involved in active play: indirect free kick where the offence occurred.');
    case 'gkhold': return R(true, 'corner', 'none', 'Law 12 / 17', `The goalkeeper controlled the ball with hands for more than ${COMPETITION.gkSeconds} seconds: corner kick to the opponents.`);
    case 'backpass': return R(true, 'ifk', 'none', 'Law 12', 'The goalkeeper handled a deliberate kick from a team-mate: indirect free kick.');
    case 'injury': return R(false, 'drop', 'none', 'Law 5 / 8', 'A potentially serious injury with no offence: stop play and restart with a dropped ball.', true);
    case 'refTouch': return R(false, 'drop', 'none', 'Law 9', 'The ball struck the referee and possession changed: restart with a dropped ball.', true);
    case 'simulation': return R(true, 'ifk', 'yellow', 'Law 12', 'Attempting to deceive the referee by feigning a foul is unsporting behaviour: caution and indirect free kick.');
    case 'dissent':
      if (f.abusive === 2) return R(true, 'ifk', 'red', 'Law 12', 'Offensive, insulting or abusive language is a sending-off offence.');
      if (f.abusive === 1) return R(true, 'ifk', 'yellow', 'Law 12', 'Dissent by word or action is a cautionable offence.');
      return R(false, null, 'none', 'Law 5 / 12', 'A brief, restrained reaction: manage it with a word. A public, persistent protest would be a caution.');
    case 'encroach': return R(true, null, 'yellow', 'Law 12 / 13', 'Failing to respect the required distance at a restart is a cautionable offence.');
    case 'violent': return R(true, direct, 'red', 'Law 12', 'Striking an opponent when not challenging for the ball is violent conduct: send off.', true);
    case 'impede':
      return f.contact ? R(true, direct, f.spa ? 'yellow' : 'none', 'Law 12', 'Impeding an opponent with contact is a direct free kick offence.')
        : R(true, 'ifk', 'none', 'Law 12', 'Impeding an opponent’s progress without contact is an indirect free kick.');
    case 'highfoot':
      if (!f.contact) return R(true, 'ifk', 'none', 'Law 12', 'Playing in a dangerous manner without contact is an indirect free kick.');
      break;
    case 'handball':
      if (!f.deliberate) return R(false, null, 'none', 'Law 12', 'Not every touch of the ball on a hand or arm is an offence. The arm was in a natural position for the movement and was not used deliberately.');
      if (f.dogso) return R(true, direct, 'red', 'Law 12', 'Denying a goal or obvious chance by a handball offence is a sending-off, including inside the penalty area.', false, 'yellow');
      if (f.spa || f.goalBound) return R(true, direct, 'yellow', 'Law 12', 'Handling the ball to stop a promising attack or a shot is a caution.', false, 'none');
      return R(true, direct, 'none', 'Law 12', 'The arm made the body unnaturally bigger or moved to the ball: handball offence.');
    case 'charge':
      if (f.force === 'none') return R(false, null, 'none', 'Law 12', 'A fair shoulder-to-shoulder challenge for a ball within playing distance.');
      break;
  }
  if (f.force === 'none') return R(false, null, 'none', 'Law 12', f.contact ? 'There was contact, but the challenge was fair. Contact alone is not an offence and a fall does not prove one.' : 'No offence: the challenge was fair.');
  const verb = f.kind === 'push' ? 'Pushing' : f.kind === 'hold' ? 'Holding' : f.kind === 'charge' ? 'Charging' : f.kind === 'highfoot' ? 'A high foot with contact' : 'The tackle';
  if (f.force === 'excessive') return R(true, direct, 'red', 'Law 12', `${verb} used excessive force and endangered the opponent: serious foul play.`, true);
  if (f.dogso) {
    const reduced = f.inArea && f.attemptBall;
    return R(true, direct, reduced ? 'yellow' : 'red', 'Law 12', reduced ? 'DOGSO in the penalty area while genuinely trying to play the ball: penalty and caution.' : 'Denying an obvious goal-scoring opportunity: send off.', false, 'yellow');
  }
  if (f.force === 'reckless') return R(true, direct, 'yellow', 'Law 12', `${verb} showed disregard for the opponent’s safety (reckless): caution.`);
  if (f.spa) {
    const none = f.inArea && f.attemptBall;
    return R(true, direct, none ? 'none' : 'yellow', 'Law 12', none ? 'Stopping a promising attack in the area while trying to play the ball: penalty, no caution.' : 'Careless offence that stopped a promising attack: caution.', false, 'none');
  }
  return R(true, direct, 'none', 'Law 12', `${verb} was careless: ${direct === 'penalty' ? 'penalty kick' : 'direct free kick'}, no card.`);
}
