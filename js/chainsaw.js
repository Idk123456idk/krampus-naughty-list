// The chainsaw: a weapon built from boxes (there is no model for it) and the cut it is for, a body split
// down the middle into a left and a right half.
import * as THREE from 'three';
import { Actor } from './actor.js';
import { psxify } from './psx.js';

// ---- the saw itself, modelled along +Y (bar pointing up) like the weapon models ------------------------
let template = null;
export function buildChainsaw() {
  if (!template) {
    const mat = (color) => psxify(new THREE.MeshLambertMaterial({ color }));
    const orange = mat(0xd4521c), dark = mat(0x1d1d1f), steel = mat(0x9fa1a8), chain = mat(0x3a3a3e);
    const g = new THREE.Group();
    const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
    // rear handle loop (where the right hand holds it)
    box(0.04, 0.2, 0.04, dark, 0, 0.1, -0.05); box(0.04, 0.04, 0.12, dark, 0, 0.0, 0.0); box(0.04, 0.04, 0.12, dark, 0, 0.2, 0.0);
    // engine block, recoil starter, top handle bar
    box(0.15, 0.26, 0.22, orange, 0, 0.32, 0.04);
    box(0.17, 0.1, 0.12, dark, 0, 0.3, 0.1);
    box(0.03, 0.03, 0.26, dark, 0.0, 0.48, 0.04);
    box(0.03, 0.1, 0.03, dark, 0.0, 0.43, -0.08); box(0.03, 0.1, 0.03, dark, 0.0, 0.43, 0.16);
    // guide bar with the chain around it, rounded nose, teeth down both edges
    box(0.022, 0.62, 0.08, steel, 0, 0.75, 0.04);
    box(0.03, 0.64, 0.096, chain, 0, 0.75, 0.04).scale.set(1, 1, 1);
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.03, 10), chain);
    nose.rotation.z = Math.PI / 2; nose.position.set(0, 1.06, 0.04); g.add(nose);
    for (let i = 0; i < 12; i++) {
      const y = 0.48 + i * 0.05;
      box(0.032, 0.02, 0.018, steel, 0, y, 0.04 + 0.056);
      box(0.032, 0.02, 0.018, steel, 0, y + 0.025, 0.04 - 0.056);
    }
    template = g;
  }
  return template.clone(true);
}

// ---- the vertical cut -------------------------------------------------------------------------------
// Every vertex of a skinned mesh has a bind-pose position (bindMatrix * position): left or right of the plane
// through the hips that separates the shoulders. One copy of the body keeps one side, a second copy the other;
// the inside of what is left (back faces) shows as raw red meat.
const MEAT = 'vec4(0.42, 0.03, 0.035, 1.0)';
function plane(mesh) {
  const sk = mesh.skeleton;
  const at = (re) => {
    const i = sk.bones.findIndex(b => re.test(b.name));
    return i < 0 ? null : new THREE.Vector3().applyMatrix4(sk.boneInverses[i].clone().invert());
  };
  const l = at(/LeftArm$/), r = at(/RightArm$/), hips = at(/Hips$/);
  if (!l || !r || !hips) return null;
  const axis = l.sub(r).normalize();
  return new THREE.Vector4(axis.x, axis.y, axis.z, axis.dot(hips));
}
function halfMaterial(src, split, side) {
  const m = src.clone();
  const before = src.onBeforeCompile, key = src.customProgramCacheKey?.() || '';
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (sh, r) => {
    before?.call(src, sh, r);
    sh.uniforms.uSplit = { value: split }; sh.uniforms.uSide = { value: side };
    sh.vertexShader = 'uniform vec4 uSplit;\nvarying float vSplit;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_SKINNING
        vSplit = dot((bindMatrix * vec4(position, 1.0)).xyz, uSplit.xyz) - uSplit.w;
      #else
        vSplit = 1.0;
      #endif`);
    sh.fragmentShader = 'uniform float uSide;\nvarying float vSplit;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (vSplit * uSide < 0.0) discard;
      if (!gl_FrontFacing) { gl_FragColor = ${MEAT}; return; }`);
  };
  m.customProgramCacheKey = () => key + '-half';
  return m;
}
// Keep one side (+1 left, -1 right) of an actor. Its materials become its own, freed with it.
export function keepHalf(actor, side) {
  actor.ownMats ||= [];
  actor.model.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const split = plane(o); if (!split) return;
    const swap = (src) => { const m = halfMaterial(src, split, side); actor.ownMats.push(m); return m; };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
}
// The other half: a second copy of the body in exactly the same pose. Resolves to null if it can't be made.
export async function otherHalf(actor, lost = []) {
  const b = await Actor.create(actor.modelName, actor.height);
  b.root.position.copy(actor.root.position); b.root.quaternion.copy(actor.root.quaternion);
  b.body.position.copy(actor.body.position); b.body.quaternion.copy(actor.body.quaternion);
  for (const [name, bone] of Object.entries(actor.bones)) {
    const o = b.bones[name]; if (!o) continue;
    o.position.copy(bone.position); o.quaternion.copy(bone.quaternion); o.scale.copy(bone.scale);
  }
  for (const name of lost) b.hideBone(name);
  b.root.updateMatrixWorld(true);
  keepHalf(b, -1);
  return b;
}
// which way the left half falls (world space): from the right shoulder to the left one
export function sideAxis(actor) {
  const l = actor.boneWorld('LeftArm'), r = actor.boneWorld('RightArm');
  const d = l.sub(r); d.y = 0;
  return d.lengthSq() > 1e-6 ? d.normalize() : new THREE.Vector3(1, 0, 0);
}
