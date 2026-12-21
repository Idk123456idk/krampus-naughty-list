// The sculptable clay: an indexed icosphere plus brush operations.
import * as THREE from 'three';

// Returns positions, faces and, for the last subdivision, the two parent
// vertices of every vertex it added (vertices before `nPrev` are the coarser sphere).
export function icosphere(detail, radius = 1) {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [];
  const add = (x, y, z) => { const l = Math.hypot(x, y, z); v.push(x / l, y / l, z / l); return v.length / 3 - 1; };
  [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
   [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].forEach(p => add(...p));
  let f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  let parents = [], nPrev = 12;
  for (let d = 0; d < detail; d++) {
    const cache = new Map(), nf = [];
    const last = d === detail - 1;
    if (last) nPrev = v.length / 3;
    const mid = (a, b) => {
      const k = a < b ? a * 1e6 + b : b * 1e6 + a;
      let m = cache.get(k);
      if (m === undefined) {
        m = add(v[a * 3] + v[b * 3], v[a * 3 + 1] + v[b * 3 + 1], v[a * 3 + 2] + v[b * 3 + 2]);
        cache.set(k, m);
        if (last) parents.push(a, b);
      }
      return m;
    };
    for (let i = 0; i < f.length; i += 3) {
      const a = f[i], b = f[i + 1], c = f[i + 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      nf.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    f = nf;
  }
  // make sure faces wind outward
  const [a, b, c] = [f[0] * 3, f[1] * 3, f[2] * 3];
  const e1 = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]];
  const e2 = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  if (n[0] * v[a] + n[1] * v[a + 1] + n[2] * v[a + 2] < 0) {
    for (let i = 0; i < f.length; i += 3) { const s = f[i + 1]; f[i + 1] = f[i + 2]; f[i + 2] = s; }
  }
  const pos = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) pos[i] = v[i] * radius;
  return { pos, idx: new Uint32Array(f), parents: new Uint32Array(parents), nPrev };
}

// compressed lists: neighbours of each vertex, and faces of each vertex
export function adjacency(n, idx) {
  const sets = Array.from({ length: n }, () => new Set());
  const fcount = new Uint32Array(n + 1);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    sets[a].add(b); sets[a].add(c); sets[b].add(a); sets[b].add(c); sets[c].add(a); sets[c].add(b);
    fcount[a + 1]++; fcount[b + 1]++; fcount[c + 1]++;
  }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + sets[i].size;
  const list = new Uint32Array(start[n]);
  for (let i = 0; i < n; i++) { let k = start[i]; for (const j of sets[i]) list[k++] = j; }
  for (let i = 0; i < n; i++) fcount[i + 1] += fcount[i];
  const fstart = fcount.slice(), fill = fcount.slice(0, n), flist = new Uint32Array(idx.length);
  for (let t = 0; t < idx.length / 3; t++) for (let k = 0; k < 3; k++) { const vtx = idx[t * 3 + k]; flist[fill[vtx]++] = t; }
  return { start, list, fstart, flist };
}

const falloff = (d, r) => { if (d >= r) return 0; const x = d / r; const s = 1 - x * x; return s * s; };

export class Clay {
  constructor(detail = 6) {
    const { pos, idx, parents, nPrev } = icosphere(detail, 1);
    this.detail = detail;
    this.n = pos.length / 3;
    this.nCoarse = nPrev;
    this.parents = parents;
    this.idx = idx;
    this.home = pos.slice();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.pos = this.geo.attributes.position.array;
    this.nrm = this.geo.attributes.normal.array;
    this.fn = new Float32Array(idx.length); // per-face normals (area weighted)
    this.adj = adjacency(this.n, idx);
    this.undoStack = [];
    this.mirror = true;
    this.stroke = null;
    // per-vertex scratch
    this.reachA = new Uint32Array(this.n); this.reachB = new Uint32Array(this.n);
    this.mark = new Uint32Array(this.n); this.inList = new Uint32Array(this.n); this.stampN = 1;
    this.fmark = new Uint32Array(idx.length / 3);
    // exact mirror partner of every vertex (the sphere is symmetric across x = 0)
    this.mirrorIdx = new Int32Array(this.n).fill(-1);
    this.side = new Int8Array(this.n);
    const key = (x, y, z) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    const map = new Map();
    for (let i = 0; i < this.n; i++) map.set(key(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), i);
    for (let i = 0; i < this.n; i++) {
      const j = map.get(key(-pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
      if (j !== undefined) this.mirrorIdx[i] = j;
      this.side[i] = Math.abs(pos[i * 3]) < 1e-6 ? 0 : Math.sign(pos[i * 3]);
    }
    this.changed();
  }

  reset() { this.pos.set(this.home); this.changed(); }
  setPositions(arr) {
    if (arr.length === this.pos.length) { this.pos.set(arr); this.changed(); return true; }
    if (arr.length === this.nCoarse * 3) { this.upgradeFrom(arr); return true; }
    return false;
  }
  // a save from the coarser sphere: new vertices start at the middle of their parents
  upgradeFrom(coarse) {
    const p = this.pos, P = this.parents, nc = this.nCoarse;
    p.set(coarse, 0);
    for (let i = nc; i < this.n; i++) {
      const a = P[(i - nc) * 2], b = P[(i - nc) * 2 + 1];
      for (let k = 0; k < 3; k++) p[i * 3 + k] = (p[a * 3 + k] + p[b * 3 + k]) / 2;
    }
    this.changed();
    const g = [];
    for (let i = nc; i < this.n; i++) g.push(i, 1, 0);
    this.smoothList(g, 0.5);
    this.changed();
  }

  // ---- normals
  faceNormal(t) {
    const p = this.pos, f = this.idx, fn = this.fn;
    const a = f[t * 3] * 3, b = f[t * 3 + 1] * 3, c = f[t * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    fn[t * 3] = uy * vz - uz * vy; fn[t * 3 + 1] = uz * vx - ux * vz; fn[t * 3 + 2] = ux * vy - uy * vx;
  }
  vertexNormal(i) {
    const { fstart, flist } = this.adj, fn = this.fn, nr = this.nrm;
    let x = 0, y = 0, z = 0;
    for (let k = fstart[i]; k < fstart[i + 1]; k++) { const t = flist[k] * 3; x += fn[t]; y += fn[t + 1]; z += fn[t + 2]; }
    const l = Math.hypot(x, y, z) || 1;
    nr[i * 3] = x / l; nr[i * 3 + 1] = y / l; nr[i * 3 + 2] = z / l;
  }
  changed() {
    const nt = this.idx.length / 3;
    for (let t = 0; t < nt; t++) this.faceNormal(t);
    for (let i = 0; i < this.n; i++) this.vertexNormal(i);
    this.flush();
  }
  // only the faces and normals around the given vertices
  changedLocal(verts) {
    const { fstart, flist } = this.adj, f = this.idx;
    const s = ++this.stampN, touched = [];
    for (const i of verts) for (let k = fstart[i]; k < fstart[i + 1]; k++) {
      const t = flist[k];
      if (this.fmark[t] === s) continue;
      this.fmark[t] = s; this.faceNormal(t);
      for (let m = 0; m < 3; m++) { const vtx = f[t * 3 + m]; if (this.mark[vtx] !== s) { this.mark[vtx] = s; touched.push(vtx); } }
    }
    for (const i of touched) this.vertexNormal(i);
    this.flush();
  }
  flush() {
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.computeBoundingSphere();
    this.geo.boundingBox = null;
  }

  pushUndo() {
    this.undoStack.push(this.pos.slice());
    if (this.undoStack.length > 20) this.undoStack.shift();
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.pos.set(s); this.changed(); return true;
  }

  nearestIndex(x, y, z) {
    let best = 1e9, bi = 0; const p = this.pos;
    for (let i = 0; i < this.n; i++) {
      const d = (p[i * 3] - x) ** 2 + (p[i * 3 + 1] - y) ** 2 + (p[i * 3 + 2] - z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return bi;
  }

  // Walk the surface outwards from the vertex under the finger, only through clay
  // inside the brush. Clay that is merely close (the other leg, an arm against the body)
  // is not picked up. Returns a flat list [vertex, weight, mirrorWeight, ...].
  gather(cx, cy, cz, r) {
    const sl = ++this.stampN, list = [];
    const p = this.pos, { start, list: nb } = this.adj;
    const walk = (seed, x0, reach, st) => {
      const q = [seed]; reach[seed] = st;
      while (q.length) {
        const i = q.pop();
        const d = Math.hypot(p[i * 3] - x0, p[i * 3 + 1] - cy, p[i * 3 + 2] - cz);
        if (d >= r && i !== seed) continue;
        if (this.inList[i] !== sl) { this.inList[i] = sl; list.push(i); }
        for (let k = start[i]; k < start[i + 1]; k++) { const j = nb[k]; if (reach[j] !== st) { reach[j] = st; q.push(j); } }
      }
    };
    const sA = ++this.stampN, sB = ++this.stampN;
    walk(this.nearestIndex(cx, cy, cz), cx, this.reachA, sA);
    if (this.mirror) walk(this.nearestIndex(-cx, cy, cz), -cx, this.reachB, sB);
    const out = new Array(list.length * 3);
    for (let k = 0; k < list.length; k++) {
      const i = list[k], x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      out[k * 3] = i;
      out[k * 3 + 1] = this.reachA[i] === sA ? falloff(Math.hypot(x - cx, y - cy, z - cz), r) : 0;
      out[k * 3 + 2] = this.mirror && this.reachB[i] === sB ? falloff(Math.hypot(x + cx, y - cy, z - cz), r) : 0;
    }
    return out;
  }

  // keep both halves exact mirror images and never let one side cross the middle
  symmetrize(verts) {
    if (!this.mirror) return;
    const p = this.pos, M = this.mirrorIdx, sd = this.side;
    const s = ++this.stampN;
    for (const i of verts) {
      const j = M[i];
      if (j < 0 || this.mark[i] === s) continue;
      this.mark[i] = s; this.mark[j] = s;
      if (i === j) { p[i * 3] = 0; continue; }
      const xi = sd[i] * Math.max(0, (p[i * 3] * sd[i] - p[j * 3] * sd[i]) / 2);
      const y = (p[i * 3 + 1] + p[j * 3 + 1]) / 2, z = (p[i * 3 + 2] + p[j * 3 + 2]) / 2;
      p[i * 3] = xi; p[j * 3] = -xi;
      p[i * 3 + 1] = p[j * 3 + 1] = y; p[i * 3 + 2] = p[j * 3 + 2] = z;
    }
  }
  withMirrors(g) {
    const out = [];
    for (let k = 0; k < g.length; k += 3) { out.push(g[k]); if (this.mirror && this.mirrorIdx[g[k]] >= 0) out.push(this.mirrorIdx[g[k]]); }
    return out;
  }

  // ---- Pull: drag a patch of clay with the finger
  beginGrab(hit, r) {
    const g = this.gather(hit.x, hit.y, hit.z, r);
    const orig = new Float32Array(g.length);
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k];
      orig[k] = this.pos[i * 3]; orig[k + 1] = this.pos[i * 3 + 1]; orig[k + 2] = this.pos[i * 3 + 2];
    }
    this.stroke = { g, orig, verts: this.withMirrors(g) };
  }
  moveGrab(dx, dy, dz) {
    const s = this.stroke; if (!s) return;
    const { g, orig } = s, p = this.pos;
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k], w1 = g[k + 1], w2 = g[k + 2];
      // where both brushes overlap (near the middle) the move is not doubled
      const sum = w1 + w2, f = sum > 0 ? Math.max(w1, w2) / sum : 0;
      p[i * 3] = orig[k] + (w1 - w2) * f * dx;
      p[i * 3 + 1] = orig[k + 1] + sum * f * dy;
      p[i * 3 + 2] = orig[k + 2] + sum * f * dz;
    }
    this.symmetrize(s.verts);
    this.changedLocal(s.verts);
  }
  endGrab() {
    const s = this.stroke; this.stroke = null;
    if (!s) return;
    // relax the stretched patch along the surface so triangles spread over the new shape
    const set = new Uint8Array(this.n);
    for (const i of s.verts) set[i] = 1;
    this.relax(set, 6, 0.5);
    this.symmetrize(s.verts);
    this.changed();
  }

  // tangential relaxation (keeps the shape, evens out triangle sizes)
  relax(mask, iters, amt) {
    const p = this.pos, nr = this.nrm, { start, list } = this.adj;
    const tmp = new Float32Array(this.n * 3);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < this.n; i++) {
        if (!mask[i]) continue;
        let ax = 0, ay = 0, az = 0; const c = start[i + 1] - start[i];
        for (let k = start[i]; k < start[i + 1]; k++) { const j = list[k]; ax += p[j * 3]; ay += p[j * 3 + 1]; az += p[j * 3 + 2]; }
        ax = ax / c - p[i * 3]; ay = ay / c - p[i * 3 + 1]; az = az / c - p[i * 3 + 2];
        const nx = nr[i * 3], ny = nr[i * 3 + 1], nz = nr[i * 3 + 2];
        const d = ax * nx + ay * ny + az * nz;
        tmp[i * 3] = (ax - d * nx) * amt; tmp[i * 3 + 1] = (ay - d * ny) * amt; tmp[i * 3 + 2] = (az - d * nz) * amt;
      }
      for (let i = 0; i < this.n; i++) {
        if (!mask[i]) continue;
        p[i * 3] += tmp[i * 3]; p[i * 3 + 1] += tmp[i * 3 + 1]; p[i * 3 + 2] += tmp[i * 3 + 2];
      }
    }
  }

  // ---- Add / Carve: move along the normal. Only clay facing the brush is moved,
  // so the far side of a thin limb is not pushed through.
  inflate(hit, r, amount, hitN = null) {
    const g = this.gather(hit.x, hit.y, hit.z, r), p = this.pos, nr = this.nrm;
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k];
      let w1 = g[k + 1], w2 = g[k + 2];
      if (hitN) {
        const nx = nr[i * 3], ny = nr[i * 3 + 1], nz = nr[i * 3 + 2];
        const f1 = nx * hitN.x + ny * hitN.y + nz * hitN.z, f2 = -nx * hitN.x + ny * hitN.y + nz * hitN.z;
        w1 *= Math.min(1, Math.max(0, (f1 + 0.1) / 0.5));
        w2 *= Math.min(1, Math.max(0, (f2 + 0.1) / 0.5));
      }
      const w = Math.max(w1, w2) * amount;
      g[k + 1] = w1; g[k + 2] = w2;
      p[i * 3] += nr[i * 3] * w; p[i * 3 + 1] += nr[i * 3 + 1] * w; p[i * 3 + 2] += nr[i * 3 + 2] * w;
    }
    // light smoothing keeps the clay from getting spiky
    this.smoothList(g, 0.12);
    const verts = this.withMirrors(g);
    this.symmetrize(verts);
    this.changedLocal(verts);
  }

  // ---- Smooth: Laplacian towards neighbour average
  smooth(hit, r, amount) {
    const g = this.gather(hit.x, hit.y, hit.z, r);
    this.smoothList(g, amount);
    const verts = this.withMirrors(g);
    this.symmetrize(verts);
    this.changedLocal(verts);
  }
  smoothList(g, amount) {
    const p = this.pos, { start, list } = this.adj;
    const tgt = new Float32Array(g.length);
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k];
      let ax = 0, ay = 0, az = 0; const c = start[i + 1] - start[i];
      for (let m = start[i]; m < start[i + 1]; m++) { const j = list[m]; ax += p[j * 3]; ay += p[j * 3 + 1]; az += p[j * 3 + 2]; }
      tgt[k] = ax / c; tgt[k + 1] = ay / c; tgt[k + 2] = az / c;
    }
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k], w = Math.min(1, Math.max(g[k + 1], g[k + 2]) * amount);
      p[i * 3] += (tgt[k] - p[i * 3]) * w;
      p[i * 3 + 1] += (tgt[k + 1] - p[i * 3 + 1]) * w;
      p[i * 3 + 2] += (tgt[k + 2] - p[i * 3 + 2]) * w;
    }
  }

  smoothAll(amount, iters = 1) {
    const all = [];
    for (let i = 0; i < this.n; i++) all.push(i, 1, 0);
    for (let k = 0; k < iters; k++) this.smoothList(all, amount);
    if (this.mirror) this.symmetrize(Array.from({ length: this.n }, (_, i) => i));
    this.changed();
  }

  // ---- scripted helpers for preset shapes
  nearest(x, y, z) {
    const i = this.nearestIndex(x, y, z), p = this.pos;
    return new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  }
  pullAt(at, r, delta, steps = 6) {
    const h = this.nearest(...at);
    this.beginGrab(h, r);
    for (let s = 1; s <= steps; s++) this.moveGrab(delta[0] * s / steps, delta[1] * s / steps, delta[2] * s / steps);
    this.endGrab();
  }
  bulb(c, r, amount, times) {
    const v = new THREE.Vector3(...c);
    for (let i = 0; i < times; i++) this.inflate(v, r, amount);
  }
}
