import * as THREE from 'three';
import { xyz } from './util.js';

const _step = new THREE.Vector3(), _dir = new THREE.Vector3(), _c = new THREE.Vector3();

/** Acid in flight and on the ground, and who it burns. */
export class Acid {
  constructor(host) { this.host = host; this.globs = []; this.puddles = []; this.nextId = 0; }

  lob(from, velocity, gravity) {
    const g = { id: ++this.nextId, pos: from.clone(), v: velocity.clone(), g: gravity, t: 0 };
    this.globs.push(g);
    this.host.emit({ e: 'spit', id: g.id, p: xyz(from), v: xyz(velocity), g: gravity });
  }

  puddle(x, z, r, life) {
    this.puddles.push({ x, y: this.host.world.nav.heightAt(x, z), z, r, t: life });
    this.host.emit({ e: 'puddle', p: xyz({ x, y: 0, z }), r, life });
  }

  /** True when the point is standing in acid. */
  covers(p) {
    return this.puddles.some((a) => a.t > 0.4 && Math.hypot(p.x - a.x, p.z - a.z) < a.r * 0.9 && Math.abs(p.y - a.y) < 0.7);
  }

  #land(at) {
    const { world, players } = this.host;
    if (Math.abs(at.y - world.nav.heightAt(at.x, at.z)) < 2) this.puddle(at.x, at.z, 1.9, 5.5);
    for (const p of players) if (p.alive && at.distanceTo(_c.copy(p.pos).setY(p.pos.y + 0.9)) < 2) p.damage(16, at, 1);
  }

  update(dt) {
    const { world, players } = this.host;
    this.globs = this.globs.filter((g) => {
      g.t += dt;
      _step.copy(g.v).multiplyScalar(dt);
      const hit = world.raycast(g.pos, _dir.copy(_step).normalize(), _step.length() + 0.1);
      const body = players.some((p) => Math.hypot(g.pos.x - p.pos.x, g.pos.z - p.pos.z) < 0.65 && g.pos.y > p.pos.y - 0.2 && g.pos.y < p.pos.y + 1.9);
      if (hit || body || g.t > 5) {
        const at = hit ? hit.point.clone() : g.pos;
        this.host.emit({ e: 'splat', id: g.id, p: xyz(at) });
        if (g.t <= 5) this.#land(at);
        return false;
      }
      g.pos.add(_step);
      g.v.y -= g.g * dt;
      return true;
    });
    this.puddles = this.puddles.filter((a) => (a.t -= dt) > 0);
    for (const p of players) {
      p.acidT = (p.acidT ?? 0) - dt;
      if (p.acidT <= 0 && p.alive && this.covers(p.pos)) { p.acidT = 0.5; p.damage(5, null); }
    }
  }

  clear() { this.globs = []; this.puddles = []; }
}
