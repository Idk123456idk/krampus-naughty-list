// Point-and-click house invasion. Cutaway PSX camera, click to walk / attack / use.
import * as THREE from 'three';
import { rand, randi, pick, clamp, lerp, angleLerp, freeGPU } from './assets.js';
import { Actor } from './actor.js';
import { furnishHouse } from './interior.js';
import { Ragdoll } from './ragdoll.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Gore, addShake, applyShake, bloodFlash } from './fx.js';
import { CLIP } from './psx.js';
import { $, hud, setHud, log, tip, Labels, screen, esc } from './ui.js';
import { WEAPONS, ARCHETYPES, perks, KILL_TEXT, DECAP_TEXT, STEALTH_TEXT, BISECT_TEXT, HEADPOP_TEXT, GUTS_TEXT, BLEED_TEXT, SPOTTED_LINES, COP_LINES, MONSTER_LINES, SUS_LINES, POWER_LINES, ROSTER } from './data.js';
import { fullName } from './list.js';
import { keepHalf, otherHalf, sideAxis } from './chainsaw.js';
import { pack, sackRoom, sackSize, police, starText } from './wanted.js';

const OPEN_DOOR_SECONDS = 1, PHONE_SECONDS = 2;
const PISTOL = { id: 'pistol', file: 'Pistol_1', len: 0.3, grip: 0.35, gun: true, kind: 'gun' };
const MONSTER_WEAPON = () => WEAPONS.find(w => w.id === pick(['axe', 'mace', 'saw', 'pickaxe']));

export class House {
  constructor(game) { this.game = game; this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120); this.labels = new Labels(); this.ray = new THREE.Raycaster(); }

  setup() {
    this.scene = new THREE.Scene();
    this.group = new THREE.Group();
    this.hemi = new THREE.HemisphereLight(0x8090c0, 0x201010, 0.45); this.group.add(this.hemi);
    this.moon = new THREE.DirectionalLight(0x6070b0, 0.5); this.moon.position.set(-20, 30, 10); this.group.add(this.moon);
    this.roomLights = [];
    this.tvLight = new THREE.PointLight(0x7794ff, 5, 5, 1.4); this.group.add(this.tvLight);
    this.treeLight = new THREE.PointLight(0xff6050, 3, 3.5, 1.4); this.group.add(this.treeLight);
    this.killerLight = new THREE.PointLight(0xff2a10, 4, 4.5, 1.5); this.group.add(this.killerLight);
    this.muzzle = new THREE.PointLight(0xffcc66, 0, 6, 1.5); this.group.add(this.muzzle);
    this.gore = new Gore(this.group); this.blood = this.gore.blood;
    this.parts = [];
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
    this.root.updateMatrixWorld(true);
    this.gore.setSurfaces(this.houseMeshes, room.floor);
    for (const light of this.roomLights) this.group.remove(light);
    this.roomLights = room.lights.map(([x, y, z]) => {
      const light = new THREE.PointLight(0xffcf8d, 15, 11, 1.5);
      light.position.set(x, y, z);
      light.userData.floor = 0;
      this.group.add(light);
      return light;
    });
    this.tvLight.position.copy(room.tvPos).y += .46;
    this.treeLight.position.copy(room.treePos).y += .95;
  }

  setClip(on) {
    if (!this.shell) return;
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
    this.leaveAsk = null;
    this.gore.clear(); this.disposeParts();
    this.power = true; this.policeT = -1; this.copsArrived = false; this.over = false; this.camYaw = Math.PI * 0.25; this.camYawT = this.camYaw;
    const houseScale = 1.65;
    this.camDist = 9 * houseScale;
    this.camMaxDist = 13 * houseScale;
    this.calledCard = false; this.screamed = false;
    this.cop = police();   // how hard the police come, from the wanted level
    // killer
    const w = WEAPONS.find(x => x.id === save.data.weapon);
    const ka = await Actor.create(save.data.skin, 2.1);
    await ka.setWeapon(w);
    this.perk = perks(save.data.upgrades);
    this.wave = 0; this.waveT = -1;
    const maxHp = this.perk.maxHp;
    const spot = this.spots[job.entry];
    this.k = { actor: ka, floor: 0, pos: spot.p.clone(), yaw: spot.yaw, path: [], run: false, hp: maxHp, maxHp, state: 'idle', weapon: w, target: null, swing: null, dead: false, stepT: 0, bellT: 2,
      shells: w.shells || 0, reloadT: 0, combo: 0, comboT: 0, weaponBlood: 0, bloodyFeet: 0, footLeft: false };
    this.group.add(ka.root);
    this.place(this.k);
    // victims
    this.victims = [];
    const def = job.def;
    // free roam: a random household with nobody singled out, unless this is the house of the name you picked
    const people = [{ ...def, isTarget: !job.free || !!job.targetHere }, ...def.extras.map(e => ({ ...e, isTarget: false }))];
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
    if (w.vsplit) audio.loop('saw', 'Car2_Engine_Loop', 0.1, 1.9);
    // botched lockpicking: the household heard the rattling at the back
    if (job.lockNoise) {
      for (const v of this.victims) { if (v.act === 'sleep' && Math.random() < 0.5) continue; this.wake(v); v.state = 'sus'; v.susPos = spot.p.clone(); v.susT = 4; v.aware = 0.4; this.goTo(v, v.floor, spot.p, false); this.say(v, pick(['Who\'s at the back door?', 'Did you hear that?', 'Is someone out there?']), 'sus'); }
      log('Somebody inside heard you fumbling with the lock.', 'red');
    }
    hud(true);
    this.updateObjective();
    setHud('hud-help', 'CLICK  WALK / ATTACK / USE\nDOUBLE-CLICK or SHIFT  RUN\nQ / E  ROTATE VIEW   WHEEL  ZOOM\nG  BODY INTO THE SACK\nRIGHT-CLICK  STOP   X  LEAVE');
    setHud('hud-wanted', starText(this.cop.s));
    $('hud-help').style.whiteSpace = 'pre';
    this.weaponHud();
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
    const height = p.type === 'monster' ? 2.0 : rand(1.62, 1.85);
    const a = await Actor.create(p.model, height);
    const v = {
      actor: a, height, p, arch, isTarget: p.isTarget, hp: arch.hp, maxHp: arch.hp, floor: poi.floor, pos: poi.p.clone(), yaw: poi.yaw,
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
    for (const v of this.victims || []) { v.actor.dispose(); v.half?.actor.dispose(); }
    audio.stopLoop('saw');
    this.k?.actor.dispose();
    this.disposeParts();
    this.labels.clear(); tip('');
    this.setClip(false);
    this.scene.remove(this.root);
    freeGPU(this.root);
    this.gore.clear();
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
    this.closeLeave();
    setHud('hud-timer', ''); setHud('hud-help', ''); setHud('hud-prompt', '');
    this.game.timeScale = 1;
    this.game.psx.postMat.uniforms.uRed.value = 0;
    screen('');
  }

  // ---------------------------------------------------------------- helpers
  updateObjective() {
    const j = this.job;
    if (j.free) {
      const alive = this.victims.filter(v => !v.cop && v.state !== 'dead' && v.state !== 'escaped');
      const hiding = alive.filter(v => v.hidden).length;
      const goal = !j.targetHere ? 'FREE ROAM' : j.killedTarget ? `${j.def.first} is crossed off` : j.targetEscaped ? `${j.def.first} ran outside` : `Cross off ${fullName(j.def)}`;
      setHud('hud-objective', `${j.def.address} · ${goal} · ${alive.length ? `${alive.length} left inside${hiding ? ` (${hiding} hiding)` : ''}` : 'nobody left alive'}`);
      setHud('hud-prompt', document.documentElement.classList.contains('touch-input') ? 'TAP LEAVE TO GET OUT' : 'PRESS X TO LEAVE');
      setHud('hud-coal', String(save.data.coal));
      return;
    }
    let t;
    if (j.killedTarget) t = `${j.def.first} is crossed off. Finish the rest or leave through a door.`;
    else if (j.targetEscaped) t = `${j.def.first} is outside. Follow through a door.`;
    else t = `Cross off ${fullName(j.def)}`;
    setHud('hud-objective', j.def.address + ' · ' + t);
    const touch = document.documentElement.classList.contains('touch-input');
    setHud('hud-prompt', j.killedTarget || j.targetEscaped ? (touch ? 'TAP LEAVE TO GET OUT' : 'PRESS X TO LEAVE  (or click an EXIT)') : '');
    setHud('hud-coal', String(save.data.coal));
  }
  updateHp() { $('hud-hp-fill').style.width = Math.max(0, this.k.hp / this.k.maxHp * 100) + '%'; }
  applyFloorVisibility() {
    const f = this.k.floor;
    CLIP.constant = 1000;
    for (const l of this.roomLights) l.intensity = this.power && l.userData.floor === f ? 15 : 0;
    this.tvLight.intensity = this.power && f === 0 ? 6 : 0;
    this.treeLight.intensity = f === 0 && this.power ? 3 : 0;
    this.hemi.intensity = this.power ? 0.75 : 0.18;
    for (const v of this.victims) v.actor.root.visible = v.floor === f && v.state !== 'escaped' && !v.hidden;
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
      if (v.floor !== this.k.floor || v.state === 'escaped' || v.hidden) continue;
      const lying = v.state === 'dead' || v.act === 'sleep' || v.act === 'bath';
      const c = v.pos.clone(); c.y = this.floorY[v.floor] + (lying ? (v.poi.lift || 0.1) + 0.2 : 1.0);
      if (lying && v.state !== 'dead') c.y = v.actor.root.position.y + (v.poi.lift || 0.4);
      if (v.ragdoll) c.copy(v.ragdoll.hips);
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
    else if (t?.type === 'corpse') { text = (t.v.overkill < 5 ? `${t.v.p.first}'s body - KEEP GOING` : `${t.v.p.first}'s remains`) + '  ·  G: INTO THE SACK'; cur = 'pointer'; }
    else if (t?.type === 'hotspot') { text = t.h.label; cur = 'pointer'; if (t.h.id === 'breaker' && !this.power) text = 'BREAKER PANEL - wrecked'; }
    else if (t?.type === 'floor') text = '';
    this.game.canvas.style.cursor = cur;
    tip(text, e.clientX, e.clientY);
  }
  stop() {
    const k = this.k;
    if (!k || k.dead || this.over) return;
    k.path = []; k.goal = null; k.target = null; k.useHot = null; k.leaving = false; k.pack = null;
  }
  zoom(direction) { if (this.ready) this.camDist = clamp(this.camDist + direction * 0.8, 5, this.camMaxDist); }
  onDown(e) {
    if (!this.ready || this.k.dead || this.over) return;
    if (e.button === 2) { this.stop(); return; }
    const t = this.pickAt(e.clientX, e.clientY); if (!t) return;
    const k = this.k; const run = this.game.keys.has('ShiftLeft') || this.game.keys.has('ShiftRight');
    k.target = null; k.useHot = null; k.leaving = false; k.pack = null;
    this.closeLeave();
    if (t.type === 'victim' || t.type === 'corpse') { k.target = t.v; k.run = run || t.v.state === 'flee'; this.goTo(k, t.v.floor, t.v.pos, k.run); k.repathT = 0; }
    else if (t.type === 'hotspot') { k.useHot = t.h; this.goTo(k, t.h.floor, t.h.stand, run); }
    else { const p = this.nav[k.floor].nearestPoint(t.p.x, t.p.z); if (p) this.goTo(k, k.floor, p, run); }
  }
  onDouble(e) { if (this.ready && this.k.goal) this.k.run = true; }
  onKey(e) {
    if (!this.ready) return;
    if (e.code === 'KeyQ') this.camYawT += Math.PI / 2;
    if (e.code === 'KeyE') this.camYawT -= Math.PI / 2;
    if (e.code === 'KeyX') this.leave();
    if (e.code === 'KeyG') this.startPack();
    if (e.code === 'Enter' && this.leaveAsk) this.doLeave();
  }
  // Escape closes the leave question before it would pause the game.
  cancelModal() { if (!this.leaveAsk) return false; this.closeLeave(); return true; }
  // Head for whichever door is the shortest walk away and go out through it.
  leave() {
    const k = this.k, j = this.job;
    if (!this.ready || !k || k.dead || this.over) return;
    const length = path => path ? path.reduce((sum, p, i) => i ? sum + p.distanceTo(path[i - 1]) : 0, 0) : Infinity;
    let exit = null, best = Infinity;
    for (const h of this.hotspots) {
      if (!h.exit) continue;
      const d = length(this.nav[0].path(k.pos, h.stand));
      if (d < best) { best = d; exit = h; }
    }
    if (this.leaveAsk) { this.doLeave(); return; }
    if (!exit) return;
    k.target = null; k.useHot = exit; k.leaving = true;
    this.goTo(k, 0, exit.stand, true);
    log(`You head for the ${exit.label.split(' - ')[0].toLowerCase()}.`, 'grey');
  }

  // ---------------------------------------------------------------- leaving
  askLeave(h) {
    const j = this.job;
    if (this.over || this.k.dead) return;
    this.leaveAsk = h;
    const alive = this.victims.filter(v => !v.cop && v.state !== 'dead' && v.state !== 'escaped').length;
    const warn = j.free ? (alive ? `${alive} still inside.` : 'Nobody left alive in here.')
      : j.killedTarget ? `${j.def.first} is crossed off.`
      : j.targetEscaped ? `${j.def.first} ran outside. Go after them.`
      : `${j.def.first} is still breathing. Leaving now abandons the job.`;
    const box = $('confirm');
    box.innerHTML = `<div class="q">LEAVE THE HOUSE?</div><div class="warn">${esc(warn)}</div>
      <div class="btns"><button class="btn" id="cf-yes">LEAVE<span class="key"> [X]</span></button><button class="btn" id="cf-no">STAY<span class="key"> [ESC]</span></button></div>`;
    box.hidden = false;
    box.querySelector('#cf-yes').onclick = () => { audio.play('select_1', { vol: 0.5 }); this.doLeave(); };
    box.querySelector('#cf-no').onclick = () => this.closeLeave();
  }
  closeLeave() { this.leaveAsk = null; const box = $('confirm'); if (box) box.hidden = true; }
  doLeave() {
    const h = this.leaveAsk, j = this.job;
    this.closeLeave();
    if (!h || this.over || this.k.dead) return;
    this.over = true;
    audio.play('door_open', { vol: 0.6 }); audio.play('jingle_bells_2', { vol: 0.25 });
    j.exitEntry = h.id;
    j.footHp = this.k.hp;   // wounds from inside come out with you
    j.heat = j.heat || this.policeT >= 0 || this.copsArrived;
    const caller = this.victims.find(v => v.callT > 0 && !['dead', 'escaped', 'stagger'].includes(v.state));
    if (caller && !j.policeCalled) j.indoorCallT = caller.callT;
    this.later(() => this.game.leaveHouse(), 400);
  }

  // ---------------------------------------------------------------- hotspots
  useHotspot(h) {
    const k = this.k, j = this.job;
    if (h.id === 'front' || h.id === 'back') {
      // never walk out by accident: standing at the door asks first
      this.askLeave(h);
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
      this.calledCard = true; j.card = true; j.cards = (j.cards || 0) + 1;
      const m = this.game.mission(); if (m) m.card = true;
      audio.play('coin_collect', { vol: 0.7, rate: 0.6 }); audio.play('jingle_bells_1', { vol: 0.4 });
      log(`You leave a lump of coal under the tree. They'll know who did this.${m ? ' +15' : ''}`, 'gold');
    }
  }

  // ---------------------------------------------------------------- combat
  weaponHud() {
    const k = this.k, w = k.weapon; let t = w.name.toUpperCase();
    if (w.shells) t += '  ' + (k.reloadT > 0 ? 'RELOADING...' : `[${'#'.repeat(k.shells)}${'-'.repeat(w.shells - k.shells)}]`);
    if (w.combo && k.combo > 0) t += `  FLOW x${k.combo + 1}`;
    setHud('hud-weapon', t);
  }
  startSwing(target) {
    const k = this.k, w = k.weapon;
    if (w.shells && (k.shells <= 0 || k.reloadT > 0)) return false;
    const anim = w.anim || 'overhead';
    const hitAt = { stab: 0.45, thrust: 0.5, heavy: 0.66, sweep: 0.56, slash: 0.42, saw: 0.38, gun: 0.3 }[anim] ?? 0.58;
    const dur = w.rate * (w.combo ? 1 - 0.14 * k.combo : 1) * this.perk.swing;
    const hits = w.multi ? Array.from({ length: w.multi }, (_, i) => hitAt + i * 0.18) : [hitAt];
    k.swing = { t: 0, dur, hits, n: 0, target, killed: new Set() };
    k.state = 'attack';
    const r = rand(0.85, 1.1);
    if (anim === 'heavy') { audio.play('whoosh_1', { vol: 0.6, rate: 0.55 }); audio.play('growl', { vol: 0.25, rate: 0.8, dur: 0.8 }); }
    else if (anim === 'sweep') audio.play('whoosh_2', { vol: 0.6, rate: 0.7 * r });
    else if (anim === 'slash') { audio.play('swipe', { vol: 0.6, rate: 1.35 * r }); if (w.combo && k.combo) audio.play('sword_unsheath', { vol: 0.25, rate: 1 + k.combo * 0.15 }); }
    else if (anim === 'saw') audio.play('razor_buzz', { vol: 0.45, rate: r });
    if (w.vsplit) { audio.play('drill_whizz', { vol: 0.6, rate: 0.5 * r }); audio.play('Car2_Engine_Start_Up', { vol: 0.35, rate: 1.6 }); }
    else if (anim === 'stab' || anim === 'thrust') audio.play('swipe', { vol: 0.45, rate: 1.2 * r });
    else if (anim !== 'gun') audio.play(pick(['whoosh_1', 'whoosh_2', 'swipe']), { vol: 0.5, rate: r });
    return true;
  }
  weaponHitSound(kind, heavy) {
    const s = {
      stab: ['squelching_1', 'squelching_3', 'cork_stabbed', 'splat_quick'], blunt: ['crunch', 'bone_snap', 'crunch_quick', 'punch'], chop: ['crunch_splat', 'crunch_splat_2', 'bone_snap'],
      slash: ['sword_slice', 'splat_double_quick', 'squelching_2'], saw: ['razor_buzz', 'squelching_4', 'drill_whizz'], gun: ['splat_double_quick', 'crunch_splat'],
    }[kind] || ['punch'];
    audio.play(pick(s), { vol: 0.9, rate: rand(0.85, 1.05) });
    if (heavy) audio.play(pick(['bone_snap', 'crunch_splat', 'squelching_4']), { vol: 0.8, rate: rand(0.8, 1) });
  }
  // who a swing actually connects with: one victim, an arc, a line, or a shotgun cone
  gatherTargets(primary, w) {
    const k = this.k, out = [];
    const fwd = new THREE.Vector3(Math.sin(k.yaw), 0, Math.cos(k.yaw));
    const lying = v => v.state === 'dead' || v.act === 'sleep' || v.act === 'bath';
    const reachOf = v => (w.reach + (lying(v) ? 0.9 : 0.45)) * 1.25;
    const near = v => v && v.state !== 'escaped' && v.floor === k.floor;
    const angleTo = v => { const to = v.pos.clone().sub(k.pos).setY(0); const d = to.length(); return d < 0.05 ? 0 : Math.acos(clamp(to.divideScalar(d).dot(fwd), -1, 1)); };
    if (w.gun) {
      for (const v of this.victims) {
        if (!near(v) || v.state === 'dead' && v !== primary) continue;
        const d = Math.hypot(v.pos.x - k.pos.x, v.pos.z - k.pos.z);
        if (d > w.reach || v !== primary && angleTo(v) > w.spread / 2) continue;
        if (d > 1.5 && !this.nav[k.floor].los(k.pos.x, k.pos.z, v.pos.x, v.pos.z)) continue;
        out.push([v, clamp(1.3 - d / w.reach * 0.8, 0.45, 1.3)]);
      }
      return out;
    }
    if (near(primary) && primary.pos.distanceTo(k.pos) <= reachOf(primary)) out.push([primary, 1]);
    if (w.arc) {
      for (const v of this.victims) {
        if (v === primary || !near(v) || v.state === 'dead') continue;
        if (v.pos.distanceTo(k.pos) <= reachOf(v) && angleTo(v) <= w.arc / 2) out.push([v, 0.85]);
      }
    } else if (w.pierce && out.length) {
      const line = [];
      for (const v of this.victims) {
        if (v === primary || !near(v) || v.state === 'dead') continue;
        const to = v.pos.clone().sub(k.pos).setY(0), along = to.dot(fwd), side = to.addScaledVector(fwd, -along).length();
        if (along > 0 && along <= w.reach + 0.8 && side < 0.6) line.push([v, along]);
      }
      line.sort((x, y) => x[1] - y[1]);
      for (const [v] of line.slice(0, w.pierce - 1)) out.push([v, 0.8]);
    }
    return out;
  }
  resolveHit() {
    const k = this.k, sw = k.swing, w = k.weapon;
    if (w.gun) {
      this.muzzle.position.copy(k.actor.weaponTip()); this.muzzle.intensity = 40;
      audio.play('shot_muffled', { vol: 1, rate: 0.8 }); audio.play('shot_muffled', { vol: 0.8, rate: 0.6 }); addShake(0.6); this.noise(k.pos, k.floor, w.noise || 40, true);
      k.shells--; if (k.shells <= 0) { k.reloadT = w.reload; this.later(() => audio.play('weapon_pick_up', { vol: 0.6, rate: 0.8 }), 350); }
      this.weaponHud();
    }
    const targets = this.gatherTargets(sw.target, w);
    if (!targets.length) { if (!w.gun) audio.play('whoosh_2', { vol: 0.3 }); return; }
    for (const [v, mult] of targets) this.hitVictim(v, w, mult, sw);
    if (!w.gun && w.noise) this.noise(k.pos, k.floor, w.noise);
    if (targets.length > 1 && !w.gun) log(w.pierce ? `You run the spear through ${targets.length} of them.` : `The swing catches ${targets.length} of them.`, 'red');
    k.weaponBlood = Math.min(1, k.weaponBlood + 0.07 * targets.length); k.actor.bloodyWeapon(k.weaponBlood);
  }
  hitVictim(v, w, mult, sw) {
    const k = this.k, fy = this.floorY[v.floor], gore = w.gore || 1;
    const hitPos = v.actor.boneWorld(v.state === 'dead' ? 'Spine' : 'Spine2');
    const dir = hitPos.clone().sub(k.pos).setY(0).normalize(); dir.y = 0.3; dir.normalize();
    if (v.state === 'dead') {
      if (sw.killed.has(v)) { this.blood.burst(hitPos, 25 * gore, 2.6, dir, fy); this.weaponHitSound(w.kind, false); return; }
      this.overkill(v, w, hitPos, dir); return;
    }
    const unaware = v.act === 'sleep' || v.act === 'bath' || v.state === 'cower' || v.aware < 1 && !['flee', 'fight'].includes(v.state);
    let dmg = w.dmg * this.perk.dmg * rand(0.85, 1.15) * mult / (w.multi || 1), crit = false, execution = false;
    if (w.crit && Math.random() < w.crit[0]) { dmg *= w.crit[1]; crit = true; }
    if (unaware) { if (v.monster) dmg *= w.backstab || 3; else { dmg = 9999; execution = true; } }
    v.hp -= dmg;
    this.interruptCall(v);
    this.reveal(v, 'hit');
    this.weaponHitSound(w.kind, dmg > 60 || crit);
    this.blood.burst(hitPos, Math.min(170, (25 + Math.min(dmg, 150) * 0.6) * gore), 2.4 + gore * 0.7, dir, fy);
    if (gore >= 1.2 || crit || w.gun) this.gore.splash(hitPos, dir, 0.35 * gore);
    if (w.teeth && Math.random() < 0.7) this.gore.gibBurst(v.actor.boneWorld('Head'), dir, randi(2, 5), 2.6, ['tooth', 'tooth', 'meat']);
    if (w.gun || w.kind === 'chop' && dmg > 70) this.gore.gibBurst(hitPos, dir, w.gun ? 5 : 2, 3, ['meat', 'meat', 'bone']);
    bloodFlash(0.25); addShake(0.3 + Math.min(0.5, dmg / 200) + (crit ? 0.3 : 0));
    if (crit && !execution) { log(pick([`SKULL CRACK. Something gives inside ${v.p.first}.`, `CRITICAL. ${v.p.first} hears it break.`, `A perfect hit. ${v.p.first} staggers.`]), 'gold'); this.game.timeScale = 0.5; this.later(() => this.game.timeScale = 1, 250); }
    if (w.combo) { k.combo = Math.min(3, k.combo + 1); k.comboT = 1.6; this.weaponHud(); }
    if (v.hp <= 0) { sw.killed.add(v); this.kill(v, execution, { crit, dir, near: v.pos.distanceTo(k.pos) }); return; }
    this.voice(v);
    v.bleed = (v.bleed || 0) + (w.bleed ?? 1) * (v.monster ? 0.4 : 1);
    if (w.limb && !v.monster && Math.random() < w.limb) this.severArm(v, dir);
    if (w.cripple) { if (!(v.slowT > 0)) this.say(v, pick(['MY LEG!', 'I can\'t... I can\'t run!', 'Oh god, it went through!']), 'alert'); v.slowT = Math.max(v.slowT || 0, w.cripple); }
    v.hurtT = 0;
    if (!(v.monster || v.tough) || Math.random() < (w.shock || w.pin ? 0.7 : v.monster ? 0.25 : 0.45)) {
      if (v.state !== 'stagger') v.prevState = v.state === 'openingDoor' ? 'flee' : v.state;
      v.state = 'stagger'; v.staggerT = w.pin || w.stagger || 0.55;
    }
    if (w.knock) this.knockback(v, dir, w.knock * (v.monster ? 0.35 : 1));
    if (v.aware < 1) this.alert(v);
    if (w.shock) this.shockwave(hitPos, v.floor, w.shock, v);
  }
  overkill(v, w, hitPos, dir) {
    const fy = this.floorY[v.floor], gore = w.gore || 1, n = v.p.first;
    this.weaponHitSound(w.kind, true);
    this.blood.burst(hitPos, 70 * gore, 3.2, dir, fy);
    this.gore.splash(hitPos, dir, 0.3 * gore);
    if (v.overkill < 5) {
      v.overkill++; this.job.overkill++;
      const m = this.game.mission();
      if (m && m.overkill < 15) m.overkill++;   // pays 2 a mutilation, up to 30
    }
    v.ragdoll?.impulse(hitPos, dir, 2.2 + gore * 1.2);
    const torsoGone = v.lost?.includes('Spine1');
    const limbs = (torsoGone ? ['LeftLeg', 'RightLeg'] : ['LeftForeArm', 'RightForeArm', 'LeftLeg', 'RightLeg', 'Head']).filter(l => !v.lost?.includes(l));
    const r = Math.random();
    if (w.gun) {
      this.gore.gibBurst(hitPos, dir, 10, 4, ['meat', 'meat', 'organ', 'bone']); this.gore.splash(hitPos, dir, 1.5);
      if (!v.gutted) this.spillGuts(v, dir, 2);
      else if (limbs.length && r < 0.5) this.dismember(v, pick(limbs), dir, 4);
      this.knockback(v, dir, 0.6);
      log(`You put another shell into what's left of ${n}.`, 'red');
    } else if (['chop', 'saw', 'slash'].includes(w.kind) && limbs.length && r < 0.6) {
      const limb = pick(limbs); this.dismember(v, limb, dir, 2.2);
      log(limb === 'Head' ? `${n}'s head comes away and rolls.` : `You hack a limb off what's left of ${n}.`, 'red');
    } else if (w.kind === 'blunt' && limbs.includes('Head') && r < (w.headpop || 0.1) + 0.3) {
      this.headpop(v, dir); log(pick(HEADPOP_TEXT).replaceAll('{n}', n), 'red');
    } else if ((w.kind === 'stab' || w.guts) && !v.gutted && !torsoGone && r < 0.55) {
      this.spillGuts(v, dir, 1); log(pick(GUTS_TEXT).replaceAll('{n}', n), 'red');
    } else {
      this.gore.gibBurst(hitPos, dir, randi(1, 3), 2.2, ['meat', 'meat', 'organ']);
      log(pick(['You keep going.', 'Again.', 'And again.', 'It\'s not enough.', 'Wet. Red. Quiet.']), 'red');
    }
    addShake(0.25);
  }
  // ---- gore helpers
  dismember(v, bone, dir, power = 2.5) {
    if (v.lost?.includes(bone)) return;
    const start = v.actor.boneWorld(bone);
    v.lost = [...(v.lost || []), bone]; v.actor.hideBone(bone);
    const fy = this.floorY[v.floor];
    this.blood.spray(() => v.actor.boneWorld(bone), 2.2, 80, fy, () => new THREE.Vector3(rand(-1, 1), 0.8, rand(-1, 1)), 2.8);
    this.blood.burst(start, 60, 3, dir, fy);
    audio.play('bone_snap', { vol: 1 }); audio.play('squelching_4', { vol: 0.9, rate: rand(0.7, 0.9) });
    this.spawnPart(v, bone, start, dir, power);
  }
  spawnPart(v, bone, start, dir, power) {
    const job = this.job;
    Actor.severed(v.p.model, v.height || 1.75, bone).then(part => {
      if (!part) return;
      if (this.job !== job) { part.actor.dispose(); return; }
      if (this.parts.length >= 14) { const old = this.parts.shift(); old.actor.dispose(); this.gore.bodies.list = this.gore.bodies.list.filter(b => b !== old.body); }
      part.root.position.copy(start); part.root.rotation.y = v.yaw;
      this.group.add(part.root);
      const vel = new THREE.Vector3(rand(-1, 1), rand(1.6, 3.2), rand(-1, 1)).addScaledVector(dir, power);
      const body = this.gore.bodies.add(part.root, vel, part.radius, part.rest, () => { if (bone === 'Head') audio.play('clothing_thud', { vol: 0.5 }); });
      this.parts.push({ actor: part.actor, body, floor: v.floor });
    }).catch(e => console.warn('severed part', e));
  }
  disposeParts() { for (const p of this.parts || []) p.actor.dispose(); this.parts = []; this.gore?.bodies.clear(); }
  severArm(v, dir) {
    const limb = pick(['LeftForeArm', 'RightForeArm'].filter(l => !v.lost?.includes(l)));
    if (!limb) return;
    this.dismember(v, limb, dir, 2.5);
    v.arch = { ...v.arch, melee: v.arch.melee * 0.5, courage: v.arch.courage * 0.3 };
    v.bleed += 6;
    if (limb === 'RightForeArm' && v.actor.weapon) { v.actor.setWeapon(null); v.disarmed = true; log(`${v.p.first}'s gun goes spinning away with the hand still holding it.`, 'red'); }
    else log(`You take ${v.p.first}'s arm off at the elbow.`, 'red');
    this.say(v, pick(['MY ARM! MY ARM!', 'OH GOD MY HAND!', 'AAAAAAAAAH!', 'IT\'S GONE! IT\'S GONE!']), 'alert');
  }
  headpop(v, dir) {
    const fy = this.floorY[v.floor], p = v.actor.boneWorld('Head');
    v.actor.hideBone('Head'); v.lost = [...(v.lost || []), 'Head'];
    this.gore.gibBurst(p, dir, 12, 3.4, ['bone', 'bone', 'brain', 'brain', 'meat']);
    this.gore.gibBurst(p, dir, 5, 2.6, ['tooth']);
    this.blood.burst(p, 180, 4.5, dir, fy); this.gore.splash(p, dir, 1.3);
    this.blood.spray(() => v.actor.boneWorld('Neck'), 2.5, 90, fy, () => new THREE.Vector3(rand(-0.5, 0.5), 1.4, rand(-0.5, 0.5)), 3);
    audio.play('crunch_splat', { vol: 1, rate: 0.8 }); audio.play('bone_snap', { vol: 0.9 }); audio.play('squelching_4', { vol: 0.8 });
    addShake(0.7); bloodFlash(0.5);
  }
  spillGuts(v, dir, ropes = 1) {
    v.gutted = true;
    const fy = this.floorY[v.floor], anchor = () => v.actor.boneWorld('Spine');
    const p = anchor();
    for (let i = 0; i < ropes; i++) this.gore.guts.spawn(p.clone().addScaledVector(dir, 0.12), dir.clone().setY(0.2), i === 0 ? anchor : null);
    this.gore.gibBurst(p, dir, 4 + ropes * 2, 2.2, ['organ', 'organ', 'meat']);
    this.blood.burst(p, 90, 2.2, dir, fy);
    audio.play('squelching_2', { vol: 0.9, rate: 0.75 }); audio.play('squelching_3', { vol: 0.7, rate: 0.6 });
  }
  bisect(v, dir) {
    const fy = this.floorY[v.floor], start = v.actor.boneWorld('Spine1');
    v.actor.hideBone('Spine1'); v.lost = [...(v.lost || []), 'Spine1']; v.gutted = true;
    this.spawnPart(v, 'Spine1', start, dir, 2.6);
    const waist = () => v.actor.boneWorld('Spine');
    this.gore.guts.spawn(start.clone(), dir, waist); this.gore.guts.spawn(start.clone(), dir.clone().negate().setY(0.3), null);
    this.gore.gibBurst(start, dir, 10, 3, ['organ', 'meat', 'meat', 'bone']);
    this.blood.burst(start, 200, 4, dir, fy); this.gore.splash(start, dir, 1.5);
    this.blood.spray(waist, 3, 90, fy, () => new THREE.Vector3(rand(-1, 1), 1, rand(-1, 1)), 2.6);
    audio.play('crunch_splat_2', { vol: 1, rate: 0.7 }); audio.play('squelching_4', { vol: 1, rate: 0.6 });
  }
  // The chainsaw: straight down the middle. This body keeps its left half and a second copy falls away as the right.
  vsplit(v, dir) {
    const fy = this.floorY[v.floor], a = v.actor, job = this.job;
    v.split = true; v.gutted = true;
    keepHalf(a, 1);
    const side = sideAxis(a), chest = a.boneWorld('Spine1');
    v.ragdoll?.push(side.clone().setY(0.2).normalize(), 2.6);
    // the cut: a sheet of blood from the crown to the groin, and everything that was inside
    for (const b of ['Head', 'Neck', 'Spine2', 'Spine1', 'Spine', 'Hips']) {
      const p = a.boneWorld(b);
      this.blood.burst(p, 70, 3.6, side, fy); this.blood.burst(p, 70, 3.6, side.clone().negate(), fy);
    }
    this.blood.spray(() => a.boneWorld('Spine1'), 3.5, 140, fy, () => new THREE.Vector3(rand(-1, 1), 1.3, rand(-1, 1)), 3.4);
    this.gore.guts.spawn(chest.clone(), side.clone().negate().setY(0.15), () => a.boneWorld('Spine'));
    this.gore.guts.spawn(chest.clone(), dir.clone().setY(0.2), null);
    this.gore.gibBurst(chest, dir, 18, 3.6, ['organ', 'organ', 'meat', 'meat', 'bone', 'brain']);
    this.gore.gibBurst(a.boneWorld('Head'), dir, 6, 2.6, ['brain', 'bone', 'tooth']);
    this.gore.splash(chest, side, 1.8); this.gore.splash(chest, side.clone().negate(), 1.8);
    audio.play('crunch_splat', { vol: 1, rate: 0.6 }); audio.play('squelching_4', { vol: 1, rate: 0.55 }); audio.play('bone_snap', { vol: 0.9, rate: 0.7 });
    bloodFlash(0.8); addShake(1);
    otherHalf(a, v.lost || []).then(b => {
      if (this.job !== job || v.packed) { b.dispose(); return; }
      this.group.add(b.root);
      b.root.visible = a.root.visible;
      let rag = null;
      try {
        rag = new Ragdoll(b, { map: this.gore.map, floorY: fy, onImpact: (p, n, s) => this.bodyImpact(p, n, s) });
        rag.push(side.clone().negate().setY(0.2).normalize(), 2.6);
      } catch (e) { console.warn('half ragdoll', e); }
      v.half = { actor: b, ragdoll: rag };
    }).catch(e => console.warn('other half', e));
  }
  // ---- the sack: a body packed away (and burned at the lair) is a body the police never find
  canPack() {
    const k = this.k;
    return !!k && !k.dead && !this.over && this.victims.some(v => v.state === 'dead' && !v.packed && v.floor === k.floor && v.pos.distanceTo(k.pos) < 9);
  }
  startPack() {
    const k = this.k;
    if (!this.ready || !k || k.dead || this.over) return;
    let best = null, bd = 9;
    for (const v of this.victims) {
      if (v.state !== 'dead' || v.packed || v.floor !== k.floor) continue;
      const d = v.pos.distanceTo(k.pos); if (d < bd) { bd = d; best = v; }
    }
    if (!best) { log('No body close enough to pack.', 'grey'); return; }
    if (sackRoom() <= 0) { log(`The sack is full (${sackSize()}). Burn what's in it at the lair.`, 'grey'); return; }
    k.target = null; k.useHot = null; k.leaving = false; k.pack = best; k.repathT = 0;
    this.goTo(k, best.floor, best.pos, k.run);
  }
  packBody(v) {
    if (!pack(this.job, v.rec, fullName(v.p), v.cop, v.p.model, v.height)) { log(`The sack is full (${sackSize()}). Burn what's in it at the lair.`, 'grey'); return; }
    v.packed = true; v.ragdoll = null; v.floor = -1;
    v.actor.root.visible = false;
    if (v.half) { v.half.actor.root.visible = false; v.half.ragdoll = null; }
    this.labels.remove?.(v.key);
    audio.play('clothing_thud', { vol: 0.8, rate: 0.7 }); audio.play('squelching_2', { vol: 0.5, rate: 0.6 });
    log(`You stuff ${v.p.first} into the sack. Nobody will find this one. (${sackSize() - sackRoom()}/${sackSize()})`, 'red');
    this.updateObjective();
  }
  knockback(v, dir, dist) {
    const l = Math.hypot(dir.x, dir.z) || 1;
    if (v.ragdoll) { v.ragdoll.push(new THREE.Vector3(dir.x / l, 0.25, dir.z / l), dist * 3); return; }
    v.kb = { x: dir.x / l, z: dir.z / l, left: dist };
  }
  // Let a body go limp: from here on physics, not animation, decides where it ends up.
  ragdoll(a, dir, speed) {
    try {
      a.ragdoll = new Ragdoll(a.actor, { map: this.gore.map, floorY: this.floorY[a.floor], onImpact: (p, n, s) => this.bodyImpact(p, n, s) });
      for (const bone of a.lost || []) a.ragdoll.lose(bone);
      if (dir && speed) {
        a.ragdoll.push(new THREE.Vector3(dir.x, 0, dir.z), speed * 0.35);
        a.ragdoll.impulse(a.actor.boneWorld('Spine2'), dir, speed);
      }
    } catch (e) { console.warn('ragdoll', e); a.ragdoll = null; }
  }
  bodyImpact(p, n, speed) {
    if (speed < 1.1) return;
    audio.play(speed > 3.2 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(0.7, 0.15 + speed * 0.08), rate: rand(0.8, 1.2) });
    if (speed > 2) {
      this.gore.decals.splat(p, n, Math.min(0.42, 0.1 + speed * 0.05), n.clone().negate());
      this.blood.burst(p, Math.min(30, speed * 5), 1.2, n, this.floorY[0]);
      if (n.y < 0.5 && Math.random() < 0.5) this.gore.decals.drip(p, n, rand(0.3, 0.8));
    }
    if (speed > 4) addShake(0.15);
  }
  applyKnockback(v, dt) {
    const kb = v.kb, grid = this.nav[v.floor], step = Math.min(kb.left, dt * 7);
    const nx = v.pos.x + kb.x * step, nz = v.pos.z + kb.z * step;
    const [i, j] = grid.cellOf(nx, nz);
    kb.left -= step;
    if (grid.ok(i, j) || v.state === 'dead' && !grid.solid(i, j)) { v.pos.x = nx; v.pos.z = nz; }
    else { // slammed into something
      if (step > 0.05) { audio.play('harsh_thud', { vol: 0.5, rate: 1.3 }); this.blood.burst(v.actor.boneWorld('Spine2'), 30, 3.5, new THREE.Vector3(kb.x, 0.2, kb.z), this.floorY[v.floor]); }
      kb.left = 0;
    }
    if (kb.left <= 0) v.kb = null;
  }
  shockwave(p, floor, radius, except) {
    let n = 0;
    for (const o of this.victims) {
      if (o === except || o.state === 'dead' || o.state === 'escaped' || o.floor !== floor) continue;
      if (o.pos.distanceTo(p) > radius + 1) continue;
      n++;
      if (!o.monster) { if (o.state !== 'stagger') o.prevState = o.state; o.state = 'stagger'; o.staggerT = 0.7; }
      this.knockback(o, o.pos.clone().sub(p).setY(0).normalize(), 0.5);
      if (o.aware < 1) this.alert(o);
    }
    addShake(0.5);
    audio.play('harsh_thud', { vol: 0.6, rate: 0.6 });
    if (n) log('The floor jumps. Everyone nearby loses their footing.', 'grey');
  }
  pool(v, gore = 1) {
    this.later(() => {
      if (v.state !== 'dead') return;
      const h = v.actor.boneWorld('Hips'), y = this.gore.surfaceY(h.x, h.y + 0.25, h.z);
      this.gore.decals.pool(new THREE.Vector3(h.x, y, h.z), rand(0.55, 0.85) * Math.sqrt(gore), rand(7, 12));
    }, 650);
  }
  kill(v, execution, info = {}, cause = 'weapon') {
    const k = this.k, j = this.job, w = cause === 'weapon' ? k.weapon : null;
    const wasAsleep = v.act === 'sleep' || v.act === 'bath';
    this.interruptCall(v);
    if (v.hidden) { v.hidden = false; v.actor.root.visible = v.floor === k.floor; }
    v.state = 'dead'; v.deadT = 0; v.faceDown = Math.random() < 0.5; v.splay = rand(0.6, 1.6); v.twist = rand(-0.5, 0.5); v.bleed = 0;
    if (wasAsleep) { v.deadInBed = true; }
    else v.act = 'stand';
    const fy = this.floorY[v.floor], gore = w?.gore || 1, n = v.p.first;
    const dir = info.dir || new THREE.Vector3(-Math.sin(v.yaw), 0.3, -Math.cos(v.yaw)).normalize();
    this.ragdoll(v, dir, wasAsleep ? 0.6 : 2.2 + (w?.knock || 0) * 2.5 + (w?.gun ? 3 : 0) + (info.crit ? 1.5 : 0));
    let text;
    if (!w) text = pick(BLEED_TEXT);
    else {
      const lines = w.kills && Math.random() < 0.65 ? w.kills : KILL_TEXT[w.kind] || KILL_TEXT.stab;
      text = execution ? pick(STEALTH_TEXT) + ' ' + pick(lines) : pick(lines);
      const decapChance = !w.decap ? 0 : execution && w.execDecap ? 1 : execution ? w.decap + 0.2 : w.decap;
      const popChance = (w.headpop || 0) + (info.crit ? 0.35 : 0);
      let special = false;
      if (w.vsplit) { this.vsplit(v, dir); text = (execution ? pick(STEALTH_TEXT) + ' ' : '') + pick(w.kills); special = true; }
      else if (w.bisect && Math.random() < w.bisect && !(execution && w.execDecap)) { this.bisect(v, dir); text = pick(BISECT_TEXT); special = true; }
      else if (Math.random() < decapChance) {
        const neck = v.actor.boneWorld('Head');
        v.actor.hideBone('Head'); v.lost = [...(v.lost || []), 'Head'];
        text = pick(DECAP_TEXT); special = true;
        this.spawnPart(v, 'Head', neck, dir, 2.4);
        this.blood.spray(() => v.actor.boneWorld('Neck'), 3.2, 100, fy, () => new THREE.Vector3(rand(-0.4, 0.4), 1.6, rand(-0.4, 0.4)), 3.4);
        this.gore.splash(neck, dir, 0.8);
        audio.play('bone_snap', { vol: 1 }); audio.play('squelching_4', { vol: 1, rate: 0.8 });
      } else if (popChance && Math.random() < popChance * (w.gun ? (info.near < 2.5 ? 1 : 0.25) : 1)) { this.headpop(v, dir); text = pick(HEADPOP_TEXT); special = true; }
      if (w.guts && !v.gutted && !special && Math.random() < w.guts) {
        this.spillGuts(v, dir, w.gun ? 3 : 1);
        if (!w.gun && !special) text += ' ' + pick(GUTS_TEXT);
      }
      if (w.gun) { this.gore.gibBurst(v.actor.boneWorld('Spine2'), dir, 14, 4.5); this.gore.splash(v.actor.boneWorld('Spine2'), dir, 2.4); }
      if (w.knock && !wasAsleep) this.knockback(v, dir, w.knock * (w.gun ? 1.2 : 0.6));
      if (w.combo && k.combo >= 2) text += ` FLOW x${k.combo + 1}.`;
    }
    this.blood.burst(v.actor.boneWorld('Spine2'), 160 * gore, 3.4, null, fy);
    this.blood.spray(() => v.actor.boneWorld('Hips'), 2.0, 40 * gore, fy, () => new THREE.Vector3(rand(-1.5, 1.5), 0.2, rand(-1.5, 1.5)));
    this.pool(v, gore);
    if (!wasAsleep && !(execution && w?.quiet)) this.voice(v, 1);
    log(text.replaceAll('{n}', n), 'red');
    // police always pay; at a target's house so does the rest of the household (a random house pays nothing else)
    const m = this.game.mission(), household = m && !v.cop && !v.isTarget;
    const pay = v.cop && !v.isTarget ? 35 : household ? Math.round(m.bounty * 0.3) : 0;
    v.rec = { name: fullName(v.p), target: v.isTarget, cop: v.cop && !v.isTarget, pay, mission: m?.id };
    j.kills.push(v.rec);
    if (household) { m.household.push(pay); log(`Naughty household. +${pay}`, 'gold'); }
    if (m && v.isTarget) m.killed = true;
    if (v.cop && !v.isTarget) log('Pig in a blanket. +35', 'gold');
    if (v.isTarget) {
      j.killedTarget = true;
      if (j.free) this.game.crossOff((save.data.list || []).find(e => e.id === v.p.id));
      audio.play('pencil_scribble', { vol: 0.8 });
      log(`${fullName(v.p)} - CROSSED OFF THE LIST. +${j.def.bounty}${j.free ? ' at the end of the night' : ''}`, 'gold');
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
    if (v.aware >= 1 && ['flee', 'openingDoor', 'fight', 'cower', 'stagger', 'hide', 'hidden'].includes(v.state)) return;
    v.aware = 1; this.wake(v); if (v.act === 'sit') v.act = 'stand';
    this.job.spotted = true;
    const m = this.game.mission(); if (m) m.seen = true;
    if (v.cop) this.say(v, pick(COP_LINES), 'alert'); else if (v.monster) this.say(v, pick(MONSTER_LINES), 'alert'); else this.say(v, pick(SPOTTED_LINES), 'alert');
    this.voice(v, 1);
    if (!this.screamed) { this.screamed = true; audio.play('jumpscare2', { vol: 0.5, dur: 2.5 }); }
    // the brave fight; the rest run for the front door, or hide if Krampus is between them and it (or they panic)
    const blocked = this.k.floor === v.floor && this.k.pos.distanceTo(this.spots.front.p) + 1 < v.pos.distanceTo(this.spots.front.p);
    if (v.cop || v.monster || Math.random() < v.arch.courage) { v.state = 'fight'; }
    else if (Math.random() < (blocked ? 0.75 : 0.35)) this.hide(v);
    else if (v.floor === 0) { v.state = 'flee'; this.goTo(v, 0, this.spots.front.p, true); }
    else {
      // upstairs: try for the stairs if the killer isn't between, else hide and cower
      if (this.k.floor !== 1 || this.k.pos.distanceTo(this.spots.stairTop) > v.pos.distanceTo(this.spots.stairTop) + 1) { v.state = 'flee'; this.goTo(v, 0, this.spots.front.p, true); }
      else this.hide(v);
    }
    // the scream draws the others
    for (const o of this.victims) if (o !== v && o.floor === v.floor && ['idle', 'walk', 'return'].includes(o.state) && o.pos.distanceTo(v.pos) < 12) { this.wake(o); o.state = 'sus'; o.susPos = v.pos.clone(); o.susT = 2; this.goTo(o, o.floor, v.pos, true); this.say(o, `${v.p.first}?!`, 'sus'); }
  }
  interruptCall(v) {
    if (!(v.callT > 0)) return;
    v.callT = 0; v.callRetry = 2;
    v.actor.setPhone(false);
  }
  // Someone who has seen Krampus pulls out a phone. Raising it and getting through takes PHONE_SECONDS: kill them
  // (or hit them) before that and the call never happens. Returns how far the phone is raised, 0..1, for the pose.
  updateCall(v, dt) {
    if (this.job.policeCalled || this.copsArrived || save.has('cutter') || v.cop || v.monster || v.aware < 1 || this.over) {
      v.callT = 0;
      return 0;
    }
    if (v.state === 'stagger') { this.interruptCall(v); return 0; }
    v.callRetry = Math.max(0, (v.callRetry || 0) - dt);
    if (v.callT > 0) {
      v.callT = Math.max(0, v.callT - dt);
      if (v.callT === 0) {
        this.job.policeCalled = true; this.job.heat = true; this.policeT = this.cop.arrive;
        this.job.calls = (this.job.calls || 0) + 1;
        log(`${v.p.first} got through. POLICE ARE COMING.`, 'blue');
        audio.play('synth_warning', { vol: 0.45 });
        return 0;
      }
      return Math.min(1, (PHONE_SECONDS - v.callT) / 0.6);
    }
    // someone hiding keeps quiet; nobody dials while being knocked about
    if (v.state === 'hidden' || v.state === 'hide') return 0;
    if (v.callRetry === 0 && !this.victims.some(o => o !== v && o.callT > 0)) {
      v.callT = PHONE_SECONDS;
      log(`${v.p.first} is calling the police! Stop them!`, 'blue');
      return 0.01;
    }
    return 0;
  }
  // ---- hiding: somewhere far from Krampus and out of his sight, then they stay still and quiet
  hide(v) {
    const nav = this.nav[v.floor], k = this.k, same = k.floor === v.floor;
    const spots = this.points.filter(p => p.floor === v.floor).map(p => nav.nearestPoint(p.p.x, p.p.z)).filter(Boolean);
    for (let i = 0; i < 16; i++) spots.push(nav.randomPoint());
    let best = null, score = -Infinity;
    for (const s of spots) {
      const fromKiller = same ? s.distanceTo(k.pos) : 20;
      const seen = same && nav.los(k.pos.x, k.pos.z, s.x, s.z);
      const sc = fromKiller - s.distanceTo(v.pos) * 0.3 - (seen ? 8 : 0) - (s.distanceTo(this.spots.front.p) < 2 ? 4 : 0) + rand(0, 2);
      if (sc > score) { score = sc; best = s; }
    }
    v.state = 'hide'; v.hideT = rand(25, 45);
    this.goTo(v, v.floor, best || v.pos.clone(), true);
  }
  reveal(v, by = 'found') {
    if (!v.hidden) return;
    v.hidden = false;
    v.actor.root.visible = v.floor === this.k.floor;
    if (by === 'found') {
      this.say(v, pick(['NO! NO NO NO!', 'Please, don\'t!', 'Get away from me!', 'Not like this...']), 'alert');
      this.voice(v, 1);
      log(`You found ${v.p.first}.`, 'red');
      v.state = v.floor === 0 && Math.random() < 0.5 ? 'flee' : 'cower';
      if (v.state === 'flee') this.goTo(v, 0, this.spots.front.p, true);
    }
    this.updateObjective();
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
    k.hp -= dmg * this.perk.armor; this.updateHp(); bloodFlash(0.7); addShake(0.4);
    this.blood.burst(k.actor.boneWorld('Spine2'), 30, 2, from ? k.pos.clone().sub(from).normalize() : null, this.floorY[k.floor]);
    audio.play('growl', { vol: 0.35, rate: rand(1.1, 1.4), dur: 0.7 });
    if (k.hp <= 0) {
      k.dead = true; k.state = 'dead'; k.deadT = 0; this.over = true;
      this.ragdoll(k, from ? k.pos.clone().sub(from).setY(0.3).normalize() : null, 2.5);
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
      // the leave question goes away if Krampus is dragged off the door or dies there
      if (this.leaveAsk && (k.dead || k.floor !== this.leaveAsk.floor || Math.hypot(k.pos.x - this.leaveAsk.stand.x, k.pos.z - this.leaveAsk.stand.z) > 1.8)) this.closeLeave();
      for (const v of this.victims) this.updateVictim(v, dt);
      this.gore.update(dt);
      if (this.policeT >= 0 && !this.copsArrived) {
        this.policeT -= dt;
        setHud('hud-timer', `POLICE ${Math.floor(this.policeT / 60)}:${String(Math.max(0, Math.floor(this.policeT % 60))).padStart(2, '0')}`);
        if (this.policeT <= 0) this.copsArrive();
      } else if (this.copsArrived && this.waveT >= 0 && !this.over) {
        // backup keeps coming, heavier every time
        this.waveT -= dt;
        setHud('hud-timer', `BACKUP ${Math.max(0, Math.ceil(this.waveT))}s · WAVE ${this.wave + 1}`);
        if (this.waveT <= 0) this.copsArrive();
      }
    }
    // camera
    this.camYaw = angleLerp(this.camYaw, this.camYawT, 1 - Math.exp(-dt * 6));
    const pitch = 1.18, d = this.camDist;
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
      // hidden: nothing to see, but close by you hear them breathing
      if (v.hidden) { if (!k.dead && v.floor === k.floor && v.pos.distanceTo(k.pos) < 6) { text = '. . .'; cls = 'sus'; } }
      else if (show) {
        if (v.callT > 0) { text = `CALLING POLICE ${v.callT.toFixed(1)}s`; cls = 'alert'; }
        else if (v.state === 'openingDoor') { text = 'OPENING DOOR'; cls = 'alert'; }
        else if (v.lineT > 0) { text = v.line; cls = v.lineCls || 'name'; }
        else if (v.state === 'fight' || v.state === 'flee' || v.state === 'hide') { text = '!'; cls = 'alert'; }
        else if (v.state === 'sus' || v.aware > 0.3) { text = '?'; cls = 'sus'; }
        else if (v.act === 'sleep') { text = 'z z z'; cls = 'name'; }
        else if (v.isTarget) { text = 'TARGET'; cls = 'target'; }
      }
      const hp = v.actor.boneWorld('Head').add(new THREE.Vector3(0, 0.35, 0));
      this.labels.set(v.key, text, cls, hp, this.camera);
    }
    const done = this.job.killedTarget || this.job.targetEscaped;
    for (const h of this.hotspots) if (h.exit) this.labels.set('exit-' + h.id, done ? 'EXIT \u25BC' : 'EXIT', done ? 'exit go' : 'exit', h.p.clone().setY(this.floorY[0] + 2.3), this.camera);
    setHud('hud-coal', String(save.data.coal));
  }
  updateKiller(dt) {
    const k = this.k, w = k.weapon;
    if (k.dead && k.ragdoll) { k.deadT += dt; k.ragdoll.update(dt); if (k.actor.weapon) k.actor.updateWeapon('dead', {}); return; }
    if (k.dead) { k.deadT += dt; k.actor.animate(dt, 'dead', { deadT: k.deadT, faceDown: true, splay: 1.2 }); this.place(k); return; }
    if (k.reloadT > 0 && (k.reloadT -= dt) <= 0) { k.shells = w.shells; audio.play('weapon_equip', { vol: 0.7, rate: 0.8 }); this.weaponHud(); }
    if (k.comboT > 0 && (k.comboT -= dt) <= 0) { k.combo = 0; this.weaponHud(); }
    if (k.weaponBlood > 0.25 && Math.random() < dt * 3 * k.weaponBlood) this.blood.burst(k.actor.weaponTip(), 1, 0.15, null, this.floorY[k.floor]);
    const run = k.run || this.game.touch.running || this.game.keys.has('ShiftLeft');
    const speed = (run ? 4.2 : 2.3) * this.perk.move * (k.slowT > 0 ? 0.55 : 1);
    if (k.slowT > 0) k.slowT -= dt;
    // knocked off balance by a rival killer: no moving, no swinging
    if (k.stunT > 0) { k.stunT -= dt; k.swing = null; k.state = 'idle'; k.actor.animate(dt, 'stagger', {}); this.place(k); return; }
    if (k.swing) {
      const sw = k.swing; sw.t += dt;
      const v = sw.target; if (v) k.yaw = angleLerp(k.yaw, Math.atan2(v.pos.x - k.pos.x, v.pos.z - k.pos.z), 1 - Math.exp(-dt * 14));
      while (sw.n < sw.hits.length && sw.t >= sw.dur * sw.hits[sw.n]) { sw.n++; this.resolveHit(); }
      k.actor.animate(dt, 'attack', { k: sw.t / sw.dur, kind: w.kind, anim: w.anim });
      if (sw.t >= sw.dur) { k.swing = null; k.state = 'idle'; if (v && v.state === 'dead' && v.overkill === 0 && v === k.target) k.target = null; }
      this.place(k); return;
    }
    // walking over to a body to bag it
    if (k.pack) {
      const v = k.pack;
      if (v.packed || v.floor !== k.floor && !k.goal) k.pack = null;
      else if (v.floor === k.floor && (Math.hypot(v.pos.x - k.pos.x, v.pos.z - k.pos.z) < 1.6 || !k.goal && Math.hypot(v.pos.x - k.pos.x, v.pos.z - k.pos.z) < 3)) { k.path = []; k.goal = null; k.pack = null; this.packBody(v); }
      else if ((k.repathT -= dt) <= 0) { k.repathT = 0.4; this.goTo(k, v.floor, v.pos, k.run); }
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
      if (k.stepT <= 0) {
        if (this.gore.decals.inPool(k.pos.x, k.pos.z)) { if (!k.bloodyFeet) log('Your hooves squelch through the blood.', 'grey'); k.bloodyFeet = 16; }
        if (k.bloodyFeet > 0) { k.bloodyFeet--; k.footLeft = !k.footLeft; this.gore.decals.footprint(new THREE.Vector3(k.pos.x, this.gore.surfaceY(k.pos.x, this.floorY[k.floor] + 0.3, k.pos.z), k.pos.z), k.yaw, k.footLeft); }
      }
      if (k.stepT <= 0) { k.stepT = run ? 0.3 : 0.5; audio.play('foley_footstep_vinyl_' + randi(1, 4), { vol: (run ? 0.35 : 0.18) * (0.4 + 0.6 * this.perk.noise), rate: 0.75 }); this.noise(k.pos, k.floor, (run ? 7 : 2.8) * this.perk.noise); }
      if (this.perk.bells > 0) { k.bellT -= dt; if (k.bellT <= 0) { k.bellT = rand(2.5, 5); audio.play(pick(['jingle_bells_1', 'jingle_bells_2']), { vol: 0.12 * this.perk.bells, rate: 0.8, dur: 1.2 }); this.noise(k.pos, k.floor, 4 * this.perk.bells); } }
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
    if (v.state === 'escaped' || v.packed) return;
    v.t += dt; v.lineT -= dt;
    const fy = this.floorY[v.floor];
    if (v.kb && !v.deadInBed) this.applyKnockback(v, dt);
    if (v.state === 'dead') {
      v.deadT += dt;
      if (v.ragdoll) {
        for (const bone of v.lost || []) v.ragdoll.lose(bone);
        v.ragdoll.update(dt);
        v.pos.x = v.ragdoll.hips.x; v.pos.z = v.ragdoll.hips.z;
        if (v.half) { v.half.ragdoll?.update(dt); v.half.actor.root.visible = v.actor.root.visible; }
        if (v.actor.weapon) v.actor.updateWeapon('dead', {});
        return;
      }
      if (v.deadInBed) { v.actor.animate(dt, v.poi.act, { lift: v.poi.lift }); v.actor.root.position.set(v.poi.p.x, fy, v.poi.p.z); v.actor.root.rotation.y = v.poi.yaw; }
      else { v.actor.animate(dt, 'dead', { deadT: v.deadT, faceDown: v.faceDown, splay: v.splay, twist: v.twist }); this.place(v); }
      return;
    }
    if (v.bleed > 0) {
      v.bleed = Math.max(0, v.bleed - dt * 0.5);
      v.hp -= v.bleed * 0.8 * dt;
      if (Math.random() < dt * v.bleed) this.blood.burst(v.actor.boneWorld('Hips'), 2, 0.5, null, fy);
      if (v.bleed > 1.5 && (v.dripT = (v.dripT || 0) - dt) <= 0) {
        v.dripT = rand(0.2, 0.5) * 6 / (v.bleed + 2);
        const h = v.actor.boneWorld('Hips');
        this.gore.decals.splat(new THREE.Vector3(h.x + rand(-0.15, 0.15), this.gore.surfaceY(h.x, h.y, h.z), h.z + rand(-0.15, 0.15)), new THREE.Vector3(0, 1, 0), rand(0.04, 0.11));
      }
      if (v.hp <= 0) { this.kill(v, false, {}, 'bleed'); return; }
    }
    if (v.slowT > 0) v.slowT -= dt;
    // perception
    if ((v.perT = (v.perT || 0) - dt) <= 0) {
      v.perT = 0.2;
      if (!k.dead && v.floor === k.floor) {
        if (this.canSee(v, k.pos)) {
          const d = v.pos.distanceTo(k.pos);
          v.aware += 0.2 * (2.2 - d / 5) * 1.6 * (v.cop ? 1.4 : v.monster ? 1.8 : 1) * this.perk.notice;
          if (v.aware > 0.3 && v.state === 'idle') { this.say(v, pick(['Hello...?', 'Who\'s there?', 'What the...']), 'sus'); }
          if (v.aware >= 1) this.alert(v);
        } else if (v.aware < 1) v.aware = Math.max(0, v.aware - 0.03);
      }
    }
    let anim = 'idle', animOpts = {};
    const hobble = v.slowT > 0 ? 0.5 : 1, walkSpeed = 1.25 * hobble, runSpeed = v.arch.speed * hobble;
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
        v.actor.setPhone(false);
        const m = this.game.mission();
        this.job.outside.push({ p: v.p, height: v.height, hp: v.hp, speed: v.arch.speed, callT: v.callT || 0, mission: m?.id });
        v.callT = 0;
        this.job.escaped.push(fullName(v.p));
        if (m && !v.isTarget && !v.cop) m.escaped.push(fullName(v.p));
        audio.play('door_open', { vol: 0.7 });
        log(`${v.p.first} made it out the front door!`, 'blue');
        if (v.isTarget) { this.job.targetEscaped = true; log(`${fullName(v.p)} is outside.`, 'red'); }
        this.updateObjective();
        return;
      }
      case 'hide': {
        if (this.step(v, dt, runSpeed)) {
          v.state = 'hidden'; v.hidden = true; v.actor.root.visible = false; v.screamT = rand(4, 8);
          log(`${v.p.first} is hiding somewhere. Find them.`, 'grey');
          this.updateObjective();
        } else anim = 'run';
        break;
      }
      case 'hidden': {
        anim = 'cower';
        const near = !k.dead && k.floor === v.floor ? v.pos.distanceTo(k.pos) : 99;
        // Krampus walks right up to the hiding spot: found
        if (near < 2.3) { this.reveal(v); break; }
        v.actor.root.visible = false;
        // a whimper now and then gives them away if you are close
        if ((v.screamT -= dt) <= 0) { v.screamT = rand(5, 9); if (near < 8) this.voice(v, 0.2); }
        // after a while, with Krampus far off, they make a run for the door
        if ((v.hideT -= dt) <= 0 && near > 9) {
          v.hidden = false; v.actor.root.visible = v.floor === k.floor;
          v.state = 'flee'; this.goTo(v, 0, this.spots.front.p, true);
          this.say(v, pick(['Now... go, go, go!', 'I have to get out...']), 'alert');
          this.updateObjective();
        }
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
        if (v.arch.armed && !v.disarmed) {
          const see = d < 11 && k.floor === v.floor && this.nav[v.floor].los(v.pos.x, v.pos.z, k.pos.x, k.pos.z);
          if (see && d > 1.6) {
            v.path = []; v.goal = null; anim = 'aim'; v.yaw = angleLerp(v.yaw, face, dt * 8);
            v.attackT -= dt; animOpts = { recoil: Math.max(0, v.attackT - 1.0) * 3 };
            if (v.attackT <= 0) {
              const fire = v.arch.fire || [1.1, 1.6];
              v.attackT = rand(fire[0], fire[1]);
              audio.play('shot_muffled', { vol: 0.95, rate: rand(0.9, 1.1) });
              this.muzzle.position.copy(v.actor.weaponTip()); this.muzzle.intensity = 25;
              this.noise(v.pos, v.floor, 30, true);
              if (Math.random() < (v.arch.aim || 0.62) - d * 0.025) this.hurtKiller(v.arch.gunDmg, v.pos); else audio.play('metal_clang', { vol: 0.25, rate: 1.6 });
            }
            // trained officers back off instead of letting a monster close in
            if (v.cop && d < 3.2) {
              const ax = v.pos.x - k.pos.x, az = v.pos.z - k.pos.z, l = Math.hypot(ax, az) || 1, s = runSpeed * 0.7 * dt;
              const nav = this.nav[v.floor], c = nav.cellOf(v.pos.x + ax / l * s * 4, v.pos.z + az / l * s * 4);
              if (nav.ok(c[0], c[1])) { v.pos.x += ax / l * s; v.pos.z += az / l * s; anim = 'walk'; }
            }
          } else if (d <= 1.6) { this.meleeTick(v, dt, face); anim = v.punchT > 0 ? 'punch' : 'idle'; animOpts = { k: 1 - v.punchT / 0.4 }; }
          else { if ((v.repathT = (v.repathT || 0) - dt) <= 0) { v.repathT = 0.6; this.goTo(v, k.floor, k.pos, true); } this.step(v, dt, runSpeed); anim = 'run'; }
        } else {
          // rival killers lunge across the last few metres
          if (v.monster && (v.lungeT = (v.lungeT ?? 2) - dt) <= 0 && d > 2 && d < 5.5 && k.floor === v.floor && this.nav[v.floor].los(v.pos.x, v.pos.z, k.pos.x, k.pos.z)) {
            v.lungeT = rand(3.5, 6); v.lunging = 0.45; v.attackT = 0; this.say(v, pick(MONSTER_LINES), 'alert'); this.voice(v);
          }
          if (v.lunging > 0) {
            v.lunging -= dt; v.yaw = face;
            const s = Math.min(d - 0.9, 9 * dt), nav = this.nav[v.floor];
            const nx = v.pos.x + Math.sin(face) * s, nz = v.pos.z + Math.cos(face) * s, c = nav.cellOf(nx, nz);
            if (s > 0 && nav.ok(c[0], c[1])) { v.pos.x = nx; v.pos.z = nz; }
            anim = 'run'; v.path = []; v.goal = null;
            if (d < 1.3) { v.lunging = 0; this.meleeTick(v, dt, face); }
          } else if (d <= 1.2) { v.path = []; v.goal = null; this.meleeTick(v, dt, face); anim = v.punchT > 0 ? (v.monster ? 'attack' : 'punch') : 'idle'; animOpts = v.monster ? { k: 1 - v.punchT / 0.7, kind: 'chop' } : { k: 1 - v.punchT / 0.4 }; }
          else { if ((v.repathT = (v.repathT || 0) - dt) <= 0) { v.repathT = 0.5; this.goTo(v, k.floor, k.pos, true); } this.step(v, dt, runSpeed); anim = 'run'; }
          // rival killers knit back together if you give them a moment
          if (v.monster) { v.hurtT = (v.hurtT || 0) + dt; if (v.hurtT > 4 && v.hp < v.maxHp) v.hp = Math.min(v.maxHp, v.hp + 12 * dt); }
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
    const phone = v.state === 'dead' ? 0 : this.updateCall(v, dt);
    v.actor.animate(dt, anim, { ...animOpts, phone, weapon: !!v.actor.weapon && anim !== 'aim', speed: anim === 'run' ? runSpeed : walkSpeed });
  }
  meleeTick(v, dt, face) {
    v.yaw = angleLerp(v.yaw, face, dt * 10);
    v.attackT -= dt;
    if (v.attackT <= 0) {
      v.attackT = v.monster ? rand(0.85, 1.25) : rand(1.0, 1.4);
      v.punchT = v.monster ? 0.6 : 0.4;
      this.later(() => {
        if (v.state !== 'fight' || this.k.dead) return;
        if (v.pos.distanceTo(this.k.pos) < (v.monster ? 1.9 : 1.6)) {
          audio.play(v.monster ? pick(['crunch_splat', 'squelching_2']) : pick(['punch', 'kick']), { vol: 0.8 });
          this.hurtKiller(v.arch.melee * rand(0.8, 1.2), v.pos);
          // a rival's blow knocks Krampus off balance and opens a wound that slows him
          if (v.monster && !this.k.dead) { this.k.stunT = 0.45; this.k.slowT = 2.5; this.k.swing = null; this.k.path = []; this.k.goal = null; addShake(0.7); }
        }
      }, v.monster ? 330 : 200);
    }
  }
  // Police come in waves. Each wave is bigger and better armed; a Krampus with a reputation draws a harder response.
  async copsArrive() {
    // the wanted level (P) makes every wave come sooner, bigger, tougher and better shots, and brings SWAT in earlier
    const wave = this.wave++, rep = Math.min(1, ((save.data.copKills || 0) + save.data.jobs * 0.5) / 30), P = this.cop;
    this.copsArrived = true; this.job.heat = true;
    this.waveT = wave < 5 ? Math.max(12, Math.round((32 - wave * 4) * P.waveGap)) : -1;
    const swat = wave >= P.swatFrom;
    log(wave === 0 ? (swat ? `Red and blue through the windows. SWAT takes the front door off its hinges. (${starText(P.s)})` : 'Red and blue through the windows. The front door bursts open.')
      : swat ? 'Boots on the porch. SWAT is coming through the door.' : 'Backup. More of them pile in through the front.', 'blue');
    audio.play('harsh_thud', { vol: 0.9 }); audio.play('door_open', { vol: 0.8 });
    const n = Math.min(6, 2 + wave + (rep > 0.5 ? 1 : 0) + P.extra);
    const s = (1 + wave * 0.3 + rep * 0.5) * P.hp * (swat ? 1.15 : 1);
    const base = ARCHETYPES.police;
    const arch = { ...base, label: swat ? 'SWAT' : base.label, hp: Math.round(base.hp * s), gunDmg: Math.round(base.gunDmg * (1 + wave * 0.2 + rep * 0.4) * P.gunDmg),
      fire: (swat ? [0.55, 0.85] : [0.9, 1.3]).map(t => t * P.fireRate), aim: Math.min(0.92, 0.66 + wave * 0.05 + rep * 0.08 + P.aim), speed: base.speed + wave * 0.15 + P.s * 0.1 };
    for (let i = 0; i < n; i++) {
      const female = Math.random() < 0.4;
      const p = { first: swat ? pick(['SWAT', 'Tactical', 'Breacher']) + ' ' + (i + 1) : pick(['Officer Daniels', 'Officer Reyes', 'Officer Burke', 'Sgt. Holt', 'Officer Kowalski', 'Officer Price']), last: '', gender: female ? 'f' : 'm', model: pick(female ? ROSTER.police_f : ROSTER.police_m), type: 'police', isTarget: false };
      const front = this.spots.front;
      const pos = this.nav[0].nearestPoint(front.p.x + (i % 3) * .45, front.p.z - Math.floor(i / 3) * .45 - (i % 2) * .3);
      const v = await this.spawnVictim(p, arch, { id: 'door', floor: 0, p: pos, yaw: front.yaw, act: 'stand' });
      if (!v) return;
      v.aware = 1; v.state = 'fight'; v.tough = true; v.actor.root.visible = this.k.floor === 0;
    }
  }
}

