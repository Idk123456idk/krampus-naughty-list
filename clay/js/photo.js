// Picture to clay: cut the creature out of its background, then blow the
// outline up into a rounded body (every point of the outline becomes a ball as
// thick as it is far from the edge) and let the clay sphere grow into it.

const MAX_SIDE = 150;

export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, h);
      resolve({ img, data: g.getImageData(0, 0, w, h), w, h });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be opened as a picture')); };
    img.src = url;
  });
}

// ---------------------------------------------------------------- cut-out
// tol 0..1: how different from the background colours a pixel must be to count as creature
export function segment(imageData, tol = 0.5) {
  const { width: w, height: h, data: d } = imageData, N = w * h;
  let transparent = 0;
  for (let i = 0; i < N; i++) if (d[i * 4 + 3] < 200) transparent++;
  let fg = new Uint8Array(N);
  if (transparent > N * 0.03) {
    for (let i = 0; i < N; i++) fg[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  } else {
    // background colours: cluster the border pixels
    const border = [];
    for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
    for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
    const col = i => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    const dist = (a, b) => Math.sqrt(2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2) / 3;
    let C = [0, 0.33, 0.66, 0.9].map(f => col(border[Math.floor(f * border.length)]));
    let count = [];
    for (let it = 0; it < 8; it++) {
      const sum = C.map(() => [0, 0, 0]); count = C.map(() => 0);
      for (const i of border) {
        const c = col(i); let best = 0, bd = 1e9;
        for (let k = 0; k < C.length; k++) { const dd = dist(c, C[k]); if (dd < bd) { bd = dd; best = k; } }
        sum[best][0] += c[0]; sum[best][1] += c[1]; sum[best][2] += c[2]; count[best]++;
      }
      C = C.map((c, k) => count[k] ? sum[k].map(v => v / count[k]) : c);
    }
    const bg = C.filter((_, k) => count[k] > border.length * 0.08);
    const T = 18 + tol * 90;
    const near = i => { const c = col(i); let bd = 1e9; for (const b of bg) bd = Math.min(bd, dist(c, b)); return bd < T; };
    // flood the background in from the edges
    const isBg = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
    for (const i of border) if (!isBg[i] && near(i)) { isBg[i] = 1; q[qt++] = i; }
    while (qh < qt) {
      const i = q[qh++], x = i % w, y = (i - x) / w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && !isBg[j] && near(j)) { isBg[j] = 1; q[qt++] = j; }
    }
    for (let i = 0; i < N; i++) fg[i] = isBg[i] ? 0 : 1;
  }
  // tidy: open by one pixel, keep the biggest piece, fill holes
  fg = dilate(erode(fg, w, h), w, h);
  fg = biggest(fg, w, h);
  fg = fillHoles(fg, w, h);
  let area = 0; for (let i = 0; i < N; i++) area += fg[i];
  return { mask: fg, w, h, area, frac: area / N };
}

function erode(m, w, h) {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    o[i] = m[i] && x > 0 && x < w - 1 && y > 0 && y < h - 1 && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] ? 1 : 0;
  }
  return o;
}
function dilate(m, w, h) {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    o[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]) ? 1 : 0;
  }
  return o;
}
function biggest(m, w, h) {
  const lab = new Int32Array(m.length).fill(-1), q = new Int32Array(m.length);
  let best = -1, bestN = 0, id = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || lab[s] >= 0) continue;
    let qh = 0, qt = 0; q[qt++] = s; lab[s] = id;
    while (qh < qt) {
      const i = q[qh++], x = i % w, y = (i - x) / w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && m[j] && lab[j] < 0) { lab[j] = id; q[qt++] = j; }
    }
    if (qt > bestN) { bestN = qt; best = id; }
    id++;
  }
  const o = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) o[i] = lab[i] === best ? 1 : 0;
  return o;
}
function fillHoles(m, w, h) {
  const out = new Uint8Array(m.length), q = new Int32Array(m.length); let qh = 0, qt = 0;
  const seen = new Uint8Array(m.length);
  const push = i => { if (!m[i] && !seen[i]) { seen[i] = 1; q[qt++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) {
    const i = q[qh++], x = i % w, y = (i - x) / w;
    if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (y > 0) push(i - w); if (y < h - 1) push(i + w);
  }
  for (let i = 0; i < m.length; i++) out[i] = seen[i] ? 0 : 1;
  return out;
}

// how mirror-like the outline is left to right (1 = perfectly symmetric)
export function symmetry(seg) {
  const { mask: m, w, h } = seg;
  let sx = 0, n = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) { sx += i % w; n++; }
  if (!n) return 0;
  const cx = sx / n;
  let both = 0, either = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = m[y * w + x], xm = Math.round(2 * cx - x);
    const b = xm >= 0 && xm < w ? m[y * w + xm] : 0;
    if (a && b) both++; if (a || b) either++;
  }
  return both / either;
}

// ---------------------------------------------------------------- distances
// exact squared Euclidean distance transform (Felzenszwalb & Huttenlocher)
function edt1(f, n, out, v, z) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; out[q] = (q - v[k]) ** 2 + f[v[k]]; }
}
function edt(isFeature, w, h) {
  const INF = 1e10, D = new Float64Array(w * h);
  const n = Math.max(w, h), f = new Float64Array(n), o = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = isFeature[y * w + x] ? 0 : INF;
    edt1(f, h, o, v, z);
    for (let y = 0; y < h; y++) D[y * w + x] = o[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = D[y * w + x];
    edt1(f, w, o, v, z);
    for (let x = 0; x < w; x++) D[y * w + x] = Math.sqrt(o[x]);
  }
  return D;
}

// ---------------------------------------------------------------- the 3D shape
// view: 'side' (the picture is the creature's profile) or 'front' (mirrored left/right)
export function makeShape(seg, view) {
  // crop with a margin
  let x0 = seg.w, y0 = seg.h, x1 = 0, y1 = 0;
  for (let y = 0; y < seg.h; y++) for (let x = 0; x < seg.w; x++) if (seg.mask[y * seg.w + x]) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const P = 3, w = x1 - x0 + 1 + 2 * P, h = y1 - y0 + 1 + 2 * P;
  let m = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[(y - y0 + P) * w + (x - x0 + P)] = seg.mask[y * seg.w + x];
  let cx = 0, n = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) { cx += i % w; n++; }
  cx /= n;
  if (view === 'front') {
    // make the outline symmetric about its middle
    const o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const xm = Math.round(2 * cx - x);
      o[y * w + x] = m[y * w + x] || (xm >= 0 && xm < w && m[y * w + xm]) ? 1 : 0;
    }
    m = o;
  }
  const S = { w, h, mask: m, view };
  fields(S);
  // world scale: the longest side of the creature becomes ~3.4 units
  const s = 3.4 / Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const cy = (h - 1) / 2;
  if (view === 'front') cx = Math.round(cx * 2) / 2;
  return Object.assign(S, { s, cx, cy, depth: view === 'side' ? 0.75 : 0.72 });
}

// distance inside / outside the outline and the blown-up thickness H
function fields(S) {
  const { w, h, mask: m } = S;
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) outside[i] = m[i] ? 0 : 1;
  const din = edt(outside, w, h), dout = edt(m, w, h);
  // H(q) = max over p of d(p)^2 - |p - q|^2  -> thickness h(q) = sqrt(H)
  const R = new Float64Array(w * h), H = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = -1e9;
    for (let px = 0; px < w; px++) {
      const dd = din[y * w + px] - 0.5; if (dd <= 0) continue;
      const v = dd * dd - (px - x) * (px - x); if (v > best) best = v;
    }
    R[y * w + x] = best;
  }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    let best = -1e9;
    for (let py = 0; py < h; py++) { const v = R[py * w + x] - (py - y) * (py - y); if (v > best) best = v; }
    H[y * w + x] = best > 0 ? Math.sqrt(best) : 0;
  }
  // soften the pixel steps
  for (let pass = 0; pass < 2; pass++) {
    const T = H.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; if (!T[i]) continue;
      let sum = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { sum += T[i + dy * w + dx]; c++; }
      H[i] = sum / c;
    }
  }
  let hmax = 0, hx = 0, hy = 0;
  for (let i = 0; i < H.length; i++) if (H[i] > hmax) { hmax = H[i]; hx = i % w; hy = (i - hx) / w; }
  Object.assign(S, { din, dout, H, hmax, hx, hy });
}

function bilinear(A, w, h, x, y) {
  x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, i = yi * w + xi;
  return (A[i] * (1 - fx) + A[i + 1] * fx) * (1 - fy) + (A[i + w] * (1 - fx) + A[i + w + 1] * fx) * fy;
}

// world point -> signed "inside amount" in world units (positive inside)
function sampler(S) {
  const { w, h, H, dout, s, cx, cy, depth } = S;
  return (x, y, z) => {
    let px, depthAxis;
    if (S.view === 'front') { px = cx + x / s; depthAxis = z; } else { px = cx + z / s; depthAxis = x; }
    const py = cy - y / s;
    const t = bilinear(H, w, h, px, py) * depth * s;
    if (t > 0.002) return t - Math.abs(depthAxis);
    const o = bilinear(dout, w, h, px, py) * s;
    return -Math.hypot(o, depthAxis);
  };
}

// ---------------------------------------------------------------- skeleton
// simple binary heap keyed by float cost
function heapPush(H, K, i, k) { H.push(i); K.push(k); let c = H.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (K[p] <= K[c]) break; [H[p], H[c]] = [H[c], H[p]]; [K[p], K[c]] = [K[c], K[p]]; c = p; } }
function heapPop(H, K) {
  const top = H[0], lastH = H.pop(), lastK = K.pop();
  if (H.length) { H[0] = lastH; K[0] = lastK; let c = 0; for (;;) { const l = c * 2 + 1, r = l + 1; let m = c; if (l < H.length && K[l] < K[m]) m = l; if (r < H.length && K[r] < K[m]) m = r; if (m === c) break; [H[m], H[c]] = [H[c], H[m]]; [K[m], K[c]] = [K[c], K[m]]; c = m; } }
  return top;
}
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
function dijkstra(m, w, h, src, costFn) {
  const D = new Float64Array(w * h).fill(Infinity), par = new Int32Array(w * h).fill(-1), H = [], K = [];
  D[src] = 0; heapPush(H, K, src, 0);
  while (H.length) {
    const d0 = K[0], i = heapPop(H, K); if (d0 > D[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (const [dx, dy, l] of NB) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx; if (!m[j]) continue;
      const nd = d0 + costFn(j, l);
      if (nd < D[j]) { D[j] = nd; par[j] = i; heapPush(H, K, j, nd); }
    }
  }
  return { D, par };
}

// the body (an ellipse fitted to the thick middle) and the limbs (skeleton paths out of it)
function plan(S) {
  const { w, h, din, mask: m } = S;
  // core: the thickest point (on the middle line for front views)
  let core = -1, dmax = 0;
  for (let i = 0; i < m.length; i++) {
    if (!m[i]) continue;
    if (S.view === 'front' && Math.abs((i % w) - S.cx) > 0.6) continue;
    if (din[i] > dmax) { dmax = din[i]; core = i; }
  }
  if (core < 0) for (let i = 0; i < m.length; i++) if (din[i] > dmax) { dmax = din[i]; core = i; }
  // torso pixels: thick region connected to the core
  const tor = new Uint8Array(w * h), q = [core]; tor[core] = 1;
  while (q.length) {
    const i = q.pop(), x = i % w, y = (i - x) / w;
    for (const [dx, dy] of NB) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx; if (!tor[j] && din[j] >= 0.62 * dmax) { tor[j] = 1; q.push(j); }
    }
  }
  let n = 0, mu = 0, mv = 0;
  for (let i = 0; i < tor.length; i++) if (tor[i]) { const x = i % w, y = (i - x) / w; mu += x; mv += y; n++; }
  mu /= n; mv /= n;
  let cuu = 0, cvv = 0, cuv = 0;
  for (let i = 0; i < tor.length; i++) if (tor[i]) { const x = i % w - mu, y = (i - (i % w)) / w - mv; cuu += x * x; cvv += y * y; cuv += x * y; }
  cuu /= n; cvv /= n; cuv /= n;
  let ang = 0;
  if (S.view === 'front') { mu = S.cx; } else ang = 0.5 * Math.atan2(2 * cuv, cuu - cvv);
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const v1 = cuu * ca * ca + 2 * cuv * ca * sa + cvv * sa * sa, v2 = cuu * sa * sa - 2 * cuv * ca * sa + cvv * ca * ca;
  let A = 2 * Math.sqrt(Math.max(v1, 0)) + 0.45 * dmax, B = 2 * Math.sqrt(Math.max(v2, 0)) + 0.45 * dmax;
  A = Math.max(A, 0.9 * dmax); B = Math.max(B, 0.9 * dmax);
  // shrink each axis until the ellipse sits inside the outline
  for (let tries = 0; tries < 40; tries++) {
    let outA = 0, outB = 0;
    for (let k = 0; k < 64; k++) {
      const t = k / 64 * Math.PI * 2, a = Math.cos(t) * A, b = Math.sin(t) * B;
      const x = Math.round(mu + a * ca - b * sa), y = Math.round(mv + a * sa + b * ca);
      if (x < 0 || y < 0 || x >= w || y >= h || din[y * w + x] < 1.5) { if (Math.abs(Math.cos(t)) > 0.6) outA++; else outB++; }
    }
    if (outA + outB <= 1) break;
    if (outA) A *= 0.95;
    if (outB) B *= 0.95;
    if (A < B) A = B;
  }
  A *= 0.9; B *= 0.9;
  const body = { mu, mv, ang, A, B, dmax, core };
  const inBody = (x, y, k = 0.92) => { const dx = x - mu, dy = y - mv, a = (dx * ca + dy * sa) / (A * k), b = (-dx * sa + dy * ca) / (B * k); return a * a + b * b < 1; };

  // skeleton paths: geodesic distance finds the tips, a centre-hugging path leads to each
  const G = dijkstra(m, w, h, core, (j, l) => l).D;
  const med = dijkstra(m, w, h, core, (j, l) => l / (0.35 + din[j]) * 3).par;
  const wr = Math.max(3, Math.round(0.3 * dmax));
  // tips: the farthest point within a short walk through the creature (not a straight-line
  // window, which would let a neighbouring leg hide this one)
  const tips = [], seenAt = new Int32Array(w * h).fill(-1), dist = new Int32Array(w * h);
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || !isFinite(G[i])) continue;
    const x = i % w, y = (i - x) / w; let ok = true;
    for (const [dx, dy] of NB) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx; if (m[j] && (G[j] > G[i] || (G[j] === G[i] && j < i))) { ok = false; break; }
    }
    if (!ok) continue;
    const q = [i]; seenAt[i] = i; dist[i] = 0;
    for (let qi = 0; qi < q.length && ok; qi++) {
      const c = q[qi], cx2 = c % w, cy2 = (c - cx2) / w;
      if (dist[c] >= wr) continue;
      for (const [dx, dy] of NB) {
        const nx = cx2 + dx, ny = cy2 + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx; if (!m[j] || seenAt[j] === i) continue;
        if (G[j] > G[i]) { ok = false; break; }
        seenAt[j] = i; dist[j] = dist[c] + 1; q.push(j);
      }
    }
    if (ok) tips.push(i);
  }
  tips.sort((a, b) => G[b] - G[a]);
  const disks = [];
  const covered = (x, y) => { if (inBody(x, y)) return true; for (const [dx0, dy0, r] of disks) if ((x - dx0) ** 2 + (y - dy0) ** 2 <= (r + 1) ** 2) return true; return false; };
  const limbs = [];
  for (const t of tips) {
    const tx = t % w, ty = (t - tx) / w;
    if (S.view === 'front' && tx < S.cx - 0.5) continue; // the mirror makes the left side
    if (covered(tx, ty)) continue;
    const path = []; for (let i = t; i >= 0; i = med[i]) path.push(i);
    path.reverse(); // core -> tip
    let ks = 0; while (ks < path.length && covered(path[ks] % w, (path[ks] - path[ks] % w) / w)) ks++;
    if (ks >= path.length) continue;
    let len = 0, rs = 0;
    for (let k = Math.max(1, ks); k < path.length; k++) {
      const a = path[k - 1], b = path[k];
      len += Math.hypot(a % w - b % w, (a - a % w) / w - (b - b % w) / w); rs += din[b];
    }
    const rm = rs / Math.max(1, path.length - ks);
    if (len < Math.max(2.5, 0.7 * rm)) continue;
    limbs.push({ path, ks, len, rm });
    for (let k = Math.max(0, ks - 1); k < path.length; k++) { const i = path[k]; disks.push([i % w, (i - i % w) / w, din[i]]); }
  }
  return { body, limbs };
}

// shape the clay: an ellipsoid body, then pull every limb out along its skeleton path,
// then let the surface settle onto the blown-up outline
export function buildModel(S, clay) {
  const { body, limbs } = plan(S), inside = sampler(S), { w, din, s } = S;
  const pw = i => { const x = i % w, y = (i - x) / w; return [(x - S.cx) * s, (S.cy - y) * s]; };
  const world = (u, v, d) => S.view === 'front' ? [u, v, d] : [d, v, u];
  // 1) body
  const ca = Math.cos(body.ang), sa = Math.sin(body.ang);
  const home = clay.home, p = clay.pos, depthR = body.dmax * S.depth * s * 0.85;
  const bu = (body.mu - S.cx) * s, bv = (S.cy - body.mv) * s;
  for (let i = 0; i < clay.n; i++) {
    const hx = home[i * 3], hy = home[i * 3 + 1], hz = home[i * 3 + 2];
    // plane coordinates of the unit sphere point and its depth
    const pu = S.view === 'front' ? hx : hz, pv = hy, pd = S.view === 'front' ? hz : hx;
    const a = pu * body.A * s, b = pv * body.B * s;
    // rotate (image y points down, so the angle flips)
    const u = bu + a * ca + b * sa, v = bv - a * sa + b * ca;
    const wpt = world(u, v, pd * depthR);
    p[i * 3] = wpt[0]; p[i * 3 + 1] = wpt[1]; p[i * 3 + 2] = wpt[2];
  }
  clay.changed();
  const was = clay.mirror; clay.mirror = true;
  // settle onto the outline: grow where the clay is inside it, shrink (gently) where outside
  const all = new Uint8Array(clay.n).fill(1), idxAll = Array.from({ length: clay.n }, (_, i) => i);
  const nr = clay.nrm, step = 0.45 * s, gAll = [];
  for (let i = 0; i < clay.n; i++) gAll.push(i, 1, 0);
  const settle = iters => {
    for (let it = 0; it < iters; it++) {
      const last = it >= iters - 10;
      for (let i = 0; i < clay.n; i++) {
        const i3 = i * 3, val = inside(p[i3], p[i3 + 1], p[i3 + 2]);
        // growing outward is safe; shrinking inward folds the surface, so it goes slower and those
        // vertices get smoothed hard (smoothing everywhere would also shorten thin legs and tails)
        const mv = Math.max(-0.5 * step, Math.min(step, val * 0.6));
        p[i3] += nr[i3] * mv; p[i3 + 1] += nr[i3 + 1] * mv; p[i3 + 2] += nr[i3 + 2] * mv;
        gAll[i * 3 + 1] = val < -0.3 * step ? 0.35 : 0.06;
      }
      clay.changed();
      if (last) { clay.symmetrize(idxAll); clay.changed(); }
      else if (it % 2 === 1) { clay.smoothList(gAll, 0.4); clay.relax(all, 1, 0.3); clay.symmetrize(idxAll); clay.changed(); }
    }
    clay.symmetrize(idxAll);
  };
  // 2) fill the body first, so it never sweeps over the roots of limbs pulled later
  settle(45);
  // 3) limbs
  for (const L of limbs) {
    const { path, ks } = L;
    // a few straight stretches (one pull each) instead of many small pulls, which fold the clay
    const pts = path.slice(Math.max(0, ks - 1)).map(i => [i % w, (i - i % w) / w, i]);
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const tol = Math.max(1, 0.7 * L.rm);
    const dp = (i0, i1) => {
      let best = -1, bd = tol;
      const [x0, y0] = pts[i0], [x1, y1] = pts[i1], L2 = Math.hypot(x1 - x0, y1 - y0) || 1;
      for (let k = i0 + 1; k < i1; k++) {
        const d = Math.abs((x1 - x0) * (y0 - pts[k][1]) - (x0 - pts[k][0]) * (y1 - y0)) / L2;
        if (d > bd) { bd = d; best = k; }
      }
      if (best > 0) { keep[best] = 1; dp(i0, best); dp(best, i1); }
    };
    dp(0, pts.length - 1);
    const way = pts.filter((_, k) => keep[k]);
    const R = Math.max(0.06, 1.15 * L.rm * s);
    for (let k = 1; k < way.length; k++) {
      const a = way[k - 1][2], b = way[k][2];
      const [au, av] = pw(a), [buu, bvv] = pw(b);
      let du = buu - au, dv = bvv - av; const dl = Math.hypot(du, dv) || 1; du /= dl; dv /= dl;
      const rB = k === way.length - 1 ? Math.max(0.5, din[b]) * s : 0;
      const T = world(buu + du * rB, bvv + dv * rB, 0);
      const vi = clay.nearestIndex(T[0], T[1], T[2]);
      const P = [p[vi * 3], p[vi * 3 + 1], p[vi * 3 + 2]];
      const delta = [T[0] - P[0], T[1] - P[1], T[2] - P[2]];
      if (Math.hypot(...delta) > 0.01) clay.pullAt(P, R, delta, 6);
    }
  }
  // 4) settle everything onto the outline
  settle(70);
  // Taubin smoothing: irons out the pixel steps without shrinking legs and tails
  for (let i = 0; i < clay.n; i++) gAll[i * 3 + 1] = 1;
  for (let k = 0; k < 4; k++) { clay.smoothList(gAll, 0.5); clay.smoothList(gAll, -0.53); }
  clay.symmetrize(idxAll);
  clay.changed();
  settle(8); // let the tips grow back what the smoothing took
  clay.mirror = was;
  return { limbs: limbs.length };
}

// preview: the picture with everything that is not creature dimmed, plus the outline
export function drawPreview(canvas, src, seg) {
  const g = canvas.getContext('2d');
  const W = canvas.width, Hh = canvas.height;
  const k = Math.min(W / src.w, Hh / src.h), dw = src.w * k, dh = src.h * k, ox = (W - dw) / 2, oy = (Hh - dh) / 2;
  g.clearRect(0, 0, W, Hh);
  g.drawImage(src.img, ox, oy, dw, dh);
  const mc = document.createElement('canvas'); mc.width = seg.w; mc.height = seg.h;
  const mg = mc.getContext('2d'), md = mg.createImageData(seg.w, seg.h);
  for (let i = 0; i < seg.mask.length; i++) {
    const x = i % seg.w, y = (i - x) / seg.w, on = seg.mask[i];
    const edge = on && (x === 0 || y === 0 || x === seg.w - 1 || y === seg.h - 1 || !seg.mask[i - 1] || !seg.mask[i + 1] || !seg.mask[i - seg.w] || !seg.mask[i + seg.w]);
    if (edge) { md.data[i * 4] = 77; md.data[i * 4 + 1] = 226; md.data[i * 4 + 2] = 196; md.data[i * 4 + 3] = 255; }
    else if (!on) { md.data[i * 4] = 20; md.data[i * 4 + 1] = 12; md.data[i * 4 + 2] = 8; md.data[i * 4 + 3] = 190; }
  }
  mg.putImageData(md, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(mc, ox, oy, dw, dh);
}
