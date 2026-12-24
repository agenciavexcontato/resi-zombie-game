import * as THREE from 'three';

const BREAK = 12; // seconds between waves
const _a = new THREE.Vector3();

export class Waves {
  /** @param firstBreak seconds before the first wave */
  constructor(host, { firstBreak = 4 } = {}) { this.host = host; this.firstBreak = firstBreak; this.reset(); }

  reset() { this.n = 0; this.phase = 'break'; this.timer = this.firstBreak; this.queue = []; this.spawnT = 0; }

  get remaining() { return this.phase === 'fight' ? this.queue.length + this.host.horde.aliveCount : 0; }

  /** @param crowd how much bigger the wave gets for the number of players */
  static roster(n, crowd = 1) {
    const total = Math.round((6 + n * 3.2 + n ** 1.35 * 0.4) * crowd);
    const bloaters = n < 3 ? 0 : Math.round((Math.floor((n - 1) / 2) + (n % 5 === 0 ? 2 : 0)) * crowd);
    const runners = n < 2 ? 0 : Math.round(total * Math.min(0.45, 0.14 + n * 0.035));
    const flyers = n < 4 ? 0 : Math.round(Math.min(2 + Math.floor((n - 4) / 2), 8) * crowd);
    const list = [...Array(bloaters).fill('bloater'), ...Array(runners).fill('runner'), ...Array(flyers).fill('flyer')];
    while (list.length < total) list.push('walker');
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[list[i], list[j]] = [list[j], list[i]]; }
    return list;
  }

  start() {
    const party = this.host.players.length;
    this.n++;
    this.phase = 'fight';
    this.queue = Waves.roster(this.n, 1 + (party - 1) * 0.5);
    this.hpScale = 1 + (this.n - 1) * 0.07;
    this.maxAlive = Math.min(8 + this.n * 2 + (party - 1) * 3, party > 1 ? 48 : 28);
    this.pace = party ** 0.7;
    this.spawnT = 0;
    this.host.emit({ e: 'wave', n: this.n, count: this.queue.length });
  }

  /** Single player only: the server has no message that leads here. */
  skip() { if (this.phase === 'break') this.timer = Math.min(this.timer, 0.01); }

  update(dt) {
    const { horde } = this.host;
    if (this.phase === 'break') {
      this.timer -= dt;
      if (this.timer <= 0) this.start();
      return;
    }
    this.spawnT -= dt;
    if (this.queue.length && this.spawnT <= 0 && horde.aliveCount < this.maxAlive) {
      const p = this.findSpawn();
      if (p) horde.spawn(this.queue.pop(), p.x, p.z, this.hpScale);
      this.spawnT = Math.max(0.35, 1.3 - this.n * 0.08) / this.pace;
    }
    if (!this.queue.length && horde.aliveCount === 0) {
      this.phase = 'break';
      this.timer = BREAK;
      this.host.emit({ e: 'clear', n: this.n });
      this.host.onWaveCleared(this.n);
    }
  }

  /** A walkable spot at a fair walking distance, out of every player's sight if possible. */
  findSpawn() {
    const { world, players } = this.host, nav = world.nav;
    const alive = players.filter((p) => p.alive);
    const watch = alive.length ? alive : players;
    let fallback = null;
    for (let i = 0; i < 160; i++) {
      const c = nav.spawnCells[Math.floor(Math.random() * nav.spawnCells.length)];
      const x = nav.cellX(c), z = nav.cellZ(c);
      const path = nav.pathDistance(x, z);
      if (path < 20 || path > 60) continue;
      const straight = Math.min(...watch.map((p) => Math.hypot(x - p.pos.x, z - p.pos.z)));
      if (straight < 15) continue;
      _a.set(x, nav.ground[c] + 1.2, z);
      if (!watch.some((p) => world.hasLineOfSight(p.eye, _a))) return _a;
      if (!fallback && straight > 24) fallback = _a.clone();
      if (i > 70 && fallback) break;
    }
    return fallback;
  }
}
