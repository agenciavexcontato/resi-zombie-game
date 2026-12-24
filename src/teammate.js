import * as THREE from 'three';
import { JACKETS } from './characters.js';
import { makeGunSet } from './guns.js';
import { makeSurvivor, poseSurvivor } from './survivor.js';
import { ORDER, WEAPONS } from './sim/weapons.js';
import { lerp } from './sim/util.js';

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

function nameTag(name, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 80;
  const g = canvas.getContext('2d');
  g.font = '600 46px "Bahnschrift", "DIN Alternate", "Roboto Condensed", system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 9; g.strokeStyle = '#0b1018'; g.lineJoin = 'round';
  g.strokeText(name, 256, 40, 500);
  g.fillStyle = color;
  g.fillText(name, 256, 40, 500);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  // Drawn over walls, so friends can find each other.
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false, transparent: true, fog: false, toneMapped: false }));
  tag.renderOrder = 10;
  return tag;
}

export const colorOf = (id) => JACKETS[id % JACKETS.length];
/** Jacket colours are dark for text, so names use a lighter shade of them. */
export const textColorOf = (id) => `#${new THREE.Color(colorOf(id)).lerp(new THREE.Color('#ffffff'), 0.45).getHexString()}`;

/** Another player, drawn from what the server says about them. */
export class Teammate {
  constructor(scene, id, name) {
    this.id = id;
    Object.assign(this, makeSurvivor(id));
    this.guns = makeGunSet(this.gunMount);
    this.pos = new THREE.Vector3();
    this.phase = 0; this.gait = 0; this.air = 0; this.recoil = 0; this.deadT = 0; this.flashT = 0;
    this.camY = null;
    scene.add(this.rig.root);
    this.scene = scene;
    this.rename(name);
  }

  rename(name) {
    if (this.name === name) return;
    this.name = name;
    this.#dropTag();
    this.tag = nameTag(name, textColorOf(this.id));
    this.scene.add(this.tag);
  }

  update(s, dt, camera) {
    if (this.camY === null) { this.pos.copy(s.pos); this.camY = s.pos.y; }
    const speed = dt > 0 ? Math.hypot(s.pos.x - this.pos.x, s.pos.z - this.pos.z) / dt : 0;
    this.pos.copy(s.pos);
    const gap = s.pos.y - this.camY;
    this.camY = Math.abs(gap) > 1 ? s.pos.y : lerp(this.camY, s.pos.y, damp(18, dt));
    this.yaw = s.yaw; this.pitch = s.pitch; this.onGround = s.onGround; this.sprinting = s.sprinting; this.alive = s.alive; this.hp = s.hp;
    this.air = s.onGround ? 0 : this.air + dt;
    this.gait = lerp(this.gait, s.onGround && s.alive ? Math.min(speed, 7.4) : 0, damp(10, dt));
    this.phase += dt * (2.6 + this.gait * 1.25) * Math.min(1, this.gait);
    this.recoil *= Math.exp(-dt * 11);
    this.deadT = s.alive ? 0 : this.deadT + dt;
    this.weapon = s.weapon;
    this.vest.visible = s.vest;
    this.flashT -= dt;
    for (const k of ORDER) { this.guns[k].visible = k === s.weapon; this.guns[k].userData.star.visible = this.flashT > 0; }
    poseSurvivor(this.rig, this.gunMount, this);

    this.tag.position.set(this.pos.x, this.camY + (s.alive ? 2.12 : 0.8), this.pos.z);
    const size = Math.max(0.22, camera.position.distanceTo(this.tag.position) * 0.026); // readable from afar
    this.tag.scale.set(size * 6.4, size, 1);
    this.tag.material.opacity = s.alive ? 0.95 : 0.5;
  }

  /** Shows a shot; returns where the muzzle is. */
  fire(weapon, out) {
    this.recoil += WEAPONS[weapon].kick;
    this.flashT = 0.05;
    return this.guns[weapon].userData.muzzle.getWorldPosition(out);
  }

  #dropTag() {
    if (!this.tag) return;
    this.tag.removeFromParent();
    this.tag.material.map.dispose();
    this.tag.material.dispose();
  }
  dispose() { this.#dropTag(); this.rig.dispose(); }
}
