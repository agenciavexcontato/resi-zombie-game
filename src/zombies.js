import { Rig } from './characters.js';
import { hitTestRig, poseZombie } from './sim/pose.js';

/** Draws whatever zombies it is given, be they simulated here or received from the server. */
export class ZombieView {
  constructor(scene) { this.scene = scene; this.shown = new Map(); }

  sync(list, time, dt) {
    const gone = new Set(this.shown.keys());
    for (const z of list) {
      gone.delete(z.id);
      let s = this.shown.get(z.id);
      if (!s) {
        s = { rig: new Rig(z.type, { look: z.look }), heat: 0 };
        this.scene.add(s.rig.root);
        this.shown.set(z.id, s);
      }
      s.z = z;
      s.heat = Math.max(0, s.heat - dt * 7);
      s.rig.material.emissive.setRGB(s.heat * 0.7, s.heat * 0.22, s.heat * 0.16);
      poseZombie(s.rig, z, time);
    }
    for (const id of gone) this.#remove(id);
  }

  /** Lights a zombie up for a moment when it is hit. */
  flash(id) { const s = this.shown.get(id); if (s) s.heat = 1; }

  /** Nearest zombie on a ray, as drawn: { id, type, dist, head }, or null. */
  hitTest(origin, dir, far) {
    let best = null;
    for (const { rig, z } of this.shown.values()) {
      if (z.state === 'dead') continue;
      const h = hitTestRig(rig, z, origin, dir, best ? best.dist : far);
      if (h) { best = h; best.type = z.type; }
    }
    return best;
  }

  #remove(id) { this.shown.get(id).rig.dispose(); this.shown.delete(id); }
  clear() { for (const id of [...this.shown.keys()]) this.#remove(id); }
}
