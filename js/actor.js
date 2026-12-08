// Character wrapper around the characters-psx models: normalisation, procedural bone posing, weapon holding.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadGLB } from './assets.js';

const ORDER = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _qi = new THREE.Quaternion();

function rot(x = 0, y = 0, z = 0) {
  const q = new THREE.Quaternion();
  if (y) q.multiply(_q.setFromAxisAngle(Y, y));
  if (x) q.multiply(_q.setFromAxisAngle(X, x));
  if (z) q.multiply(_q.setFromAxisAngle(Z, z));
  return q;
}

export class Actor {
  static async create(modelName, height = 1.75) {
    const g = await loadGLB(`assets/characters/${modelName}.glb`);
    return new Actor(g, height, modelName);
  }
  constructor(gltf, height, modelName) {
    this.modelName = modelName;
    this.root = new THREE.Group();    // world position + yaw (forward = +Z)
    this.body = new THREE.Group();    // tilts for lying / falling
    this.root.add(this.body);
    this.model = SkeletonUtils.clone(gltf.scene);
    this.inner = new THREE.Group(); this.inner.add(this.model); this.body.add(this.inner);
    this.bones = {}; this.boneList = [];
    this.model.traverse((o) => {
      if (o.isBone) { const k = o.name.replace(/^mixamorig:?/, ''); this.bones[k] = o; this.boneList.push(o); }
      if (o.isSkinnedMesh) { o.frustumCulled = false; this.mesh = o; }
    });
    this.rest = new Map(this.boneList.map(b => [b, b.quaternion.clone()]));
    this.normalize(height);
    this.computeArmBase();
    this.anim = { t: Math.random() * 10, phase: 0 };
    this.scaled = new Set();
  }
  normalize(height) {
    this.root.updateMatrixWorld(true);
    // facing: foot -> toe direction becomes +Z
    const foot = this.bones.LeftFoot, toe = this.bones.LeftToeBase || this.bones.LeftToe_End;
    if (foot && toe) {
      const a = foot.getWorldPosition(new THREE.Vector3()), b = toe.getWorldPosition(new THREE.Vector3());
      const d = b.sub(a); this.inner.rotation.y = -Math.atan2(d.x, d.z);
    }
    this.root.updateMatrixWorld(true);
    const box = this.bbox();
    const s = height / Math.max(0.01, box.max.y - box.min.y);
    this.inner.scale.setScalar(s);
    this.root.updateMatrixWorld(true);
    const b2 = this.bbox();
    const c = b2.getCenter(new THREE.Vector3());
    this.inner.position.set(-c.x, -b2.min.y, -c.z);
    this.root.updateMatrixWorld(true);
    this.height = height;
  }
  // The models rest in a T-pose. Every pose below is written for arms hanging at the sides,
  // so work out (per model) the rotation that drops each upper arm from its rest direction to hanging down.
  computeArmBase() {
    this.armBase = {};
    this.root.updateMatrixWorld(true);
    const bodyInv = this.body.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const [arm, fore, side] of [['LeftArm', 'LeftForeArm', 1], ['RightArm', 'RightForeArm', -1]]) {
      const a = this.bones[arm], f = this.bones[fore]; if (!a || !f) continue;
      const d = f.getWorldPosition(new THREE.Vector3()).sub(a.getWorldPosition(new THREE.Vector3())).applyQuaternion(bodyInv).normalize();
      const target = new THREE.Vector3(0.12 * side, -1, 0.04).normalize();
      this.armBase[arm] = new THREE.Quaternion().setFromUnitVectors(d, target);
    }
  }
  bbox() {
    // approximate from bone world positions (skinned bbox without per-vertex work)
    const box = new THREE.Box3();
    for (const b of this.boneList) box.expandByPoint(b.getWorldPosition(_v));
    // pad for skin thickness / head top
    box.min.y -= 0.0; return box;
  }
  boneWorld(name, out = new THREE.Vector3()) { const b = this.bones[name]; return b ? b.getWorldPosition(out) : this.root.getWorldPosition(out); }

  // rots: { boneName: Quaternion (expressed in actor body space) }
  applyPose(rots) {
    for (const b of this.boneList) b.quaternion.copy(this.rest.get(b));
    this.root.updateMatrixWorld(true);
    const ref = this.body.getWorldQuaternion(_q2);
    const refInv = _qi.copy(ref).invert();
    for (const key of ORDER) {
      let q = rots[key];
      const base = this.armBase?.[key];
      if (base) q = q ? q.clone().multiply(base) : base;   // drop the arm out of T-pose first, then pose it
      if (!q) continue;
      const bone = this.bones[key]; if (!bone) continue;
      const pq = bone.parent.getWorldQuaternion(_q3);
      // world delta = ref * q * ref^-1 ; local delta = pq^-1 * wd * pq
      const wd = new THREE.Quaternion().copy(ref).multiply(q).multiply(refInv);
      const ld = pq.clone().invert().multiply(wd).multiply(pq);
      bone.quaternion.premultiply(ld);
      bone.updateMatrixWorld(true);
    }
    for (const [b, s] of this.scaledBones || []) b.scale.setScalar(s);
  }
  hideBone(name) { // dismemberment: collapse the bone's skin
    const b = this.bones[name]; if (!b) return;
    this.scaledBones = this.scaledBones || new Map();
    this.scaledBones.set(b, 0.001);
  }

  // ---- procedural animation -------------------------------------------------
  // state: idle | walk | run | sit | sleep | cower | dead | attack | aim | stagger | punch | bath
  animate(dt, state, opts = {}) {
    const A = this.anim; A.t += dt;
    const t = A.t;
    const r = {};
    let bodyY = 0, bodyRX = 0, bodyZ = 0, bodyRZ = 0;
    const s = Math.sin, c = Math.cos;
    switch (state) {
      case 'walk': case 'run': {
        const run = state === 'run';
        A.phase += dt * (opts.speed || (run ? 3.6 : 2.0)) * (run ? 2.6 : 3.4);
        const p = A.phase, amp = run ? 0.75 : 0.45;
        r.LeftUpLeg = rot(-amp * s(p)); r.RightUpLeg = rot(amp * s(p));
        r.LeftLeg = rot(Math.max(0, -s(p + 1.2)) * (run ? 1.3 : 0.8) + 0.05);
        r.RightLeg = rot(Math.max(0, s(p + 1.2)) * (run ? 1.3 : 0.8) + 0.05);
        r.LeftArm = rot(amp * 0.8 * s(p), 0, 0.12); r.RightArm = rot(-amp * 0.8 * s(p), 0, -0.12);
        r.LeftForeArm = rot(run ? -1.2 : -0.25); r.RightForeArm = rot(run ? -1.2 : -0.25);
        r.Spine = rot(run ? 0.22 : 0.05, 0.08 * s(p));
        bodyY = Math.abs(s(p)) * (run ? 0.06 : 0.03);
        if (opts.weapon) { r.RightArm = rot(-0.35 + (run ? -0.3 : 0), 0, -0.1); r.RightForeArm = rot(-0.6); }
        break;
      }
      case 'sit': {
        r.LeftUpLeg = rot(-1.5, 0, 0.08); r.RightUpLeg = rot(-1.5, 0, -0.08);
        r.LeftLeg = rot(1.45); r.RightLeg = rot(1.45);
        r.LeftArm = rot(-0.3, 0, 0.15); r.RightArm = rot(-0.3, 0, -0.15); r.LeftForeArm = rot(-0.6); r.RightForeArm = rot(-0.6);
        r.Spine = rot(-0.12 + 0.02 * s(t * 1.3)); r.Head = rot(0.05 * s(t * 0.4), 0.15 * s(t * 0.21));
        bodyY = -0.5;
        break;
      }
      case 'sleep': case 'bath': {
        bodyRX = -Math.PI / 2; bodyY = opts.lift || 0.5; bodyZ = this.height * 0.5;
        r.LeftArm = rot(0, 0, 0.25); r.RightArm = rot(0, 0, -0.25);
        r.Spine = rot(0.02 * s(t * 0.9));
        r.Head = rot(0, 0.3);
        if (state === 'bath') { r.LeftUpLeg = rot(-0.6); r.RightUpLeg = rot(-0.6); r.LeftLeg = rot(0.9); r.RightLeg = rot(0.9); }
        break;
      }
      case 'cower': {
        r.LeftUpLeg = rot(-1.7, 0, 0.2); r.RightUpLeg = rot(-1.7, 0, -0.2); r.LeftLeg = rot(2.3); r.RightLeg = rot(2.3);
        r.Spine = rot(0.7 + 0.05 * s(t * 18)); r.Spine1 = rot(0.2);
        r.LeftArm = rot(-2.2, 0, 0.5); r.RightArm = rot(-2.2, 0, -0.5); r.LeftForeArm = rot(-1.8); r.RightForeArm = rot(-1.8);
        r.Head = rot(0.5);
        bodyY = -0.62;
        break;
      }
      case 'stagger': {
        r.Spine = rot(-0.35); r.Head = rot(-0.4, 0.3 * s(t * 20));
        r.LeftArm = rot(-0.9, 0, 0.6); r.RightArm = rot(-0.9, 0, -0.6); r.LeftForeArm = rot(-1.0); r.RightForeArm = rot(-1.0);
        r.LeftLeg = rot(0.3); r.RightUpLeg = rot(0.3);
        break;
      }
      case 'dead': {
        const k = Math.min(1, (opts.deadT || 0) / 0.45);
        const ease = k * k;
        const back = opts.faceDown ? 1 : -1;
        bodyRX = back * Math.PI / 2 * ease; bodyY = 0.1 * ease;
        bodyRZ = (opts.twist || 0) * ease;
        r.LeftArm = rot(-0.3 * ease, 0, (0.4 + (opts.splay || 1)) * ease); r.RightArm = rot(-0.2 * ease, 0, -(0.6 + (opts.splay || 1)) * ease);
        r.LeftForeArm = rot(-0.6 * ease); r.RightForeArm = rot(-0.2 * ease);
        r.LeftUpLeg = rot(-0.2 * ease, 0, 0.25 * ease); r.RightUpLeg = rot(0.1 * ease, 0, -0.35 * ease);
        r.LeftLeg = rot(0.5 * ease);
        r.Head = rot(0.3 * ease, 0.9 * ease * (opts.splay > 1 ? -1 : 1));
        break;
      }
      case 'attack': {
        // opts.k: 0..1 swing progress, opts.kind: stab|blunt|chop|slash|saw|gun
        const k = opts.k || 0, kind = opts.kind || 'blunt';
        if (kind === 'gun') {
          r.RightArm = rot(-1.45, 0, 0.1); r.LeftArm = rot(-1.35, 0, -0.45); r.LeftForeArm = rot(-0.4);
          r.Spine = rot(-0.15 * Math.max(0, 1 - Math.abs(k - 0.5) * 6));
        } else if (kind === 'stab') {
          const wind = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6;
          const thrust = k < 0.4 ? 0 : Math.sin((k - 0.4) / 0.6 * Math.PI);
          r.RightArm = rot(-0.4 - 1.0 * thrust + 0.4 * wind, 0, -0.1); r.RightForeArm = rot(-1.6 * wind - 0.2);
          r.Spine = rot(0.25 * thrust, -0.3 * wind + 0.25 * thrust);
          r.LeftArm = rot(-0.8 * thrust, 0, 0.2);
        } else {
          // overhead chop / blunt / slash
          const up = k < 0.45 ? k / 0.45 : Math.max(0, 1 - (k - 0.45) / 0.18);
          const down = k < 0.45 ? 0 : Math.min(1, (k - 0.45) / 0.18);
          r.RightArm = rot(-2.9 * up - 0.5 * down, 0, -0.15 * up); r.RightForeArm = rot(-0.7 * up - 0.1);
          r.Spine = rot(-0.25 * up + 0.45 * down, 0.35 * up - 0.2 * down);
          r.LeftArm = rot(-0.6 * down, 0, 0.3); r.Head = rot(0.2 * down);
          if (kind === 'saw') r.RightForeArm = rot(-1.0 + 0.5 * Math.sin(t * 30));
        }
        r.LeftUpLeg = rot(-0.25); r.RightUpLeg = rot(0.2); r.LeftLeg = rot(0.3);
        break;
      }
      case 'aim': {
        r.RightArm = rot(-1.5, 0, 0.05); r.LeftArm = rot(-1.45, 0, -0.5); r.LeftForeArm = rot(-0.35);
        r.Spine = rot(0, 0.05 * s(t * 2));
        if (opts.recoil) r.RightForeArm = rot(-0.5 * opts.recoil);
        break;
      }
      case 'punch': {
        const k = opts.k || 0; const hit = Math.sin(Math.min(1, k) * Math.PI);
        r.RightArm = rot(-1.4 * hit, 0, -0.1); r.RightForeArm = rot(-1.5 * (1 - hit)); r.LeftArm = rot(-1.0, 0, 0.3); r.LeftForeArm = rot(-2.0);
        r.Spine = rot(0.2 * hit, 0.4 * hit);
        break;
      }
      default: { // idle
        r.Spine = rot(0.025 * s(t * 1.6)); r.Head = rot(0.04 * s(t * 0.5), 0.2 * s(t * 0.23));
        r.LeftArm = rot(0.03 * s(t * 1.6), 0, 0.12); r.RightArm = rot(0.03 * s(t * 1.6), 0, -0.12);
        r.LeftForeArm = rot(-0.15); r.RightForeArm = rot(-0.15);
        if (opts.weapon) { r.RightArm = rot(-0.3, 0, -0.1); r.RightForeArm = rot(-0.7); }
        if (opts.menace) { r.Spine = rot(0.25 + 0.04 * s(t * 1.2)); r.Neck = rot(0.2); r.Head = rot(-0.1, 0.25 * s(t * 0.4)); }
      }
    }
    if (opts.lookYaw) r.Head = (r.Head || new THREE.Quaternion()).premultiply(rot(0, opts.lookYaw));
    this.body.position.set(0, bodyY, bodyZ);
    this.body.rotation.set(bodyRX, 0, bodyRZ);
    this.applyPose(r);
    if (this.weapon) this.updateWeapon(state, opts);
  }

  // ---- weapons --------------------------------------------------------------
  async setWeapon(w) {
    if (this.weapon) { this.root.remove(this.weapon.obj); this.weapon = null; }
    if (!w) return;
    const g = await loadGLB(`assets/weapons/${w.file}.glb`);
    const m = g.scene.clone(true);
    const box = new THREE.Box3().setFromObject(m);
    const size = box.getSize(new THREE.Vector3());
    const holder = new THREE.Group(), pivot = new THREE.Group();
    holder.add(pivot); pivot.add(m);
    if (w.gun) {
      // guns are modelled along X: point barrel along +Y of the holder
      const s = w.len / size.x; m.scale.setScalar(s);
      m.rotation.z = Math.PI / 2;
      m.position.set(0, -box.min.x * s - w.len * w.grip, 0);
      m.position.x = -(box.min.y + size.y / 2) * s;
    } else {
      const s = w.len / size.y; m.scale.setScalar(s);
      m.position.set(-(box.min.x + size.x / 2) * s, -box.min.y * s - w.len * w.grip, -(box.min.z + size.z / 2) * s);
    }
    this.root.add(holder);
    this.weapon = { obj: holder, def: w };
  }
  updateWeapon(state, opts) {
    const hand = this.bones.RightHand, fore = this.bones.RightForeArm; if (!hand || !fore) return;
    this.root.updateMatrixWorld(true);
    const hp = hand.getWorldPosition(_v), fp = fore.getWorldPosition(_v2);
    const dir = hp.clone().sub(fp).normalize();
    // into root space
    const inv = this.root.matrixWorld.clone().invert();
    const lp = hp.clone().applyMatrix4(inv);
    const rq = this.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    const ldir = dir.applyQuaternion(rq);
    // weapon axis = forearm direction tilted forward 80deg around body right axis (stab/gun: straight)
    const def = this.weapon.def;
    const tilt = def.gun ? 0 : def.kind === 'stab' ? 0.35 : 1.4;
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(this.body.quaternion);
    const axis = ldir.clone().applyAxisAngle(right, tilt).normalize();
    if (def.gun) axis.copy(ldir);
    this.weapon.obj.position.copy(lp);
    this.weapon.obj.quaternion.setFromUnitVectors(Y, axis);
  }
  weaponTip(out = new THREE.Vector3()) {
    if (!this.weapon) return this.boneWorld('RightHand', out);
    const w = this.weapon.def;
    return this.weapon.obj.localToWorld(out.set(0, w.len * (1 - w.grip) * 0.8, 0));
  }
  dispose() {
    this.root.removeFromParent();
    const skeletons = new Set();
    this.root.traverse(node => { if (node.isSkinnedMesh && node.skeleton) skeletons.add(node.skeleton); });
    for (const skeleton of skeletons) skeleton.dispose();
  }
}
