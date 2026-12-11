// Verlet ragdolls for the characters. One particle per joint, held together by distance constraints, colliding with
// the house (walls, floor, furniture) through the gore SurfaceMap. Every step the particles are turned back into bone
// rotations, so the skinned model, blood sprays and dismemberment keep following the body.
import * as THREE from 'three';

const STEP = 1 / 60, GRAVITY = 9.8, ITERATIONS = 8, DAMP = 0.985;
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3(), _n = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _hit = {}, _hit2 = {};

// joint -> [bone it sits on, collision radius, inverse mass]
const JOINTS = {
  H: ['Hips', .14, .5], C: ['Spine2', .14, .5], N: ['Neck', .08, .8], Hd: ['Head', .09, .8], Top: ['Head', .11, .8],
  LA: ['LeftArm', .07, .8], LF: ['LeftForeArm', .055, 1], LH: ['LeftHand', .05, 1],
  RA: ['RightArm', .07, .8], RF: ['RightForeArm', .055, 1], RH: ['RightHand', .05, 1],
  LU: ['LeftUpLeg', .09, .6], LL: ['LeftLeg', .065, 1], LT: ['LeftFoot', .06, 1],
  RU: ['RightUpLeg', .09, .6], RL: ['RightLeg', .065, 1], RT: ['RightFoot', .06, 1],
};
// [a, b, stiffness]: the chest and pelvis are near-rigid blocks, the waist and neck bend.
const LINKS = [
  ['C', 'N', 1], ['C', 'LA', 1], ['C', 'RA', 1], ['N', 'LA', 1], ['N', 'RA', 1], ['LA', 'RA', 1],
  ['H', 'LU', 1], ['H', 'RU', 1], ['LU', 'RU', 1],
  ['H', 'C', 1], ['C', 'LU', .5], ['C', 'RU', .5], ['H', 'LA', .3], ['H', 'RA', .3], ['H', 'N', .4],
  ['N', 'Hd', 1], ['Hd', 'Top', 1], ['C', 'Hd', .45], ['N', 'Top', .6],
  ['LA', 'LF', 1], ['LF', 'LH', 1], ['RA', 'RF', 1], ['RF', 'RH', 1],
  ['LU', 'LL', 1], ['LL', 'LT', 1], ['RU', 'RL', 1], ['RL', 'RT', 1],
];
// Elbows, knees and the neck can't fold flat: keep these pairs at least this fraction of their starting distance.
const MINS = [['LA', 'LH', .5], ['RA', 'RH', .5], ['LU', 'LT', .55], ['RU', 'RT', .55], ['C', 'Top', .75], ['H', 'LF', .35], ['H', 'RF', .35]];
// Bones aimed down a joint-to-joint segment, in parent-first order: [bone, from, to, parent frame]
const SEGMENTS = [
  ['Neck', 'N', 'Hd', 'upper'], ['Head', 'Hd', 'Top', 'Neck'],
  ['LeftArm', 'LA', 'LF', 'upper'], ['LeftForeArm', 'LF', 'LH', 'LeftArm'],
  ['RightArm', 'RA', 'RF', 'upper'], ['RightForeArm', 'RF', 'RH', 'RightArm'],
  ['LeftUpLeg', 'LU', 'LL', 'lower'], ['LeftLeg', 'LL', 'LT', 'LeftUpLeg'],
  ['RightUpLeg', 'RU', 'RL', 'lower'], ['RightLeg', 'RL', 'RT', 'RightUpLeg'],
];

export class Ragdoll {
  // Throws if the model lacks a joint: callers keep the canned death animation then.
  constructor(actor, { map = null, floorY = 0, onImpact = null } = {}) {
    this.actor = actor; this.map = map; this.floorY = floorY; this.onImpact = onImpact;
    actor.root.updateMatrixWorld(true);
    this.p = {};
    for (const [key, [name, r, w]] of Object.entries(JOINTS)) {
      const bone = actor.bones[name];
      if (!bone) throw Error('ragdoll: missing bone ' + name);
      const pos = bone.getWorldPosition(new THREE.Vector3());
      this.p[key] = { key, bone, pos, old: pos.clone(), prev: pos.clone(), r, w, lost: false };
    }
    // the head particle sits at the skull's base: put a second one at its crown
    const up = _a.subVectors(this.p.Hd.pos, this.p.N.pos).normalize();
    this.p.Top.pos.addScaledVector(up, actor.height * 0.12); this.p.Top.old.copy(this.p.Top.pos);
    const dist = (a, b) => this.p[a].pos.distanceTo(this.p[b].pos);
    this.links = LINKS.map(([a, b, s]) => ({ a: this.p[a], b: this.p[b], d: dist(a, b), s }));
    this.mins = MINS.map(([a, b, f]) => ({ a: this.p[a], b: this.p[b], d: dist(a, b) * f }));
    this.q0 = {};
    for (const name of ['Hips', 'Spine', 'Spine1', 'Spine2', ...SEGMENTS.map(s => s[0])]) {
      const bone = actor.bones[name]; if (bone) this.q0[name] = bone.getWorldQuaternion(new THREE.Quaternion());
    }
    this.f0 = { lower: this.frame('LU', 'RU', 'H', 'C').invert(), upper: this.frame('LA', 'RA', 'C', 'N').invert() };
    this.d0 = {};
    for (const [name, a, b] of SEGMENTS) this.d0[name] = new THREE.Vector3().subVectors(this.p[b].pos, this.p[a].pos).normalize();
    this.acc = 0; this.age = 0; this.still = 0; this.asleep = false; this.impactT = 0; this.lostBones = new Set();
  }
  get hips() { return this.p.H.pos; }
  frame(l, r, bottom, top) {
    const s = _a.subVectors(this.p[r].pos, this.p[l].pos).normalize();
    const u = _b.subVectors(this.p[top].pos, this.p[bottom].pos);
    u.addScaledVector(s, -u.dot(s)).normalize();
    const f = _v.crossVectors(s, u);
    return new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(s, u, f));
  }

  // Shove the body: every joint near `point` gets `speed` (m/s) along `dir`.
  impulse(point, dir, speed, radius = 0.7) {
    for (const p of Object.values(this.p)) {
      const k = Math.max(0, 1 - p.pos.distanceTo(point) / radius);
      if (k > 0) p.old.addScaledVector(dir, -speed * k * STEP);
    }
    this.wake();
  }
  push(dir, speed) { for (const p of Object.values(this.p)) p.old.addScaledVector(dir, -speed * STEP); this.wake(); }
  wake() { this.asleep = false; this.still = 0; this.age = Math.min(this.age, 3.5); }
  // A bone was cut off: what hung from it is now a ghost that trails along without weight.
  lose(name) {
    const cut = this.actor.bones[name];
    if (!cut || this.lostBones.has(name)) return;
    this.lostBones.add(name);
    for (const p of Object.values(this.p)) if (p.bone === cut || cut.getObjectById(p.bone.id)) { p.lost = true; p.w = 30; }
    this.wake();
  }

  // Hold one joint where a hand puts it (the AR mode): the rest of the body hangs and swings from it.
  pin(key, target) {
    const p = this.p[key]; if (!p) return;
    if (this.pinned && this.pinned.p !== p) this.unpin();
    if (!this.pinned) this.pinned = { p, w: p.w, target: new THREE.Vector3() };
    this.pinned.target.copy(target);
    p.w = 0;   // the hand is stronger than the body: constraints never pull the held joint
    this.wake();
  }
  movePin(target) { if (this.pinned) { this.pinned.target.copy(target); this.wake(); } }
  // Let go. vel (m/s): the hand's speed at that moment, so a quick flick throws the body.
  unpin(vel = null) {
    const pin = this.pinned; if (!pin) return;
    pin.p.w = pin.w; this.pinned = null;
    if (vel) for (const p of Object.values(this.p)) p.old.copy(p.pos).addScaledVector(vel, -STEP);
    this.wake();
  }

  update(dt) {
    if (this.pinned) { this.age = 0; this.asleep = false; }
    if (this.asleep) return;
    this.impactT -= dt;
    this.acc = Math.min(this.acc + dt, STEP * 4);
    while (this.acc >= STEP) { this.acc -= STEP; this.step(); }
    this.pose();
  }
  step() {
    const ps = Object.values(this.p);
    let motion = 0;
    const held = this.pinned?.p;
    for (const p of ps) {
      if (p === held) { p.old.copy(p.pos); p.pos.copy(this.pinned.target); p.prev.copy(p.pos); continue; }
      const vx = (p.pos.x - p.old.x) * DAMP, vy = (p.pos.y - p.old.y) * DAMP, vz = (p.pos.z - p.old.z) * DAMP;
      p.old.copy(p.pos); p.prev.copy(p.pos);
      p.pos.x += vx; p.pos.y += vy - GRAVITY * STEP * STEP; p.pos.z += vz;
      this.collide(p);
      p.prev.copy(p.pos);
    }
    for (let it = 0; it < ITERATIONS; it++) {
      for (const l of this.links) this.solve(l.a, l.b, l.d, l.s, false);
      for (const l of this.mins) this.solve(l.a, l.b, l.d, 1, true);
    }
    for (const p of ps) { if (p !== held) this.collide(p); motion = Math.max(motion, p.pos.distanceTo(p.old)); }
    // settle: when it has stopped moving, or once it has had plenty of time to land
    this.age += STEP;
    if (motion < 0.003) { if ((this.still += STEP) > 0.5) this.asleep = true; } else this.still = 0;
    if (this.age > 5) this.asleep = true;
  }
  solve(a, b, d, s, minOnly) {
    _v.subVectors(b.pos, a.pos);
    const len = _v.length() || 1e-6;
    if (minOnly && len >= d) return;
    const w = a.w + b.w, k = (len - d) / len * s;
    a.pos.addScaledVector(_v, k * a.w / w);
    b.pos.addScaledVector(_v, -k * b.w / w);
  }
  collide(p) {
    const vel = _b.subVectors(p.pos, p.old);
    if (this.map && this.map.hit(p.prev.x, p.prev.y, p.prev.z, p.pos.x, p.pos.y, p.pos.z, _hit)) {
      _n.set(_hit.nx, _hit.ny, _hit.nz);
      // back out along the normal, but never through a second surface (layered meshes: blanket over mattress)
      const hx = _hit.x + _n.x * 0.002, hy = _hit.y + _n.y * 0.002, hz = _hit.z + _n.z * 0.002, off = Math.min(p.r, 0.06);
      const clear = !this.map.hit(hx, hy, hz, hx + _n.x * off, hy + _n.y * off, hz + _n.z * off, _hit2);
      p.pos.set(hx, hy, hz).addScaledVector(_n, clear ? off : 0.003);
      const vn = vel.dot(_n);
      if (!p.lost && vn < -0.04 && this.impactT <= 0 && this.onImpact) { this.impactT = 0.25; this.onImpact(new THREE.Vector3(_hit.x, _hit.y, _hit.z), _n.clone(), -vn / STEP, p.key); }
      // hard hits bounce a little; slow contacts just stop (resting on a bed, a table, the floor) so nothing jitters
      if (vn < -0.03) vel.addScaledVector(_n, -vn * 1.25).multiplyScalar(0.5);
      else vel.addScaledVector(_n, -vn).multiplyScalar(_n.y > 0.5 ? 0.2 : 0.5);
      p.old.subVectors(p.pos, vel);
    }
    // resting support: hold the joint a radius above whatever is right under it (bed, couch, table), so it
    // sits on top instead of sinking in and popping back out every few steps
    if (this.map && this.map.hit(p.pos.x, p.pos.y + 0.002, p.pos.z, p.pos.x, p.pos.y - p.r, p.pos.z, _hit2) && _hit2.ny > 0.5) {
      const top = _hit2.y + p.r;
      if (p.pos.y < top) {
        p.pos.y = top;
        p.old.set(p.pos.x - vel.x * 0.3, p.pos.y, p.pos.z - vel.z * 0.3);
        return;
      }
    }
    const floor = this.floorY + p.r;
    if (p.pos.y < floor) {
      if (!p.lost && vel.y < -0.06 && this.impactT <= 0 && this.onImpact) { this.impactT = 0.25; this.onImpact(new THREE.Vector3(p.pos.x, this.floorY, p.pos.z), new THREE.Vector3(0, 1, 0), -vel.y / STEP, p.key); }
      p.pos.y = floor;
      const bounce = vel.y < -0.03 ? 0.2 : 0, slide = vel.y < -0.03 ? 0.5 : 0.25;
      p.old.set(p.pos.x - vel.x * slide, p.pos.y + vel.y * bounce, p.pos.z - vel.z * slide);
    }
  }

  // Particles -> bone rotations. Each driven bone keeps the world rotation it had when the body went limp,
  // turned by how much its segment (or the chest / pelvis block) has turned since.
  pose() {
    const A = this.actor;
    for (const [b, s] of A.scaledBones || []) b.scale.setScalar(s);
    A.root.updateMatrixWorld(true);
    const delta = {
      lower: this.frame('LU', 'RU', 'H', 'C').multiply(this.f0.lower),
      upper: this.frame('LA', 'RA', 'C', 'N').multiply(this.f0.upper),
    };
    this.set('Hips', delta.lower, this.p.H.pos);
    this.set('Spine', _q2.slerpQuaternions(delta.lower, delta.upper, 1 / 3));
    this.set('Spine1', _q2.slerpQuaternions(delta.lower, delta.upper, 2 / 3));
    this.set('Spine2', delta.upper);
    for (const [name, a, b, parent] of SEGMENTS) {
      const pd = delta[parent];
      const from = _a.copy(this.d0[name]).applyQuaternion(pd), to = _b.subVectors(this.p[b].pos, this.p[a].pos).normalize();
      delta[name] = new THREE.Quaternion().setFromUnitVectors(from, to).multiply(pd);
      this.set(name, delta[name]);
    }
  }
  set(name, d, position) {
    const bone = this.actor.bones[name], q0 = this.q0[name];
    if (!bone || !q0) return;
    if (position) bone.position.copy(bone.parent.worldToLocal(_v.copy(position)));
    const parent = bone.parent.getWorldQuaternion(_q).invert();
    bone.quaternion.copy(parent.multiply(_q2.copy(d).multiply(q0)));
    bone.updateMatrixWorld(true);
  }
}
