import * as THREE from 'three';
import { cloneScene, loadGLB } from './assets.js';
import { NavGrid } from './nav.js';

const WORLD = 'assets/world/frostmill/';
const radians = THREE.MathUtils.degToRad;

function furnishedGrid(grid, floor, items, scaleX, scaleZ) {
  const x0 = grid.x0 * scaleX, y0 = grid.y0 * scaleZ;
  const stepX = grid.step * scaleX, stepZ = grid.step * scaleZ;
  const walkOver = new Set(['rug', 'round-rug', 'tv', 'fuse']);
  const boxes = items.filter(item => !walkOver.has(item.name))
    .map(item => new THREE.Box3().setFromObject(item, true).expandByScalar(.18));
  const rows = grid.rows.map((row, j) => {
    const z = -(y0 + (j + .5) * stepZ);
    return Array.from(row, (cell, i) => {
      if (cell === '0') return cell;
      const x = x0 + (i + .5) * stepX;
      return boxes.some(b => x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z) ? '0' : '1';
    }).join('');
  });
  return new NavGrid({ ...grid, x0, y0, stepX, stepZ, rows }, floor);
}

export async function furnishHouse(address) {
  const plan = address.plan;
  const root = new THREE.Group();
  const shell = cloneScene((await loadGLB(WORLD + address.shell)).scene);
  // All five shells have their finished floor at local y = 1.
  const [exteriorX, floor, exteriorZ] = address.scale;
  const scaleX = exteriorX * 1.5, scaleZ = exteriorZ * 1.5;
  shell.scale.set(scaleX, floor, scaleZ);
  shell.traverse(node => {
    const door = node.name.match(/_(door\d+|door_closet\d+|closet_door\d+)$/i);
    if (door && !plan.exteriorDoors.includes(door[1])) node.visible = false;
  });
  root.add(shell);
  const furniture = await Promise.all(plan.furniture.map(async ([name, x, z, yaw, scale, lift]) => {
    const url = name === 'tree' ? 'assets/xmas/xmastree.glb' : WORLD + 'interiors/' + name + '.glb';
    const model = cloneScene((await loadGLB(url)).scene);
    const box = new THREE.Box3().setFromObject(model, true);
    const centre = box.getCenter(new THREE.Vector3());
    model.position.set(-centre.x, -box.min.y, -centre.z);
    const item = new THREE.Group();
    item.add(model);
    item.name = name;
    item.position.set(x * scaleX, floor + lift, z * scaleZ);
    item.rotation.y = radians(yaw);
    item.scale.setScalar(scale);
    return item;
  }));
  root.add(...furniture);
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverseVisible(node => { if (node.isMesh) meshes.push(node); });
  const grid = furnishedGrid(plan.grid, floor, furniture, scaleX, scaleZ);
  const points = plan.points.map(({ id, at: [x,z], yaw, act }) => ({
    id, floor: 0, yaw: radians(yaw), act, bed: act === 'sleep', lift: act === 'sleep' ? .49 : 0,
    p: act === 'stand' ? grid.nearestPoint(x * scaleX, z * scaleZ) : new THREE.Vector3(x * scaleX, floor, z * scaleZ),
  }));
  const spots = {}, hotspots = [];
  for (const [id, entry] of Object.entries(plan.entries)) {
    const stand = grid.nearestPoint(entry.inside[0] * scaleX, entry.inside[1] * scaleZ);
    spots[id] = { floor: 0, p: stand, yaw: radians(entry.outward + 180) };
    hotspots.push({ id, floor: 0, stand, r: .7 * Math.max(scaleX, scaleZ), label: entry.label + ' - leave',
      p: new THREE.Vector3(entry.at[0] * scaleX, floor, entry.at[1] * scaleZ) });
  }
  for (const [id, model, label] of [['breaker','fuse','BREAKER PANEL - cut the power'], ['tree','tree','CHRISTMAS TREE - leave a lump of coal']]) {
    const p = root.getObjectByName(model).position.clone();
    const stand = grid.nearestPoint(p.x, p.z);
    spots[id] = stand;
    hotspots.push({ id, floor: 0, stand, p, r: id === 'breaker' ? .48 : .76, label });
  }
  return { root, shell, meshes, floor, grid, points, spots, hotspots };
}

// Positions recorded by the interior bake are relative to Fieldwork's centred house footprint.
export function outsideEntry(address, entryId) {
  const [x,z] = address.plan.entries[entryId].outside;
  const point = new THREE.Vector3(x * address.scale[0], 0, z * address.scale[2]);
  point.applyAxisAngle(new THREE.Vector3(0,1,0), radians(address.yaw));
  return point.add(new THREE.Vector3(address.pos[0], 0, address.pos[2]));
}
