import * as THREE from 'three';
import { fetchJSON, loadGLB } from './assets.js';

const LIBRARY = 'assets/world/frostmill/';
const radians = THREE.MathUtils.degToRad;

export async function readVillage() {
  const [map, library, plans] = await Promise.all([
    fetchJSON('data/Frostmill Hollow.fieldwork.map.json'), fetchJSON(LIBRARY + 'library.json'),
    fetchJSON('data/frostmill-interiors.json'),
  ]);
  const records = map.objects.filter(o => !o.hidden);
  const parking = new Map(records.filter(o => o.tag === 'parking').map(o => [o.name, o]));
  const houses = records.filter(o => o.tag === 'house').map(o => ({
    name: o.name, pos: o.position, parking: parking.get(o.name), yaw: o.rotation[1], scale: o.scale,
    shell: library[o.asset].file, plan: plans[library[o.asset].file],
  }));
  const spawn = records.find(o => o.tag === 'spawn');
  return { name: map.name, library, records, houses, start: new THREE.Vector3(...spawn.position), heading: radians(spawn.rotation[1]) };
}

// Fieldwork places the origin at the centre of the model's footprint, on its lowest vertex.
// Instance the original library meshes so repeated tiles and trees share geometry and materials.
export async function buildVillage(village) {
  const library = village.library;
  const batches = new Map();
  for (const record of village.records) {
    if (!record.asset) continue;
    if (!batches.has(record.asset)) batches.set(record.asset, []);
    batches.get(record.asset).push(record);
  }
  const scene = new THREE.Scene(), colliders = [], lamps = [];
  await Promise.all([...batches].map(async ([id, records]) => {
    const entry = library[id];
    const source = (await loadGLB(LIBRARY + entry.file)).scene;
    source.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(source, true);
    const centre = bounds.getCenter(new THREE.Vector3());
    const base = new THREE.Matrix4().makeScale(entry.scale, entry.scale, entry.scale);
    base.setPosition(-centre.x * entry.scale, -bounds.min.y * entry.scale, -centre.z * entry.scale);
    const transforms = records.map(record => {
      const pivot = new THREE.Object3D();
      pivot.position.fromArray(record.position);
      pivot.rotation.set(...record.rotation.map(radians));
      pivot.scale.fromArray(record.scale);
      pivot.updateMatrix();
      const matrix = pivot.matrix.multiply(base);
      if (['solid', 'house', 'tree', 'lamp'].includes(record.tag)) {
        const box = bounds.clone().applyMatrix4(matrix);
        if (record.tag === 'tree' || record.tag === 'lamp') {
          const [x, , z] = record.position;
          const radius = record.tag === 'lamp' ? .22 : .32 * record.scale[0];
          box.min.x = x - radius; box.max.x = x + radius;
          box.min.z = z - radius; box.max.z = z + radius;
          if (record.tag === 'lamp') lamps.push(new THREE.Vector3(x, box.max.y - .35, z));
        }
        colliders.push({ x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z, name: record.name });
      }
      return matrix;
    });
    source.traverse(mesh => {
      if (!mesh.isMesh) return;
      // The Fieldwork pine textures have cutout alpha, although their GLBs mark them opaque.
      if (mesh.material.name === 'Pine_Leaves') mesh.material.alphaTest = .45;
      const batch = new THREE.InstancedMesh(mesh.geometry, mesh.material, records.length);
      batch.name = entry.file + '/' + mesh.name;
      transforms.forEach((transform, index) => {
        batch.setMatrixAt(index, new THREE.Matrix4().multiplyMatrices(transform, mesh.matrixWorld));
      });
      batch.computeBoundingSphere();
      scene.add(batch);
    });
  }));
  return { scene, colliders, lamps };
}
