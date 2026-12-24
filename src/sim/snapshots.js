import * as THREE from 'three';
import { lerp, lerpAngle } from './util.js';

const KEEP = 24; // snapshots, a bit over a second

function between(a, b, k, dt) {
  const out = { ...b, pos: new THREE.Vector3().copy(b.pos), yaw: lerpAngle(a.yaw, b.yaw, k) };
  if (Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) < 4) out.pos.lerpVectors(a.pos, b.pos, k); // else it teleported
  if (b.pitch !== undefined) out.pitch = lerp(a.pitch, b.pitch, k);
  if (b.state === undefined) return out;
  out.gait = lerp(a.gait, b.gait, k);
  out.phase = lerpAngle(a.phase, b.phase, k);
  out.t = b.t - (1 - k) * dt;
  if (a.state !== b.state && out.t < 0) { out.state = a.state; out.t = a.t + k * dt; }
  out.t = Math.max(0, out.t);
  return out;
}

/**
 * The recent past, and any moment in between. Browser and server both read the zombies through
 * this, which is what makes a shot land on what the player saw rather than on where the zombie
 * has got to since.
 */
export class Snapshots {
  constructor() { this.list = []; }
  get last() { return this.list.at(-1); }
  push(snap) { this.list.push(snap); if (this.list.length > KEEP) this.list.shift(); }
  clear() { this.list = []; }

  /** Everything in `key` ('zombies' or 'players') as it was at `time`. */
  at(time, key) {
    const L = this.list;
    if (!L.length) return [];
    let i = L.length - 1;
    while (i > 0 && L[i - 1].time > time) i--;
    const b = L[i], a = L[Math.max(0, i - 1)], dt = b.time - a.time;
    const k = dt > 0 ? Math.min(1, Math.max(0, (time - a.time) / dt)) : 1;
    const before = new Map(a[key].map((e) => [e.id, e]));
    return b[key].map((e) => between(before.get(e.id) ?? e, e, k, dt));
  }
}
