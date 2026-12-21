// Character wrapper around the characters-psx models: normalisation, procedural bone posing, weapon holding.
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadGLB } from './assets.js';
import { buildChainsaw } from './chainsaw.js';

const ORDER = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _qi = new THREE.Quaternion();
const _v3 = new THREE.Vector3(), _m = new THREE.Matrix4();
const PALM = 0.04;   // grip point past the wrist joint, as a fraction of the actor's height
// when each attack lands (as in house.js startSwing) and how far the wrist straightens for it
const HIT = { stab: 0.45, thrust: 0.5, heavy: 0.66, sweep: 0.56, slash: 0.42, saw: 0.38, gun: 0.3, overhead: 0.58 };
const SNAP = { overhead: 0.3, heavy: 0.25, sweep: 0.2, slash: 0.3, saw: 0.45 };
const BLOODY = new THREE.Color(0.32, 0.015, 0.02);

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
  // A severed piece of a character: a second copy of the model where everything except `bone`'s
  // subtree is collapsed to nothing. Returned centred on the piece, ready to be thrown around.
  static async severed(modelName, height, bone) {
    const a = await Actor.create(modelName, height);
    const b = a.bones[bone], hips = a.bones.Hips;
    if (!b || !hips || b === hips) { a.dispose(); return null; }
    hips.scale.setScalar(0.001);
    let s = 1; for (let p = b.parent; p && p !== hips; p = p.parent) s *= p.scale.x;
    b.scale.setScalar(1000 / s);
    a.root.updateMatrixWorld(true);
    const pts = []; b.traverse(o => { if (o.isBone) pts.push(o.getWorldPosition(new THREE.Vector3())); });
    const center = pts.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const far = pts.reduce((acc, p) => Math.max(acc, p.distanceTo(center)), 0);
    a.inner.position.sub(center);
    const yaw = Math.random() * Math.PI * 2;
    const vertical = !/Arm|Hand|Shoulder/.test(bone); // T-pose: arms lie flat already, legs/head/torso stand up
    const rest = new THREE.Euler(vertical ? (bone.startsWith('Spine') || Math.random() < 0.5 ? -Math.PI / 2 : Math.PI / 2) : 0, yaw, 0, 'YXZ');
    const radius = bone === 'Head' ? 0.1 : bone.startsWith('Spine') ? 0.13 : Math.min(0.09, Math.max(0.05, far * 0.25));
    return { actor: a, root: a.root, radius, rest };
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
        // opts.k: 0..1 swing progress, opts.anim: stab|thrust|overhead|heavy|sweep|slash|saw|gun (falls back on opts.kind)
        const k = opts.k || 0, kind = opts.kind || 'blunt';
        const anim = opts.anim || (kind === 'gun' || kind === 'stab' || kind === 'saw' ? kind : 'overhead');
        if (anim === 'gun') {
          const kick = Math.max(0, 1 - Math.abs(k - 0.32) * 5);
          r.RightArm = rot(-1.45 - 0.5 * kick, 0, 0.1); r.LeftArm = rot(-1.35 - 0.4 * kick, 0, -0.45); r.LeftForeArm = rot(-0.4);
          r.Spine = rot(-0.25 * kick); r.Head = rot(-0.15 * kick);
        } else if (anim === 'stab') {
          const wind = k < 0.4 ? k / 0.4 : 1 - (k - 0.4) / 0.6;
          const thrust = k < 0.4 ? 0 : Math.sin((k - 0.4) / 0.6 * Math.PI);
          r.RightArm = rot(-0.4 - 1.0 * thrust + 0.4 * wind, 0, -0.1); r.RightForeArm = rot(-1.6 * wind - 0.2);
          r.Spine = rot(0.25 * thrust, -0.3 * wind + 0.25 * thrust);
          r.LeftArm = rot(-0.8 * thrust, 0, 0.2);
        } else if (anim === 'thrust') {
          // two-handed lunge: pull back, then drive the point forward with the whole body
          const wind = k < 0.45 ? k / 0.45 : Math.max(0, 1 - (k - 0.45) / 0.12);
          const lunge = k < 0.45 ? 0 : Math.sin(Math.min(1, (k - 0.45) / 0.55) * Math.PI);
          r.RightArm = rot(-1.0 - 0.45 * lunge + 0.35 * wind, -0.15, -0.1); r.RightForeArm = rot(-1.3 * wind - 0.15);
          r.LeftArm = rot(-1.25 - 0.3 * lunge, 0.35, -0.2); r.LeftForeArm = rot(-0.7 + 0.4 * lunge);
          r.Spine = rot(0.4 * lunge - 0.15 * wind, -0.45 * wind + 0.15 * lunge);
          r.LeftUpLeg = rot(-0.6 * lunge); r.LeftLeg = rot(0.5 * lunge); r.RightUpLeg = rot(0.45 * lunge);
          bodyZ = 0.3 * lunge - 0.08 * wind; bodyY = -0.06 * lunge;
          break;
        } else if (anim === 'sweep') {
          // wide horizontal swing, right to left, both hands on the haft
          const a = k < 0.5 ? -1.4 * (k / 0.5) : k < 0.68 ? -1.4 + 2.7 * ((k - 0.5) / 0.18) : 1.3 * (1 - (k - 0.68) / 0.32);
          r.RightArm = rot(-1.35, a, -0.1); r.RightForeArm = rot(-0.35);
          r.LeftArm = rot(-1.2, a * 0.85, 0.15); r.LeftForeArm = rot(-0.9);
          r.Spine = rot(0.15, a * 0.5); r.Spine1 = rot(0, a * 0.25); r.Head = rot(0, -a * 0.4);
          r.LeftUpLeg = rot(-0.35); r.RightUpLeg = rot(0.3); r.LeftLeg = rot(0.35);
          bodyY = -0.05 * Math.abs(a) / 1.4;
          break;
        } else if (anim === 'slash') {
          // fast diagonal cut from high right to low left
          const wind = k < 0.35 ? k / 0.35 : Math.max(0, 1 - (k - 0.35) / 0.14);
          const cut = k < 0.35 ? 0 : Math.min(1, (k - 0.35) / 0.14);
          r.RightArm = rot(-2.5 * wind - 1.1 * cut, -0.9 * wind + 0.95 * cut, -0.4 * wind); r.RightForeArm = rot(-0.6 * wind - 0.1);
          r.Spine = rot(-0.15 * wind + 0.35 * cut, -0.5 * wind + 0.5 * cut); r.Head = rot(0.15 * cut);
          r.LeftArm = rot(-0.3, 0, 0.45);
        } else if (anim === 'heavy') {
          // two-handed overhead: long, slow wind-up, then the whole body comes down with it
          const up = k < 0.6 ? Math.sin(k / 0.6 * Math.PI / 2) : Math.max(0, 1 - (k - 0.6) / 0.12);
          const down = k < 0.6 ? 0 : Math.min(1, (k - 0.6) / 0.12);
          r.RightArm = rot(-3.0 * up - 0.75 * down, 0.1, -0.1 * up); r.LeftArm = rot(-3.0 * up - 0.75 * down, -0.15, 0.1 * up);
          r.RightForeArm = rot(-0.55 * up - 0.1); r.LeftForeArm = rot(-0.55 * up - 0.3);
          r.Spine = rot(-0.4 * up + 0.75 * down); r.Spine1 = rot(0.2 * down); r.Head = rot(0.25 * down - 0.2 * up);
          r.LeftUpLeg = rot(-0.4, 0, 0.15); r.RightUpLeg = rot(0.25, 0, -0.15); r.LeftLeg = rot(0.4 + 0.3 * down); r.RightLeg = rot(0.3 * down);
          bodyY = -0.14 * down;
          break;
        } else if (anim === 'saw') {
          // arm forward, forearm working the blade back and forth
          const saw = Math.sin(t * 26);
          r.RightArm = rot(-1.2 + 0.15 * saw, 0.1 * saw, -0.1); r.RightForeArm = rot(-0.8 + 0.55 * saw);
          r.LeftArm = rot(-1.0, 0.4, -0.2); r.LeftForeArm = rot(-1.2);
          r.Spine = rot(0.35 + 0.05 * saw, 0.1 * saw); r.Head = rot(0.2);
        } else {
          // one-handed overhead chop / bludgeon
          const up = k < 0.45 ? k / 0.45 : Math.max(0, 1 - (k - 0.45) / 0.18);
          const down = k < 0.45 ? 0 : Math.min(1, (k - 0.45) / 0.18);
          r.RightArm = rot(-2.9 * up - 0.5 * down, 0, -0.15 * up); r.RightForeArm = rot(-0.7 * up - 0.1);
          r.Spine = rot(-0.25 * up + 0.45 * down, 0.35 * up - 0.2 * down);
          r.LeftArm = rot(-0.6 * down, 0, 0.3); r.Head = rot(0.2 * down);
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
    // phone: a number from 0 (arm down) to 1 (phone at the ear) raises it smoothly; true means fully raised
    const phone = opts.phone === true ? 1 : +opts.phone || 0;
    if (phone > 0) {
      const ease = phone * phone * (3 - 2 * phone);
      const blend = (name, target) => { r[name] = (r[name] || new THREE.Quaternion()).clone().slerp(target, ease); };
      blend('RightArm', rot(-1.2, 0.15, -0.3));
      blend('RightForeArm', rot(-2.1, 0, -0.2));
      blend('Head', rot(0.05, 0.12, -0.12));
    }
    if (opts.lookYaw) r.Head = (r.Head || new THREE.Quaternion()).premultiply(rot(0, opts.lookYaw));
    this.body.position.set(0, bodyY, bodyZ);
    this.body.rotation.set(bodyRX, 0, bodyRZ);
    this.applyPose(r);
    if (this.weapon) this.updateWeapon(state, opts);
    this.setPhone(phone > 0.15);
  }

  setPhone(visible) {
    if (visible && !this.phone) {
      // the screen glows so you can spot a caller in a dark room
      this.phone = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.025), new THREE.MeshStandardMaterial({ color: 0x20252d, emissive: 0x5a8cff, emissiveIntensity: 0.9 }));
      this.root.add(this.phone);
    }
    if (!this.phone) return;
    this.phone.visible = visible;
    if (visible) {
      this.phone.position.copy(this.root.worldToLocal(this.boneWorld('RightHand')));
      this.phone.position.y += 0.045;
      this.phone.rotation.set(0, 0, -0.18);
    }
  }

  // ---- weapons --------------------------------------------------------------
  async setWeapon(w) {
    this.dropWeapon();
    if (!w) return;
    const m = w.build === 'chainsaw' ? buildChainsaw() : (await loadGLB(`assets/weapons/${w.file}.glb`)).scene.clone(true);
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
    // own material copies so this weapon can get bloodier without staining the shop model
    m.traverse(o => {
      if (!o.isMesh) return;
      const own = (src) => { const c = src.clone(); c.onBeforeCompile = src.onBeforeCompile; c.customProgramCacheKey = src.customProgramCacheKey; c.userData.base = src.color.clone(); return c; };
      o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
    });
    this.root.add(holder);
    this.weapon = { obj: holder, def: w, blood: 0 };
  }
  // 0..1: how much of the weapon is caked in blood
  bloodyWeapon(amount) {
    if (!this.weapon) return;
    this.weapon.blood = Math.min(1, amount);
    const k = this.weapon.blood * 0.8;
    this.weapon.obj.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) if (m.userData.base) m.color.copy(m.userData.base).lerp(BLOODY, k);
    });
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
    let tilt = def.gun ? 0 : def.anim === 'thrust' ? 0.15 : def.kind === 'stab' ? 0.35 : def.anim === 'saw' ? 1.0 : 1.4;
    // the wrist snaps through the blow: around the hit the weapon swings out in line with the arm, head / blade
    // leading, instead of staying cocked at 80 degrees (which pointed it at the ceiling at the moment of impact)
    if (state === 'attack' && !def.gun && def.kind !== 'stab' && def.anim !== 'thrust') {
      const hk = HIT[def.anim] ?? 0.58, k = opts.k || 0;
      const f = k < hk - 0.22 ? 0 : k < hk ? (k - hk + 0.22) / 0.22 : k < hk + 0.12 ? 1 : Math.max(0, 1 - (k - hk - 0.12) / 0.25);
      tilt = THREE.MathUtils.lerp(tilt, SNAP[def.anim] ?? 0.35, f * f * (3 - 2 * f));
    }
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(this.body.quaternion);
    const axis = ldir.clone().applyAxisAngle(right, tilt).normalize();
    if (def.gun) axis.copy(ldir);
    // held in the palm, a little past the wrist joint
    this.weapon.obj.position.copy(lp).addScaledVector(ldir, this.height * PALM);
    // Twist: which way the head / blade faces. Every weapon model has its head in its local Y-Z plane, striking side
    // +Z (def.edge -1: -Z; def.face 'x': the flat of a shovel, +X). That side leads the swing: down and forward for
    // overhead blows and stabs, sideways for sweeps, both for a diagonal slash. Guns keep their grip pointing down.
    const up = _v3.set(0, 1, 0).applyQuaternion(this.body.quaternion);
    let want;
    if (def.gun) want = up.clone().negate();
    else if (state === 'attack' && def.anim === 'sweep') want = up.clone().cross(axis);
    else if (state === 'attack' && def.anim === 'slash') want = axis.clone().cross(right).add(up.clone().cross(axis));
    else want = axis.clone().cross(right);
    want.addScaledVector(axis, -want.dot(axis));
    if (want.lengthSq() < 1e-6) want.copy(right).cross(axis);
    want.normalize();
    // turn smoothly from one facing to the next (start of a sweep, back to idle), not in a single frame
    const w = this.weapon, now = performance.now(), dt = Math.min(0.1, (now - (w.t || now)) / 1000); w.t = now;
    if (!w.strike || dt === 0) w.strike = want.clone(); else w.strike.lerp(want, 1 - Math.exp(-dt * 18));
    const s = w.strike.clone().addScaledVector(axis, -w.strike.dot(axis)).normalize();
    const yl = axis, xl = new THREE.Vector3(), zl = new THREE.Vector3();
    if (def.gun || def.face === 'x') { xl.copy(s); zl.crossVectors(xl, yl); }
    else { zl.copy(s).multiplyScalar(def.edge || 1); xl.crossVectors(yl, zl); }
    this.weapon.obj.quaternion.setFromRotationMatrix(_m.makeBasis(xl, yl, zl));
  }
  weaponTip(out = new THREE.Vector3()) {
    if (!this.weapon) return this.boneWorld('RightHand', out);
    const w = this.weapon.def;
    return this.weapon.obj.localToWorld(out.set(0, w.len * (1 - w.grip) * 0.8, 0));
  }
  // the weapon's materials are this actor's own copies (see setWeapon), so free them with it
  dropWeapon() {
    if (!this.weapon) return;
    this.root.remove(this.weapon.obj);
    this.weapon.obj.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.userData.base) m.dispose(); });
    this.weapon = null;
  }
  dispose() {
    this.dropWeapon();
    if (this.phone) { this.phone.geometry.dispose(); this.phone.material.dispose(); }
    for (const m of this.ownMats || []) m.dispose();
    this.ownMats = null;
    this.root.removeFromParent();
    const skeletons = new Set();
    this.root.traverse(node => { if (node.isSkinnedMesh && node.skeleton) skeletons.add(node.skeleton); });
    for (const skeleton of skeletons) skeleton.dispose();
  }
}
