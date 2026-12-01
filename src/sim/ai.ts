// PlayerAI: positioning, movement and on-ball decisions.
import type { MatchState, Player } from './types';
import { PITCH } from './laws';
import { active, attackDir, clamp, dist, gauss, keeper, other, rand, range, squad, wrap, yawTo } from './util';
import { passSpeed } from './physics';
import { setAnim } from './incidents';

export const maxSpeed = (p: Player) => (5.4 + p.attrs.speed * 3) * (0.65 + 0.35 * p.energy);

export function movePlayer(p: Player, tx: number, tz: number, speed: number, dt: number) {
  const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
  const want = d < 0.25 ? 0 : Math.min(speed, d * 2.2);
  const k = Math.min(1, dt * 5);
  p.vx += ((d ? (dx / d) * want : 0) - p.vx) * k;
  p.vz += ((d ? (dz / d) * want : 0) - p.vz) * k;
  p.x += p.vx * dt; p.z += p.vz * dt;
  const sp = Math.hypot(p.vx, p.vz);
  if (sp > 0.5) p.yaw += wrap(yawTo(p.vx, p.vz) - p.yaw) * Math.min(1, dt * 9);
  p.energy = clamp(p.energy - dt * (sp > 5.5 ? 0.0035 * (1.4 - p.attrs.stamina) : -0.0012), 0.2, 1);
}

function openPlay(s: MatchState) {
  const b = s.ball;
  const owner = b.owner !== null ? s.players[b.owner] : null;
  const possession = owner ? owner.team : b.lastTeam;
  const lead = { x: clamp(b.x + b.vx * 0.5, -52, 52), z: clamp(b.z + b.vz * 0.5, -33.5, 33.5) };
  for (const team of [0, 1] as const) {
    const d = attackDir(s, team), has = possession === team;
    const list = squad(s, team);
    const outfield = list.filter((p) => p.role !== 'GK').sort((a, c) => dist(a, lead) - dist(c, lead));
    const chasers = new Set(!owner ? outfield.slice(0, 2).map((p) => p.id) : has ? [] : outfield.slice(0, 2).map((p) => p.id));
    // the second-last defender sets the line forwards try to stay level with
    const oppXs = squad(s, other(team)).map((p) => p.x * d).sort((a, c) => c - a);
    const line = Math.max(oppXs[1] ?? 20, b.x * d, 0);
    for (const p of list) {
      if (p.role === 'GK') {
        const own = -d * PITCH.HL;
        const near = Math.abs(b.x - own) < 17 && Math.abs(b.z) < 18 && !owner;
        p.tx = near ? lead.x : own + d * clamp(Math.abs(b.x - own) * 0.07, 0.6, 5);
        p.tz = near ? lead.z : clamp(b.z * 0.18, -3.2, 3.2);
        continue;
      }
      if (chasers.has(p.id)) { p.tx = lead.x; p.tz = lead.z; if (owner && p.id !== outfield[0]?.id) { p.tx = lead.x - d * 4; p.tz = lead.z * 0.8; } continue; }
      let u = p.hu * 40 + b.x * d * 0.62 + (has ? 11 : -5);
      let v = p.hv * (has ? 31 : 23) + b.z * 0.3;
      u += Math.sin(s.t * 0.35 + p.id * 2.1) * 3; v += Math.cos(s.t * 0.27 + p.id * 1.3) * 3;
      if (has && p.role === 'FW') u = line - 0.4 + Math.sin(s.t * 0.9 + p.id) * (1.3 + (1 - p.attrs.awareness) * 3.5);
      else if (has) u = Math.min(u, line - 1);
      if (!has && p.role === 'DF') u = Math.min(u, b.x * d - 3);
      p.tx = clamp(u, -49, 49) * d; p.tz = clamp(v, -32.5, 32.5);
    }
  }
}

/** The player on the ball decides what to do. */
export function onBall(s: MatchState, p: Player, onKick: (p: Player) => void) {
  const b = s.ball, d = attackDir(s, p.team);
  const opps = squad(s, other(p.team));
  const pressure = opps.reduce((m, q) => Math.min(m, dist(p, q)), 99);
  const goalX = d * PITCH.HL, gd = Math.hypot(goalX - p.x, p.z);
  const kick = (tx: number, tz: number, speed: number, lift: number) => {
    const dx = tx - b.x, dz = tz - b.z, l = Math.hypot(dx, dz) || 1;
    const err = (1.15 - p.attrs.technique) * (pressure < 3 ? 0.2 : 0.1) * gauss(s);
    const c = Math.cos(err), sn = Math.sin(err);
    onKick(p);
    b.owner = null; b.last = p.id; b.lastTeam = p.team; b.vx = ((dx * c - dz * sn) / l) * speed; b.vz = ((dx * sn + dz * c) / l) * speed; b.vy = lift; b.noCtl = 0.12; b.ctlBlock = p.id;
    p.yaw = yawTo(dx, dz); setAnim(p, 'kick', 0.45);
  };
  if (p.role === 'GK') {
    const mates = squad(s, p.team).filter((q) => q.role !== 'GK');
    const m = mates[Math.floor(rand(s) * mates.length)];
    const l = dist(p, m);
    return kick(m.x, m.z, passSpeed(l, 7) * 0.85, Math.min(10, l * 0.2));
  }
    // under pressure in a bad spot: clear it, often out of play
  if (pressure < 3.5 && (p.x * d < -22 || Math.abs(p.z) > 26) && rand(s) < 0.5 - p.attrs.technique * 0.25) {
    const side = Math.sign(p.z) || (rand(s) < 0.5 ? 1 : -1);
    return kick(p.x + d * range(s, -4, 30), side * range(s, 25, 52), range(s, 16, 24), range(s, 2, 8));
  }
  if (gd < 25 && Math.abs(p.z) < 20 && (rand(s) < 0.22 + (gd < 15 ? 0.45 : 0))) {
    const tz = range(s, -4.2, 4.2);
    return kick(goalX, tz, range(s, 19, 27), range(s, 0.5, 5));
  }
  let best: { q: Player; score: number } | null = null;
  for (const q of squad(s, p.team)) {
    if (q.id === p.id) continue;
    const l = dist(p, q);
    if (l < 5 || l > 38) continue;
    const dx = q.x - p.x, dz = q.z - p.z;
    let block = 0;
    for (const o of opps) {
      const t = ((o.x - p.x) * dx + (o.z - p.z) * dz) / (l * l);
      if (t > 0.1 && t < 1 && Math.hypot(o.x - p.x - dx * t, o.z - p.z - dz * t) < 2) block++;
    }
    const open = opps.reduce((m, o) => Math.min(m, dist(q, o)), 10);
    let score = (q.x - p.x) * d * 0.11 + open * 0.35 - block * (1 + p.attrs.awareness * 1.5) - (q.role === 'GK' ? 3 : 0) + gauss(s) * (1.6 - p.attrs.decisions);
    // players with poor awareness fail to notice that a team-mate is offside
    const second = opps.map((o) => o.x * d).sort((a, c) => c - a)[1] ?? 0;
    if (q.x * d > Math.max(second, b.x * d, 0) + 0.3) score -= p.attrs.awareness * 1.1;
    else if (q.role === 'FW') score += 0.8;
    if (!best || score > best.score) best = { q, score };
  }
  const passNow = pressure < 4 ? 0.75 : 0.28;
  if (best && rand(s) < passNow) {
    const q = best.q, l = dist(p, q), t = l / passSpeed(l, 7) * 0.8;
    const through = q.role === 'FW' ? d * 3 : 0;
    return kick(q.x + q.vx * t + through, q.z + q.vz * t, passSpeed(l, 6), l > 26 ? l * 0.16 : 0.2);
  }
  // dribble towards goal, bending away from the nearest opponent
  const near = opps.reduce((m, q) => (dist(p, q) < dist(p, m) ? q : m), opps[0]);
  const away = near && dist(p, near) < 6 ? Math.sign(p.z - near.z) * 6 : 0;
  p.tx = clamp(p.x + d * 9, -51, 51); p.tz = clamp(p.z * 0.9 + away, -32, 32);
}

export function updatePlayers(s: MatchState, dt: number) {
  if (s.phase === 'live' && !s.scenario) openPlay(s);
  const list = active(s);
  for (const p of list) {
    p.tackleCool -= dt; p.animT += dt; if (p.sayT > 0) { p.sayT -= dt; if (p.sayT <= 0) p.say = ''; }
    p.frustration = Math.max(0, p.frustration - dt * 0.004);
    if (p.downFor > 0) {
      p.downFor -= dt; p.x += p.vx * dt; p.z += p.vz * dt; p.vx *= 1 - dt * 3; p.vz *= 1 - dt * 3;
      if (p.downFor <= 0) setAnim(p, 'getup', 0.9);
      continue;
    }
    if (p.anim !== 'move' && p.animT >= p.animDur) setAnim(p, 'move', 0);
    if (p.anim === 'getup') { p.vx = 0; p.vz = 0; continue; }
    let speed = maxSpeed(p);
    if (s.phase === 'live') {
      const urgent = dist(p, s.ball) < 14 || p.role === 'FW';
      speed *= s.ball.owner === p.id ? 0.7 : urgent ? 1 : 0.62;
      if (p.anim === 'hold' || p.anim === 'push') speed *= 0.3;
    } else speed *= s.phase === 'restart' ? 0.7 : 0.35;
    if (s.phase === 'out' || s.phase === 'halftime' || s.phase === 'fulltime') { p.tx = p.x; p.tz = p.z; }
    movePlayer(p, p.tx, p.tz, speed, dt);
    if (s.phase === 'restart' && Math.hypot(p.vx, p.vz) < 0.4) p.yaw += wrap(yawTo(s.ball.x - p.x, s.ball.z - p.z) - p.yaw) * dt * 4;
  }
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], c = list[j];
    if (a.downFor > 0 || c.downFor > 0) continue;
    const dx = c.x - a.x, dz = c.z - a.z, d2 = dx * dx + dz * dz;
    if (d2 < 0.5 && d2 > 1e-5) { const d = Math.sqrt(d2), k = ((0.71 - d) / d) * 0.5; a.x -= dx * k; a.z -= dz * k; c.x += dx * k; c.z += dz * k; }
  }
}
export const gk = keeper;
