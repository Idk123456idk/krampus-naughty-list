// House interiors. Every address uses the owner's House 1 build: its outer shell (walls, windows, both doors) stays as
// built, while the inside is re-partitioned per address with the build's own wall pieces and furnished from its
// furniture, so each house on the list has its own floor plan. The layout is seeded by the address, so a house
// always looks the same when you come back to it.
import * as THREE from 'three';
import { cloneScene, loadGLB, fetchJSON } from './assets.js';
import { NavGrid } from './nav.js';

const radians = THREE.MathUtils.degToRad;
const FLOOR = 0.11;
const OUTER = { x0: -7.3, x1: 7.35, z0: -7.8, z1: 9.9 };   // outer wall centre lines
const T = 0.1;            // half wall thickness
const DOOR = 0.65;        // half width of an interior doorway
const CLEAR = 0.3;        // walking clearance used for the nav grid
const MIN_ROOM = 3.3;     // smallest room side, centre line to centre line
const GRID = { x0: -8.2, y0: -10.2, step: 0.2, nx: 82, ny: 102 };
const WINDOW = { z0: -0.95, z1: 2.05 }; // the side-wall windows
const NORMAL = { x0: [1, 0], x1: [-1, 0], z0: [0, 1], z1: [0, -1] }; // into the room
const SIDES = ['x0', 'x1', 'z0', 'z1'];
const DIRS = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
// Which local side of each furniture piece goes against a wall, and which pieces you can't bump into.
const META = {
  bed3: { back: '-x' }, tableSmall3: { back: '-x' }, tableLamp: { solid: false }, bathroomSink2: { back: '-x' },
  toilet: { back: '-x' }, toiletPaper: { back: '-x', solid: false }, bathtub: { back: '-x' }, washingMachine: { back: '-x' },
  broom: { back: '-x' }, cabinetSink: { back: '-x' }, cabinetLow: { back: '-x' }, oven: { back: '-x' }, Fridge: { back: '-x' },
  chair3: { back: '-z' }, cabinetBig: { back: '-z' }, cabinet: { back: '-z' }, carpet2: { solid: false },
  tableSmall2: { back: '-z' }, plant2: { solid: false }, couchBig2: { back: '-z' }, remote: { solid: false },
  bookshelf: { back: '-z' }, hanger: { back: '-x', solid: false }, tv: { back: '-z', solid: false },
  breaker: { back: '-x', solid: false }, table: { back: '-z' },
};

// ---------------------------------------------------------------- small helpers
function rng(seed) {
  let a = seed >>> 0;
  const r = () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  r.range = (a, b) => a + r() * (b - a);
  r.int = (a, b) => Math.floor(r.range(a, b + 1));
  r.pick = arr => arr[Math.floor(r() * arr.length)];
  r.shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  return r;
}
function hash(text) { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
const near = (a, b, e = .06) => Math.abs(a - b) < e;
const area = r => (r.x1 - r.x0) * (r.z1 - r.z0);
const center = r => [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
const grow = (r, d) => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });
const overlap = (a, b, m = .01) => a.x0 < b.x1 - m && a.x1 > b.x0 + m && a.z0 < b.z1 - m && a.z1 > b.z0 + m;
const inside = (r, box, e = .03) => r.x0 >= box.x0 - e && r.x1 <= box.x1 + e && r.z0 >= box.z0 - e && r.z1 <= box.z1 + e;
// Rotation about +Y by a multiple of 90 degrees, as three.js applies it.
const rot = ([x, z], yaw) => { const c = Math.round(Math.cos(yaw)), s = Math.round(Math.sin(yaw)); return [x * c + z * s, -x * s + z * c]; };
const facing = ([x, z]) => Math.atan2(x, z);
function yawFor(dir, [wx, wz]) {
  for (let q = 0; q < 4; q++) { const [u, v] = rot(DIRS[dir], q * Math.PI / 2); if (u === wx && v === wz) return q * Math.PI / 2; }
  return 0;
}
function footprint(t, yaw) {
  const xs = [], zs = [];
  for (const x of [t.box.x0, t.box.x1]) for (const z of [t.box.z0, t.box.z1]) { const [u, v] = rot([x, z], yaw); xs.push(u); zs.push(v); }
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}
const alongSize = it => it.side[0] === 'x' ? it.rect.z1 - it.rect.z0 : it.rect.x1 - it.rect.x0;
const segments = w => [[w.a, w.gap[0]], [w.gap[1], w.b]];

// ---------------------------------------------------------------- floor plan
function partition(R) {
  const rooms = [{ ...OUTER }], walls = [];
  const openings = [
    { axis: 'z', c: OUTER.z1, a: -1.5, b: 1.5 },          // front door
    { axis: 'z', c: OUTER.z0, a: 4.5, b: 6.5 },           // back door
    { axis: 'x', c: OUTER.x0, a: WINDOW.z0, b: WINDOW.z1 }, // windows: no wall may end in one
    { axis: 'x', c: OUTER.x1, a: WINDOW.z0, b: WINDOW.z1 },
  ];
  // A new wall at axis = c across a room ends on the room's two other sides: never inside a door or window there.
  const blocked = (axis, c, room) => openings.some(o => o.axis !== axis
    && (near(o.c, axis === 'x' ? room.z0 : room.x0, .01) || near(o.c, axis === 'x' ? room.z1 : room.x1, .01))
    && c > o.a - .45 && c < o.b + .45);
  const target = R.int(5, 7);
  for (let guard = 0; rooms.length < target && guard < 30; guard++) {
    const order = rooms.map(room => ({ room, key: area(room) * R.range(.6, 1.4) })).sort((a, b) => b.key - a.key);
    let split = null;
    for (const { room } of order) {
      const w = room.x1 - room.x0, d = room.z1 - room.z0;
      const axes = w > d ? ['x', 'z'] : ['z', 'x'];
      if (R() < .25) axes.reverse();
      for (const axis of axes) {
        const [lo, hi] = axis === 'x' ? [room.x0, room.x1] : [room.z0, room.z1];
        const options = [];
        for (let c = lo + MIN_ROOM; c <= hi - MIN_ROOM + 1e-6; c += .25) if (!blocked(axis, c, room)) options.push(Math.round(c * 100) / 100);
        if (options.length) { split = { room, axis, c: R.pick(options) }; break; }
      }
      if (split) break;
    }
    if (!split) break;
    const { room, axis, c } = split;
    const [a, b] = axis === 'x' ? [room.z0, room.z1] : [room.x0, room.x1];
    const g = R.range(a + T + DOOR + .3, b - T - DOOR - .3);
    walls.push({ axis, c, a, b, gap: [g - DOOR, g + DOOR] });
    openings.push({ axis, c, a: g - DOOR, b: g + DOOR });
    rooms.splice(rooms.indexOf(room), 1,
      axis === 'x' ? { ...room, x1: c } : { ...room, z1: c },
      axis === 'x' ? { ...room, x0: c } : { ...room, z0: c });
  }
  for (const r of rooms) {
    r.inner = { x0: r.x0 + T, x1: r.x1 - T, z0: r.z0 + T, z1: r.z1 - T };
    r.area = area(r.inner);
    r.front = near(r.z1, OUTER.z1) && r.x0 < 0 && r.x1 > 0;
    r.back = near(r.z0, OUTER.z0) && r.x0 < 5.5 && r.x1 > 5.5;
  }
  // Nothing may be put down in front of a doorway.
  const keep = [
    { x0: -1.8, x1: 1.8, z0: OUTER.z1 - T - 1.4, z1: OUTER.z1 },
    { x0: 4.2, x1: 6.8, z0: OUTER.z0, z1: OUTER.z0 + T + 1.4 },
    ...walls.map(({ axis, c, gap: [g0, g1] }) => axis === 'x'
      ? { x0: c - 1.15, x1: c + 1.15, z0: g0 - .2, z1: g1 + .2 }
      : { x0: g0 - .2, x1: g1 + .2, z0: c - 1.15, z1: c + 1.15 }),
  ];
  return { rooms, walls, keep };
}

function assignRooms(rooms, R) {
  const front = rooms.find(r => r.front), back = rooms.find(r => r.back);
  if (!front || !back || front === back || rooms.length < 4) return false;
  back.type = 'kitchen';
  front.type = front.area >= 19 ? 'living' : 'hall';
  const rest = rooms.filter(r => !r.type).sort((a, b) => a.area - b.area);
  rest.shift().type = 'bathroom';
  if (front.type === 'hall') rest.pop().type = 'living';
  if (!rest.length) return false;
  const extras = R.shuffle(['bedroom', 'study', 'laundry']);
  rest.forEach((r, i) => {
    r.type = i === 0 ? 'bedroom' : extras[i - 1];
    if (r.type === 'laundry' && r.area > 18) r.type = 'bedroom';
  });
  return true;
}

// ---------------------------------------------------------------- furnishing
class Planner {
  constructor(kit, R, keep) { this.kit = kit; this.R = R; this.keep = [...keep]; this.items = []; this.solids = []; this.points = []; }
  item(key, x, z, yaw, y) {
    const t = this.kit[key], f = footprint(t, yaw);
    return { key, x, z, yaw, y: y ?? t.y, rect: { x0: x + f.x0, x1: x + f.x1, z0: z + f.z0, z1: z + f.z1 } };
  }
  centered(key, cx, cz, yaw, y) {
    const f = footprint(this.kit[key], yaw);
    return this.item(key, cx - (f.x0 + f.x1) / 2, cz - (f.z0 + f.z1) / 2, yaw, y);
  }
  // Back against one of the room's walls, centred at `along` on it.
  onWall(room, side, along, key, gap = .02, dir) {
    const t = this.kit[key], n = NORMAL[side], I = room.inner;
    const yaw = yawFor(dir || t.back || '-z', [-n[0], -n[1]]);
    const f = footprint(t, yaw);
    const x = side === 'x0' ? I.x0 + gap - f.x0 : side === 'x1' ? I.x1 - gap - f.x1 : along - (f.x0 + f.x1) / 2;
    const z = side === 'z0' ? I.z0 + gap - f.z0 : side === 'z1' ? I.z1 - gap - f.z1 : along - (f.z0 + f.z1) / 2;
    return Object.assign(this.item(key, x, z, yaw), { side, along });
  }
  span(room, side) { const I = room.inner; return side[0] === 'x' ? [I.z0, I.z1] : [I.x0, I.x1]; }
  fits(it, room, pad = 0) {
    const r = it.rect;
    if (!inside(grow(r, pad), room.inner)) return false;
    if (this.kit[it.key].solid === false) return true;
    const g = grow(r, pad);
    if (this.solids.some(s => overlap(g, s.rect))) return false;
    if (this.keep.some(k => overlap(r, k))) return false;
    // tall pieces stay clear of the windows
    if (this.kit[it.key].h > 1 && (r.x0 < OUTER.x0 + T + .7 || r.x1 > OUTER.x1 - T - .7) && r.z1 > WINDOW.z0 - .1 && r.z0 < WINDOW.z1 + .1) return false;
    return true;
  }
  add(it) { this.items.push(it); if (this.kit[it.key].solid !== false) this.solids.push(it); return it; }
  remove(it) { this.items = this.items.filter(x => x !== it); this.solids = this.solids.filter(x => x !== it); }
  tryAdd(it, room, pad) { return it && this.fits(it, room, pad) ? this.add(it) : null; }
  wall(room, key, { sides = SIDES, corner = false, tries = 24, gap, pad = 0, dir } = {}) {
    for (let i = 0; i < tries; i++) {
      const side = this.R.pick(sides);
      const w = alongSize(this.onWall(room, side, 0, key, gap, dir));
      const [lo, hi] = this.span(room, side);
      if (hi - lo < w + .04) continue;
      const along = corner && i < tries * .6 ? (this.R() < .5 ? lo + w / 2 + .02 : hi - w / 2 - .02) : this.R.range(lo + w / 2 + .02, hi - w / 2 - .02);
      const it = this.tryAdd(this.onWall(room, side, along, key, gap, dir), room, pad);
      if (it) return it;
    }
    return null;
  }
  stack(on, key, dx = 0, dz = 0, yaw = on.yaw) {
    const [cx, cz] = center(on.rect);
    return this.add(this.centered(key, cx + dx, cz + dz, yaw, on.y + this.kit[on.key].box.top));
  }
  point(act, x, z, yaw, extra = {}) { this.points.push({ act, x, z, yaw, room: this.room, ...extra }); }
  // A row of pieces shoulder to shoulder along one wall (kitchen counters, bookshelves).
  run(room, keys, sides = SIDES) {
    for (const side of this.R.shuffle([...sides])) {
      const widths = keys.map(k => alongSize(this.onWall(room, side, 0, k)));
      const total = widths.reduce((a, b) => a + b, 0) + .02 * keys.length;
      const [lo, hi] = this.span(room, side);
      if (hi - lo < total) continue;
      for (let t = 0; t < 10; t++) {
        let s = t === 0 ? lo : t === 1 ? hi - total : this.R.range(lo, hi - total);
        const group = [];
        for (let i = 0; i < keys.length; i++) {
          const it = this.onWall(room, side, s + widths[i] / 2 + .01, keys[i]);
          s += widths[i] + .02;
          if (!this.fits(it, room)) break;
          group.push(it);
        }
        if (group.length === keys.length) { group.forEach(it => this.add(it)); return group; }
      }
    }
    return null;
  }
  sideTable(room) { const st = this.wall(room, 'tableSmall2'); if (st) this.stack(st, 'plant2'); return st; }

  living(room) {
    const R = this.R;
    for (const side of R.shuffle([...SIDES])) {
      const n = NORMAL[side], [lo, hi] = this.span(room, side);
      const stand = this.tryAdd(this.onWall(room, side, (lo + hi) / 2 + R.range(-.8, .8), 'tableSmall2'), room);
      if (!stand) continue;
      const [sx, sz] = center(stand.rect), yaw = yawFor('-z', n);
      let couch = null, d = 0;
      for (d of [3.0, 2.7, 3.4, 2.5]) if ((couch = this.tryAdd(this.centered('couchBig2', sx + n[0] * d, sz + n[1] * d, yaw), room, .2))) break;
      if (!couch) { this.remove(stand); continue; }
      this.tv = this.stack(stand, 'tv');
      const m = d / 2 - .13;
      const table = this.tryAdd(this.centered('tableSmall', sx + n[0] * m, sz + n[1] * m, yaw), room);
      if (table && R() < .8) this.stack(table, 'remote', R.range(-.2, .2), 0);
      const carpet = this.centered('carpet2', sx + n[0] * (d * .55), sz + n[1] * (d * .55), yaw);
      if (inside(carpet.rect, room.inner)) this.add(carpet);
      const [cx, cz] = center(couch.rect), across = [n[1], -n[0]];
      for (const s of [-.55, .55]) this.point('sit', cx + across[0] * s + n[0] * .05, cz + across[1] * s + n[1] * .05, facing([-n[0], -n[1]]));
      break;
    }
    if (!this.tv) { const c = this.wall(room, 'couchBig2'); if (c) this.point('sit', ...center(c.rect), facing(NORMAL[c.side])); }
    this.tree = this.wall(room, 'tree', { corner: true, gap: .15 });
    this.wall(room, 'lamp', { corner: true });
    if (R() < .55) this.wall(room, 'bookshelf');
    if (R() < .6) this.sideTable(room);
  }
  kitchen(room) {
    const R = this.R;
    const core = R() < .5 ? ['cabinetLow', 'cabinetSink', 'cabinetLow', 'oven'] : ['oven', 'cabinetLow', 'cabinetSink', 'cabinetLow'];
    const variants = [core, core.filter((k, i) => i !== core.lastIndexOf('cabinetLow')), core.filter(k => k !== 'cabinetLow')];
    const fridgeFirst = R() < .5;
    if (!variants.some(v => this.run(room, fridgeFirst ? ['Fridge', ...v] : [...v, 'Fridge']))) {
      this.run(room, ['cabinetSink', 'oven']) || this.wall(room, 'cabinetSink');
      this.wall(room, 'Fridge', { corner: true });
    }
    this.dining(room);
    if (R() < .4) this.wall(room, 'broom', { corner: true });
  }
  dining(room) {
    const R = this.R, [mx, mz] = center(room.inner);
    for (const tables of R() < .55 ? [2, 1] : [1]) {
      for (let t = 0; t < 16; t++) {
        const g = R() < .5 ? 0 : Math.PI / 2;
        const cx = mx + R.range(-1.3, 1.3), cz = mz + R.range(-1.3, 1.3);
        const at = (lx, lz) => { const [u, v] = rot([lx, lz], g); return [cx + u, cz + v]; };
        const parts = [], seats = [];
        for (let i = 0; i < tables; i++) {
          const tz = (i - (tables - 1) / 2) * 1.1;
          parts.push(this.centered('table', ...at(0, tz), g));
          for (const sx of [-1, 1]) {
            const look = rot([-sx, 0], g), chair = this.centered('chair3', ...at(sx * 1.15, tz), yawFor('+z', look));
            parts.push(chair); seats.push([chair, look]);
          }
        }
        if (!parts.every(p => this.fits(p, room, .45))) continue;
        parts.forEach(p => this.add(p));
        for (const [chair, look] of seats) this.point('sit', ...center(chair.rect), facing(look));
        return true;
      }
    }
    return false;
  }
  bathroom(room) {
    const R = this.R;
    const tub = this.wall(room, 'bathtub', { corner: true });
    if (tub) {
      const [cx, cz] = center(tub.rect), alongX = tub.rect.x1 - tub.rect.x0 > tub.rect.z1 - tub.rect.z0;
      this.point('bath', cx, cz, alongX ? R.pick([Math.PI / 2, -Math.PI / 2]) : R.pick([0, Math.PI]), { lift: .3 });
    }
    const toilet = this.wall(room, 'toilet');
    if (toilet) {
      for (const s of R.shuffle([-1, 1])) {
        const paper = this.onWall(room, toilet.side, toilet.along + s * (alongSize(toilet) / 2 + .25), 'toiletPaper', 0);
        if (this.fits(paper, room)) { this.add(paper); break; }
      }
    }
    this.wall(room, 'bathroomSink2');
    if (R() < .6) this.wall(room, 'washingMachine', { corner: true });
  }
  bedroom(room) {
    const R = this.R;
    let bed = null;
    for (let i = 0; i < 30 && !bed; i++) {
      const side = R.pick(SIDES), [lo, hi] = this.span(room, side);
      if (hi - lo < 2.1) continue;
      bed = this.tryAdd(this.onWall(room, side, R.range(lo + 1, hi - 1), 'bed3'), room);
    }
    if (bed) {
      const n = NORMAL[bed.side];
      this.point('sleep', ...center(bed.rect), facing(n), { lift: .48, bed: true });
      for (const s of R.shuffle([-1, 1])) {
        const ns = this.tryAdd(this.onWall(room, bed.side, bed.along + s * (alongSize(bed) / 2 + .35), 'tableSmall3'), room);
        if (ns) { this.stack(ns, 'tableLamp'); break; }
      }
    }
    this.wall(room, 'cabinetBig', { corner: R() < .5 });
    if (R() < .7) this.wall(room, 'cabinet');
    if (R() < .5) this.wall(room, 'lamp', { corner: true });
    if (R() < .35) this.wall(room, 'hanger2', { corner: true });
  }
  study(room) {
    const R = this.R;
    this.run(room, Array(R.int(2, 3)).fill('bookshelf')) || this.wall(room, 'bookshelf');
    const desk = this.wall(room, 'table');
    if (desk) {
      const n = NORMAL[desk.side], [dx, dz] = center(desk.rect), back = [-n[0], -n[1]];
      const chair = this.tryAdd(this.centered('chair3', dx + n[0] * .87, dz + n[1] * .87, yawFor('+z', back)), room);
      if (chair) this.point('sit', ...center(chair.rect), facing(back));
    }
    this.wall(room, 'lamp', { corner: true });
    if (R() < .6) this.sideTable(room);
  }
  laundry(room) {
    this.run(room, ['washingMachine', 'cabinetLow']) || this.wall(room, 'washingMachine');
    this.wall(room, 'broom', { corner: true });
    this.wall(room, 'hanger', { gap: 0 });
    if (this.R() < .5) this.wall(room, 'cabinet');
  }
  hall(room) {
    this.wall(room, 'hanger2', { corner: true });
    this.sideTable(room);
    this.wall(room, 'lamp', { corner: true });
    if (this.R() < .5) this.wall(room, 'bookshelf');
    if (this.R() < .4) this.wall(room, 'broom', { corner: true });
  }
  // The fuse box goes on a free stretch of wall with room to stand in front of it.
  breaker(room) {
    const R = this.R;
    for (let i = 0; i < 40; i++) {
      const side = R.pick(SIDES), [lo, hi] = this.span(room, side), n = NORMAL[side];
      if (hi - lo < 1.2) continue;
      const it = this.onWall(room, side, R.range(lo + .5, hi - .5), 'breaker', 0);
      const [bx, bz] = center(it.rect);
      const zone = { x0: Math.min(bx, bx + n[0] * 1) - (n[0] ? 0 : .45), x1: Math.max(bx, bx + n[0] * 1) + (n[0] ? 0 : .45),
        z0: Math.min(bz, bz + n[1] * 1) - (n[1] ? 0 : .45), z1: Math.max(bz, bz + n[1] * 1) + (n[1] ? 0 : .45) };
      if (!inside(zone, room.inner, .25) || this.solids.some(s => overlap(zone, s.rect)) || this.keep.some(k => overlap(zone, k))) continue;
      if (side[0] === 'x' && (near(room.x0, OUTER.x0) && side === 'x0' || near(room.x1, OUTER.x1) && side === 'x1') && it.along > WINDOW.z0 - .4 && it.along < WINDOW.z1 + .4) continue;
      this.add(it); this.keep.push(zone);
      this.breakerAt = { p: [bx, it.y + this.kit.breaker.box.top / 2, bz], stand: [bx + n[0] * .75, bz + n[1] * .75] };
      return true;
    }
    return false;
  }
}

function buildNav(walls, solids) {
  const rects = [];
  for (const w of walls) for (const [s, e] of segments(w)) rects.push(w.axis === 'x' ? { x0: w.c - T, x1: w.c + T, z0: s, z1: e } : { x0: s, x1: e, z0: w.c - T, z1: w.c + T });
  for (const s of solids) rects.push(s.rect);
  const grown = rects.map(r => grow(r, CLEAR)), rows = [];
  for (let j = 0; j < GRID.ny; j++) {
    const z = -(GRID.y0 + (j + .5) * GRID.step);
    let row = '';
    for (let i = 0; i < GRID.nx; i++) {
      const x = GRID.x0 + (i + .5) * GRID.step;
      const ok = x > OUTER.x0 + T + CLEAR && x < OUTER.x1 - T - CLEAR && z > OUTER.z0 + T + CLEAR && z < OUTER.z1 - T - CLEAR
        && !grown.some(r => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
      row += ok ? '1' : '0';
    }
    rows.push(row);
  }
  return new NavGrid({ ...GRID, rows }, FLOOR);
}
const reach = (nav, x, z, max) => { const p = nav.nearestPoint(x, z); return p && Math.hypot(p.x - x, p.z - z) <= max ? p : null; };

// One attempt at a full layout; null when the result isn't playable.
function design(kit, entries, R) {
  const { rooms, walls, keep } = partition(R);
  if (!assignRooms(rooms, R)) return null;
  const plan = new Planner(kit, R, keep);
  const breakerRoom = ['hall', 'laundry', 'kitchen', 'study', 'living'].map(t => rooms.find(r => r.type === t)).find(Boolean);
  plan.room = breakerRoom;
  if (!plan.breaker(breakerRoom)) return null;
  for (const type of ['kitchen', 'living', 'bathroom', 'bedroom', 'study', 'laundry', 'hall']) {
    for (const room of rooms.filter(r => r.type === type)) { plan.room = room; plan[type](room); }
  }
  if (!plan.tree) for (const room of rooms) if (room.type !== 'bathroom' && (plan.tree = plan.wall(room, 'tree', { gap: .15 }))) break;
  if (!plan.tree || !plan.tv || !plan.points.some(p => p.act === 'sleep')) return null;
  const nav = buildNav(walls, plan.solids);
  const stands = {};
  for (const [id, entry] of Object.entries(entries)) if (!(stands[id] = reach(nav, ...entry.inside, .6))) return null;
  const breakerStand = reach(nav, ...plan.breakerAt.stand, .5);
  const [tx, tz] = center(plan.tree.rect), treeStand = reach(nav, tx, tz, 1.4);
  if (!breakerStand || !treeStand) return null;
  // every room has to be reachable, with somewhere to stand in it
  const points = [];
  for (const [index, room] of rooms.entries()) {
    const I = grow(room.inner, -.35);
    const cells = nav.walkList.map(k => nav.center(k % nav.nx, (k / nav.nx) | 0)).filter(p => p.x > I.x0 && p.x < I.x1 && p.z > I.z0 && p.z < I.z1);
    if (cells.length < 8) return null;
    for (let i = 0; i < 2; i++) points.push({ id: `${room.type}${index}-${i}`, floor: 0, act: 'stand', yaw: R.range(-Math.PI, Math.PI), bed: false, lift: 0, p: R.pick(cells) });
  }
  plan.points.forEach((pt, i) => {
    if (!reach(nav, pt.x, pt.z, 1.4)) return;
    points.push({ id: `${pt.act}${i}`, floor: 0, act: pt.act, yaw: pt.yaw, bed: !!pt.bed, lift: pt.lift || 0, p: new THREE.Vector3(pt.x, FLOOR, pt.z) });
  });
  const lights = [...rooms].sort((a, b) => b.area - a.area).slice(0, 4).map(r => [...center(r.inner)]).map(([x, z]) => [x, 2.1, z]);
  while (lights.length < 4) lights.push(lights[0]);
  return { rooms, walls, items: plan.items, nav, stands, breaker: plan.breakerAt, breakerStand, tree: plan.tree, treeStand, tv: plan.tv, points, lights };
}

// Pull the furniture out of the build into a kit of reusable pieces, measured in their own frame.
function makeKit(furniture) {
  const kit = {};
  for (const node of [...furniture.children]) {
    furniture.remove(node);
    const key = node.name === 'fuse' ? 'breaker' : /^tree/.test(node.name) ? 'tree' : /^tv/.test(node.name) ? 'tv'
      : (node.children[0]?.name || node.name).replace(/\.\d+$/, '');
    if (kit[key]) continue;
    const y = node.position.y;
    node.position.set(0, 0, 0); node.quaternion.identity(); node.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(node, true);
    kit[key] = { key, node, y, h: box.max.y - box.min.y, box: { x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z, top: box.max.y }, ...META[key] };
  }
  return kit;
}

function generated(root, data, seed) {
  const shell = root.getObjectByName('shell'), furniture = root.getObjectByName('furniture');
  const kit = makeKit(furniture);
  // keep the outer walls, windows and floor; take the build's own interior walls out and keep their pieces
  const piece = {};
  for (const node of [...shell.children]) {
    const mesh = node.children[0];
    if (!mesh || !/^wall_3x[12]/.test(mesh.name)) continue;
    const size = mesh.name.startsWith('wall_3x2') ? 2 : 1;
    piece[size] ||= mesh;
    const p = node.position;
    if (!(near(p.x, OUTER.x0) || near(p.x, OUTER.x1) || near(p.z, OUTER.z0) || near(p.z, OUTER.z1))) shell.remove(node);
  }
  if (!piece[1] || !piece[2]) throw Error('wall pieces missing from the house build');
  let layout = null;
  for (let attempt = 0; attempt < 60 && !layout; attempt++) layout = design(kit, data.entries, rng(seed + attempt * 7919));
  if (!layout) throw Error('no playable layout');
  for (const w of layout.walls) for (const [s, e] of segments(w)) {
    for (let at = s; e - at > .04;) {
      const len = Math.min(2, e - at), size = len > 1 ? 2 : 1, holder = new THREE.Object3D();
      holder.add(piece[size].clone());
      if (w.axis === 'x') { holder.position.set(w.c, FLOOR, at + len / 2); holder.rotation.y = Math.PI / 2; }
      else holder.position.set(at + len / 2, FLOOR, w.c);
      holder.scale.x = len / size;
      shell.add(holder);
      at += len;
    }
  }
  for (const it of layout.items) {
    const node = kit[it.key].node.clone();
    node.position.set(it.x, it.y, it.z);
    node.rotation.set(0, it.yaw, 0);
    furniture.add(node);
  }
  const [tx, tz] = center(layout.tree.rect), [vx, vz] = center(layout.tv.rect);
  return {
    shell, grid: layout.nav, points: layout.points, lights: layout.lights, stands: layout.stands,
    breaker: { p: new THREE.Vector3(...layout.breaker.p), stand: layout.breakerStand },
    tree: { p: new THREE.Vector3(tx, FLOOR, tz), stand: layout.treeStand },
    tvPos: new THREE.Vector3(vx, layout.tv.y, vz), rooms: layout.rooms.map(r => ({ type: r.type, ...r.inner })),
  };
}

// The owner's build exactly as saved: used only if a generated layout can't be made.
function asBuilt(root, plan) {
  const grid = new NavGrid(plan.grid, plan.floor);
  const points = plan.points.map(({ id, at: [x, z], yaw, act, lift = 0 }) => ({
    id, floor: 0, yaw: radians(yaw), act, bed: act === 'sleep', lift,
    p: act === 'stand' ? grid.nearestPoint(x, z) : new THREE.Vector3(x, plan.floor, z),
  }));
  const stands = {};
  for (const [id, entry] of Object.entries(plan.entries)) stands[id] = grid.nearestPoint(...entry.inside);
  const where = name => root.getObjectByName(name).getWorldPosition(new THREE.Vector3());
  const fuse = where('fuse'), tree = where('tree.001');
  return {
    shell: root.getObjectByName('shell'), grid, points, lights: plan.lights, stands,
    breaker: { p: fuse, stand: grid.nearestPoint(...plan.interactionStands.breaker) },
    tree: { p: tree, stand: grid.nearestPoint(tree.x, tree.z) },
    tvPos: where('tv.001'), rooms: [],
  };
}

export async function furnishHouse(address) {
  const [asset, data] = await Promise.all([
    loadGLB('assets/world/house1-build.glb'), fetchJSON('data/house1-build.json'),
  ]);
  let root = cloneScene(asset.scene), room;
  root.updateMatrixWorld(true);
  try { room = generated(root, data, hash(address?.name || 'house')); }
  catch (err) {
    console.warn('House layout fell back to the saved build:', err);
    root = cloneScene(asset.scene); root.updateMatrixWorld(true);
    room = asBuilt(root, data);
  }
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverseVisible(node => {
    if (!node.isMesh) return;
    if (/carpet|rug/i.test(node.name)) node.renderOrder = 1;
    meshes.push(node);
  });
  const spots = {}, hotspots = [];
  for (const [id, entry] of Object.entries(data.entries)) {
    const stand = room.stands[id];
    spots[id] = { floor: 0, p: stand, yaw: radians(entry.outward + 180) };
    hotspots.push({ id, floor: 0, stand, r: 1.5, label: entry.label + ' - LEAVE', exit: true,
      p: new THREE.Vector3(entry.at[0], data.floor, entry.at[1]) });
  }
  spots.breaker = room.breaker.stand;
  hotspots.push({ id: 'breaker', floor: 0, stand: room.breaker.stand, p: room.breaker.p, r: .6, label: 'BREAKER PANEL - cut the power' });
  spots.tree = room.tree.stand;
  hotspots.push({ id: 'tree', floor: 0, stand: room.tree.stand, p: room.tree.p, r: .85, label: 'CHRISTMAS TREE - leave a lump of coal' });
  return { root, shell: room.shell, meshes, floor: data.floor, grid: room.grid, points: room.points, spots, hotspots,
    lights: room.lights, tvPos: room.tvPos, treePos: room.tree.p, rooms: room.rooms };
}

// Positions recorded by the interior bake are relative to Fieldwork's centred house footprint.
export function outsideEntry(address, entryId) {
  const [x,z] = address.plan.entries[entryId].outside;
  const point = new THREE.Vector3(x * address.scale[0], 0, z * address.scale[2]);
  point.applyAxisAngle(new THREE.Vector3(0,1,0), radians(address.yaw));
  return point.add(new THREE.Vector3(address.pos[0], 0, address.pos[2]));
}
