// All match data is plain JSON so a save file is an exact snapshot of the simulation.
export type Team = 0 | 1;
export type Severity = 'none' | 'careless' | 'reckless' | 'excessive';
export type CardColor = 'yellow' | 'red';
export type RestartType = 'kickoff' | 'dfk' | 'ifk' | 'penalty' | 'throw' | 'goalkick' | 'corner' | 'drop';
export type IncidentKind =
  | 'tackle' | 'push' | 'hold' | 'charge' | 'handball' | 'simulation' | 'highfoot' | 'impede' | 'violent'
  | 'dissent' | 'offside' | 'gkhold' | 'backpass' | 'injury' | 'encroach' | 'refTouch';
export type Anim = 'move' | 'slide' | 'tackle' | 'high' | 'push' | 'hold' | 'charge' | 'kick' | 'header' | 'fall' | 'dive'
  | 'down' | 'getup' | 'celebrate' | 'protest' | 'argue' | 'throwin' | 'gkdive' | 'gkholding' | 'handball' | 'strike' | 'carded' | 'call' | 'block';

export interface Attrs { speed: number; stamina: number; aggression: number; discipline: number; technique: number; awareness: number; decisions: number; strength: number }
export interface Player {
  id: number; team: Team; num: number; name: string; role: 'GK' | 'DF' | 'MF' | 'FW';
  hu: number; hv: number; attrs: Attrs; skin: number; hair: number; height: number;
  x: number; z: number; vx: number; vz: number; yaw: number; energy: number;
  anim: Anim; animT: number; animDur: number; downFor: number;
  cautions: number; sentOff: boolean; onPitch: boolean; offUntil: number; frustration: number;
  tackleCool: number; tx: number; tz: number; say: string; sayT: number;
}
export interface Ball { x: number; y: number; z: number; vx: number; vy: number; vz: number; owner: number | null; last: number | null; lastTeam: Team; noCtl: number; ctlBlock: number | null }

export interface View { dist: number; angle: number; blockers: number; score: number }
export interface Facts {
  kind: IncidentKind; contact: boolean; force: Severity; attemptBall: boolean; deliberate: boolean;
  inArea: boolean; dogso: boolean; spa: boolean; abusive: 0 | 1 | 2; goalBound: boolean;
}
export interface Ruling {
  offence: boolean; restart: RestartType | null; card: 'none' | CardColor; cardAfterAdvantage: 'none' | CardColor;
  mustStop: boolean; law: string; why: string;
}
export interface Incident {
  id: number; t: number; clock: number; half: number; facts: Facts; ruling: Ruling;
  offender: number; victim: number | null; team: Team; x: number; z: number; desc: string;
  view: View; advantageGood: boolean; checked: boolean; resolved: boolean;
  response: Response;
}
export interface Response { whistleAt: number | null; advantageAt: number | null; playOnAt: number | null; restart: RestartType | null; team: Team | null; cards: { player: number; color: CardColor }[]; talked: boolean }

export interface Restart {
  type: RestartType; team: Team; x: number; z: number; taker: number; setAt: number; whistled: boolean; whistledAt: number; placed: boolean;
  shown: SignalName[]; delayer: boolean; countdown: number | null; incident: number | null; encroacher: number | null;
}
export type Phase = 'ready' | 'live' | 'out' | 'stopped' | 'restart' | 'halftime' | 'fulltime';
export type SignalName = 'none' | 'whistle' | 'dfk' | 'ifk' | 'advantage' | 'penalty' | 'goalkick' | 'corner' | 'throw' | 'playon' | 'stop'
  | 'yellow' | 'red' | 'secondyellow' | 'warning' | 'sub' | 'addedtime' | 'var' | 'fourth' | 'watch' | 'goal' | 'countdown' | 'drop' | 'talk';
export interface Signal { name: SignalName; t: number; dur: number; dx: number; dz: number; hold: boolean }
export type FlagName = 'down' | 'offside' | 'offsidePos' | 'foul' | 'throw' | 'goalkick' | 'corner' | 'goal' | 'sub';
export interface Observation { incident: number | null; t: number; topic: 'offside' | 'foul' | 'out'; text: string; confidence: number; team: Team | null; card: 'none' | CardColor }
export interface Assistant {
  id: 0 | 1; x: number; z: number; vx: number; yaw: number; flag: FlagName; flagTeam: Team; flagAt: number; zone: number;
  pending: { at: number; flag: FlagName; team: Team; obs: Observation; zone: number } | null;
  obs: Observation[]; message: string; messageAt: number; acked: boolean; human: boolean;
}
export interface Official { x: number; z: number; vx: number; vz: number; yaw: number; stamina: number; distance: number }

export type Category = 'foul' | 'discipline' | 'offside' | 'positioning' | 'whistle' | 'advantage' | 'communication' | 'control' | 'consistency' | 'signals' | 'compliance';
export type Tag = 'correct' | 'incorrect' | 'missed' | 'card' | 'restart' | 'offside' | 'stoppage' | 'advantage' | 'positioning' | 'communication' | 'signal';
export interface Mark { cat: Category; score: number; weight: number; tag: Tag; text: string; advice: string; clock: string; incident: number | null }

export interface MatchSettings {
  halfMinutes: number; environment: 'day' | 'evening' | 'night' | 'rain' | 'overcast'; stadium: number;
  home: string; away: string; difficulty: number; maxSubs: number; autoSignals: boolean; var: boolean; competition: string;
}
export type Mode = 'match' | 'career' | 'scenario' | 'ar';

export interface MatchState {
  mode: Mode; settings: MatchSettings; rng: number; t: number; clock: number; half: 1 | 2; phase: Phase;
  score: [number, number]; players: Player[]; ball: Ball; ref: Official; ars: [Assistant, Assistant];
  restart: Restart | null; stopAt: number; stopX: number; stopZ: number; outInfo: { type: RestartType | 'goal'; team: Team; x: number; z: number; at: number } | null;
  incidents: Incident[]; marks: Mark[]; log: { clock: string; text: string }[]; signal: Signal;
  selected: number | null; lost: number; added: number | null; subsUsed: [number, number]; subRequest: { team: Team; out: number; in: number; at: number } | null;
  offsideSnap: { passer: number; team: Team; at: number; flagged: { id: number; margin: number; line: number }[]; arX?: number[] } | null;
  gkSince: number; gkLimit: number; protest: { player: number; incident: number; at: number } | null;
  posSum: number; posN: number; obstructions: number; ifkArm: { taker: number } | null; nextId: number; paused: boolean;
  scenario: { id: string; variant: number; fired: number; endAt: number | null; done: boolean } | null;
  advantage: { incident: number; until: number } | null; varUsed: boolean; kickoffTeam: Team;
}

export type CommandName =
  | 'place'
  | 'shortWhistle' | 'longWhistle' | 'endPeriod' | 'stop' | 'playOn' | 'advantage' | 'dfk' | 'ifk' | 'penalty' | 'yellow' | 'red' | 'secondYellow'
  | 'drop' | 'offside' | 'goalkick' | 'corner' | 'throw' | 'goal' | 'restart' | 'select' | 'talk' | 'askAR' | 'ackAR' | 'watch' | 'sub' | 'addedTime'
  | 'var' | 'countdown' | 'signal' | 'flag';
export interface Command { name: CommandName; team?: Team; x?: number; z?: number; target?: number; ar?: 0 | 1; topic?: 'offside' | 'foul' | 'out'; tone?: 'calm' | 'warn' | 'explain'; signal?: SignalName; flag?: FlagName; value?: number }
export interface Intent { moveX: number; moveZ: number; sprint: boolean; yaw: number | null; commands: Command[] }
