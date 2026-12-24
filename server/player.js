import * as THREE from 'three';
import { GRENADE, ORDER, WEAPONS, SUPPLIES } from '../src/sim/weapons.js';
import { VEST, soak } from '../src/sim/pickups.js';
import { clamp } from '../src/sim/util.js';
import { TICK } from '../src/sim/protocol.js';

const EYE = 1.62;
const numbers = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
const TOP_SPEED = 10, LEASH = 20;     // metres per second, and metres of slack after a network hiccup
const BURST = 0.25;                   // seconds of shots that may arrive bunched together

/** One person in a room. They move themselves; everything that happens to them is decided here. */
export class ServerPlayer {
  constructor(room, id, name, send) {
    this.room = room;
    this.id = id;
    this.name = name;
    this.send = send;
    this.pos = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.last = new THREE.Vector3();
    this.maxHp = 100;
    this.seq = 0;
    this.idle = 0;
    this.newGame();
  }

  newGame() {
    this.score = 0; this.kills = 0; this.heads = 0; this.downs = 0; this.shots = 0; this.hits = 0;
    this.ammo = {}; this.grenades = 0;
    this.restock();
  }

  /** At least a starting load, so nobody comes back with nothing to shoot with. */
  restock() { for (const k of ORDER) this.ammo[k] = Math.max(this.ammo[k] ?? 0, WEAPONS[k].mag + WEAPONS[k].reserve); this.grenades = Math.max(this.grenades, GRENADE.start); }

  get alive() { return this.hp > 0; }

  /** Puts the player somewhere. Positions they sent before hearing of it are ignored. */
  place(pos, why) {
    this.pos.copy(pos);
    this.last.copy(pos);
    this.eye.copy(pos).setY(pos.y + EYE);
    this.vel.set(0, 0, 0);
    this.seq = (this.seq + 1) & 0xff;
    this.slack = 4;
    if (why !== 'fix') {
      this.hp = this.maxHp; this.armor = 0; this.tossCool = 0;
      this.yaw = Math.PI * 0.02; this.pitch = 0;
      this.weapon = ORDER[0];
      this.onGround = true;
      this.sprinting = this.aiming = this.reloading = false;
      this.outside = 0; this.acidT = 0; this.cool = BURST;
    }
    this.send({ t: 'place', why, seq: this.seq, p: pos.toArray() });
  }

  move(m) {
    if (!this.alive || m.seq !== this.seq) return;
    if (m.yaw !== this.yaw || m.pitch !== this.pitch) this.idle = 0;
    this.yaw = m.yaw; this.pitch = m.pitch; this.weapon = m.weapon;
    this.onGround = m.onGround; this.sprinting = m.sprinting; this.aiming = m.aiming; this.reloading = m.reloading;
    const step = Math.hypot(m.pos.x - this.pos.x, m.pos.z - this.pos.z);
    const { bounds } = this.room.world;
    if (step > this.slack || m.pos.y > bounds.max.y + 3 || m.pos.y < bounds.min.y - 9) { this.place(this.pos.clone(), 'fix'); return; }
    this.slack -= step;
    this.pos.copy(m.pos);
    this.eye.copy(m.pos).setY(m.pos.y + EYE);
  }

  /** Checks a shot against rate of fire, ammunition and position; null when it is not allowed. */
  takeShot(m) {
    const d = Object.hasOwn(WEAPONS, m.w) ? WEAPONS[m.w] : null;
    if (!d || !this.alive || !numbers(m.o) || !numbers(m.d) || !Number.isFinite(m.s) || !Number.isFinite(m.at) || !Number.isInteger(m.seed)) return null;
    if (this.cool < 0 || this.ammo[m.w] <= 0) return null;
    const origin = new THREE.Vector3(...m.o), dir = new THREE.Vector3(...m.d);
    if (origin.distanceTo(this.eye) > 3 || dir.lengthSq() < 0.5) return null;
    this.cool -= d.rate;
    this.ammo[m.w]--;
    this.shots++;
    this.idle = 0;
    return { weapon: m.w, origin, dir: dir.normalize(), spread: clamp(m.s, d.scope ? 0 : d.spread * 0.3, 0.2), seed: m.seed };
  }

  /** Checks a throw; null when it is not allowed. */
  takeToss(m) {
    if (!this.alive || !numbers(m.o) || !numbers(m.d) || this.grenades <= 0 || this.tossCool > 0) return null;
    const origin = new THREE.Vector3(...m.o), dir = new THREE.Vector3(...m.d);
    if (origin.distanceTo(this.eye) > 3 || dir.lengthSq() < 0.5) return null;
    this.grenades--;
    this.tossCool = GRENADE.rate - BURST;
    this.idle = 0;
    return { origin, dir: dir.normalize() };
  }

  damage(amount, from, knock = 0) {
    if (!this.alive || this.room.over) return;
    if (from) amount = soak(this, amount); // a vest does not help against acid underfoot
    this.hp = Math.max(0, this.hp - amount);
    this.slack += knock / 5; // being thrown is not cheating
    this.send({ t: 'hurt', n: amount, hp: this.hp, armor: this.armor, from: from && [from.x, from.y, from.z], knock });
    if (!this.alive) this.room.onDown(this);
  }

  heal(n) { if (this.alive) this.hp = Math.min(this.maxHp, this.hp + n); }

  /** 'med', 'vest', or one of SUPPLIES. */
  collect(kind) {
    if (kind === 'med') this.heal(35);
    else if (kind === 'vest') this.armor = Math.min(VEST.max, this.armor + VEST.gain);
    else {
      for (const [k, n] of Object.entries(SUPPLIES[kind])) this.ammo[k] = Math.min(this.ammo[k] + n, WEAPONS[k].max + WEAPONS[k].mag);
      this.grenades = Math.min(GRENADE.max, this.grenades + GRENADE.supply[kind]);
    }
    this.send({ t: 'got', k: kind });
  }

  update() {
    this.slack = Math.min(LEASH, this.slack + TOP_SPEED * TICK);
    this.cool = Math.min(BURST, this.cool + TICK);
    this.tossCool -= TICK;
    this.vel.lerp(this.last.subVectors(this.pos, this.last).divideScalar(TICK).setY(0), 0.4);
    this.last.copy(this.pos);
    if (!this.alive) return;
    this.idle += TICK;

    // Rooftops and the woods cannot be reached by the horde, so they are not a refuge.
    const { nav } = this.room.world, c = nav.index(this.pos.x, this.pos.z);
    const refuge = !(c >= 0 && nav.main[c]) && nav.nearestOpen(this.pos.x, this.pos.z, 5, true) < 0;
    this.outside = refuge ? this.outside + TICK : 0;
    if (this.outside > 5) { this.outside -= 0.5; this.damage(6, null); }
  }
}
