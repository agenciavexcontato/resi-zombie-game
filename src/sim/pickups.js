/** gain: per vest; share: how much of a blow it takes until it is worn out. */
export const VEST = { gain: 50, max: 100, share: 0.6 };
/** Lets the vest of `p` take its part of a blow; returns what is left for the body. */
export function soak(p, amount) {
  const held = Math.min(p.armor, amount * VEST.share);
  p.armor -= held;
  return amount - held;
}

const LIFE = 32; // seconds a drop stays on the ground

export class Pickups {
  constructor(host) { this.host = host; this.list = []; this.nextId = 0; }

  drop(kind, x, z) {
    const p = { id: ++this.nextId, kind, x, y: this.host.world.nav.heightAt(x, z), z, t: 0 };
    this.list.push(p);
    this.host.emit({ e: 'drop', id: p.id, k: kind, p: [x, p.y, z].map((v) => Math.round(v * 100) / 100) });
  }

  /** What a dead zombie leaves behind; a badly hurt killer is more likely to get a medkit. */
  lootFrom(zombie, killer) {
    const { nav } = this.host.world;
    let { x, z } = zombie.pos;
    const c = zombie.def.flies ? nav.nearestOpen(x, z, 40) : -1; // it may have died over a roof
    if (c >= 0 && c !== nav.index(x, z)) { x = nav.cellX(c); z = nav.cellZ(c); }
    const low = killer.hp < 45, roll = Math.random();
    if (zombie.type === 'bloater') { this.drop('ammo', x, z); if (low) this.drop('med', x + 1, z); if (roll < 0.35) this.drop('vest', x - 1, z); }
    else if (roll < (low ? 0.16 : 0.07)) this.drop('med', x, z);
    else if (roll < 0.3) this.drop('ammo', x, z);
    else if (roll < 0.38) this.drop('vest', x, z);
  }

  update(dt) {
    this.list = this.list.filter((p) => {
      p.t += dt;
      const who = this.host.players.find((q) => q.alive && Math.hypot(q.pos.x - p.x, q.pos.z - p.z) < 1.15
        && Math.abs(q.pos.y - p.y) < 1.8 && !(p.kind === 'med' && q.hp >= q.maxHp) && !(p.kind === 'vest' && q.armor >= VEST.max));
      if (who) who.collect(p.kind);
      if (!who && p.t < LIFE) return true;
      this.host.emit({ e: 'gone', id: p.id });
      return false;
    });
  }

  clear() { this.list = []; }
}
