import * as THREE from 'three';
import { cloneScene, loadGLB, fetchJSON } from './assets.js';
import { NavGrid } from './nav.js';

const radians = THREE.MathUtils.degToRad;

// All addresses share the owner's saved House 1 build, in its authored metre scale.
export async function furnishHouse() {
  const [asset, plan] = await Promise.all([
    loadGLB('assets/world/house1-build.glb'), fetchJSON('data/house1-build.json'),
  ]);
  const root = cloneScene(asset.scene);
  const shell = root.getObjectByName('shell');
  const grid = new NavGrid(plan.grid, plan.floor);
  const meshes = [];
  root.updateMatrixWorld(true);
  root.traverseVisible(node => {
    if (!node.isMesh) return;
    if (/carpet|rug/i.test(node.name)) node.renderOrder = 1;
    meshes.push(node);
  });
  const points = plan.points.map(({ id, at: [x,z], yaw, act, lift = 0 }) => ({
    id, floor: 0, yaw: radians(yaw), act, bed: act === 'sleep', lift,
    p: act === 'stand' ? grid.nearestPoint(x,z) : new THREE.Vector3(x, plan.floor, z),
  }));
  const spots = {}, hotspots = [];
  for (const [id, entry] of Object.entries(plan.entries)) {
    const stand = grid.nearestPoint(...entry.inside);
    spots[id] = { floor: 0, p: stand, yaw: radians(entry.outward + 180) };
    hotspots.push({ id, floor: 0, stand, r: .9, label: entry.label + ' - leave',
      p: new THREE.Vector3(entry.at[0], plan.floor, entry.at[1]) });
  }
  for (const [id, model, label] of [['breaker','fuse','BREAKER PANEL - cut the power'], ['tree','tree','CHRISTMAS TREE - leave a lump of coal']]) {
    const object = root.getObjectByName(model);
    const p = object.getWorldPosition(new THREE.Vector3());
    const [x, z] = plan.interactionStands?.[id] || [p.x, p.z];
    const stand = grid.nearestPoint(x, z);
    spots[id] = stand;
    hotspots.push({ id, floor: 0, stand, p, r: id === 'breaker' ? .6 : .85, label });
  }
  return { root, shell, meshes, floor: plan.floor, grid, points, spots, hotspots, lights: plan.lights };
}

// Positions recorded by the interior bake are relative to Fieldwork's centred house footprint.
export function outsideEntry(address, entryId) {
  const [x,z] = address.plan.entries[entryId].outside;
  const point = new THREE.Vector3(x * address.scale[0], 0, z * address.scale[2]);
  point.applyAxisAngle(new THREE.Vector3(0,1,0), radians(address.yaw));
  return point.add(new THREE.Vector3(address.pos[0], 0, address.pos[2]));
}

