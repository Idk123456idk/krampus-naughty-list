// Reads the sculpted shape and works out where bones and organs go.
// 1. voxelise the clay, 2. distance field, 3. thick core = torso, 4. what sticks out = limbs,
// 5. medial paths through limbs = bones, 6. fit organs into the torso frame and relax them so they stay inside.
import * as THREE from 'three';
const V3 = THREE.Vector3;

export const ORGAN_DEFS = {
  brain:     { name: 'Brain', hp: 80, size: 0.24, color: 0xeaa2b4, geo: 'brain', slot: [0.8, 0, 0.05], shield: 'skull', vital: true },
  eyes:      { name: 'Eyes', hp: 35, size: 0.1, color: 0xffffff, geo: 'eye' },
  heart:     { name: 'Heart', hp: 100, size: 0.19, color: 0xc0142e, geo: 'heart', slot: [0.3, -0.2, 0.3], shield: 'ribs', vital: true },
  lungs:     { name: 'Lungs', hp: 70, size: 0.24, color: 0xf09aa4, geo: 'lung', slot: [0.36, 0.46, -0.02], pair: true, shield: 'ribs' },
  liver:     { name: 'Liver', hp: 110, size: 0.23, color: 0x7a2118, geo: 'liver', slot: [-0.06, 0.36, 0.22], shield: 'ribs' },
  stomach:   { name: 'Stomach', hp: 90, size: 0.18, color: 0xe2a07c, geo: 'stomach', slot: [-0.06, -0.36, 0.26] },
  kidneys:   { name: 'Kidneys', hp: 60, size: 0.1, color: 0x9c3030, geo: 'kidney', slot: [-0.26, 0.33, -0.5], pair: true, shield: 'spine' },
  intestines:{ name: 'Guts', hp: 100, size: 0.27, color: 0xeab0a8, geo: 'gut', slot: [-0.56, 0, 0.18], shield: 'pelvis' },
  heart2:    { name: 'Spare heart', hp: 80, size: 0.15, color: 0x8e1f68, geo: 'heart', slot: [-0.32, 0.12, 0.42], vital: true },
  brain2:    { name: 'Gut brain', hp: 60, size: 0.15, color: 0x9fd0e8, geo: 'brain', slot: [-0.76, 0, -0.3], vital: true },
};
export const BONE_DEFS = {
  skull:  { name: 'Skull', hp: 90, hard: 62 },
  spine:  { name: 'Spine', hp: 80, hard: 52 },
  ribs:   { name: 'Ribcage', hp: 70, hard: 30 },
  pelvis: { name: 'Pelvis', hp: 80, hard: 50 },
  limbs:  { name: 'Limb bones', hp: 55, hard: 40 },
};
export const ORGAN_ORDER = ['brain', 'eyes', 'heart', 'lungs', 'liver', 'stomach', 'kidneys', 'intestines', 'heart2', 'brain2'];
export const BONE_ORDER = ['skull', 'spine', 'ribs', 'pelvis', 'limbs'];
export const DEFAULT_CFG = {
  brain: true, eyes: true, heart: true, lungs: true, liver: true, stomach: true, kidneys: true, intestines: true,
  heart2: false, brain2: false, skull: true, spine: true, ribs: true, pelvis: true, limbs: true,
};

const NB = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
  if (!dx && !dy && !dz) continue;
  NB.push([dx, dy, dz, Math.hypot(dx, dy, dz)]);
}

// --- tiny binary heap
class Heap {
  constructor() { this.k = []; this.v = []; }
  push(v, k) {
    const K = this.k, Vv = this.v; let i = K.length; K.push(k); Vv.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= k) break; K[i] = K[p]; Vv[i] = Vv[p]; i = p; }
    K[i] = k; Vv[i] = v;
  }
  pop() {
    const K = this.k, Vv = this.v; const top = Vv[0];
    const lk = K.pop(), lv = Vv.pop(); const n = K.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= lk) break;
        K[i] = K[c]; Vv[i] = Vv[c]; i = c;
      }
      K[i] = lk; Vv[i] = lv;
    }
    return top;
  }
  get size() { return this.k.length; }
}

export function analyze(pos, idx, nrm, cfg, raycastFn, RES = 46) {
  // ---------- grid
  let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < mnx) mnx = x; if (x > mxx) mxx = x;
    if (y < mny) mny = y; if (y > mxy) mxy = y;
    if (z < mnz) mnz = z; if (z > mxz) mxz = z;
  }
  const ext = Math.max(mxx - mnx, mxy - mny, mxz - mnz);
  const minExt = Math.min(mxx - mnx, mxy - mny, mxz - mnz);
  // fine enough for thin limbs, but capped in total size
  let h = Math.min(ext / (RES - 3), minExt / (RES * 0.52));
  const cells = ((mxx - mnx) / h + 3) * ((mxy - mny) / h + 3) * ((mxz - mnz) / h + 3);
  const cap = RES * RES * RES * 1.75;
  if (cells > cap) h *= Math.cbrt(cells / cap);
  const ox = mnx - 1.5 * h, oy = mny - 1.5 * h, oz = mnz - 1.5 * h;
  const nx = Math.ceil((mxx - mnx) / h) + 3, ny = Math.ceil((mxy - mny) / h) + 3, nz = Math.ceil((mxz - mnz) / h) + 3;
  const NN = nx * ny * nz, sxy = nx * ny;
  const inside = new Uint8Array(NN);
  const I = (i, j, k) => i + nx * (j + ny * k);
  const cx = i => ox + (i + 0.5) * h, cy = j => oy + (j + 0.5) * h, cz = k => oz + (k + 0.5) * h;

  // ---------- voxelise with parity rays along x
  const bins = Array.from({ length: ny * nz }, () => []);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const y0 = Math.min(pos[a + 1], pos[b + 1], pos[c + 1]), y1 = Math.max(pos[a + 1], pos[b + 1], pos[c + 1]);
    const z0 = Math.min(pos[a + 2], pos[b + 2], pos[c + 2]), z1 = Math.max(pos[a + 2], pos[b + 2], pos[c + 2]);
    const j0 = Math.max(0, Math.ceil((y0 - oy) / h - 0.5)), j1 = Math.min(ny - 1, Math.floor((y1 - oy) / h - 0.5));
    const k0 = Math.max(0, Math.ceil((z0 - oz) / h - 0.5)), k1 = Math.min(nz - 1, Math.floor((z1 - oz) / h - 0.5));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) bins[j + ny * k].push(t);
  }
  const xs = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const bin = bins[j + ny * k]; if (!bin.length) continue;
    const y = cy(j) + h * 1.3e-4, z = cz(k) + h * 2.9e-4;
    xs.length = 0;
    for (const t of bin) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ay = pos[a + 1], az = pos[a + 2], by = pos[b + 1], bz = pos[b + 2], cyy = pos[c + 1], czz = pos[c + 2];
      const d = (by - ay) * (czz - az) - (cyy - ay) * (bz - az);
      if (Math.abs(d) < 1e-14) continue;
      const u = ((by - y) * (czz - z) - (cyy - y) * (bz - z)) / d;
      const v = ((cyy - y) * (az - z) - (ay - y) * (czz - z)) / d;
      const w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      xs.push(u * pos[a] + v * pos[b] + w * pos[c]);
    }
    if (xs.length < 2) continue;
    xs.sort((p, q) => p - q);
    for (let m = 0; m + 1 < xs.length; m += 2) {
      const i0 = Math.max(1, Math.ceil((xs[m] - ox) / h - 0.5)), i1 = Math.min(nx - 2, Math.floor((xs[m + 1] - ox) / h - 0.5));
      for (let i = i0; i <= i1; i++) inside[I(i, j, k)] = 1;
    }
  }
  // keep a one-voxel border clear
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    if (!i || !j || !k || i === nx - 1 || j === ny - 1 || k === nz - 1) inside[I(i, j, k)] = 0;

  const off = NB.map(([dx, dy, dz, w]) => [dx + nx * dy + sxy * dz, w]);
  const fwd = off.filter(o => o[0] < 0), bwd = off.filter(o => o[0] > 0);

  // ---------- distance to the outside (chamfer)
  const dist = new Float32Array(NN);
  for (let v = 0; v < NN; v++) dist[v] = inside[v] ? 1e9 : 0;
  for (let v = 0; v < NN; v++) { if (!inside[v]) continue; let m = dist[v]; for (const [o, w] of fwd) { const c = dist[v + o] + w; if (c < m) m = c; } dist[v] = m; }
  for (let v = NN - 1; v >= 0; v--) { if (!inside[v]) continue; let m = dist[v]; for (const [o, w] of bwd) { const c = dist[v + o] + w; if (c < m) m = c; } dist[v] = m; }

  let maxD = 0, core = -1, insideCount = 0;
  const gx = (mnx + mxx) / 2, gy = (mny + mxy) / 2, gz = (mnz + mxz) / 2;
  let bestScore = -1;
  for (let v = 0; v < NN; v++) {
    if (!inside[v]) continue; insideCount++;
    if (dist[v] > maxD) maxD = dist[v];
  }
  if (!insideCount) return null;
  for (let v = 0; v < NN; v++) {
    if (!inside[v] || dist[v] < maxD - 0.6) continue;
    const i = v % nx, j = ((v / nx) | 0) % ny, k = (v / sxy) | 0;
    const s = dist[v] - 0.02 * Math.hypot(cx(i) - gx, cy(j) - gy, cz(k) - gz) / h;
    if (s > bestScore) { bestScore = s; core = v; }
  }
  const S = Math.max(0.05, (maxD - 0.5) * h); // core radius in world units
  const vpos = (v, out = new V3()) => out.set(cx(v % nx), cy(((v / nx) | 0) % ny), cz((v / sxy) | 0));

  // ---------- torso = union of balls around the thick part that touches the core
  const tau = Math.max(1.5, 0.52 * maxD);
  const seed = new Uint8Array(NN);
  const stack = [core]; seed[core] = 1;
  while (stack.length) {
    const v = stack.pop();
    for (const [o] of off) { const u = v + o; if (!seed[u] && inside[u] && dist[u] >= tau) { seed[u] = 1; stack.push(u); } }
  }
  const reach = new Float32Array(NN).fill(-1e9);
  for (let v = 0; v < NN; v++) if (seed[v]) reach[v] = dist[v];
  for (let v = 0; v < NN; v++) { if (!inside[v]) continue; let m = reach[v]; for (const [o, w] of fwd) { const c = reach[v + o] - w; if (c > m) m = c; } reach[v] = m; }
  for (let v = NN - 1; v >= 0; v--) { if (!inside[v]) continue; let m = reach[v]; for (const [o, w] of bwd) { const c = reach[v + o] - w; if (c > m) m = c; } reach[v] = m; }

  // label: 0 = outside, 1 = torso, 2+ = appendage component
  const label = new Int16Array(NN);
  for (let v = 0; v < NN; v++) if (inside[v]) label[v] = reach[v] > -0.8 ? 1 : -1;

  const comps = [];
  for (let v = 0; v < NN; v++) {
    if (label[v] !== -1) continue;
    const id = comps.length + 2, vox = [v]; label[v] = id;
    for (let q = 0; q < vox.length; q++) {
      const a = vox[q];
      for (const [o] of off) { const u = a + o; if (label[u] === -1) { label[u] = id; vox.push(u); } }
    }
    comps.push({ id, vox });
  }

  // ---------- trace limbs through each appendage
  const minLen = Math.max(2.4, 0.24 * maxD);
  const parent = new Int32Array(NN).fill(-1);
  const plen = new Float32Array(NN);
  const cost = new Float32Array(NN);
  const claimed = new Uint8Array(NN);
  const limbs = [];
  const tmp = new V3();
  const corePos = vpos(core);

  const stamp = (v, r) => {
    const i0 = v % nx, j0 = ((v / nx) | 0) % ny, k0 = (v / sxy) | 0, R = Math.ceil(r);
    for (let dk = -R; dk <= R; dk++) for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      if (di * di + dj * dj + dk * dk > r * r) continue;
      const i = i0 + di, j = j0 + dj, k = k0 + dk;
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
      claimed[I(i, j, k)] = 1;
    }
  };

  for (const comp of comps) {
    const { id, vox } = comp;
    // root: comp voxels touching the torso
    let rx = 0, ry = 0, rz = 0, rc = 0;
    const touching = [];
    for (const v of vox) {
      for (const [o] of off) if (label[v + o] === 1) { touching.push(v); break; }
    }
    let root = -1;
    if (touching.length) {
      for (const v of touching) { vpos(v, tmp); rx += tmp.x; ry += tmp.y; rz += tmp.z; rc++; }
      rx /= rc; ry /= rc; rz /= rc;
      let bd = 1e9;
      for (const v of touching) { vpos(v, tmp); const d = (tmp.x - rx) ** 2 + (tmp.y - ry) ** 2 + (tmp.z - rz) ** 2 - dist[v] * h * h * 0.05; if (d < bd) { bd = d; root = v; } }
    } else {
      let bd = 1e9;
      for (const v of vox) { vpos(v, tmp); const d = tmp.distanceToSquared(corePos); if (d < bd) { bd = d; root = v; } }
    }
    // medial-weighted Dijkstra inside the component
    for (const v of vox) { cost[v] = 1e9; parent[v] = -1; plen[v] = 0; }
    cost[root] = 0;
    const hp = new Heap(); hp.push(root, 0);
    let compMax = 0;
    for (const v of vox) if (dist[v] > compMax) compMax = dist[v];
    while (hp.size) {
      const v = hp.pop();
      for (const [o, w] of off) {
        const u = v + o; if (label[u] !== id) continue;
        const c = cost[v] + w * Math.pow(compMax / Math.max(0.5, dist[u]), 2);
        if (c < cost[u]) { cost[u] = c; parent[u] = v; plen[u] = plen[v] + w; hp.push(u, c); }
      }
    }
    // candidate tips: local maxima of path length
    const cands = [];
    for (const v of vox) {
      if (parent[v] < 0 && v !== root) continue;
      let isMax = true;
      for (const [o] of off) { const u = v + o; if (label[u] === id && plen[u] > plen[v] + 1e-4) { isMax = false; break; } }
      if (isMax && plen[v] >= minLen) cands.push(v);
    }
    cands.sort((a, b) => plen[b] - plen[a]);
    // bulb (thickest bit) for head detection
    let bulb = vox[0];
    for (const v of vox) if (dist[v] > dist[bulb]) bulb = v;

    let main = null;
    for (const tip of cands) {
      if (claimed[tip]) continue;
      const path = [];
      let v = tip, joinAt = -1;
      while (v >= 0) {
        path.push(v);
        if (main && claimed[v]) { joinAt = v; break; }
        v = v === root ? -1 : parent[v];
      }
      path.reverse();
      const len = plen[tip] - (joinAt >= 0 ? plen[joinAt] : 0);
      if (len < (main ? minLen * 0.8 : minLen)) continue;
      let thick = 0; for (const p of path) thick += dist[p]; thick /= path.length;
      if (thick < 1.35) continue; // a thin flap, not a limb
      const limb = {
        comp: id, tipVox: tip, rootVox: path[0],
        pts: path.map(p => vpos(p)), rad: path.map(p => Math.max(0.5, dist[p] - 0.5) * h),
        parent: main ? limbs.indexOf(main) : -1, len: len * h, isHead: false,
        bulbVox: bulb, bulbR: Math.max(0.5, dist[bulb] - 0.5) * h,
      };
      // the root of a primary limb is pushed into the torso a little so the bone anchors there
      if (!main) {
        const dirIn = limb.pts[0].clone().sub(limb.pts[Math.min(3, limb.pts.length - 1)]).normalize();
        limb.pts.unshift(limb.pts[0].clone().addScaledVector(dirIn, limb.rad[0] * 0.8));
        limb.rad.unshift(limb.rad[0]);
      }
      limbs.push(limb);
      for (const p of path) stamp(p, dist[p] + 0.8);
      if (!main) main = limb;
      if (limbs.filter(l => l.comp === id).length >= 4) break;
    }
    comp.main = main;
    if (!main) { for (const v of vox) label[v] = 1; continue; } // just a bump: belongs to the torso
    // the bulb (thickest part) is searched for in the outer part of the limb only
    const cut = 0.4 * plen[main.tipVox];
    let bv = main.tipVox;
    for (const v of vox) if ((parent[v] >= 0 || v === root) && plen[v] >= cut && dist[v] > dist[bv]) bv = v;
    for (const L of limbs) if (L.comp === id) { L.bulbVox = bv; L.bulbR = Math.max(0.5, dist[bv] - 0.5) * h; }
  }

  // ---------- head: a bulge on a narrower neck, pointing up or forwards
  let head = null, headScore = 0;
  for (const comp of comps) {
    const L = comp.main; if (!L) continue;
    const bulbCells = dist[L.bulbVox];
    if (bulbCells < Math.max(1.5, 0.26 * maxD)) continue;
    if (plen[L.bulbVox] < 0.3 * plen[L.tipVox]) continue;
    const dir = L.pts[L.pts.length - 1].clone().sub(L.pts[0]).normalize();
    if (dir.y < -0.3) continue;
    // narrowest point between the root and the bulb
    const bp = vpos(L.bulbVox); let neck = 1e9;
    for (let i = 1; i < L.pts.length; i++) { if (L.pts[i].distanceTo(bp) < L.bulbR * 0.9) break; neck = Math.min(neck, L.rad[i]); }
    const ratio = neck < 1e9 ? L.bulbR / neck : 1;
    if (ratio < 1.12 && dir.y < 0.55) continue;
    const score = bulbCells * (1 + 0.8 * Math.max(0, dir.y) + 0.3 * Math.max(0, dir.z)) * Math.min(1.6, ratio);
    if (score > headScore) { headScore = score; head = L; }
  }
  // thick leftovers that are not a head are just more body (e.g. the tapered ends of a worm)
  for (const comp of comps) {
    const L = comp.main; if (!L || L === head) continue;
    let avg = 0; for (const r of L.rad) avg += r; avg /= L.rad.length;
    if (avg >= 0.58 * S && L.len < 2.2 * S) {
      for (const v of comp.vox) label[v] = 1;
      for (let i = limbs.length - 1; i >= 0; i--) if (limbs[i].comp === comp.id) limbs.splice(i, 1);
      comp.main = null;
    }
  }
  // limb indices may have shifted: fix branch parents
  limbs.forEach(l => { if (l.parent >= 0) l.parent = limbs.findIndex(m => m.comp === l.comp && m.parent < 0); });
  if (head) { head.isHead = true; head.bulbPos = vpos(head.bulbVox); }

  // ---------- torso frame (PCA)
  const tv = [];
  for (let v = 0; v < NN; v++) if (label[v] === 1) tv.push(v);
  const O = new V3();
  for (const v of tv) O.add(vpos(v, tmp));
  O.multiplyScalar(1 / tv.length);
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const v of tv) {
    vpos(v, tmp).sub(O);
    const a = [tmp.x, tmp.y, tmp.z];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] += a[r] * a[c];
  }
  const tr = (C[0] + C[4] + C[8]) / 3;
  C[4] += tr * 0.12; // prefer an upright axis when the body is round
  let axis = new V3(0.1, 1, 0.05).normalize();
  for (let it = 0; it < 40; it++) {
    axis = new V3(C[0] * axis.x + C[1] * axis.y + C[2] * axis.z, C[3] * axis.x + C[4] * axis.y + C[5] * axis.z, C[6] * axis.x + C[7] * axis.y + C[8] * axis.z).normalize();
  }
  if (head) { if (axis.dot(head.pts[0].clone().sub(O)) < 0) axis.negate(); }
  else if (Math.abs(axis.y) > 0.35) { if (axis.y < 0) axis.negate(); }
  else if (axis.z < 0) axis.negate();
  const upright = Math.abs(axis.y) > 0.6;
  const back = (upright ? new V3(0, 0, -1) : new V3(0, 1, 0));
  back.addScaledVector(axis, -back.dot(axis));
  if (back.lengthSq() < 1e-4) back.set(0, 0, -1).addScaledVector(axis, -axis.z);
  back.normalize();
  const side = new V3().crossVectors(axis, back).normalize();
  const front = back.clone().negate();

  const proj = tv.map(v => vpos(v, tmp).sub(O).dot(axis)).sort((a, b) => a - b);
  const tmin = proj[Math.floor(proj.length * 0.02)], tmax = proj[Math.floor(proj.length * 0.98)];
  const H = Math.max(h, (tmax - tmin) / 2), tc = (tmin + tmax) / 2;
  const NBIN = 12;
  const bins2 = Array.from({ length: NBIN }, () => ({ c: new V3(), n: 0, r: 0 }));
  for (const v of tv) {
    vpos(v, tmp);
    const t = (tmp.clone().sub(O).dot(axis) - tmin) / (tmax - tmin + 1e-9);
    const b = Math.min(NBIN - 1, Math.max(0, Math.floor(t * NBIN)));
    bins2[b].c.add(tmp); bins2[b].n++;
    if (dist[v] > bins2[b].r) bins2[b].r = dist[v];
  }
  let lastC = O.clone().addScaledVector(axis, tmin), lastR = S;
  for (const b of bins2) {
    if (b.n) { b.c.multiplyScalar(1 / b.n); b.r = Math.max(0.5, b.r - 0.5) * h; lastC = b.c; lastR = b.r; }
    else { b.c.copy(lastC); b.r = lastR; }
  }
  // u in [-1, 1] along the torso
  const sampleBin = (u) => {
    const f = Math.min(NBIN - 1.001, Math.max(0, (u * 0.5 + 0.5) * NBIN - 0.5));
    const i = Math.floor(f), t = f - i;
    return { c: bins2[i].c.clone().lerp(bins2[i + 1].c, t), r: bins2[i].r * (1 - t) + bins2[i + 1].r * t };
  };
  const torso = { O: O.clone().addScaledVector(axis, tc), axis, back, side, front, H, S, upright, sampleBin };

  // ---------- distance sampling for organ fitting
  const sampleD = (p) => {
    const fx = (p.x - ox) / h - 0.5, fy = (p.y - oy) / h - 0.5, fz = (p.z - oz) / h - 0.5;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return -h;
    const tx = fx - i, ty = fy - j, tz = fz - k;
    let s = 0;
    for (let c = 0; c < 8; c++) {
      const di = c & 1, dj = (c >> 1) & 1, dk = c >> 2;
      const w = (di ? tx : 1 - tx) * (dj ? ty : 1 - ty) * (dk ? tz : 1 - tz);
      const v = I(i + di, j + dj, k + dk);
      s += w * (inside[v] ? (dist[v] - 0.5) : -0.5);
    }
    return s * h;
  };
  const gradD = (p, out) => {
    const e = h * 0.7;
    out.set(
      sampleD(tmp.set(p.x + e, p.y, p.z)) - sampleD(tmp.set(p.x - e, p.y, p.z)),
      sampleD(tmp.set(p.x, p.y + e, p.z)) - sampleD(tmp.set(p.x, p.y - e, p.z)),
      sampleD(tmp.set(p.x, p.y, p.z + e)) - sampleD(tmp.set(p.x, p.y, p.z - e)));
    const l = out.length(); if (l > 1e-9) out.multiplyScalar(1 / l); else out.copy(torso.axis);
    return out;
  };
  const isInside = (p) => {
    const i = Math.floor((p.x - ox) / h), j = Math.floor((p.y - oy) / h), k = Math.floor((p.z - oz) / h);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return false;
    return !!inside[I(i, j, k)];
  };

  // ---------- organs
  const organs = [];
  const basisQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, axis, front));
  const place = (u, x, z) => {
    const b = sampleBin(u);
    return b.c.clone().addScaledVector(side, x * b.r * 0.9).addScaledVector(front, z * b.r * 0.9);
  };
  const orgScale = Math.min(S, H * 1.1);
  for (const key of ORGAN_ORDER) {
    if (!cfg[key] || key === 'eyes') continue;
    const d = ORGAN_DEFS[key];
    const sides = d.pair ? [1, -1] : [0];
    for (const sgn of sides) {
      let p, r = d.size * orgScale, inHead = false;
      if (key === 'brain' && head) { p = head.bulbPos.clone(); r = Math.min(head.bulbR * 0.62, orgScale * 0.45); inHead = true; }
      else {
        const [u, x, z] = d.slot;
        p = place(u, sgn ? x * sgn : x, z);
      }
      organs.push({ key: key + (sgn > 0 ? 'L' : sgn < 0 ? 'R' : ''), type: key, def: d, pos: p, r, inHead, quat: basisQ.clone(), side: sgn });
    }
  }
  // relax: keep organs inside the clay and apart from each other
  const g = new V3();
  for (let it = 0; it < 60; it++) {
    for (const o of organs) {
      const need = o.r * 0.92 + h * 0.3;
      const d = sampleD(o.pos);
      if (d < need) { gradD(o.pos, g); o.pos.addScaledVector(g, Math.min(h, (need - d) * 0.5)); }
      if (o.inHead) o.pos.lerp(head.bulbPos, 0.15);
    }
    for (let a = 0; a < organs.length; a++) for (let b = a + 1; b < organs.length; b++) {
      const A = organs[a], B = organs[b];
      if (A.inHead !== B.inHead) continue;
      const dvec = B.pos.clone().sub(A.pos); const dl = dvec.length() || 1e-6;
      const ov = (A.r + B.r) * 0.86 - dl;
      if (ov > 0) {
        dvec.multiplyScalar(1 / dl);
        const wa = B.r / (A.r + B.r);
        A.pos.addScaledVector(dvec, -ov * wa * 0.5); B.pos.addScaledVector(dvec, ov * (1 - wa) * 0.5);
      }
    }
  }
  for (const o of organs) {
    const d = sampleD(o.pos);
    if (d < o.r * 0.9) o.r = Math.max(h * 0.45, d / 0.9);
  }

  // ---------- eyes
  const brain = organs.find(o => o.type === 'brain');
  if (cfg.eyes) {
    const headC = brain ? brain.pos.clone() : (head ? head.bulbPos.clone() : place(0.8, 0, 0.1));
    const headR = head ? head.bulbR : (brain ? brain.r * 1.5 : S * 0.4);
    const F = upright ? new V3(0, 0, 1) : axis.clone();
    if (head && !upright) { F.copy(head.pts[head.pts.length - 1]).sub(head.pts[0]); F.y *= 0.3; F.normalize(); }
    const U = new V3(0, 1, 0).addScaledVector(F, -F.y).normalize();
    const SX = new V3().crossVectors(F, U).normalize();
    const er = Math.max(0.05, Math.min(headR * 0.34, S * 0.2));
    for (const sgn of [1, -1]) {
      const dir = F.clone().addScaledVector(SX, 0.42 * sgn).addScaledVector(U, 0.2).normalize();
      let hit = raycastFn ? raycastFn(headC, dir) : null;
      const p = hit ? hit.clone().addScaledVector(dir, -er * 0.45) : headC.clone().addScaledVector(dir, headR * 0.9);
      const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 0, 1), dir);
      organs.push({ key: sgn > 0 ? 'eyesL' : 'eyesR', type: 'eyes', def: ORGAN_DEFS.eyes, pos: p, r: er, quat: q, inHead: !!head, side: sgn, dir });
    }
  }

  // ---------- bones
  const bones = [];
  const BS = S; // bone scale
  // spine
  const spinePts = [];
  if (cfg.spine || cfg.ribs || cfg.pelvis) {
    for (let s = 0; s <= 14; s++) {
      const u = -0.86 + s / 14 * 1.76;
      const b = sampleBin(u);
      spinePts.push(b.c.clone().addScaledVector(back, b.r * 0.58));
    }
  }
  let skull = null;
  if (cfg.skull && (brain || head)) {
    const c = head ? head.bulbPos.clone() : brain.pos.clone();
    const r = head ? Math.min(head.bulbR * 0.86, (brain ? brain.r * 1.4 : head.bulbR)) : brain.r * 1.35;
    if (brain && !head) brain.pos.copy(c);
    skull = { type: 'skull', def: BONE_DEFS.skull, c, r: Math.max(r, brain ? brain.r * 1.15 : 0), up: head ? head.pts[head.pts.length - 1].clone().sub(head.pts[0]).normalize() : axis.clone() };
    bones.push(skull);
  }
  if (cfg.spine) {
    const pts = spinePts.map(p => p.clone());
    if (head) {
      // neck runs up the head limb to the base of the skull
      const hp = head.pts; const stopR = (skull ? skull.r : head.bulbR * 0.6);
      for (let i = 1; i < hp.length; i++) {
        if (hp[i].distanceTo(head.bulbPos) < stopR * 1.05) break;
        pts.push(hp[i].clone());
      }
    }
    bones.push({ type: 'spine', def: BONE_DEFS.spine, pts: smoothLine(pts, 2), r: BS * 0.065 });
  }
  if (cfg.ribs) {
    const curves = [];
    for (let l = 0; l < 5; l++) {
      const u = 0.62 - l * 0.15;
      const b = sampleBin(u); const R = b.r * 0.8;
      const sp = sampleBin(u).c.clone().addScaledVector(back, b.r * 0.58);
      for (const sgn of [1, -1]) {
        const pts = [];
        for (let a = 0; a <= 8; a++) {
          const th = (a / 8) * (Math.PI - 0.5);
          const p = b.c.clone().addScaledVector(side, Math.sin(th) * R * sgn).addScaledVector(back, Math.cos(th) * R * 0.92).addScaledVector(axis, -Math.sin(th) * R * 0.18);
          pts.push(p);
        }
        pts[0].lerp(sp, 0.6);
        curves.push(pts);
      }
    }
    bones.push({ type: 'ribs', def: BONE_DEFS.ribs, curves, r: BS * 0.032 });
  }
  if (cfg.pelvis) {
    const b = sampleBin(-0.72);
    const pts = [];
    const R = b.r * 0.62;
    for (let a = 0; a <= 16; a++) {
      const th = -Math.PI * 0.72 + (a / 16) * Math.PI * 1.44;
      pts.push(b.c.clone().addScaledVector(side, Math.sin(th) * R).addScaledVector(back, Math.cos(th) * R * 0.8).addScaledVector(axis, Math.cos(th * 2) * R * 0.12));
    }
    bones.push({ type: 'pelvis', def: BONE_DEFS.pelvis, pts, r: BS * 0.07 });
  }
  if (cfg.limbs) {
    limbs.forEach((L, li) => {
      if (L.isHead) return;
      const pts = smoothLine(L.pts, 2);
      // pull the tip back inside the clay
      const n = pts.length;
      if (n < 2) return;
      const tipDir = pts[n - 1].clone().sub(pts[n - 2]).normalize();
      pts[n - 1].addScaledVector(tipDir, -Math.min(L.rad[L.rad.length - 1] + h * 0.5, L.len * 0.2));
      const arc = arcLengths(pts), total = arc[arc.length - 1];
      let avgR = 0; for (const r of L.rad) avgR += r; avgR /= L.rad.length;
      const segs = Math.max(1, Math.min(3, Math.round(total / Math.max(avgR * 2.6, BS * 0.4))));
      const r = Math.max(BS * 0.03, Math.min(avgR * 0.3, BS * 0.11));
      const joints = [];
      for (let s = 0; s <= segs; s++) joints.push(pointAt(pts, arc, total * s / segs));
      for (let s = 0; s < segs; s++) {
        bones.push({ type: 'limb', def: BONE_DEFS.limbs, limb: li, seg: s, a: joints[s], b: joints[s + 1], r, s0: total * s / segs, s1: total * (s + 1) / segs, linePts: pts, lineArc: arc });
      }
      L.bonePts = pts; L.boneArc = arc;
    });
  }

  // ---------- which limb each vertex belongs to (for floppy / broken limbs)
  const vertLimb = new Int16Array(pos.length / 3).fill(-1);
  const vertS = new Float32Array(pos.length / 3);
  if (limbs.length) {
    const byComp = new Map();
    limbs.forEach((L, i) => { if (!byComp.has(L.comp)) byComp.set(L.comp, []); byComp.get(L.comp).push(i); });
    const p = new V3();
    for (let i = 0; i < vertLimb.length; i++) {
      p.set(pos[i * 3] - nrm[i * 3] * h, pos[i * 3 + 1] - nrm[i * 3 + 1] * h, pos[i * 3 + 2] - nrm[i * 3 + 2] * h);
      const fi = Math.floor((p.x - ox) / h), fj = Math.floor((p.y - oy) / h), fk = Math.floor((p.z - oz) / h);
      if (fi < 0 || fj < 0 || fk < 0 || fi >= nx || fj >= ny || fk >= nz) continue;
      const lab = label[I(fi, fj, fk)];
      if (lab < 2) continue;
      const list = byComp.get(lab); if (!list) continue;
      let best = 1e9, bl = -1, bs = 0;
      for (const li of list) {
        const L = limbs[li]; const pts = L.bonePts || L.pts; const arc = L.boneArc || arcLengths(pts);
        for (let k = 0; k < pts.length; k++) { const d = pts[k].distanceToSquared(p); if (d < best) { best = d; bl = li; bs = arc[k]; } }
      }
      vertLimb[i] = bl; vertS[i] = bs;
    }
  }

  return {
    grid: { nx, ny, nz, h, ox, oy, oz, inside, dist, label },
    S, maxD, core: corePos, torso, limbs, head, organs, bones, vertLimb, vertS, sampleD, isInside,
  };
}

function smoothLine(pts, iters) {
  let p = pts.map(v => v.clone());
  for (let it = 0; it < iters; it++) {
    const q = p.map(v => v.clone());
    for (let i = 1; i < p.length - 1; i++) q[i].copy(p[i - 1]).add(p[i]).add(p[i]).add(p[i + 1]).multiplyScalar(0.25);
    p = q;
  }
  return p;
}
export function arcLengths(pts) {
  const a = [0];
  for (let i = 1; i < pts.length; i++) a.push(a[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return a;
}
export function pointAt(pts, arc, s) {
  if (s <= 0) return pts[0].clone();
  for (let i = 1; i < pts.length; i++) {
    if (arc[i] >= s) { const t = (s - arc[i - 1]) / (arc[i] - arc[i - 1] || 1); return pts[i - 1].clone().lerp(pts[i], t); }
  }
  return pts[pts.length - 1].clone();
}

export function describe(A) {
  if (!A) return [];
  const limbs = A.limbs.filter(l => !l.isHead);
  const prim = limbs.filter(l => l.parent < 0).length, branch = limbs.length - prim;
  const out = [];
  out.push(['Body', A.torso.upright ? 'upright' : 'long']);
  out.push(['Head', A.head ? 'yes' : 'none']);
  out.push(['Limbs', String(prim + branch)]);
  const nb = A.bones.reduce((n, b) => n + (b.type === 'limb' ? 1 : 0), 0);
  if (nb) out.push(['Limb bones', String(nb)]);
  return out;
}
