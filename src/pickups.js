import * as THREE from 'three';
import { box, merge, sharedMaterial } from './lowpoly.js';

let geo;
const ringGeo = new THREE.RingGeometry(0.4, 0.5, 20).rotateX(-Math.PI / 2);
const ringMat = (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false });
const RING = { ammo: ringMat('#ffc247'), med: ringMat('#ff5a4d'), vest: ringMat('#5aa9ff') };

/** Draws the drops in a list of { id, kind, x, y, z, t }. */
export class PickupView {
  constructor(scene) {
    this.scene = scene;
    this.shown = new Map();
    geo ??= {
      ammo: merge([
        box(0.42, 0.24, 0.26, '#5d6b3c'), box(0.44, 0.05, 0.28, '#3c4628', { p: [0, 0.13, 0] }), box(0.12, 0.1, 0.27, '#e0b23c', { p: [0, 0, 0] }),
      ]),
      med: merge([
        box(0.42, 0.28, 0.2, '#ece8de'), box(0.2, 0.06, 0.21, '#c62a22'), box(0.06, 0.2, 0.21, '#c62a22'), box(0.16, 0.05, 0.06, '#8b8779', { p: [0, 0.17, 0] }),
      ]),
      vest: merge([
        box(0.42, 0.4, 0.2, '#2c3a55', { tx: 0.9 }), box(0.28, 0.22, 0.03, '#4a6190', { p: [0, 0.04, 0.115] }),
        box(0.1, 0.09, 0.05, '#3d4f72', { p: [-0.12, -0.13, 0.12] }), box(0.1, 0.09, 0.05, '#3d4f72', { p: [0, -0.13, 0.12] }), box(0.1, 0.09, 0.05, '#3d4f72', { p: [0.12, -0.13, 0.12] }),
        box(0.08, 0.14, 0.18, '#2c3a55', { p: [0.13, 0.25, 0] }), box(0.08, 0.14, 0.18, '#2c3a55', { p: [-0.13, 0.25, 0] }),
      ]),
    };
  }

  sync(list) {
    const gone = new Set(this.shown.keys());
    for (const p of list) {
      gone.delete(p.id);
      let g = this.shown.get(p.id);
      if (!g) {
        const m = new THREE.Mesh(geo[p.kind], sharedMaterial), halo = new THREE.Mesh(ringGeo, RING[p.kind]);
        m.castShadow = true;
        halo.position.y = 0.12;
        g = new THREE.Group();
        g.position.set(p.x, p.y, p.z);
        g.add(m, halo);
        this.scene.add(g);
        this.shown.set(p.id, g);
      }
      g.children[0].rotation.y = p.t * 1.8;
      g.children[0].position.y = 0.5 + Math.sin(p.t * 3) * 0.07;
      g.visible = !(p.t > 25 && Math.sin(p.t * 14) > 0);
    }
    for (const id of gone) { this.shown.get(id).removeFromParent(); this.shown.delete(id); }
  }

  clear() { this.sync([]); }
}
