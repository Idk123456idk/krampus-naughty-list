import * as THREE from 'three';
import { fetchJSON, loadGLB, loadTexture } from './assets.js';
import { psxify } from './psx.js';

const radians = THREE.MathUtils.degToRad;

export async function readVillage() {
  const [map, library, plans] = await Promise.all([
    fetchJSON('data/Frostmill Hollow.fieldwork.map.json'),
    fetchJSON('assets/world/edited-village/library.json'),
    fetchJSON('data/frostmill-interiors.json'),
  ]);
  const records = map.objects.filter(o => !o.hidden);
  const houses = records.filter(o => o.tag === 'house').map((o, i) => ({
    name: o.address || `${i + 1} Frostmill Lane`, pos: o.position, yaw: o.rotation[1], scale: o.scale,
    shell: 'house1.glb', plan: plans['house1.glb'],
  }));
  const spawn = records.find(o => o.tag === 'spawn');
  return { name: map.name, id: map.mapId, library, records, houses, terrain: map.terrain,
    start: new THREE.Vector3(...spawn.position), heading: radians(spawn.rotation[1]) };
}

async function makeTerrain(data) {
  const nx = data.columns, nz = data.rows, width = data.width, depth = data.depth;
  const geometry = new THREE.PlaneGeometry(width, depth, nx, nz);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) positions.setY(i, data.heights[i]);
  geometry.computeVertexNormals();
  const layer = data.layers[0], texture = layer.image ? await loadTexture(layer.image) : null;
  if (texture) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(width * layer.tiling[0], depth * layer.tiling[1]);
  }
  const material = psxify(new THREE.MeshLambertMaterial({ color: layer.color, map: texture }), { stable: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Edited Fieldwork terrain';
  return mesh;
}

export async function buildVillage(village) {
  const batches = new Map();
  for (const record of village.records) {
    if (!record.asset) continue;
    if (!batches.has(record.asset)) batches.set(record.asset, []);
    batches.get(record.asset).push(record);
  }
  const scene = new THREE.Scene(), colliders = [], lamps = [], roads = [];
  await Promise.all([...batches].map(async ([id, records]) => {
    const entry = village.library[id];
    const asset = (await loadGLB(entry.url)).scene;
    const source = entry.branch === null ? asset : asset.children[entry.branch];
    asset.updateMatrixWorld(true);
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
      if (record.tag === 'lamp') {
        lamps.push(new THREE.Vector3(...entry.light).applyMatrix4(pivot.matrix));
      }
      const matrix = pivot.matrix.clone().multiply(base);
      if (['house','tree','lamp'].includes(record.tag)) {
        const box = bounds.clone().applyMatrix4(matrix);
        if (record.tag !== 'house') {
          const foot = new THREE.Vector3(...entry.trunk).applyMatrix4(pivot.matrix);
          const radius = record.tag === 'lamp' ? .24 : .28 * record.scale[0];
          box.min.x = foot.x - radius; box.max.x = foot.x + radius;
          box.min.z = foot.z - radius; box.max.z = foot.z + radius;
        }
        colliders.push({ x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z, name: record.name });
      }
      return matrix;
    });
    source.traverse(mesh => {
      if (!mesh.isMesh) return;
      const batch = new THREE.InstancedMesh(mesh.geometry, mesh.material, records.length);
      batch.name = entry.name;
      transforms.forEach((transform, index) => {
        batch.setMatrixAt(index, new THREE.Matrix4().multiplyMatrices(transform, mesh.matrixWorld));
      });
      batch.computeBoundingSphere();
      scene.add(batch);
      if (records[0].tag === 'road') roads.push(batch);
    });
  }));
  const terrain = await makeTerrain(village.terrain);
  scene.add(terrain);
  scene.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0,-1,0);
  const roadY = (x,z) => {
    ray.set(new THREE.Vector3(x,10,z),down);
    return ray.intersectObjects(roads,false)[0]?.point.y;
  };
  const clear = (x,z,yaw) => {
    for (const u of [-1.9,0,1.9]) for (const v of [-3.5,0,3.5]) {
      const px = x + u*Math.cos(yaw) + v*Math.sin(yaw);
      const pz = z - u*Math.sin(yaw) + v*Math.cos(yaw);
      if (roadY(px,pz) === undefined || colliders.some(c =>
        px > c.x0-.15 && px < c.x1+.15 && pz > c.z0-.15 && pz < c.z1+.15)) return false;
    }
    return true;
  };
  // Street pieces preserve the author's placement. Find a full van-sized parking footprint on them.
  for (const house of village.houses) {
    const options = [];
    for (const road of village.records.filter(o => o.tag === 'road')) {
      const [x,,z] = road.position;
      const yaw = radians(road.rotation[1] + 90);
      const ax = Math.sin(yaw), az = Math.cos(yaw);
      const along = THREE.MathUtils.clamp((house.pos[0]-x)*ax+(house.pos[2]-z)*az,-3.8,3.8);
      const px=x+ax*along, pz=z+az*along;
      options.push({x:px,z:pz,yaw,d:Math.hypot(px-house.pos[0],pz-house.pos[2])});
    }
    options.sort((a,b)=>a.d-b.d);
    const spot=options.find(p=>clear(p.x,p.z,p.yaw));
    if (!spot) throw Error('No accessible parking at '+house.name);
    house.parking = { position: [spot.x, roadY(spot.x,spot.z)+.035, spot.z], rotation: [0,THREE.MathUtils.radToDeg(spot.yaw),0] };
  }
  ray.set(village.start.clone().setY(15),down);
  const spawnY=ray.intersectObjects(roads,false)[0]?.point.y;
  if (spawnY!==undefined) village.start.y=spawnY;
  return { scene, colliders, lamps, roads, terrain };
}
