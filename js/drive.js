// Driving section: the only non point-and-click part. Drive the van to the victim's house (and away again).
import * as THREE from 'three';
import { loadGLB, cloneScene, clamp, lerp, angleLerp, pick, rand } from './assets.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Snow } from './fx.js';
import { $, hud, setHud, log, screen, esc } from './ui.js';
import { fullName } from './list.js';
import { Actor } from './actor.js';
import { WEAPONS } from './data.js';
import { buildVillage } from './village.js';
import { outsideEntry } from './interior.js';

const BOUNDS = { x0: -155, x1: 155, z0: -155, z1: 155 };

class Car {
  constructor(obj) {
    this.obj = obj; this.pos = new THREE.Vector3(); this.heading = 0; this.speed = 0; this.steer = 0;
  }
  fwd(out = new THREE.Vector3()) { return out.set(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  sync() { this.obj.position.copy(this.pos); this.obj.rotation.y = this.heading; }
}

export class Drive {
  constructor(game) { this.game = game; this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 260); this.ray = new THREE.Raycaster(); this.ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); }
  async setup() {
    const g = this.game;
    const village = await buildVillage(g.world.village);
    this.scene = village.scene;
    this.colliders = village.colliders;
    this.roads = village.roads;
    this.terrain = village.terrain;
    this.group = new THREE.Group();
    this.group.add(new THREE.HemisphereLight(0x7080b0, 0x101018, 0.9));
    const moon = new THREE.DirectionalLight(0x8899dd, 0.9); moon.position.set(-40, 80, 30); this.group.add(moon);
    this.lamps = village.lamps;
    this.lampLights = [];
    for (let i = 0; i < 8; i++) { const l = new THREE.PointLight(0xffc070, 110, 32, 1.5); this.group.add(l); this.lampLights.push(l); }
    this.head = new THREE.SpotLight(0xfff2cc, 120, 45, 0.55, 0.5, 1.2); this.headTarget = new THREE.Object3D();
    this.group.add(this.head, this.headTarget); this.head.target = this.headTarget;
    this.beacon = new THREE.PointLight(0xff1010, 80, 30, 1.2); this.group.add(this.beacon);
    this.snow = new Snow(this.group, 2600);
    // The map marks spots for decorations beside the streets.
    try {
      const xm = (await loadGLB('assets/xmas/christmas_props.glb')).scene;
      const find = (re) => { const r = []; xm.traverse(o => { if (re.test(o.name) && o.parent === xm) r.push(o); }); if (!r.length) xm.traverse(o => { if (re.test(o.name) && !r.some(p => p.getObjectById(o.id))) r.push(o); }); return r; };
      const tree = (await loadGLB('assets/xmas/xmastree.glb')).scene;
      const props = {
        'Christmas Tree': { models: [tree], height: 2.2 },
        Snowman: { models: find(/^Snowman/i), height: 1.6 },
        Gifts: { models: find(/^Gift/i), height: 0.6 },
      };
      for (const { tag, name, position } of g.world.village.records) {
        if (tag !== 'decoration') continue;
        const prop = props[name];
        if (!prop?.models?.length) continue;
        const o = cloneScene(pick(prop.models)); o.position.set(0, 0, 0);
        const b = new THREE.Box3().setFromObject(o); const h = b.max.y - b.min.y || 1;
        o.scale.setScalar(prop.height / h);
        o.position.fromArray(position); o.rotation.y = rand(0, 6);
        this.group.add(o);
      }
    } catch (e) { console.warn(e); }
    this.field = this.makeField(); this.group.add(this.field.root);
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
  async enter(dir) {
    if (!this.group) await this.setup();
    const g = this.game, job = g.job;
    this.dir = dir; this.done = false; this.arrived = false; this.bustT = 0; this.busy = false;
    if (this.foot) { this.foot.actor.dispose(); this.foot = null; }
    this.scene.add(this.group);
    this.scene.fog = new THREE.Fog(0x0b0e1a, 12, 110); this.scene.background = new THREE.Color(0x0b0e1a);
    if (this.car) this.group.remove(this.car.obj);
    this.car = new Car(await this.loadCar(save.data.car)); this.group.add(this.car.obj);
    const house = g.world.houses[job.def.house];
    this.address = house;
    this.house = new THREE.Vector3(house.pos[0], 0, house.pos[2]);
    this.houseR = 17;
    if (dir === 'to') { this.car.pos.copy(g.world.village.start); this.car.heading = g.world.village.heading; this.placeField(house); this.dest = this.field.pos; }
    else { this.car.pos.copy(job.parked.pos); this.car.heading = job.parked.heading; this.dest = g.world.village.start; this.field.root.visible = false; }
    this.car.speed = 0; this.car.sync();
    this.beacon.visible = dir === 'to';
    this.beacon.position.set(this.house.x, 7, this.house.z);
    // police chase on the way home if witnesses escaped / the cops were called
    if (this.police) { this.group.remove(this.police.obj); this.police = null; }
    if (dir === 'home' && (job.heat || job.escaped.length)) {
      this.police = new Car(await this.loadCar('Car5_Police')); this.group.add(this.police.obj);
      const back = this.car.fwd().multiplyScalar(-35);
      this.police.pos.copy(this.car.pos).add(back); this.police.heading = this.car.heading; this.police.sync();
      this.siren = new THREE.PointLight(0xff0000, 40, 18, 1.4); this.police.obj.add(this.siren); this.siren.position.set(0, 2.2, 0);
      log('Sirens. Someone talked. LOSE THEM - get back to the edge of town.', 'blue');
    }
    hud(true); $('hud-arrow').style.display = 'block';
    setHud('hud-objective', dir === 'to' ? `${g.world.village.name} · ${job.def.address} - ${fullName(job.def)}` : 'Get out of the neighbourhood');
    setHud('hud-coal', String(save.data.coal)); setHud('hud-timer', ''); $('hud-hp').style.display = 'none'; setHud('hud-weapon', '');
    this.carHelp();
    $('hud-help').style.whiteSpace = 'pre';
    audio.play('Car_Door_Close', { vol: 0.8 });
    setTimeout(() => audio.play('Car_Engine_Start_Up', { vol: 0.7 }), 300);
    setTimeout(() => { if (this.game.mode === this && !this.foot) audio.loop('engine', 'Car_Engine_Loop', 0.4, 0.7); }, 1300);
    audio.loop('wind', 'ambient_wind', 0.35);
    audio.playMusic('drive', 0.35);
    this.camPos = this.car.pos.clone().add(this.car.fwd().multiplyScalar(-9)).add(new THREE.Vector3(0, 4, 0));
    if (dir === 'to') log(`${fullName(job.def)}. ${job.def.address}. ${job.def.sin}`, 'red');
    // walked here? then you come out of the house on foot and have to get back to the van
    if (dir === 'home' && job.parked.foot) {
      audio.stopLoop('engine');
      await this.getOut();
      if (this.foot) { this.foot.pos.copy(outsideEntry(house, job.exitEntry || job.entry || 'front')); this.collideFoot(this.foot.pos); this.camPos.copy(this.foot.pos).add(new THREE.Vector3(0, 8.5, 7.5)); }
      log('The van is where you left it. Get back to it.', 'red');
    }
  }
  carHelp() { setHud('hud-help', 'W/S  ACCELERATE / BRAKE\nA/D  STEER\nSPACE  HANDBRAKE\nH  HORN\nE  GET OUT'); }
  footHelp() { setHud('hud-help', 'CLICK  WALK\nSHIFT / DOUBLE-CLICK  RUN\nRIGHT-CLICK  STOP\nQ / R  ROTATE VIEW\nE  GET IN THE VAN'); }
  // ---- on foot (point and click) ------------------------------------------------
  async getOut() {
    this.busy = true;
    const car = this.car, w = WEAPONS.find(x => x.id === save.data.weapon);
    const a = await Actor.create(save.data.skin, 2.1);
    await a.setWeapon(w);
    if (this.game.mode !== this || this.done) { a.dispose(); this.busy = false; return; }
    const f = car.fwd(), side = new THREE.Vector3(f.z, 0, -f.x);
    const pos = car.pos.clone().addScaledVector(side, 1.9);
    this.foot = { actor: a, pos, yaw: car.heading, goal: null, run: false, stepT: 0 };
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
    audio.play('Car_Door_Close', { vol: 0.8 });
    setTimeout(() => { if (this.game.mode === this && !this.foot) { audio.play('Car_Engine_Start_Up', { vol: 0.6 }); audio.loop('engine', 'Car_Engine_Loop', 0.4, 0.7); } }, 250);
    this.camPos = this.car.pos.clone().add(this.car.fwd().multiplyScalar(-9)).add(new THREE.Vector3(0, 4, 0));
    this.carHelp();
  }
  nearHouse() { const p = this.foot ? this.foot.pos : this.car.pos; return Math.hypot(p.x - this.house.x, p.z - this.house.z) < this.houseR; }
  nearVan() { return this.foot && Math.hypot(this.foot.pos.x - this.car.pos.x, this.foot.pos.z - this.car.pos.z) < 3.8; }
  canEnterHouse() { return this.dir === 'to' && this.nearHouse() && this.parked(); }
  stop() { if (this.foot) this.foot.goal = null; }
  surfaceAt(x, z) {
    this.ray.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
    return this.ray.intersectObjects([...this.roads, this.terrain], false)[0]?.point.y ?? 0;
  }
  groundAt(e) {
    const n = new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    this.ray.setFromCamera(n, this.camera);
    return this.ray.intersectObjects([...this.roads, this.terrain], false)[0]?.point || null;
  }
  onDown(e) {
    const f = this.foot; if (!f || this.choosing || this.done) return;
    if (e.button === 2) { this.stop(); return; }
    const p = this.groundAt(e); if (!p) return;
    p.x = clamp(p.x, BOUNDS.x0, BOUNDS.x1); p.z = clamp(p.z, BOUNDS.z0, BOUNDS.z1);
    f.goal = p; f.run = this.game.keys.has('ShiftLeft') || this.game.keys.has('ShiftRight');
  }
  onDouble() { if (this.foot?.goal) this.foot.run = true; }
  collideFoot(p, r = 0.45) {
    let hit = false;
    for (const c of this.colliders) {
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
    p.x = clamp(p.x, BOUNDS.x0, BOUNDS.x1); p.z = clamp(p.z, BOUNDS.z0, BOUNDS.z1);
    p.y = this.surfaceAt(p.x, p.z);
    return hit;
  }
  updateFoot(dt) {
    const f = this.foot, game = this.game;
    const run = f.run || game.touch.running || game.keys.has('ShiftLeft') || game.keys.has('ShiftRight');
    const speed = (run ? 4.6 : 2.4) * (save.has('hooves') ? 1.25 : 1);
    let moving = false;
    if (f.goal) {
      const dx = f.goal.x - f.pos.x, dz = f.goal.z - f.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.15) { f.goal = null; f.run = false; }
      else {
        const before = f.pos.clone();
        f.pos.x += dx / d * Math.min(d, speed * dt); f.pos.z += dz / d * Math.min(d, speed * dt);
        this.collideFoot(f.pos);
        f.yaw = angleLerp(f.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 12));
        moving = true;
        if (f.pos.distanceTo(before) < speed * dt * 0.15) { f.stuckT = (f.stuckT || 0) + dt; if (f.stuckT > 0.4) { f.goal = null; f.stuckT = 0; } } else f.stuckT = 0;
      }
    }
    if (moving) { f.stepT -= dt; if (f.stepT <= 0) { f.stepT = run ? 0.3 : 0.5; audio.play('foley_footstep_vinyl_' + (1 + Math.floor(Math.random() * 4)), { vol: run ? 0.3 : 0.16, rate: 0.6 }); } }
    f.actor.animate(dt, moving ? (run ? 'run' : 'walk') : 'idle', { weapon: true, speed, menace: !moving });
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
    if (this.foot) { this.foot.actor.dispose(); this.foot = null; }
    this.scene.remove(this.group);
    audio.stopLoop('engine'); audio.stopLoop('wind');
    $('hud-arrow').style.display = 'none'; $('hud-hp').style.display = ''; setHud('hud-speed', ''); setHud('hud-prompt', ''); setHud('hud-help', '');
    screen('');
  }
  onKey(e) {
    if (e.code === 'KeyH') audio.play('Car_Horn', { vol: 0.6 });
    if (this.choosing || this.done || this.busy) return;
    if (e.code === 'KeyE') { if (!this.foot) { if (this.dir === 'to' && this.parked()) this.chooseEntry(); else this.getOut(); } else if (this.nearVan()) this.getIn(); }
    if (e.code === 'KeyF' && this.foot && this.canEnterHouse()) { this.stop(); this.chooseEntry(); }
  }
  chooseEntry() {
    this.choosing = true;
    const job = this.game.job; const tier3 = job.def.tier >= 3;
    const lock = save.has('lockpicks');
    const el = screen(`<div class="choice panel"><div class="q">How do you get in?</div>
      <button class="btn" id="e-front" ${tier3 ? 'disabled' : ''}>FRONT DOOR ${tier3 ? '(dead-bolted)' : '- force it (noisy)'}</button>
      <button class="btn" id="e-back" ${lock ? '' : 'disabled'}>${this.address.plan.entries.back.label} - unlock (silent)${lock ? '' : ' [needs Lockpick Set]'}</button>
      ${this.foot ? '' : '<button class="btn" id="e-walk">GET OUT AND LOOK AROUND</button>'}
      <button class="btn" id="e-cancel">NOT YET</button></div>`);
    const go = (entry) => {
      screen(''); this.choosing = false;
      job.parked = { pos: this.car.pos.clone(), heading: this.car.heading, foot: this.foot ? this.foot.pos.clone() : null };
      audio.stopLoop('engine'); audio.play('Car_Engine_Turning_Off', { vol: 0.6 }); audio.play('Car_Door_Open', { vol: 0.8 });
      this.game.enterHouse(entry);
    };
    el.querySelector('#e-front').onclick = () => go('front');
    el.querySelector('#e-back').onclick = () => go('back');
    el.querySelector('#e-cancel').onclick = () => { screen(''); this.choosing = false; };
    const walk = el.querySelector('#e-walk'); if (walk) walk.onclick = () => { screen(''); this.choosing = false; this.getOut(); };
  }
  collide(car) {
    const r = 1.1; let hit = false;
    for (const off of [1.5, -1.5]) {
      const f = car.fwd().multiplyScalar(off); const px = car.pos.x + f.x, pz = car.pos.z + f.z;
      for (const c of this.colliders) {
        if (px < c.x0 - r || px > c.x1 + r || pz < c.z0 - r || pz > c.z1 + r) continue;
        // push out along the smallest penetration
        const dl = px - (c.x0 - r), dr = (c.x1 + r) - px, dt = pz - (c.z0 - r), db = (c.z1 + r) - pz;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) car.pos.x -= dl; else if (m === dr) car.pos.x += dr; else if (m === dt) car.pos.z -= dt; else car.pos.z += db;
        hit = true;
      }
    }
    car.pos.x = clamp(car.pos.x, BOUNDS.x0, BOUNDS.x1); car.pos.z = clamp(car.pos.z, BOUNDS.z0, BOUNDS.z1);
    if (hit) {
      if (Math.abs(car.speed) > 6 && car === this.car) { audio.play('harsh_thud', { vol: Math.min(1, Math.abs(car.speed) / 15) }); audio.play('metal_clang', { vol: 0.4 }); }
      car.speed *= -0.25;
    }
  }
  physics(car, dt, throttle, steerIn, hand, maxSpeed) {
    car.steer = lerp(car.steer, steerIn * 0.62, 1 - Math.exp(-dt * 8));
    if (throttle > 0) car.speed += (car.speed < 0 ? 22 : 10) * dt;
    else if (throttle < 0) car.speed -= (car.speed > 0 ? 22 : 7) * dt;
    if (!throttle) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), (3 + car.speed * car.speed * 0.01) * dt);
    if (hand) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 26 * dt);
    car.speed = clamp(car.speed, -8, maxSpeed);
    const turn = car.speed / 2.9 * Math.tan(car.steer) * (hand ? 1.5 : 1);
    car.heading += turn * dt;
    car.pos.addScaledVector(car.fwd(), car.speed * dt);
    this.collide(car);
    car.pos.y = this.surfaceAt(car.pos.x, car.pos.z);
    car.sync();
  }
  update(dt) {
    const g = this.game, car = this.car; if (!car) return;
    const maxSpeed = save.has('chains') ? 26 : 20;
    const thr = (g.isKeyDown('KeyW') || g.isKeyDown('ArrowUp') ? 1 : 0) - (g.isKeyDown('KeyS') || g.isKeyDown('ArrowDown') ? 1 : 0);
    const st = (g.isKeyDown('KeyA') || g.isKeyDown('ArrowLeft') ? 1 : 0) - (g.isKeyDown('KeyD') || g.isKeyDown('ArrowRight') ? 1 : 0);
    if (this.foot) this.physics(car, dt, 0, 0, true, maxSpeed); // empty van skids to a stop
    else if (!this.choosing && !this.done) this.physics(car, dt, thr, st, g.isKeyDown('Space'), maxSpeed);
    const me = this.foot ? this.foot.pos : car.pos;
    // police AI
    if (this.police && !this.done) {
      const p = this.police, to = me.clone().sub(p.pos); const dist = to.length();
      const want = Math.atan2(to.x, to.z); let d = want - p.heading; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.physics(p, dt, dist > 4 ? 1 : 0, clamp(d * 2, -1, 1), false, maxSpeed * 0.86);
      this.siren.color.setHex(Math.floor(performance.now() / 180) % 2 ? 0xff0000 : 0x0030ff);
      if (dist < 6) this.bustT += dt; else this.bustT = Math.max(0, this.bustT - dt * 0.5);
      setHud('hud-timer', this.bustT > 0.1 ? `BUSTED ${Math.round(this.bustT / 2.5 * 100)}%` : `COPS ${Math.round(dist)}m`);
      if (this.bustT > 2.5) { this.done = true; audio.play('synth_error'); log('BUSTED.', 'blue'); setTimeout(() => g.finishJob(true), 800); }
    }
    // camera
    const f = car.fwd();
    if (this.foot) this.updateFoot(dt);
    else {
      const want = car.pos.clone().addScaledVector(f, -8.5).add(new THREE.Vector3(0, 3.6, 0));
      this.camPos.lerp(want, 1 - Math.exp(-dt * 4));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(car.pos.x + f.x * 4, car.pos.y + 1.2, car.pos.z + f.z * 4);
    }
    // lights
    this.head.position.copy(car.pos).addScaledVector(f, 2.2).setY(1.0);
    this.headTarget.position.copy(car.pos).addScaledVector(f, 14).setY(0);
    if ((this.lampT = (this.lampT || 0) - dt) <= 0) {
      this.lampT = 0.4;
      const near = [...this.lamps].sort((a, b) => a.distanceToSquared(me) - b.distanceToSquared(me)).slice(0, this.lampLights.length);
      near.forEach((p, i) => this.lampLights[i].position.copy(p));
    }
    this.beacon.intensity = 60 + Math.sin(performance.now() / 200) * 40;
    this.snow.update(dt, this.camera.position);
    // sound + hud
    if (!this.foot) audio.loop('engine', 'Car_Engine_Loop', 0.35 + Math.abs(car.speed) / maxSpeed * 0.3, 0.7 + Math.abs(car.speed) / maxSpeed * 1.1);
    setHud('hud-speed', this.foot ? 'ON FOOT' : `${Math.round(Math.abs(car.speed) * 3.6)} KM/H`);
    const toD = this.dest.clone().sub(me); const dist = Math.hypot(toD.x, toD.z);
    const camF = new THREE.Vector3(); this.camera.getWorldDirection(camF);
    const aim = this.foot && this.dir === 'home' ? car.pos.clone().sub(me) : toD;
    const ang = Math.atan2(aim.x, aim.z) - Math.atan2(camF.x, camF.z);
    $('hud-arrow').style.transform = `translateX(-50%) rotate(${-ang}rad)`;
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
    } else if (!this.done) {
      setHud('hud-prompt', this.nearVan() ? interact + 'GET IN THE VAN' : `${Math.round(dist)}m to the edge of town`);
      if (dist < 14) { this.done = true; audio.play('Car_Parking_Brake', { vol: 0.7 }); g.finishJob(false); }
    }
  }
}

