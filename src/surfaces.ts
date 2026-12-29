import * as THREE from 'three';

// What things are made of. Every material of the game is a MeshStandardMaterial that takes its colour from the shape
// (vertex colours or a photo) and its relief, roughness and wear from one set of layered textures, made in src/bake.ts.
// Shapes need no texture coordinates: the texture is laid on from whichever side a face looks at. The server loads this
// file too, along with the shapes, so nothing here may touch a page or a renderer.

/** Each surface: its layer in the textures, metres until it starts over, roughness, metalness, how worn, how deep its relief. */
const TABLE = {
  concrete: [0, 2.6, 0.9, 0, 1, 1],
  plaster: [1, 3.4, 0.88, 0, 0.8, 1],
  asphalt: [2, 2.2, 0.82, 0, 1, 1],
  metal: [3, 1.3, 0.42, 0.85, 0.8, 0.7],
  paint: [3, 2.3, 0.38, 0.15, 0.32, 0.5], // painted sheet metal, such as cars and doors
  wood: [4, 1.1, 0.8, 0, 1, 1],
  cloth: [5, 0.7, 0.95, 0, 0.9, 1],
  flesh: [6, 0.6, 0.5, 0, 0.8, 0.8],
  raw: [6, 0.4, 0.24, 0, 0.5, 1.2], // open flesh
  earth: [7, 2.4, 0.97, 0, 0.8, 1],
  leaf: [7, 1.3, 0.85, 0, 0.35, 1.2],
  glass: [3, 3, 0.1, 0, 0.12, 0.1],
  bone: [0, 0.5, 0.6, 0, 0.5, 0.4],
  tile: [0, 1.7, 0.28, 0, 0.55, 0.25],
  rubber: [2, 0.5, 0.9, 0, 0.4, 0.6],
} as const;
/** The brightest that light on a surface gets. */
export const LIT = 2.2;
export type Surface = keyof typeof TABLE;
export const SURFACES = Object.keys(TABLE) as Surface[];
/** The number a vertex carries to say what it is made of. */
export const surfaceId = (s: Surface) => SURFACES.indexOf(s);

const rows = Object.values(TABLE);
/** Shared by all materials, so that setting one here sets it everywhere. Colours are light, not screen colours. */
export const shared = {
  surfColor: { value: null as THREE.Texture | null },
  surfRelief: { value: null as THREE.Texture | null },
  surfA: { value: rows.map(([layer, size, rough, metal]) => new THREE.Vector4(layer, 1 / size, rough, metal)) },
  surfB: { value: rows.map(([, , , , wear, relief]) => new THREE.Vector2(wear, relief)) },
  /** How finely they are drawn, from 0 to 2. Not a #define, so that nothing has to be built again. */
  fine: { value: 2 },
  /** What smooth things mirror: the sky above, at the horizon, and the ground. */
  envHigh: { value: new THREE.Color() }, envLow: { value: new THREE.Color() }, envFloor: { value: new THREE.Color() },
};

/** A light that does not reach a pixel costs nothing there. Most pixels are out of reach of most lights. */
const chunk = THREE.ShaderChunk as Record<string, string>;
chunk.lights_pars_begin = chunk.lights_pars_begin.replace('light.color = directionalLight.color;\n\t\tlight.visible = true;', 'light.color = directionalLight.color;\n\t\tlight.visible = light.color != vec3( 0.0 );');
chunk.lights_fragment_begin = chunk.lights_fragment_begin.replaceAll('RE_Direct( directLight,', 'if ( directLight.visible ) RE_Direct( directLight,');

const VERTEX_PARS = /* glsl */`
  uniform vec4 surfA[${rows.length}];
  uniform vec2 surfB[${rows.length}];
  attribute float surf;
  attribute vec4 edge;
  flat varying vec4 vSurf;
  flat varying vec3 vWear;
  varying vec3 vPlace;
  varying vec4 vEdge;
`;
const VERTEX = /* glsl */`
  #ifdef MADE_OF
    int made = MADE_OF;
  #else
    int made = int(surf + 0.5);
  #endif
  vSurf = surfA[made];
  vWear = vec3(surfB[made], 0.0);
  vEdge = edge;
  #ifdef USE_INSTANCING
    vWear.z = fract(instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.73);
  #endif
  #ifdef PLACE_WORLD
    vPlace = (modelMatrix * vec4(position, 1.0)).xyz; // every place in the world looks different
  #else
    vPlace = position * DETAIL;
  #endif
`;
const FRAGMENT_PARS = /* glsl */`
  uniform highp sampler2DArray surfColor, surfRelief;
  uniform vec3 envHigh, envLow, envFloor; uniform float fine;
  flat varying vec4 vSurf;
  flat varying vec3 vWear;
  varying vec3 vPlace;
  varying vec4 vEdge;
  vec2 any2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
  float drift(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(any2(i).x, any2(i + vec2(1, 0)).x, f.x), mix(any2(i + vec2(0, 1)).x, any2(i + 1.0).x, f.x), f.y);
  }
  /** One look at the texture, moved, turned and resized for patch number n. */
  void peek(float n, vec2 at, float layer, out vec4 over, out vec4 relief) {
    vec2 r = any2(vec2(n, layer * 7.0 + 3.0));
    float turn = r.x * 6.2832, size = 0.8 + 0.45 * r.y;
    mat2 m = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * size;
    vec3 uv = vec3(m * at + r * 17.0, layer);
    float lod = log2(512.0 * sqrt(length(dFdx(at)) * length(dFdy(at))) + 1e-6) * 0.95;
    over = textureLod(surfColor, uv, lod); relief = textureLod(surfRelief, uv, lod);
    relief.rg = ((relief.rg * 2.0 - 1.0) * m) / size * 0.5 + 0.5;
  }
  /** Tilts a normal: uv says which way is across and up on the face. */
  vec3 tilt(vec3 n, vec2 uv, vec2 by) {
    vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
    vec2 s0 = dFdx(uv), s1 = dFdy(uv);
    vec3 a = cross(q1, n), b = cross(n, q0);
    vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
    float d = max(dot(T, T), dot(B, B));
    return d == 0.0 ? n : normalize(n - (T * by.x + B * by.y) * inversesqrt(d));
  }
`;

/** After the colour is known: wear, and what the light will need. */
const FRAGMENT_COLOR = /* glsl */`
  vec3 facing = abs(cross(dFdx(vPlace), dFdy(vPlace)));
  vec2 lay = facing.y > facing.x && facing.y > facing.z ? vPlace.xz : facing.x > facing.z ? vPlace.zy : vPlace.xy;
  vec4 made = vSurf;
  vec2 worn = vWear.xy;
  #ifdef SCAN // a photo from the air: tell plants, ground and walls apart
    float green = smoothstep(0.0, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b) * 0.97);
    bool flatTop = facing.y > 1.4 * max(facing.x, facing.z);
    made = green > 0.5 ? vec4(7.0, 0.55, 0.95, 0.0) : flatTop ? vec4(2.0, 0.45, 0.85, 0.0) : vec4(1.0, 0.29, 0.9, 0.0);
    worn = green > 0.5 ? vec2(0.25, 1.0) : flatTop ? vec2(0.45, 1.0) : vec2(0.4, 1.0);
  #endif
  vec2 spot = lay * made.y + vWear.z * vec2(17.3, 9.1);
  float broad = texture(surfRelief, vec3(spot.yx * 0.173 + 0.31, made.x)).a; // the same texture, much larger, so that no two spots are alike
  vec4 over, relief;
  #ifdef PLACE_WORLD // patches without order, each with the texture laid another way, so that it never seems to start over
    float zone = drift(lay * 0.31 + made.x * 5.0 + floor(vPlace.y * 0.05)) * 0.7 + (fine > 0.5 ? drift(lay.yx * 0.83 + 40.0) * 0.3 : 0.15);
    float nr = zone * 14.0, soft = fine > 1.5 ? 0.12 : fine > 0.5 ? 0.07 : 0.03, edgeOf = smoothstep(0.5 - soft, 0.5 + soft, fract(nr)); // both are only looked up where they meet
    if (edgeOf < 1.0) peek(floor(nr), spot, made.x, over, relief);
    if (edgeOf > 0.0) {
      vec4 o, r;
      peek(floor(nr) + 1.0, spot, made.x, o, r);
      over = edgeOf < 1.0 ? mix(over, o, edgeOf) : o; relief = edgeOf < 1.0 ? mix(relief, r, edgeOf) : r;
    }
    broad = mix(broad, fine > 0.5 ? drift(lay * 0.117 + 9.0) * 0.6 + drift(lay * 0.47) * 0.4 : drift(lay * 0.21 + 9.0), 0.65); // a size of its own, that never repeats
  #else
    over = texture(surfColor, vec3(spot, made.x)); relief = texture(surfRelief, vec3(spot, made.x));
  #endif
  float wear = smoothstep(0.56, 0.86, over.a + (broad - 0.55) * 1.1) * worn.x * WEAR;
  #ifdef PUDDLES
    wear *= 1.0 - 0.95 * smoothstep(0.6, 0.9, facing.y / max(length(facing), 1e-9)); // on the ground it would be dark blots without a reason
  #endif
  vec3 aged = over.rgb * over.rgb;
  float rim = 1.0; // from 0 at the edge of a box to 1 where the edge ends
  vec2 bend = vec2(0.0);
  if (vEdge.z > 0.0) {
    vec2 near = min(vEdge.xy, vEdge.zw - vEdge.xy), side = sign(vEdge.xy * 2.0 - vEdge.zw);
    float r = min(0.022, 0.22 * min(vEdge.z, vEdge.w));
    vec2 k = clamp(1.0 - near / r, 0.0, 1.0);
    bend = side * k * k * 0.75;
    rim = clamp(min(near.x, near.y) / (r * 0.8) + (relief.a - 0.5) * 1.2, 0.0, 1.0);
  }
  diffuseColor.rgb *= 0.5 + relief.a * 0.62 + (broad - 0.5) * 0.45;
  diffuseColor.rgb = mix(diffuseColor.rgb, aged * (0.55 + 0.9 * dot(diffuseColor.rgb, vec3(0.33))), wear);
  float bare = (1.0 - rim) * step(0.4, made.w); // worn to bright metal along the edges
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.44), bare * 0.55);
  if (made.w < 0.4) diffuseColor.rgb *= 0.8 + 0.2 * rim;
  float wetness = 0.0;
  #if defined(PLACE_WORLD) && defined(PUDDLES)
    if (facing.y > 6.0 * max(facing.x, facing.z) && vPlace.y < 4.0 && diffuseColor.g < max(diffuseColor.r, diffuseColor.b) * 1.05) {
      float pool = drift(lay * 0.21 + 70.0) * 0.72 + drift(lay * 0.9) * 0.2 + relief.a * 0.08;
      wetness = smoothstep(0.62, 0.72, pool) * 0.8;
      diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(0.54, 0.7, pool);
    }
  #endif
`;
const FRAGMENT_ROUGH = /* glsl */`
  float roughnessFactor = clamp(mix(made.z * (0.62 + 0.76 * relief.b), 0.93, wear * step(2.5, made.x) * step(made.x, 4.5)) - bare * 0.12, 0.05, 1.0);
  roughnessFactor = mix(roughnessFactor, 0.16, wetness);
`;
const FRAGMENT_METAL = /* glsl */`
  float metalnessFactor = clamp(made.w * (1.0 - wear) + bare * 0.2, 0.0, 1.0);
`;
const FRAGMENT_NORMAL = /* glsl */`
  if (fine > 0.5) normal = tilt(normal, vEdge.z > 0.0 ? vEdge.xy : lay, (relief.rg * 2.0 - 1.0) * worn.y * 1.1 * (1.0 - 0.94 * wetness) - bend);
`;
/** A soft reflection of the surroundings, worked out instead of looked up. */
const FRAGMENT_ENV = /* glsl */`
  {
    vec3 mirror = (vec4(reflect(-geometryViewDir, normal), 0.0) * viewMatrix).xyz;
    float soft = 0.06 + 0.7 * material.roughness;
    vec3 seen = mix(envFloor, envLow, smoothstep(-soft, soft * 0.6, mirror.y));
    seen = mix(seen, envHigh, smoothstep(0.02, 0.35 + soft, mirror.y));
    radiance += seen * REFLECT * (1.0 - wetness * 1.2); // at a low angle water would mirror the bright horizon, and look like snow
  }
`;

export interface SurfaceOptions {
  /** Its photo, if it has one. */
  map?: THREE.Texture | null;
  color?: THREE.ColorRepresentation;
  /** Made of one thing only, for shapes whose vertices do not say. */
  of?: Surface;
  /** Never moves: the pattern goes by the place in the world. */
  fixed?: boolean;
  /** The scan of the condo, which has everything in one photo. */
  scan?: boolean;
  /** How much finer the pattern is, for small things. */
  detail?: number;
  /** How worn it is, compared to others of its kind. */
  wear?: number;
  /** How much of the sky it mirrors: less indoors. */
  reflect?: number;
  /** Rain stands in the hollows of its floor. */
  puddles?: boolean;
  /** Held in the hand: never vanishes in the dark. */
  held?: boolean;
  vertexColors?: boolean;
  flat?: boolean;
  side?: THREE.Side;
}

export type SurfaceMaterial = THREE.MeshStandardMaterial;

export function surfaceMaterial({ map = null, color = '#fff', of, fixed, scan, detail = 1, wear = 1, reflect = 1, puddles, held, vertexColors = true, flat = true, side = THREE.FrontSide }: SurfaceOptions = {}) {
  const m = new THREE.MeshStandardMaterial({ map, color, vertexColors, flatShading: flat, side });
  Object.assign((m.defines ??= {}), { DETAIL: detail.toFixed(3), REFLECT: reflect.toFixed(3), WEAR: wear.toFixed(3) }, fixed && { PLACE_WORLD: '' }, scan && { SCAN: '' }, puddles && { PUDDLES: '' }, held && { HELD: '' }, of && { MADE_OF: surfaceId(of) });
  m.onBeforeCompile = weave;
  return m;
}

/** Puts all of the above into the shader of a material. */
export function weave(s: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(s.uniforms, shared);
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_PARS}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX}`);
  s.fragmentShader = s.fragmentShader
    .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAGMENT_PARS}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
    .replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGH)
    .replace('#include <metalnessmap_fragment>', FRAGMENT_METAL)
    .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
    // Nothing that is only lit gets this bright. What shines by itself does, and that is what the bloom goes by.
    .replace('#include <opaque_fragment>', `#ifdef HELD\n outgoingLight += (diffuseColor.rgb * 0.055 + 0.006) * (0.5 + 0.5 * normal.y) + vec3(0.02, 0.025, 0.035) * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);\n#endif\noutgoingLight = min(outgoingLight - totalEmissiveRadiance, vec3(${LIT.toFixed(1)})) + totalEmissiveRadiance;\n#include <opaque_fragment>`)
    .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FRAGMENT_ENV}`);
}
