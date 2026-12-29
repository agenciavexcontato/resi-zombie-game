import * as THREE from 'three';
import { ball, box, madeOf, merge, pipe, tube } from './lowpoly.ts';
import { surfaceMaterial } from './surfaces.ts';
import type { Props } from './props.ts';
import type { Point } from './sim/util.ts';

// Street lamps, floodlights and burning barrels. Every real light costs time in every pixel, so there are only a few:
// they go to the sources nearest to the player, and those further away get a patch of light on the ground instead.

const WARM = '#ffb468', COLD = '#cfe0ff', FIRE = '#ff7a2a';
const POLE = 4.7, ARM = 0.95; // height of a lamp, and how far it hangs from its pole

/** Something that shines: a street lamp or a floodlight. */
interface Source { pos: THREE.Vector3; aim: THREE.Vector3; color: THREE.Color; angle: number; power: number; cookie: THREE.Texture; spin: number; faulty: number; nr: number }
/** A real light, and the source it stands for. */
interface Slot { light: THREE.SpotLight; at: Source | null; strength: number }

/** What a light shines through, drawn as a picture: its cage, blinds, a grid or a fan. */
function cookie(draw: (c: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'), n = (c.width = c.height = 256), ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, n, n);
  ctx.filter = 'blur(1.6px)';
  ctx.fillStyle = ctx.strokeStyle = '#0a0a0a';
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const COOKIES = {
  cage: (c: CanvasRenderingContext2D) => { c.lineWidth = 5; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(128, 128); c.arc(128, 128, 190, i * Math.PI / 2 + 0.4, i * Math.PI / 2 + 0.401); c.stroke(); } for (const r of [46, 92]) { c.beginPath(); c.arc(128, 128, r, 0, 7); c.stroke(); } },
  grid: (c: CanvasRenderingContext2D) => { for (let i = 0; i <= 8; i++) { c.fillRect(i * 32 - 4, 0, 8, 256); c.fillRect(0, i * 32 - 4, 256, 8); } },
  blinds: (c: CanvasRenderingContext2D) => { for (let i = 0; i < 13; i++) { c.save(); c.translate(128, i * 21); c.rotate(i === 7 ? 0.07 : i === 3 ? -0.03 : 0); c.fillRect(-140, -6, 280, 11); c.restore(); } c.fillRect(80, 0, 3, 256); c.fillRect(178, 0, 3, 256); },
  fan: (c: CanvasRenderingContext2D) => { c.translate(128, 128); for (let i = 0; i < 5; i++) { c.rotate(Math.PI * 0.4); c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 116, -0.36, 0.36); c.fill(); } c.beginPath(); c.arc(0, 0, 24, 0, 7); c.fill(); c.lineWidth = 60; c.beginPath(); c.arc(0, 0, 150, 0, 7); c.stroke(); },
};

const MADE = { metal: ['#4a4d50', '#5b4334'], paint: ['#5d6a5c'], rubber: ['#1d1e20'], earth: ['#241a14'] } as const;
const shapes = () => madeOf('metal', MADE, () => ({
  lamp: merge([
    tube(0.055, 0.085, POLE, '#4a4d50', { p: [0, POLE / 2, 0], seg: 7 }), tube(0.13, 0.17, 0.35, '#4a4d50', { p: [0, 0.17, 0], seg: 7 }),
    box(0.07, 0.07, ARM + 0.1, '#4a4d50', { p: [0, POLE - 0.05, ARM / 2] }), box(0.045, 0.045, 0.75, '#4a4d50', { p: [0, POLE - 0.32, 0.27], r: [0.8, 0, 0] }),
    box(0.34, 0.1, 0.46, '#4a4d50', { p: [0, POLE - 0.02, ARM + 0.08], tx: 0.7, tz: 0.7 }), box(0.16, 0.3, 0.1, '#5b4334', { p: [0, 1.3, 0.1] }),
  ]),
  flood: merge([
    ...[0, 2.1, 4.2].map((a) => tube(0.02, 0.02, 1.15, '#4a4d50', { p: [Math.sin(a) * 0.2, 0.5, Math.cos(a) * 0.2], r: [-Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36], seg: 5 })),
    box(0.5, 0.5, 0.2, '#5d6a5c', { p: [0, 1.2, 0] }), ...[-0.17, 0, 0.17].map((x) => box(0.02, 0.5, 0.03, '#1d1e20', { p: [x, 1.2, 0.13] })), box(0.5, 0.02, 0.03, '#1d1e20', { p: [0, 1.2, 0.13] }),
  ]),
  barrel: merge([
    pipe(0.29, 0.265, 0.88, '#5b4334', { p: [0, 0.44, 0], seg: 12, jitter: 0.12 }), ...[0.05, 0.31, 0.6, 0.86].map((y) => pipe(0.305, 0.28, 0.035, '#4a4d50', { p: [0, y, 0], seg: 12 })),
    ball(0.25, '#241a14', { p: [0, 0.62, 0], s: [1, 0.4, 1] }), box(0.07, 0.07, 0.6, '#241a14', { p: [0.05, 0.86, 0], r: [0.9, 0.4, 0] }), box(0.06, 0.06, 0.55, '#241a14', { p: [-0.08, 0.86, 0.05], r: [-0.8, 1.2, 0] }),
  ]),
  bulb: new THREE.BoxGeometry(0.22, 0.035, 0.3).translate(0, POLE - 0.085, ARM + 0.08), pane: new THREE.BoxGeometry(0.42, 0.42, 0.02).translate(0, 1.2, 0.105),
}));

const FLAME = {
  vertexShader: /* glsl */`
    varying vec2 vUv; varying float vSeed;
    void main() {
      vUv = uv; vec4 at = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      vSeed = fract(at.x * 0.37 + at.z * 0.71) * 20.0;
      vec3 side = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
      gl_Position = projectionMatrix * viewMatrix * vec4(at.xyz + side * position.x + vec3(0.0, position.y, 0.0), 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform float time; varying vec2 vUv; varying float vSeed;
    float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
    void main() {
      float t = time * 1.7 + vSeed; vec2 p = vec2(vUv.x * 2.0 - 1.0, vUv.y);
      float wave = n(vec2(p.x * 2.2 + vSeed, p.y * 2.5 - t * 1.6)) * 0.65 + n(vec2(p.x * 5.0 - vSeed, p.y * 6.0 - t * 2.9)) * 0.35;
      p.x += (wave - 0.5) * p.y * 0.9;
      float body = 1.0 - abs(p.x) / (0.62 * (1.0 - p.y * 0.85) + 0.02), heat = smoothstep(0.0, 0.75, body) * smoothstep(1.0, 0.25, p.y + (0.6 - wave) * 0.9) * smoothstep(0.0, 0.08, p.y);
      if (heat < 0.01) discard;
      gl_FragColor = vec4(mix(vec3(1.0, 0.16, 0.015), vec3(1.0, 0.62, 0.2), heat) * heat * 6.5, 1.0);
    }`,
};

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export class Lamps {
  sources: Source[] = [];
  fires: THREE.Vector3[] = [];
  slots: Slot[];
  fire = new THREE.PointLight(FIRE, 0, 13, 1.6);
  #burning = -1;
  #glow = new THREE.MeshBasicMaterial();
  #flame = new THREE.ShaderMaterial({ ...FLAME, uniforms: { time: { value: 0 } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  #patch: THREE.InstancedMesh;
  #frame = 0;
  #lit = true;
  /** How bright each source is right now, from 0 to 1. */
  level: number[] = [];
  lampCount: number;

  constructor(scene: THREE.Scene, { lamps, floods, barrels }: Props) {
    this.lampCount = lamps.length;
    const shape = shapes(), solid = surfaceMaterial(), cookies = Object.fromEntries(Object.entries(COOKIES).map(([k, draw]) => [k, cookie(draw)])) as unknown as Record<keyof typeof COOKIES, THREE.Texture>;
    const many = (g: THREE.BufferGeometry, m: THREE.Material, at: THREE.Matrix4[], shadow = true) => {
      const mesh = new THREE.InstancedMesh(g, m, at.length);
      at.forEach((x, i) => mesh.setMatrixAt(i, x));
      mesh.castShadow = mesh.receiveShadow = shadow;
      mesh.computeBoundingSphere();
      scene.add(mesh);
      return mesh;
    };
    const place = (p: Point, turn: number) => new THREE.Matrix4().compose(_p.set(p.x, p.y, p.z), _q.setFromAxisAngle(UP, turn), _one);
    const posts = lamps.map((p) => place(p, Math.atan2(p.dx, p.dz))), stands = floods.map((f) => place(f, Math.atan2(f.at.x - f.x, f.at.z - f.z)));
    many(shape.lamp, solid, posts); many(shape.flood, solid, stands); many(shape.barrel, solid, barrels.map((b, i) => place(b, i * 1.7)));
    many(shape.bulb, this.#glow, posts, false); many(shape.pane, this.#glow, stands, false);

    lamps.forEach((l, nr) => {
      const pos = new THREE.Vector3(l.x + l.dx * (ARM + 0.08), l.y + POLE - 0.14, l.z + l.dz * (ARM + 0.08));
      this.sources.push({ pos, aim: pos.clone().add(_p.set(l.dx * 0.9, -POLE, l.dz * 0.9)), color: new THREE.Color(WARM), angle: 1.02, power: 95, cookie: cookies.cage, spin: 0, faulty: nr % 5 === 3 ? 1 : 0, nr });
    });
    floods.forEach((f, i) => this.sources.push({
      pos: new THREE.Vector3(f.x, f.y + 1.2, f.z).lerp(_p.set(f.at.x, f.at.y, f.at.z), 0.06), aim: new THREE.Vector3(f.at.x, f.at.y, f.at.z),
      color: new THREE.Color(COLD), angle: 0.62, power: 60, cookie: cookies[f.kind], spin: f.kind === 'fan' ? 1.1 : 0, faulty: 0, nr: lamps.length + i,
    }));
    this.level = this.sources.map(() => 0);
    this.fires = barrels.map((b) => new THREE.Vector3(b.x, b.y + 0.72, b.z));
    const flames = many(new THREE.PlaneGeometry(0.62, 1.15).translate(0, 0.5, 0), this.#flame, this.fires.map((p) => _m.clone().makeTranslation(p)), false);
    flames.renderOrder = 4;
    flames.frustumCulled = false;

    const patch = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 });
    this.#patch = many(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), patch, [...lamps.map((l) => place({ x: l.x + l.dx * 1.8, y: l.y + 0.07, z: l.z + l.dz * 1.8 }, 0)), ...barrels.map((b) => place({ x: b.x, y: b.y + 0.06, z: b.z }, 0))], false);
    this.#patch.renderOrder = 2;
    for (let i = 0; i < this.#patch.count; i++) this.#patch.setColorAt(i, new THREE.Color(0));

    this.slots = [0, 1].map(() => {
      const light = new THREE.SpotLight('#fff', 0, 17, 1, 0.55, 1.9);
      light.map = cookies.cage;
      light.castShadow = true;
      light.shadow.mapSize.set(512, 512);
      light.shadow.camera.near = 0.35;
      light.shadow.bias = -0.0025; light.shadow.normalBias = 0.03; light.shadow.radius = 2.5;
      light.shadow.autoUpdate = false;
      scene.add(light, light.target);
      return { light, at: null, strength: 0 };
    });
    this.fire.castShadow = true;
    this.fire.shadow.mapSize.set(256, 256);
    this.fire.shadow.camera.near = 0.35;
    this.fire.shadow.bias = -0.01; this.fire.shadow.normalBias = 0.05; this.fire.shadow.radius = 3;
    this.fire.shadow.autoUpdate = false;
    scene.add(this.fire);
  }

  /** 0: only the glow on the ground, 1: light, 2: with shadows. */
  set quality(level: number) {
    this.#lit = level > 0;
    this.fire.castShadow = level > 1;
    for (const s of this.slots) { s.light.visible = level > 0; s.light.castShadow = level > 1; s.at = null; s.strength = 0; }
  }

  /** @param dark how dark it is outside, from 0 to 1 */
  update(dt: number, time: number, focus: Point, dark: number) {
    const on = THREE.MathUtils.smoothstep(dark, 0.25, 0.75), frame = this.#frame++;
    this.#flame.uniforms.time.value = time;
    this.#glow.color.set(WARM).multiplyScalar(0.25 + 7 * on);
    this.level = this.sources.map((s) => {
      if (!s.faulty) return on * (0.97 + 0.03 * Math.sin(time * 31 + s.nr));
      const beat = Math.sin(time * 2.3 + s.nr) + Math.sin(time * 5.1 + s.nr * 2) + Math.sin(time * 23);
      return on * (beat > 0.9 ? 0.12 : 1);
    });

    const far = (s: Source) => Math.hypot(s.aim.x - focus.x, s.aim.z - focus.z) + Math.abs(s.pos.y - 3 - focus.y);
    const wanted = on > 0 && this.#lit ? [...this.sources].sort((a, b) => far(a) - far(b)).slice(0, this.slots.length) : [];
    const free = wanted.filter((s) => !this.slots.some((slot) => slot.at === s));
    this.slots.forEach((slot, i) => {
      const { light } = slot, stays = !!slot.at && wanted.includes(slot.at);
      slot.strength = THREE.MathUtils.clamp(slot.strength + (stays ? dt : -dt) * 5, 0, 1); // it goes out before it moves
      if (!stays && slot.strength <= 0) {
        const s = (slot.at = free.shift() ?? null);
        if (s) {
          light.position.copy(s.pos); light.target.position.copy(s.aim); light.color.copy(s.color);
          light.angle = s.angle; light.map = s.cookie; light.shadow.camera.up.set(0, 1, 0);
          if (!s.spin) light.shadow.camera.up.set(0.3, 0.2, 1).normalize();
          light.target.updateMatrixWorld();
          light.shadow.needsUpdate = true;
        }
      }
      const s = slot.at;
      light.intensity = s ? s.power * this.level[s.nr] * slot.strength : 0;
      if (!s || light.intensity <= 0) return;
      if (s.spin) { _p.subVectors(s.aim, s.pos).normalize(); light.shadow.camera.up.set(0, 1, 0).applyAxisAngle(_p, time * s.spin); }
      if ((frame + i) % 2 === 0) light.shadow.needsUpdate = true;
    });

    let near = -1;
    this.fires.forEach((f, i) => { if (f.distanceTo(focus as THREE.Vector3) < (near < 0 ? 26 : this.fires[near].distanceTo(focus as THREE.Vector3))) near = i; });
    const flicker = 0.8 + 0.12 * Math.sin(time * 11.3) + 0.1 * Math.sin(time * 17.9 + 1) + 0.08 * Math.sin(time * 29.1);
    const aim = near === this.#burning && near >= 0 ? (3 + 30 * on) * flicker : 0;
    this.fire.intensity += (aim - this.fire.intensity) * (1 - Math.exp(-dt * 14));
    if (near !== this.#burning && this.fire.intensity < 1) { this.#burning = near; this.fire.intensity = 0; }
    if (near < 0) this.fire.intensity = 0;
    if (this.#burning >= 0 && this.fire.intensity > 0) {
      this.fire.position.copy(this.fires[this.#burning]).y += 0.55 + 0.04 * Math.sin(time * 9);
      if (frame % 4 === 1) this.fire.shadow.needsUpdate = true;
    }

    const lamps = this.#patch.count - this.fires.length;
    for (let i = 0; i < this.#patch.count; i++) {
      const slot = this.slots.find((s) => s.at?.nr === i), k = i < lamps ? this.level[i] * (1 - (slot?.strength ?? 0)) * (this.#lit ? 0.1 : 0.42) : i - lamps === this.#burning ? 0 : on * flicker * 0.09;
      this.#patch.setColorAt(i, _c.set(i < lamps ? WARM : FIRE).multiplyScalar(k));
    }
    this.#patch.instanceColor!.needsUpdate = true;
    this.#patch.visible = on > 0;
  }
}
const _c = new THREE.Color();

/** A soft round spot. */
function glowTexture() {
  const c = document.createElement('canvas'), ctx = c.getContext('2d')!;
  c.width = c.height = 128;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, v] of [[0, 230], [0.35, 150], [0.7, 45], [1, 0]]) g.addColorStop(at, `rgb(${v},${v},${v})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
