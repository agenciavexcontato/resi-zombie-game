import * as THREE from 'three';
import { makeGun, makeArm } from './guns.js';

export const WEAPONS = {
  pistol: { name: 'Pistol', damage: 36, pellets: 1, mag: 12, reserve: Infinity, max: Infinity, rate: 0.17, auto: false, reload: 1.2, spread: 0.006, bloom: 0.012, kick: 0.5, push: 1.6, range: 120 },
  shotgun: { name: 'Shotgun', damage: 17, pellets: 9, mag: 6, reserve: 24, max: 48, rate: 0.85, auto: false, reload: 0.48, shells: true, spread: 0.05, bloom: 0.0, kick: 1.9, push: 1.3, range: 45 },
  smg: { name: 'SMG', damage: 21, pellets: 1, mag: 32, reserve: 128, max: 256, rate: 0.078, auto: true, reload: 1.8, spread: 0.013, bloom: 0.007, kick: 0.32, push: 0.7, range: 90 },
};
export const ORDER = ['pistol', 'shotgun', 'smg'];

const HIP = {
  pistol: [0.2, -0.2, -0.42], shotgun: [0.19, -0.2, -0.36], smg: [0.19, -0.2, -0.38],
};
const SIGHT = { pistol: [0, -0.104, -0.4], shotgun: [0, -0.1, -0.3], smg: [0, -0.128, -0.36] };

const _o = new THREE.Vector3(), _dir = new THREE.Vector3(), _base = new THREE.Vector3(), _aim = new THREE.Vector3(), _end = new THREE.Vector3(),
  _muzzle = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3();
const lerp = THREE.MathUtils.lerp;

export class Weapons {
  constructor(game) {
    this.game = game;
    // Built small and close to the eye: it looks the same, but does not poke through walls.
    this.view = new THREE.Group();
    this.view.scale.setScalar(0.35);
    game.camera.add(this.view);
    this.fp = {}; this.tp = {};
    for (const k of ORDER) {
      const g = makeGun(k);
      const hand = makeArm(), support = makeArm();
      hand.position.set(0.0, -0.06, 0.03);
      hand.rotation.set(0.28, 0.12, 0);
      support.position.set(...g.userData.support);
      support.position.y -= 0.035;
      support.rotation.set(0.35, -0.5, 0);
      g.add(hand, support);
      if (k === 'pistol') hand.scale.setScalar(0.95);
      this.view.add(g);
      this.fp[k] = g;
      this.tp[k] = makeGun(k);
      game.player.gunMount.add(this.tp[k]);
    }
    for (const g of [...Object.values(this.fp), ...Object.values(this.tp)]) {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), new THREE.MeshBasicMaterial({ color: '#ffdf9a' }));
      star.scale.set(1, 1, 2.2);
      star.visible = false;
      g.userData.muzzle.add(star);
      g.userData.star = star;
    }
    this.reset();
  }

  reset() {
    this.ammo = {};
    for (const k of ORDER) this.ammo[k] = { mag: WEAPONS[k].mag, reserve: WEAPONS[k].reserve };
    this.current = 'pistol';
    this.cool = 0; this.reloading = 0; this.bloom = 0; this.raise = 0; this.kick = 0; this.flashT = 0; this.swayX = this.swayY = 0;
    this.latch = false;
  }

  get def() { return WEAPONS[this.current]; }
  get spread() {
    const p = this.game.player, d = this.def;
    const move = Math.min(1, p.gait / 5) * 0.014 + (p.onGround ? 0 : 0.03);
    return (d.spread + this.bloom + (d.pellets > 1 ? move * 0.4 : move)) * lerp(1, d.pellets > 1 ? 0.75 : 0.35, p.aim);
  }

  select(k) {
    if (k === this.current || !WEAPONS[k]) return;
    this.current = k;
    this.reloading = 0;
    this.raise = 0;
    this.cool = 0.25;
    this.latch = true;
    this.game.audio.click(0, 1500, 0.12);
  }
  cycle(n) { this.select(ORDER[(ORDER.indexOf(this.current) + n + ORDER.length) % ORDER.length]); }

  reload() {
    const a = this.ammo[this.current], d = this.def;
    if (this.reloading > 0 || a.mag >= d.mag || a.reserve <= 0) return;
    this.reloading = d.reload;
    this.game.audio.reload(this.current);
  }

  addAmmo(k, n) { const a = this.ammo[k]; a.reserve = Math.min(WEAPONS[k].max, a.reserve + n); }

  update(dt, input) {
    const d = this.def, a = this.ammo[this.current], p = this.game.player;
    this.cool -= dt;
    this.raise = Math.min(1, this.raise + dt * 4.5);
    this.bloom *= Math.exp(-dt * 7);
    this.kick *= Math.exp(-dt * 13);
    this.flashT -= dt;

    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        if (d.shells) {
          a.mag++; a.reserve--;
          if (a.mag < d.mag && a.reserve > 0) { this.reloading = d.reload; this.game.audio.reload(this.current); }
          else { this.reloading = 0; this.game.audio.click(0.05, 1900); }
        } else {
          const n = Math.min(d.mag - a.mag, a.reserve);
          a.mag += n; a.reserve -= n;
          this.reloading = 0;
        }
      }
    }
    if (!input.fire) this.latch = false;
    if (p.alive && input.fire && this.cool <= 0 && (d.auto || !this.latch)) {
      if (a.mag > 0 && (this.reloading <= 0 || d.shells)) {
        this.reloading = 0;
        this.latch = true;
        this.fire();
      } else if (a.mag <= 0 && this.reloading <= 0) {
        if (a.reserve > 0) this.reload();
        else if (!this.latch) { this.game.audio.click(0, 2600); this.game.hud.toast('Out of ammo'); }
        this.latch = true;
      }
    }
    this.#pose(dt);
  }

  fire() {
    const { game } = this, { camera, player, world, horde, fx, audio, hud } = game;
    const d = this.def;
    this.ammo[this.current].mag--;
    this.cool = d.rate;
    game.stats.shots++;

    // Aim along the crosshair, then shoot from the character towards that point. In third
    // person this ignores whatever lies between the camera and the character's back.
    _dir.set(0, 0, -1).applyQuaternion(camera.quaternion);
    _o.copy(camera.position);
    const skip = Math.max(0, _p.subVectors(player.eye, _o).dot(_dir));
    _o.addScaledVector(_dir, skip);
    const wall = world.raycast(_o, _dir, d.range);
    const flesh = horde.hitTest(_o, _dir, wall ? wall.distance : d.range);
    _aim.copy(_o).addScaledVector(_dir, flesh ? flesh.dist : wall ? wall.distance : d.range);
    _o.copy(player.eye);
    _base.subVectors(_aim, _o).normalize();
    if (_base.dot(_dir) < 0.5) _base.copy(_dir); // target closer than the shoulder

    const gun = player.tp > 0.5 ? this.tp[this.current] : this.fp[this.current];
    gun.userData.muzzle.getWorldPosition(_muzzle);

    _u.set(0, 1, 0).cross(_base).normalize();
    _w.crossVectors(_base, _u);
    const spread = this.spread;
    const hits = new Map();
    for (let i = 0; i < d.pellets; i++) {
      const r = spread * Math.sqrt(Math.random()), an = Math.random() * Math.PI * 2;
      _dir.copy(_base).addScaledVector(_u, Math.cos(an) * r).addScaledVector(_w, Math.sin(an) * r).normalize();
      const w = world.raycast(_o, _dir, d.range);
      const z = horde.hitTest(_o, _dir, w ? w.distance : d.range);
      const dist = z ? z.dist : w ? w.distance : d.range;
      _end.copy(_o).addScaledVector(_dir, dist);
      if (d.pellets === 1 || i % 2 === 0) fx.tracer(_muzzle, _end);
      if (z) {
        const falloff = d.pellets > 1 ? THREE.MathUtils.clamp(1.25 - dist / 26, 0.25, 1) : 1;
        const killed = z.zombie.damage(d.damage * falloff, z.head, _dir, d.push, _end);
        const h = hits.get(z.zombie) ?? { head: false, killed: false };
        h.head ||= z.head; h.killed ||= killed;
        hits.set(z.zombie, h);
      } else if (w) {
        fx.burst(_end, { n: d.pellets > 1 ? 2 : 4, color: '#cdbf9f', speed: 1.8, size: 0.04, life: 0.45 });
      }
    }
    if (hits.size) {
      game.stats.hits++;
      let head = false, kill = false;
      for (const [z, h] of hits) { head ||= h.head; if (h.killed) { kill = true; game.onKill(z, h.head); } }
      hud.hitmarker(head, kill);
      audio.hit(head);
    }

    fx.muzzleFlash(_muzzle, d.pellets > 1 ? 1.7 : 1);
    this.flashT = 0.045;
    this.bloom = Math.min(0.045, this.bloom + d.bloom);
    this.kick = Math.min(2.4, this.kick + d.kick);
    player.recoil += d.kick;
    player.pitch = Math.min(1.45, player.pitch + d.kick * 0.007);
    player.yaw += (Math.random() - 0.5) * d.kick * 0.008;
    audio.shot(this.current);
  }

  #pose(dt) {
    const p = this.game.player, k = this.current, d = this.def;
    this.view.visible = p.tp < 0.4 && p.alive;
    for (const n of ORDER) { this.fp[n].visible = n === k; this.tp[n].visible = n === k; }
    const g = this.fp[k], aim = p.aim * (this.reloading > 0 ? 0 : 1);
    const bob = Math.min(1, p.gait / 5) * (1 - aim * 0.85);
    const [hx, hy, hz] = HIP[k], [sx, sy, sz] = SIGHT[k];
    const run = p.sprinting ? 1 : 0;
    this.run = lerp(this.run ?? 0, run, 1 - Math.exp(-dt * 10));

    // Reload: dip and roll the gun, and move its magazine, shell hand or slide.
    const total = d.reload, t = this.reloading > 0 ? 1 - this.reloading / total : 0;
    const dip = Math.sin(Math.min(1, t) * Math.PI) * (d.shells ? 0.35 : 1);
    const lift = 1 - this.raise;
    g.position.set(
      lerp(hx, sx, aim) + Math.sin(p.phase) * 0.012 * bob - this.run * 0.05 + this.swayX,
      lerp(hy, sy, aim) - Math.abs(Math.cos(p.phase)) * 0.014 * bob - dip * 0.1 - lift * lift * 0.35 - this.run * 0.05 + this.swayY + (p.onGround ? 0 : 0.012),
      lerp(hz, sz, aim) + this.kick * 0.045,
    );
    g.rotation.set(this.kick * 0.075 + dip * 0.45 - lift * 0.8 - this.run * 0.3, this.run * 0.65 + dip * 0.25, -dip * 0.35 + this.run * 0.15);
    this.swayX *= Math.exp(-dt * 9); this.swayY *= Math.exp(-dt * 9);

    for (const gun of [g, this.tp[k]]) {
      const s = gun.userData.slide.position;
      s.set(0, 0, 0);
      if (k === 'pistol') s.z = Math.min(0.045, this.kick * 0.09);
      if (k === 'smg' && t > 0) s.y = -Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.22;
      if (k === 'shotgun') { const c = 1 - Math.max(0, this.cool) / d.rate; if (c > 0.38 && c < 0.85) s.z = Math.sin(((c - 0.38) / 0.47) * Math.PI) * 0.1; }
      const star = gun.userData.star;
      star.visible = this.flashT > 0;
      if (star.visible) { star.rotation.z = Math.random() * 3; star.scale.setScalar((d.pellets > 1 ? 1.6 : 1) * (0.8 + Math.random() * 0.5)); }
    }
  }

  sway(dx, dy) {
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00012, -0.03, 0.03);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00012, -0.03, 0.03);
  }
}
