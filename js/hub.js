// The Lair: Krampus' hideout. Naughty List, Armory, Tools, Skins, Vans.
import * as THREE from 'three';
import { loadGLB, loadTexture, pick, rand, cloneScene, clamp, lerp } from './assets.js';
import { Actor } from './actor.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { stars, starText, toNext, describe, burn, sackSize } from './wanted.js';
import { WEAPONS, TOOLS, SKINS, CARS, TIERS, UPGRADES, UPGRADE_COST, MAX_LEVEL, perks, weaponDamage } from './data.js';
import { makeList, portrait, fullName, randomPerson } from './list.js';
import { Ragdoll } from './ragdoll.js';
import { Fire } from './fire.js';
import { psxify } from './psx.js';
import { screen, hud, esc, log } from './ui.js';

const CHAR = new THREE.Color(0.035, 0.02, 0.015);

export class Hub {
  constructor(game) { this.game = game; this.tab = 'list'; }
  async build() {
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x050203);
    s.fog = new THREE.Fog(0x050203, 6, 18);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    s.add(new THREE.AmbientLight(0x402028, 0.7));
    this.candles = [];
    for (const [x, z, c] of [[-2.2, -1.4, 0xff6a2a], [2.4, -1.8, 0xff3a1a], [0.3, 2.2, 0xaa1010]]) {
      const l = new THREE.PointLight(c, 6, 9, 1.4); l.position.set(x, 1.6, z); s.add(l); this.candles.push(l);
    }
    // room from Elegant Crow's modular house pack + derelict furniture (CC0)
    const floor = (await loadGLB('assets/props/floor_4x4.glb')).scene;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const f = floor.clone(); f.position.set(i * 4, 0, j * 4); s.add(f); }
    const wall = (await loadGLB('assets/props/wall_3x2.glb')).scene;
    for (let i = -2; i <= 2; i++) { const w = wall.clone(); w.position.set(i * 2, 0, -4.5); s.add(w); const w2 = wall.clone(); w2.rotation.y = Math.PI / 2; w2.position.set(-5, 0, i * 2); s.add(w2); const w3 = wall.clone(); w3.rotation.y = Math.PI / 2; w3.position.set(5, 0, i * 2); s.add(w3); }
    const place = async (url, x, z, ry = 0, sc = 1, y = 0) => { const g = await loadGLB(url); const o = cloneScene(g.scene); o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(sc); s.add(o); return o; };
    const rim = new THREE.DirectionalLight(0x6080c0, 1.1); rim.position.set(3, 4, 5); s.add(rim);
    await place('assets/props/couch.glb', -3.2, -3.4, 0.2);
    await place('assets/props/mattress.glb', 3.4, -2.6, -0.4);
    await place('assets/props/fridge.glb', 4.2, -3.9, -0.1);
    await place('assets/props/shelf.glb', -4.4, 0.5, Math.PI / 2);
    await place('assets/props/chair.glb', 1.8, 1.8, 2.4);
    await place('assets/props/vase.glb', -4.2, -1.8, 0);
    const tree = await place('assets/xmas/xmastree.glb', -2.6, 1.6, 0, 1.2);
    this.treeLight = new THREE.PointLight(0x40ff60, 3, 5, 1.5); this.treeLight.position.set(-2.6, 1.4, 1.6); s.add(this.treeLight);
    // a decapitated Santa on the floor
    const santa = await place('assets/xmas/santa.glb', 2.4, -0.6, 0.6, 1);
    try { const tex = await loadTexture('assets/xmas/santa_texture.png'); santa.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.map = tex; o.material.color.set(0xffffff); o.material.needsUpdate = true; } }); } catch (e) { }
    const bb = new THREE.Box3().setFromObject(santa); const sh = bb.max.y - bb.min.y;
    santa.scale.setScalar(1.7 / sh); santa.rotation.set(-Math.PI / 2, 0, 0.6); santa.position.y = 0.15;
    this.santa = santa;
    this.killerPos = new THREE.Vector3(0, 0, -0.6);
    this.buildPit();
    this.t = 0; this.burnBlend = 0; this.pyre = [];
  }
  // The fire pit where the sack gets emptied: a ring of stones, charred logs, coals and the ash of everyone so far.
  buildPit() {
    const s = this.scene, c = this.pit = new THREE.Vector3(-0.85, 0, 0.65);
    const mat = (color, emissive = 0) => psxify(new THREE.MeshLambertMaterial({ color, emissive }));
    const stone = mat(0x4a4642), log = mat(0x24160e, 0x1a0500), coals = mat(0x1a0c08, 0x3a0c02);
    for (let i = 0; i < 13; i++) {
      const a = i / 13 * Math.PI * 2, o = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2 + (i % 3) * 0.04, 0.24), stone);
      o.position.set(c.x + Math.cos(a) * 1.02, 0.11, c.z + Math.sin(a) * 1.02); o.rotation.y = -a + (i % 2) * 0.2; s.add(o);
    }
    const bed = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.05, 14), coals); bed.position.set(c.x, 0.03, c.z); s.add(bed);
    for (let i = 0; i < 4; i++) {
      const o = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.4), log);
      o.position.set(c.x, 0.1 + (i % 2) * 0.1, c.z); o.rotation.set(0.1 * (i % 2 ? 1 : -1), i * Math.PI / 4 + 0.3, 0); s.add(o);
    }
    this.ash = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.72, 0.24, 12), mat(0x45403c)); this.ash.position.set(c.x, 0.08, c.z); s.add(this.ash);
    this.updateAsh();
    this.fire = new Fire(s, c.clone().setY(0.05), 0.9);
  }
  updateAsh() { const n = save.data.burned || 0; this.ash.visible = n > 0; this.ash.scale.set(1, Math.min(1.6, 0.3 + n * 0.12), 1).multiplyScalar(Math.min(1.25, 0.55 + n * 0.05)); }
  async setKiller() {
    if (this.killer && this.killer.modelName === save.data.skin) { await this.killer.setWeapon(WEAPONS.find(w => w.id === save.data.weapon)); return; }
    if (this.killer) this.killer.dispose();
    this.killer = await Actor.create(save.data.skin, 2.15);
    this.killer.root.position.copy(this.killerPos);
    this.scene.add(this.killer.root);
    await this.killer.setWeapon(WEAPONS.find(w => w.id === save.data.weapon));
  }
  async enter() {
    if (!this.scene) await this.build();
    await this.setKiller();
    if (!save.data.list || save.data.list.every(j => j.done || j.failed)) this.newList();
    hud(false);
    audio.stopAllLoops();
    audio.playMusic('hub', 0.4);
    this.render();
  }
  newList() {
    save.data.list = makeList(this.game.world.houses, save.data.listNo++);
    save.write();
  }
  exit() { screen(''); }
  update(dt) {
    this.t += dt;
    const a = this.t * 0.12;
    // while the sack burns the camera moves in on the fire pit
    this.burnBlend = clamp(this.burnBlend + (this.burning ? dt : -dt) * 0.8, 0, 1);
    const k = this.burnBlend * this.burnBlend * (3 - 2 * this.burnBlend), P = this.pit;
    this.camera.position.set(Math.sin(a) * 1.6 + 1.2, 1.9 + Math.sin(this.t * 0.3) * 0.1, 4.2 + Math.cos(a) * 0.6)
      .lerp(new THREE.Vector3(P.x + 1.3 + Math.sin(this.t * 0.2) * 0.3, 3.4, P.z + 2.6), k);
    this.camera.lookAt(new THREE.Vector3(0.6, 1.25, -0.6).lerp(P.clone().setY(0.15), k));
    this.fire.update(dt, this.t);
    this.updatePyre(dt);
    for (const [i, l] of this.candles.entries()) l.intensity = 5 + Math.sin(this.t * (7 + i) + i) * 0.8 + Math.random() * 0.8;
    this.treeLight.color.setHSL((Math.floor(this.t * 1.5) % 3) / 3, 1, 0.5);
    if (this.killer) {
      const face = Math.atan2(this.pit.x - this.killerPos.x, this.pit.z - this.killerPos.z);
      this.killer.root.rotation.y = lerp(0.35 + Math.sin(this.t * 0.4) * 0.12, face, k);
      this.killer.animate(dt, 'idle', { weapon: true, menace: true });
    }
  }
  // ---- UI --------------------------------------------------------------------
  power() { return weaponDamage(WEAPONS.find(w => w.id === save.data.weapon), save.data.upgrades); }
  canHunt(j) {
    const r = TIERS[j.tier].req; if (!r) return true;
    if (r.tool) return save.has(r.tool);
    if (r.upgrade) return save.level(r.upgrade) >= r.level;
    if (r.power) return WEAPONS.some(w => save.data.weapons.includes(w.id) && weaponDamage(w, save.data.upgrades) >= r.power);
    return true;
  }
  render() {
    const d = save.data;
    const tabs = [['list', 'NAUGHTY LIST'], ['upgrades', 'UPGRADES'], ['armory', 'ARMORY'], ['tools', 'GEAR'], ['skins', 'SKINS'], ['vans', 'VANS'], ['touch', 'TOUCH'], ['hands', 'HANDS']];
    const lv = d.upgrades;
    const el = screen(`
      <div class="hub">
        <div class="hub-left">
          <div class="hub-stats">
            <div class="coal">${d.coal}</div>
            <div>Names crossed off: <b>${d.kills}</b></div>
            <div>Jobs done: ${d.jobs}</div>
            <div>Weapon: ${esc(WEAPONS.find(w => w.id === d.weapon).name)} (${this.power()} dmg)</div>
            <div class="lv-row">${UPGRADES.map(u => `<span title="${esc(u.name)}">${u.name.slice(0, 3).toUpperCase()} ${lv[u.id]}</span>`).join(' · ')}</div>
            <div class="wanted">WANTED <span class="stars">${starText()}</span>
              <div class="heat"><div style="width:${Math.round(toNext() * 100)}%"></div></div>
              <div class="what">${esc(describe())}</div></div>
            ${(d.sack || []).length ? `<div class="sack">The sack: ${d.sack.length}/${sackSize()} ${d.sack.length === 1 ? 'body' : 'bodies'}<button class="btn" id="burn">BURN THEM</button></div>` : ''}
          </div>
          <div>
            <div class="hub-tabs">${tabs.map(([k, n]) => `<button class="btn ${this.tab === k ? 'sel' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>
            <div style="margin-top:8px;color:#666;font-size:12px">Coal is earned for every name crossed off. It comes slowly. Spend it on upgrades, weapons and gear to reach harder targets.</div>
          </div>
        </div>
        <div class="hub-right panel" id="hub-right"></div>
      </div>`);
    const burnBtn = el.querySelector('#burn');
    if (burnBtn) burnBtn.onclick = () => this.burnSack();
    el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { audio.play('page_turn', { vol: 0.6 }); this.tab = b.dataset.tab; this.render(); });
    const R = el.querySelector('#hub-right');
    if (this.tab === 'list') this.renderList(R);
    if (this.tab === 'armory') this.renderShop(R, 'ARMORY', 'Tools of the trade. Every weapon has its base damage; your Damage upgrades multiply it.', WEAPONS, 'weapons', 'weapon', w => { const up = weaponDamage(w, lv); return `BASE DMG ${w.dmg}${up !== w.dmg ? ` <b style="color:#e55">(${up} with upgrades)</b>` : ''} · SPEED ${(1 / w.rate).toFixed(1)} · REACH ${w.reach}m · GORE ${'&#9679;'.repeat(Math.round((w.gore || 1) * 2))}${w.trait ? `<div class="trait">${esc(w.trait)}</div>` : ''}`; });
    if (this.tab === 'upgrades') this.renderUpgrades(R);
    if (this.tab === 'tools') this.renderTools(R);
    if (this.tab === 'skins') this.renderShop(R, 'SKINS', 'Wear a different face for the job.', SKINS, 'skins', 'skin', () => '');
    if (this.tab === 'vans') this.renderVans(R);
    if (this.tab === 'touch') this.game.touch.renderSettings(R);
    if (this.tab === 'hands') this.renderHands(R);
  }
  // The fire pit: every body in the sack is thrown on, burns black and falls apart into the ash. What is burned here
  // is never found by the police.
  sleep(ms) { return new Promise(r => setTimeout(r, this.skip ? 0 : ms)); }
  async burnSack() {
    const entries = [...(save.data.sack || [])];
    if (this.burning || !entries.length) return;
    this.burning = true; this.skip = false;
    const el = screen(`<div class="burn-hud"><div class="burn-title">THE FIRE PIT</div><div class="burn-name" id="burn-name">&nbsp;</div>
      <button class="btn" id="burn-skip">SKIP</button></div>`);
    el.querySelector('#burn-skip').onclick = () => { this.skip = true; };
    audio.play('light_match', { vol: 0.9 });
    audio.loop('fire', 'ambient_wind', 0.5, 0.45);
    this.fire.level = 0.55; this.fire.burst(this.pit.clone().setY(0.3), 90, 3);
    await this.sleep(1300);
    for (const [i, e] of entries.entries()) {
      if (this.skip) break;
      const name = el.querySelector('#burn-name'); if (name) name.textContent = entries.length > 1 ? `${e.name}  (${i + 1}/${entries.length})` : e.name;
      try { await this.throwOn(e); } catch (err) { console.warn('pyre', err); }
      this.fire.level = Math.min(1, 0.55 + this.pyre.filter(b => !b.gone).length * 0.15);
      await this.sleep(1500);
    }
    // until the last of them is ash
    for (let n = 0; n < 70 && this.pyre.some(b => !b.gone) && !this.skip; n++) await this.sleep(100);
    for (const b of this.pyre) if (!b.gone) this.crumble(b);
    this.pyre = [];
    const names = entries.map(e => e.name), n = burn();
    this.updateAsh();
    this.fire.level = 0.25; audio.stopLoop('fire');
    setTimeout(() => audio.play('eerie', { vol: 0.3, dur: 2.5 }), 200);
    const panel = screen(`<div class="center-panel panel"><h1>ASHES</h1>
      <div class="flavor">${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? ` and ${names.length - 4} more` : ''}. The chimney smoked all night. There is nothing left for the police to find.</div>
      <div class="row total"><span>Burned</span><span>${n}</span></div>
      <div class="btns"><button class="btn big" id="cont">BACK TO THE LAIR</button></div></div>`);
    panel.querySelector('#cont').onclick = () => { audio.play('select_1'); this.burning = false; this.render(); };
  }
  // one body from the sack, flung onto the coals: it lands limp, catches, chars and collapses
  async throwOn(e) {
    const model = e.model || randomPerson(e.cop ? 'police' : 'civ').model;
    const a = await Actor.create(model, e.height || 1.75);
    a.ownMats = [];
    a.model.traverse(o => {
      if (!o.isMesh) return;
      const own = (src) => { const m = src.clone(); m.onBeforeCompile = src.onBeforeCompile; m.customProgramCacheKey = src.customProgramCacheKey; m.userData.base = m.color?.clone(); a.ownMats.push(m); return m; };
      o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
    });
    a.animate(0.016, 'idle', {});
    // lying flat, dropped in over the middle of the pit
    a.root.rotation.y = Math.random() * Math.PI * 2; a.body.rotation.x = -Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1);
    a.root.updateMatrixWorld(true);
    a.root.position.add(this.pit.clone().setY(1.6).sub(a.boneWorld('Hips')));
    this.scene.add(a.root);
    let rag = null;
    try { rag = new Ragdoll(a, { floorY: 0.1 }); rag.push(new THREE.Vector3(rand(-0.3, 0.3), -1, rand(-0.3, 0.3)).normalize(), 2); } catch (err) { console.warn('pyre ragdoll', err); }
    const bones = ['Hips', 'Spine2', 'Head', 'LeftLeg', 'RightLeg', 'LeftForeArm', 'RightForeArm', 'LeftUpLeg', 'RightUpLeg'];
    const b = { actor: a, rag, t: 0, gone: false, src: () => a.boneWorld(pick(bones)) };
    this.pyre.push(b); this.fire.sources.push(b.src);
    audio.play('whoosh_1', { vol: 0.6, rate: 0.6 }); audio.play('growl', { vol: 0.3, rate: 0.75, dur: 0.8 });
    setTimeout(() => { if (b.gone) return; audio.play('clothing_thud', { vol: 0.8 }); audio.play('crunch_quick', { vol: 0.4, rate: 0.7 }); this.fire.burst(a.boneWorld('Hips'), 60, 2.6); }, 450);
  }
  updatePyre(dt) {
    for (const b of this.pyre) {
      if (b.gone) continue;
      b.t += dt;
      b.rag?.update(dt);
      // the skin blackens; embers glow through it, brightest halfway, then it goes dull before it falls in
      const k = clamp((b.t - 0.6) / 3.4, 0, 1), glow = Math.sin(k * Math.PI) * (0.75 + Math.random() * 0.25);
      for (const m of b.actor.ownMats) {
        if (m.userData.base) m.color.copy(m.userData.base).lerp(CHAR, k);
        if (m.emissive) m.emissive.setRGB(0.55 * glow, 0.14 * glow, 0.02 * glow);
      }
      if (Math.random() < dt * 4) audio.play('crunch_quick', { vol: 0.12, rate: rand(1.4, 2.2) });
      if (b.t > 5) this.crumble(b);
    }
  }
  crumble(b) {
    if (b.gone) return;
    b.gone = true;
    const p = b.actor.boneWorld('Hips');
    this.fire.burst(p, 90, 2.2);
    this.fire.sources = this.fire.sources.filter(s => s !== b.src);
    b.actor.dispose();
    audio.play('crunch', { vol: 0.5, rate: 0.6 });
  }
  async renderList(R) {
    const d = save.data;
    R.innerHTML = `<h2>THE NAUGHTY LIST</h2><div class="sub">Checked twice. Every name has to go.</div>
      <div class="freeroam"><button class="btn big" id="freeroam">FREE ROAM</button><span>Drive anywhere in Frostmill County and break into any house. HUNT a name below, or open the list on the road (L), and their house is marked: cross them off for their bounty. At a target's house the whole household pays too, and so do mutilations, a kill nobody saw and the calling card; no one walks the streets while you hunt. Police pay anywhere. Get back to the county line to collect. After every night the police go over what you left behind: bodies, witnesses, calls and arrests raise your WANTED level, and the police come harder. Press G next to a body to put it in the sack and burn it here; the van's victims never count.</span></div>
      <div class="list"><h3>~ LIST No. ${d.listNo - 1} ~</h3>${d.list.map((j, i) => this.entryHTML(j, i)).join('')}</div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center">
        <button class="btn" id="reroll">Check it twice (new list) · &#9670; 30</button>
        <button class="btn" id="reset" style="opacity:.5">Reset save</button>
      </div>`;
    R.querySelectorAll('[data-hunt]').forEach(b => b.onclick = () => { audio.play('pencil_scribble', { vol: 0.7 }); this.game.startJob(d.list[+b.dataset.hunt]); });
    R.querySelector('#freeroam').onclick = () => { audio.play('growl', { vol: 0.5 }); this.game.startFreeRoam(); };
    R.querySelector('#reroll').disabled = d.coal < 30;
    R.querySelector('#reroll').onclick = () => { if (d.coal < 30) return; d.coal -= 30; this.newList(); audio.play('page_turn'); this.render(); };
    R.querySelector('#reset').onclick = () => { if (confirm('Wipe all progress?')) { save.reset(); this.newList(); this.setKiller(); this.render(); } };
    for (const [i, j] of d.list.entries()) {
      portrait(j.model).then(url => { const img = R.querySelector(`#pt-${i}`); if (img) img.src = url; });
    }
  }
  // selected: the name you are hunting right now (the list opened during free roam)
  entryHTML(j, i, selected = false) {
    const extras = j.extras.length ? `Household: ${j.extras.length} more naughty ${j.extras.length > 1 ? 'souls' : 'soul'}` : 'Lives alone';
    const req = TIERS[j.tier].req; const can = this.canHunt(j);
    const right = j.done ? `<div class="stamp">CROSSED OFF</div>` : j.failed ? `<div class="stamp" style="color:#555;border-color:#555">GOT AWAY</div>`
      : `<div class="bounty">${j.bounty}</div>${!can ? `<div class="req">${esc(req.text)}</div>` : ''}<button class="btn ${selected ? 'sel' : ''}" data-hunt="${i}" ${can && !selected ? '' : 'disabled'}>${selected ? 'HUNTING' : 'HUNT'}</button>`;
    return `<div class="entry ${j.done ? 'done' : ''}">
      <img id="pt-${i}" alt="">
      <div><div class="nm">${esc(fullName(j))}</div>
        <div class="meta">${esc(j.label)} · Age ${j.age} · ${esc(j.address)}<br>${extras}${j.asleep ? ' · Usually asleep' : ''}<br><span class="danger">${'&#9760;'.repeat(j.tier)}</span> ${esc(TIERS[j.tier].label)}</div>
        <div class="sin">"${esc(j.sin)}"</div></div>
      <div class="right">${right}</div></div>`;
  }
  renderShop(R, title, sub, items, ownKey, eqKey, stats) {
    const d = save.data;
    R.innerHTML = `<h2>${title}</h2><div class="sub">${sub}</div>` + items.map(it => {
      const owned = d[ownKey].includes(it.id), eq = d[eqKey] === it.id;
      return `<div class="shop-item ${owned ? 'owned' : ''}"><div><div class="nm">${esc(it.name)}</div>${it.desc ? `<div class="desc">${esc(it.desc)}</div>` : ''}<div class="stats">${stats(it)}</div></div>
        <div class="act">${owned ? `<button class="btn ${eq ? 'sel' : ''}" data-eq="${it.id}">${eq ? 'EQUIPPED' : 'EQUIP'}</button>` : `<span class="price">${it.price}</span><button class="btn" data-buy="${it.id}" ${d.coal >= it.price ? '' : 'disabled'}>BUY</button>`}</div></div>`;
    }).join('');
    R.querySelectorAll('[data-buy]').forEach(b => b.onclick = async () => {
      const it = items.find(x => x.id === b.dataset.buy); if (d.coal < it.price) return;
      d.coal -= it.price; d[ownKey].push(it.id); d[eqKey] = it.id; save.write();
      audio.play('coins_gather_medium', { vol: 0.8 }); audio.play(ownKey === 'weapons' ? 'weapon_upgrade' : 'select_2', { vol: 0.8 });
      await this.setKiller(); this.render();
    });
    R.querySelectorAll('[data-eq]').forEach(b => b.onclick = async () => { d[eqKey] = b.dataset.eq; save.write(); audio.play(ownKey === 'weapons' ? 'weapon_equip' : 'select_1'); await this.setKiller(); this.render(); });
  }
  renderUpgrades(R) {
    const d = save.data, now = perks(d.upgrades);
    const effect = { health: `${now.maxHp} max HP · takes ${Math.round(now.armor * 100)}% damage`, stealth: `noise ${Math.round(now.noise * 100)}% · noticed ${Math.round(1 / now.notice * 100 - 100)}% slower · bells ${now.bells ? Math.round(now.bells * 100) + '%' : 'silent'}`,
      damage: `x${now.dmg.toFixed(2)} damage · ${esc(WEAPONS.find(w => w.id === d.weapon).name)} hits for ${this.power()}`, speed: `x${now.move.toFixed(2)} move speed · x${(1 / now.swing).toFixed(2)} swing speed` };
    R.innerHTML = `<h2>UPGRADES</h2><div class="sub">Four ways to become something worse. Every level costs more than the last.</div>` + UPGRADES.map(u => {
      const l = d.upgrades[u.id], max = l >= MAX_LEVEL, cost = UPGRADE_COST[l];
      return `<div class="shop-item ${max ? 'owned' : ''}"><div><div class="nm">${esc(u.name)} <span class="pips">${'&#9670;'.repeat(l)}<span style="opacity:.25">${'&#9670;'.repeat(MAX_LEVEL - l)}</span></span></div><div class="desc">${esc(u.desc)}</div><div class="stats">Now: ${effect[u.id]}</div></div>
        <div class="act">${max ? '<span class="price">MAX</span>' : `<span class="price">${cost}</span><button class="btn" data-up="${u.id}" ${d.coal >= cost ? '' : 'disabled'}>LEVEL ${l + 1}</button>`}</div></div>`;
    }).join('');
    R.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
      const id = b.dataset.up, l = d.upgrades[id], cost = UPGRADE_COST[l];
      if (l >= MAX_LEVEL || d.coal < cost) return;
      d.coal -= cost; d.upgrades[id] = l + 1; save.write();
      audio.play('coins_gather_medium', { vol: 0.8 }); audio.play('weapon_upgrade', { vol: 0.7 }); this.render();
    });
  }
  renderHands(R) {
    R.innerHTML = `<h2>KRAMPUS' HANDS</h2><div class="sub">His hands are yours.</div>
      <div class="hands-info">
        <p>A family's living room lies open below you like a dollhouse, the people in it no bigger than chess pieces next to Krampus' giant hands. The front camera of your iPad watches your hands, and his copy them, every finger.</p>
        <p>Move a hand over someone: a red ring shows who it would take. Make a fist or pinch to pick them up, wherever the hand is. Bring your hand closer to the camera to lower his into the room. Open to drop them, swing to throw, sweep an open hand through them to knock them over.</p>
        <p class="dim">Keep your hands where the camera can see them, with some light on them. No camera? The mouse or a finger on the screen works too: move over someone, hold to pick them up, scroll the mouse wheel to raise or lower the hand.</p>
      </div>
      <button class="btn big" id="hands-start">ENTER THE ROOM</button>`;
    R.querySelector('#hands-start').onclick = () => { audio.play('growl', { vol: 0.5 }); this.game.startHands(); };
  }
  renderVans(R) {
    this.renderShop(R, 'VANS', 'Something to haul the sack in. Armor is how many police rams it takes; repairs at the lair are free.', CARS, 'cars', 'car', c => `ARMOR ${c.armor} · SPEED x${(c.speed || 1).toFixed(2)}`);
  }
  renderTools(R) {
    const d = save.data;
    R.innerHTML = `<h2>GEAR</h2><div class="sub">Tricks of the trade. Some targets can't be reached without them.</div>` + TOOLS.map(t => {
      const owned = d.tools.includes(t.id); const locked = t.needs && !d.tools.includes(t.needs);
      return `<div class="shop-item ${owned ? 'owned' : ''}"><div><div class="nm">${esc(t.name)}</div><div class="desc">${esc(t.desc)}</div></div>
        <div class="act">${owned ? '' : `<span class="price">${t.price}</span><button class="btn" data-buy="${t.id}" ${d.coal >= t.price && !locked ? '' : 'disabled'}>BUY</button>`}</div></div>`;
    }).join('');
    R.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => {
      const t = TOOLS.find(x => x.id === b.dataset.buy); if (d.coal < t.price) return;
      d.coal -= t.price; d.tools.push(t.id); save.write(); audio.play('coins_gather_medium'); audio.play('keys_jingling', { vol: 0.6 }); this.render();
    });
  }
}
