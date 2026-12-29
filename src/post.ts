import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { LIT } from './surfaces.ts';

// From the scene, as light, to the picture on the screen: shade in corners, bloom around what shines, exposure that
// follows the light like an eye, colours, lens and grain. All of it works on fewer pixels than the screen has when the
// computer cannot keep up.

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
type Uniforms = Record<string, THREE.IUniform>;
const quad = (fragmentShader: string, uniforms: Uniforms, defines = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false }));
const target = (type: THREE.TextureDataType = THREE.HalfFloatType, format: THREE.PixelFormat = THREE.RGBAFormat) => new THREE.WebGLRenderTarget(1, 1, { type, format, depthBuffer: false });

const DEPTH = /* glsl */`
  uniform sampler2D depth; uniform vec4 lens; // half the width and height of the view at 1 m, near and far
  float away(vec2 uv) { float d = texture2D(depth, uv).r * 2.0 - 1.0; return 2.0 * lens.z * lens.w / (lens.w + lens.z - d * (lens.w - lens.z)); }
`;
/** Shade where little of the surroundings can be seen: corners, under cars and furniture, along the foot of walls. */
const SHADE = /* glsl */`
  varying vec2 vUv; ${DEPTH} uniform vec2 size;
  vec3 at(vec2 uv) { float z = away(uv); return vec3((uv * 2.0 - 1.0) * lens.xy * z, -z); }
  void main() {
    vec3 p = at(vUv); float z = -p.z;
    if (z > 45.0) { gl_FragColor = vec4(1.0, z / 340.0, 0.0, 1.0); return; }
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), turn = noise * 6.2832, dark = 0.0;
    float reach = 0.75, wide = min(reach / (z * lens.x * 2.0), 0.09);
    for (int i = 0; i < TAPS; i++) {
      float k = (float(i) + 0.3 + noise * 0.7) / float(TAPS), a = turn + float(i) * 2.4;
      vec3 v = at(vUv + vec2(cos(a), sin(a) * lens.x / lens.y) * wide * k) - p; float d = dot(v, v);
      dark += max(0.0, dot(v, n) - 0.02 - z * 0.002) / (d + 0.02) * max(0.0, 1.0 - d / (reach * reach)) ;
    }
    gl_FragColor = vec4(clamp(1.0 - dark * 0.62 / float(TAPS) * smoothstep(45.0, 25.0, z), 0.0, 1.0), z / 340.0, 0.0, 1.0);
  }
`;
const BRIGHT = /* glsl */`
  varying vec2 vUv; uniform sampler2D tex; uniform vec2 size;
  vec3 only(vec2 o) { vec3 c = texture2D(tex, vUv + o * size).rgb; float m = max(c.r, max(c.g, c.b)); return min(c * smoothstep(${LIT.toFixed(1)}, ${(LIT + 1).toFixed(1)}, m), 14.0); }
  void main() { gl_FragColor = vec4((only(vec2(-1.0)) + only(vec2(1.0, -1.0)) + only(vec2(-1.0, 1.0)) + only(vec2(1.0))) * 0.25, 1.0); }
`;
const SPREAD = /* glsl */`
  varying vec2 vUv; uniform sampler2D tex; uniform vec2 size;
  void main() {
    vec3 c = texture2D(tex, vUv).rgb * 4.0;
    for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1.0 : 1.0, i % 2 == 0 ? -1.0 : 1.0); c += texture2D(tex, vUv + o * size).rgb * 2.0 + texture2D(tex, vUv + (i < 2 ? vec2(o.y, 0.0) : vec2(0.0, o.y)) * size * 2.0).rgb; }
    gl_FragColor = vec4(c / 16.0, 1.0);
  }
`;
/** One pixel: how bright the picture is, following slowly. */
const EYE = /* glsl */`
  uniform sampler2D tex, before; uniform float speed;
  void main() {
    float sum = 0.0;
    for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) sum += log(clamp(dot(texture2D(tex, vec2(0.12 + float(x) * 0.127, 0.14 + float(y) * 0.18)).rgb, vec3(0.2126, 0.7152, 0.0722)), 0.004, 3.0));
    float now = exp(sum / 35.0), was = texture2D(before, vec2(0.5)).r;
    gl_FragColor = vec4(mix(was > 0.0 ? was : now, now, was > 0.0 ? speed : 1.0), 0.0, 0.0, 1.0);
  }
`;
const FINISH = /* glsl */`
  varying vec2 vUv;
  uniform sampler2D tex, shade, bloom, wide, eye; uniform lowp sampler3D lut;
  uniform vec2 size, shadeSize; uniform vec4 lens; uniform mat3 turned; uniform float blur, hurt, time, key;
  vec3 aces(vec3 c) {
    c = mat3(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c / 0.6);
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
  }
  void main() {
    vec2 mid = vUv - 0.5, uv = vUv; float out2 = dot(mid, mid);
    vec3 c = texture2D(tex, uv).rgb;
    #ifdef SHADED
      vec4 s = vec4(0.0); // the four around it, which takes the noise away
      float a = 0.0, z = texture2D(shade, uv).g, w = 0.0;
      for (int i = 0; i < 4; i++) { vec2 q = texture2D(shade, uv + (vec2(i % 2, i / 2) * 2.0 - 1.0) * shadeSize).rg; float k = 0.001 + max(0.0, 1.0 - abs(q.g - z) * 340.0 / (0.25 + z * 14.0)); a += q.r * k; w += k; }
      a /= w;
    #endif
    // The picture of the last moment lies elsewhere when the camera turns.
    vec3 ray = turned * vec3((uv * 2.0 - 1.0) * lens.xy, -1.0);
    vec2 move = clamp(((ray.xy / -ray.z) / lens.xy * 0.5 + 0.5 - uv) * blur, -0.035, 0.035);
    float speed = length(move);
    if (speed > 0.002) for (int i = 1; i < 6; i++) c += texture2D(tex, uv + move * (float(i) / 5.0 - 0.5)).rgb;
    if (speed > 0.002) c /= 6.0;
    float split = (0.0012 + hurt * 0.012) * out2 * 4.0;
    if (split > 0.0009) { c.r = mix(c.r, texture2D(tex, uv + mid * split * 2.0).r, 0.85); c.b = mix(c.b, texture2D(tex, uv - mid * split * 2.0).b, 0.85); }
    #ifdef SHADED
      c *= mix(a, 1.0, smoothstep(${LIT.toFixed(1)}, ${(LIT + 1).toFixed(1)}, max(c.r, max(c.g, c.b))));
    #endif
    c += texture2D(bloom, uv).rgb * 0.16 + texture2D(wide, uv).rgb * 0.13;
    float seen = texture2D(eye, vec2(0.5)).r;
    c = aces(c * 1.2 * clamp(pow(key / max(seen, 0.001), 0.35), 0.72, 1.7));
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    c = texture(lut, c * (31.0 / 32.0) + 0.5 / 32.0).rgb;
    c *= 1.0 - smoothstep(0.12, 0.62, out2) * 0.55;
    float grain = fract(sin(dot(gl_FragCoord.xy + fract(time) * 71.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(c + grain * (0.035 - 0.02 * dot(c, vec3(0.33))), 1.0);
  }
`;

/** Cold and pale, darker in the shadows, while skin, fire and blood keep most of their warmth. */
function colours() {
  const n = 32, data = new Uint8Array(n ** 3 * 4);
  for (let b = 0, o = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, o += 4) {
    const c = [r, g, b].map((v) => v / (n - 1)), light = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11, warm = Math.max(0, c[0] - Math.max(c[1], c[2]) * 0.92), keep = Math.min(1, 0.74 + warm * 0.9);
    const cold = [-0.012, 0.004, 0.026], high = [0.012, 0.004, -0.012];
    c.forEach((v, i) => {
      let k = light + (v - light) * keep;
      k += cold[i] * (1 - light) * Math.min(1, light * 6) + high[i] * light;
      k = k + (k * k * (3 - 2 * k) - k) * 0.28; // a little more contrast
      data[o + i] = Math.round(Math.min(1, Math.max(0, k)) * 255);
    });
    data[o + 3] = 255;
  }
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Everything that is worked out from the finished scene: shade, bloom and exposure. */
class Gather extends Pass {
  shade = target(THREE.HalfFloatType, THREE.RGFormat);
  halo = [target(), target(), target(), target()];
  eyes = [target(), target()];
  lens = new THREE.Vector4();
  shaded = true;
  #shade: FullScreenQuad; #bright: FullScreenQuad; #spread: FullScreenQuad; #eye: FullScreenQuad;
  constructor() {
    super();
    this.needsSwap = false;
    this.#shade = quad(SHADE, { depth: { value: null }, lens: { value: this.lens }, size: { value: new THREE.Vector2() } }, { TAPS: 7 });
    this.#bright = quad(BRIGHT, { tex: { value: null }, size: { value: new THREE.Vector2() } });
    this.#spread = quad(SPREAD, { tex: { value: null }, size: { value: new THREE.Vector2() } });
    this.#eye = quad(EYE, { tex: { value: null }, before: { value: null }, speed: { value: 0 } });
  }
  override setSize(w: number, h: number) {
    const part = (t: THREE.WebGLRenderTarget, n: number) => t.setSize(Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n)));
    part(this.shade, 2); part(this.halo[0], 4); part(this.halo[1], 4); part(this.halo[2], 16); part(this.halo[3], 16);
  }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget, dt: number) {
    const run = (q: FullScreenQuad, to: THREE.WebGLRenderTarget, set: Record<string, unknown>, from?: THREE.WebGLRenderTarget) => {
      const { uniforms: u } = q.material as THREE.ShaderMaterial;
      for (const [k, v] of Object.entries(set)) u[k].value = v;
      if (from) { u.tex.value = from.texture; u.size?.value.set(1 / from.width, 1 / from.height); }
      renderer.setRenderTarget(to);
      q.render(renderer);
    };
    if (this.shaded) run(this.#shade, this.shade, { depth: read.depthTexture });
    const [a, b, c, d] = this.halo;
    run(this.#bright, a, {}, read); run(this.#spread, b, {}, a); run(this.#spread, c, {}, b); run(this.#spread, d, {}, c);
    const [now, before] = this.eyes;
    run(this.#eye, now, { tex: read.texture, before: before.texture, speed: 1 - Math.exp(-dt * 1.6) });
    this.eyes.reverse();
  }
  get level() { return this.eyes[1].texture; }
}

class Finish extends Pass {
  uniforms: Uniforms;
  quad: FullScreenQuad;
  constructor(uniforms: Uniforms) { super(); this.uniforms = uniforms; this.quad = quad(FINISH, uniforms, { SHADED: '' }); }
  override render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    this.uniforms.tex.value = read.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    this.quad.render(renderer);
  }
}

/** Shares of the size of the screen that are drawn, from sharp to fast. */
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const GOAL = 1000 / 60;

export class Picture {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  gather = new Gather();
  finish: Finish;
  smooth = new SMAAPass();
  /** Smooths edges as well, faster and less sharp. */
  rough = new FXAAPass();
  /** From 0 to 1, how much the last blow still hurts. */
  hurt = 0;
  scale = 1;
  #level = 0;
  #best = 0; // the sharpest of SCALES it may use
  #size = new THREE.Vector2(1, 1);
  #turn = new THREE.Matrix4();
  #was = new THREE.Matrix4();
  // The pace of the last frames, and how long to wait before trying a sharper picture again.
  #slow = 0; #count = 0; #calm = 0; #patience = 4; #tried = false;

  /** Smears the picture when the view turns. */
  motion = true;
  scene: THREE.Scene;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }), v = () => ({ value: new THREE.Vector2() });
    this.composer = new EffectComposer(renderer, buffer);
    this.composer.setPixelRatio(1);
    this.finish = new Finish({
      tex: { value: null }, shade: { value: this.gather.shade.texture }, bloom: { value: this.gather.halo[1].texture }, wide: { value: this.gather.halo[3].texture }, eye: { value: null }, lut: { value: colours() },
      size: v(), shadeSize: v(), lens: { value: this.gather.lens }, turned: { value: new THREE.Matrix3() }, blur: { value: 0 }, hurt: { value: 0 }, time: { value: 0 }, key: { value: 0.18 },
    });
    for (const p of [new RenderPass(scene, camera), this.gather, this.finish, this.smooth, this.rough]) this.composer.addPass(p);
  }

  /** From 0, fast, to 2. */
  set quality(level: number) {
    const on = level > 0;
    this.gather.shaded = on;
    this.smooth.enabled = level > 1;
    this.rough.enabled = level < 2;
    this.#best = this.#level = on ? 0 : 1;
    this.scale = SCALES[this.#level]; // resize() comes next
    const m = this.finish.quad.material as THREE.ShaderMaterial;
    if (on === 'SHADED' in m.defines) return;
    if (on) m.defines.SHADED = ''; else delete m.defines.SHADED;
    m.needsUpdate = true;
  }

  /** Builds all shaders of the scene, for the kind of picture that render() draws into: for another kind they would be built again. */
  async prepare() {
    this.renderer.setRenderTarget(this.composer.readBuffer);
    const built = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    await built;
  }

  /** In pixels of the screen. */
  setSize(w: number, h: number) {
    this.#size.set(w, h);
    this.composer.setSize(Math.max(2, Math.round(w * this.scale)), Math.max(2, Math.round(h * this.scale)));
    this.finish.uniforms.shadeSize.value.set(1 / this.gather.shade.width, 1 / this.gather.shade.height);
  }
  setScale(k: number) { this.scale = k; this.setSize(this.#size.x, this.#size.y); }

  /** Draws fewer pixels when frames take too long, and more again once there is time to spare. */
  pace(ms: number) {
    if (ms <= 0 || ms > 200) return; // the page was in the background
    this.#count++;
    if (ms > GOAL * 1.18) this.#slow++;
    if (this.#count < 40) return;
    const share = this.#slow / this.#count;
    this.#calm = share < 0.08 ? this.#calm + (this.#count * GOAL) / 1000 : 0;
    this.#slow = this.#count = 0;
    if (share > 0.35 && this.#level < SCALES.length - 1) {
      if (this.#tried) this.#patience = Math.min(60, this.#patience * 2); // the sharper picture was too much
      this.#tried = false;
      this.setScale(SCALES[++this.#level]);
    } else if (this.#calm > this.#patience && this.#level > this.#best) { this.#calm = 0; this.#tried = true; this.setScale(SCALES[--this.#level]); }
  }

  render(dt: number, time: number) {
    const { camera, finish: { uniforms: u }, gather } = this, up = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    gather.lens.set(up * camera.aspect, up, camera.near, camera.far);
    camera.updateMatrixWorld();
    // How the camera has turned since the last frame; where it moved to matters much less.
    this.#turn.copy(this.#was).transpose().multiply(_m.extractRotation(camera.matrixWorld));
    u.turned.value.setFromMatrix4(this.#turn);
    this.#was.extractRotation(camera.matrixWorld);
    u.blur.value = this.motion && dt > 0 ? Math.min(1, 0.008 / dt) : 0; // as if the shutter were open for that long
    this.hurt *= Math.exp(-dt * 2.6);
    u.hurt.value = this.hurt; u.time.value = time; u.eye.value = gather.level;
    this.composer.render(dt);
  }
}
const _m = new THREE.Matrix4();
