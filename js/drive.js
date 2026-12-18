// Driving section: the only non point-and-click part. Drive the van across Frostmill County to the victim's house (and away again).
import * as THREE from 'three';
import { loadGLB, cloneScene, clamp, lerp, angleLerp, pick, rand, freeGPU } from './assets.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Snow } from './fx.js';
import { $, hud, setHud, log, screen, esc, Labels } from './ui.js';
import { fullName, randomPerson } from './list.js';
import { bloodFlash, Gore } from './fx.js';
import { Actor } from './actor.js';
import { WEAPONS, CARS, perks, weaponDamage } from './data.js';
import { buildVillage } from './village.js';
import { outsideEntry } from './interior.js';
import { pickLock } from './lockpick.js';
import { Ragdoll } from './ragdoll.js';
import { psxify } from './psx.js';
import { keepHalf, otherHalf, sideAxis } from './chainsaw.js';
import { police, pack, sackRoom, sackSize, starText } from './wanted.js';

const CAR_R = 1.15, CAR_OFF = 1.5;      // a car is two circles, front and back
const PISTOL = { id: 'pistol', file: 'Pistol_1', len: 0.3, grip: 0.35, gun: true, kind: 'gun' };
const MAP_R = 95, MAP_M = 260;           // minimap radius in px, metres shown to the rim

class Car {
  constructor(obj) {
    this.obj = obj; this.pos = new THREE.Vector3(); this.heading = 0; this.speed = 0; this.steer = 0; this.spin = 0; this.mass = 1;
  }
  fwd(out = new THREE.Vector3()) { return out.set(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  sync() { this.obj.position.copy(this.pos); this.obj.rotation.y = this.heading; }
}

export class Drive {
  constructor(game) { this.game = game; this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 140); this.ray = new THREE.Raycaster(); this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); this.cops = []; this.outside = []; this.outsideLabels = new Labels(); }
  async setup() {
    const g = this.game;
    const village = await buildVillage(g.world.village);
    this.scene = village.scene;
    this.colliders = village.colliders;
    this.roads = village.roads;
    this.roadGrid = village.roadGrid;
    this.surface = village.surface;
    this.terrain = village.terrain;
    const half = g.world.village.terrain.width / 2 - 40;
    this.bounds = { x0: -half, x1: half, z0: -half, z1: half };
    this.group = new THREE.Group();
    this.group.add(new THREE.HemisphereLight(0x7080b0, 0x101018, 0.9));
    const moon = new THREE.DirectionalLight(0x8899dd, 0.9); moon.position.set(-40, 80, 30); this.group.add(moon);
    this.lamps = village.lamps;
    // pedestrians walk the lit streets of the towns
    this.pedRoads = this.roadGrid.all.filter(b => this.lamps.some(l => Math.abs(l.x - b.x) < 30 && Math.abs(l.z - b.z) < 30));
    this.muzzle = new THREE.PointLight(0xffb050, 0, 9, 1.5);
    this.lampLights = [];
    for (let i = 0; i < 8; i++) { const l = new THREE.PointLight(0xffc070, 110, 32, 1.5); this.group.add(l); this.lampLights.push(l); }
    this.head = new THREE.SpotLight(0xfff2cc, 120, 50, 0.55, 0.5, 1.2); this.headTarget = new THREE.Object3D();
    this.group.add(this.head, this.headTarget); this.head.target = this.headTarget;
    this.beacon = new THREE.PointLight(0xff1010, 80, 30, 1.2); this.group.add(this.beacon, this.muzzle);
    this.snow = new Snow(this.group, 2600);
    this.smoke = this.makeSmoke(); this.group.add(this.smoke.points);
    // the same blood, gibs and guts as in the houses, landing on the snow
    this.gore = new Gore(this.group); this.gore.setGround((x, z) => this.surface(x, z)); this.parts = [];
    this.sirens = [];
    for (let i = 0; i < 5; i++) { const s = new THREE.PointLight(0xff0000, 0, 20, 1.4); this.group.add(s); this.sirens.push(s); }
    // The map marks spots for decorations beside the streets.
    try {
      const deco = g.world.village.records.filter(r => r.tag === 'decoration');
      if (deco.length) {
        const xm = (await loadGLB('assets/xmas/christmas_props.glb')).scene;
        const find = (re) => { const r = []; xm.traverse(o => { if (re.test(o.name) && o.parent === xm) r.push(o); }); if (!r.length) xm.traverse(o => { if (re.test(o.name) && !r.some(p => p.getObjectById(o.id))) r.push(o); }); return r; };
        const tree = (await loadGLB('assets/xmas/xmastree.glb')).scene;
        const props = {
          'Christmas Tree': { models: [tree], height: 2.2 },
          Snowman: { models: find(/^Snowman/i), height: 1.6 },
          Gifts: { models: find(/^Gift/i), height: 0.6 },
        };
        for (const { name, position } of deco) {
          const prop = props[name];
          if (!prop?.models?.length) continue;
          const o = cloneScene(pick(prop.models)); o.position.set(0, 0, 0);
          const b = new THREE.Box3().setFromObject(o); const h = b.max.y - b.min.y || 1;
          o.scale.setScalar(prop.height / h);
          o.position.fromArray(position); o.rotation.y = rand(0, 6);
          this.group.add(o);
        }
      }
    } catch (e) { console.warn(e); }
    this.field = this.makeField(); this.group.add(this.field.root);
    this.makeMinimap();
  }
  // ---- red parking field in front of the target's house ---------------------------
  makeField() {
    const W = 3.4, L = 6.4, root = new THREE.Group();
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.3, depthWrite: false, fog: false }));
    fill.rotation.x = -Math.PI / 2; root.add(fill);
    const frameMat = new THREE.MeshBasicMaterial({ color: 0xff2020, fog: false });
    const bar = (w, l, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), frameMat); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.01, z); root.add(m); };
    bar(W, 0.22, 0, L / 2); bar(W, 0.22, 0, -L / 2); bar(0.22, L, W / 2, 0); bar(0.22, L, -W / 2, 0);
    const glow = new THREE.PointLight(0xff0000, 25, 9, 1.5); glow.position.y = 1.2; root.add(glow);
    // faint red light shaft so the field can be spotted from down the street
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.9, 14, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xff1010, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    beam.position.y = 7; root.add(beam);
    root.visible = false;
    return { root, fill, frameMat, glow, beam, W, L, pos: new THREE.Vector3(), yaw: 0 };
  }
  placeField(house) {
    const { position, rotation } = house.parking;
    const field = this.field;
    field.pos.set(position[0], 0, position[2]);
    field.yaw = THREE.MathUtils.degToRad(rotation[1]);
    field.root.position.fromArray(position);
    field.root.rotation.y = field.yaw;
    field.root.visible = true;
  }
  // van stopped inside the red field?
  inField() {
    const F = this.field, car = this.car; if (!F.root.visible) return false;
    const dx = car.pos.x - F.pos.x, dz = car.pos.z - F.pos.z;
    const ax = Math.sin(F.yaw), az = Math.cos(F.yaw);
    const along = dx * ax + dz * az, across = dx * az - dz * ax;
    return Math.abs(along) < F.L / 2 + 0.6 && Math.abs(across) < F.W / 2 + 0.5;
  }
  parked() { return this.inField() && Math.abs(this.car.speed) < 0.6; }
  async loadCar(id) {
    const g = await loadGLB(`assets/cars/${id}.glb`);
    const o = cloneScene(g.scene);
    const b = new THREE.Box3().setFromObject(o); const len = b.max.z - b.min.z;
    const s = 4.7 / len; o.scale.setScalar(s); o.position.y = -b.min.y * s;
    const w = new THREE.Group(); w.add(o); return w;
  }
  // ---- engine smoke from a beaten-up van ------------------------------------------------
  // Small puffs from under the hood. Each puff has its own size and grows then shrinks over its short life; puffs
  // ride along with the van so they rise off the hood instead of streaming back over the camera.
  makeSmoke() {
    const n = 48, pos = new Float32Array(n * 3).fill(-999), size = new Float32Array(n), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const mat = new THREE.PointsMaterial({ color: 0x3a3a3e, size: 1, transparent: true, opacity: 0.45, depthWrite: false });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('uniform float size;', 'uniform float size;\nattribute float aSize;').replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;');
    };
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    return { points, pos, size, base: new Float32Array(n), vel: new Float32Array(n * 3), life: new Float32Array(n), max: new Float32Array(n), n, next: 0, acc: 0, t: 0 };
  }
  updateSmoke(dt) {
    const S = this.smoke, dmg = this.damage, car = this.car;
    S.t += dt;
    // comes and goes: a few puffs, a pause, a cough
    const gust = Math.max(0, Math.sin(S.t * 2.3) + Math.sin(S.t * 5.1 + 1.7) * 0.6 + rand(-0.3, 0.3));
    S.acc += dt * (dmg > 0.35 ? (dmg - 0.3) * 18 * gust : 0);
    const f = car.fwd(), side = rand(-1, 1);
    while (S.acc > 1) {
      S.acc -= 1; const i = S.next++ % S.n;
      S.pos[i * 3] = car.pos.x + f.x * 1.95 + f.z * side * 0.5; S.pos[i * 3 + 1] = car.pos.y + 1.05 + rand(0, 0.15); S.pos[i * 3 + 2] = car.pos.z + f.z * 1.95 - f.x * side * 0.5;
      const carry = 0.85;
      S.vel[i * 3] = f.x * car.speed * carry + rand(-0.5, 0.5); S.vel[i * 3 + 1] = rand(0.8, 2.2); S.vel[i * 3 + 2] = f.z * car.speed * carry + rand(-0.5, 0.5);
      S.life[i] = S.max[i] = rand(0.5, 1.1);
      S.base[i] = rand(0.25, 0.8) * (dmg > 0.8 ? 1.3 : 1);
    }
    for (let i = 0; i < S.n; i++) {
      if (S.life[i] <= 0) { S.size[i] = 0; continue; }
      S.life[i] -= dt;
      if (S.life[i] <= 0) { S.pos[i * 3 + 1] = -999; S.size[i] = 0; continue; }
      for (let k = 0; k < 3; k++) S.pos[i * 3 + k] += S.vel[i * 3 + k] * dt;
      S.size[i] = S.base[i] * Math.sin(Math.PI * (1 - S.life[i] / S.max[i]));
    }
    S.points.material.color.setHex(dmg > 0.8 ? 0x202022 : 0x3a3a3e);
    S.points.geometry.attributes.position.needsUpdate = true;
    S.points.geometry.attributes.aSize.needsUpdate = true;
  }
  // ---- minimap ----------------------------------------------------------------------
  makeMinimap() {
    const V = this.game.world.village, half = V.terrain.width / 2, k = 0.5;
    const c = document.createElement('canvas'); c.width = c.height = Math.ceil(V.terrain.width * k);
    const x = c.getContext('2d');
    x.fillStyle = '#0d1612'; x.fillRect(0, 0, c.width, c.height);
    const t = V.terrain, N = t.columns + 1, st = t.width / t.columns;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const h = t.heights[j * N + i]; if (h < 1) continue;
      x.fillStyle = `rgba(150,160,175,${Math.min(0.55, h / 40)})`;
      x.beginPath(); x.arc(i * st * k, j * st * k, st * k * 0.75, 0, Math.PI * 2); x.fill();
    }
    x.fillStyle = '#8a8478';
    for (const b of this.roadGrid.all) x.fillRect((b.x0 + half) * k, (b.z0 + half) * k, (b.x1 - b.x0) * k + 0.5, (b.z1 - b.z0) * k + 0.5);
    x.fillStyle = '#5a2424';
    for (const h of V.houses) x.fillRect((h.pos[0] + half) * k - 2.5, (h.pos[2] + half) * k - 2.5, 5, 5);
    // town names
    const towns = new Map();
    for (const h of V.houses) if (h.town) { const a = towns.get(h.town) || [0, 0, 0]; a[0] += h.pos[0]; a[1] += h.pos[2]; a[2]++; towns.set(h.town, a); }
    x.font = 'bold 13px monospace'; x.textAlign = 'center'; x.fillStyle = 'rgba(220,200,170,.8)';
    for (const [name, [sx, sz, n]] of towns) x.fillText(name.toUpperCase(), (sx / n + half) * k, (sz / n + half) * k - 40 * k);
    this.mini = { canvas: $('minimap'), img: c, k, half };
  }
  drawMinimap(me, look) {
    const M = this.mini, el = M.canvas; if (!el) return;
    const ctx = el.getContext('2d'), s = MAP_R / MAP_M, fx = look.x, fz = look.z, h = M.half, mk = M.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, el.width, el.height);
    ctx.save(); ctx.beginPath(); ctx.arc(MAP_R, MAP_R, MAP_R, 0, Math.PI * 2); ctx.clip();
    // world (X, Z) -> screen: x = R + s*(-(X-px)*fz + (Z-pz)*fx), y = R - s*((X-px)*fx + (Z-pz)*fz); image pixel u = (X+h)*mk
    const a = -fz * s / mk, c = fx * s / mk, b = -fx * s / mk, d = -fz * s / mk;
    const e = MAP_R + s * (-fz * (-h - me.x) + fx * (-h - me.z)), f = MAP_R - s * (fx * (-h - me.x) + fz * (-h - me.z));
    ctx.setTransform(a, b, c, d, e, f); ctx.imageSmoothingEnabled = false; ctx.drawImage(M.img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const toScreen = (X, Z) => { const dx = X - me.x, dz = Z - me.z; return [MAP_R + s * (-dx * fz + dz * fx), MAP_R - s * (dx * fx + dz * fz)]; };
    const marker = (X, Z, col, r = 5, ring = false) => {
      let [x, y] = toScreen(X, Z); const dx = x - MAP_R, dy = y - MAP_R, l = Math.hypot(dx, dy);
      if (l > MAP_R - 7) { x = MAP_R + dx / l * (MAP_R - 7); y = MAP_R + dy / l * (MAP_R - 7); }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      if (ring) { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 3 + (performance.now() / 120 % 6), 0, Math.PI * 2); ctx.stroke(); }
    };
    if (this.dir === 'to') marker(this.house.x, this.house.z, '#ff2020', 5, true);
    else marker(this.dest.x, this.dest.z, '#7fd0ff', 5, true);
    if (this.free && this.targetPos) marker(this.targetPos.x, this.targetPos.z, '#ff2020', 5, true);
    if (this.foot) marker(this.car.pos.x, this.car.pos.z, '#cccccc', 3.5);
    const blink = Math.floor(performance.now() / 180) % 2;
    for (const cop of this.cops) marker(cop.car.pos.x, cop.car.pos.z, blink ? '#ff3030' : '#3060ff', 4);
    ctx.restore();
    // you
    const hd = this.foot ? this.foot.yaw : this.car.heading, ang = Math.atan2(Math.sin(hd), Math.cos(hd)) - Math.atan2(fx, fz);
    ctx.translate(MAP_R, MAP_R); ctx.rotate(-ang);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  // ---- van damage -------------------------------------------------------------------
  // Damage lasts for one job (there and back) and is fixed for free back at the lair. It never slows the van.
  // Only the police can finish it off: wreck the van while they chase you and you're BUSTED.
  get damage() { return this.game.job?.carDamage || 0; }
  damageCar(hp, why) {
    const job = this.game.job; if (hp <= 0 || !job || this.done) return;
    const def = CARS.find(c => c.id === save.data.car) || CARS[0];
    const before = this.damage, chased = this.cops.length > 0;
    job.carDamage = Math.min(chased ? 1 : 0.9, before + hp / def.armor * (save.has('plating') ? 0.5 : 1));
    this.jolt = Math.min(1, (this.jolt || 0) + hp / 30);
    if (before < 0.5 && this.damage >= 0.5) log('Steam pours out from under the hood.', 'red');
    if (before < 1 && this.damage >= 1) this.busted();
    else if (why && hp > 8) log(why, 'grey');
  }
  busted() {
    if (this.done) return;
    this.done = true; this.car.speed *= 0.2;
    audio.play('synth_error'); audio.play('harsh_thud', { vol: 0.9 });
    log('The van dies in a cloud of steam. Cruisers box you in. BUSTED.', 'blue');
    setTimeout(() => this.game.finishJob(true), 1400);
  }
  maxSpeed() {
    const def = CARS.find(c => c.id === save.data.car) || CARS[0];
    return (save.has('chains') ? 26 : 20) * (def.speed || 1);
  }
  // dir: 'to' (drive to the job), 'home' (getting away after it) or 'free' (free roam). back: coming out of a house.
  async enter(dir, back = dir === 'home') {
    this.ready = false;
    if (!this.group) await this.setup();
    const g = this.game, job = g.job, free = dir === 'free';
    this.dir = dir; this.free = free; this.leftStart = back; this.done = false; this.entering = false; this.arrived = false; this.busy = false; this.jolt = 0; this.choosing = false; this.loseT = 0; this.nearIdx = -1;
    this.cop = police();   // how hard the police come, from the wanted level
    if (!back) job.carDamage = 0;
    if (!back) job.footHp = undefined;   // full health at the start of a job / night
    if (this.foot) { this.foot.actor.dispose(); this.foot = null; }
    this.gore.clear(); this.disposeParts();
    this.scene.add(this.group);
    this.scene.fog = new THREE.Fog(0x0b0e1a, 14, 135); this.scene.background = new THREE.Color(0x0b0e1a);
    if (this.car) this.group.remove(this.car.obj);
    this.car = new Car(await this.loadCar(save.data.car)); this.group.add(this.car.obj);
    // in free roam the house is whichever one you last came out of (none at the start of the night)
    const house = free ? (back ? g.world.houses[job.houseIndex] : null) : g.world.houses[job.def.house];
    this.address = house;
    this.house = house ? new THREE.Vector3(house.pos[0], 0, house.pos[2]) : new THREE.Vector3(1e6, 0, 1e6);
    this.houseR = 17;
    if (!back) { this.car.pos.copy(g.world.village.start); this.car.heading = g.world.village.heading; }
    else { this.car.pos.copy(job.parked.pos); this.car.heading = job.parked.heading; }
    if (dir === 'to') { this.placeField(house); this.dest = this.field.pos; }
    else { this.dest = g.world.village.start; this.field.root.visible = false; }
    this.car.speed = 0; this.car.sync();
    this.beacon.visible = dir === 'to';
    this.beacon.position.set(this.house.x, 7, this.house.z);
    if (free) this.targetChanged(false);
    // A completed call triggers the police pursuit.
    for (const c of this.cops) this.group.remove(c.car.obj);
    this.cops = []; this.copWave = 0; this.copWaveT = -1;
    if (back && (job.heat || job.policeCalled)) {
      this.rep = Math.min(1, ((save.data.copKills || 0) + save.data.jobs * 0.5) / 30);
      await this.copsWave(true);
      log(free ? 'Sirens. Someone talked. Shake them off, or get back to the county line.' : 'Sirens. Someone talked. LOSE THEM - get back to the county line.', 'blue');
    }
    hud(true); $('hud-arrow').style.display = 'block'; $('hud-van').style.display = 'block'; $('minimap').style.display = 'block';
    setHud('hud-objective', dir === 'to' ? `${job.def.address} - ${fullName(job.def)}` : free ? this.freeObjective() : `Get back to the ${g.world.village.startName || 'county line'}`);
    $('list-btn').hidden = !free;
    setHud('hud-coal', String(save.data.coal)); setHud('hud-timer', ''); $('hud-hp').style.display = 'none'; setHud('hud-weapon', '');
    setHud('hud-wanted', starText(this.cop.s));
    this.carHelp();
    $('hud-help').style.whiteSpace = 'pre';
    audio.play('Car_Door_Close', { vol: 0.8 });
    setTimeout(() => audio.play('Car_Engine_Start_Up', { vol: 0.7 }), 300);
    setTimeout(() => { if (this.game.mode === this && !this.foot) audio.loop('engine', 'Car_Engine_Loop', 0.4, 0.7); }, 1300);
    audio.loop('wind', 'ambient_wind', 0.35);
    audio.playMusic('drive', 0.35);
    this.camPos = this.car.pos.clone().add(this.car.fwd().multiplyScalar(-9)).add(new THREE.Vector3(0, 4, 0));
    if (dir === 'to') log(`${fullName(job.def)}. ${job.def.address}. ${job.def.sin}`, 'red');
    if (free && !back) {
      if (job.target) log(`${fullName(job.target)}. ${job.target.address}. ${job.target.sin}`, 'red');
      log(`Stop the van next to any house and press E to break in. ${g.touch.active ? 'LIST' : 'L'} opens the naughty list.`, 'red');
      if (this.cop.s) log(`WANTED ${starText(this.cop.s)}. Every cruiser in Frostmill County has your description.`, 'blue');
      if ((save.data.sack || []).length) log(`There are still ${save.data.sack.length} unburned ${save.data.sack.length === 1 ? 'body' : 'bodies'} in the sack. Get caught with them and they count.`, 'grey');
    }

    // walked here? then you come out of the house on foot and have to get back to the van
    if (back && job.parked.foot) {
      audio.stopLoop('engine');
      await this.getOut();
      if (this.foot) { this.foot.pos.copy(outsideEntry(house, job.exitEntry || job.entry || 'front')); this.collideFoot(this.foot.pos); this.camPos.copy(this.foot.pos).add(new THREE.Vector3(0, 8.5, 7.5)); }
      log('The van is where you left it. Get back to it.', 'red');
    }
    if (back) await this.spawnOutside(job);
    // free roam: they are out on the street now, not waiting by the next house you visit
    if (free) job.outside = [];
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.foot ? this.foot.pos : this.car.pos);
    this.ready = !back;
  }
  // ---- free roam ---------------------------------------------------------------------
  // the house of the name picked from the list, while they can still be found there (-1: none)
  targetIdx() {
    const job = this.game.job, t = job?.target;
    return t && !t.done && !job.targetEscaped ? t.house : -1;
  }
  freeObjective() {
    const t = this.game.job.target;
    return t && !t.done ? `TARGET · ${fullName(t)} · ${t.address}` : 'FREE ROAM · break into any house · L for the list';
  }
  // the target was picked, changed, crossed off or got away: move the red beacon and the map marker
  targetChanged(announce = true) {
    if (!this.free || !this.group) return;
    const i = this.targetIdx(), h = i >= 0 ? this.game.world.houses[i] : null;
    this.targetPos = h ? new THREE.Vector3(h.pos[0], 0, h.pos[2]) : null;
    this.beacon.visible = !!h;
    if (h) this.beacon.position.set(h.pos[0], 7, h.pos[2]);
    this.nearT = 0;
    if (this.game.mode === this) setHud('hud-objective', this.freeObjective());
    if (announce && h) audio.play('page_turn', { vol: 0.6 });
  }
  // a target who ran out of the house and was lost track of is gone for tonight, and off the list as GOT AWAY
  targetGotAway(p) {
    const g = this.game, entry = (save.data.list || []).find(e => e.id === p.id);
    if (!entry || entry.done || entry.failed) return;
    entry.failed = true; save.write();
    if (g.job.target === entry) { g.job.target = null; g.job.targetEscaped = false; }
    log(`${fullName(p)} got away. The name is off the list.`, 'blue');
    this.targetChanged(false);
  }
  // the house you are standing (or parked) next to, -1 for none
  nearestHouse(me) {
    const r = this.foot ? 16 : 20;
    let best = -1, bd = r * r;
    for (const [i, h] of this.game.world.houses.entries()) {
      const d = (h.pos[0] - me.x) ** 2 + (h.pos[2] - me.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  canEnterFree() {
    const job = this.game.job;
    return this.free && !this.choosing && !this.done && !this.entering && this.nearIdx >= 0 && (!job.visited.includes(this.nearIdx) || this.nearIdx === this.targetIdx()) && (this.foot || Math.abs(this.car.speed) < 0.6);
  }
  atStart() { const s = this.game.world.village.start, me = this.foot ? this.foot.pos : this.car.pos; return Math.hypot(me.x - s.x, me.z - s.z) < 16; }
  canGoHome() { return this.free && this.leftStart && !this.foot && !this.choosing && !this.done && this.atStart() && Math.abs(this.car.speed) < 0.6; }
  startFreeHouse() {
    const g = this.game, idx = this.nearIdx;
    g.prepareFreeHouse(idx);
    const house = g.world.houses[idx];
    this.address = house; this.house = new THREE.Vector3(house.pos[0], 0, house.pos[2]);
    this.chooseEntry();
  }
  askEndNight() {
    this.choosing = true;
    const el = screen(`<div class="choice panel"><div class="q">End the night and drive back to the lair?</div>
      <button class="btn" id="n-yes">YES - COUNT THE COAL</button><button class="btn" id="n-no">NOT YET</button></div>`);
    el.querySelector('#n-yes').onclick = () => { screen(''); this.choosing = false; this.done = true; audio.play('Car_Parking_Brake', { vol: 0.7 }); this.game.finishJob(false); };
    el.querySelector('#n-no').onclick = () => { screen(''); this.choosing = false; };
  }
  updateFree(dt, me, interact, enter) {
    const g = this.game, job = g.job;
    if ((this.nearT = (this.nearT || 0) - dt) <= 0) { this.nearT = 0.2; this.nearIdx = this.nearestHouse(me); }
    const house = this.nearIdx >= 0 ? g.world.houses[this.nearIdx] : null;
    const isTarget = house && this.nearIdx === this.targetIdx();
    const visited = house && !isTarget && job.visited.includes(this.nearIdx), stopped = Math.abs(this.car.speed) < 0.6;
    const name = house ? (isTarget ? `${house.name} (TARGET: ${fullName(job.target)})` : house.name) : '';
    if (!this.atStart()) this.leftStart = true;
    // with the police on you, the county line is a way out
    if (this.activeCops().length && this.leftStart && !this.foot && this.atStart()) {
      this.done = true; audio.play('Car_Parking_Brake', { vol: 0.7 });
      log('You make it over the county line. The sirens stop at the sign.', 'red');
      g.finishJob(false); return;
    }
    let prompt = '';
    if (this.choosing) prompt = '';
    else if (this.foot) {
      if (house) prompt = visited ? `${house.name} - ALREADY VISITED` : `${enter}BREAK IN · ${name}`;
      if (this.nearVan()) prompt += (prompt ? '   ' : '') + interact + 'GET IN THE VAN';
    } else if (this.atStart() && this.leftStart) prompt = this.cops.length ? '' : stopped ? interact + 'GO HOME (END THE NIGHT)' : 'STOP HERE TO END THE NIGHT';
    else if (house) prompt = visited ? `${house.name} - already visited` : stopped ? `${interact}BREAK IN · ${name}` : `${name} - STOP THE VAN`;
    else if (this.targetPos) prompt = `${fullName(job.target)} · ${Math.round(Math.hypot(this.targetPos.x - me.x, this.targetPos.z - me.z))}m`;
    setHud('hud-prompt', prompt);
    $('hud-arrow').style.display = this.cops.length || this.targetPos ? 'block' : 'none';
    // shake the police off: stay well away from every cruiser long enough and they give up
    if (this.activeCops().length && !this.done) {
      const nearest = this.copDistance(me);
      const P = this.cop;
      if (nearest > P.loseDist) this.loseT += dt; else this.loseT = 0;
      if (this.loseT > 0) setHud('hud-timer', `COPS ${this.activeCops().length} · ${Math.round(nearest)}m · LOSING THEM ${Math.ceil(P.loseTime - this.loseT)}`);
      if (this.loseT >= P.loseTime) {
        for (const c of this.cops) this.group.remove(c.car.obj);
        for (const n of this.outside.filter(n => n.cop)) this.removeNpc(n);
        this.cops = []; this.loseT = 0;
        for (const s of this.sirens) s.intensity = 0;
        job.heat = false; job.policeCalled = false;
        setHud('hud-timer', '');
        log('The sirens fade into the trees. You lost them.', 'red');
      }
    }
  }

  // ---- residents who got out of the house ------------------------------------------------
  async spawnOutside(job) {
    const entry = outsideEntry(this.address, 'front');
    const road = this.nearestRoad(entry.x, entry.z);
    const goal = road ? new THREE.Vector3(road.x, 0, road.z) : this.car.pos.clone();
    for (const [i, record] of (job.outside || []).entries()) {
      const actor = await Actor.create(record.p.model, record.height);
      const pos = entry.clone().add(new THREE.Vector3((i % 3 - 1) * 0.65, 0, Math.floor(i / 3) * 0.8));
      this.collideFoot(pos);
      const npc = { ...record, actor, pos, goal: goal.clone(), road, yaw: 0, dead: false,
        callT: job.policeCalled ? 0 : record.callT > 0 ? record.callT : 2, key: 'out-' + i + '-' + performance.now() };
      this.group.add(actor.root);
      actor.root.position.copy(pos);
      actor.animate(0, 'idle', { phone: npc.callT > 0 });
      this.outside.push(npc);
    }
  }
  // saw: the caller saw Krampus (a call about a hit-and-run can't say who was driving)
  completeOutsideCall(who, saw = true) {
    const job = this.game.job;
    if (job.policeCalled || job.heat) return;
    job.policeCalled = true; job.heat = true;
    if (saw) job.calls = (job.calls || 0) + 1; else job.anonCalls = (job.anonCalls || 0) + 1;
    this.rep = Math.min(1, ((save.data.copKills || 0) + save.data.jobs * 0.5) / 30);
    log(who ? `${who} got through. POLICE ARE COMING.` : 'POLICE ARE COMING.', 'blue');
    audio.play('synth_warning', { vol: 0.45 });
    this.copsWave(true).catch(console.error);
  }
  updateOutside(dt) {
    const job = this.game.job;
    if (job.indoorCallT > 0) {
      job.indoorCallT = Math.max(0, job.indoorCallT - dt);
      if (job.indoorCallT === 0) this.completeOutsideCall();
    }
    const threat = this.foot ? this.foot.pos : this.car.pos;
    for (const npc of this.outside) {
      if (npc.dead) {
        npc.deadT += dt;
        if (npc.ragdoll) npc.ragdoll.update(dt);
        else npc.actor.animate(dt, 'dead', { deadT: npc.deadT, faceDown: npc.faceDown });
        continue;
      }
      if (npc.cop) { this.updateOfficer(npc, dt); continue; }
      if (npc.calm && this.updateCalm(npc, dt)) continue;
      if (npc.callRetry > 0) npc.callRetry = Math.max(0, npc.callRetry - dt);
      if (!job.policeCalled && !job.heat && !(npc.callRetry > 0)) {
        if (!(npc.callT > 0)) npc.callT = 2;
        npc.callT = Math.max(0, npc.callT - dt);
        if (npc.callT === 0) this.completeOutsideCall(npc.p.first, npc.saw !== false);
      } else npc.callT = 0;
      if (Math.hypot(npc.goal.x - npc.pos.x, npc.goal.z - npc.pos.z) < 0.8 && npc.road?.links.length) {
        // run down the street, away from Krampus (or his van)
        const choices = npc.road.links.filter(next => next !== npc.lastRoad);
        const opts = choices.length ? choices : npc.road.links;
        const far = n => (n.x - threat.x) ** 2 + (n.z - threat.z) ** 2;
        const next = Math.random() < 0.8 ? opts.reduce((a, b) => far(a) >= far(b) ? a : b) : pick(opts);
        npc.lastRoad = npc.road; npc.road = next;
        npc.goal.set(next.x, 0, next.z);
      }
      // they slow to a stagger while they dial
      const moving = this.moveNpc(npc, dt, npc.speed * (npc.callT > 0 ? 0.45 : 1));
      const raise = npc.callT > 0 ? Math.min(1, (2 - npc.callT) / 0.6) : 0;
      npc.actor.animate(dt, moving ? (npc.callT > 0 ? 'walk' : 'run') : 'idle', { speed: npc.speed, phone: raise });
    }
  }
  // step towards npc.goal, sliding around whatever is in the way; true while moving
  moveNpc(npc, dt, speed) {
    const dx = npc.goal.x - npc.pos.x, dz = npc.goal.z - npc.pos.z, distance = Math.hypot(dx, dz);
    if (distance > 0.8) {
      const step = Math.min(distance, speed * dt);
      const before = npc.pos.clone();
      npc.pos.x += dx / distance * step; npc.pos.z += dz / distance * step;
      this.collideFoot(npc.pos);
      if (npc.pos.distanceToSquared(before) < step * step * 0.04) {
        const side = npc.turnSide || (npc.turnSide = Math.random() < 0.5 ? -1 : 1);
        npc.pos.x += dz / distance * step * side; npc.pos.z -= dx / distance * step * side;
        this.collideFoot(npc.pos);
      }
      npc.yaw = angleLerp(npc.yaw, Math.atan2(npc.pos.x - before.x, npc.pos.z - before.z), 1 - Math.exp(-dt * 10));
    }
    npc.actor.root.position.copy(npc.pos); npc.actor.root.rotation.y = npc.yaw;
    return distance > 0.8;
  }
  // ---- pedestrians (free roam): out for a late walk until they see something they shouldn't --------------------
  // a walker's next street corner, kept to one side of the road
  pedGoal(npc, next) {
    const dx = next.x - npc.road.x, dz = next.z - npc.road.z, l = Math.hypot(dx, dz) || 1;
    npc.lastRoad = npc.road; npc.road = next;
    npc.goal.set(next.x + dz / l * npc.lane, 0, next.z - dx / l * npc.lane);
  }
  // returns true while they are still calm
  updateCalm(npc, dt) {
    const f = this.foot, seen = f && !f.dead && npc.pos.distanceTo(f.pos) < 11;
    const kill = this.lastKill && performance.now() - this.lastKill.t < 4000 && npc.pos.distanceTo(this.lastKill.pos) < 28;
    if (seen || kill || npc.hp < npc.maxHp) {
      npc.calm = false;
      npc.saw = !!(seen || kill && !this.lastKill.van);
      audio.play('jumpscare2', { vol: 0.15, dur: 1.2 });
      this.outsideLabels.set(npc.key, '!', 'alert', npc.pos, this.camera);
      return false;
    }
    if (Math.hypot(npc.goal.x - npc.pos.x, npc.goal.z - npc.pos.z) < 0.8 && npc.road?.links.length) {
      const choices = npc.road.links.filter(n => n !== npc.lastRoad);
      this.pedGoal(npc, pick(choices.length ? choices : npc.road.links));
    }
    const moving = this.moveNpc(npc, dt, 1.25);
    npc.actor.animate(dt, moving ? 'walk' : 'idle', { speed: 1.25 });
    return true;
  }
  updatePeds(dt) {
    if (!this.free || this.done || (this.pedT = (this.pedT || 0) - dt) > 0) return;
    this.pedT = 1;
    const me = this.foot ? this.foot.pos : this.car.pos;
    // people far behind you go home (bodies too: nobody needs to draw them)
    for (const npc of [...this.outside]) if (!npc.cop && Math.hypot(npc.pos.x - me.x, npc.pos.z - me.z) > 170) {
      if (npc.p.isTarget && !npc.dead) this.targetGotAway(npc.p);
      this.removeNpc(npc);
    }
    // No walkers while hunting a name from the list: the ones out of sight go home, and no more come out.
    const t = this.game.job.target;
    if (t && !t.done) {
      for (const npc of [...this.outside]) if (npc.ped && npc.calm && !npc.dead && Math.hypot(npc.pos.x - me.x, npc.pos.z - me.z) > 35) this.removeNpc(npc);
      return;
    }
    if (this.pedSpawning || this.outside.filter(n => n.ped && !n.dead).length >= 6) return;
    const spots = this.pedRoads.filter(b => { const d = Math.hypot(b.x - me.x, b.z - me.z); return d > 40 && d < 110 && b.links.length; });
    if (!spots.length) return;
    this.pedSpawning = true;
    this.spawnPed(pick(spots)).catch(e => console.warn('pedestrian', e)).finally(() => { this.pedSpawning = false; });
  }
  async spawnPed(road) {
    const p = randomPerson(Math.random() < 0.85 ? 'civ' : 'doc'), height = rand(1.6, 1.9);
    const actor = await Actor.create(p.model, height);
    if (this.game.mode !== this || this.done || !this.free) { actor.dispose(); return; }
    const pos = new THREE.Vector3(road.x, 0, road.z);
    const npc = { p, actor, height, pos, goal: pos.clone(), road, lastRoad: null, yaw: rand(0, 6), dead: false, hp: 60, maxHp: 60, speed: rand(2.6, 3.1),
      calm: true, ped: true, saw: false, lane: rand(3, 4.2) * (Math.random() < 0.5 ? -1 : 1), callT: 0, key: 'ped-' + (this.pedN = (this.pedN || 0) + 1) };
    this.pedGoal(npc, pick(road.links));
    pos.copy(npc.goal).lerp(new THREE.Vector3(road.x, 0, road.z), 0.9); this.collideFoot(pos);
    this.group.add(actor.root); actor.root.position.copy(pos);
    this.outside.push(npc);
  }
  removeNpc(npc) {
    npc.actor.dispose();
    this.outsideLabels.remove(npc.key);
    const i = this.outside.indexOf(npc); if (i >= 0) this.outside.splice(i, 1);
  }
  // ---- police on foot: when Krampus is out of the van, cruisers that reach him stop and the officers get out -----
  async deployOfficers(cop) {
    cop.out = true; cop.crew = [];
    const P = this.cop, swat = P.footSwat;
    const n = cop.wave >= 2 || swat ? 2 : 1 + (Math.random() < 0.5 ? 1 : 0);
    const car = cop.car, f = car.fwd(), side = new THREE.Vector3(f.z, 0, -f.x);
    for (let i = 0; i < n; i++) {
      const p = randomPerson('police');
      const actor = await Actor.create(p.model, rand(1.75, 1.9));
      await actor.setWeapon(PISTOL);
      if (this.game.mode !== this || this.done || !this.cops.includes(cop)) { actor.dispose(); continue; }
      const pos = car.pos.clone().addScaledVector(side, i ? -1.9 : 1.9); this.collideFoot(pos);
      if (swat) p.first = 'SWAT';
      const hp = Math.round(170 * P.hp * (swat ? 1.3 : 1));
      const npc = { p, actor, height: 1.8, pos, goal: pos.clone(), yaw: car.heading, dead: false, hp, maxHp: hp, speed: 3.4 + P.s * 0.1, cop: true, cruiser: cop, swat,
        attackT: rand(0.6, 1.2), punchT: 0, key: 'cop-' + (this.pedN = (this.pedN || 0) + 1) };
      this.group.add(actor.root); actor.root.position.copy(pos);
      this.outside.push(npc); cop.crew.push(npc);
    }
    if (cop.crew.length) { audio.play('Car_Door_Open', { vol: 0.6 }); log(swat ? pick(['SWAT pours out of the cruiser. "TANGO ON FOOT! LIGHT HIM UP!"', '"SWAT! Weapons free!"']) : pick(['"POLICE! DROP THE WEAPON!"', '"On the ground! NOW!"', '"Suspect on foot! Get out, get out!"']), 'blue'); }
  }
  updateOfficer(npc, dt) {
    const f = this.foot, cop = npc.cruiser;
    // Krampus is back in the van: run back to the cruiser and get in
    if (!f || f.dead) {
      if (!cop || !this.cops.includes(cop)) { npc.actor.animate(dt, 'idle', { weapon: true }); return; }
      npc.goal.copy(cop.car.pos);
      if (npc.pos.distanceTo(cop.car.pos) < 2.8) { this.board(npc); return; }
      const moving = this.moveNpc(npc, dt, npc.speed);
      npc.actor.animate(dt, moving ? 'run' : 'idle', { weapon: true, speed: npc.speed });
      return;
    }
    const d = npc.pos.distanceTo(f.pos), face = Math.atan2(f.pos.x - npc.pos.x, f.pos.z - npc.pos.z);
    if (npc.punchT > 0) npc.punchT -= dt;
    if (d > 11) {
      npc.goal.copy(f.pos);
      this.moveNpc(npc, dt, npc.speed);
      npc.actor.animate(dt, 'run', { weapon: true, speed: npc.speed });
    } else if (d > 1.6) {
      // stand and shoot
      npc.yaw = angleLerp(npc.yaw, face, 1 - Math.exp(-dt * 8));
      npc.actor.root.position.copy(npc.pos); npc.actor.root.rotation.y = npc.yaw;
      npc.attackT -= dt;
      if (npc.attackT <= 0) {
        const P = this.cop;
        npc.attackT = rand(1.1, 1.7) * P.fireRate * (npc.swat ? 0.7 : 1);
        audio.play('shot_muffled', { vol: 0.9, rate: rand(0.9, 1.1) });
        this.muzzle.position.copy(npc.actor.weaponTip()); this.muzzle.intensity = 25;
        if (Math.random() < 0.6 - d * 0.025 + P.aim * 1.5 + (npc.swat ? 0.08 : 0)) this.hurtFoot(16 * P.gunDmg * (npc.swat ? 1.25 : 1), npc.pos); else audio.play('metal_clang', { vol: 0.2, rate: 1.6 });
      }
      npc.actor.animate(dt, 'aim', { recoil: Math.max(0, npc.attackT - 1.0) * 3 });
    } else {
      // too close for the gun: a baton to the head
      npc.yaw = angleLerp(npc.yaw, face, 1 - Math.exp(-dt * 10));
      npc.actor.root.position.copy(npc.pos); npc.actor.root.rotation.y = npc.yaw;
      if (npc.punchT <= 0) { npc.punchT = 0.9; this.hurtFoot(10 * this.cop.gunDmg, npc.pos); audio.play('clothing_thud', { vol: 0.6 }); }
      npc.actor.animate(dt, 'punch', { k: 1 - npc.punchT / 0.9 });
    }
  }
  board(npc) {
    const cop = npc.cruiser;
    this.removeNpc(npc);
    cop.crew = cop.crew.filter(c => c !== npc);
    if (!cop.crew.some(c => !c.dead && this.outside.includes(c))) { cop.out = false; cop.crew = []; audio.play('Car_Door_Close', { vol: 0.5 }); }
  }
  // Krampus' health outside carries over between getting in and out of the van
  hurtFoot(dmg, from) {
    const f = this.foot, job = this.game.job; if (!f || f.dead || this.done) return;
    const perk = perks(save.data.upgrades);
    job.footHp = (job.footHp ?? perk.maxHp) - dmg * perk.armor;
    this.updateFootHp();
    bloodFlash(0.6); this.jolt = Math.max(this.jolt, 0.25);
    audio.play('growl', { vol: 0.35, rate: rand(1.1, 1.4), dur: 0.7 });
    if (job.footHp > 0) return;
    f.dead = true; f.goal = null; f.target = null; f.swing = null; this.done = true;
    try {
      f.ragdoll = new Ragdoll(f.actor, { floorY: this.surface(f.pos.x, f.pos.z) });
      const dir = f.pos.clone().sub(from).setY(0).normalize();
      f.ragdoll.push(dir.setY(0.3).normalize(), 3);
    } catch (e) { f.ragdoll = null; }
    log('The police put Krampus down in the snow.', 'red');
    audio.play('growl', { vol: 0.9, rate: 0.7 });
    this.game.killerDied();
  }
  updateFootHp() {
    const perk = perks(save.data.upgrades), hp = this.game.job.footHp ?? perk.maxHp;
    $('hud-hp-fill').style.width = Math.max(0, hp / perk.maxHp * 100) + '%';
  }
  // dir/speed: where the blow (or the van) sends the body. weapon: what Krampus hit them with (none: the van)
  damageOutside(npc, damage, dir = null, speed = 0, weapon = null) {
    if (npc.dead) return;
    npc.hp -= damage;
    npc.callT = 0; npc.callRetry = 2; npc.actor.setPhone(false);
    if (npc.hp > 0) { if (npc.cop) npc.attackT = Math.max(npc.attackT, 0.4); return; }
    npc.dead = true; npc.deadT = 0; npc.faceDown = Math.random() < 0.5;
    const job = this.game.job, name = fullName(npc.p);
    const index = job.escaped.indexOf(name);
    if (index >= 0) job.escaped.splice(index, 1);
    // police always pay; someone who ran out of a target's house pays as the household does inside
    const m = npc.mission ? this.game.mission(npc.mission) : null, household = m && !npc.cop && !npc.p.isTarget;
    if (m) { const e = m.escaped.indexOf(name); if (e >= 0) m.escaped.splice(e, 1); }
    const pay = npc.cop ? 35 : household ? Math.round(m.bounty * 0.3) : 0;
    // run down by the van: nobody can say who was driving, so it never counts toward the wanted level
    npc.rec = { name: npc.cop ? 'Officer ' + npc.p.last : name, target: !!npc.p.isTarget, cop: !!npc.cop, pay, mission: m?.id, van: !weapon };
    job.kills.push(npc.rec);
    if (household) { m.household.push(pay); log(`${name} won't be telling anyone. +${pay}`, 'gold'); }
    this.lastKill = { pos: npc.pos.clone(), t: performance.now(), van: !weapon };
    if (npc.cop) {
      log(`Pig in a blanket. +${pay}`, 'gold');
      if (npc.cruiser) npc.cruiser.crew = npc.cruiser.crew.filter(c => c !== npc);
    } else if (npc.p.isTarget) {
      job.killedTarget = true; job.targetEscaped = false;
      if (job.free) this.game.crossOff((save.data.list || []).find(e => e.id === npc.p.id));
      log(`${name} - CROSSED OFF THE LIST.${job.free ? ` +${npc.p.bounty} at the end of the night` : ''}`, 'gold');
      audio.play('pencil_scribble', { vol: 0.8 });
    } else if (!npc.ped && !household) log(`${name} won't be telling anyone.`, 'red');
    audio.play(speed > 8 ? 'crunch_splat' : 'crunch_splat_2', { vol: 0.8 });
    this.outsideLabels.remove(npc.key);
    try { this.killGore(npc, dir, speed, weapon); } catch (e) { console.warn('gore', e); }
    // go limp: the ragdoll lands on the snow (no house surfaces out here, just the ground height)
    try {
      npc.ragdoll = new Ragdoll(npc.actor, { floorY: this.surface(npc.pos.x, npc.pos.z) });
      for (const bone of npc.lost || []) npc.ragdoll.lose(bone);
      if (dir) {
        const l = Math.hypot(dir.x, dir.z) || 1, d = new THREE.Vector3(dir.x / l, 0, dir.z / l);
        npc.ragdoll.push(d.clone().setY(speed > 6 ? 0.5 : 0.2).normalize(), Math.min(14, speed * 0.6));
        npc.ragdoll.impulse(npc.actor.boneWorld('Spine2'), d, speed);
      }
    } catch (e) { console.warn('ragdoll', e); npc.ragdoll = null; }
    if (weapon?.vsplit) try { this.splitOutside(npc, dir); } catch (e) { console.warn('split', e); }
    // the blood runs out into the snow under the body
    setTimeout(() => {
      if (this.game.mode !== this || this.game.job !== job || !this.outside.includes(npc)) return;
      const h = npc.actor.boneWorld('Hips');
      this.gore.decals.pool(new THREE.Vector3(h.x, this.surface(h.x, h.z), h.z), rand(0.6, 0.95) * (speed > 6 ? 1.3 : 1), rand(7, 12));
    }, 650);
  }
  // ---- gore outside -------------------------------------------------------------------
  // Killing someone out here is as messy as inside: with a weapon it goes by the weapon's own gore,
  // under the van it goes by how fast you were going.
  killGore(npc, dir, speed, w) {
    const G = this.gore, a = npc.actor, chest = a.boneWorld('Spine2'), fy = this.surface(chest.x, chest.z);
    const d = dir && Math.hypot(dir.x, dir.z) > 1e-4 ? new THREE.Vector3(dir.x, 0, dir.z).normalize() : new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)).normalize();
    const limbs = () => ['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg'].filter(l => !npc.lost?.includes(l));
    if (!w) {
      // run over: the faster, the worse
      const hard = speed > 13;
      G.blood.burst(chest, Math.min(220, 50 + speed * 9), 2.2 + speed * 0.12, d.clone().setY(0.5), fy);
      G.splash(chest, d, 0.5 + speed * 0.05);
      G.gibBurst(chest, d, Math.round(2 + speed * 0.5), 2 + speed * 0.15, ['meat', 'meat', 'organ', 'bone']);
      if (speed > 7 && Math.random() < 0.6) this.spillGutsOutside(npc, d);
      if (speed > 9) { const l = pick(limbs()); if (l) this.severOutside(npc, l, d, speed * 0.25); }
      if (hard && Math.random() < 0.5) { const l = pick(limbs()); if (l) this.severOutside(npc, l, d, speed * 0.3); }
      if (hard && Math.random() < 0.45) this.headpopOutside(npc, d);
      if (hard) bloodFlash(0.35);
      return;
    }
    const gore = w.gore || 1;
    G.blood.burst(chest, 110 * gore, 3 + gore * 0.5, d, fy);
    if (w.vsplit) return;   // the chainsaw takes them apart down the middle instead (splitOutside, once they're limp)
    if (gore >= 1.2 || w.gun) G.splash(chest, d, 0.4 * gore);
    if (w.gun) G.gibBurst(chest, d, 10, 4.2);
    if (w.decap && Math.random() < w.decap + 0.15) this.severOutside(npc, 'Head', d, 2.4);
    else if (w.headpop && Math.random() < w.headpop + 0.1) this.headpopOutside(npc, d);
    else if ((w.limb || w.kind === 'chop') && Math.random() < (w.limb || 0.25)) { const l = pick(limbs()); if (l) this.severOutside(npc, l, d, 2.4); }
    if (w.guts && Math.random() < w.guts + 0.1) this.spillGutsOutside(npc, d);
  }
  // The chainsaw outside: the body keeps its left half, a second copy falls away as the right one.
  splitOutside(npc, dir) {
    const a = npc.actor, G = this.gore, job = this.game.job, side = sideAxis(a), chest = a.boneWorld('Spine1'), fy = this.surface(chest.x, chest.z);
    const d = dir && Math.hypot(dir.x, dir.z) > 1e-4 ? new THREE.Vector3(dir.x, 0, dir.z).normalize() : side.clone();
    npc.split = true;
    keepHalf(a, 1);
    npc.ragdoll?.push(side.clone().setY(0.2).normalize(), 2.6);
    for (const b of ['Head', 'Neck', 'Spine2', 'Spine1', 'Spine', 'Hips']) {
      const p = a.boneWorld(b);
      G.blood.burst(p, 60, 3.4, side, fy); G.blood.burst(p, 60, 3.4, side.clone().negate(), fy);
    }
    G.blood.spray(() => a.boneWorld('Spine1'), 3.2, 120, fy, () => new THREE.Vector3(rand(-1, 1), 1.3, rand(-1, 1)), 3.2);
    G.guts.spawn(chest.clone(), side.clone().negate().setY(0.15), () => a.boneWorld('Spine'));
    G.gibBurst(chest, d, 16, 3.4, ['organ', 'organ', 'meat', 'meat', 'bone', 'brain']);
    G.splash(chest, side, 1.5); G.splash(chest, side.clone().negate(), 1.5);
    audio.play('crunch_splat', { vol: 1, rate: 0.6 }); audio.play('squelching_4', { vol: 1, rate: 0.55 });
    bloodFlash(0.6);
    otherHalf(a, npc.lost || []).then(b => {
      if (this.game.mode !== this || this.game.job !== job || !this.outside.includes(npc)) { b.dispose(); return; }
      this.group.add(b.root);
      const half = { p: npc.p, actor: b, height: npc.height, pos: npc.pos.clone(), yaw: npc.yaw, dead: true, deadT: 0, faceDown: false, half: true, owner: npc,
        mission: npc.mission, cop: npc.cop, hp: 0, maxHp: 1, key: npc.key + '-half' };
      try { half.ragdoll = new Ragdoll(b, { floorY: fy }); half.ragdoll.push(side.clone().negate().setY(0.2).normalize(), 2.6); } catch (e) { half.ragdoll = null; }
      npc.half = half; this.outside.push(half);
    }).catch(e => console.warn('other half', e));
  }
  // ---- the sack, outside: walk to a body and pack it away
  bodyPos(n) { return n.ragdoll ? n.ragdoll.hips : n.pos; }
  canPack() {
    const f = this.foot;
    return !!f && !f.dead && !this.done && this.outside.some(n => n.dead && this.bodyPos(n).distanceTo(f.pos) < 9);
  }
  startPack() {
    const f = this.foot; if (!f || f.dead || this.done) return;
    let best = null, bd = 9;
    for (const n of this.outside) { if (!n.dead) continue; const d = this.bodyPos(n).distanceTo(f.pos); if (d < bd) { bd = d; best = n; } }
    if (!best) { log('No body close enough to pack.', 'grey'); return; }
    if (sackRoom() <= 0) { log(`The sack is full (${sackSize()}). Burn what's in it at the lair.`, 'grey'); return; }
    f.target = null; f.swing = null; f.pack = best; f.goal = this.bodyPos(best).clone();
  }
  packOutside(n) {
    const owner = n.owner || n, job = this.game.job;
    if (!pack(job, owner.rec, owner.rec?.name || fullName(owner.p), owner.cop, owner.p.model, owner.height)) { log(`The sack is full (${sackSize()}). Burn what's in it at the lair.`, 'grey'); return; }
    for (const x of [owner, owner.half]) if (x && this.outside.includes(x)) this.removeNpc(x);
    owner.packed = true;
    audio.play('clothing_thud', { vol: 0.8, rate: 0.7 }); audio.play('squelching_2', { vol: 0.5, rate: 0.6 });
    log(`${owner.rec?.van ? 'You scrape what the van left' : `You stuff ${owner.p.first}`} into the sack. (${sackSize() - sackRoom()}/${sackSize()})`, 'red');
  }
  severOutside(npc, bone, dir, power) {
    if (npc.lost?.includes(bone)) return;
    const a = npc.actor, start = a.boneWorld(bone), fy = this.surface(start.x, start.z);
    npc.lost = [...(npc.lost || []), bone]; a.hideBone(bone); npc.ragdoll?.lose(bone);
    this.gore.blood.spray(() => a.boneWorld(bone === 'Head' ? 'Neck' : bone), 2.4, 80, fy, () => new THREE.Vector3(rand(-1, 1), bone === 'Head' ? 1.5 : 0.8, rand(-1, 1)), 2.8);
    this.gore.blood.burst(start, 60, 3, dir, fy);
    audio.play('bone_snap', { vol: 1 }); audio.play('squelching_4', { vol: 0.8, rate: rand(0.7, 0.9) });
    const job = this.game.job;
    Actor.severed(npc.p.model, npc.height || 1.75, bone).then(part => {
      if (!part) return;
      if (this.game.mode !== this || this.game.job !== job) { part.actor.dispose(); return; }
      if (this.parts.length >= 12) { const old = this.parts.shift(); old.actor.dispose(); this.gore.bodies.list = this.gore.bodies.list.filter(b => b !== old.body); }
      part.root.position.copy(start); part.root.rotation.y = npc.yaw || 0;
      this.group.add(part.root);
      const vel = new THREE.Vector3(rand(-1, 1), rand(1.6, 3.2), rand(-1, 1)).addScaledVector(dir, power);
      const body = this.gore.bodies.add(part.root, vel, part.radius, part.rest, () => { if (bone === 'Head') audio.play('clothing_thud', { vol: 0.5 }); });
      this.parts.push({ actor: part.actor, body });
    }).catch(e => console.warn('severed part', e));
  }
  headpopOutside(npc, dir) {
    if (npc.lost?.includes('Head')) return;
    const a = npc.actor, p = a.boneWorld('Head'), fy = this.surface(p.x, p.z);
    npc.lost = [...(npc.lost || []), 'Head']; a.hideBone('Head'); npc.ragdoll?.lose('Head');
    this.gore.gibBurst(p, dir, 12, 3.4, ['bone', 'bone', 'brain', 'brain', 'meat']);
    this.gore.gibBurst(p, dir, 5, 2.6, ['tooth']);
    this.gore.blood.burst(p, 180, 4.5, dir, fy); this.gore.splash(p, dir, 1.3);
    this.gore.blood.spray(() => a.boneWorld('Neck'), 2.5, 90, fy, () => new THREE.Vector3(rand(-0.5, 0.5), 1.4, rand(-0.5, 0.5)), 3);
    audio.play('crunch_splat', { vol: 1, rate: 0.8 }); audio.play('bone_snap', { vol: 0.9 });
  }
  spillGutsOutside(npc, dir) {
    if (npc.gutted) return;
    npc.gutted = true;
    const a = npc.actor, anchor = () => a.boneWorld('Spine'), p = anchor();
    this.gore.guts.spawn(p.clone().addScaledVector(dir, 0.12), dir.clone().setY(0.2), anchor);
    this.gore.gibBurst(p, dir, 4, 2.2, ['organ', 'organ', 'meat']);
    this.gore.blood.burst(p, 90, 2.2, dir, this.surface(p.x, p.z));
    audio.play('squelching_2', { vol: 0.9, rate: 0.75 });
  }
  disposeParts() { for (const p of this.parts || []) p.actor.dispose(); this.parts = []; this.gore?.bodies.clear(); }
  // driving over someone who is already down
  crushBody(npc, dir, speed) {
    const a = npc.actor, hips = a.boneWorld('Hips'), fy = this.surface(hips.x, hips.z);
    npc.crushAt = performance.now() + 600; npc.crushed = (npc.crushed || 0) + 1;
    // running over the body of someone from a target's house counts as a mutilation, like hacking at one inside
    const m = npc.mission ? this.game.mission(npc.mission) : null;
    if (m && npc.crushed <= 5 && m.overkill < 15) m.overkill++;
    audio.play(pick(['crunch_splat', 'crunch_splat_2', 'bone_snap']), { vol: Math.min(1, 0.4 + speed / 20), rate: rand(0.8, 1.1) });
    this.gore.blood.burst(hips, Math.min(160, 30 + speed * 8), 1.5 + speed * 0.1, dir.clone().setY(0.3), fy);
    this.gore.gibBurst(hips, dir, Math.round(1 + speed * 0.3), 1.5 + speed * 0.1, ['meat', 'meat', 'organ', 'bone']);
    this.gore.decals.pool(new THREE.Vector3(hips.x, fy, hips.z), rand(0.4, 0.7), 4);
    if (speed > 6 && Math.random() < 0.5) { const l = pick(['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg', 'Head'].filter(b => !npc.lost?.includes(b))); if (l) this.severOutside(npc, l, dir, speed * 0.2); }
    if (speed > 4 && Math.random() < 0.4) this.spillGutsOutside(npc, dir);
    if (npc.ragdoll) { npc.ragdoll.push(dir.clone().setY(0.15), Math.min(6, speed * 0.3)); npc.ragdoll.impulse(hips, dir, speed * 0.5); }
    this.jolt = Math.max(this.jolt, 0.2);
  }
  // running people over: fast enough and they go flying, slow and it just hurts
  outsideContacts() {
    const car = this.car, speed = Math.abs(car.speed);
    if (speed < 2 || this.foot) return;
    const forward = car.fwd();
    for (const npc of this.outside) {
      if (Math.abs(npc.pos.y - car.pos.y) > 1.4) continue;
      if (npc.dead) {
        // the van rolls over the body
        if (performance.now() < (npc.crushAt || 0) || speed < 3 || (npc.crushed || 0) >= 4) continue;
        const h = npc.actor.boneWorld('Hips'), dh = h.clone().sub(car.pos);
        const al = clamp(dh.dot(forward), -CAR_OFF, CAR_OFF);
        dh.addScaledVector(forward, -al); dh.y = 0;
        if (dh.lengthSq() < (CAR_R * 0.9) ** 2) this.crushBody(npc, forward.clone().multiplyScalar(Math.sign(car.speed)), speed);
        continue;
      }
      const delta = npc.pos.clone().sub(car.pos);
      const along = clamp(delta.dot(forward), -CAR_OFF, CAR_OFF);
      delta.addScaledVector(forward, -along); delta.y = 0;
      if (delta.lengthSq() > (CAR_R + 0.35) ** 2) continue;
      const dir = forward.clone().multiplyScalar(Math.sign(car.speed));
      audio.play('harsh_thud', { vol: Math.min(1, speed / 12) });
      if (speed > 5) { this.damageOutside(npc, npc.hp, dir, speed); this.jolt = Math.max(this.jolt, 0.35); }
      else {
        this.damageOutside(npc, speed * 12, dir, speed);
        // knocked aside
        const side = delta.lengthSq() > 1e-4 ? delta.normalize() : new THREE.Vector3(forward.z, 0, -forward.x);
        npc.pos.addScaledVector(side, 0.8); this.collideFoot(npc.pos);
      }
    }
  }
  // ---- police cruisers ---------------------------------------------------------------
  async copsWave(first = false) {
    // the wanted level (P): more cruisers, sooner, turning up closer, faster and armour-plated
    const wave = this.copWave++, rep = this.rep || 0, job = this.game.job, P = this.cop;
    this.copWaveT = Math.max(10, Math.round((30 - wave * 3) * P.waveGap));
    const want = (first ? 1 + (job.escaped.length > 1 ? 1 : 0) + (rep > 0.6 ? 1 : 0) : 1 + (wave >= 3 ? 1 : 0)) + (first ? P.extra : P.s >= 4 ? 1 : 0);
    const cap = Math.min(5 + P.extra, 3 + Math.round(rep * 2) + P.extra) + this.cops.length - this.activeCops().length;
    const me = this.foot ? this.foot.pos : this.car.pos;
    let added = 0;
    for (let i = 0; i < want && this.cops.length < cap; i++) {
      const car = new Car(await this.loadCar('Car5_Police'));
      if (this.game.mode !== this || this.done) return;
      // cruisers come in from a distance, the first one preferably from behind you
      const f = this.car.fwd(), taken = this.cops.map(c => c.car.pos);
      const far = this.roadGrid.all.filter(b => { const d = Math.hypot(b.x - me.x, b.z - me.z); return d > 140 - P.near && d < 260 - P.near * 1.6 && taken.every(t => Math.hypot(t.x - b.x, t.z - b.z) > 40); });
      const behind = far.filter(b => (b.x - me.x) * f.x + (b.z - me.z) * f.z < 0);
      const spot = first && i === 0 && behind.length ? pick(behind) : far.length ? pick(far) : pick(this.roadGrid.all);
      car.pos.set(spot.x, this.surface(spot.x, spot.z), spot.z);
      car.heading = Math.atan2(me.x - spot.x, me.z - spot.z);
      if (P.plating) this.plate(car, P.plating);
      car.sync(); this.group.add(car.obj);
      this.cops.push({ car, wave, path: [], repathT: 0, stuckT: 0, revT: 0, light: this.sirens[this.cops.length] });
      added++;
    }
    if (!first && added) { log(wave >= 2 ? 'More cruisers on the radio. They are boxing you in.' : 'Another cruiser joins the chase.', 'blue'); audio.play('synth_warning', { vol: 0.4 }); }
  }
  // armour plates bolted onto a cruiser: a plough on the front, then the sides, then a cage over the windows.
  // Plated cruisers are heavier: they shove the van around and hardly budge when it hits them.
  plate(car, level) {
    const box = new THREE.Box3().setFromObject(car.obj), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const mat = Drive.plateMat ||= psxify(new THREE.MeshLambertMaterial({ color: 0x3c4046 }));
    const add = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); car.obj.add(m); };
    add(size.x * 1.08, size.y * 0.34, 0.12, c.x, box.min.y + size.y * 0.24, box.max.z + 0.05);
    if (level >= 2) for (const s of [-1, 1]) add(0.08, size.y * 0.3, size.z * 0.62, c.x + s * (size.x / 2 + 0.03), box.min.y + size.y * 0.36, c.z);
    if (level >= 3) for (let i = -2; i <= 2; i++) add(0.05, 0.05, size.z * 0.42, c.x + i * size.x * 0.18, box.max.y + 0.02, c.z - size.z * 0.05);
    car.mass = 1 + level * 0.45;
  }
  activeCops() { return this.cops.filter(c => !c.abandoned); }
  // how close the police are: cruisers still in the hunt, and officers on foot
  copDistance(me) {
    let nearest = Infinity;
    for (const c of this.activeCops()) if (!c.out) nearest = Math.min(nearest, Math.hypot(c.car.pos.x - me.x, c.car.pos.z - me.z));
    for (const n of this.outside) if (n.cop && !n.dead) nearest = Math.min(nearest, Math.hypot(n.pos.x - me.x, n.pos.z - me.z));
    return nearest;
  }
  nearestRoad(x, z, r = 60) {
    let best = null, bd = Infinity;
    for (const b of this.roadGrid.query(x, z, r)) { const d = (b.x - x) ** 2 + (b.z - z) ** 2; if (d < bd) { bd = d; best = b; } }
    return best;
  }
  // breadth-first search over the road pieces
  roadPath(from, to) {
    const a = this.nearestRoad(from.x, from.z), b = this.nearestRoad(to.x, to.z);
    if (!a || !b) return [];
    const prev = new Map([[a, null]]), q = [a];
    for (let i = 0; i < q.length && !prev.has(b); i++) for (const n of q[i].links) if (!prev.has(n)) { prev.set(n, q[i]); q.push(n); }
    if (!prev.has(b)) return [];
    const out = []; for (let n = b; n; n = prev.get(n)) out.push(n);
    return out.reverse();
  }
  updateCops(dt, me, meVel) {
    const def = CARS.find(c => c.id === save.data.car) || CARS[0];
    const base = (save.has('chains') ? 26 : 20) * (def.speed || 1);
    for (const [i, cop] of this.cops.entries()) {
      const p = cop.car, dist = Math.hypot(me.x - p.pos.x, me.z - p.pos.z);
      // officers out of the car: it sits there with the lights going (dark once nobody is left to come back to it)
      if (cop.out) {
        this.physics(p, dt, 0, 0, true, 20);
        if (!cop.crew.some(c => !c.dead) && !cop.deploying) { cop.abandoned = true; if (cop.light) cop.light.intensity = 0; continue; }
        if (cop.light) { cop.light.position.set(p.pos.x, p.pos.y + 2.2, p.pos.z); cop.light.intensity = 40; cop.light.color.setHex((Math.floor(performance.now() / 180) + i) % 2 ? 0xff0000 : 0x0030ff); }
        continue;
      }
      // Krampus on foot and this cruiser has reached him: brake, then everybody out
      if (this.foot && !this.foot.dead && dist < 24) {
        this.physics(p, dt, 0, 0, true, 20);
        if (Math.abs(p.speed) < 2 && !cop.deploying) { cop.deploying = true; this.deployOfficers(cop).catch(console.warn).finally(() => { cop.deploying = false; }); }
        if (cop.light) { cop.light.position.set(p.pos.x, p.pos.y + 2.2, p.pos.z); cop.light.intensity = 40; }
        continue;
      }
      let aim;
      // a better-trained force aims further ahead of the van and re-plans its route more often
      const P = this.cop;
      if (dist < 38) aim = me.clone().addScaledVector(meVel, Math.min(0.9 * P.lead, dist / 22 * P.lead));
      else {
        if ((cop.repathT -= dt) <= 0) { cop.repathT = (0.7 + i * 0.1) / P.lead; cop.path = this.roadPath(p.pos, me); }
        while (cop.path.length > 1 && Math.hypot(cop.path[0].x - p.pos.x, cop.path[0].z - p.pos.z) < 9) cop.path.shift();
        const n = cop.path[1] && Math.hypot(cop.path[0].x - p.pos.x, cop.path[0].z - p.pos.z) < 14 ? cop.path[1] : cop.path[0];
        aim = n ? new THREE.Vector3(n.x, 0, n.z) : me;
      }
      const want = Math.atan2(aim.x - p.pos.x, aim.z - p.pos.z); let d = want - p.heading;
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      let thr = 1, st = clamp(d * 2.4, -1, 1);
      if (Math.abs(d) > 0.8 && p.speed > 11) thr = -1;
      if (cop.revT > 0) { cop.revT -= dt; thr = -1; st = -Math.sign(d || 1); }
      else if (Math.abs(p.speed) < 1.5) { if ((cop.stuckT += dt) > 1.1) { cop.stuckT = 0; cop.revT = 0.9; } }
      else cop.stuckT = 0;
      const max = base * (Math.min(1.1, 0.9 + 0.05 * cop.wave + 0.08 * (this.rep || 0)) + P.carSpeed);
      this.physics(p, dt, thr, st, false, max);
      if (cop.light) { cop.light.position.set(p.pos.x, p.pos.y + 2.2, p.pos.z); cop.light.intensity = 40; cop.light.color.setHex((Math.floor(performance.now() / 180) + i) % 2 ? 0xff0000 : 0x0030ff); }
    }
    for (let i = this.cops.length; i < this.sirens.length; i++) this.sirens[i].intensity = 0;
  }
  // cars shove each other apart; the van takes damage from hard hits
  carContacts() {
    const cars = [this.car, ...this.cops.map(c => c.car)];
    const fa = new THREE.Vector3(), fb = new THREE.Vector3();
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      const A = cars[i], B = cars[j]; A.fwd(fa); B.fwd(fb);
      let best = null;
      for (const oa of [CAR_OFF, 0, -CAR_OFF]) for (const ob of [CAR_OFF, 0, -CAR_OFF]) {
        const ax = A.pos.x + fa.x * oa, az = A.pos.z + fa.z * oa, bx = B.pos.x + fb.x * ob, bz = B.pos.z + fb.z * ob;
        const d = Math.hypot(ax - bx, az - bz);
        if (d < 2 * CAR_R && (!best || d < best.d)) best = { d, nx: (ax - bx) / (d || 1), nz: (az - bz) / (d || 1), oa, ob };
      }
      if (!best) continue;
      // heavier (plated) cars move less in a shove
      const pen = 2 * CAR_R - best.d, wa = 1 / A.mass, wb = 1 / B.mass, ws = wa + wb;
      A.pos.x += best.nx * pen * wa / ws; A.pos.z += best.nz * pen * wa / ws; B.pos.x -= best.nx * pen * wb / ws; B.pos.z -= best.nz * pen * wb / ws;
      const vax = fa.x * A.speed, vaz = fa.z * A.speed, vbx = fb.x * B.speed, vbz = fb.z * B.speed;
      const rel = (vax - vbx) * best.nx + (vaz - vbz) * best.nz;
      if (rel >= 0) continue;
      const J = -1.3 * rel / ws;
      const nax = vax + best.nx * J * wa, naz = vaz + best.nz * J * wa, nbx = vbx - best.nx * J * wb, nbz = vbz - best.nz * J * wb;
      A.speed = nax * fa.x + naz * fa.z; B.speed = nbx * fb.x + nbz * fb.z;
      // the hit spins whichever end got struck
      A.spin += clamp((best.oa * fa.z * best.nx - best.oa * fa.x * best.nz) * J * wa * 0.05, -1.2, 1.2);
      B.spin -= clamp((best.ob * fb.z * best.nx - best.ob * fb.x * best.nz) * J * wb * 0.05, -1.2, 1.2);
      const impact = -rel;
      if (impact > 2.5) {
        audio.play('harsh_thud', { vol: Math.min(1, impact / 18) }); audio.play('metal_clang', { vol: Math.min(0.8, impact / 22), rate: rand(0.7, 0.9) });
        if (A === this.car || B === this.car) this.damageCar((impact - 3) * 1.4 * this.cop.ram, impact > 12 ? (this.cop.plating ? 'An armoured cruiser slams into the van.' : 'A cruiser slams into the van.') : '');
      }
    }
  }
  carHelp() { setHud('hud-help', 'W/S  ACCELERATE / BRAKE\nA/D  STEER\nSPACE  HANDBRAKE\nH  HORN\nE  GET OUT'); }
  footHelp() { setHud('hud-help', 'CLICK  WALK / ATTACK\nSHIFT / DOUBLE-CLICK  RUN\nRIGHT-CLICK  STOP\nQ / R  ROTATE VIEW\nG  BODY INTO THE SACK\nE  GET IN THE VAN'); }
  // ---- on foot (point and click) ------------------------------------------------
  async getOut() {
    this.busy = true;
    const car = this.car, w = WEAPONS.find(x => x.id === save.data.weapon);
    const a = await Actor.create(save.data.skin, 2.1);
    await a.setWeapon(w);
    if (this.game.mode !== this || this.done) { a.dispose(); this.busy = false; return; }
    const f = car.fwd(), side = new THREE.Vector3(f.z, 0, -f.x);
    const pos = car.pos.clone().addScaledVector(side, 1.9);
    this.foot = { actor: a, pos, yaw: car.heading, goal: null, run: false, stepT: 0, weapon: w, target: null, swing: null };
    $('hud-hp').style.display = ''; this.updateFootHp();
    this.collideFoot(pos);
    this.group.add(a.root);
    this.footCam = car.heading + Math.PI; this.footCamT = this.footCam;
    audio.stopLoop('engine'); audio.play('Car_Door_Open', { vol: 0.8 });
    if (Math.abs(car.speed) > 6) { audio.play('harsh_thud', { vol: 0.7 }); log('You bail out of the moving van and hit the snow rolling.', 'red'); }
    this.footHelp();
    this.busy = false;
  }
  getIn() {
    const f = this.foot; f.actor.dispose(); this.foot = null;
    $('hud-hp').style.display = 'none';
    audio.play('Car_Door_Close', { vol: 0.8 });
    setTimeout(() => { if (this.game.mode === this && !this.foot) { audio.play('Car_Engine_Start_Up', { vol: 0.6 }); audio.loop('engine', 'Car_Engine_Loop', 0.4, 0.7); } }, 250);
    this.camPos = this.car.pos.clone().add(this.car.fwd().multiplyScalar(-9)).add(new THREE.Vector3(0, 4, 0));
    this.carHelp();
  }
  nearHouse() { const p = this.foot ? this.foot.pos : this.car.pos; return Math.hypot(p.x - this.house.x, p.z - this.house.z) < this.houseR; }
  nearVan() { return this.foot && Math.hypot(this.foot.pos.x - this.car.pos.x, this.foot.pos.z - this.car.pos.z) < 3.8; }
  canEnterHouse() { return this.free ? this.canEnterFree() : this.dir === 'to' && this.nearHouse() && this.parked(); }
  stop() { if (this.foot) { this.foot.goal = null; this.foot.target = null; this.foot.pack = null; } }
  surfaceAt(x, z) { return this.surface(x, z); }
  groundAt(e) {
    const n = new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    this.ray.setFromCamera(n, this.camera);
    // walk the ray down onto the ground (no mesh raycast: the county is too big for that)
    const p = new THREE.Vector3(); let y = this.foot ? this.foot.pos.y : 0;
    for (let i = 0; i < 4; i++) {
      this.ground.constant = -y;
      if (!this.ray.ray.intersectPlane(this.ground, p)) return null;
      y = this.surface(p.x, p.z);
    }
    return p.setY(y);
  }
  onDown(e) {
    const f = this.foot; if (!f || f.dead || this.choosing || this.done) return;
    if (e.button === 2) { this.stop(); return; }
    const p = this.groundAt(e); if (!p) return;
    f.target = null; f.pack = null;
    let nearest = Infinity;
    for (const npc of this.outside) {
      if (npc.dead) continue;
      const center = npc.pos.clone().add(new THREE.Vector3(0, npc.height * 0.5, 0));
      const distance = this.ray.ray.distanceSqToPoint(center);
      if (distance < 0.65 ** 2 && distance < nearest) { nearest = distance; f.target = npc; }
    }
    if (f.target) { f.goal = f.target.pos.clone(); f.run = true; return; }
    const B = this.bounds; p.x = clamp(p.x, B.x0, B.x1); p.z = clamp(p.z, B.z0, B.z1);
    f.goal = p; f.run = this.game.keys.has('ShiftLeft') || this.game.keys.has('ShiftRight');
  }
  onDouble() { if (this.foot?.goal) this.foot.run = true; }
  collideFoot(p, r = 0.45) {
    let hit = false;
    for (const c of this.colliders.query(p.x, p.z, r + 1)) {
      if (p.x < c.x0 - r || p.x > c.x1 + r || p.z < c.z0 - r || p.z > c.z1 + r) continue;
      const dl = p.x - (c.x0 - r), dr = (c.x1 + r) - p.x, dt = p.z - (c.z0 - r), db = (c.z1 + r) - p.z;
      const m = Math.min(dl, dr, dt, db);
      if (m === dl) p.x -= dl; else if (m === dr) p.x += dr; else if (m === dt) p.z -= dt; else p.z += db;
      hit = true;
    }
    // don't walk through the van
    const car = this.car, fw = car.fwd(), d = p.clone().sub(car.pos);
    const lz = d.x * fw.x + d.z * fw.z, lx = d.x * fw.z - d.z * fw.x;
    if (Math.abs(lz) < 2.5 + r && Math.abs(lx) < 1.1 + r) {
      const pz = 2.5 + r - Math.abs(lz), px = 1.1 + r - Math.abs(lx);
      if (px < pz) p.addScaledVector(new THREE.Vector3(fw.z, 0, -fw.x), Math.sign(lx || 1) * px);
      else p.addScaledVector(fw, Math.sign(lz || 1) * pz);
    }
    const B = this.bounds; p.x = clamp(p.x, B.x0, B.x1); p.z = clamp(p.z, B.z0, B.z1);
    p.y = this.surfaceAt(p.x, p.z);
    return hit;
  }
  updateFoot(dt) {
    const f = this.foot, game = this.game;
    if (f.dead) {
      if (f.ragdoll) f.ragdoll.update(dt); else f.actor.animate(dt, 'dead', { deadT: (f.deadT = (f.deadT || 0) + dt), faceDown: true });
      this.camera.lookAt(f.pos.x, f.pos.y + 0.5, f.pos.z);
      return;
    }
    const run = f.run || game.touch.running || game.keys.has('ShiftLeft') || game.keys.has('ShiftRight');
    const speed = (run ? 4.6 : 2.4) * perks(save.data.upgrades).move;
    let moving = false;
    const w = f.weapon;
    if (f.target?.dead) { f.target = null; f.goal = null; }
    // walking over to a body to bag it
    if (f.pack) {
      const n = f.pack, p = this.bodyPos(n);
      if (!this.outside.includes(n)) f.pack = null;
      else if (Math.hypot(p.x - f.pos.x, p.z - f.pos.z) < 1.7) { f.pack = null; f.goal = null; this.packOutside(n); }
      else if (!f.goal) f.goal = p.clone();
    }
    if (f.target && !f.swing) {
      const d = f.pos.distanceTo(f.target.pos);
      if (d <= (w.gun ? w.reach - 0.5 : Math.max(0.45, w.reach - 0.8))) {
        f.goal = null;
        f.swing = { target: f.target, t: 0, duration: w.rate * perks(save.data.upgrades).swing, hit: false };
      } else f.goal = f.target.pos.clone();
    }
    if (f.swing) {
      const swing = f.swing;
      const gap = f.pos.distanceTo(swing.target.pos);
      f.goal = !swing.hit && gap > w.reach * 0.75 ? swing.target.pos.clone() : null;
      f.yaw = angleLerp(f.yaw, Math.atan2(swing.target.pos.x - f.pos.x, swing.target.pos.z - f.pos.z), dt * 12);
      swing.t += dt;
      if (!swing.hit && swing.t >= swing.duration * 0.5) {
        swing.hit = true;
        if (f.pos.distanceTo(swing.target.pos) <= w.reach + 0.5) {
          const t = swing.target;
          audio.play(pick(['splat_quick', 'splat_double_quick', 'crunch_quick']), { vol: 0.7 });
          this.damageOutside(t, weaponDamage(w, save.data.upgrades), t.pos.clone().sub(f.pos), 4, w);
        }
      }
    }
    if (f.goal) {
      const dx = f.goal.x - f.pos.x, dz = f.goal.z - f.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.15) { f.goal = null; f.run = false; }
      else {
        const before = f.pos.clone(), s = Math.min(d, speed * dt);
        moving = true;
        if (f.slideT > 0) {
          // stepping sideways around whatever was in the way (the van, a fence), until the way ahead is open
          const probe = f.pos.clone(); probe.x += dx / d * s; probe.z += dz / d * s; this.collideFoot(probe);
          f.slideT = probe.distanceTo(f.pos) > s * 0.6 ? 0 : Math.max(0.05, f.slideT - dt * 0.2);
          f.pos.x += dz / d * s * f.side; f.pos.z -= dx / d * s * f.side; this.collideFoot(f.pos);
          f.yaw = angleLerp(f.yaw, Math.atan2(dz * f.side, -dx * f.side), 1 - Math.exp(-dt * 12));
          if (f.pos.distanceTo(before) < s * 0.15) { f.side = -f.side; f.slideT = 0.9; if ((f.stuckT = (f.stuckT || 0) + 1) > 3) { f.slideT = 0; f.stuckT = 0; f.goal = null; f.target = null; } }
        } else {
          f.pos.x += dx / d * s; f.pos.z += dz / d * s;
          this.collideFoot(f.pos);
          f.yaw = angleLerp(f.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 12));
          if (f.pos.distanceTo(before) < s * 0.15) {
            f.pos.copy(before);
            if (f.target) { f.side = f.side || (Math.random() < 0.5 ? -1 : 1); f.slideT = 0.6; }
            else if ((f.stuckT = (f.stuckT || 0) + dt) > 0.4) { f.goal = null; f.stuckT = 0; }
          } else f.stuckT = 0;
        }
      }
    }
    if (moving) { f.stepT -= dt; if (f.stepT <= 0) { f.stepT = run ? 0.3 : 0.5; audio.play('foley_footstep_vinyl_' + (1 + Math.floor(Math.random() * 4)), { vol: run ? 0.3 : 0.16, rate: 0.6 }); } }
    if (f.swing) {
      f.actor.animate(dt, 'attack', { weapon: true, k: Math.min(1, f.swing.t / f.swing.duration), anim: w.anim, kind: w.kind });
      if (f.swing.t >= f.swing.duration) f.swing = null;
    } else f.actor.animate(dt, moving ? (run ? 'run' : 'walk') : 'idle', { weapon: true, speed, menace: !moving });
    f.actor.root.position.set(f.pos.x, f.pos.y, f.pos.z); f.actor.root.rotation.y = f.yaw;
    // camera: high three-quarter view, rotatable
    if (game.isKeyDown('KeyQ')) this.footCamT -= dt * 2.2;
    if (game.isKeyDown('KeyR')) this.footCamT += dt * 2.2;
    this.footCam = lerp(this.footCam, this.footCamT, 1 - Math.exp(-dt * 6));
    const want = new THREE.Vector3(f.pos.x - Math.sin(this.footCam) * 7.5, f.pos.y + 8.5, f.pos.z - Math.cos(this.footCam) * 7.5);
    this.camPos.lerp(want, 1 - Math.exp(-dt * 5));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(f.pos.x, f.pos.y + 1, f.pos.z);
  }
  exit() {
    this.ready = false;
    $('list-btn').hidden = true;
    // a target still running around outside is gone by the time you come back out
    for (const npc of this.outside) if (npc.p.isTarget && !npc.dead && this.free) this.targetGotAway(npc.p);
    for (const npc of this.outside) npc.actor.dispose();
    this.outside = []; this.outsideLabels.clear();
    this.gore.clear(); this.disposeParts();
    if (this.foot) { this.foot.actor.dispose(); this.foot = null; }
    for (const c of this.cops) this.group.remove(c.car.obj);
    this.cops = [];
    for (const s of this.sirens || []) s.intensity = 0;
    save.write();
    this.scene.remove(this.group);
    freeGPU(this.scene);
    audio.stopLoop('engine'); audio.stopLoop('wind');
    $('hud-arrow').style.display = 'none'; $('hud-van').style.display = 'none'; $('minimap').style.display = 'none'; $('hud-hp').style.display = ''; setHud('hud-speed', ''); setHud('hud-prompt', ''); setHud('hud-help', '');
    screen('');
  }
  onKey(e) {
    if (e.code === 'KeyH') audio.play('Car_Horn', { vol: 0.6 });
    if (this.choosing || this.done || this.busy || this.entering) return;
    if (e.code === 'KeyE') {
      if (!this.foot) {
        if (this.dir === 'to' && this.parked()) this.chooseEntry();
        else if (this.canEnterFree()) this.startFreeHouse();
        else if (this.canGoHome()) this.askEndNight();
        else this.getOut();
      } else if (this.nearVan()) this.getIn();
    }
    if (e.code === 'KeyF' && this.foot && this.canEnterHouse()) { this.stop(); if (this.free) this.startFreeHouse(); else this.chooseEntry(); }
    if (e.code === 'KeyG' && this.foot) this.startPack();
  }
  chooseEntry() {
    this.choosing = true;
    const job = this.game.job; const tier3 = job.def.tier >= 3;
    const lock = save.has('lockpicks') && !job.jammed;
    const backLabel = this.address.plan.entries.back.label;
    const el = screen(`<div class="choice panel"><div class="q">How do you get in?</div>
      <button class="btn" id="e-front" ${tier3 ? 'disabled' : ''}>FRONT DOOR ${tier3 ? '(dead-bolted)' : '- force it (noisy)'}</button>
      <button class="btn" id="e-back" ${lock ? '' : 'disabled'}>${esc(backLabel)} - pick the lock (quiet)${job.jammed ? ' [lock jammed]' : save.has('lockpicks') ? '' : ' [needs Lockpick Set]'}</button>
      ${this.foot ? '' : '<button class="btn" id="e-walk">GET OUT AND LOOK AROUND</button>'}
      <button class="btn" id="e-cancel">NOT YET</button></div>`);
    const go = (entry) => {
      // from here on the van is being left behind: no second door choice while the house loads
      if (this.entering) return;
      screen(''); this.choosing = false; this.entering = true;
      job.parked = { pos: this.car.pos.clone(), heading: this.car.heading, foot: this.foot ? this.foot.pos.clone() : null };
      audio.stopLoop('engine'); audio.play('Car_Engine_Turning_Off', { vol: 0.6 }); audio.play('Car_Door_Open', { vol: 0.8 });
      this.game.enterHouse(entry);
    };
    el.querySelector('#e-front').onclick = () => go('front');
    el.querySelector('#e-back').onclick = async () => {
      screen('');
      const { result, misses } = await pickLock({ stealth: save.level('stealth'), touch: this.game.touch.active });
      if (this.game.mode !== this) return;
      if (result === 'open') { job.lockNoise = misses >= 2; go('back'); return; }
      if (result === 'jammed') { job.jammed = true; job.lockNoise = true; log('The pick snapped off in the lock. That door is not opening now.', 'red'); }
      this.chooseEntry();
    };
    el.querySelector('#e-cancel').onclick = () => { screen(''); this.choosing = false; };
    const walk = el.querySelector('#e-walk'); if (walk) walk.onclick = () => { screen(''); this.choosing = false; this.getOut(); };
  }
  collide(car) {
    const r = CAR_R; let hit = false;
    for (const off of [CAR_OFF, -CAR_OFF]) {
      const f = car.fwd().multiplyScalar(off);
      for (const c of this.colliders.query(car.pos.x + f.x, car.pos.z + f.z, r + 1)) {
        const px = car.pos.x + f.x, pz = car.pos.z + f.z;
        if (px < c.x0 - r || px > c.x1 + r || pz < c.z0 - r || pz > c.z1 + r) continue;
        // push out along the smallest penetration
        const dl = px - (c.x0 - r), dr = (c.x1 + r) - px, dt = pz - (c.z0 - r), db = (c.z1 + r) - pz;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) car.pos.x -= dl; else if (m === dr) car.pos.x += dr; else if (m === dt) car.pos.z -= dt; else car.pos.z += db;
        hit = true;
      }
    }
    const B = this.bounds;
    if (car.pos.x < B.x0 || car.pos.x > B.x1 || car.pos.z < B.z0 || car.pos.z > B.z1) hit = true;
    car.pos.x = clamp(car.pos.x, B.x0, B.x1); car.pos.z = clamp(car.pos.z, B.z0, B.z1);
    if (hit) {
      const impact = Math.abs(car.speed);
      if (impact > 6 && car === this.car) {
        audio.play('harsh_thud', { vol: Math.min(1, impact / 15) }); audio.play('metal_clang', { vol: 0.4 });
        this.damageCar((impact - 6) * 2.2, impact > 14 ? 'You plough the van into a tree.' : '');
      }
      car.speed *= -0.25;
    }
  }
  physics(car, dt, throttle, steerIn, hand, maxSpeed) {
    car.steer = lerp(car.steer, steerIn * 0.62, 1 - Math.exp(-dt * 8));
    if (throttle > 0) car.speed += (car.speed < 0 ? 22 : 10) * dt;
    else if (throttle < 0) car.speed -= (car.speed > 0 ? 22 : 7) * dt;
    if (!throttle) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), (3 + car.speed * car.speed * 0.01) * dt);
    if (hand) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 26 * dt);
    if (car.speed > maxSpeed) car.speed = Math.max(maxSpeed, car.speed - 14 * dt);
    car.speed = Math.max(car.speed, -8);
    const turn = car.speed / 2.9 * Math.tan(car.steer) * (hand ? 1.5 : 1);
    car.heading += (turn + car.spin) * dt;
    car.spin *= Math.exp(-dt * 3.5);
    car.pos.addScaledVector(car.fwd(), car.speed * dt);
    this.collide(car);
    car.pos.y = this.surfaceAt(car.pos.x, car.pos.z);
    car.sync();
  }
  update(dt) {
    const g = this.game, car = this.car; if (!car || !this.ready) return;
    const maxSpeed = this.maxSpeed();
    const thr = (g.isKeyDown('KeyW') || g.isKeyDown('ArrowUp') ? 1 : 0) - (g.isKeyDown('KeyS') || g.isKeyDown('ArrowDown') ? 1 : 0);
    const st = (g.isKeyDown('KeyA') || g.isKeyDown('ArrowLeft') ? 1 : 0) - (g.isKeyDown('KeyD') || g.isKeyDown('ArrowRight') ? 1 : 0);
    if (this.foot || this.choosing || this.done) this.physics(car, dt, 0, 0, true, maxSpeed); // empty van skids to a stop
    else this.physics(car, dt, thr, st, g.isKeyDown('Space'), maxSpeed);
    const me = this.foot ? this.foot.pos : car.pos;

    // police AI
    if (this.cops.length && !this.done) {
      // the cruisers go for the van: wrecking it is how they bust you
      // they go for the van, or for Krampus himself when he is out of it
      const onFoot = this.foot && !this.foot.dead;
      this.updateCops(dt, onFoot ? this.foot.pos : car.pos, onFoot ? new THREE.Vector3() : car.fwd().multiplyScalar(car.speed));
      if ((this.copWaveT -= dt) <= 0) this.copsWave();
      const nearest = this.copDistance(me);
      setHud('hud-timer', `COPS ${this.activeCops().length} · ${Math.round(nearest)}m`);
    }
    this.carContacts();
    if (!this.done) this.outsideContacts();
    // camera
    const f = car.fwd();
    if (this.foot) this.updateFoot(dt);
    else {
      const want = car.pos.clone().addScaledVector(f, -8.5).add(new THREE.Vector3(0, 3.6, 0));
      this.camPos.lerp(want, 1 - Math.exp(-dt * 4));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(car.pos.x + f.x * 4, car.pos.y + 1.2, car.pos.z + f.z * 4);
    }
    if (!this.done) { this.updateOutside(dt); this.updatePeds(dt); }
    this.muzzle.intensity = Math.max(0, this.muzzle.intensity - dt * 200);
    for (const npc of this.outside) if (!npc.dead) {
      const text = npc.callT > 0 ? `CALLING POLICE ${npc.callT.toFixed(1)}s` : npc.p.isTarget ? 'TARGET' : npc.calm || npc.cop ? '' : '!';
      this.outsideLabels.set(npc.key, text, npc.callT > 0 ? 'alert' : npc.p.isTarget ? 'target' : 'name', npc.pos.clone().add(new THREE.Vector3(0, npc.height + 0.3, 0)), this.camera);
    }
    if (this.jolt > 0) { this.camera.position.x += rand(-1, 1) * this.jolt * 0.4; this.camera.position.y += rand(-1, 1) * this.jolt * 0.3; this.jolt = Math.max(0, this.jolt - dt * 2.5); }
    // a battered van leans and rattles
    const body = car.obj.children[0];
    if (body) { body.rotation.z = this.damage * 0.05; body.rotation.x = this.damage > 0.5 ? Math.sin(performance.now() / 40) * 0.006 * this.damage * Math.min(1, Math.abs(car.speed) / 5) : 0; }
    this.updateSmoke(dt);
    // lights
    this.head.position.copy(car.pos).addScaledVector(f, 2.2).setY(car.pos.y + 1.0);
    this.headTarget.position.copy(car.pos).addScaledVector(f, 14).setY(car.pos.y);
    this.head.intensity = this.damage > 0.75 && Math.random() < 0.08 * this.damage ? 10 : 120;
    if ((this.lampT = (this.lampT || 0) - dt) <= 0) {
      this.lampT = 0.4;
      const near = this.lamps.filter(p => Math.abs(p.x - me.x) < 90 && Math.abs(p.z - me.z) < 90).sort((a, b) => a.distanceToSquared(me) - b.distanceToSquared(me)).slice(0, this.lampLights.length);
      this.lampLights.forEach((l, i) => { if (near[i]) { l.position.copy(near[i]); l.intensity = 110; } else l.intensity = 0; });
    }
    this.beacon.intensity = 60 + Math.sin(performance.now() / 200) * 40;
    this.snow.update(dt, this.camera.position);
    this.gore.update(dt);
    // sound + hud
    if (!this.foot) audio.loop('engine', 'Car_Engine_Loop', 0.35 + Math.abs(car.speed) / 20 * 0.3, 0.7 + Math.abs(car.speed) / 20 * 1.1);
    setHud('hud-speed', this.foot ? 'ON FOOT' : `${Math.round(Math.abs(car.speed) * 3.6)} KM/H`);
    const hp = 1 - this.damage, bar = $('hud-van');
    bar.querySelector('.fill').style.width = Math.round(hp * 100) + '%';
    bar.querySelector('.fill').style.background = hp > 0.5 ? '#c8c8c8' : hp > 0.2 ? '#e0a030' : '#e02020';
    bar.querySelector('.lbl').textContent = this.damage >= 1 ? 'VAN WRECKED' : `VAN ${Math.round(hp * 100)}%`;
    const toD = this.dest.clone().sub(me); const dist = Math.hypot(toD.x, toD.z);
    const camF = new THREE.Vector3(); this.camera.getWorldDirection(camF);
    // free roam: to the target's house, or to the county line while the police are after you
    const aim = this.foot && this.dir === 'home' ? car.pos.clone().sub(me) : this.free && this.targetPos && !this.cops.length ? this.targetPos.clone().sub(me) : toD;
    const ang = Math.atan2(aim.x, aim.z) - Math.atan2(camF.x, camF.z);
    $('hud-arrow').style.transform = `translateX(-50%) rotate(${-ang}rad)`;
    if ((this.mapT = (this.mapT || 0) - dt) <= 0) { this.mapT = 1 / 30; const l = Math.hypot(camF.x, camF.z) || 1; this.drawMinimap(me, { x: camF.x / l, z: camF.z / l }); }
    const interact = g.touch.active ? '' : '[E] ';
    const enter = g.touch.active ? '' : '[F] ';
    if (this.dir === 'to') {
      const parked = this.parked(), inField = this.inField();
      this.arrived = parked;
      const van = this.nearVan() ? interact + 'GET IN THE VAN' : '';
      let prompt;
      if (this.choosing) prompt = '';
      else if (this.foot) prompt = this.nearHouse() ? (parked ? enter + 'BREAK IN' : 'PARK THE VAN IN THE RED FIELD FIRST') + (van ? '   ' + van : '') : van || `${Math.round(dist)}m`;
      else prompt = parked ? interact + 'START THE JOB' : inField ? 'STOP THE VAN...' : dist < 25 ? 'PARK IN THE RED FIELD' : `${Math.round(dist)}m`;
      setHud('hud-prompt', prompt);
      // field pulses; goes solid once you're parked in it
      const F = this.field, t = performance.now() / 1000;
      F.fill.material.opacity = parked ? 0.55 : 0.2 + 0.15 * Math.sin(t * 4);
      F.frameMat.color.setHex(parked ? 0xff5050 : inField ? 0xff9020 : 0xff1010);
      F.glow.intensity = parked ? 40 : 18 + 10 * Math.sin(t * 4);
      F.beam.visible = !parked;
      if (parked && !this.wasParked) audio.play('Car_Parking_Brake', { vol: 0.6 });
      this.wasParked = parked;
    } else if (this.free) {
      if (!this.done) this.updateFree(dt, me, interact, enter);
    } else if (!this.done) {
      setHud('hud-prompt', this.nearVan() ? interact + 'GET IN THE VAN' : `${Math.round(dist)}m to the county line`);
      if (dist < 14) { this.done = true; audio.play('Car_Parking_Brake', { vol: 0.7 }); g.finishJob(false); }
    }
  }
}
