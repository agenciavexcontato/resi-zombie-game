import * as THREE from 'three';
import type { Collision } from './sim/collision.ts';
import { seeded, type Point } from './sim/util.ts';

// Blood, dirt, rust, handprints and bullet holes: flat pictures laid on walls and ground, drawn by the shader without any
// texture. There is a fixed number of them, and the oldest one gives way to the next.

const KINDS = ['blood', 'dirt', 'rust', 'hand', 'hole', 'chip', 'manhole'] as const;
export type Stain = (typeof KINDS)[number];
const FIXED = 190, MOVING = 260, ALL = FIXED + MOVING;
const LASTS: Partial<Record<Stain, number>> = { blood: 200, hole: 70, chip: 70 };

const LOOK = /* glsl */`
  float h(vec2 p) { p += vMark.y * 17.0; return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
  float bar(vec2 p, vec2 a, vec2 b) { p -= a; b -= a; return length(p - b * clamp(dot(p, b) / dot(b, b), 0.0, 1.0)); }
`;
const DRAW = /* glsl */`
  vec2 q = vAt * 2.0 - 1.0; float r = length(q), a = 0.0, wet = 0.0, kind = vMark.x; vec3 paint = vColor.rgb;
  float cloud = n(q * 2.5 + 7.0) * 0.55 + n(q * 6.0) * 0.3 + n(q * 15.0) * 0.15;
  if (kind < 0.5) { // blood: a pool with splashes around it
    float way = atan(q.y, q.x), arms = n(vec2(way * 2.6 + 9.0, 1.0)) * 0.5 + n(vec2(way * 7.0, 4.0)) * 0.3;
    a = smoothstep(0.02, -0.03, r - 0.22 - arms * 0.55 - (cloud - 0.5) * 0.35);
    vec2 c = floor(q * 5.0), o = fract(q * 5.0) - 0.5 - (vec2(h(c), h(c + 9.0)) - 0.5) * 0.5;
    a = max(a, step(0.66, h(c + 3.0)) * smoothstep(0.03, 0.0, length(o) - 0.22 * h(c + 5.0)) * step(r, 0.92));
    paint *= 0.55 + 0.6 * cloud; wet = 1.0; a *= 0.93;
  } else if (kind < 1.5) { a = smoothstep(0.35, 0.75, cloud) * smoothstep(1.0, 0.3, r) * 0.7; }
  else if (kind < 2.5) { // rust that ran down
    float lines = n(vec2(q.x * 9.0, q.y * 0.6)) * 0.65 + n(vec2(q.x * 24.0, q.y * 1.2)) * 0.35;
    a = smoothstep(0.35, 0.8, lines) * smoothstep(1.0, 0.75, abs(q.x) + 0.2 * cloud) * smoothstep(-1.0, 0.9, q.y + (lines - 0.5) * 1.2) * smoothstep(1.0, 0.9, q.y) * 0.75;
  } else if (kind < 3.5) { // a hand that slid down
    float d = length(q * vec2(1.0, 0.85) - vec2(0.0, 0.0)) - 0.27;
    d = min(d, bar(q, vec2(-0.2, 0.15), vec2(-0.32, 0.62)) - 0.07); d = min(d, bar(q, vec2(-0.07, 0.2), vec2(-0.1, 0.8)) - 0.075);
    d = min(d, bar(q, vec2(0.08, 0.2), vec2(0.12, 0.77)) - 0.075); d = min(d, bar(q, vec2(0.2, 0.12), vec2(0.33, 0.58)) - 0.065); d = min(d, bar(q, vec2(-0.2, -0.05), vec2(-0.55, 0.18)) - 0.075);
    float slid = smoothstep(-0.95, -0.1, q.y) * step(q.y, 0.0) * smoothstep(0.3, 0.12, abs(q.x)) * smoothstep(0.35, 0.7, n(vec2(q.x * 14.0, q.y)));
    a = max(smoothstep(0.03, -0.03, d + (cloud - 0.5) * 0.12) * (0.45 + 0.6 * cloud), slid * 0.7); wet = 0.5;
  } else if (kind < 4.5) { float hole = smoothstep(0.24, 0.17, r + (cloud - 0.5) * 0.15), ring = smoothstep(1.0, 0.2, r + (cloud - 0.5) * 1.1); a = max(hole, ring * 0.65); paint = mix(paint, vec3(0.004), hole); }
  else if (kind < 5.5) { float s = n(vec2(q.x * 12.0, q.y * 1.5)); a = smoothstep(0.75, 0.4, length(q * vec2(2.4, 1.0)) + (s - 0.5) * 0.7); paint *= 0.5 + s; }
  else { // the lid of a manhole
    float slots = step(0.5, fract(q.x * 4.5 + 0.25)) * step(abs(q.y), 0.62 - abs(q.x) * 0.45); a = smoothstep(0.98, 0.95, r); paint = mix(vec3(0.05, 0.05, 0.053) * (0.6 + 0.8 * cloud), vec3(0.002), slots); paint *= smoothstep(0.0, 0.05, abs(r - 0.86)) * 0.7 + 0.3; wet = 0.35;
  }
  a *= vMark.z;
  if (a < 0.01) discard;
  diffuseColor = vec4(paint, a);
`;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _t = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), Z = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0);

export class Stains {
  mesh: THREE.InstancedMesh;
  #mark = new THREE.InstancedBufferAttribute(new Float32Array(ALL * 3), 3);
  #age = new Float32Array(ALL);
  #life = new Float32Array(ALL).fill(Infinity);
  #next = FIXED;
  #fixed = 0;
  #wait = 0;
  map: Collision;

  constructor(scene: THREE.Scene, map: Collision, manholes: Point[]) {
    this.map = map;
    const material = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    material.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 mark; varying vec3 vMark; varying vec2 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMark = mark; vAt = uv;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vMark; varying vec2 vAt;`).replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${LOOK}`)
        .replace('#include <color_fragment>', DRAW).replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.92, 0.14, wet * (0.6 + 0.4 * cloud) * smoothstep(0.35, 1.0, vMark.z));');
    };
    const g = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('mark', this.#mark);
    this.mesh = new THREE.InstancedMesh(g, material, ALL);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1.5;
    for (let i = 0; i < ALL; i++) { this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); this.mesh.setColorAt(i, _c.set('#000')); }
    scene.add(this.mesh);
    for (const m of manholes) this.add('manhole', m, UP, 0.82, '#222', 1, true);
    this.#litter();
  }

  /** @param normal of what it lies on @param long how much longer than wide */
  add(kind: Stain, at: Point, normal: THREE.Vector3, size: number, color: string, long = 1, fixed = false, turn = Math.random() * 6.28) {
    const i = fixed ? this.#fixed++ : this.#next;
    if (fixed && i >= FIXED) return;
    if (!fixed) this.#next = FIXED + ((this.#next + 1 - FIXED) % MOVING);
    _q.setFromUnitVectors(Z, normal);
    if (Math.abs(normal.y) < 0.6) { _m.lookAt(normal, _p.set(0, 0, 0), UP); _q.setFromRotationMatrix(_m); if (kind === 'rust' || kind === 'hand') turn = (Math.random() - 0.5) * (kind === 'hand' ? 0.9 : 0); }
    _q.multiply(_t.setFromAxisAngle(Z, turn));
    this.mesh.setMatrixAt(i, _m.compose(_p.copy(at).addScaledVector(normal, 0.012 + (i % 7) * 0.0012), _q, _s.set(size, size * long, 1)));
    this.mesh.setColorAt(i, _c.set(color));
    this.#mark.setXYZ(i, KINDS.indexOf(kind), Math.random() * 9, 1);
    this.#age[i] = 0;
    this.#life[i] = fixed ? Infinity : LASTS[kind] ?? 100;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = this.#mark.needsUpdate = true;
  }

  /** On the ground under a place, along its slope. */
  drop(kind: Stain, { x, y, z }: Point, size: number, color: string, long = 1, fixed = false) {
    const { nav } = this.map, h = (dx: number, dz: number) => nav.heightAt(x + dx, z + dz, y), at = h(0, 0);
    if (!Number.isFinite(at)) return;
    const e = size * 0.35, dx = (h(e, 0) - h(-e, 0)) / (2 * e), dz = (h(0, e) - h(0, -e)) / (2 * e);
    if (!(Math.hypot(dx, dz) < 0.7)) return; // half over an edge
    this.add(kind, { x, y: at + size * 0.012, z }, _n.set(-dx, 1, -dz).normalize().clone(), size, color, long, fixed);
  }

  /** Blood that flies on past what was hit, onto the wall or the ground behind it. */
  splash(from: readonly [number, number, number], way: readonly [number, number, number] | null, color: string) {
    const eye = _s.fromArray(from).clone(), dir = way ? new THREE.Vector3(...way) : new THREE.Vector3(Math.random() - 0.5, -0.6, Math.random() - 0.5);
    if (way) dir.add(_p.set((Math.random() - 0.5) * 0.5, -0.25 - Math.random() * 0.3, (Math.random() - 0.5) * 0.5));
    const hit = this.map.raycast(eye, dir.normalize(), 3.5);
    if (!hit?.face) return;
    const n = hit.face.normal.clone(); if (n.dot(dir) > 0) n.negate();
    this.add('blood', hit.point, n, 0.25 + Math.random() * 0.45, color, 1 + Math.random() * 0.5);
  }

  /** What was there before the players came. Always the same, so that everybody in a room sees it. */
  #litter() {
    const { nav } = this.map, random = seeded(31), dir = new THREE.Vector3(), eye = new THREE.Vector3(), home = this.map.home, hx = nav.cellX(home), hz = nav.cellZ(home);
    for (let tries = 0; tries < 1600 && this.#fixed < FIXED - 4; tries++) {
      const x = hx + (random() - 0.5) * 120, z = hz + (random() - 0.5) * 130, c = nav.index(x, z), k = random(), turn = random() * 6.28, size = random();
      if (!nav.playable(c)) continue;
      const y = nav.heightAt(x, z);
      if (k < 0.27) continue; // nothing on the ground: without a reason to be there it only looks odd
      const up = k < 0.6 ? 1.1 + size * 0.6 : 1.6 + size * 2.4, hit = this.map.raycast(eye.set(x, y + up, z), dir.set(Math.cos(turn), 0, Math.sin(turn)), 9);
      if (!hit?.face || Math.abs(hit.face.normal.y) > 0.15) continue;
      const n = hit.face.normal.clone(); if (n.dot(dir) > 0) n.negate();
      n.y = 0; n.normalize();
      // Only where there is wall all around it.
      const flat = [[0.35, 0], [-0.35, 0], [0, 0.4], [0, -0.4]].every(([s, v]) => { const h = this.map.raycast(eye.copy(hit.point).addScaledVector(n, 0.3).add(_p.set(-n.z * s, v, n.x * s)), _n.copy(n).negate(), 0.5); return h && Math.abs(h.distance - 0.3) < 0.04; });
      if (!flat) continue;
      if (k < 0.42) this.add('hand', hit.point, n, 0.24, '#4a0906', 1.1, true);
      else if (k < 0.6) this.add('blood', hit.point, n, 0.5 + size * 0.5, '#430806', 1, true);
      else this.add('rust', hit.point, n, 0.6 + size * 0.5, '#4c2410', 1.4, true);
    }
  }

  update(dt: number) {
    if ((this.#wait -= dt) > 0) return;
    this.#wait = 0.5;
    for (let i = FIXED; i < ALL; i++) {
      const life = this.#life[i], age = (this.#age[i] += 0.5);
      if (life !== Infinity && age > life * 0.5) this.#mark.setZ(i, Math.max(0, 1 - (age / life - 0.5) * 2));
    }
    this.#mark.needsUpdate = true;
  }
  clear() { for (let i = FIXED; i < ALL; i++) { this.#mark.setZ(i, 0); this.#life[i] = 0; } this.#mark.needsUpdate = true; }
}
