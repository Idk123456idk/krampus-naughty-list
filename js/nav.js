// Grid navigation for house geometry and furniture. Blender (x,y) grid -> three (x, -z).
import * as THREE from 'three';

export class NavGrid {
  constructor(g, floorY) {
    this.x0 = g.x0; this.y0 = g.y0; this.nx = g.nx; this.ny = g.ny; this.floorY = floorY;
    this.stepX = g.stepX ?? g.step; this.stepZ = g.stepZ ?? g.step;
    this.cells = new Uint8Array(this.nx * this.ny);
    g.rows.forEach((row, j) => { for (let i = 0; i < this.nx; i++) this.cells[j * this.nx + i] = row[i] === '1' ? 1 : 0; });
    // keep only the largest connected component
    const comp = new Int32Array(this.nx * this.ny).fill(-1);
    let best = -1, bestSize = 0, id = 0;
    for (let k = 0; k < this.cells.length; k++) {
      if (!this.cells[k] || comp[k] >= 0) continue;
      let size = 0; const st = [k]; comp[k] = id;
      while (st.length) {
        const c = st.pop(); size++;
        const i = c % this.nx, j = (c / this.nx) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= this.nx || b >= this.ny) continue;
          const n = b * this.nx + a; if (this.cells[n] && comp[n] < 0) { comp[n] = id; st.push(n); }
        }
      }
      if (size > bestSize) { bestSize = size; best = id; }
      id++;
    }
    this.walk = new Uint8Array(this.cells.length);
    for (let k = 0; k < this.cells.length; k++) this.walk[k] = comp[k] === best ? 1 : 0;
    this.walkList = []; for (let k = 0; k < this.walk.length; k++) if (this.walk[k]) this.walkList.push(k);
  }
  cellOf(x, z) { return [Math.floor((x - this.x0) / this.stepX), Math.floor((-z - this.y0) / this.stepZ)]; }
  center(i, j, out = new THREE.Vector3()) { return out.set(this.x0 + (i + 0.5) * this.stepX, this.floorY, -(this.y0 + (j + 0.5) * this.stepZ)); }
  ok(i, j) { return i >= 0 && j >= 0 && i < this.nx && j < this.ny && this.walk[j * this.nx + i] === 1; }
  solid(i, j) { return !(i >= 0 && j >= 0 && i < this.nx && j < this.ny && this.cells[j * this.nx + i] === 1); }
  nearest(x, z, maxR = 40) {
    const [ci, cj] = this.cellOf(x, z);
    if (this.ok(ci, cj)) return [ci, cj];
    for (let r = 1; r < maxR; r++) {
      let best = null, bd = 1e9;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (this.ok(ci + di, cj + dj)) { const d = di * di + dj * dj; if (d < bd) { bd = d; best = [ci + di, cj + dj]; } }
      }
      if (best) return best;
    }
    return null;
  }
  nearestPoint(x, z) { const c = this.nearest(x, z); return c ? this.center(c[0], c[1]) : null; }
  randomPoint() { const k = this.walkList[(Math.random() * this.walkList.length) | 0]; return this.center(k % this.nx, (k / this.nx) | 0); }
  // line of sight across the grid (blocked by walls/furniture cells)
  los(ax, az, bx, bz, useWalk = false) {
    let [x0, y0] = this.cellOf(ax, az); const [x1, y1] = this.cellOf(bx, bz);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, n = 0;
    while (true) {
      if (useWalk && !this.ok(x0, y0)) return false;
      if (!useWalk && n > 1 && !(x0 === x1 && y0 === y1) && this.solid(x0, y0)) return false;
      if (x0 === x1 && y0 === y1) return true;
      const e2 = 2 * err;
      if (useWalk && e2 >= dy && e2 <= dx && (!this.ok(x0 + sx, y0) || !this.ok(x0, y0 + sy))) return false;
      if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; }
      if (++n > 400) return true;
    }
  }
  path(from, to) {
    const s = this.nearest(from.x, from.z), e = this.nearest(to.x, to.z);
    if (!s || !e) return null;
    const nx = this.nx, start = s[1] * nx + s[0], goal = e[1] * nx + e[0];
    const g = new Float32Array(this.walk.length).fill(1e9), came = new Int32Array(this.walk.length).fill(-1), closed = new Uint8Array(this.walk.length);
    const open = [start]; g[start] = 0;
    const h = (k) => { const i = k % nx, j = (k / nx) | 0; const di = Math.abs(i - e[0]), dj = Math.abs(j - e[1]); return Math.max(di, dj) + 0.414 * Math.min(di, dj); };
    const f = new Float32Array(this.walk.length).fill(1e9); f[start] = h(start);
    let iter = 0;
    while (open.length && iter++ < 20000) {
      let bi = 0; for (let q = 1; q < open.length; q++) if (f[open[q]] < f[open[bi]]) bi = q;
      const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (cur === goal) break;
      closed[cur] = 1;
      const ci = cur % nx, cj = (cur / nx) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = ci + di, b = cj + dj; if (!this.ok(a, b)) continue;
        if (di && dj && (!this.ok(ci + di, cj) || !this.ok(ci, cj + dj))) continue;
        const n = b * nx + a; if (closed[n]) continue;
        const ng = g[cur] + (di && dj ? 1.414 : 1);
        if (ng < g[n]) { g[n] = ng; f[n] = ng + h(n); came[n] = cur; if (!open.includes(n)) open.push(n); }
      }
    }
    if (came[goal] < 0 && goal !== start) return null;
    const cells = []; for (let k = goal; k >= 0; k = came[k]) { cells.push(k); if (k === start) break; }
    cells.reverse();
    const pts = cells.map(k => this.center(k % nx, (k / nx) | 0));
    // string-pull smoothing
    const out = [pts[0]]; let a = 0;
    while (a < pts.length - 1) {
      let b = pts.length - 1;
      while (b > a + 1 && !this.los(pts[a].x, pts[a].z, pts[b].x, pts[b].z, true)) b--;
      out.push(pts[b]); a = b;
    }
    return out;
  }
}
