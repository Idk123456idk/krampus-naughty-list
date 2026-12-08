// Point-and-click house invasion. Cutaway PSX camera, click to walk / attack / use.
import * as THREE from 'three';
import { rand, randi, pick, clamp, lerp, angleLerp } from './assets.js';
import { Actor } from './actor.js';
import { furnishHouse } from './interior.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Blood, addShake, applyShake, bloodFlash } from './fx.js';
import { CLIP } from './psx.js';
import { $, hud, setHud, log, tip, Labels, screen } from './ui.js';
import { WEAPONS, ARCHETYPES, KILL_TEXT, DECAP_TEXT, STEALTH_TEXT, SPOTTED_LINES, COP_LINES, MONSTER_LINES, SUS_LINES, POWER_LINES, ROSTER } from './data.js';
import { fullName } from './list.js';

const OPEN_DOOR_SECONDS = 1;
const PISTOL = { id: 'pistol', file: 'Pistol_1', len: 0.3, grip: 0.35, gun: true, kind: 'gun' };
const MONSTER_WEAPON = () => WEAPONS.find(w => w.id === pick(['axe', 'mace', 'saw', 'pickaxe']));

export class House {
  constructor(game) { this.game = game; this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120); this.labels = new Labels(); this.ray = new THREE.Raycaster(); }

  setup() {
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.hemi = new THREE.HemisphereLight(0x8090c0, 0x201010, 0.45); this.group.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x6070b0, 0.5); this.moon.position.set(-20, 30, 10); this.group.add(this.moon);
    this.roomLights = Array.from({ length: 4 }, () => {
      const light = new THREE.PointLight(0xffdfac, 9, 7.5, 1.3);
      light.userData.floor = 0;
      this.group.add(light);
      return light;
    });
    this.tvLight = new THREE.PointLight(0x7794ff, 5, 5, 1.4); this.group.add(this.tvLight);
    this.treeLight = new THREE.PointLight(0xff6050, 3, 3.5, 1.4); this.group.add(this.treeLight);
    this.killerLight = new THREE.PointLight(0xff2a10, 4, 4.5, 1.5); this.group.add(this.killerLight);
    this.muzzle = new THREE.PointLight(0xffcc66, 0, 6, 1.5); this.group.add(this.muzzle);
    this.blood = new Blood(this.group);
  }

  async loadAddress(address) {
    const room = await furnishHouse(address);
    this.root = room.root;
    this.shell = room.shell;
    this.houseMeshes = room.meshes;
    this.nav = [room.grid];
    this.floorY = [room.floor];
    this.points = room.points;
    this.spots = room.spots;
    this.hotspots = room.hotspots;
    this.scene.add(this.root);
    const [scaleX, , scaleZ] = address.scale;
    address.plan.lights.forEach(([x, z], i) => this.roomLights[i].position.set(x * scaleX, room.floor + 2.15, z * scaleZ));
    this.tvLight.position.copy(this.root.getObjectByName('tv').position).y += .46;
    this.treeLight.position.copy(this.root.getObjectByName('tree').position).y += .95;
  }

  setClip(on) {
    this.shell.traverse(o => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        const want = on ? [CLIP] : null;
        if (Boolean(m.clippingPlanes?.length) !== on) { m.clippingPlanes = want; m.needsUpdate = true; }
        // render back faces too (as solid caps, see psxify) so sliced walls don't look hollow
        if (m.userData.psx && !m.transparent) {
          if (m.userData.side0 === undefined) m.userData.side0 = m.side;
          const side = on ? THREE.DoubleSide : m.userData.side0;
          if (m.side !== side) { m.side = side; m.needsUpdate = true; }
        }
      }
    });
  }

  async enter(job) {
    this.ready = false;
    if (!this.group) this.setup();
    const address = this.game.world.houses[job.def.house];
    await this.loadAddress(address);
    const g = this.game;
    this.job = job;
    this.scene.add(this.group);
    this.scene.fog = new THREE.Fog(0x05060c, 14, 40); this.scene.background = new THREE.Color(0x05060c);
    this.setClip(true);
    this.camPos = null;
    this.confirmLeave = false;
    this.blood.clear();
    this.power = true; this.policeT = -1; this.copsArrived = false; this.over = false; this.camYaw = Math.PI * 0.25; this.camYawT = this.camYaw;
    const houseScale = Math.max(address.scale[0], address.scale[2]);
    this.camDist = 9 * houseScale;
    this.camMaxDist = 13 * houseScale;
    this.calledCard = false;
    // killer
    const w = WEAPONS.find(x => x.id === save.data.weapon);
    const ka = await Actor.create(save.data.skin, 2.1);
    await ka.setWeapon(w);
    const maxHp = 100 + (save.has('hide') ? 60 : 0) + (save.has('hide2') ? 80 : 0);
    const spot = this.spots[job.entry];
    this.k = { actor: ka, floor: 0, pos: spot.p.clone(), yaw: spot.yaw, path: [], run: false, hp: maxHp, maxHp, state: 'idle', weapon: w, target: null, swing: null, dead: false, stepT: 0, bellT: 2 };
    this.group.add(ka.root);
    this.place(this.k);
    // victims
    this.victims = [];
    const def = job.def;
    const people = [{ ...def, isTarget: true }, ...def.extras.map(e => ({ ...e, isTarget: false }))];
    const free = [...this.points];
    const doorDistance = p => Math.min(p.p.distanceTo(spot.p), p.p.distanceTo(this.spots.front.p));
    const takePoi = pred => {
      const matching = free.filter(pred);
      const available = free.filter(p => !p.bed);
      const options = matching.length ? matching : available.length ? available : free.length ? free : this.points.filter(p => !p.bed);
      if (!options.length) return { floor: 0, p: spot.p.clone(), yaw: spot.yaw, act: 'stand', bed: false };
      const awayFromDoors = options.filter(p => doorDistance(p) >= 3);
      const p = awayFromDoors.length ? pick(awayFromDoors) : options.reduce((a, b) => doorDistance(a) >= doorDistance(b) ? a : b);
      const index = free.indexOf(p);
      if (index >= 0) free.splice(index, 1);
      return p;
    };
    for (const p of people) {
      const arch = ARCHETYPES[p.type] || ARCHETYPES.civ;
      const sleeps = p.type !== 'monster' && (p.isTarget ? def.asleep : Math.random() < 0.35);
      const poi = takePoi(x => sleeps ? x.bed : !x.bed && (p.type !== 'monster' || x.floor === 0));
      await this.spawnVictim(p, arch, poi);
    }
    // entry noise
    if (job.entry === 'front') {
      audio.play('harsh_thud', { vol: 0.7 }); audio.play('creaky_door_long', { vol: 0.8 });
      this.noise(this.spots.front.p, 0, 9);
      log('You shoulder the front door in. The frame splinters.', 'grey');
    } else {
      audio.play('lock_unlock', { vol: 0.5 }); audio.play('creaky_door_short', { vol: 0.3 });
      log('The lock gives with a soft click. You slip inside.', 'grey');
    }
    if (save.has('cutter')) log('You snipped the phone line on the way in.', 'grey');
    hud(true);
    this.updateObjective();
    setHud('hud-help', 'CLICK  WALK / ATTACK / USE\nDOUBLE-CLICK or SHIFT  RUN\nQ / E  ROTATE VIEW   WHEEL  ZOOM\nRIGHT-CLICK  STOP');
    $('hud-help').style.whiteSpace = 'pre';
    setHud('hud-weapon', w.name.toUpperCase());
    this.updateHp();
    audio.playMusic('house', 0.32);
    audio.loop('clock', 'clock_ticking', 0.12);
    this.onWheel = (e) => this.zoom(Math.sign(e.deltaY));
    addEventListener('wheel', this.onWheel);
    this.applyFloorVisibility();
  }

  later(action, delay) {
    const job = this.job;
    setTimeout(() => { if (this.job === job) action(); }, delay);
  }

  async spawnVictim(p, arch, poi) {
    const job = this.job;
    const a = await Actor.create(p.model, p.type === 'monster' ? 2.0 : rand(1.62, 1.85));
    const v = {
      actor: a, p, arch, isTarget: p.isTarget, hp: arch.hp, maxHp: arch.hp, floor: poi.floor, pos: poi.p.clone(), yaw: poi.yaw,
      poi, home: poi, act: poi.act, state: 'idle', path: [], aware: 0, t: rand(0, 3), lineT: 0, attackT: rand(0.5, 1.5), deadT: 0, overkill: 0,
      female: p.gender === 'f', monster: p.type === 'monster', cop: p.type === 'police', wander: rand(15, 40), key: 'v' + Math.random(),
    };
    if (v.cop) await a.setWeapon(PISTOL);
    if (v.monster) await a.setWeapon(MONSTER_WEAPON());
    if (this.job !== job) { a.dispose(); return null; }
    this.group.add(a.root);
    this.place(v);
    a.animate(0, v.act === 'stand' ? 'idle' : v.act, { lift: poi.lift });
    this.victims.push(v);
    return v;
  }

  exit() {
    this.ready = false;
    this.scene.remove(this.group);
    for (const v of this.victims || []) v.actor.dispose();
    this.k?.actor.dispose();
    this.labels.clear(); tip('');
    this.setClip(false);
    this.scene.remove(this.root);
    this.blood.clear();
    this.root = null;
    this.shell = null;
    this.houseMeshes = [];
    this.nav = [];
    this.points = [];
    this.spots = null;
    this.hotspots = [];
    this.game.psx.renderer?.renderLists?.dispose();
    this.k = null;
    this.job = null;
    this.victims = [];
    audio.stopLoop('clock');
    removeEventListener('wheel', this.onWheel);
    setHud('hud-timer', ''); setHud('hud-help', '');
    this.game.timeScale = 1;
    this.game.psx.postMat.uniforms.uRed.value = 0;
    screen('');
  }

  // ---------------------------------------------------------------- helpers
  updateObjective() {
    const j = this.job;
    let t;
    if (j.killedTarget) t = `${j.def.first} is crossed off. Finish the rest or leave through a door.`;
    else if (j.targetEscaped) t = `${j.def.first} escaped. Leave.`;
    else t = `Cross off ${fullName(j.def)}`;
    setHud('hud-objective', j.def.address + ' · ' + t);
    setHud('hud-coal', String(save.data.coal));
  }
  updateHp() { $('hud-hp-fill').style.width = Math.max(0, this.k.hp / this.k.maxHp * 100) + '%'; }
  applyFloorVisibility() {
    const f = this.k.floor;
    CLIP.constant = this.floorY[f] + 1.45;
    for (const l of this.roomLights) l.intensity = this.power && l.userData.floor === f ? 5.5 : 0;
    this.tvLight.intensity = this.power && f === 0 ? 6 : 0;
    this.treeLight.intensity = f === 0 && this.power ? 3 : 0;
    this.hemi.intensity = this.power ? 0.75 : 0.18;
    for (const v of this.victims) v.actor.root.visible = v.floor === f && v.state !== 'escaped';
  }
  noise(pos, floor, radius, alarm = false) {
    for (const v of this.victims) {
      if (v.state === 'dead' || v.state === 'escaped' || v.floor !== floor) continue;
      const d = v.pos.distanceTo(pos);
      if (d > radius) continue;
      if (v.act === 'sleep' || v.act === 'bath') { if (d < radius * 0.6 || alarm) this.wake(v); else continue; }
      if (['idle', 'walk', 'return', 'sus'].includes(v.state)) { v.state = 'sus'; v.susPos = pos.clone(); v.susT = 3; this.say(v, pick(SUS_LINES), 'sus'); this.goTo(v, v.floor, pos, false); }
    }
  }
  wake(v) { if (v.act === 'sleep' || v.act === 'bath') { v.act = 'stand'; v.pos = this.nav[v.floor].nearestPoint(v.pos.x, v.pos.z); v.state = 'idle'; } }
  say(v, text, cls = '') { v.line = text; v.lineT = 2.5; v.lineCls = cls; }
  voice(v, vol = 0.9) {
    if (v.monster) { audio.play('growl', { vol: 0.5, rate: rand(0.9, 1.2), dur: 1.5 }); return; }
    audio.play('man_' + randi(0, 10), { vol, rate: (v.female ? 1.45 : 1.0) * rand(0.92, 1.08) });
  }
  goTo(agent, floor, point, run) {
    agent.run = run; agent.goal = { floor, point: point.clone() };
    this.repath(agent);
  }
  repath(agent) {
    const goal = agent.goal; if (!goal) return;
    if (goal.floor !== agent.floor) {
      const via = agent.floor === 0 ? this.spots.stairBottom : this.spots.stairTop;
      agent.path = this.nav[agent.floor].path(agent.pos, via) || []; agent.viaStairs = true;
    } else {
      agent.path = this.nav[agent.floor].path(agent.pos, goal.point) || []; agent.viaStairs = false;
    }
    if (agent.path.length) agent.path.shift();
  }
  // move along path; returns true when arrived at final goal
  step(agent, dt, speed) {
    if (!agent.path.length) {
      if (agent.viaStairs) { this.changeFloor(agent); this.repath(agent); return false; }
      return true;
    }
    const n = agent.path[0];
    const dx = n.x - agent.pos.x, dz = n.z - agent.pos.z; const d = Math.hypot(dx, dz);
    if (d < 0.08) { agent.path.shift(); return false; }
    const m = Math.min(d, speed * dt);
    agent.pos.x += dx / d * m; agent.pos.z += dz / d * m;
    agent.yaw = angleLerp(agent.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 12));
    return false;
  }
  changeFloor(agent) {
    const up = agent.floor === 0;
    agent.floor = up ? 1 : 0;
    agent.pos.copy(up ? this.spots.stairTop : this.spots.stairBottom);
    agent.viaStairs = false;
    if (agent === this.k) {
      audio.play('creaky_door_short', { vol: 0.25, rate: 0.7 });
      const u = this.game.psx.postMat.uniforms.uFade; u.value = 1; const t0 = performance.now();
      const f = () => { u.value = Math.max(0, 1 - (performance.now() - t0) / 450); if (u.value > 0) requestAnimationFrame(f); }; f();
      this.applyFloorVisibility();
      log(up ? 'Upstairs. Bedrooms.' : 'Downstairs.', 'grey');
    } else this.applyFloorVisibility();
  }

  // ---------------------------------------------------------------- input
  pickAt(mx, my) {
    const ndc = new THREE.Vector2(mx / innerWidth * 2 - 1, -(my / innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const R = this.ray.ray;
    // victims / corpses
    let best = null, bd = 1e9;
    for (const v of this.victims) {
      if (v.floor !== this.k.floor || v.state === 'escaped') continue;
      const lying = v.state === 'dead' || v.act === 'sleep' || v.act === 'bath';
      const c = v.pos.clone(); c.y = this.floorY[v.floor] + (lying ? (v.poi.lift || 0.1) + 0.2 : 1.0);
      if (lying && v.state !== 'dead') c.y = v.actor.root.position.y + (v.poi.lift || 0.4);
      const d = R.distanceSqToPoint(c);
      const r = lying ? 0.95 : 0.6;
      if (d < r * r && d < bd) { bd = d; best = v; }
    }
    if (best) return { type: best.state === 'dead' ? 'corpse' : 'victim', v: best };
    const clipY = CLIP.constant;
    const hits = this.ray.intersectObjects(this.houseMeshes, false);
    const hit = hits.find(h => h.point.y < clipY - 0.02);
    if (!hit) return null;
    const p = hit.point;
    for (const h of this.hotspots) {
      if (h.floor !== this.k.floor) continue;
      if (Math.hypot(p.x - h.p.x, p.z - h.p.z) < h.r && (h.id !== 'tree' || !this.calledCard)) return { type: 'hotspot', h };
    }
    return { type: 'floor', p };
  }
  onMove(e) {
    if (!this.ready || this.k.dead) return;
    const now = performance.now(); if (now - (this.moveT || 0) < 50) return; this.moveT = now;
    const t = this.pickAt(e.clientX, e.clientY);
    let text = '', cur = 'crosshair';
    if (t?.type === 'victim') { const v = t.v; text = `${v.isTarget ? '[TARGET] ' : ''}${fullName(v.p)} - ${v.act === 'sleep' || v.act === 'bath' ? 'KILL (asleep)' : v.aware < 1 && v.state !== 'flee' && v.state !== 'fight' ? 'KILL (unaware)' : 'ATTACK'}`; cur = 'pointer'; }
    else if (t?.type === 'corpse') { text = t.v.overkill < 5 ? `${t.v.p.first}'s body - KEEP GOING` : `${t.v.p.first}'s remains`; cur = 'pointer'; }
    else if (t?.type === 'hotspot') { text = t.h.label; cur = 'pointer'; if (t.h.id === 'breaker' && !this.power) text = 'BREAKER PANEL - wrecked'; }
    else if (t?.type === 'floor') text = '';
    this.game.canvas.style.cursor = cur;
    tip(text, e.clientX, e.clientY);
  }
  stop() {
    const k = this.k;
    if (!k || k.dead || this.over) return;
    k.path = []; k.goal = null; k.target = null; k.useHot = null;
  }
  zoom(direction) { if (this.ready) this.camDist = clamp(this.camDist + direction * 0.8, 5, this.camMaxDist); }
  onDown(e) {
    if (!this.ready || this.k.dead || this.over) return;
    if (e.button === 2) { this.stop(); return; }
    const t = this.pickAt(e.clientX, e.clientY); if (!t) return;
    const k = this.k; const run = this.game.keys.has('ShiftLeft') || this.game.keys.has('ShiftRight');
    k.target = null; k.useHot = null;
    if (t.type === 'victim' || t.type === 'corpse') { k.target = t.v; k.run = run || t.v.state === 'flee'; this.goTo(k, t.v.floor, t.v.pos, k.run); k.repathT = 0; }
    else if (t.type === 'hotspot') { k.useHot = t.h; this.goTo(k, t.h.floor, t.h.stand, run); }
    else { const p = this.nav[k.floor].nearestPoint(t.p.x, t.p.z); if (p) this.goTo(k, k.floor, p, run); }
  }
  onDouble(e) { if (this.ready && this.k.goal) this.k.run = true; }
  onKey(e) {
    if (!this.ready) return;
    if (e.code === 'KeyQ') this.camYawT += Math.PI / 2;
    if (e.code === 'KeyE') this.camYawT -= Math.PI / 2;
  }

  // ---------------------------------------------------------------- hotspots
  useHotspot(h) {
    const k = this.k, j = this.job;
    if (h.id === 'front' || h.id === 'back') {
      if (!j.killedTarget && !j.targetEscaped && !this.confirmLeave) {
        this.confirmLeave = true; log(`${j.def.first} is still breathing. Click the door again to abandon the job.`, 'red');
        this.later(() => this.confirmLeave = false, 4000); return;
      }
      this.over = true;
      audio.play('door_open', { vol: 0.6 }); audio.play('jingle_bells_2', { vol: 0.25 });
      j.exitEntry = h.id;
      j.heat = j.heat || j.escaped.length > 0 || this.policeT >= 0;
      this.later(() => this.game.leaveHouse(), 400);
    } else if (h.id === 'stairsUp' || h.id === 'stairsDown') {
      // handled by goTo crossing floors: just go to the other floor's stair spot
      this.goTo(k, h.id === 'stairsUp' ? 1 : 0, h.id === 'stairsUp' ? this.spots.stairTop : this.spots.stairBottom, k.run);
    } else if (h.id === 'breaker') {
      if (!this.power) return;
      this.power = false; this.applyFloorVisibility();
      audio.play('metal_clang', { vol: 0.8 }); audio.play('crunch_quick', { vol: 0.5, rate: 0.6 });
      log('You tear the wiring out of the breaker panel. The house goes dark.', 'grey');
      const awake = this.victims.filter(v => v.state !== 'dead' && v.state !== 'escaped' && v.act !== 'sleep' && v.act !== 'bath');
      awake.forEach(v => this.say(v, pick(POWER_LINES)));
      const curious = awake.find(v => ['idle', 'walk', 'return'].includes(v.state));
      if (curious) this.later(() => { if (curious.state === 'idle' || curious.state === 'walk') { curious.state = 'sus'; curious.susPos = this.spots.breaker.clone(); curious.susT = 6; if (curious.act === 'sit') curious.act = 'stand'; this.goTo(curious, 0, this.spots.breaker, false); this.say(curious, 'I\'ll go check the breaker...'); } }, 2500);
    } else if (h.id === 'tree') {
      if (this.calledCard) return;
      this.calledCard = true; j.card = true;
      audio.play('coin_collect', { vol: 0.7, rate: 0.6 }); audio.play('jingle_bells_1', { vol: 0.4 });
      log('You leave a lump of coal under the tree. They\'ll know who did this.', 'gold');
    }
  }

  // ---------------------------------------------------------------- combat
  startSwing(target) {
    const k = this.k, w = k.weapon;
    k.swing = { t: 0, dur: w.rate, hitAt: w.gun ? 0.35 : 0.58, done: false, target };
    k.state = 'attack';
    audio.play(w.gun ? 'weapon_equip' : pick(['whoosh_1', 'whoosh_2', 'swipe']), { vol: 0.5, rate: rand(0.85, 1.1) });
  }
  weaponHitSound(kind, heavy) {
    const s = {
      stab: ['squelching_1', 'squelching_3', 'cork_stabbed', 'splat_quick'], blunt: ['crunch', 'bone_snap', 'crunch_quick', 'punch'], chop: ['crunch_splat', 'crunch_splat_2', 'bone_snap'],
      slash: ['sword_slice', 'splat_double_quick', 'squelching_2'], saw: ['razor_buzz', 'squelching_4', 'drill_whizz'], gun: ['shot_muffled'],
    }[kind] || ['punch'];
    audio.play(pick(s), { vol: 0.9, rate: rand(0.85, 1.05) });
    if (heavy) audio.play(pick(['bone_snap', 'crunch_splat', 'squelching_4']), { vol: 0.8, rate: rand(0.8, 1) });
  }
  resolveHit() {
    const k = this.k, sw = k.swing, v = sw.target, w = k.weapon;
    if (!v) return;
    const reach = w.reach + (v.state === 'dead' || v.act === 'sleep' || v.act === 'bath' ? 0.9 : 0.45);
    if (v.floor !== k.floor || v.pos.distanceTo(k.pos) > reach * 1.25) { audio.play('whoosh_2', { vol: 0.3 }); return; }
    if (w.gun) { this.muzzle.position.copy(k.actor.weaponTip()); this.muzzle.intensity = 30; audio.play('shot_muffled', { vol: 1, rate: 0.8 }); audio.play('shot_muffled', { vol: 0.8, rate: 0.6 }); addShake(0.5); this.noise(k.pos, k.floor, 40, true); }
    const hitPos = v.actor.boneWorld(v.state === 'dead' ? 'Spine' : 'Spine2');
    const dir = hitPos.clone().sub(k.pos).setY(0.3).normalize();
    const fy = this.floorY[v.floor];
    if (v.state === 'dead') { // overkill
      this.weaponHitSound(w.kind, true);
      this.blood.burst(hitPos, 70, 3.2, dir, fy);
      if (v.overkill < 5) { v.overkill++; this.job.overkill++; }
      const limbs = ['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg', 'Head'];
      if ((w.kind === 'chop' || w.kind === 'saw' || w.kind === 'slash') && Math.random() < 0.6) {
        const limb = pick(limbs.filter(l => !v.lost?.includes(l)));
        if (limb) { v.lost = [...(v.lost || []), limb]; v.actor.hideBone(limb); this.blood.spray(() => v.actor.boneWorld(limb), 1.2, 60, fy, () => new THREE.Vector3(rand(-1, 1), 0.6, rand(-1, 1))); log(limb === 'Head' ? `${v.p.first}'s head comes away in your hand.` : `You hack a limb off what's left of ${v.p.first}.`, 'red'); }
      } else log(pick(['You keep going.', 'Again.', 'And again.', 'It\'s not enough.', 'Wet. Red. Quiet.']), 'red');
      addShake(0.25);
      return;
    }
    const unaware = v.act === 'sleep' || v.act === 'bath' || v.state === 'cower' || v.aware < 1 && !['flee', 'fight'].includes(v.state);
    let dmg = w.dmg * rand(0.85, 1.15);
    let execution = false;
    if (unaware) { if (v.monster) dmg *= 3; else { dmg = 9999; execution = true; } }
    v.hp -= dmg;
    this.weaponHitSound(w.kind, dmg > 60);
    this.blood.burst(hitPos, Math.min(120, 25 + dmg * 0.6), 2.6, dir, fy);
    bloodFlash(0.25); addShake(0.3 + Math.min(0.5, dmg / 200));
    if (v.hp <= 0) this.kill(v, execution);
    else {
      this.voice(v);
      if (!v.monster || Math.random() < 0.3) {
        if (v.state !== 'stagger') v.prevState = v.state === 'openingDoor' ? 'flee' : v.state;
        v.state = 'stagger';
        v.staggerT = 0.55;
      }
      if (v.aware < 1) this.alert(v);
      v.bleed = (v.bleed || 0) + 3;
    }
  }
  kill(v, execution) {
    const k = this.k, w = k.weapon, j = this.job;
    const wasAsleep = v.act === 'sleep' || v.act === 'bath';
    v.state = 'dead'; v.deadT = 0; v.faceDown = Math.random() < 0.5; v.splay = rand(0.6, 1.6); v.twist = rand(-0.5, 0.5);
    if (wasAsleep) { v.deadInBed = true; }
    else v.act = 'stand';
    const fy = this.floorY[v.floor];
    const decap = w.decap && Math.random() < (execution ? w.decap + 0.2 : w.decap);
    let text = execution ? pick(STEALTH_TEXT) + ' ' + pick(KILL_TEXT[w.kind] || KILL_TEXT.stab) : pick(KILL_TEXT[w.kind] || KILL_TEXT.stab);
    if (decap) {
      v.actor.hideBone('Head'); v.lost = ['Head'];
      text = pick(DECAP_TEXT);
      this.blood.spray(() => v.actor.boneWorld('Neck'), 2.8, 90, fy, () => new THREE.Vector3(rand(-0.4, 0.4), 1.6, rand(-0.4, 0.4)));
      audio.play('bone_snap', { vol: 1 }); audio.play('squelching_4', { vol: 1, rate: 0.8 });
    }
    this.blood.burst(v.actor.boneWorld('Spine2'), 160, 3.4, null, fy);
    this.blood.spray(() => v.actor.boneWorld('Hips'), 2.0, 40, fy, () => new THREE.Vector3(rand(-1.5, 1.5), 0.2, rand(-1.5, 1.5)));
    if (!wasAsleep) this.voice(v, 1);
    log(text.replaceAll('{n}', v.p.first), 'red');
    j.kills.push({ name: fullName(v.p), target: v.isTarget, cop: v.cop && !v.isTarget });
    if (v.isTarget) {
      j.killedTarget = true;
      audio.play('pencil_scribble', { vol: 0.8 });
      log(`${fullName(v.p)} - CROSSED OFF THE LIST. +${j.def.bounty}`, 'gold');
      this.game.psx.postMat.uniforms.uRed.value = 0.6;
    }
    bloodFlash(0.6); addShake(0.8);
    this.game.timeScale = 0.35; this.later(() => this.game.timeScale = 1, 700);
    this.updateObjective();
    // horror for the living
    for (const o of this.victims) if (o !== v && o.state !== 'dead' && o.state !== 'escaped' && o.floor === v.floor && o.pos.distanceTo(v.pos) < 10 && this.canSee(o, v.pos)) this.alert(o);
  }
  alert(v) {
    if (v.state === 'dead' || v.state === 'escaped') return;
    if (v.aware >= 1 && ['flee', 'openingDoor', 'fight', 'cower', 'stagger'].includes(v.state)) return;
    v.aware = 1; this.wake(v); if (v.act === 'sit') v.act = 'stand';
    this.job.spotted = true;
    if (v.cop) this.say(v, pick(COP_LINES), 'alert'); else if (v.monster) this.say(v, pick(MONSTER_LINES), 'alert'); else this.say(v, pick(SPOTTED_LINES), 'alert');
    this.voice(v, 1);
    if (!this.screamed) { this.screamed = true; audio.play('jumpscare2', { vol: 0.5, dur: 2.5 }); }
    if (this.policeT < 0 && !save.has('cutter') && !v.cop && !v.monster) { this.policeT = 75; log(`${v.p.first} is screaming into a phone. POLICE ARE COMING.`, 'blue'); }
    if (v.cop || v.monster || Math.random() < v.arch.courage) { v.state = 'fight'; }
    else if (v.floor === 0) { v.state = 'flee'; this.goTo(v, 0, this.spots.front.p, true); }
    else {
      // upstairs: try for the stairs if the killer isn't between, else hide and cower
      if (this.k.floor !== 1 || this.k.pos.distanceTo(this.spots.stairTop) > v.pos.distanceTo(this.spots.stairTop) + 1) { v.state = 'flee'; this.goTo(v, 0, this.spots.front.p, true); }
      else { v.state = 'hide'; let far = null, fd = 0; for (let i = 0; i < 12; i++) { const p = this.nav[1].randomPoint(); const d = p.distanceTo(this.k.pos); if (d > fd) { fd = d; far = p; } } this.goTo(v, 1, far, true); }
    }
    // the scream draws the others
    for (const o of this.victims) if (o !== v && o.floor === v.floor && ['idle', 'walk', 'return'].includes(o.state) && o.pos.distanceTo(v.pos) < 12) { this.wake(o); o.state = 'sus'; o.susPos = v.pos.clone(); o.susT = 2; this.goTo(o, o.floor, v.pos, true); this.say(o, `${v.p.first}?!`, 'sus'); }
  }
  canSee(v, p) {
    if (v.act === 'sleep' || v.act === 'bath') return false;
    const d = v.pos.distanceTo(p);
    const range = 8.5 * v.arch.sight * (this.power ? 1 : 0.45);
    if (d < 1.1) return true;
    if (d > range) return false;
    const a = Math.atan2(p.x - v.pos.x, p.z - v.pos.z); let da = a - v.yaw; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    if (Math.abs(da) > 1.15) return false;
    return this.nav[v.floor].los(v.pos.x, v.pos.z, p.x, p.z);
  }
  hurtKiller(dmg, from) {
    const k = this.k; if (k.dead) return;
    k.hp -= dmg; this.updateHp(); bloodFlash(0.7); addShake(0.4);
    this.blood.burst(k.actor.boneWorld('Spine2'), 30, 2, from ? k.pos.clone().sub(from).normalize() : null, this.floorY[k.floor]);
    audio.play('growl', { vol: 0.35, rate: rand(1.1, 1.4), dur: 0.7 });
    if (k.hp <= 0) {
      k.dead = true; k.state = 'dead'; k.deadT = 0; this.over = true;
      log('Krampus goes down in a heap of fur and chains.', 'red');
      audio.play('growl', { vol: 0.9, rate: 0.7 });
      this.game.killerDied();
    }
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    if (!this.k) return;
    const k = this.k;
    if (this.ready) {
      this.updateKiller(dt);
      for (const v of this.victims) this.updateVictim(v, dt);
      this.blood.update(dt);
      if (this.policeT >= 0 && !this.copsArrived) {
        this.policeT -= dt;
        setHud('hud-timer', `POLICE ${Math.floor(this.policeT / 60)}:${String(Math.max(0, Math.floor(this.policeT % 60))).padStart(2, '0')}`);
        if (this.policeT <= 0) this.copsArrive();
      }
    }
    // camera
    this.camYaw = angleLerp(this.camYaw, this.camYawT, 1 - Math.exp(-dt * 6));
    const pitch = 0.98, d = this.camDist;
    const focus = k.pos.clone().setY(this.floorY[k.floor] + 0.9);
    const want = focus.clone().add(new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(this.camYaw) * Math.cos(pitch) * d));
    this.camPos = this.camPos ? this.camPos.lerp(want, 1 - Math.exp(-dt * 5)) : want;
    this.camera.position.copy(this.camPos); this.camera.lookAt(focus);
    applyShake(this.camera, dt);
    this.killerLight.position.copy(k.pos).setY(this.floorY[k.floor] + 1.8);
    this.tvLight.intensity = this.power && k.floor === 0 ? 4 + Math.random() * 4 : 0;
    this.muzzle.intensity = Math.max(0, this.muzzle.intensity - dt * 200);
    this.game.psx.postMat.uniforms.uRed.value = Math.max(0, this.game.psx.postMat.uniforms.uRed.value - dt * 0.6);
    // labels
    for (const v of this.victims) {
      const show = v.actor.root.visible && v.state !== 'dead';
      let text = '', cls = 'name';
      if (show) {
        if (v.state === 'openingDoor') { text = 'OPENING DOOR'; cls = 'alert'; }
        else if (v.lineT > 0) { text = v.line; cls = v.lineCls || 'name'; }
        else if (v.state === 'fight' || v.state === 'flee' || v.state === 'hide') { text = '!'; cls = 'alert'; }
        else if (v.state === 'sus' || v.aware > 0.3) { text = '?'; cls = 'sus'; }
        else if (v.act === 'sleep') { text = 'z z z'; cls = 'name'; }
        else if (v.isTarget) { text = 'TARGET'; cls = 'target'; }
      }
      const hp = v.actor.boneWorld('Head').add(new THREE.Vector3(0, 0.35, 0));
      this.labels.set(v.key, text, cls, hp, this.camera);
    }
    setHud('hud-coal', String(save.data.coal));
  }
  updateKiller(dt) {
    const k = this.k, w = k.weapon;
    if (k.dead) { k.deadT += dt; k.actor.animate(dt, 'dead', { deadT: k.deadT, faceDown: true, splay: 1.2 }); this.place(k); return; }
    const run = k.run || this.game.touch.running || this.game.keys.has('ShiftLeft');
    const speed = (run ? 4.2 : 2.3) * (save.has('hooves') ? 1.25 : 1);
    if (k.swing) {
      const sw = k.swing; sw.t += dt;
      const v = sw.target; if (v) k.yaw = angleLerp(k.yaw, Math.atan2(v.pos.x - k.pos.x, v.pos.z - k.pos.z), 1 - Math.exp(-dt * 14));
      if (!sw.done && sw.t >= sw.dur * sw.hitAt) { sw.done = true; this.resolveHit(); }
      k.actor.animate(dt, 'attack', { k: sw.t / sw.dur, kind: w.kind });
      if (sw.t >= sw.dur) { k.swing = null; k.state = 'idle'; if (v && v.state === 'dead' && v.overkill === 0 && v === k.target) k.target = null; }
      this.place(k); return;
    }
    // chasing a victim / corpse
    if (k.target) {
      const v = k.target;
      if (v.state === 'escaped' || v.floor !== k.floor && !k.goal) { k.target = null; }
      else {
        const reach = w.reach + (v.state === 'dead' || v.act === 'sleep' || v.act === 'bath' ? 0.9 : 0.35);
        const d = v.floor === k.floor ? Math.hypot(v.pos.x - k.pos.x, v.pos.z - k.pos.z) : 99;
        if (d <= reach && (w.gun ? this.nav[k.floor].los(k.pos.x, k.pos.z, v.pos.x, v.pos.z) || d < 1.5 : true)) {
          k.path = []; k.goal = null;
          if (v.state === 'dead' && v.overkill >= 5) { k.target = null; }
          else { this.startSwing(v); if (v.state === 'dead') k.target = v.overkill < 4 ? null : null; }
        } else if ((k.repathT -= dt) <= 0) { k.repathT = 0.35; this.goTo(k, v.floor, v.pos, k.run || v.state === 'flee'); }
      }
    }
    let moving = false;
    if (k.goal) {
      const arrived = this.step(k, dt, speed);
      moving = !arrived;
      if (arrived) {
        k.goal = null; k.run = false;
        if (k.useHot) { const h = k.useHot; k.useHot = null; this.useHotspot(h); }
      }
    }
    // footsteps & bells (noise)
    if (moving) {
      k.stepT -= dt;
      if (k.stepT <= 0) { k.stepT = run ? 0.3 : 0.5; audio.play('foley_footstep_vinyl_' + randi(1, 4), { vol: run ? 0.35 : 0.18, rate: 0.75 }); this.noise(k.pos, k.floor, (run ? 7 : 2.8) * (save.has('muffler') ? 0.5 : 1)); }
      if (!save.has('muffler')) { k.bellT -= dt; if (k.bellT <= 0) { k.bellT = rand(2.5, 5); audio.play(pick(['jingle_bells_1', 'jingle_bells_2']), { vol: 0.12, rate: 0.8, dur: 1.2 }); } }
    }
    k.actor.animate(dt, moving ? (run ? 'run' : 'walk') : 'idle', { weapon: true, speed, menace: !moving });
    this.place(k);
  }
  place(a) {
    a.actor.root.position.set(a.pos.x, this.floorY[a.floor], a.pos.z);
    a.actor.root.rotation.y = a.yaw;
  }
  updateVictim(v, dt) {
    const k = this.k;
    if (v.state === 'escaped') return;
    v.t += dt; v.lineT -= dt;
    const fy = this.floorY[v.floor];
    if (v.state === 'dead') {
      v.deadT += dt;
      if (v.deadInBed) { v.actor.animate(dt, v.poi.act, { lift: v.poi.lift }); v.actor.root.position.set(v.poi.p.x, fy, v.poi.p.z); v.actor.root.rotation.y = v.poi.yaw; }
      else { v.actor.animate(dt, 'dead', { deadT: v.deadT, faceDown: v.faceDown, splay: v.splay, twist: v.twist }); this.place(v); }
      return;
    }
    if (v.bleed > 0 && Math.random() < dt * v.bleed) this.blood.burst(v.actor.boneWorld('Hips'), 2, 0.5, null, fy);
    // perception
    if ((v.perT = (v.perT || 0) - dt) <= 0) {
      v.perT = 0.2;
      if (!k.dead && v.floor === k.floor) {
        if (this.canSee(v, k.pos)) {
          const d = v.pos.distanceTo(k.pos);
          v.aware += 0.2 * (2.2 - d / 5) * 1.6 * (v.cop ? 1.4 : 1);
          if (v.aware > 0.3 && v.state === 'idle') { this.say(v, pick(['Hello...?', 'Who\'s there?', 'What the...']), 'sus'); }
          if (v.aware >= 1) this.alert(v);
        } else if (v.aware < 1) v.aware = Math.max(0, v.aware - 0.03);
      }
    }
    let anim = 'idle', animOpts = {};
    const walkSpeed = 1.25, runSpeed = v.arch.speed;
    switch (v.state) {
      case 'idle': {
        if (v.act === 'sit' || v.act === 'sleep' || v.act === 'bath') { anim = v.act; animOpts = { lift: v.poi.lift }; v.pos.copy(v.poi.p); v.yaw = v.poi.yaw; }
        else { anim = 'idle'; v.yaw = angleLerp(v.yaw, v.poi.yaw, dt * 2); }
        if (v.act !== 'sleep' && v.act !== 'bath' && (v.wander -= dt) <= 0) {
          v.wander = rand(18, 40);
          const opts = this.points.filter(p => p.floor === v.floor && !p.bed && !this.victims.some(o => o !== v && o.poi === p));
          if (opts.length) { v.poi = pick(opts); v.act = 'stand'; v.state = 'walk'; this.goTo(v, v.floor, this.nav[v.floor].nearestPoint(v.poi.p.x, v.poi.p.z), false); }
        }
        break;
      }
      case 'walk': case 'return': {
        if (this.step(v, dt, walkSpeed)) { v.state = 'idle'; v.act = v.poi.act === 'sit' ? 'sit' : 'stand'; } else anim = 'walk';
        break;
      }
      case 'sus': {
        if (this.step(v, dt, walkSpeed * 1.1)) {
          v.susT -= dt; v.yaw += Math.sin(v.t * 1.5) * dt * 1.6;
          if (v.susT <= 0) { v.state = 'return'; v.aware = Math.min(v.aware, 0.2); this.goTo(v, v.home.floor === v.floor ? v.floor : v.floor, this.nav[v.floor].nearestPoint(v.poi.p.x, v.poi.p.z), false); }
        } else anim = 'walk';
        break;
      }
      case 'flee': {
        if (this.step(v, dt, runSpeed)) {
          if (v.floor === 0 && v.pos.distanceTo(this.spots.front.p) < 1.2) {
            v.state = 'openingDoor';
            v.doorT = OPEN_DOOR_SECONDS;
            v.yaw = this.spots.front.yaw + Math.PI;
            audio.play('lock_unlock', { vol: 0.6 });
          } else this.goTo(v, 0, this.spots.front.p, true);
        } else anim = 'run';
        if ((v.screamT = (v.screamT || 0) - dt) <= 0) { v.screamT = rand(1.2, 2.5); this.voice(v, 0.7); }
        break;
      }
      case 'openingDoor': {
        v.doorT -= dt;
        if (v.doorT > 0) break;
        v.state = 'escaped';
        v.actor.root.visible = false;
        this.job.escaped.push(fullName(v.p));
        this.job.heat = true;
        audio.play('door_open', { vol: 0.7 });
        log(`${v.p.first} made it out the front door!`, 'blue');
        if (v.isTarget) { this.job.targetEscaped = true; log(`${fullName(v.p)} GOT AWAY.`, 'red'); }
        this.updateObjective();
        if (this.policeT < 0 || this.policeT > 35) this.policeT = 35;
        return;
      }
      case 'hide': {
        if (this.step(v, dt, runSpeed)) { v.state = 'cower'; } else anim = 'run';
        break;
      }
      case 'cower': {
        anim = 'cower'; v.yaw = angleLerp(v.yaw, Math.atan2(k.pos.x - v.pos.x, k.pos.z - v.pos.z), dt * 3);
        if ((v.screamT = (v.screamT || 0) - dt) <= 0) { v.screamT = rand(2, 4); this.voice(v, 0.5); if (Math.random() < 0.5) this.say(v, pick(['please... please...', 'I have kids!', 'I\'ll be good! I\'ll be good!', 'Take anything!'])); }
        break;
      }
      case 'stagger': {
        anim = 'stagger'; v.staggerT -= dt;
        if (v.staggerT <= 0) v.state = v.prevState && v.prevState !== 'idle' && v.prevState !== 'sus' ? v.prevState : 'fight';
        if (v.state === 'flee') this.goTo(v, 0, this.spots.front.p, true);
        break;
      }
      case 'fight': {
        if (k.dead) { anim = 'idle'; break; }
        const d = k.floor === v.floor ? v.pos.distanceTo(k.pos) : 99;
        const face = Math.atan2(k.pos.x - v.pos.x, k.pos.z - v.pos.z);
        if (v.arch.armed) {
          const see = d < 11 && k.floor === v.floor && this.nav[v.floor].los(v.pos.x, v.pos.z, k.pos.x, k.pos.z);
          if (see && d > 1.6) {
            v.path = []; v.goal = null; anim = 'aim'; v.yaw = angleLerp(v.yaw, face, dt * 8);
            v.attackT -= dt; animOpts = { recoil: Math.max(0, v.attackT - 1.0) * 3 };
            if (v.attackT <= 0) {
              v.attackT = rand(1.1, 1.6);
              audio.play('shot_muffled', { vol: 0.95, rate: rand(0.9, 1.1) });
              this.muzzle.position.copy(v.actor.weaponTip()); this.muzzle.intensity = 25;
              this.noise(v.pos, v.floor, 30, true);
              if (Math.random() < 0.62 - d * 0.025) this.hurtKiller(v.arch.gunDmg * (save.has('shield') ? 0.5 : 1), v.pos); else audio.play('metal_clang', { vol: 0.25, rate: 1.6 });
            }
          } else if (d <= 1.6) { this.meleeTick(v, dt, face); anim = v.punchT > 0 ? 'punch' : 'idle'; animOpts = { k: 1 - v.punchT / 0.4 }; }
          else { if ((v.repathT = (v.repathT || 0) - dt) <= 0) { v.repathT = 0.6; this.goTo(v, k.floor, k.pos, true); } this.step(v, dt, runSpeed); anim = 'run'; }
        } else {
          if (d <= 1.2) { v.path = []; v.goal = null; this.meleeTick(v, dt, face); anim = v.punchT > 0 ? (v.monster ? 'attack' : 'punch') : 'idle'; animOpts = v.monster ? { k: 1 - v.punchT / 0.7, kind: 'chop' } : { k: 1 - v.punchT / 0.4 }; }
          else { if ((v.repathT = (v.repathT || 0) - dt) <= 0) { v.repathT = 0.5; this.goTo(v, k.floor, k.pos, true); } this.step(v, dt, runSpeed); anim = 'run'; }
          // civilians lose their nerve when hurt
          if (!v.monster && !v.cop && v.hp < v.maxHp * 0.4 && Math.random() < dt * 0.6) { v.state = v.floor === 0 ? 'flee' : 'cower'; if (v.state === 'flee') this.goTo(v, 0, this.spots.front.p, true); }
        }
        if ((v.lineT < -3) && Math.random() < dt * 0.3) this.say(v, v.cop ? pick(COP_LINES) : v.monster ? pick(MONSTER_LINES) : pick(['Get away from me!', 'Come on then!', 'I\'ll kill you!']), 'alert');
        break;
      }
    }
    if (v.punchT > 0) v.punchT -= dt;
    // position: sitting/sleeping victims are placed exactly at their POI
    if (anim === 'sit' || anim === 'sleep' || anim === 'bath') { v.actor.root.position.set(v.poi.p.x, fy, v.poi.p.z); v.actor.root.rotation.y = v.poi.yaw; }
    else this.place(v);
    v.actor.animate(dt, anim, { ...animOpts, weapon: !!v.actor.weapon && anim !== 'aim', speed: anim === 'run' ? runSpeed : walkSpeed });
  }
  meleeTick(v, dt, face) {
    v.yaw = angleLerp(v.yaw, face, dt * 10);
    v.attackT -= dt;
    if (v.attackT <= 0) {
      v.attackT = v.monster ? rand(1.0, 1.5) : rand(1.0, 1.4);
      v.punchT = v.monster ? 0.7 : 0.4;
      this.later(() => {
        if (v.state !== 'fight' || this.k.dead) return;
        if (v.pos.distanceTo(this.k.pos) < 1.6) { audio.play(v.monster ? pick(['crunch_splat', 'squelching_2']) : pick(['punch', 'kick']), { vol: 0.8 }); this.hurtKiller(v.arch.melee * rand(0.8, 1.2), v.pos); }
      }, v.monster ? 400 : 200);
    }
  }
  async copsArrive() {
    this.copsArrived = true; this.job.heat = true;
    setHud('hud-timer', 'POLICE ON SCENE');
    log('Red and blue through the windows. The front door bursts open.', 'blue');
    audio.play('harsh_thud', { vol: 0.9 }); audio.play('door_open', { vol: 0.8 });
    for (let i = 0; i < 2; i++) {
      const female = Math.random() < 0.4;
      const p = { first: pick(['Officer Daniels', 'Officer Reyes', 'Officer Burke', 'Sgt. Holt', 'Officer Kowalski', 'Officer Price']), last: '', gender: female ? 'f' : 'm', model: pick(female ? ROSTER.police_f : ROSTER.police_m), type: 'police', isTarget: false };
      const front = this.spots.front;
      const pos = this.nav[0].nearestPoint(front.p.x + i * .45, front.p.z - i * .35);
      const v = await this.spawnVictim(p, ARCHETYPES.police, { id: 'door', floor: 0, p: pos, yaw: front.yaw, act: 'stand' });
      if (!v) return;
      v.aware = 1; v.state = 'fight'; v.actor.root.visible = this.k.floor === 0;
    }
  }
}
