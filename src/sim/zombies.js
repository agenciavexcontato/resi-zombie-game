import * as THREE from 'three';
import { TYPES, traits } from './types.js';
import { headPosition } from './pose.js';
import { angleTo, clamp, lerp, rand, xyz } from './util.js';

// Zombie behaviour without any rendering. The `host` it runs in is either the browser (single
// player) or a room on the server, and provides:
//   world, time, players, waves, acid   the state of the game
//   strikeDelay                         seconds between a blow landing on screen and it hurting
//   emit(event)                         tells whoever draws the game what just happened

const GRAVITY = 16;
const a = new THREE.Vector3(), b = new THREE.Vector3(), move = new THREE.Vector3();
const turn = (from, to, max) => from + clamp(angleTo(from, to), -max, max);
const flat = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);

class Zombie {
  constructor(host, id, type, x, z, hpScale) {
    this.host = host;
    this.id = id;
    this.type = type;
    this.def = TYPES[type];
    Object.assign(this, traits(id, type)); // size, speed, look
    this.pos = new THREE.Vector3(x, host.world.nav.heightAt(x, z), z);
    this.vel = new THREE.Vector3();
    this.push = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.hp = this.def.hp * hpScale;
    this.target = null;
    this.pickTarget();
    this.yaw = this.target ? Math.atan2(this.target.pos.x - x, this.target.pos.z - z) : 0;
    this.phase = Math.random() * 6;
    this.gait = 0;
    this.slow = 0;
    this.cooldown = rand(0.3, 1.2);
    this.think = Math.random() * 0.25;
    this.groan = rand(1, 6);
    this.los = false;
    this.stuck = 0;
    this.fall = 1;
    this.climb = false;
    this.mark = this.pos.clone();
    this.set('spawn');
    host.emit({ e: 'spawn', p: xyz(this.pos) });
  }

  get alive() { return this.state !== 'dead'; }
  set(state) { this.state = state; this.t = 0; this.hitDone = false; this.hurtDone = false; }

  /** The nearest player still standing; the current one gets some preference. */
  pickTarget() {
    let best = null, bd = Infinity;
    for (const p of this.host.players) {
      if (!p.alive) continue;
      const d = flat(p.pos, this.pos) * (p === this.target ? 0.8 : 1);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) this.target = best;
    else this.target ??= this.host.players[0] ?? null;
  }

  damage(amount, head, dir, power, point, by) {
    if (!this.alive) return false;
    const heavy = this.type === 'bloater';
    this.hp -= amount * (head ? this.def.headMult : 1);
    this.slow = heavy ? 0.06 : 0.22;
    if (this.state !== 'leap') this.push.addScaledVector(dir, (heavy ? 0.15 : 1) * power).setY(0);
    this.host.emit({ e: 'hit', z: this.id, k: this.type, h: head ? 1 : 0, p: xyz(point), d: xyz(dir), by: by?.id });
    if (this.hp > 0) return false;
    this.die(dir);
    return true;
  }

  die(dir) {
    headPosition(this, this.host.time, a);
    this.set('dead');
    this.fall = Math.sign(Math.sin(this.yaw) * dir.x + Math.cos(this.yaw) * dir.z) || 1; // shot from behind: falls forward
    this.host.emit({ e: 'die', z: this.id, k: this.type, p: xyz(this.pos), at: xyz(a) });
    if (this.type === 'bloater') this.host.acid.puddle(this.pos.x, this.pos.z, 1.7, 4);
  }

  update(dt, slowest) {
    const { host } = this, { world, players } = host;
    const nav = world.nav;
    this.t += dt;

    if (this.state === 'dead') {
      this.pos.y = lerp(this.pos.y, nav.heightAt(this.pos.x, this.pos.z), Math.min(1, dt * 10)) - (this.t > 3 ? dt * 0.5 : 0);
      return this.t < 5;
    }

    this.think -= dt;
    const thinking = this.think < 0;
    if (thinking || !this.target?.alive) this.pickTarget();
    const player = this.target;
    if (!player) return true;

    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dy = player.pos.y - this.pos.y;
    const dist = Math.hypot(dx, dz);
    const toPlayer = Math.atan2(dx, dz);
    this.slow = Math.max(0, this.slow - dt);
    this.cooldown -= dt;
    if (thinking) {
      this.think = 0.22 + Math.random() * 0.1;
      this.los = dist < 26 && world.hasLineOfSight(a.copy(this.pos).setY(this.pos.y + 1.5), player.eye);
    }
    this.groan -= dt;
    if (this.groan < 0) {
      this.groan = rand(4, 10);
      if (dist < 32) host.emit({ e: 'groan', k: this.type, p: xyz(this.pos) });
    }

    move.set(0, 0, 0);
    switch (this.state) {
      case 'spawn':
        if (this.t > 1.1) this.set('chase');
        break;

      case 'chase': {
        const next = player.alive && this.chooseAttack(dist, dy);
        if (next) { this.set(next); break; }
        if (dist < 1.6 && this.los && Math.abs(dy) < 1.2) this.dir.set(dx / dist, 0, dz / dist);
        else if (!nav.steer(this.pos.x, this.pos.z, this.dir)) this.dir.set(dx / (dist || 1), 0, dz / (dist || 1)).multiplyScalar(dist > 1 ? 1 : 0);
        const reach = this.def.radius + 0.75;
        if (dist > reach || Math.abs(dy) > 1.6) {
          move.copy(this.dir).multiplyScalar(this.speed * (this.slow > 0 ? 0.35 : 1) * slowest);
          this.yaw = turn(this.yaw, Math.atan2(this.dir.x, this.dir.z), dt * 7);
        } else this.yaw = turn(this.yaw, toPlayer, dt * 7);
        this.unstick(dt, dist);
        break;
      }

      case 'claw': // walker: 0.45s wind-up, then a two-handed swipe
        this.yaw = turn(this.yaw, toPlayer, dt * 5);
        if (this.t < 0.45) move.set(dx, 0, dz).normalize().multiplyScalar(dist > 1 ? 1.4 : 0);
        this.strike(0.45, dist < 1.95 && Math.abs(dy) < 1.7, 12, 2);
        if (this.t > 0.95) { this.cooldown = 0.35; this.set('chase'); }
        break;

      case 'scratch': // leaper caught too close to pounce
        this.yaw = turn(this.yaw, toPlayer, dt * 8);
        this.strike(0.25, dist < 1.8 && Math.abs(dy) < 1.7, 7, 1);
        if (this.t > 0.55) { this.cooldown = 0.45; this.set('chase'); }
        break;

      case 'crouch': // leaper: telegraph, then commit to where the player is heading
        this.yaw = turn(this.yaw, toPlayer, dt * 9);
        if (this.t > 0.42) {
          const T = clamp(dist / 11, 0.38, 0.75);
          const tx = dx + player.vel.x * T * 0.6, tz = dz + player.vel.z * T * 0.6;
          this.vel.set(tx / T, (clamp(dy, -3, 2.5) + 0.5 * GRAVITY * T * T) / T, tz / T);
          this.yaw = Math.atan2(tx, tz);
          host.emit({ e: 'shriek', p: xyz(this.pos) });
          this.set('leap');
        }
        break;

      case 'leap': {
        this.vel.y -= GRAVITY * dt;
        const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
        if (nav.canStand(nx, nz, this.pos.y)) { this.pos.x = nx; this.pos.z = nz; } else { this.vel.x = this.vel.z = 0; }
        this.pos.y += this.vel.y * dt;
        // Whoever is in the way takes the pounce, not only the one it was aimed at.
        const caught = !this.hitDone && players.find((p) => p.alive && flat(p.pos, this.pos) < 1.15 && Math.abs(p.pos.y - this.pos.y) < 1.5);
        if (caught) {
          this.hitDone = true;
          caught.damage(19, this.pos, 6);
          this.vel.x *= 0.2; this.vel.z *= 0.2;
        }
        const h = nav.heightAt(this.pos.x, this.pos.z);
        if (this.t > 0.15 && this.pos.y <= h) {
          this.pos.y = h;
          this.vel.set(0, 0, 0);
          this.set('recover');
        }
        break;
      }

      case 'recover':
        if (this.t > 0.65) { this.cooldown = rand(1.2, 2.2); this.set('chase'); }
        break;

      case 'vomit': // bloater: lobbed acid that leaves a burning puddle
        this.yaw = turn(this.yaw, toPlayer, dt * 4);
        if (this.t > 0.85 && !this.hitDone) { this.hitDone = true; this.spit(player); }
        if (this.t > 1.5) { this.cooldown = rand(2.4, 3.8); this.set('chase'); }
        break;

      case 'slam': // bloater: shock wave, can be jumped over
        this.yaw = turn(this.yaw, toPlayer, dt * 2);
        if (this.t > 0.85 && !this.hitDone) {
          this.hitDone = true;
          host.emit({ e: 'slam', p: xyz(this.pos) });
        }
        if (this.t > 0.85 + host.strikeDelay && !this.hurtDone) {
          this.hurtDone = true;
          for (const p of players) {
            if (!p.alive || flat(p.pos, this.pos) >= 4.4 || Math.abs(p.pos.y - this.pos.y) >= 2) continue;
            const airborne = p.pos.y - nav.heightAt(p.pos.x, p.pos.z) > 0.45 && !p.onGround;
            if (!airborne) p.damage(30, this.pos, 11);
          }
        }
        if (this.t > 1.6) { this.cooldown = 1; this.set('chase'); }
        break;
    }

    if (this.state !== 'leap') this.walk(dt, move, nav);
    this.gait = lerp(this.gait, move.length(), Math.min(1, dt * 8));
    this.phase += dt * (this.type === 'runner' ? 2.0 : 2.7) * this.gait;
    return true;
  }

  chooseAttack(dist, dy) {
    if (this.cooldown > 0) return null;
    const level = Math.abs(dy) < 1.7;
    if (this.type === 'walker') return dist < 1.6 && level && 'claw';
    if (this.type === 'runner') {
      if (dist < 1.7 && level) return 'scratch';
      return dist > 3 && dist < 8.5 && this.los && Math.abs(dy) < 3 && 'crouch';
    }
    if (dist < 3.1 && level) return 'slam';
    return dist > 4.5 && dist < 24 && this.los && 'vomit';
  }

  strike(at, inReach, dmg, knock) {
    if (this.t >= at && !this.hitDone) {
      this.hitDone = true;
      this.host.emit({ e: 'swipe', p: xyz(this.pos) });
    }
    if (this.t >= at + this.host.strikeDelay && !this.hurtDone) {
      this.hurtDone = true;
      if (inReach) this.target.damage(dmg, this.pos, knock);
    }
  }

  spit(player) {
    headPosition(this, this.host.time, a);
    a.x += Math.sin(this.yaw) * 0.35; a.z += Math.cos(this.yaw) * 0.35;
    const g = 13, d = flat(player.pos, a), T = clamp(d / 13, 0.45, 1.6);
    const tx = player.pos.x + player.vel.x * T * 0.55, tz = player.pos.z + player.vel.z * T * 0.55;
    b.set((tx - a.x) / T, (player.pos.y + 0.5 - a.y + 0.5 * g * T * T) / T, (tz - a.z) / T);
    this.host.acid.lob(a, b, g);
  }

  walk(dt, m, nav) {
    this.push.multiplyScalar(Math.exp(-dt * 7));
    const vx = m.x + this.push.x, vz = m.z + this.push.z;
    const h0 = nav.heightAt(this.pos.x, this.pos.z);
    const climbing = h0 - this.pos.y > 0.35; // finish hauling the body up before moving on
    const k = climbing ? 0.25 : 1;
    const nx = this.pos.x + vx * dt * k, nz = this.pos.z + vz * dt * k;
    if (nav.canStand(nx, nz, this.pos.y)) { this.pos.x = nx; this.pos.z = nz; }
    else if (nav.canStand(nx, this.pos.z, this.pos.y)) this.pos.x = nx;
    else if (nav.canStand(this.pos.x, nz, this.pos.y)) this.pos.z = nz;
    else if (!nav.canStand(this.pos.x, this.pos.z, this.pos.y)) { this.pos.x = nx; this.pos.z = nz; } // walk out of a wall
    const h = nav.heightAt(this.pos.x, this.pos.z);
    if (h > this.pos.y) this.pos.y = Math.min(h, this.pos.y + dt * (h - this.pos.y > 0.35 ? 2.6 : 7));
    else { this.vel.y = Math.min(0, this.vel.y) - GRAVITY * dt; this.pos.y += this.vel.y * dt; if (this.pos.y <= h) { this.pos.y = h; this.vel.y = 0; } }
    this.climb = climbing;
  }

  /** Zombies that are wedged, or left far behind, come back somewhere useful. */
  unstick(dt, dist) {
    this.stuck += dt;
    if (this.stuck < 5) return;
    const { nav } = this.host.world;
    const lost = dist > 4 && this.mark.distanceTo(this.pos) < 0.7;
    const far = !this.los && nav.pathDistance(this.pos.x, this.pos.z) > 75;
    this.stuck = 0;
    this.mark.copy(this.pos);
    if (!lost && !far) return;
    const p = this.host.waves.findSpawn();
    if (!p) return;
    this.pos.set(p.x, nav.heightAt(p.x, p.z), p.z);
    this.set('spawn');
  }
}

export class Horde {
  constructor(host) { this.host = host; this.list = []; this.byId = new Map(); this.nextId = Math.floor(Math.random() * 60000); }
  get aliveCount() { let n = 0; for (const z of this.list) if (z.alive) n++; return n; }
  get(id) { return this.byId.get(id); }

  spawn(type, x, z, hpScale) {
    this.nextId = (this.nextId + 1) & 0xffff; // ids travel as 16 bits
    const zombie = new Zombie(this.host, this.nextId, type, x, z, hpScale);
    this.list.push(zombie);
    this.byId.set(zombie.id, zombie);
    return zombie;
  }

  update(dt) {
    const L = this.list, nav = this.host.world.nav;
    const shift = (z, x, k) => {
      const nx = z.pos.x + x, nz = z.pos.z + k;
      if (nav.canStand(nx, nz, z.pos.y)) { z.pos.x = nx; z.pos.z = nz; }
    };
    // Personal space, so a crowd surrounds the player instead of stacking up.
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (!p.alive || p.state === 'leap') continue;
      for (let j = i + 1; j < L.length; j++) {
        const q = L[j];
        if (!q.alive || q.state === 'leap') continue;
        const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z, r = p.def.radius + q.def.radius + 0.12, d = Math.hypot(dx, dz);
        if (d >= r || d < 1e-4) continue;
        const f = ((r - d) / d) * Math.min(0.5, dt * 14); // the lighter one gives way
        const share = p.type === q.type ? 0.5 : p.type === 'bloater' ? 0.15 : q.type === 'bloater' ? 0.85 : 0.5;
        shift(p, -dx * f * share, -dz * f * share);
        shift(q, dx * f * (1 - share), dz * f * (1 - share));
      }
    }
    const hurry = this.host.waves.remaining <= 3 ? 1.3 : 1;
    this.list = L.filter((z) => {
      if (z.update(dt, hurry)) return true;
      this.byId.delete(z.id);
      return false;
    });
  }

  clear() { this.list = []; this.byId.clear(); }
}
