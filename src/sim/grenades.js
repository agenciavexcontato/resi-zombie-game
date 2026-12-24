import * as THREE from 'three';
import { GRENADE } from './weapons.js';
import { clamp, xyz } from './util.js';

const _dir = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Vector3(), _mid = new THREE.Vector3();

/** Moves a grenade { pos, v, t } one step, bouncing off the map. Page and server both use it. */
export function flyGrenade(g, dt, world) {
  g.t += dt;
  g.v.y -= GRENADE.gravity * dt;
  const step = g.v.length() * dt;
  if (step < 1e-5) return;
  _dir.copy(g.v).normalize();
  const hit = world.raycast(g.pos, _dir, step + 0.08);
  if (!hit) { g.pos.addScaledVector(g.v, dt); return; }
  _n.copy(hit.face.normal);
  if (_n.dot(_dir) > 0) _n.negate();
  g.pos.copy(hit.point).addScaledVector(_n, 0.09);
  const into = g.v.dot(_n);
  g.v.addScaledVector(_n, -into).multiplyScalar(0.7).addScaledVector(_n, -into * 0.38);
}

/** Grenades in the air and on the ground, and what they do when they go off. */
export class Grenades {
  constructor(host) { this.host = host; this.list = []; this.nextId = 0; }

  toss(by, origin, dir) {
    const v = dir.clone().multiplyScalar(GRENADE.speed);
    v.y += GRENADE.lift;
    const g = { id: ++this.nextId, by, pos: origin.clone(), v, t: 0 };
    this.list.push(g);
    this.host.emit({ e: 'toss', id: g.id, p: xyz(g.pos), v: xyz(g.v), by: by.id });
  }

  update(dt) {
    const due = [];
    this.list = this.list.filter((g) => {
      flyGrenade(g, dt, this.host.world);
      if (g.t < GRENADE.fuse) return true;
      due.push(g);
      return false;
    });
    for (const g of due) this.#explode(g);
  }

  #explode({ id, by, pos }) {
    const { world, horde } = this.host;
    this.host.emit({ e: 'boom', id, p: xyz(pos) });
    _c.copy(pos).setY(pos.y + 0.25);
    const kills = [];
    let hits = 0;
    for (const zombie of [...horde.list]) {
      if (!zombie.alive) continue;
      _mid.copy(zombie.pos).setY(zombie.pos.y + 0.9);
      const d = _c.distanceTo(_mid);
      if (d >= GRENADE.reach || (d > 1 && !world.hasLineOfSight(_c, _mid))) continue; // walls and cars give cover
      const away = _mid.clone().sub(_c).setY(0);
      if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
      hits++;
      const power = clamp(1.2 - d / GRENADE.reach, 0, 1);
      if (zombie.damage(GRENADE.damage * power, false, away.normalize(), 9 * power, _mid, null)) kills.push({ zombie, head: false });
    }
    const own = _c.distanceTo(_mid.copy(by.pos).setY(by.pos.y + 0.9)); // only the thrower can hurt themselves
    if (own < GRENADE.danger && by.alive && world.hasLineOfSight(_c, _mid)) by.damage(Math.round(GRENADE.own * (1 - own / GRENADE.danger)) + 5, _c.clone(), 7);
    if (hits) this.host.onBlast(by, kills);
  }

  clear() { this.list = []; }
}
