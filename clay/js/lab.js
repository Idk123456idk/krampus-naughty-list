// Test lab: the creature becomes a soft clay body (shape matching + plastic dents),
// with impacts, stabbing weapons, spikes, broken bones, bleeding and vital signs.
import * as THREE from 'three';
import { sfx } from './audio.js';
const V3 = THREE.Vector3;

const WALL = 7, G = 14;
export const WEAPONS = {
  needle: { name: 'Needle', depth: 1.5, power: 26, damage: 22, radius: 0.012, impulse: 1, len: 1.1, from: 1.6 },
  spear:  { name: 'Spear', depth: 2.6, power: 75, damage: 55, radius: 0.045, impulse: 5, len: 3.2, from: 2.2 },
  arrow:  { name: 'Arrow', depth: 1.25, power: 46, damage: 38, radius: 0.025, impulse: 9, len: 1.5, from: 6 },
};

function segSegClosest(p1, d1, len1, p2, q2) {
  // segment A: p1 + d1*t, t in [0,len1] (d1 unit); segment B: p2..q2. returns {t, dist}
  const d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
  const a = 1, e = d2.dot(d2), f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2);
  let s, t;
  const den = a * e - b * b;
  if (e < 1e-12) { s = Math.min(len1, Math.max(0, -c)); t = 0; }
  else {
    s = den > 1e-12 ? Math.min(len1, Math.max(0, (b * f - c * e) / den)) : 0;
    t = (b * s + f) / e;
    if (t < 0) { t = 0; s = Math.min(len1, Math.max(0, -c)); }
    else if (t > 1) { t = 1; s = Math.min(len1, Math.max(0, b - c)); }
  }
  const pa = p1.clone().addScaledVector(d1, s), pb = p2.clone().addScaledVector(d2, t);
  return { t: s, dist: pa.distanceTo(pb) };
}
function pointSegDist(p, a, b) {
  const ab = b.clone().sub(a); const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1)));
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}

export class Lab {
  constructor(scene, view, clayMat, ui) {
    this.scene = scene; this.view = view; this.clayMat = clayMat; this.ui = ui;
    this.arena = new THREE.Group(); this.arena.visible = false; scene.add(this.arena);
    this.buildArena();
    this.buildFx();
    this.active = false;
    this.spikesOn = false;
    this.firm = 0.55;
    this.q = new Float64Array([0, 0, 0, 1]);
    this.R = new Float64Array(9);
    this.c = new V3();
    this.L0 = new V3();
    this.mat4 = new THREE.Matrix4();
    this.timeScale = 1;
    this.flying = [];
    this.anims = [];
  }

  // ---------------------------------------------------------------- arena
  buildArena() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const g = cv.getContext('2d');
    g.fillStyle = '#c9b9a6'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${90 + Math.random() * 40},${70 + Math.random() * 30},60,${Math.random() * 0.06})`; g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3); }
    g.strokeStyle = 'rgba(80,60,48,0.35)'; g.lineWidth = 3; g.strokeRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(7, 7);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(WALL * 2, WALL * 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.arena.add(floor);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x4a6b70, roughness: 0.85 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x3e5a5f, roughness: 0.85 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(WALL * 2, 4.2, 0.3), wallMat); back.position.set(0, 2.1, -WALL - 0.15); back.receiveShadow = true;
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.2, WALL * 2), sideMat); l.position.set(-WALL - 0.15, 2.1, 0); l.receiveShadow = true;
    const r = l.clone(); r.position.x = WALL + 0.15;
    const front = new THREE.Mesh(new THREE.BoxGeometry(WALL * 2 + 0.6, 0.5, 0.3), sideMat); front.position.set(0, 0.25, WALL + 0.15);
    this.arena.add(back, l, r, front);
    // height marks on the back wall
    const markMat = new THREE.MeshBasicMaterial({ color: 0xe9dccb, transparent: true, opacity: 0.35 });
    for (let y = 1; y <= 4; y++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.04), markMat); m.position.set(-WALL + 0.6, y, -WALL + 0.01); this.arena.add(m); }

    // spikes
    this.spikeGroup = new THREE.Group(); this.spikeGroup.visible = false; this.arena.add(this.spikeGroup);
    const steel = new THREE.MeshStandardMaterial({ color: 0xb9c2c6, metalness: 0.85, roughness: 0.28 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x2a2f33, metalness: 0.5, roughness: 0.6 });
    this.spikes = [];
    this.SP = { x0: 1.8, z0: -1.8, step: 0.6, nx: 7, nz: 7, h: 0.8, rb: 0.15 };
    const cone = new THREE.ConeGeometry(this.SP.rb, this.SP.h, 14); cone.translate(0, this.SP.h / 2, 0);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(this.SP.step * this.SP.nx, 0.04, this.SP.step * this.SP.nz), plateMat);
    plate.position.set(this.SP.x0 + this.SP.step * (this.SP.nx - 1) / 2, 0.02, this.SP.z0 + this.SP.step * (this.SP.nz - 1) / 2); plate.receiveShadow = true;
    this.spikeGroup.add(plate);
    for (let i = 0; i < this.SP.nx; i++) for (let k = 0; k < this.SP.nz; k++) {
      const m = new THREE.Mesh(cone, steel); m.position.set(this.SP.x0 + i * this.SP.step, 0, this.SP.z0 + k * this.SP.step); m.castShadow = true;
      this.spikeGroup.add(m);
      this.spikes.push({ tip: new V3(m.position.x, this.SP.h, m.position.z), dir: new V3(0, 1, 0), in: false });
    }
    this.WS = { x0: -2.7, y0: 0.6, step: 0.6, nx: 10, ny: 6, h: 0.8, rb: 0.15 };
    const wcone = new THREE.ConeGeometry(this.WS.rb, this.WS.h, 14); wcone.translate(0, this.WS.h / 2, 0); wcone.rotateX(Math.PI / 2);
    const wplate = new THREE.Mesh(new THREE.BoxGeometry(this.WS.step * this.WS.nx, this.WS.step * this.WS.ny, 0.04), plateMat);
    wplate.position.set(this.WS.x0 + this.WS.step * (this.WS.nx - 1) / 2, this.WS.y0 + this.WS.step * (this.WS.ny - 1) / 2, -WALL + 0.02);
    this.spikeGroup.add(wplate);
    for (let i = 0; i < this.WS.nx; i++) for (let j = 0; j < this.WS.ny; j++) {
      const m = new THREE.Mesh(wcone, steel); m.position.set(this.WS.x0 + i * this.WS.step, this.WS.y0 + j * this.WS.step, -WALL); m.castShadow = true;
      this.spikeGroup.add(m);
      this.spikes.push({ tip: new V3(m.position.x, m.position.y, -WALL + this.WS.h), dir: new V3(0, 0, 1), in: false });
    }
  }

  buildFx() {
    this.MAXD = 600;
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x9e0f1c, roughness: 0.3, emissive: 0x2a0004 }), this.MAXD);
    this.drops.frustumCulled = false; this.drops.count = 0;
    this.dp = new Float32Array(this.MAXD * 3); this.dv = new Float32Array(this.MAXD * 3); this.ds = new Float32Array(this.MAXD); this.nd = 0;
    this.MAXS = 400;
    const sg = new THREE.CircleGeometry(1, 14); sg.rotateX(-Math.PI / 2);
    this.splats = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: 0x6e0912, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, transparent: true, opacity: 0.88 }), this.MAXS);
    this.splats.count = 0; this.splats.frustumCulled = false; this.splats.receiveShadow = true; this.ns = 0;
    this.arena.add(this.drops, this.splats);
    this.m4 = new THREE.Matrix4();
  }

  spawnDrop(x, y, z, vx, vy, vz, s = 1) {
    const i = this.nd < this.MAXD ? this.nd++ : Math.floor(Math.random() * this.MAXD);
    this.dp[i * 3] = x; this.dp[i * 3 + 1] = y; this.dp[i * 3 + 2] = z;
    this.dv[i * 3] = vx; this.dv[i * 3 + 1] = vy; this.dv[i * 3 + 2] = vz;
    this.ds[i] = (0.025 + Math.random() * 0.025) * s;
  }
  splat(x, z, s) {
    const i = this.ns % this.MAXS; this.ns++;
    this.m4.compose(new V3(x, 0.004 + (i % 7) * 0.0004, z), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), Math.random() * 6),
      new V3(s * (0.8 + Math.random() * 0.5), 1, s));
    this.splats.setMatrixAt(i, this.m4); this.splats.count = Math.min(this.MAXS, this.ns);
    this.splats.instanceMatrix.needsUpdate = true;
  }
  clearFx() {
    this.nd = 0; this.ns = 0; this.drops.count = 0; this.splats.count = 0;
  }

  setSpikes(on) {
    this.spikesOn = on; this.spikeGroup.visible = on;
    for (const s of this.spikes) s.in = false;
  }

  // ---------------------------------------------------------------- start / stop
  start(clay, A, cfg) {
    this.stop();
    this.A = A; this.cfg = cfg;
    const n = clay.n; this.n = n;
    const src = clay.pos;
    const c0 = new V3();
    for (let i = 0; i < n; i++) { c0.x += src[i * 3]; c0.y += src[i * 3 + 1]; c0.z += src[i * 3 + 2]; }
    c0.multiplyScalar(1 / n); this.c0 = c0;
    this.qr = new Float32Array(n * 3);
    let minY = 1e9, rad = 0;
    for (let i = 0; i < n; i++) {
      this.qr[i * 3] = src[i * 3] - c0.x; this.qr[i * 3 + 1] = src[i * 3 + 1] - c0.y; this.qr[i * 3 + 2] = src[i * 3 + 2] - c0.z;
      minY = Math.min(minY, this.qr[i * 3 + 1]);
      rad = Math.max(rad, Math.hypot(this.qr[i * 3], this.qr[i * 3 + 1], this.qr[i * 3 + 2]));
    }
    this.radius = rad;
    this.q0 = this.qr.slice();
    this.mq = new V3();
    this.x = new Float32Array(n * 3); this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    const sy = 1.6 - minY;
    for (let i = 0; i < n; i++) { this.x[i * 3] = this.qr[i * 3]; this.x[i * 3 + 1] = this.qr[i * 3 + 1] + sy; this.x[i * 3 + 2] = this.qr[i * 3 + 2]; }
    this.q.set([0, 0, 0, 1]);
    this.c.set(0, sy, 0);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.x, 3));
    geo.setIndex(new THREE.BufferAttribute(clay.idx, 1));
    geo.computeVertexNormals();
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, this.clayMat);
    this.mesh.castShadow = true; this.mesh.renderOrder = 10;
    this.arena.add(this.mesh);
    this.arena.visible = true;

    // anatomy state
    const S = A ? A.S : 1; this.S = S;
    this.view.apply(A, true);
    this.view.resetHealth();
    this.organs = (A ? A.organs : []).map(o => ({ key: o.key, type: o.type, def: o.def, pos: o.pos.clone(), r: o.r, hp: o.def.hp, max: o.def.hp }));
    this.bones = (A ? A.bones : []).map(b => ({ b, type: b.type, def: b.def, hp: b.def.hp, max: b.def.hp, broken: false }));
    this.hasBone = t => this.bones.some(x => x.type === t && !x.broken);
    this.had = {
      brain: this.organs.some(o => o.type === 'brain' || o.type === 'brain2'),
      heart: this.organs.some(o => o.type === 'heart' || o.type === 'heart2'),
      lungs: this.organs.some(o => o.type === 'lungs'),
      liver: this.organs.some(o => o.type === 'liver'),
      kidneys: this.organs.some(o => o.type === 'kidneys'),
    };
    this.stuck = new THREE.Group(); this.view.root.add(this.stuck);
    this.holes = [];
    this.internal = 0;
    this.blood = 100; this.oxygen = 100; this.toxins = 0;
    this.alive = true; this.cause = '';
    this.stress = 0;
    this.stats = { hits: 0, maxImpact: 0, punctures: 0, fractures: 0, time: 0, through: 0 };
    this.cool = 0; this.grab = null;
    this.frameImpact = null;
    this.lastBeat = 0;
    this.spikes.forEach(s => { s.in = false; s.last = -9; s.seen = -9; });
    this.clock = 0;

    // per-particle stiffness
    this.stiff = new Float32Array(n);
    this.limbFactor = new Float32Array(n).fill(1);
    const limbBones = new Set((A ? A.bones : []).filter(b => b.type === 'limb').map(b => b.limb));
    if (A) for (let i = 0; i < n; i++) {
      const l = A.vertLimb[i];
      if (l >= 0) {
        // limbs without a bone in them are floppy; head limbs are held by the neck if there is a spine
        const L = A.limbs[l];
        const held = L.isHead ? cfg.spine : limbBones.has(l) || (L.parent >= 0 && limbBones.has(L.parent));
        this.limbFactor[i] = held ? 1 : 0.22;
      }
    }
    // bones make the clay around them hold its shape
    this.yieldMul = new Float32Array(n);
    if (A) for (let i = 0; i < n; i++) {
      const l = A.vertLimb[i];
      if (l < 0) this.yieldMul[i] = cfg.spine ? 1.35 : 0.9;
      else this.yieldMul[i] = this.limbFactor[i] >= 1 ? 1.6 : 0.75;
    } else this.yieldMul.fill(1);
    this.globalFactor = cfg.spine ? 1 : 0.6;
    this.updateStiffness();
    this.clayMat.color.copy(this.ui.clayColor);
    this.active = true;
    this.updateFrame();
  }

  updateStiffness() {
    const base = 0.03 + 0.62 * this.firm * this.firm;
    const deadF = this.alive ? 1 : 0.55;
    for (let i = 0; i < this.n; i++) this.stiff[i] = Math.min(0.95, base * this.limbFactor[i] * this.globalFactor * deadF);
    this.yieldD = (0.05 + this.firm * 0.12) * this.S;
    this.creep = 0.1 * (1 - this.firm * 0.75);
  }
  setFirm(f) { this.firm = f; if (this.active) this.updateStiffness(); }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.arena.remove(this.mesh); this.geo.dispose(); this.mesh = null;
    if (this.stuck) { this.view.root.remove(this.stuck); this.stuck = null; }
    for (const f of this.flying) this.arena.remove(f.mesh);
    for (const a of this.anims) this.arena.remove(a.mesh);
    this.flying = []; this.anims = [];
    this.clearFx();
    this.arena.visible = false;
    this.view.resetHealth();
  }

  // ---------------------------------------------------------------- frame helpers
  rotMat() {
    const [x, y, z, w] = this.q, R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
    return R;
  }
  extractRotation(A) {
    const q = this.q;
    for (let it = 0; it < 6; it++) {
      const R = this.rotMat();
      let ox = 0, oy = 0, oz = 0, den = 0;
      for (let j = 0; j < 3; j++) {
        const rx = R[j], ry = R[3 + j], rz = R[6 + j], ax = A[j], ay = A[3 + j], az = A[6 + j];
        ox += ry * az - rz * ay; oy += rz * ax - rx * az; oz += rx * ay - ry * ax;
        den += rx * ax + ry * ay + rz * az;
      }
      den = Math.abs(den) + 1e-9;
      ox /= den; oy /= den; oz /= den;
      const w = Math.hypot(ox, oy, oz);
      if (w < 1e-9) break;
      const s = Math.sin(w / 2) / w, cw = Math.cos(w / 2);
      const dx = ox * s, dy = oy * s, dz = oz * s;
      const [qx, qy, qz, qw] = q;
      q[0] = cw * qx + dx * qw + dy * qz - dz * qy;
      q[1] = cw * qy - dx * qz + dy * qw + dz * qx;
      q[2] = cw * qz + dx * qy - dy * qx + dz * qw;
      q[3] = cw * qw - dx * qx - dy * qy - dz * qz;
      const l = Math.hypot(q[0], q[1], q[2], q[3]); q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
    }
    this.rotMat();
  }
  updateFrame() {
    // world = R (local - L0) + c, with L0 = c0 + mq
    this.L0.copy(this.c0).add(this.mq);
    const R = this.R; this.rotMat();
    const m = this.mat4.set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1);
    const t = this.L0.clone().applyMatrix4(m);
    m.elements[12] = this.c.x - t.x; m.elements[13] = this.c.y - t.y; m.elements[14] = this.c.z - t.z;
    this.view.root.matrix.copy(m);
    this.view.root.matrixWorldNeedsUpdate = true;
  }
  toLocal(w) {
    const R = this.R, d = w.clone().sub(this.c);
    return new V3(R[0] * d.x + R[3] * d.y + R[6] * d.z, R[1] * d.x + R[4] * d.y + R[7] * d.z, R[2] * d.x + R[5] * d.y + R[8] * d.z).add(this.L0);
  }
  dirToLocal(d) {
    const R = this.R;
    return new V3(R[0] * d.x + R[3] * d.y + R[6] * d.z, R[1] * d.x + R[4] * d.y + R[7] * d.z, R[2] * d.x + R[5] * d.y + R[8] * d.z);
  }
  toWorld(l) {
    const R = this.R, d = l.clone().sub(this.L0);
    return new V3(R[0] * d.x + R[1] * d.y + R[2] * d.z, R[3] * d.x + R[4] * d.y + R[5] * d.z, R[6] * d.x + R[7] * d.y + R[8] * d.z).add(this.c);
  }

  // ---------------------------------------------------------------- simulation
  update(dtReal) {
    if (!this.active) return;
    const dt = Math.min(dtReal, 1 / 30) * this.timeScale;
    const subs = 4, h = dt / subs;
    this.frameImpact = null;
    this.clock = (this.clock || 0) + dt;
    for (let s = 0; s < subs; s++) this.substep(h);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.boundingSphere = null;
    this.updateFrame();
    this.cool -= dt;
    if (this.frameImpact && this.cool <= 0) { this.impact(this.frameImpact.p, this.frameImpact.v); this.cool = 0.14; }
    if (this.spikesOn) this.checkSpikes();
    this.updateFlying(dtReal * this.timeScale);
    this.updateFx(dt);
    this.updateVitals(dt);
  }

  substep(h) {
    const n = this.n, x = this.x, p = this.p, v = this.v, q = this.qr;
    const damp = Math.pow(0.985, h * 60);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      v[k + 1] -= G * h;
      v[k] *= damp; v[k + 1] *= damp; v[k + 2] *= damp;
      p[k] = x[k] + v[k] * h; p[k + 1] = x[k + 1] + v[k + 1] * h; p[k + 2] = x[k + 2] + v[k + 2] * h;
    }
    if (this.grab) {
      const g = this.grab, T = g.target;
      for (let m = 0; m < g.list.length; m += 2) {
        const i = g.list[m], w = g.list[m + 1] * 0.35, k = i * 3, o = g.off;
        p[k] += (T.x + o[m / 2 * 3] - p[k]) * w;
        p[k + 1] += (T.y + o[m / 2 * 3 + 1] - p[k + 1]) * w;
        p[k + 2] += (T.z + o[m / 2 * 3 + 2] - p[k + 2]) * w;
      }
    }
    this.collide(h, true);

    // shape matching
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += p[i * 3]; cy += p[i * 3 + 1]; cz += p[i * 3 + 2]; }
    cx /= n; cy /= n; cz /= n;
    const mqx = this.mq.x, mqy = this.mq.y, mqz = this.mq.z;
    const A = this._A || (this._A = new Float64Array(9)); A.fill(0);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const px = p[k] - cx, py = p[k + 1] - cy, pz = p[k + 2] - cz;
      const qx = q[k] - mqx, qy = q[k + 1] - mqy, qz = q[k + 2] - mqz;
      A[0] += px * qx; A[1] += px * qy; A[2] += px * qz;
      A[3] += py * qx; A[4] += py * qy; A[5] += py * qz;
      A[6] += pz * qx; A[7] += pz * qy; A[8] += pz * qz;
    }
    this.extractRotation(A);
    const R = this.R, st = this.stiff, ydBase = this.yieldD, creep = this.creep, ym = this.yieldMul;
    let dmx = 0, dmy = 0, dmz = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const qx = q[k] - mqx, qy = q[k + 1] - mqy, qz = q[k + 2] - mqz;
      const gx = R[0] * qx + R[1] * qy + R[2] * qz + cx;
      const gy = R[3] * qx + R[4] * qy + R[5] * qz + cy;
      const gz = R[6] * qx + R[7] * qy + R[8] * qz + cz;
      const ex = p[k] - gx, ey = p[k + 1] - gy, ez = p[k + 2] - gz;
      const a = st[i];
      p[k] -= ex * a; p[k + 1] -= ey * a; p[k + 2] -= ez * a;
      const el = Math.sqrt(ex * ex + ey * ey + ez * ez), yd = ydBase * ym[i];
      if (el > yd) {
        // permanent deformation: the rest shape creeps towards where the clay was pushed
        const f = (1 - yd / el) * creep;
        let lx = (R[0] * ex + R[3] * ey + R[6] * ez) * f, ly = (R[1] * ex + R[4] * ey + R[7] * ez) * f, lz = (R[2] * ex + R[5] * ey + R[8] * ez) * f;
        const nx = q[k] + lx, ny = q[k + 1] + ly, nz = q[k + 2] + lz;
        const ox = nx - this.q0[k], oy = ny - this.q0[k + 1], oz = nz - this.q0[k + 2];
        const ol = Math.sqrt(ox * ox + oy * oy + oz * oz), lim = this.S * 0.38;
        if (ol > lim) { const s = lim / ol; lx = this.q0[k] + ox * s - q[k]; ly = this.q0[k + 1] + oy * s - q[k + 1]; lz = this.q0[k + 2] + oz * s - q[k + 2]; }
        q[k] += lx; q[k + 1] += ly; q[k + 2] += lz;
        dmx += lx; dmy += ly; dmz += lz;
      }
    }
    this.mq.x += dmx / n; this.mq.y += dmy / n; this.mq.z += dmz / n;
    this.c.set(cx, cy, cz);
    this.collide(h, false);
    const inv = 1 / h, vmax = 60;
    for (let i = 0; i < n * 3; i++) {
      let vv = (p[i] - x[i]) * inv;
      if (vv > vmax) vv = vmax; else if (vv < -vmax) vv = -vmax;
      v[i] = vv; x[i] = p[i];
    }
  }

  collide(h, detect) {
    const n = this.n, x = this.x, p = this.p, v = this.v;
    const mu = 0.4;
    let best = 0, sx = 0, sy = 0, sz = 0, sw = 0;
    const SP = this.SP, WS = this.WS, spikes = this.spikesOn;
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      let hit = 0, vn = 0;
      if (p[k + 1] < 0) { vn = -v[k + 1]; p[k + 1] = 0; hit = 1; }
      else if (p[k + 1] > 40) { p[k + 1] = 40; }
      if (p[k] < -WALL) { vn = Math.max(vn, -v[k]); p[k] = -WALL; hit = 2; }
      else if (p[k] > WALL) { vn = Math.max(vn, v[k]); p[k] = WALL; hit = 2; }
      if (p[k + 2] < -WALL) { vn = Math.max(vn, -v[k + 2]); p[k + 2] = -WALL; hit = 3; }
      else if (p[k + 2] > WALL) { vn = Math.max(vn, v[k + 2]); p[k + 2] = WALL; hit = 3; }
      if (hit) {
        // friction: keep the tangential motion short
        if (hit === 1) { p[k] = x[k] + (p[k] - x[k]) * (1 - mu); p[k + 2] = x[k + 2] + (p[k + 2] - x[k + 2]) * (1 - mu); }
        else if (hit === 2) { p[k + 1] = x[k + 1] + (p[k + 1] - x[k + 1]) * (1 - mu * 0.6); p[k + 2] = x[k + 2] + (p[k + 2] - x[k + 2]) * (1 - mu * 0.6); }
        else { p[k] = x[k] + (p[k] - x[k]) * (1 - mu * 0.6); p[k + 1] = x[k + 1] + (p[k + 1] - x[k + 1]) * (1 - mu * 0.6); }
        if (detect && vn > 4) {
          if (vn > best) best = vn;
          sx += p[k] * vn; sy += p[k + 1] * vn; sz += p[k + 2] * vn; sw += vn;
        }
      }
      if (spikes) {
        // floor spikes
        if (p[k + 1] < SP.h) {
          const fi = Math.round((p[k] - SP.x0) / SP.step), fk = Math.round((p[k + 2] - SP.z0) / SP.step);
          if (fi >= 0 && fi < SP.nx && fk >= 0 && fk < SP.nz) {
            const ax = SP.x0 + fi * SP.step, az = SP.z0 + fk * SP.step;
            const dx = p[k] - ax, dz = p[k + 2] - az, dh = Math.hypot(dx, dz);
            const rc = SP.rb * (1 - p[k + 1] / SP.h);
            if (dh < rc) {
              const s = dh > 1e-5 ? rc / dh : 1;
              p[k] = ax + (dh > 1e-5 ? dx * s : rc); p[k + 2] = az + dz * s;
              p[k + 1] = x[k + 1] + (p[k + 1] - x[k + 1]) * 0.6;
            }
          }
        }
        // wall spikes
        if (p[k + 2] < -WALL + WS.h) {
          const fi = Math.round((p[k] - WS.x0) / WS.step), fj = Math.round((p[k + 1] - WS.y0) / WS.step);
          if (fi >= 0 && fi < WS.nx && fj >= 0 && fj < WS.ny) {
            const ax = WS.x0 + fi * WS.step, ay = WS.y0 + fj * WS.step;
            const dx = p[k] - ax, dy = p[k + 1] - ay, dh = Math.hypot(dx, dy);
            const rc = WS.rb * (1 - (p[k + 2] + WALL) / WS.h);
            if (dh < rc) {
              const s = dh > 1e-5 ? rc / dh : 1;
              p[k] = ax + (dh > 1e-5 ? dx * s : rc); p[k + 1] = ay + dy * s;
              p[k + 2] = x[k + 2] + (p[k + 2] - x[k + 2]) * 0.6;
            }
          }
        }
      }
    }
    if (detect && sw > 0 && (!this.frameImpact || best > this.frameImpact.v)) {
      this.frameImpact = { v: best, p: new V3(sx / sw, sy / sw, sz / sw) };
    }
  }

  // ---------------------------------------------------------------- damage
  shield(o) {
    const s = o.def.shield;
    if (!s) return 1;
    return this.hasBone(s) ? 0.45 : 1;
  }
  hurtOrgan(o, dmg, worldAt, how) {
    if (dmg < 0.5 || o.hp <= 0) return 0;
    const before = o.hp;
    o.hp = Math.max(0, o.hp - dmg);
    this.view.setOrganHealth(o.key, o.hp / o.max);
    const name = o.type === 'eyes' ? 'Eye' : o.def.name;
    if (o.hp <= 0) {
      this.ui.pop(worldAt, `${name} ${o.type === 'eyes' ? 'popped' : 'ruptured'}`, 'big');
      this.internal += o.type === 'liver' ? 2 : 1;
      sfx.squish(1);
    } else if (dmg >= 6) this.ui.pop(worldAt, `${name} −${Math.round(dmg)}`, 'dmg');
    this.stress = Math.min(60, this.stress + dmg * 0.4);
    return before - o.hp;
  }
  hurtBone(bs, dmg, worldAt) {
    if (bs.broken || dmg < 1) return;
    bs.hp -= dmg;
    if (bs.hp > 0) return;
    bs.hp = 0; bs.broken = true; this.stats.fractures++;
    sfx.crack();
    const names = { skull: 'Skull cracked', spine: 'Spine snapped', ribs: 'Ribs broken', pelvis: 'Pelvis shattered', limb: 'Bone snapped' };
    this.ui.pop(worldAt, names[bs.type], 'bone');
    const b = bs.b;
    if (bs.type === 'limb') this.bendLimb(bs);
    else this.view.breakBone(b);
    if (bs.type === 'spine') { this.globalFactor *= 0.5; this.updateStiffness(); }
    if (bs.type === 'ribs') {
      for (const o of this.organs) if (o.type === 'lungs' && Math.random() < 0.6) this.hurtOrgan(o, 18, this.toWorld(o.pos), 'rib');
    }
  }
  bendLimb(bs) {
    const A = this.A, b = bs.b, li = b.limb;
    const pivot = b.a.clone().lerp(b.b, 0.5);
    const dir = b.b.clone().sub(b.a).normalize();
    const gLocal = this.dirToLocal(new V3(0, -1, 0));
    let axis = new V3().crossVectors(dir, gLocal);
    if (axis.lengthSq() < 1e-4) axis = new V3().crossVectors(dir, new V3(1, 0, 0));
    axis.normalize();
    const rot = new THREE.Quaternion().setFromAxisAngle(axis, 0.75);
    const far = this.view.breakBone(b);
    const sCut = (b.s0 + b.s1) / 2;
    const limbs = new Set([li]);
    A.limbs.forEach((L, i) => { if (L.parent === li) limbs.add(i); });
    // rotate the clay beyond the break
    const pq = pivot.clone().sub(this.c0); const tmp = new V3();
    for (let i = 0; i < this.n; i++) {
      const l = A.vertLimb[i];
      if (!limbs.has(l) || (l === li && A.vertS[i] < sCut)) continue;
      const k = i * 3;
      tmp.set(this.qr[k], this.qr[k + 1], this.qr[k + 2]).sub(pq).applyQuaternion(rot).add(pq);
      this.qr[k] = tmp.x; this.qr[k + 1] = tmp.y; this.qr[k + 2] = tmp.z;
      this.limbFactor[i] *= 0.35;
      this.yieldMul[i] *= 0.5;
    }
    this.updateStiffness();
    // rotate bone meshes beyond the break
    const turn = (m) => { m.position.sub(pivot).applyQuaternion(rot).add(pivot); m.quaternion.premultiply(rot); };
    for (const m of far) turn(m);
    for (const other of this.bones) {
      const ob = other.b;
      if (other.type !== 'limb' || !limbs.has(ob.limb) || ob === b) continue;
      if (ob.limb === li && ob.seg < b.seg) continue;
      for (const m of ob.meshes) turn(m);
      ob.a.sub(pivot).applyQuaternion(rot).add(pivot); ob.b.sub(pivot).applyQuaternion(rot).add(pivot);
    }
    b.b.sub(pivot).applyQuaternion(rot).add(pivot);
  }

  boneDist(bs, lp) {
    const b = bs.b;
    switch (bs.type) {
      case 'skull': return Math.abs(lp.distanceTo(b.c) - b.r);
      case 'limb': return pointSegDist(lp, b.a, b.b);
      case 'spine': case 'pelvis': { let m = 1e9; for (let i = 1; i < b.pts.length; i++) m = Math.min(m, pointSegDist(lp, b.pts[i - 1], b.pts[i])); return m; }
      case 'ribs': { let m = 1e9; for (const c of b.curves) for (let i = 1; i < c.length; i++) m = Math.min(m, pointSegDist(lp, c[i - 1], c[i])); return m; }
    }
    return 1e9;
  }

  impact(worldP, speed) {
    const S = this.S;
    sfx.thud(Math.min(1, speed / 26));
    if (speed < 6) return;
    this.stats.hits++;
    this.stats.maxImpact = Math.max(this.stats.maxImpact, speed);
    const e = speed - 6;
    const base = Math.pow(e, 1.45) * 2.3;
    const lp = this.toLocal(worldP);
    let dealt = 0;
    for (const o of this.organs) {
      const d = Math.max(0, lp.distanceTo(o.pos) - o.r * 0.5);
      const f = Math.exp(-((d / (0.95 * S)) ** 2));
      dealt += this.hurtOrgan(o, base * f * this.shield(o), this.toWorld(o.pos), 'impact');
    }
    for (const bs of this.bones) {
      const d = this.boneDist(bs, lp);
      const f = Math.exp(-((d / (0.8 * S)) ** 2));
      const frag = bs.type === 'limb' ? 1.25 : bs.type === 'ribs' ? 1.1 : 0.8;
      this.hurtBone(bs, base * f * frag * 0.75, this.toWorld(bs.type === 'skull' ? bs.b.c : lp));
    }
    if (speed > 12) this.ui.pop(worldP, `${speed.toFixed(1)} m/s`, 'ok');
    const nDrops = Math.min(40, Math.floor(dealt * 0.35));
    for (let i = 0; i < nDrops; i++) this.spawnDrop(worldP.x, worldP.y + 0.05, worldP.z, (Math.random() - 0.5) * 5, Math.random() * 4, (Math.random() - 0.5) * 5, 1.2);
    this.ui.shake(Math.min(1, e / 20));
  }

  // ---------------------------------------------------------------- interaction
  pick(ray) {
    if (!this.mesh) return null;
    this.geo.computeBoundingSphere();
    const hits = ray.intersectObject(this.mesh, false);
    return hits.length ? hits[0] : null;
  }
  nearestParticle(w) {
    let best = 1e9, bi = 0; const x = this.x;
    for (let i = 0; i < this.n; i++) {
      const d = (x[i * 3] - w.x) ** 2 + (x[i * 3 + 1] - w.y) ** 2 + (x[i * 3 + 2] - w.z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return bi;
  }
  grabStart(point) {
    const r = Math.max(0.25, this.S * 0.38), list = [], off = [];
    for (let i = 0; i < this.n; i++) {
      const dx = this.x[i * 3] - point.x, dy = this.x[i * 3 + 1] - point.y, dz = this.x[i * 3 + 2] - point.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < r) { const t = 1 - d / r; list.push(i, t * t); off.push(dx, dy, dz); }
    }
    this.grab = { list, off, target: point.clone() };
    sfx.squish(0.3);
  }
  grabMove(target) {
    if (!this.grab) return;
    target.y = Math.max(0.15, target.y);
    target.x = Math.max(-WALL + 0.3, Math.min(WALL - 0.3, target.x));
    target.z = Math.max(-WALL + 0.3, Math.min(WALL - 0.3, target.z));
    this.grab.target.copy(target);
  }
  grabEnd() {
    if (!this.grab) return;
    this.grab = null;
    let vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < this.n; i++) { vx += this.v[i * 3]; vy += this.v[i * 3 + 1]; vz += this.v[i * 3 + 2]; }
    const sp = Math.hypot(vx, vy, vz) / this.n;
    if (sp > 6) sfx.whoosh();
  }
  comVel() {
    let vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < this.n; i++) { vx += this.v[i * 3]; vy += this.v[i * 3 + 1]; vz += this.v[i * 3 + 2]; }
    return new V3(vx, vy, vz).multiplyScalar(1 / this.n);
  }
  addVelocity(lin, ang) {
    const c = this.c;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3, rx = this.x[k] - c.x, ry = this.x[k + 1] - c.y, rz = this.x[k + 2] - c.z;
      this.v[k] += lin.x + (ang ? ang.y * rz - ang.z * ry : 0);
      this.v[k + 1] += lin.y + (ang ? ang.z * rx - ang.x * rz : 0);
      this.v[k + 2] += lin.z + (ang ? ang.x * ry - ang.y * rx : 0);
    }
  }
  drop() {
    const dy = 7.5 - this.c.y, dx = -this.c.x * 0.8, dz = -this.c.z * 0.8;
    for (let i = 0; i < this.n; i++) { this.x[i * 3] += dx; this.x[i * 3 + 1] += dy; this.x[i * 3 + 2] += dz; this.v[i * 3] = this.v[i * 3 + 1] = this.v[i * 3 + 2] = 0; }
    this.c.x += dx; this.c.y += dy; this.c.z += dz;
    this.grab = null;
    sfx.whoosh();
  }
  launch() {
    const a = Math.random() * Math.PI * 2;
    const sp = 15 + Math.random() * 8;
    const lin = new V3(Math.cos(a) * sp, 7 + Math.random() * 5, Math.sin(a) * sp);
    if (this.spikesOn && Math.random() < 0.6) lin.set((3.3 - this.c.x) * 1.6, 9, (0 - this.c.z) * 1.6 - (Math.random() < 0.5 ? 10 : 0));
    const ang = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(12);
    this.addVelocity(lin.sub(this.comVel()), ang);
    sfx.whoosh();
  }

  weaponMesh(kind) {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0xcfd6da, metalness: 0.9, roughness: 0.25 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.7 });
    const w = WEAPONS[kind];
    // built along +y with the tip at the origin, shaft going to +y
    if (kind === 'needle') {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(w.radius, w.radius * 0.2, w.len, 8), metal); shaft.position.y = w.len / 2;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshStandardMaterial({ color: 0xe5484d, roughness: 0.3 })); head.position.y = w.len;
      g.add(shaft, head);
    } else if (kind === 'spear') {
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.4, 10), metal); tip.rotation.x = Math.PI; tip.position.y = 0.2;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(w.radius, w.radius, w.len - 0.35, 10), wood); shaft.position.y = 0.35 + (w.len - 0.35) / 2;
      g.add(tip, shaft);
    } else {
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.18, 8), metal); tip.rotation.x = Math.PI; tip.position.y = 0.09;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, w.len - 0.15, 8), wood); shaft.position.y = 0.15 + (w.len - 0.15) / 2;
      const fl = new THREE.MeshStandardMaterial({ color: 0x3fd6c0, roughness: 0.6, side: THREE.DoubleSide });
      for (let i = 0; i < 3; i++) {
        const f = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.22), fl);
        f.position.y = w.len - 0.14; f.rotation.y = i * Math.PI / 3 * 2; f.position.x = Math.cos(i * 2.094) * 0.0; g.add(f);
      }
      g.add(tip, shaft);
    }
    g.traverse(m => { if (m.isMesh) m.castShadow = true; });
    return g;
  }

  fire(kind, ray) {
    const hit = this.pick(ray);
    const dir = ray.ray.direction.clone().normalize();
    const w = WEAPONS[kind];
    const mesh = this.weaponMesh(kind);
    const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), dir.clone().negate());
    mesh.quaternion.copy(q);
    this.arena.add(mesh);
    sfx.whoosh();
    if (!hit) {
      const from = ray.ray.origin.clone().addScaledVector(dir, 2);
      this.flying.push({ mesh, from, to: from.clone().addScaledVector(dir, 30), t: 0, dur: 0.6, miss: true });
      return;
    }
    const localEntry = this.toLocal(hit.point), localDir = this.dirToLocal(dir);
    const from = hit.point.clone().addScaledVector(dir, -w.from);
    this.flying.push({ mesh, from, localEntry, localDir, kind, t: 0, dur: kind === 'arrow' ? 0.16 : 0.12, part: this.nearestParticle(hit.point) });
  }

  updateFlying(dt) {
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      let to = f.to;
      if (!f.miss) {
        to = this.toWorld(f.localEntry);
        f.mesh.quaternion.setFromUnitVectors(new V3(0, 1, 0), this.toWorld(f.localEntry.clone().sub(f.localDir)).sub(to).normalize());
      }
      f.mesh.position.copy(f.from).lerp(to, k);
      if (k >= 1) {
        this.flying.splice(i, 1);
        this.arena.remove(f.mesh);
        if (!f.miss && this.active) this.resolvePierce(f);
      }
    }
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i]; a.t += dt;
      a.update(a.t);
      if (a.t > a.dur) { this.arena.remove(a.mesh); this.anims.splice(i, 1); }
    }
  }

  resolvePierce(f) {
    const w = WEAPONS[f.kind], S = this.S;
    const E = f.localEntry, d = f.localDir.clone().normalize();
    const maxDepth = w.depth * S;
    const hits = [];
    for (const o of this.organs) {
      const t = o.pos.clone().sub(E).dot(d);
      if (t < -o.r || t > maxDepth + o.r) continue;
      const tc = Math.max(0, Math.min(maxDepth, t));
      const dist = E.clone().addScaledVector(d, tc).distanceTo(o.pos);
      const re = o.r * 0.95 + w.radius;
      if (dist < re) hits.push({ t: Math.max(0, tc - Math.sqrt(Math.max(0, re * re - dist * dist))), organ: o });
    }
    for (const bs of this.bones) {
      const b = bs.b; let best = null;
      const test = (a, c, r) => { const s = segSegClosest(E, d, maxDepth, a, c); if (s.dist < r + w.radius && (!best || s.t < best)) best = s.t; };
      if (bs.type === 'skull') {
        const oc = E.clone().sub(b.c), bb = oc.dot(d), cc = oc.lengthSq() - b.r * b.r, disc = bb * bb - cc;
        if (disc > 0) { const sq = Math.sqrt(disc); const t = cc > 0 ? -bb - sq : -bb + sq; if (t >= 0 && t <= maxDepth) best = t; }
      } else if (bs.type === 'limb') test(b.a, b.b, b.r);
      else if (bs.type === 'spine' || bs.type === 'pelvis') for (let i = 1; i < b.pts.length; i++) test(b.pts[i - 1], b.pts[i], b.r);
      else if (bs.type === 'ribs') for (const c of b.curves) for (let i = 1; i < c.length; i++) test(c[i - 1], c[i], b.r);
      if (best !== null) hits.push({ t: best, bone: bs });
    }
    hits.sort((a, b) => a.t - b.t);
    let power = w.power, tEnd = maxDepth, stopped = null, organsHit = 0;
    const at = (t) => this.toWorld(E.clone().addScaledVector(d, t));
    for (const hh of hits) {
      if (hh.t > tEnd) break;
      if (hh.bone) {
        const bs = hh.bone;
        if (bs.broken) { power -= 3; continue; }
        if (power > bs.def.hard) {
          this.hurtBone(bs, power * 0.9, at(hh.t));
          if (!bs.broken) this.ui.pop(at(hh.t), `Through ${bs.def.name.toLowerCase()}`, 'bone');
          power -= bs.def.hard * 0.6;
        } else {
          tEnd = hh.t; stopped = bs;
          this.hurtBone(bs, power * 0.3, at(hh.t));
          break;
        }
      } else {
        const o = hh.organ;
        this.hurtOrgan(o, w.damage * (o.type === 'eyes' ? 2.5 : 1), at(hh.t), 'stab');
        this.internal += 0.3;
        organsHit++; power -= 4;
      }
    }
    this.stats.punctures++;
    // stick the weapon in
    const mesh = this.weaponMesh(f.kind);
    mesh.position.copy(E).addScaledVector(d, tEnd);
    mesh.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.clone().negate());
    this.stuck.add(mesh);
    if (this.stuck.children.length > 40) this.stuck.remove(this.stuck.children[0]);
    // through and through?
    const worldEntry = this.toWorld(E), worldDir = this.toWorld(E.clone().add(d)).sub(worldEntry).normalize();
    this.clayMat.side = THREE.DoubleSide;
    this.geo.computeBoundingSphere();
    const rc = new THREE.Raycaster(worldEntry.clone().addScaledVector(worldDir, 0.02), worldDir, 0, 50);
    const exits = rc.intersectObject(this.mesh, false);
    this.clayMat.side = THREE.FrontSide;
    const exitD = exits.length ? exits[0].distance + 0.02 : 1e9;
    if (tEnd > exitD) {
      this.stats.through++;
      this.ui.pop(worldEntry.clone().addScaledVector(worldDir, exitD), 'Straight through', 'ok');
      this.addHole(this.nearestParticle(worldEntry.clone().addScaledVector(worldDir, exitD)));
    }
    if (stopped) { sfx.tink(); this.ui.pop(at(tEnd), `Stopped by ${stopped.def.name.toLowerCase()}`, 'bone'); }
    else sfx.stab();
    if (!organsHit && !stopped && hits.length === 0) this.ui.pop(worldEntry, 'Only clay', 'ok');
    this.addHole(f.part);
    // a small dimple + push
    const dent = 0.035 * S, R = Math.max(0.08, 0.1 * S), imp = w.impulse;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const dx = this.x[k] - worldEntry.x, dy = this.x[k + 1] - worldEntry.y, dz = this.x[k + 2] - worldEntry.z;
      const dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dd < R) { const fall = 1 - dd / R; this.qr[k] += d.x * dent * fall; this.qr[k + 1] += d.y * dent * fall; this.qr[k + 2] += d.z * dent * fall; }
      if (dd < S * 0.8) { const fall = 1 - dd / (S * 0.8); this.v[k] += worldDir.x * imp * fall; this.v[k + 1] += worldDir.y * imp * fall; this.v[k + 2] += worldDir.z * imp * fall; }
    }
    for (let i = 0; i < 6 + organsHit * 6; i++) this.spawnDrop(worldEntry.x, worldEntry.y, worldEntry.z, -worldDir.x * 2 + (Math.random() - 0.5) * 3, Math.random() * 3, -worldDir.z * 2 + (Math.random() - 0.5) * 3);
  }

  hammer(ray) {
    const hit = this.pick(ray);
    if (!hit) return;
    const dir = ray.ray.direction.clone().normalize();
    const P = hit.point.clone();
    // the hammer swings in
    const g = new THREE.Group();
    const headM = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.32), new THREE.MeshStandardMaterial({ color: 0x6d7479, metalness: 0.7, roughness: 0.35 }));
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.4, 8), new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.7 }));
    handle.position.y = -0.7; headM.position.y = 0;
    const pivotG = new THREE.Group(); pivotG.add(headM, handle);
    g.add(pivotG); headM.castShadow = handle.castShadow = true;
    const side = new V3().crossVectors(dir, new V3(0, 1, 0)); if (side.lengthSq() < 1e-3) side.set(1, 0, 0); side.normalize();
    g.position.copy(P).addScaledVector(dir, -0.17);
    g.quaternion.setFromUnitVectors(new V3(1, 0, 0), dir.clone().negate());
    this.arena.add(g);
    let struck = false;
    this.anims.push({
      mesh: g, t: 0, dur: 0.45,
      update: (t) => {
        const k = Math.min(1, t / 0.1);
        pivotG.position.copy(new V3(1, 0, 0).multiplyScalar((1 - k) * 1.4));
        if (k >= 1 && !struck) { struck = true; this.hammerHit(P, dir); }
        if (t > 0.3) g.scale.setScalar(Math.max(0.01, 1 - (t - 0.3) / 0.15));
      },
    });
  }
  hammerHit(P, dir) {
    if (!this.active) return;
    const S = this.S, R = Math.max(0.3, S * 0.45), dent = 0.16 * S;
    const ld = this.dirToLocal(dir);
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const dx = this.x[k] - P.x, dy = this.x[k + 1] - P.y, dz = this.x[k + 2] - P.z;
      const dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dd < R) {
        const f = (1 - dd / R) ** 1.5;
        this.qr[k] += ld.x * dent * f; this.qr[k + 1] += ld.y * dent * f; this.qr[k + 2] += ld.z * dent * f;
      }
      if (dd < S * 1.6) { const f = 1 - dd / (S * 1.6); this.v[k] += dir.x * 7 * f; this.v[k + 1] += dir.y * 7 * f; this.v[k + 2] += dir.z * 7 * f; }
    }
    this.cool = 0;
    this.impact(P, 19);
  }

  checkSpikes() {
    if (!this.A) return;
    const r2 = (this.radius * 1.3) ** 2;
    let n = 0, anyOrgan = false, at = null;
    for (const s of this.spikes) {
      if (s.tip.distanceToSquared(this.c) > r2) { s.in = false; continue; }
      const lt = this.toLocal(s.tip);
      const inside = this.A.isInside(lt);
      const now = this.clock;
      if (inside) s.seen = now;
      if (inside && !s.in && now - (s.last || -9) > 1.5) {
        s.in = true; s.last = now;
        // resting on a bed of nails is fine; landing on it is not
        const sp = this.comVel().length();
        if (sp < 2.5) continue;
        const ld = this.dirToLocal(s.dir).negate();
        const entry = lt.clone().addScaledVector(ld, -0.7);
        let any = false;
        for (const o of this.organs) {
          const dd = pointSegDist(o.pos, entry, lt);
          if (dd < o.r + 0.07) { this.hurtOrgan(o, 14 + sp * 3, this.toWorld(o.pos), 'spike'); any = true; }
        }
        for (const bs of this.bones) {
          if (this.boneDist(bs, lt) < (bs.b.r || 0.05) + 0.06) this.hurtBone(bs, 30 + sp * 5, s.tip);
        }
        this.addHole(this.nearestParticle(s.tip));
        n++; anyOrgan = anyOrgan || any; at = s.tip;
        for (let i = 0; i < 8; i++) this.spawnDrop(s.tip.x, s.tip.y, s.tip.z, (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3);
      } else if (!inside && now - (s.seen || 0) > 0.4) s.in = false;
    }
    if (n) {
      this.stats.punctures++;
      this.ui.pop(at, (anyOrgan ? 'Impaled' : 'Spiked') + (n > 1 ? ` ×${n}` : ''), anyOrgan ? 'big' : 'dmg');
      sfx.stab();
    }
  }

  addHole(i) {
    const x = this.x;
    for (const h of this.holes) {
      const d = Math.hypot(x[h.i * 3] - x[i * 3], x[h.i * 3 + 1] - x[i * 3 + 1], x[h.i * 3 + 2] - x[i * 3 + 2]);
      if (d < this.S * 0.12) { h.r = Math.min(2.5, h.r + 0.4); return; }
    }
    this.holes.push({ i, r: 1 });
  }

  // ---------------------------------------------------------------- blood + vitals
  updateFx(dt) {
    const p = this.dp, v = this.dv;
    let alive = 0;
    for (let i = 0; i < this.nd; i++) {
      const k = i * 3;
      v[k + 1] -= G * dt;
      p[k] += v[k] * dt; p[k + 1] += v[k + 1] * dt; p[k + 2] += v[k + 2] * dt;
      if (p[k + 1] <= 0.01 || Math.abs(p[k]) > WALL || Math.abs(p[k + 2]) > WALL) {
        if (p[k + 1] <= 0.01 && Math.abs(p[k]) < WALL && Math.abs(p[k + 2]) < WALL && Math.random() < 0.5) this.splat(p[k], p[k + 2], this.ds[i] * (2 + Math.random() * 2));
        // swap with last
        const last = this.nd - 1;
        p[k] = p[last * 3]; p[k + 1] = p[last * 3 + 1]; p[k + 2] = p[last * 3 + 2];
        v[k] = v[last * 3]; v[k + 1] = v[last * 3 + 1]; v[k + 2] = v[last * 3 + 2];
        this.ds[i] = this.ds[last];
        this.nd--; i--;
        continue;
      }
    }
    for (let i = 0; i < this.nd; i++) {
      const s = this.ds[i];
      this.m4.makeScale(s, s * 1.3, s).setPosition(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      this.drops.setMatrixAt(i, this.m4);
    }
    this.drops.count = this.nd;
    this.drops.instanceMatrix.needsUpdate = true;
  }

  anyAlive(types) { return this.organs.some(o => types.includes(o.type) && o.hp > 0); }

  updateVitals(dt) {
    if (dt <= 0) return;
    this.stats.time += this.alive ? dt : 0;
    const heart = this.anyAlive(['heart', 'heart2']);
    const pump = this.had.heart ? (heart && this.alive ? 1 : 0.15) : 0.45;
    let holeSum = 0; for (const hl of this.holes) holeSum += hl.r;
    const leak = (Math.min(16, holeSum) * 0.4 + this.internal * 0.4) * pump;
    this.blood = Math.max(0, this.blood - leak * dt);
    // drops leaking out of the holes, spurting on heartbeats
    this.stress = Math.max(0, this.stress - dt * 2.5);
    const bpm = this.alive && (heart || !this.had.heart) ? 68 + this.stress + (100 - this.blood) * 0.9 : 0;
    this.view.bpm = bpm;
    this.view.alive = this.alive;
    this.bpm = bpm;
    let beatNow = false;
    if (bpm > 0) { this.lastBeat += dt * bpm / 60; if (this.lastBeat >= 1) { this.lastBeat -= 1; beatNow = true; } }
    if (beatNow && (this.blood < 55 || this.stress > 25)) sfx.beat(0.6);
    if (this.holes.length && this.blood > 0) {
      const nr = this.geo.attributes.normal.array;
      for (const hl of this.holes.slice(-14)) {
        const rate = (beatNow && heart ? 4 : 0) + (Math.random() < 1.6 * dt * pump * 3 ? 1 : 0);
        for (let r = 0; r < rate; r++) {
          const k = hl.i * 3;
          const sp = beatNow ? 2.2 : 0.4;
          this.spawnDrop(this.x[k] + nr[k] * 0.03, this.x[k + 1] + nr[k + 1] * 0.03, this.x[k + 2] + nr[k + 2] * 0.03,
            nr[k] * sp + (Math.random() - 0.5) * 0.6, nr[k + 1] * sp + Math.random() * 0.4, nr[k + 2] * sp + (Math.random() - 0.5) * 0.6, 0.8);
        }
      }
    }
    if (this.had.lungs) {
      if (!this.anyAlive(['lungs'])) this.oxygen = Math.max(0, this.oxygen - dt * 11);
      else this.oxygen = Math.min(100, this.oxygen + dt * 20);
    }
    if (this.had.liver && !this.anyAlive(['liver'])) this.toxins += dt * 1.2;
    if (this.had.kidneys && !this.anyAlive(['kidneys'])) this.toxins += dt * 1.0;
    if (!this.alive) return;
    let cause = '';
    if (this.had.brain && !this.anyAlive(['brain', 'brain2'])) cause = 'Brain destroyed';
    else if (this.had.heart && !heart) cause = 'Heart stopped';
    else if (this.blood <= 0) cause = 'Bled out';
    else if (this.oxygen <= 0) cause = 'Suffocated';
    else if (this.toxins >= 40) cause = 'Organ failure';
    if (cause) {
      this.alive = false; this.cause = cause;
      this.view.alive = false;
      this.updateStiffness();
      this.clayMat.color.copy(this.ui.clayColor).lerp(new THREE.Color(0x7c7470), 0.45);
      sfx.die();
      this.ui.died(cause, this.stats);
    }
  }

  status() {
    const crit = this.blood < 40 || this.oxygen < 60 || this.toxins > 20 || this.organs.some(o => o.def.vital && o.hp > 0 && o.hp < o.max * 0.35);
    return { alive: this.alive, crit, cause: this.cause, blood: this.blood, oxygen: this.oxygen, toxins: this.toxins, bpm: this.bpm, organs: this.organs, bones: this.bones, stats: this.stats, had: this.had };
  }
}
