import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import condoUrl from '../condo.glb?url';
import { NavGrid } from './nav.js';

// The scan's nodes carry a non-uniform scale (12.86 / 14.71 / 12.86) and are about 1.7x
// smaller than life (cars ~2.4 units long). These factors restore true proportions in
// metres, so people, cars and doorways have believable sizes.
const SCALE_XZ = 1.7;
const SCALE_Y = SCALE_XZ * (12.858 / 14.71);
const ORIGIN = new THREE.Vector3(-33.3, 6.9, 14.7); // centre of the car park, at ground level

const _ray = new THREE.Ray();

export class World {
  constructor(scene) {
    this.scene = scene;
    this.bounds = new THREE.Box3();
  }

  async load(renderer, onProgress) {
    const gltf = await new GLTFLoader().loadAsync(condoUrl, (e) => {
      onProgress(e.total ? e.loaded / e.total : Math.min(e.loaded / 13.8e6, 1));
    });

    const root = new THREE.Group();
    root.name = 'condo';
    root.scale.set(SCALE_XZ, SCALE_Y, SCALE_XZ);
    root.position.set(-ORIGIN.x * SCALE_XZ, -ORIGIN.y * SCALE_Y, -ORIGIN.z * SCALE_XZ);
    root.add(gltf.scene);
    root.updateMatrixWorld(true);

    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.meshes = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const map = o.material.map;
      map.anisotropy = aniso;
      o.material.dispose();
      o.material = new THREE.MeshLambertMaterial({ map, color: '#cbbda6', side: THREE.DoubleSide });
      o.castShadow = o.receiveShadow = true;
      o.matrixAutoUpdate = false;
      this.meshes.push(o);
    });
    this.scene.add(root);
    this.root = root;

    const positions = this.#mergePositions();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeBoundingBox();
    this.bounds.copy(geo.boundingBox);
    this.bvh = new MeshBVH(geo);

    // MeshBVH reorders an index, never the positions, so the nav grid can share them.
    this.nav = new NavGrid(positions, this.bounds);
    this.minimap = this.#renderMinimap(renderer);
  }

  #mergePositions() {
    let count = 0;
    for (const m of this.meshes) count += m.geometry.index.count;
    const out = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    let k = 0;
    for (const m of this.meshes) {
      const pos = m.geometry.attributes.position;
      const idx = m.geometry.index;
      for (let i = 0; i < idx.count; i++) {
        v.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(m.matrixWorld);
        out[k++] = v.x; out[k++] = v.y; out[k++] = v.z;
      }
    }
    return out;
  }

  /** The minimap is a real top-down render of the model. */
  #renderMinimap(renderer) {
    const size = 768;
    const b = this.bounds;
    const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
    const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 200);
    cam.position.set(cx, 120, cz);
    cam.up.set(0, 0, -1);
    cam.lookAt(cx, 0, cz);

    const tmp = new THREE.Scene();
    for (const m of this.meshes) {
      const c = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ map: m.material.map, side: THREE.DoubleSide }));
      c.matrixAutoUpdate = false;
      c.matrix.copy(m.matrixWorld);
      tmp.add(c);
    }
    const oldSize = renderer.getSize(new THREE.Vector2());
    const oldRatio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.render(tmp, cam);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
    renderer.setPixelRatio(oldRatio);
    renderer.setSize(oldSize.x, oldSize.y, false);
    tmp.children.forEach((c) => c.material.dispose());
    return { canvas, x0: cx - half, z0: cz - half, span: half * 2 };
  }

  /** Nearest hit of a ray with the map, or null. `dir` must be normalised. */
  raycast(origin, dir, far = 300) {
    _ray.origin.copy(origin);
    _ray.direction.copy(dir);
    return this.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, far);
  }

  #losDir = new THREE.Vector3();
  hasLineOfSight(a, b) {
    const d = this.#losDir.subVectors(b, a);
    const len = d.length();
    if (len < 0.01) return true;
    return !this.raycast(a, d.multiplyScalar(1 / len), len);
  }
}
