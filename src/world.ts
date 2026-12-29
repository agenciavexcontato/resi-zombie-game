import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import condoUrl from '../condo.glb?url';
import { facadeShape, groundShape, shutShape } from './facade.ts';
import { Halls } from './hall.ts';
import { bakeSurfaces } from './bake.ts';
import { SURFACES, surfaceId, surfaceMaterial, type Surface, type SurfaceMaterial } from './surfaces.ts';
import { SITES, clearLots, onLot } from './sim/building.ts';
import { Collision, MAP_OFFSET, MAP_SCALE } from './sim/collision.ts';
import type { Prop } from './props.ts';
import { agedMaterial } from './weathering.ts';

const _box = new THREE.Box3();
const _from = new THREE.Vector3();
type MapMesh = THREE.Mesh<THREE.BufferGeometry, SurfaceMaterial>;
/** A picture of the map from above; x0, z0 and span place it in the world, in metres. */
export interface Minimap { canvas: HTMLCanvasElement; x0: number; z0: number; span: number }

/** What the pieces that were put into the scan are made of: cars, trees, walls and posts, told apart by their colour. */
function stuffOf([r, g, b]: Uint8ClampedArray): Surface {
  if (g > r && g > b * 1.12) return 'leaf';
  if (Math.max(r, g, b) < 52) return b > r * 1.25 ? 'glass' : 'rubber';
  if (r > b * 1.5 && r < 130 && g > b) return b > 50 ? 'wood' : 'earth';
  if (r / b > 1.12 && r / b < 1.3 && r / g > 1.02 && r / g < 1.12 && r < 215) return 'plaster';
  return Math.abs(r / b - 0.868) < 0.03 && r < 150 ? 'metal' : 'paint';
}
/** Writes that down for every vertex. */
function nameStuff(g: THREE.BufferGeometry, image: CanvasImageSource & { width: number; height: number }) {
  const c = document.createElement('canvas'), { width: w, height: h } = image, ctx = c.getContext('2d', { willReadFrequently: true })!, { uv } = g.attributes;
  c.width = w; c.height = h;
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, w, h), known = new Map<number, number>();
  g.setAttribute('surf', new THREE.BufferAttribute(Float32Array.from({ length: uv.count }, (_, i) => {
    const o = (Math.floor(uv.getY(i) * h) * w + Math.floor(uv.getX(i) * w)) * 4;
    if (!known.has(o)) known.set(o, surfaceId(stuffOf(data.subarray(o, o + 3))));
    return known.get(o)!;
  }), 1));
  // The colour that the headlights of cars have.
  g.setAttribute('lit', new THREE.BufferAttribute(Float32Array.from({ length: uv.count }, (_, i) => {
    const o = (Math.floor(uv.getY(i) * h) * w + Math.floor(uv.getX(i) * w)) * 4;
    return Math.abs(data[o] - 242) < 4 && Math.abs(data[o + 1] - 236) < 4 && Math.abs(data[o + 2] - 208) < 5 ? 1 : 0;
  }), 1));
}

/** The map as it is seen, on top of the map as the rules know it. */
export class World extends Collision {
  scene: THREE.Scene;
  meshes: MapMesh[] = [];
  // Set by load().
  root!: THREE.Group;
  minimap!: Minimap;
  halls!: Halls;
  /** The buildings and their lots, which are drawn in place of a part of the scan. */
  built: THREE.Mesh[] = [];

  constructor(scene: THREE.Scene) {
    super();
    this.scene = scene;
  }

  async load(renderer: THREE.WebGLRenderer, onProgress: (share: number) => void) {
    const gltf = await new GLTFLoader().loadAsync(condoUrl, (e) => {
      onProgress(e.total ? e.loaded / e.total : Math.min(e.loaded / 13.8e6, 1));
    });

    const root = new THREE.Group();
    root.name = 'condo';
    root.scale.set(...MAP_SCALE);
    root.position.set(...MAP_OFFSET);
    root.add(gltf.scene);
    root.updateMatrixWorld(true);

    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    bakeSurfaces(renderer, Math.min(4, aniso));
    this.meshes = [];
    root.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh) return;
      const o = node as MapMesh, map = o.material.map!; // the scan is all texture
      map.anisotropy = aniso;
      o.material.dispose();
      const look = { map, color: '#cbbda6', side: THREE.DoubleSide, vertexColors: false, flat: false, fixed: true };
      const pieces = o.name === 'CarrosArvoresMuros', plain = { Piso: 'asphalt', Quadra: 'concrete' }[o.name] as Surface | undefined;
      if (pieces) nameStuff(o.geometry, map.image as ImageBitmap);
      o.material = surfaceMaterial({ ...look, of: plain, scan: !plain && !pieces, puddles: !pieces });
      if (pieces) o.name = 'pieces';
      o.castShadow = o.receiveShadow = true;
      o.matrixAutoUpdate = false;
      this.meshes.push(o);
    });
    this.scene.add(root);
    this.root = root;

    this.build(this.#mergePositions()); // before anything is cut, so that the server ends up with the same
    for (const m of this.meshes) this.#cutLots(m);
    for (const m of [...this.meshes]) this.#split(m);
    this.#addBuildings(aniso);
    this.minimap = this.#renderMinimap(renderer);
  }

  #mergePositions() {
    let count = 0;
    for (const m of this.meshes) count += m.geometry.index!.count;
    const out = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    let k = 0;
    for (const m of this.meshes) {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index!;
      for (let i = 0; i < idx.count; i++) {
        v.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(m.matrixWorld);
        out[k++] = v.x; out[k++] = v.y; out[k++] = v.z;
      }
    }
    return out;
  }

  /** Takes the part on the lots of the buildings out of a piece of the scan. */
  #cutLots(m: MapMesh) {
    const { geometry: g, matrixWorld } = m, idx = g.index!, names = Object.keys(g.attributes).filter((n) => n !== 'position');
    const sizes = names.map((n) => g.attributes[n].itemSize), size = 3 + sizes.reduce((a, b) => a + b, 0);
    const keep: number[] = [], cut: number[] = [], v = new THREE.Vector3(), corners = new Float32Array(9);
    for (let i = 0; i < idx.count; i += 3) {
      for (let k = 0; k < 3; k++) v.fromBufferAttribute(g.attributes.position, idx.getX(i + k)).applyMatrix4(matrixWorld).toArray(corners, k * 3);
      const cuts = onLot(corners, 0, 3);
      for (let k = 0; k < 3; k++) {
        const c = idx.getX(i + k);
        if (!cuts) { keep.push(c); continue; }
        cut.push(...corners.subarray(k * 3, k * 3 + 3));
        names.forEach((n, j) => { for (let s = 0; s < sizes[j]; s++) cut.push(g.attributes[n].getComponent(c, s)); });
      }
    }
    if (!cut.length) return;
    const left = clearLots(new Float32Array(cut), size), old = g.attributes.position.count, extra = left.length / size, back = matrixWorld.clone().invert();
    /** The old numbers of an attribute, followed by those of the new corners. */
    const grown = (n: string, from: number, per: number) => {
      const a = g.attributes[n], out = new Float32Array((old + extra) * per);
      for (let i = 0; i < old; i++) for (let s = 0; s < per; s++) out[i * per + s] = a.getComponent(i, s);
      for (let i = 0; i < extra; i++) for (let s = 0; s < per; s++) out[(old + i) * per + s] = left[i * size + from + s];
      return new THREE.BufferAttribute(out, per);
    };
    const geo = new THREE.BufferGeometry(), pos = grown('position', 0, 3);
    for (let i = old; i < old + extra; i++) v.fromBufferAttribute(pos, i).applyMatrix4(back).toArray(pos.array, i * 3);
    geo.setAttribute('position', pos);
    names.forEach((n, j) => geo.setAttribute(n, grown(n, 3 + sizes.slice(0, j).reduce((a, b) => a + b, 0), sizes[j])));
    geo.setIndex([...keep, ...Array.from({ length: extra }, (_, i) => old + i)]);
    g.dispose();
    m.geometry = geo;
  }

  /** What is at a place that a ray going this way hits: something with a sound and look of its own, or else concrete. */
  surfaceAt(at: THREE.Vector3, dir: THREE.Vector3): 'metal' | 'wood' | 'leaf' | 'concrete' {
    const ray = new THREE.Raycaster(_from.copy(at).addScaledVector(dir, -0.15), dir, 0, 0.35), hit = ray.intersectObjects(this.meshes.filter((m) => m.name === 'pieces'), false)[0];
    const surf = hit?.face && (hit.object as MapMesh).geometry.attributes.surf, name = surf ? SURFACES[surf.getX(hit.face!.a)] : 'concrete';
    return name === 'metal' || name === 'paint' || name === 'glass' ? 'metal' : name === 'wood' || name === 'leaf' ? name : 'concrete';
  }

  /** Draws what is near first, so that no time goes into what it hides. All pieces share one origin, which is what they would be sorted by. */
  arrange(eye: THREE.Vector3) {
    for (const m of [...this.meshes, ...this.built]) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      m.renderOrder = 0.01 + Math.min(0.9, _box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld).distanceToPoint(eye) * 0.003);
    }
  }

  /** Lamps at the front of parked cars, a few of which were left on. */
  headlights(): Prop[] {
    const found: { at: THREE.Vector3; n: THREE.Vector3; count: number }[] = [], [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (const m of this.meshes) {
      const g = m.geometry, lit = g.attributes.lit, idx = g.index!;
      if (!lit) continue;
      for (let i = 0; i < idx.count; i += 3) {
        if (!lit.getX(idx.getX(i))) continue;
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(g.attributes.position, idx.getX(i + k)).applyMatrix4(m.matrixWorld));
        const n = b.clone().sub(a).cross(c.clone().sub(a)), at = a.clone().add(b).add(c).divideScalar(3);
        if (Math.abs(n.normalize().y) > 0.4) continue;
        const same = found.find((f) => f.at.distanceTo(at) < 0.35);
        if (same) same.count++; else found.push({ at, n, count: 1 });
      }
    }
    return found.filter((_, i) => Math.floor(i / 2) % 9 === 2).slice(0, 12).map(({ at, n }) => {
      n.y = 0; n.normalize();
      if (this.raycast(_from.copy(at).addScaledVector(n, 0.06), n, 1.2)) n.negate(); // that way is the car itself
      return { x: at.x, y: at.y, z: at.z, dx: n.x, dz: n.z };
    });
  }

  /** Cuts a large piece into squares, so that only those in view have to be drawn. */
  #split(m: MapMesh) {
    const { geometry: g, matrixWorld } = m, idx = g.index!, SIDE = 34, p = new THREE.Vector3(), squares = new Map<string, number[]>();
    if (idx.count < 9000) return;
    for (let i = 0; i < idx.count; i += 3) {
      p.fromBufferAttribute(g.attributes.position, idx.getX(i)).applyMatrix4(matrixWorld);
      const key = `${Math.floor(p.x / SIDE)},${Math.floor(p.z / SIDE)}`;
      let list = squares.get(key);
      if (!list) squares.set(key, (list = []));
      list.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    }
    const pieces = [...squares.values()].map((list) => {
      const part = new THREE.BufferGeometry(), box = new THREE.Box3();
      for (const [name, a] of Object.entries(g.attributes)) part.setAttribute(name, a);
      part.setIndex(list);
      for (const i of list) box.expandByPoint(p.fromBufferAttribute(g.attributes.position, i));
      part.boundingBox = box;
      part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const piece = m.clone() as MapMesh;
      piece.geometry = part;
      m.parent!.add(piece);
      piece.matrixWorld.copy(matrixWorld);
      return piece;
    });
    m.removeFromParent();
    this.meshes.splice(this.meshes.indexOf(m), 1, ...pieces);
  }

  #addBuildings(aniso: number) {
    const material = surfaceMaterial({ fixed: true, puddles: true }), inside = surfaceMaterial({ fixed: true, reflect: 0.15 }), outside = agedMaterial(aniso), shape = facadeShape(), solid = (g: THREE.BufferGeometry, material: THREE.Material) => {
      const m = new THREE.Mesh(g, material);
      m.castShadow = m.receiveShadow = true;
      this.built.push(m);
      return m;
    };
    material.shadowSide = inside.shadowSide = outside.shadowSide = THREE.DoubleSide; // the walls are thin sheets that face outwards, and inside there has to be shade
    const places = SITES.map((s) => {
      const place = new THREE.Group();
      place.position.set(s.x, s.y, s.z);
      place.rotation.y = s.turn;
      place.add(solid(shape, outside));
      return place;
    });
    this.halls = new Halls(inside, places, shutShape());
    this.scene.add(...places, solid(groundShape(this.edges), material), this.halls.light);
    for (const p of places) p.updateMatrixWorld(true);
  }

  /** The minimap is a real top-down render of the model. */
  #renderMinimap(renderer: THREE.WebGLRenderer): Minimap {
    const size = 768;
    const b = this.bounds;
    const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 200);
    cam.position.set(cx, 120, cz);
    cam.up.set(0, 0, -1);
    cam.lookAt(cx, 0, cz);

    const tmp = new THREE.Scene();
    const flat: THREE.Material[] = [];
    for (const m of [...this.meshes, ...this.built]) {
      const { map } = m.material as SurfaceMaterial;
      const c = new THREE.Mesh(m.geometry as THREE.BufferGeometry, new THREE.MeshBasicMaterial({ map, vertexColors: 'color' in m.geometry.attributes, side: THREE.DoubleSide }));
      c.matrixAutoUpdate = false;
      c.matrix.copy(m.matrixWorld);
      tmp.add(c);
      flat.push(c.material);
    }
    const oldSize = renderer.getSize(new THREE.Vector2());
    const oldRatio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.render(tmp, cam);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
    renderer.setPixelRatio(oldRatio);
    renderer.setSize(oldSize.x, oldSize.y, false);
    for (const m of flat) m.dispose();
    return { canvas, x0: cx - half, z0: cz - half, span: half * 2 };
  }
}
