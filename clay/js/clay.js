// The sculptable clay: an indexed icosphere plus brush operations.
import * as THREE from 'three';

export function icosphere(detail, radius = 1) {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [];
  const add = (x, y, z) => { const l = Math.hypot(x, y, z); v.push(x / l, y / l, z / l); return v.length / 3 - 1; };
  [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
   [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].forEach(p => add(...p));
  let f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let d = 0; d < detail; d++) {
    const cache = new Map(), nf = [];
    const mid = (a, b) => {
      const k = a < b ? a * 1e6 + b : b * 1e6 + a;
      let m = cache.get(k);
      if (m === undefined) {
        m = add(v[a * 3] + v[b * 3], v[a * 3 + 1] + v[b * 3 + 1], v[a * 3 + 2] + v[b * 3 + 2]);
        cache.set(k, m);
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
  return { pos, idx: new Uint32Array(f) };
}

// Compressed neighbour lists
export function adjacency(n, idx) {
  const sets = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    sets[a].add(b); sets[a].add(c); sets[b].add(a); sets[b].add(c); sets[c].add(a); sets[c].add(b);
  }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + sets[i].size;
  const list = new Uint32Array(start[n]);
  for (let i = 0; i < n; i++) { let k = start[i]; for (const j of sets[i]) list[k++] = j; }
  return { start, list };
}

const falloff = (d, r) => { if (d >= r) return 0; const x = d / r; const s = 1 - x * x; return s * s; };

export class Clay {
  constructor(detail = 5) {
    const { pos, idx } = icosphere(detail, 1);
    this.n = pos.length / 3;
    this.idx = idx;
    this.home = pos.slice();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.computeVertexNormals();
    this.pos = this.geo.attributes.position.array;
    this.nrm = this.geo.attributes.normal.array;
    this.adj = adjacency(this.n, idx);
    this.undoStack = [];
    this.mirror = true;
    this.tmpW = new Float32Array(this.n);
    this.stroke = null;
  }

  reset() { this.pos.set(this.home); this.changed(); }
  setPositions(arr) { if (arr.length === this.pos.length) { this.pos.set(arr); this.changed(); } }

  changed() {
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.geo.attributes.normal.needsUpdate = true;
    this.geo.computeBoundingSphere();
    this.geo.boundingBox = null;
  }

  pushUndo() {
    this.undoStack.push(this.pos.slice());
    if (this.undoStack.length > 30) this.undoStack.shift();
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.pos.set(s); this.changed(); return true;
  }

  // weights from a brush centre (and its mirror), returns list of affected verts
  gather(cx, cy, cz, r) {
    const p = this.pos, out = [], mir = this.mirror;
    const r2 = r * r;
    for (let i = 0; i < this.n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const dy = y - cy, dz = z - cz;
      const dyz = dy * dy + dz * dz;
      if (dyz > r2) continue;
      let w1 = 0, w2 = 0;
      const dx1 = x - cx;
      if (dx1 * dx1 + dyz < r2) w1 = falloff(Math.sqrt(dx1 * dx1 + dyz), r);
      if (mir) { const dx2 = x + cx; if (dx2 * dx2 + dyz < r2) w2 = falloff(Math.sqrt(dx2 * dx2 + dyz), r); }
      if (w1 > 0 || w2 > 0) out.push(i, w1, w2);
    }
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
    this.stroke = { g, orig };
  }
  moveGrab(dx, dy, dz) {
    const s = this.stroke; if (!s) return;
    const { g, orig } = s, p = this.pos;
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k], w1 = g[k + 1], w2 = g[k + 2];
      p[i * 3] = orig[k] + w1 * dx - w2 * dx;
      p[i * 3 + 1] = orig[k + 1] + (w1 + w2) * dy;
      p[i * 3 + 2] = orig[k + 2] + (w1 + w2) * dz;
    }
    this.changed();
  }
  endGrab() {
    const s = this.stroke; this.stroke = null;
    if (!s) return;
    // relax the stretched patch tangentially so triangles spread along the new shape
    const set = new Uint8Array(this.n);
    for (let k = 0; k < s.g.length; k += 3) set[s.g[k]] = 1;
    this.relax(set, 6, 0.5);
    this.changed();
  }

  // tangential relaxation (keeps volume, evens triangle sizes)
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

  // ---- Add / Carve: move along the normal
  inflate(hit, r, amount) {
    const g = this.gather(hit.x, hit.y, hit.z, r), p = this.pos, nr = this.nrm;
    for (let k = 0; k < g.length; k += 3) {
      const i = g[k], w = Math.max(g[k + 1], g[k + 2]) * amount;
      p[i * 3] += nr[i * 3] * w; p[i * 3 + 1] += nr[i * 3 + 1] * w; p[i * 3 + 2] += nr[i * 3 + 2] * w;
    }
    // light smoothing of the affected area keeps the clay from getting spiky
    this.smoothList(g, 0.12);
    this.changed();
  }

  // ---- Smooth: Laplacian towards neighbour average
  smooth(hit, r, amount) {
    const g = this.gather(hit.x, hit.y, hit.z, r);
    this.smoothList(g, amount);
    this.changed();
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
    this.changed();
  }

  // scripted helpers for preset shapes
  surfacePoint(dir) {
    // farthest vertex along a direction (good enough as a "surface hit")
    const d = new THREE.Vector3(...dir).normalize();
    let best = -1e9, bi = 0; const p = this.pos;
    for (let i = 0; i < this.n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      const s = (x * d.x + y * d.y + z * d.z) / l * 3 + l * 0.0;
      if (s > best) { best = s; bi = i; }
    }
    return new THREE.Vector3(p[bi * 3], p[bi * 3 + 1], p[bi * 3 + 2]);
  }
  nearest(x, y, z) {
    let best = 1e9, bi = 0; const p = this.pos;
    for (let i = 0; i < this.n; i++) {
      const d = (p[i * 3] - x) ** 2 + (p[i * 3 + 1] - y) ** 2 + (p[i * 3 + 2] - z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return new THREE.Vector3(p[bi * 3], p[bi * 3 + 1], p[bi * 3 + 2]);
  }
  // pull the clay nearest to `at` by `delta`
  pullAt(at, r, delta, steps = 6) {
    const h = this.nearest(...at);
    this.beginGrab(h, r);
    for (let s = 1; s <= steps; s++) this.moveGrab(delta[0] * s / steps, delta[1] * s / steps, delta[2] * s / steps);
    this.endGrab();
  }
  // grow a round lump centred inside the clay at `c`
  bulb(c, r, amount, times) {
    const v = new THREE.Vector3(...c);
    for (let i = 0; i < times; i++) this.inflate(v, r, amount);
  }
  scriptPull(dir, r, delta, steps = 6) {
    const h = this.surfacePoint(dir);
    this.beginGrab(h, r);
    for (let s = 1; s <= steps; s++) this.moveGrab(delta[0] * s / steps, delta[1] * s / steps, delta[2] * s / steps);
    this.endGrab();
  }
  scriptInflate(dir, r, amount, times = 6) {
    for (let i = 0; i < times; i++) this.inflate(this.surfacePoint(dir), r, amount);
  }

  volume() {
    const p = this.pos, f = this.idx; let v = 0;
    for (let i = 0; i < f.length; i += 3) {
      const a = f[i] * 3, b = f[i + 1] * 3, c = f[i + 2] * 3;
      v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return v / 6;
  }
}
