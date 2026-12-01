import type { Ball } from './types';
import { PITCH } from './laws';
export const BALL_R = 0.11;
export function stepBall(b: Ball, dt: number, wet = false): 'post' | 'bounce' | null {
  let sound: 'post' | 'bounce' | null = null;
  const px = b.x;
  b.vy -= 9.81 * dt;
  const air = 1 - 0.12 * dt;
  b.vx *= air; b.vz *= air;
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  if (b.y <= BALL_R) {
    b.y = BALL_R;
    if (b.vy < -1.2) { b.vy = -b.vy * 0.55; b.vx *= 0.85; b.vz *= 0.85; sound = 'bounce'; } else b.vy = 0;
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 0) { const k = Math.max(0, sp - (wet ? 2.2 : 3.2) * dt) / sp; b.vx *= k; b.vz *= k; }
  }
  // posts and crossbar
  const gx = Math.sign(b.x) * PITCH.HL;
  if ((px - gx) * (b.x - gx) <= 0 && px !== b.x) {
    const post = Math.abs(Math.abs(b.z) - PITCH.GOAL_W) < 0.17 && b.y < PITCH.GOAL_H + 0.1;
    const bar = Math.abs(b.y - PITCH.GOAL_H) < 0.17 && Math.abs(b.z) < PITCH.GOAL_W;
    if (post || bar) { b.vx *= -0.55; b.x = px; sound = 'post'; }
  }
  // the net and the advertising boards stop the ball
  if (Math.abs(b.x) > PITCH.HL + 0.3 && Math.abs(b.z) < PITCH.GOAL_W && b.y < PITCH.GOAL_H && Math.abs(b.x) < PITCH.HL + 3) { b.vx *= 0.7; b.vz *= 0.7; if (Math.abs(b.x) > PITCH.HL + 1.7) { b.x = Math.sign(b.x) * (PITCH.HL + 1.7); b.vx = 0; } }
  if (Math.abs(b.x) > PITCH.HL + 4.5) { b.x = Math.sign(b.x) * (PITCH.HL + 4.5); b.vx *= -0.2; }
  if (Math.abs(b.z) > PITCH.HW + 3.5) { b.z = Math.sign(b.z) * (PITCH.HW + 3.5); b.vz *= -0.2; }
  return sound;
}
/** Launch speed so a rolling ball arrives `d` metres away with roughly `arrive` m/s. */
export const passSpeed = (d: number, arrive = 5) => Math.min(27, Math.sqrt(arrive * arrive + 2 * 4.6 * d));
