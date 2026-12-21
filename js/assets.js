// Loads the downloaded (CC0) GLB assets and converts their materials to PSX-style Lambert materials.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { psxify } from './psx.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const loader = new GLTFLoader();
const cache = new Map();
const transient = new Set();
export async function releaseCharacterCache(keepModel) {
  const entries = [...transient];
  transient.clear();
  for (const url of entries) {
    if (url === `assets/characters/${keepModel}.glb`) { transient.add(url); continue; }
    const pending = cache.get(url);
    cache.delete(url);
    if (!pending) continue;
    try {
      const gltf = await pending;
      const geometries = new Set(), materials = new Set(), textures = new Set();
      gltf.scene.traverse(o => {
        if (o.geometry) geometries.add(o.geometry);
        if (o.material) for (const m of [].concat(o.material)) materials.add(m);
      });
      for (const m of materials) { for (const v of Object.values(m)) if (v?.isTexture) textures.add(v); m.dispose(); }
      for (const g of geometries) g.dispose();
      for (const t of textures) t.dispose();
    } catch (e) { console.warn('Asset cleanup', e); }
  }
}
const texLoader = new THREE.TextureLoader();

const SNOWY = /grass|hedge|bush|soil|lawn|plants/i;

export function crunchTexture(t) {
  if (!t) return t;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 1;
  t.needsUpdate = true;
  return t;
}

export function convertMaterial(m, meshName = '') {
  if (m.userData.converted) return m;
  // a few exports (the sawed-off) are alpha-masked by a flat alpha of 0 with no texture: every pixel would be cut away
  if (m.alphaTest > 0 && !m.map && m.opacity <= m.alphaTest) { m.opacity = 1; m.alphaTest = 0; m.transparent = false; }
  const snow = SNOWY.test(m.name) || SNOWY.test(meshName) || (m.map && SNOWY.test(m.map.name || ''));
  const n = new THREE.MeshLambertMaterial({
    name: m.name,
    map: crunchTexture(m.map) || null,
    color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
    transparent: m.transparent,
    opacity: m.opacity,
    alphaTest: m.alphaTest || (m.transparent && m.map ? 0.4 : 0),
    side: m.side,
    emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0, 0, 0),
    emissiveMap: crunchTexture(m.emissiveMap) || null,
    vertexColors: m.vertexColors,
    polygonOffset: /carpet|rug/i.test(meshName),
    polygonOffsetFactor: /carpet|rug/i.test(meshName) ? -2 : 0,
    polygonOffsetUnits: /carpet|rug/i.test(meshName) ? -4 : 0,
  });
  if (n.alphaTest > 0) n.transparent = false;
  n.userData.converted = true;
  return psxify(n, { snow, stable: /wall|floor|road|terrain|carpet|rug/i.test(meshName) });
}

export function prepareScene(root) {
  const done = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const conv = (m) => {
      const key = m.uuid + (SNOWY.test(o.name) ? 's' : '') + (/carpet|rug/i.test(o.name) ? '-rug' : '');
      if (!done.has(key)) done.set(key, convertMaterial(m, o.name));
      return done.get(key);
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    o.castShadow = o.receiveShadow = false;
  });
  return root;
}

export function loadGLB(url, onProgress) {
  if (url.startsWith('assets/characters/')) transient.add(url);
  if (!cache.has(url)) {
    cache.set(url, new Promise((res, rej) => loader.load(url, (g) => { prepareScene(g.scene); res(g); }, onProgress, rej)));
  }
  const pending = cache.get(url);
  pending.catch(() => { if (cache.get(url) === pending) cache.delete(url); });
  return pending;
}

export function loadTexture(url) {
  if (!cache.has(url)) cache.set(url, texLoader.loadAsync(url).then(t => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; return crunchTexture(t); }));
  const pending = cache.get(url);
  pending.catch(() => { if (cache.get(url) === pending) cache.delete(url); });
  return pending;
}

// Free the graphics memory a scene's meshes and textures take, keeping everything needed to draw it again.
// three.js uploads them again the next time the scene is drawn. Used for the scene you are not in (the county
// while you are inside a house, the house once you leave it), so phones never hold both at once.
export function freeGPU(root) {
  if (!root) return;
  const geometries = new Set(), textures = new Set();
  root.traverse(o => {
    if (o.geometry) geometries.add(o.geometry);
    for (const m of o.material ? [].concat(o.material) : []) for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
  });
  for (const g of geometries) g.dispose();
  for (const t of textures) t.dispose();
}

export function cloneScene(obj) { return SkeletonUtils.clone(obj); }

export async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

export const rand = (a, b) => a + Math.random() * (b - a);
export const randi = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function angleLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * t; }

