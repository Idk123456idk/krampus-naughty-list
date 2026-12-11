// Gore & screen effects (code-driven: blood particles, decals, gibs, guts, severed parts; no textures/models on disk).
import * as THREE from 'three';
import { rand, randi, pick } from './assets.js';

// ------------------------------------------------------------------ surface map
// Every triangle of the house binned into an XZ grid, so blood/gibs can find the wall, floor,
// table top or ceiling they actually hit (exact segment/triangle tests, no per-frame raycaster).
const TRI = 13; // ax ay az bx by bz cx cy cz nx ny nz d
export class SurfaceMap {
  constructor(meshes, cell = 0.25) {
    const tris = [];
    const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    const m4 = new THREE.Matrix4(), im = new THREE.Matrix4();
    for (const mesh of meshes) {
      const g = mesh.geometry, pos = g?.attributes?.position; if (!pos) continue;
      const mats = [];
      if (mesh.isInstancedMesh) for (let i = 0; i < mesh.count; i++) { mesh.getMatrixAt(i, im); mats.push(m4.clone().multiplyMatrices(mesh.matrixWorld, im)); }
      else mats.push(mesh.matrixWorld);
      const idx = g.index, cnt = idx ? idx.count : pos.count;
      for (const mw of mats) {
        for (let t = 0; t + 2 < cnt; t += 3) {
          const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
          va.fromBufferAttribute(pos, a).applyMatrix4(mw); vb.fromBufferAttribute(pos, b).applyMatrix4(mw); vc.fromBufferAttribute(pos, c).applyMatrix4(mw);
          n.crossVectors(e1.subVectors(vb, va), e2.subVectors(vc, va));
          const l = n.length(); if (l < 1e-7) continue; n.divideScalar(l);
          tris.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z, n.x, n.y, n.z, -n.dot(va));
        }
      }
    }
    const T = this.T = new Float32Array(tris);
    const nt = T.length / TRI;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let i = 0; i < nt; i++) for (let k = 0; k < 3; k++) { const x = T[i * TRI + k * 3], z = T[i * TRI + k * 3 + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    this.cell = cell; this.x0 = x0 - cell; this.z0 = z0 - cell;
    this.nx = Math.max(1, Math.ceil((x1 - x0) / cell) + 3); this.nz = Math.max(1, Math.ceil((z1 - z0) / cell) + 3);
    const span = (i, f) => { let lo = 1e9, hi = -1e9; for (let k = 0; k < 3; k++) { const v = T[i * TRI + k * 3 + f]; if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
    const counts = new Int32Array(this.nx * this.nz + 1);
    const each = (i, fn) => {
      const [ax, bx] = span(i, 0), [az, bz] = span(i, 2);
      const i0 = Math.max(0, Math.floor((ax - this.x0) / cell)), i1 = Math.min(this.nx - 1, Math.floor((bx - this.x0) / cell));
      const j0 = Math.max(0, Math.floor((az - this.z0) / cell)), j1 = Math.min(this.nz - 1, Math.floor((bz - this.z0) / cell));
      for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) fn(j * this.nx + ii);
    };
    for (let i = 0; i < nt; i++) each(i, c => counts[c + 1]++);
    for (let c = 0; c < this.nx * this.nz; c++) counts[c + 1] += counts[c];
    this.start = counts; this.list = new Int32Array(counts[this.nx * this.nz]);
    const fill = counts.slice();
    for (let i = 0; i < nt; i++) each(i, c => { this.list[fill[c]++] = i; });
    this._cells = [];
  }
  cellAt(x, z) {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }
  inside(i, px, py, pz, eps = 1e-4) {
    const T = this.T, o = i * TRI, nx = T[o + 9], ny = T[o + 10], nz = T[o + 11];
    for (let k = 0; k < 3; k++) {
      const a = o + k * 3, b = o + ((k + 1) % 3) * 3;
      const ex = T[b] - T[a], ey = T[b + 1] - T[a + 1], ez = T[b + 2] - T[a + 2];
      const wx = px - T[a], wy = py - T[a + 1], wz = pz - T[a + 2];
      // (e x w) . n
      const s = (ey * wz - ez * wy) * nx + (ez * wx - ex * wz) * ny + (ex * wy - ey * wx) * nz;
      if (s < -eps) return false;
    }
    return true;
  }
  // First surface crossed by segment p->q. Fills out {x,y,z,nx,ny,nz,t} (normal faces the incoming side). Two-sided.
  hit(px, py, pz, qx, qy, qz, out) {
    const T = this.T, cells = this._cells; cells.length = 0;
    const dx = qx - px, dz = qz - pz, len = Math.hypot(dx, dz), steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    for (let s = 0; s <= steps; s++) { const c = this.cellAt(px + dx * s / steps, pz + dz * s / steps); if (c >= 0 && !cells.includes(c)) cells.push(c); }
    let best = 2, bi = -1, sgn = 1;
    for (const c of cells) {
      for (let k = this.start[c], e = this.start[c + 1]; k < e; k++) {
        const i = this.list[k], o = i * TRI;
        const nx = T[o + 9], ny = T[o + 10], nz = T[o + 11], d = T[o + 12];
        const dp = nx * px + ny * py + nz * pz + d, dq = nx * qx + ny * qy + nz * qz + d;
        if ((dp > 0) === (dq > 0) || dp === dq) continue;
        const t = dp / (dp - dq); if (t >= best || t < 0) continue;
        const hx = px + (qx - px) * t, hy = py + (qy - py) * t, hz = pz + (qz - pz) * t;
        if (!this.inside(i, hx, hy, hz)) continue;
        best = t; bi = i; sgn = dp > 0 ? 1 : -1;
      }
    }
    if (bi < 0) return false;
    const o = bi * TRI;
    out.t = best; out.x = px + (qx - px) * best; out.y = py + (qy - py) * best; out.z = pz + (qz - pz) * best;
    out.nx = T[o + 9] * sgn; out.ny = T[o + 10] * sgn; out.nz = T[o + 11] * sgn;
    return true;
  }
  // Highest walkable-ish surface (floor, rug, bed, table top) under (x, y, z).
  below(x, y, z, fallback) {
    const c = this.cellAt(x, z); if (c < 0) return fallback;
    const T = this.T; let best = -1e9;
    for (let k = this.start[c], e = this.start[c + 1]; k < e; k++) {
      const i = this.list[k], o = i * TRI, ny = T[o + 10];
      if (Math.abs(ny) < 0.5) continue;
      const sy = -(T[o + 9] * x + T[o + 11] * z + T[o + 12]) / ny;
      if (sy > y + 0.02 || sy <= best) continue;
      if (this.inside(i, x, sy, z, 1e-3)) best = sy;
    }
    return best > -1e8 ? Math.max(best, fallback) : fallback;
  }
}

// ------------------------------------------------------------------ procedural splat textures
function canvasTex(size, draw) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; draw(g, size);
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
}
const blob = (g, x, y, r) => { g.beginPath(); g.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2); g.fill(); };
const SPLATS = [
  // directional splatter: main body + streaks and droplets flung toward +x
  (g, s) => { const c = s / 2; blob(g, c * 0.8, c, s * 0.2); for (let i = 0; i < 9; i++) { const a = rand(-0.5, 0.5), d = rand(0.15, 0.45) * s; blob(g, c * 0.8 + Math.cos(a) * d, c + Math.sin(a) * d, rand(0.02, 0.07) * s); } for (let i = 0; i < 6; i++) blob(g, c * 0.8 + rand(-0.2, 0.2) * s, c + rand(-0.2, 0.2) * s, rand(0.05, 0.12) * s); },
  // round splash with spikes
  (g, s) => { const c = s / 2; blob(g, c, c, s * 0.22); for (let i = 0; i < 14; i++) { const a = rand(0, Math.PI * 2), d = rand(0.18, 0.44) * s; g.save(); g.translate(c, c); g.rotate(a); g.fillRect(0, -s * 0.015, d, s * 0.03); g.restore(); blob(g, c + Math.cos(a) * d, c + Math.sin(a) * d, rand(0.015, 0.045) * s); } },
  // irregular smear
  (g, s) => { const c = s / 2; for (let i = 0; i < 12; i++) blob(g, c + rand(-0.25, 0.25) * s, c + rand(-0.12, 0.12) * s, rand(0.06, 0.15) * s); for (let i = 0; i < 6; i++) blob(g, c + rand(-0.45, 0.45) * s, c + rand(-0.3, 0.3) * s, rand(0.01, 0.03) * s); },
];
const POOL = (g, s) => { const c = s / 2; blob(g, c, c, s * 0.3); for (let i = 0; i < 10; i++) { const a = rand(0, Math.PI * 2), d = rand(0.12, 0.28) * s; blob(g, c + Math.cos(a) * d, c + Math.sin(a) * d, rand(0.08, 0.17) * s); } };
const DRIP = (g, s) => { const c = s / 2; g.beginPath(); g.moveTo(c - s * 0.09, 0); g.lineTo(c + s * 0.09, 0); g.lineTo(c + s * 0.035, s * 0.86); g.lineTo(c - s * 0.035, s * 0.86); g.fill(); blob(g, c, s * 0.88, s * 0.07); blob(g, c, s * 0.05, s * 0.11); };
const FOOT = (g, s) => { const c = s / 2; g.save(); g.translate(c, c); g.scale(0.55, 1); blob(g, 0, -s * 0.16, s * 0.22); blob(g, 0, s * 0.24, s * 0.16); g.restore(); };

class DecalSet {
  constructor(parent, tex, cap, topAnchored = false) {
    const geo = new THREE.PlaneGeometry(1, 1); if (topAnchored) geo.translate(0, -0.5, 0);
    this.mat = new THREE.MeshLambertMaterial({ map: tex, emissive: 0x1a0000, alphaTest: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, cap); this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color());
    parent.add(this.mesh); this.cap = cap; this.head = 0; this.n = 0;
  }
  add(m, col) {
    const i = this.head; this.head = (this.head + 1) % this.cap; this.n = Math.min(this.cap, this.n + 1);
    this.mesh.setMatrixAt(i, m); this.mesh.setColorAt(i, col);
    this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    return i;
  }
  set(i, m) { this.mesh.setMatrixAt(i, m); this.mesh.instanceMatrix.needsUpdate = true; }
  clear() { this.head = 0; this.n = 0; this.mesh.count = 0; }
}

const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _c = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0);
const bloodCol = (dark = 1) => _c.setRGB(rand(0.32, 0.55) * dark, rand(0, 0.025), rand(0, 0.03));

export class Decals {
  constructor(parent) {
    this.splats = SPLATS.map(f => new DecalSet(parent, canvasTex(32, f), 900));
    this.pools = new DecalSet(parent, canvasTex(32, POOL), 80);
    this.drips = new DecalSet(parent, canvasTex(16, DRIP), 500, true);
    this.feet = new DecalSet(parent, canvasTex(16, FOOT), 160);
    this.grow = []; this.poolList = [];
  }
  clear() { for (const s of [...this.splats, this.pools, this.drips, this.feet]) s.clear(); this.grow = []; this.poolList = []; }
  basis(n, dir, spin) {
    _z.copy(n).normalize();
    if (dir && dir.lengthSq() > 1e-6) { _x.copy(dir).addScaledVector(_z, -dir.dot(_z)); }
    if (!dir || _x.lengthSq() < 1e-6) { _x.set(1, 0, 0); if (Math.abs(_z.x) > 0.9) _x.set(0, 0, 1); _x.addScaledVector(_z, -_x.dot(_z)); }
    _x.normalize(); if (spin) _x.applyAxisAngle(_z, spin);
    _y.crossVectors(_z, _x);
  }
  compose(p, sx, sy, n) { _m.makeBasis(_x.multiplyScalar(sx), _y.multiplyScalar(sy), _z); _m.setPosition(p.x + n.x * 0.004, p.y + n.y * 0.004, p.z + n.z * 0.004); return _m; }
  // splatter on any surface, stretched along the direction it was travelling
  splat(p, n, size, dir = null, dark = 1) {
    const stretch = dir ? Math.min(2.2, 1 + dir.length() * 0.18) : 1;
    this.basis(n, dir, dir ? 0 : rand(0, Math.PI * 2));
    this.splats[randi(0, this.splats.length - 1)].add(this.compose(p, size * stretch, size, n), bloodCol(dark));
  }
  // a run of blood sliding down a wall
  drip(p, n, len, speed = rand(0.06, 0.16)) {
    _z.copy(n).setY(0); if (_z.lengthSq() < 1e-4) return; _z.normalize();
    _y.copy(UP); _x.crossVectors(_y, _z);
    const w = rand(0.025, 0.05);
    const pos = p.clone().addScaledVector(_z, 0.005);
    const set = this.drips, col = bloodCol(0.85);
    const x = _x.clone(), z = _z.clone();
    const i = set.add(_m.makeBasis(_x.clone().multiplyScalar(w), _y.clone().multiplyScalar(0.01), _z).setPosition(pos), col);
    this.grow.push({ set, i, t: 0, dur: len / speed, update: (k) => _m.makeBasis(_x.copy(x).multiplyScalar(w), _y.set(0, Math.max(0.01, len * k), 0), _z.copy(z)).setPosition(pos) });
  }
  // a pool spreading out under a body
  pool(p, radius, dur = 8) {
    const set = this.pools, col = bloodCol(0.7), spin = rand(0, Math.PI * 2);
    const rec = { x: p.x, y: p.y, z: p.z, r: 0.05 };
    this.poolList.push(rec);
    this.basis(UP, null, spin); const x = _x.clone(), y = _y.clone();
    const make = (r) => _m.makeBasis(_x.copy(x).multiplyScalar(r * 2), _y.copy(y).multiplyScalar(r * 2), _z.copy(UP)).setPosition(p.x, p.y + 0.006, p.z);
    const i = set.add(make(0.05), col);
    this.grow.push({ set, i, t: 0, dur, update: (k) => { rec.r = 0.05 + (radius - 0.05) * (1 - (1 - k) * (1 - k)); return make(rec.r); } });
  }
  footprint(p, yaw, left) {
    const side = left ? 0.09 : -0.09;
    const q = new THREE.Vector3(p.x + Math.cos(yaw) * side, p.y + 0.008, p.z - Math.sin(yaw) * side);
    _z.copy(UP); _y.set(Math.sin(yaw), 0, Math.cos(yaw)); _x.crossVectors(_y, _z);
    _m.makeBasis(_x.multiplyScalar(0.16), _y.multiplyScalar(0.22), _z).setPosition(q);
    this.feet.add(_m, bloodCol(0.75));
  }
  inPool(x, z) { for (const p of this.poolList) if (Math.hypot(p.x - x, p.z - z) < p.r * 0.85 + 0.1) return true; return false; }
  update(dt) {
    for (const g of this.grow) { g.t += dt; g.set.set(g.i, g.update(Math.min(1, g.t / g.dur))); }
    if (this.grow.length) this.grow = this.grow.filter(g => g.t < g.dur);
  }
}

// ------------------------------------------------------------------ blood particles
const MAX = 12000;
const _hit = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, t: 0 }, _p = new THREE.Vector3(), _n = new THREE.Vector3(), _d = new THREE.Vector3();
export class Blood {
  constructor(scene, gore) {
    this.gore = gore;
    this.pos = new Float32Array(MAX * 3); this.vel = new Float32Array(MAX * 3); this.floor = new Float32Array(MAX); this.live = new Uint8Array(MAX);
    this.col = new Float32Array(MAX * 3); this.size = new Float32Array(MAX).fill(1);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.mat = new THREE.PointsMaterial({ size: 0.085, vertexColors: true, sizeAttenuation: true });
    // per-droplet size: flying drops are big, landed ones shrink into stains
    this.mat.onBeforeCompile = (sh) => { sh.vertexShader = 'attribute float aSize;\n' + sh.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;'); };
    this.points = new THREE.Points(this.geo, this.mat); this.points.frustumCulled = false;
    this.pos.fill(-9999);
    scene.add(this.points);
    this.head = 0; this.emitters = [];
  }
  clear() { this.pos.fill(-9999); this.live.fill(0); this.emitters = []; this.geo.attributes.position.needsUpdate = true; }
  burst(p, n = 40, power = 3, dir = null, floorY = 0) {
    n = Math.round(n);
    for (let k = 0; k < n; k++) {
      const i = this.head; this.head = (this.head + 1) % MAX;
      this.pos[i * 3] = p.x + rand(-0.05, 0.05); this.pos[i * 3 + 1] = p.y + rand(-0.05, 0.05); this.pos[i * 3 + 2] = p.z + rand(-0.05, 0.05);
      let vx = rand(-1, 1), vy = rand(0.2, 1.4), vz = rand(-1, 1);
      if (dir) { vx = vx * 0.6 + dir.x * 1.6; vy = vy * 0.6 + dir.y * 1.2 + 0.4; vz = vz * 0.6 + dir.z * 1.6; }
      const s = power * rand(0.4, 1.1);
      this.vel[i * 3] = vx * s; this.vel[i * 3 + 1] = vy * s; this.vel[i * 3 + 2] = vz * s;
      this.floor[i] = floorY + 0.012; this.live[i] = 1;
      const d = rand(0.2, 0.5); this.col[i * 3] = d; this.col[i * 3 + 1] = 0; this.col[i * 3 + 2] = rand(0, 0.03);
      this.size[i] = rand(0.7, 1.4);
    }
    this.geo.attributes.color.needsUpdate = true; this.geo.attributes.aSize.needsUpdate = true;
  }
  // continuous spray (neck stump etc.)
  spray(getPos, dur, rate, floorY, dirFn, power = 2.2) { this.emitters.push({ getPos, t: dur, rate, floorY, dirFn, acc: 0, power }); }
  update(dt) {
    for (const e of this.emitters) {
      e.t -= dt; e.acc += dt * e.rate;
      const n = Math.floor(e.acc); e.acc -= n;
      // arterial pulse: the spray throbs instead of hissing evenly
      const pulse = 0.55 + 0.45 * Math.max(0, Math.sin(e.t * 9));
      if (n > 0) this.burst(e.getPos(), n, e.power * pulse * Math.min(1, e.t + 0.3), e.dirFn ? e.dirFn() : new THREE.Vector3(0, 1.4, 0), e.floorY);
    }
    this.emitters = this.emitters.filter(e => e.t > 0);
    const P = this.pos, V = this.vel, map = this.gore?.map;
    for (let i = 0; i < MAX; i++) {
      if (!this.live[i]) continue;
      const ox = P[i * 3], oy = P[i * 3 + 1], oz = P[i * 3 + 2];
      V[i * 3 + 1] -= 9.8 * dt;
      const nx = ox + V[i * 3] * dt, ny = oy + V[i * 3 + 1] * dt, nz = oz + V[i * 3 + 2] * dt;
      if (map && map.hit(ox, oy, oz, nx, ny, nz, _hit)) {
        P[i * 3] = _hit.x + _hit.nx * 0.01; P[i * 3 + 1] = _hit.y + _hit.ny * 0.01; P[i * 3 + 2] = _hit.z + _hit.nz * 0.01;
        this.land(i);
        this.gore.onBloodHit(_p.set(_hit.x, _hit.y, _hit.z), _n.set(_hit.nx, _hit.ny, _hit.nz), _d.set(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]));
        continue;
      }
      P[i * 3] = nx; P[i * 3 + 1] = ny; P[i * 3 + 2] = nz;
      if (ny <= this.floor[i]) { P[i * 3 + 1] = this.floor[i]; this.land(i); }
    }
    this.geo.attributes.position.needsUpdate = true;
    if (this.landed) { this.geo.attributes.color.needsUpdate = true; this.geo.attributes.aSize.needsUpdate = true; this.landed = false; }
  }
  land(i) {
    this.live[i] = 0; this.landed = true;
    this.size[i] *= 0.55; this.col[i * 3] *= 0.55; this.col[i * 3 + 2] *= 0.5;
  }
}

// ------------------------------------------------------------------ gibs (meat, bone, organs, teeth)
const GIB_KINDS = {
  meat: { geo: () => new THREE.IcosahedronGeometry(1, 0), col: () => _c.setRGB(rand(0.35, 0.55), rand(0.03, 0.08), rand(0.04, 0.08)), sticky: 0.45 },
  organ: { geo: () => new THREE.SphereGeometry(1, 6, 4), col: () => _c.setRGB(rand(0.45, 0.62), rand(0.12, 0.2), rand(0.16, 0.24)), sticky: 0.35 },
  brain: { geo: () => new THREE.IcosahedronGeometry(1, 1), col: () => _c.setRGB(rand(0.6, 0.72), rand(0.42, 0.5), rand(0.45, 0.52)), sticky: 0.6 },
  bone: { geo: () => new THREE.BoxGeometry(1, 1, 1), col: () => _c.setRGB(rand(0.75, 0.86), rand(0.7, 0.78), rand(0.6, 0.66)), sticky: 0 },
  tooth: { geo: () => new THREE.BoxGeometry(0.6, 1, 0.6), col: () => _c.setRGB(0.92, 0.9, 0.8), sticky: 0 },
};
const GIB_CAP = 160;
class Gibs {
  constructor(parent, gore) {
    this.gore = gore; this.sets = {};
    for (const [k, def] of Object.entries(GIB_KINDS)) {
      const mesh = new THREE.InstancedMesh(def.geo(), new THREE.MeshLambertMaterial({ color: 0xffffff }), GIB_CAP);
      mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.setColorAt(0, _c.set(0xffffff));
      parent.add(mesh); this.sets[k] = { mesh, def, items: [], head: 0 };
    }
  }
  clear() { for (const s of Object.values(this.sets)) { s.items = []; s.head = 0; s.mesh.count = 0; } }
  spawn(kind, p, vel, size) {
    const s = this.sets[kind]; if (!s) return;
    const i = s.head; s.head = (s.head + 1) % GIB_CAP;
    const g = { i, p: p.clone(), v: vel.clone(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6))), w: new THREE.Vector3(rand(-12, 12), rand(-12, 12), rand(-12, 12)), scale: new THREE.Vector3(size * rand(0.7, 1.4), size * rand(0.5, 1), size * rand(0.7, 1.3)), rest: false, stuck: 0, slide: 0, dripT: 0 };
    if (kind === 'bone') g.scale.set(size * 0.4, size * rand(1.2, 2.4), size * 0.4);
    s.items[i] = g; s.mesh.count = Math.max(s.mesh.count, i + 1);
    s.mesh.setColorAt(i, s.def.col()); s.mesh.instanceColor.needsUpdate = true;
    this.write(s, g);
  }
  write(s, g) { _m.compose(g.p, g.q, g.scale); s.mesh.setMatrixAt(g.i, _m); s.mesh.instanceMatrix.needsUpdate = true; }
  update(dt) {
    const map = this.gore.map, dq = new THREE.Quaternion(), ax = new THREE.Vector3();
    for (const s of Object.values(this.sets)) {
      for (const g of s.items) {
        if (!g || g.rest) continue;
        if (g.slide > 0) { // stuck to a wall, sliding down it
          g.slide -= dt; g.p.y -= dt * 0.08;
          if ((g.dripT -= dt) <= 0) { g.dripT = 0.4; this.gore.decals.splat(g.p, g.n, rand(0.03, 0.06), null, 0.9); }
          if (g.slide <= 0) g.rest = true;
          this.write(s, g); continue;
        }
        g.v.y -= 9.8 * dt;
        const q = g.p.clone().addScaledVector(g.v, dt);
        const r = Math.max(g.scale.x, g.scale.y) * 0.5;
        if (map && map.hit(g.p.x, g.p.y, g.p.z, q.x, q.y, q.z, _hit)) {
          _n.set(_hit.nx, _hit.ny, _hit.nz);
          const speed = g.v.length();
          if (speed > 1.5) this.gore.decals.splat(_p.set(_hit.x, _hit.y, _hit.z), _n, Math.min(0.3, 0.06 + speed * 0.025), g.v, 0.95);
          g.p.set(_hit.x, _hit.y, _hit.z).addScaledVector(_n, r * 0.6);
          if (_n.y < 0.5 && s.def.sticky && Math.random() < s.def.sticky && speed > 2) {
            g.v.set(0, 0, 0); g.slide = rand(1.5, 4); g.n = _n.clone(); this.write(s, g); continue; // splat and slide down the wall
          }
          const vn = g.v.dot(_n); g.v.addScaledVector(_n, -1.35 * vn).multiplyScalar(s.def.sticky ? 0.35 : 0.55);
          g.w.multiplyScalar(0.5);
          if (_n.y > 0.5 && g.v.length() < 0.6) { g.rest = true; g.p.y = _hit.y + r * 0.45; }
        } else g.p.copy(q);
        const gy = this.gore.groundY(g.p.x, g.p.z);
        if (g.p.y < gy + r * 0.4) { g.p.y = gy + r * 0.4; g.v.y = Math.abs(g.v.y) * 0.3; g.v.x *= 0.6; g.v.z *= 0.6; if (g.v.length() < 0.6) g.rest = true; }
        const wl = g.w.length(); if (wl > 1e-3) { dq.setFromAxisAngle(ax.copy(g.w).divideScalar(wl), wl * dt); g.q.premultiply(dq); }
        if (s.def.sticky && (g.dripT -= dt) <= 0) { g.dripT = 0.06; this.gore.blood.burst(g.p, 1, 0.2, null, this.gore.groundY(g.p.x, g.p.z)); }
        this.write(s, g);
      }
    }
  }
}

// ------------------------------------------------------------------ guts (verlet ropes of intestine)
const ROPE_N = 16, ROPE_CAP = 10;
class Guts {
  constructor(parent, gore) {
    this.gore = gore; this.ropes = []; this.head = 0;
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.seg = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), mat, ROPE_N * ROPE_CAP);
    this.joint = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), mat, ROPE_N * ROPE_CAP);
    for (const m of [this.seg, this.joint]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, _c.set(0xffffff)); parent.add(m); }
  }
  clear() { this.ropes = []; this.head = 0; this.seg.count = 0; this.joint.count = 0; }
  // anchor: fn returning the world point the rope hangs from (null = loose)
  spawn(p, dir, anchor = null, len = rand(0.9, 1.6), radius = rand(0.022, 0.032)) {
    const slot = this.head; this.head = (this.head + 1) % ROPE_CAP;
    const segLen = len / (ROPE_N - 1), pts = [], prev = [];
    const d = dir.clone().normalize();
    for (let i = 0; i < ROPE_N; i++) {
      // coiled bundle that unspools as it falls
      const a = i * 0.9, c = new THREE.Vector3(Math.cos(a) * 0.06, -i * 0.012, Math.sin(a) * 0.06);
      const q = p.clone().add(c); pts.push(q);
      prev.push(q.clone().addScaledVector(d, -0.03 * (1 + i * 0.25) * rand(0.6, 1.2)));
    }
    const col = _c.setRGB(rand(0.52, 0.66), rand(0.16, 0.24), rand(0.2, 0.27)).clone();
    this.ropes[slot] = { slot, pts, prev, segLen, radius, anchor, anchorT: rand(4, 9), still: 0, sleep: false, col, floorCache: new Float32Array(ROPE_N).fill(NaN) };
    for (let i = 0; i < ROPE_N; i++) { this.seg.setColorAt(slot * ROPE_N + i, col); this.joint.setColorAt(slot * ROPE_N + i, col); }
    this.seg.instanceColor.needsUpdate = this.joint.instanceColor.needsUpdate = true;
    this.seg.count = this.joint.count = Math.max(this.seg.count, (slot + 1) * ROPE_N);
  }
  update(dt) {
    const g = this.gore, h = Math.min(dt, 1 / 30);
    for (const r of this.ropes) {
      if (!r || r.sleep) continue;
      let motion = 0;
      for (let i = 0; i < ROPE_N; i++) {
        const p = r.pts[i], q = r.prev[i];
        const vx = (p.x - q.x) * 0.985, vy = (p.y - q.y) * 0.985, vz = (p.z - q.z) * 0.985;
        q.copy(p); p.x += vx; p.y += vy - 9.8 * h * h; p.z += vz;
        motion += Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
      }
      if (r.anchor && (r.anchorT -= dt) > 0) r.pts[0].copy(r.anchor());
      for (let it = 0; it < 8; it++) {
        for (let i = 0; i < ROPE_N - 1; i++) {
          const a = r.pts[i], b = r.pts[i + 1];
          _d.subVectors(b, a); const l = _d.length() || 1e-5, diff = (l - r.segLen) / l;
          const pinned = i === 0 && r.anchor && r.anchorT > 0;
          if (pinned) b.addScaledVector(_d, -diff); else { a.addScaledVector(_d, diff * 0.5); b.addScaledVector(_d, -diff * 0.5); }
        }
        for (let i = 0; i < ROPE_N; i++) {
          const p = r.pts[i];
          if (isNaN(r.floorCache[i]) || it === 0 && (i + (g.frame | 0)) % 6 === 0) r.floorCache[i] = g.surfaceY(p.x, p.y + 0.3, p.z);
          const fy = r.floorCache[i] + r.radius;
          if (p.y < fy) { p.y = fy; const q = r.prev[i]; q.x += (p.x - q.x) * 0.4; q.z += (p.z - q.z) * 0.4; }
        }
      }
      r.still = motion < 0.002 * ROPE_N ? r.still + dt : 0;
      if (r.still > 1 && !(r.anchor && r.anchorT > 0)) r.sleep = true;
      // draw
      for (let i = 0; i < ROPE_N; i++) {
        const k = r.slot * ROPE_N + i, a = r.pts[i];
        _m.makeScale(r.radius * 1.15, r.radius, r.radius * 1.15).setPosition(a); this.joint.setMatrixAt(k, _m);
        if (i < ROPE_N - 1) {
          const b = r.pts[i + 1]; _d.subVectors(b, a); const l = _d.length();
          _y.copy(_d).divideScalar(l || 1);
          const q = new THREE.Quaternion().setFromUnitVectors(UP, _y);
          _m.compose(_p.addVectors(a, b).multiplyScalar(0.5), q, _x.set(r.radius, l, r.radius));
        } else _m.makeScale(0, 0, 0);
        this.seg.setMatrixAt(k, _m);
      }
      this.seg.instanceMatrix.needsUpdate = this.joint.instanceMatrix.needsUpdate = true;
      if (Math.random() < dt * 6) { const q = r.pts[randi(0, ROPE_N - 1)]; g.blood.burst(q, 1, 0.3, null, g.groundY(q.x, q.z)); }
    }
  }
}

// ------------------------------------------------------------------ rigid bodies (severed heads, limbs, torsos)
class Bodies {
  constructor(gore) { this.gore = gore; this.list = []; }
  clear() { this.list = []; }
  add(obj, vel, radius, restEuler, onRest) {
    const b = { obj, v: vel.clone(), w: new THREE.Vector3(rand(-9, 9), rand(-6, 6), rand(-9, 9)), r: radius, rest: false, restQ: new THREE.Quaternion().setFromEuler(restEuler), settle: 0, onRest, trailT: 0 };
    this.list.push(b); return b;
  }
  update(dt) {
    const g = this.gore, dq = new THREE.Quaternion(), ax = new THREE.Vector3();
    for (const b of this.list) {
      const o = b.obj;
      if (b.rest) { if (b.settle < 1) { b.settle = Math.min(1, b.settle + dt * 6); o.quaternion.slerp(b.restQ, b.settle); } continue; }
      b.v.y -= 9.8 * dt;
      const p = o.position, q = p.clone().addScaledVector(b.v, dt);
      if (g.map && g.map.hit(p.x, p.y, p.z, q.x, q.y, q.z, _hit)) {
        _n.set(_hit.nx, _hit.ny, _hit.nz);
        const speed = b.v.length();
        if (speed > 1.2) { g.decals.splat(_p.set(_hit.x, _hit.y, _hit.z), _n, Math.min(0.45, 0.12 + speed * 0.04), b.v); g.blood.burst(_p, 10, 1.2, _n, g.groundY(_p.x, _p.z)); }
        if (speed > 2 && _n.y < 0.5 && Math.random() < 0.6) g.decals.drip(_p, _n, rand(0.3, 0.9));
        p.set(_hit.x, _hit.y, _hit.z).addScaledVector(_n, b.r);
        const vn = b.v.dot(_n); b.v.addScaledVector(_n, -1.3 * vn).multiplyScalar(0.45); b.w.multiplyScalar(0.6);
        if (_n.y > 0.5 && b.v.length() < 0.8) this.land(b, _hit.y);
      } else p.copy(q);
      const gy = g.groundY(p.x, p.z);
      if (p.y < gy + b.r) { p.y = gy + b.r; if (b.v.y < 0) b.v.y *= -0.3; b.v.x *= 0.6; b.v.z *= 0.6; if (b.v.length() < 0.8) this.land(b, gy); }
      const wl = b.w.length(); if (wl > 1e-3 && !b.rest) { dq.setFromAxisAngle(ax.copy(b.w).divideScalar(wl), wl * dt); o.quaternion.premultiply(dq); }
      if ((b.trailT -= dt) <= 0) { b.trailT = 0.03; g.blood.burst(p, 2, 0.6, null, g.groundY(p.x, p.z)); }
    }
  }
  land(b, y) {
    b.rest = true; b.obj.position.y = y + b.r; b.settle = 0;
    this.gore.decals.pool(new THREE.Vector3(b.obj.position.x, y, b.obj.position.z), rand(0.2, 0.35), 5);
    b.onRest?.();
  }
}

// ------------------------------------------------------------------ gore manager
export class Gore {
  constructor(parent) {
    this.floorY = 0; this.map = null; this.frame = 0;
    this.decals = new Decals(parent);
    this.blood = new Blood(parent, this);
    this.gibs = new Gibs(parent, this);
    this.guts = new Guts(parent, this);
    this.bodies = new Bodies(this);
  }
  setSurfaces(meshes, floorY) { this.floorY = floorY; this.map = meshes?.length ? new SurfaceMap(meshes) : null; }
  // outdoors there is no flat floor: ground(x, z) gives the height of the snow
  setGround(fn) { this.ground = fn; this.map = null; }
  groundY(x, z) { return this.ground ? this.ground(x, z) : this.floorY; }
  surfaceY(x, y, z) { return this.map ? this.map.below(x, y, z, this.floorY) : this.groundY(x, z); }
  clear() { this.blood.clear(); this.decals.clear(); this.gibs.clear(); this.guts.clear(); this.bodies.clear(); }
  update(dt) {
    this.frame++;
    this.blood.update(dt); this.gibs.update(dt); this.guts.update(dt); this.bodies.update(dt); this.decals.update(dt);
  }
  // a single blood droplet hit something: leave a mark, and let wall hits run
  onBloodHit(p, n, v) {
    const speed = v.length();
    if (n.y < -0.5) { if (Math.random() < 0.35) this.decals.splat(p, n, rand(0.04, 0.12), v); return; } // ceiling
    if (n.y < 0.5) { // wall / side of furniture
      if (Math.random() < 0.4) this.decals.splat(p, n, rand(0.04, 0.1) + Math.min(0.08, speed * 0.012), v);
      if (Math.random() < 0.09) this.decals.drip(p, n, rand(0.12, 0.75));
      return;
    }
    if (Math.random() < 0.11) this.decals.splat(p, n, rand(0.03, 0.09) + Math.min(0.06, speed * 0.01), speed > 2.5 ? v : null);
  }
  // fling a handful of mixed gibs
  gibBurst(p, dir, count, power = 3, kinds = ['meat', 'meat', 'organ', 'bone']) {
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(0.4, 1.6), rand(-1, 1));
      if (dir) v.multiplyScalar(0.55).addScaledVector(dir, 1.2);
      v.multiplyScalar(power * rand(0.5, 1.1));
      const kind = pick(kinds);
      this.gibs.spawn(kind, p.clone().add(new THREE.Vector3(rand(-0.06, 0.06), rand(-0.06, 0.06), rand(-0.06, 0.06))), v,
        kind === 'tooth' ? 0.014 : kind === 'brain' ? rand(0.03, 0.055) : kind === 'bone' ? rand(0.03, 0.05) : rand(0.035, 0.075));
    }
  }
  // a big directional splash that reaches the walls
  splash(p, dir, amount = 1) { this.blood.burst(p, 60 * amount, 4.5, dir, this.groundY(p.x, p.z)); }
}

export class Snow {
  constructor(scene, n = 2500) {
    this.n = n; this.pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { this.pos[i * 3] = rand(-40, 40); this.pos[i * 3 + 1] = rand(0, 25); this.pos[i * 3 + 2] = rand(-40, 40); }
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(this.geo, new THREE.PointsMaterial({ color: 0xdde4ff, size: 0.07, sizeAttenuation: true, fog: true }));
    // keep flakes right next to the camera from ballooning into big squares
    this.points.material.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n  gl_PointSize = min(gl_PointSize, 3.0);'); };
    this.points.frustumCulled = false; scene.add(this.points);
  }
  update(dt, center) {
    const P = this.pos, t = performance.now() * 0.001;
    for (let i = 0; i < this.n; i++) {
      P[i * 3 + 1] -= dt * (1.2 + (i % 7) * 0.12);
      P[i * 3] += Math.sin(t + i) * dt * 0.3;
      let dx = P[i * 3] - center.x, dz = P[i * 3 + 2] - center.z;
      if (dx > 40) P[i * 3] -= 80; else if (dx < -40) P[i * 3] += 80;
      if (dz > 40) P[i * 3 + 2] -= 80; else if (dz < -40) P[i * 3 + 2] += 80;
      if (P[i * 3 + 1] < 0) P[i * 3 + 1] += 25;
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

let shake = 0;
export function addShake(v) { shake = Math.min(1, shake + v); }
export function applyShake(camera, dt) {
  if (shake <= 0) return;
  camera.position.x += rand(-1, 1) * shake * 0.15; camera.position.y += rand(-1, 1) * shake * 0.15;
  shake = Math.max(0, shake - dt * 2.5);
}
export function bloodFlash(strength = 0.8) {
  const el = document.getElementById('bloodflash');
  el.style.transition = 'none'; el.style.opacity = strength;
  requestAnimationFrame(() => { el.style.transition = 'opacity 0.6s'; el.style.opacity = 0; });
}
