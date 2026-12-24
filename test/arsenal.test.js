import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { loadMap } from '../server/map.js';
import { Room } from '../server/room.js';
import { TICK } from '../src/sim/protocol.js';
import { GRENADE } from '../src/sim/weapons.js';
import { VEST } from '../src/sim/pickups.js';

let map;
before(async () => { map = await loadMap(new URL('../condo.glb', import.meta.url)); });
function setup() {
  const room = new Room({ code: 'TEST3', open: true, map }), inbox = [];
  room.waves.update = () => {};
  const player = room.join('Ana', (m) => { if (!(m instanceof ArrayBuffer)) inbox.push(typeof m === 'string' ? JSON.parse(m) : JSON.parse(JSON.stringify(m))); });
  return { room, player, inbox, events: () => inbox.filter((m) => m.t === 'ev').flatMap((m) => m.ev) };
}
const run = (room, s) => { for (let t = 0; t < s; t += TICK) room.tick(); };
const still = (z) => { z.update = () => true; return z; };

test('a grenade bounces, goes off, kills the group around it and is scored', () => {
  const { room, player, inbox, events } = setup();
  run(room, 0.5);
  room.toss(player, { o: player.eye.toArray(), d: [0, -0.2, -1] });
  assert.equal(player.grenades, GRENADE.start - 1);
  run(room, GRENADE.fuse - 0.15);
  const [g] = room.grenades.list;
  const ground = room.world.nav.heightAt(g.pos.x, g.pos.z);
  assert.ok(Math.abs(g.pos.y - ground) < 1.5, `it rests near the ground, not ${g.pos.y - ground} m off it`);
  const { nav } = room.world, near = [];
  for (let a = 0; a < 6.2 && near.length < 3; a += 0.5) {
    const x = g.pos.x + Math.cos(a) * 1.6, z = g.pos.z + Math.sin(a) * 1.6;
    if (nav.canStand(x, z, ground)) near.push(still(room.horde.spawn('walker', x, z, 1)));
  }
  assert.ok(near.length);
  run(room, 0.4);
  assert.equal(room.grenades.list.length, 0);
  assert.ok(near.every((z) => !z.alive));
  assert.equal(player.kills, near.length);
  assert.ok(events().some((e) => e.e === 'boom') && events().some((e) => e.e === 'kill' && e.w === 'grenade'));
  assert.ok(inbox.some((m) => m.t === 'mark' && m.kill));
});

test('throws are limited, and bad ones are refused', () => {
  const { room, player } = setup();
  run(room, 0.5);
  const m = { o: player.eye.toArray(), d: [0, 1, 0] };
  for (const bad of [{ o: [0, 500, 0] }, { o: null }, { d: [NaN, 0, 0] }, { d: [0, 0, 0] }]) room.toss(player, { ...m, ...bad });
  assert.equal(player.grenades, GRENADE.start);
  for (let i = 0; i < 9; i++) room.toss(player, m);
  assert.equal(player.grenades, GRENADE.start - 1, 'one at a time');
  for (let i = 0; i < 5; i++) { run(room, 1); room.toss(player, m); }
  assert.equal(player.grenades, 0);
  for (let i = 0; i < 9; i++) player.collect('wave');
  assert.equal(player.grenades, GRENADE.max);
});

test('a vest takes part of each blow until it wears out, but not acid', () => {
  const { room, player, inbox } = setup();
  room.pickups.drop('vest', player.pos.x, player.pos.z);
  run(room, 0.1);
  assert.equal(player.armor, VEST.gain);
  player.damage(20, player.pos);
  assert.deepEqual([player.hp, player.armor], [92, 38]);
  assert.equal(inbox.findLast((m) => m.t === 'hurt').armor, 38);
  player.damage(10, null);
  assert.deepEqual([player.hp, player.armor], [82, 38]);
  player.hp = 100; player.armor = 6;
  player.damage(20, player.pos);
  assert.deepEqual([player.hp, player.armor], [86, 0]);
  player.armor = VEST.max;
  room.pickups.drop('vest', player.pos.x, player.pos.z);
  run(room, 0.1);
  assert.equal(room.pickups.list.length, 1, 'a full vest leaves the next one on the ground');
});

test('zombies drop vests', () => {
  const { room, player } = setup(), { nav, home } = room.world;
  const z = room.horde.spawn('walker', nav.cellX(home), nav.cellZ(home), 1);
  for (let i = 0; i < 1000; i++) room.pickups.lootFrom(z, player);
  const n = room.pickups.list.filter((p) => p.kind === 'vest').length;
  assert.ok(n > 40 && n < 130, `${n} in 1000`);
});

test('one sniper bullet stops anything but a bloater', () => {
  const { room, player } = setup();
  run(room, 0.5);
  const { nav } = room.world;
  let z;
  for (let a = 0; a < 6.3 && !z; a += 0.2) {
    const x = player.pos.x + Math.cos(a) * 5, k = player.pos.z + Math.sin(a) * 5;
    if (!nav.canStand(x, k, player.pos.y)) continue;
    z = still(room.horde.spawn('walker', x, k, 1));
    if (!room.world.hasLineOfSight(player.eye, z.pos.clone().setY(z.pos.y + 1.1))) z = null;
  }
  z.set('chase');
  room.tick();
  const d = z.pos.clone().setY(z.pos.y + 1.1).sub(player.eye).normalize().toArray();
  room.shoot(player, { w: 'sniper', o: player.eye.toArray(), d, s: 0, seed: 1, at: room.time });
  assert.equal(z.alive, false);
});
