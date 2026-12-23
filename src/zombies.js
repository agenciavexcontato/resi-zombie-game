import * as THREE from 'three';
import { Rig } from './characters.js';

export const TYPES = {
  // Slow and steady. Grabs and claws at arm's length.
  walker: { name: 'Walker', hp: 100, speed: [1.7, 2.6], scale: 1, bodyR: 0.29, headR: 0.2, radius: 0.35, score: 100, headMult: 2.4 },
  // Fragile and fast. Crouches, then pounces from several metres away.
  runner: { name: 'Leaper', hp: 65, speed: [5.0, 5.9], scale: 0.98, bodyR: 0.25, headR: 0.2, radius: 0.32, score: 150, headMult: 2.4 },
  // A walking tank. Lobs acid from range and slams the ground up close.
  bloater: { name: 'Bloater', hp: 430, speed: [1.35, 1.6], scale: 1.22, bodyR: 0.66, headR: 0.24, radius: 0.7, score: 400, headMult: 1.7 },
};

const GRAVITY = 16;
const BLOOD = { walker: '#7a1512', runner: '#a3201a', bloater: '#8fb52a' };
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), onRay = new THREE.Vector3(), move = new THREE.Vector3();
const ray = new THREE.Ray();
const lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const turn = (from, to, max) => {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + clamp(d, -max, max);
};

class Zombie {
  constructor(game, type, x, z, hpScale) {
    this.game = game;
    this.type = type;
    this.def = TYPES[type];
    this.size = rand(0.94, 1.06);
    this.rig = new Rig(type, { scale: this.def.scale * this.size });
    this.pos = new THREE.Vector3(x, game.world.nav.heightAt(x, z), z);
    this.vel = new THREE.Vector3();
    this.push = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.hp = this.def.hp * hpScale;
    this.speed = rand(...this.def.speed);
    this.yaw = Math.atan2(game.player.pos.x - x, game.player.pos.z - z);
    this.phase = Math.random() * 6;
    this.gait = 0;
    this.flash = 0;
    this.slow = 0;
    this.cooldown = rand(0.3, 1.2);
    this.think = Math.random() * 0.25;
    this.groan = rand(1, 6);
    this.los = false;
    this.stuck = 0;
    this.mark = this.pos.clone();
    this.set('spawn');
    game.scene.add(this.rig.root);
    game.fx.burst(a.copy(this.pos).setY(this.pos.y + 0.1), { n: 14, color: '#8d7b62', speed: 2.6, size: 0.1, life: 0.8 });
    this.animate(0);
  }

  get alive() { return this.state !== 'dead'; }
  set(state) { this.state = state; this.t = 0; this.hitDone = false; }

  /** Nearest hit along a ray, or null. */
  hitTest(origin, dir, far) {
    ray.origin.copy(origin);
    ray.direction.copy(dir);
    const s = this.rig.root.scale.x;
    const capsule = (p0, p1, r) => {
      const d2 = ray.distanceSqToSegment(p0, p1, onRay);
      if (d2 > r * r) return Infinity;
      return Math.max(0, onRay.distanceTo(origin) - Math.sqrt(r * r - d2));
    };
    this.rig.head.getWorldPosition(b);
    // Broad phase around the middle of the body.
    a.copy(this.pos).lerp(b, 0.5);
    if (ray.distanceSqToPoint(a) > 3.2) return null;

    const up = c.set(0, 0.14 * s, 0).applyQuaternion(this.rig.head.getWorldQuaternion(new THREE.Quaternion()));
    const h0 = b.clone().add(up);
    const head = capsule(h0, h0.clone().add(up.multiplyScalar(0.5)), this.def.headR * s);
    this.rig.hips.getWorldPosition(a);
    const body = Math.min(capsule(a, b.clone(), this.def.bodyR * s), capsule(this.pos, a, this.def.bodyR * 0.8 * s));
    const dist = Math.min(head, body);
    if (dist > far || dist === Infinity) return null;
    return { zombie: this, dist, head: head <= body + 0.08 };
  }

  damage(amount, head, dir, power, point) {
    if (!this.alive) return false;
    const heavy = this.type === 'bloater';
    this.hp -= amount * (head ? this.def.headMult : 1);
    this.flash = 1;
    this.slow = heavy ? 0.06 : 0.22;
    if (this.state !== 'leap') this.push.addScaledVector(dir, (heavy ? 0.15 : 1) * power).setY(0);
    this.game.fx.burst(point, { n: head ? 9 : 5, color: BLOOD[this.type], speed: 2.6, size: 0.055, dir });
    if (this.hp > 0) return false;
    this.die(dir);
    return true;
  }

  die(dir) {
    this.set('dead');
    this.fall = Math.sign(Math.sin(this.yaw) * dir.x + Math.cos(this.yaw) * dir.z) || 1; // shot from behind: falls forward
    this.game.audio.groan(this.type, this.pos, true);
    this.rig.head.getWorldPosition(a);
    this.game.fx.burst(a, { n: 16, color: BLOOD[this.type], speed: 3.4, size: 0.08, life: 0.9 });
    if (this.type === 'bloater') {
      a.copy(this.pos).setY(this.pos.y + 1);
      this.game.fx.burst(a, { n: 40, color: '#a4e02c', speed: 5, size: 0.13, life: 1 });
      this.game.fx.puddle(this.pos.x, this.pos.z, 1.7, 4);
      this.game.audio.splash(this.pos);
    }
  }

  update(dt, slowest) {
    const { player, world } = this.game;
    const nav = world.nav;
    this.t += dt;
    this.flash = Math.max(0, this.flash - dt * 7);
    this.rig.material.emissive.setRGB(this.flash * 0.7, this.flash * 0.22, this.flash * 0.16);

    if (this.state === 'dead') {
      this.pos.y = lerp(this.pos.y, nav.heightAt(this.pos.x, this.pos.z), Math.min(1, dt * 10)) - (this.t > 3 ? dt * 0.5 : 0);
      this.animate(dt);
      return this.t < 5;
    }

    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dy = player.pos.y - this.pos.y;
    const dist = Math.hypot(dx, dz);
    const toPlayer = Math.atan2(dx, dz);
    this.slow = Math.max(0, this.slow - dt);
    this.cooldown -= dt;
    this.think -= dt;
    if (this.think < 0) {
      this.think = 0.22 + Math.random() * 0.1;
      this.los = dist < 26 && world.hasLineOfSight(a.copy(this.pos).setY(this.pos.y + 1.5), player.eye);
    }
    this.groan -= dt;
    if (this.groan < 0) {
      this.groan = rand(4, 10);
      if (dist < 32) this.game.audio.groan(this.type, this.pos);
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
          this.game.audio.shriek(this.pos);
          this.set('leap');
        }
        break;

      case 'leap': {
        this.vel.y -= GRAVITY * dt;
        const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
        if (nav.canStand(nx, nz, this.pos.y)) { this.pos.x = nx; this.pos.z = nz; } else { this.vel.x = this.vel.z = 0; }
        this.pos.y += this.vel.y * dt;
        if (!this.hitDone && dist < 1.15 && Math.abs(dy) < 1.5) {
          this.hitDone = true;
          player.damage(19, this.pos, 6);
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
        if (this.t > 0.85 && !this.hitDone) { this.hitDone = true; this.spit(); }
        if (this.t > 1.5) { this.cooldown = rand(2.4, 3.8); this.set('chase'); }
        break;

      case 'slam': // bloater: shock wave, can be jumped over
        this.yaw = turn(this.yaw, toPlayer, dt * 2);
        if (this.t > 0.85 && !this.hitDone) {
          this.hitDone = true;
          this.game.fx.shockwave(this.pos.x, this.pos.z, 4.4);
          this.game.audio.slam(this.pos);
          this.game.shake(clamp(1.1 - dist / 14, 0, 0.8));
          const airborne = player.pos.y - nav.heightAt(player.pos.x, player.pos.z) > 0.45 && !player.onGround;
          if (dist < 4.4 && Math.abs(dy) < 2 && !airborne) player.damage(30, this.pos, 11);
        }
        if (this.t > 1.6) { this.cooldown = 1; this.set('chase'); }
        break;
    }

    if (this.state !== 'leap') this.walk(dt, move, nav);
    this.gait = lerp(this.gait, move.length(), Math.min(1, dt * 8));
    this.phase += dt * (this.type === 'runner' ? 2.0 : 2.7) * this.gait;
    this.animate(dt);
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
    if (this.t < at || this.hitDone) return;
    this.hitDone = true;
    this.game.audio.swipe(this.pos);
    if (inReach) this.game.player.damage(dmg, this.pos, knock);
  }

  spit() {
    const { player, fx, audio } = this.game;
    this.rig.head.getWorldPosition(a);
    a.x += Math.sin(this.yaw) * 0.35; a.z += Math.cos(this.yaw) * 0.35;
    const g = 13, d = Math.hypot(player.pos.x - a.x, player.pos.z - a.z), T = clamp(d / 13, 0.45, 1.6);
    const tx = player.pos.x + player.vel.x * T * 0.55, tz = player.pos.z + player.vel.z * T * 0.55;
    b.set((tx - a.x) / T, (player.pos.y + 0.5 - a.y + 0.5 * g * T * T) / T, (tz - a.z) / T);
    fx.burst(a, { n: 10, color: '#b7f23c', speed: 2.5, size: 0.06 });
    audio.spit(this.pos);
    fx.throwAcid(a, b, g, (at) => {
      fx.burst(at, { n: 22, color: '#a4e02c', speed: 4, size: 0.09 });
      audio.splash(at);
      const ground = this.game.world.nav.heightAt(at.x, at.z);
      if (Math.abs(at.y - ground) < 2) fx.puddle(at.x, at.z, 1.9, 5.5);
      if (at.distanceTo(c.copy(player.pos).setY(player.pos.y + 0.9)) < 2) player.damage(16, at, 1);
    });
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
    const lost = dist > 4 && this.mark.distanceTo(this.pos) < 0.7;
    const far = !this.los && this.game.world.nav.pathDistance(this.pos.x, this.pos.z) > 75;
    this.stuck = 0;
    this.mark.copy(this.pos);
    if (!lost && !far) return;
    const p = this.game.waves.findSpawn();
    if (!p) return;
    this.pos.set(p.x, this.game.world.nav.heightAt(p.x, p.z), p.z);
    this.set('spawn');
  }

  animate() {
    const r = this.rig, t = this.t, sw = Math.sin(this.phase), cw = Math.cos(this.phase);
    const amt = clamp(this.gait / this.speed, 0, 1);
    const root = r.root;
    root.position.copy(this.pos);
    root.rotation.set(0, this.yaw, 0);
    const idle = Math.sin(this.game.time * 1.7 + this.phase);
    const legs = (s, knee) => {
      r.legL.rotation.x = -sw * s * amt; r.legR.rotation.x = sw * s * amt;
      r.shinL.rotation.x = Math.max(0, cw) * knee * amt; r.shinR.rotation.x = Math.max(0, -cw) * knee * amt;
    };
    r.legL.rotation.z = r.legR.rotation.z = 0;
    r.hips.position.y = r.dims.hip;

    if (this.type === 'walker') {
      legs(0.5, 0.7);
      r.legR.rotation.x *= 0.6; r.shinR.rotation.x *= 0.4; // drags one foot
      r.hips.position.y -= Math.abs(cw) * 0.03 * amt;
      r.torso.rotation.set(0.16 + idle * 0.03, sw * 0.12, sw * 0.09);
      r.head.rotation.set(0.05, idle * 0.15, 0.22 + idle * 0.05);
      r.armL.rotation.set(-1.35 + sw * 0.12, 0, 0.08); r.armR.rotation.set(-1.1 - sw * 0.14, 0, -0.1);
      r.foreL.rotation.set(-0.2 + idle * 0.1, 0, 0); r.foreR.rotation.set(-0.35, 0, 0);
      if (this.state === 'claw') {
        const w = clamp(t / 0.45, 0, 1), s = clamp((t - 0.45) / 0.13, 0, 1), back = clamp((t - 0.65) / 0.3, 0, 1);
        const x = lerp(lerp(-1.3, -2.7, w), -0.5, s);
        r.armL.rotation.x = r.armR.rotation.x = lerp(x, -1.2, back);
        r.torso.rotation.x = lerp(lerp(0.16, -0.25, w), 0.6, s) * (1 - back) + 0.16 * back;
      }
    } else if (this.type === 'runner') {
      legs(1.05, 1.5);
      const hunch = 0.75;
      r.hips.position.y -= 0.1 + Math.abs(sw) * 0.08 * amt;
      r.torso.rotation.set(hunch + sw * 0.08, sw * 0.2, 0);
      r.head.rotation.set(-hunch + 0.05, -sw * 0.2, Math.sin(this.game.time * 9 + this.yaw) * 0.09);
      r.armL.rotation.set(-0.5 + sw * 1.1 * amt, 0, 0.35); r.armR.rotation.set(-0.5 - sw * 1.1 * amt, 0, -0.35);
      r.foreL.rotation.set(-0.7, 0, 0); r.foreR.rotation.set(-0.7, 0, 0);
      const crouch = (k) => {
        r.hips.position.y = r.dims.hip - 0.38 * k;
        r.legL.rotation.x = r.legR.rotation.x = -1.25 * k; r.shinL.rotation.x = r.shinR.rotation.x = 1.9 * k;
        r.torso.rotation.x = hunch + 0.3 * k; r.head.rotation.x = -hunch - 0.25 * k;
        r.armL.rotation.x = r.armR.rotation.x = 0.7 * k;
      };
      if (this.state === 'crouch') crouch(clamp(t / 0.25, 0, 1));
      else if (this.state === 'recover') crouch(1 - clamp((t - 0.25) / 0.4, 0, 1));
      else if (this.state === 'leap') {
        r.torso.rotation.x = 1.15; r.head.rotation.x = -1.05;
        r.armL.rotation.set(-2.5, 0, 0.25); r.armR.rotation.set(-2.5, 0, -0.25);
        r.foreL.rotation.x = r.foreR.rotation.x = -0.25;
        r.legL.rotation.x = 0.7; r.legR.rotation.x = 0.35; r.shinL.rotation.x = 0.5; r.shinR.rotation.x = 1;
      } else if (this.state === 'scratch') {
        const s = Math.sin(clamp(t / 0.5, 0, 1) * Math.PI);
        r.armR.rotation.x = -2.2 * s; r.armL.rotation.x = -1.2 * s; r.torso.rotation.y = 0.7 * s;
      }
    } else {
      legs(0.35, 0.45);
      r.hips.position.y -= Math.abs(cw) * 0.03 * amt;
      r.torso.rotation.set(0.05, sw * 0.1, sw * 0.1 * amt);
      const breathe = 1 + Math.sin(this.game.time * 2.4 + this.speed) * 0.018;
      r.torso.scale.set(breathe, 1, breathe);
      r.head.rotation.set(0.05, 0, idle * 0.08);
      r.armL.rotation.set(-0.15 - sw * 0.25 * amt, 0, 0.42); r.armR.rotation.set(-0.15 + sw * 0.25 * amt, 0, -0.42);
      r.foreL.rotation.set(-0.35, 0, -0.25); r.foreR.rotation.set(-0.35, 0, 0.25);
      if (this.state === 'vomit') {
        const w = clamp(t / 0.8, 0, 1), s = clamp((t - 0.85) / 0.12, 0, 1), back = clamp((t - 1.1) / 0.4, 0, 1);
        const x = lerp(-0.35 * w, 0.45, s) * (1 - back);
        r.torso.rotation.x = x; r.head.rotation.x = x * 1.2;
        r.torso.scale.multiplyScalar(1 + 0.1 * w * (1 - s));
        r.armL.rotation.set(0.5 * w * (1 - back), 0, 0.7); r.armR.rotation.set(0.5 * w * (1 - back), 0, -0.7);
      } else if (this.state === 'slam') {
        const w = clamp(t / 0.75, 0, 1), s = clamp((t - 0.77) / 0.1, 0, 1), back = clamp((t - 1.15) / 0.45, 0, 1);
        const x = lerp(lerp(-0.2, -2.9, w), -0.75, s);
        r.armL.rotation.set(lerp(x, -0.15, back), 0, 0.15); r.armR.rotation.set(lerp(x, -0.15, back), 0, -0.15);
        r.torso.rotation.x = lerp(lerp(0, -0.25, w), 0.75, s) * (1 - back);
        r.hips.position.y -= 0.16 * s * (1 - back);
      }
    }

    if (this.climb && this.state === 'chase') { r.armL.rotation.x = -2.6 + sw * 0.4; r.armR.rotation.x = -2.6 - sw * 0.4; r.legL.rotation.x = -0.9; r.shinL.rotation.x = 1.2; }
    if (this.state === 'spawn') { // claws its way out of the ground
      const k = clamp(t / 1.05, 0, 1), e = 1 - (1 - k) ** 2;
      root.position.y -= (1 - e) * 1.9 * r.root.scale.x;
      r.armL.rotation.x = lerp(-2.9, r.armL.rotation.x, e); r.armR.rotation.x = lerp(-2.7, r.armR.rotation.x, e);
    } else if (this.state === 'dead') {
      const k = clamp(t / 0.55, 0, 1), e = k * k;
      root.rotation.x = this.fall * e * 1.5;
      root.position.y += Math.sin(k * Math.PI) * 0.08 + e * (this.type === 'bloater' ? 0.5 : 0.14);
      r.armL.rotation.set(-0.6 * e, 0, 0.9 * e); r.armR.rotation.set(-1.4 * e, 0, -0.7 * e);
      r.legL.rotation.set(-0.3 * e, 0, 0.2 * e); r.legR.rotation.set(0.15 * e, 0, -0.15 * e);
      r.shinL.rotation.x = 0.6 * e;
    }
  }

  dispose() { this.rig.dispose(); }
}

export class Horde {
  constructor(game) { this.game = game; this.list = []; }
  get aliveCount() { let n = 0; for (const z of this.list) if (z.alive) n++; return n; }

  spawn(type, x, z, hpScale) {
    const zombie = new Zombie(this.game, type, x, z, hpScale);
    this.list.push(zombie);
    return zombie;
  }

  hitTest(origin, dir, far) {
    let best = null;
    for (const z of this.list) {
      if (!z.alive) continue;
      const h = z.hitTest(origin, dir, best ? best.dist : far);
      if (h) best = h;
    }
    return best;
  }

  update(dt) {
    const L = this.list, nav = this.game.world.nav;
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
    const hurry = this.game.waves.remaining <= 3 ? 1.3 : 1;
    this.list = L.filter((z) => {
      if (z.update(dt, hurry)) return true;
      z.dispose();
      return false;
    });
  }

  clear() { for (const z of this.list) z.dispose(); this.list = []; }
}
