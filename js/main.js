import { releaseCharacterCache } from './assets.js';
import { PSXRenderer } from './psx.js';
import { readVillage } from './village.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Hub } from './hub.js';
import { Drive } from './drive.js';
import { House } from './house.js';
import { TouchControls } from './touch.js';
import { $, screen, fade, hud, esc, clearLog, showError, log } from './ui.js';
import { WEAPONS } from './data.js';
import { fullName, makeFreeHouse } from './list.js';

class Game {
  constructor() {
    this.canvas = $('game');
    this.psx = new PSXRenderer(this.canvas);
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, nx: 0, ny: 0 };
    this.mode = null;
    let pointerType;
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        // Escape first closes whatever the mode has open (the leave question); otherwise it pauses
        if (e.code === 'Escape' && !this.paused && this.mode?.cancelModal?.()) return;
        if (this.canPause()) { this.togglePause(); return; }
      }
      if (this.paused) return;
      this.keys.add(e.code); this.mode?.onKey?.(e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    this.canvas.addEventListener('mousemove', (e) => { this.setMouse(e); if (!this.paused) this.mode?.onMove?.(e); });
    this.canvas.addEventListener('pointerdown', (e) => { pointerType = e.pointerType; });
    this.canvas.addEventListener('mousedown', (e) => {
      if (pointerType !== 'touch' && !this.paused) { this.setMouse(e); this.mode?.onDown?.(e); }
    });
    this.canvas.addEventListener('dblclick', (e) => {
      if (pointerType !== 'touch') { this.setMouse(e); this.mode?.onDouble?.(e); }
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => this.keys.clear());
    this.touch = new TouchControls(this);
    $('pause-btn').onclick = () => { if (this.canPause()) this.togglePause(); };
  }
  // ---- pause -------------------------------------------------------------------------
  canPause() { return (this.mode === this.drive || this.mode === this.house) && !!this.mode.ready && !$('hud').classList.contains('hidden') && !$('fade').classList.contains('on'); }
  togglePause(on = !this.paused) {
    this.paused = on;
    this.keys.clear();
    const box = $('pause');
    box.hidden = !on;
    if (on) audio.ctx?.suspend(); else audio.ctx?.resume();
    if (!on) return;
    const j = this.job, chased = j && (j.heat || j.policeCalled);
    const quit = j?.free ? (chased ? 'END THE NIGHT (counts as BUSTED)' : 'END THE NIGHT - back to the lair')
      : chased ? 'ABANDON THE JOB (counts as BUSTED)' : 'ABANDON THE JOB - back to the lair';
    box.innerHTML = `<div class="panel pause-panel"><h1>PAUSED</h1>
      <div class="sub">${esc(j?.free ? 'Free roam' : j?.def ? `${fullName(j.def)} · ${j.def.address}` : '')}</div>
      <div class="btns"><button class="btn big" id="p-resume">RESUME</button>
      <button class="btn" id="p-quit">${esc(quit)}</button></div>
      <div class="hint"><span class="key">ESC / P to resume</span></div></div>`;
    box.querySelector('#p-resume').onclick = () => { audio.play('select_1'); this.togglePause(false); };
    box.querySelector('#p-quit').onclick = () => {
      // walking away with the police already on the way is a bust; otherwise it ends the job like driving off
      this.togglePause(false);
      this.mode.done = true; if (this.mode === this.house) this.house.over = true;
      this.finishJob(!!chased);
    };
  }
  isKeyDown(code) { return this.keys.has(code) || this.touch.isHeld(code); }
  setMouse(e) { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.nx = e.clientX / innerWidth * 2 - 1; this.mouse.ny = -(e.clientY / innerHeight) * 2 + 1; }
  async boot() {
    save.load();
    const fill = $('load-fill'), txt = $('load-text');
    const prog = (f, t) => { fill.style.width = Math.round(f * 100) + '%'; if (t) txt.textContent = t; };
    prog(0.02, 'Reading the list...');
    const village = await readVillage();
    this.world = { village, houses: village.houses };
    if (save.data.list) for (const job of save.data.list) {
      job.house = Number.isInteger(job.house) ? ((job.house % village.houses.length) + village.houses.length) % village.houses.length : 0;
      job.address = village.houses[job.house].name;
    }
    save.write();
    prog(0.65, 'Waking Frostmill County...');
    this.hub = new Hub(this); this.drive = new Drive(this); this.house = new House(this);
    await this.hub.build();
    prog(1, '');
    $('loading').classList.add('hidden');
    this.titleScreen();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }
  titleScreen() {
    this.mode = this.hub; this.hub.killer || this.hub.setKiller();
    const el = screen(`<div class="title-screen">
      <h1>KRAMPUS</h1><h2>THE NAUGHTY LIST</h2>
      <p>He knows when you've been sleeping. He knows when you're awake.<br>Pick a name. Drive to their house. Cross them off.</p>
      <p class="blink" style="color:#ccc"><span class="mouse-start">[ CLICK TO BEGIN ]</span><span class="touch-start">[ TAP TO BEGIN ]</span></p>
      <p style="font-size:12px;color:#555">Contains graphic violence and gore.</p></div>`);
    el.firstElementChild.onclick = async () => {
      el.firstElementChild.onclick = null;
      el.querySelector('.blink').textContent = 'Sharpening the knives...';
      audio.init(); await audio.ctx.resume();
      await audio.loadAll();
      audio.play('growl', { vol: 0.7 });
      this.setMode(this.hub);
    };
  }
  async setMode(m, ...args) {
    if (this.mode && this.mode !== m) this.mode.exit?.();
    if (this.mode === this.house && this.mode !== m) await releaseCharacterCache(save.data.skin);
    this.mode = m;
    await m.enter(...args);
  }
  // ---- job flow ---------------------------------------------------------------
  // Scene changes (start a job, go into a house, come out) take a moment of loading behind the fade. A second tap
  // in that moment used to start the same change twice: two houses built on top of each other, two Krampuses,
  // and a crash a little later. Only one change runs at a time; repeats are ignored.
  async transition(fn) {
    if (this.switching) return;
    this.switching = true;
    try { await fn(); } finally { this.switching = false; }
  }
  // Free roam: the whole county, any house, no list. Only police kills pay; police come when someone gets a call out.
  startFreeRoam() { return this.transition(() => this._startFreeRoam()); }
  async _startFreeRoam() {
    this.job = { free: true, def: null, kills: [], escaped: [], outside: [], visited: [], spotted: false, overkill: 0, card: false, heat: false, killedTarget: false, policeCalled: false, entry: null, houses: 0 };
    await fade(true);
    screen('');
    await this.setMode(this.drive, 'free');
    await fade(false);
  }
  // free roam: who lives in the house you are breaking into is decided at the door
  prepareFreeHouse(index) {
    const j = this.job;
    j.def = makeFreeHouse(index, this.world.houses, (t) => this.hub.canHunt({ tier: t }));
    j.houseIndex = index; j.entry = null; j.exitEntry = null; j.jammed = false; j.lockNoise = false; j.outside = []; j.indoorCallT = 0;
  }
  startJob(job) { return this.transition(() => this._startJob(job)); }
  async _startJob(job) {
    this.job = { def: job, kills: [], escaped: [], outside: [], spotted: false, overkill: 0, card: false, heat: false, killedTarget: false, policeCalled: false, entry: null };
    await fade(true);
    screen('');
    await this.setMode(this.drive, 'to');
    await fade(false);
  }
  enterHouse(entry) { return this.transition(() => this._enterHouse(entry)); }
  async _enterHouse(entry) {
    this.job.entry = entry;
    await fade(true);
    // A house that fails to load (e.g. a dropped download) used to leave the screen black forever.
    // Clean up and try again; if it keeps failing, put Krampus back at the van instead.
    for (let attempt = 1; ; attempt++) {
      try { await this.setMode(this.house, this.job); break; }
      catch (e) {
        console.error('House failed to load', e);
        try { this.house.exit(); } catch (e2) { console.warn(e2); }
        this.mode = null;
        await releaseCharacterCache(save.data.skin).catch(() => {});
        if (attempt < 3) { await new Promise(r => setTimeout(r, 600 * attempt)); continue; }
        showError(e, 'The house failed to load.');
        await this.setMode(this.drive, 'to');
        const parked = this.job.parked;
        if (parked) { this.drive.car.pos.copy(parked.pos); this.drive.car.heading = parked.heading; this.drive.car.speed = 0; this.drive.car.sync(); }
        log('Something went wrong getting inside. Try the door again.', 'red');
        await fade(false);
        return;
      }
    }
    await fade(false);
    this.house.ready = true;
  }
  leaveHouse() { return this.transition(() => this._leaveHouse()); }
  async _leaveHouse() {
    await fade(true);
    if (this.job.free) { this.job.visited.push(this.job.houseIndex); this.job.houses++; }
    await this.setMode(this.drive, this.job.free ? 'free' : 'home', true);
    await fade(false);
    this.drive.ready = true;
  }
  async finishJob(busted = false) {
    const j = this.job, d = save.data, def = j.def;
    if (this.finishing) return;
    this.finishing = true;
    if (this.paused) this.togglePause(false);
    if (j.free) { await this.finishFreeRoam(busted); this.finishing = false; return; }
    await fade(true);
    this.mode.exit?.();
    if (this.mode === this.house || j.outside.length) await releaseCharacterCache(save.data.skin);
    this.mode = this.hub; await this.hub.enter();
    clearLog();
    const rows = [];
    let total = 0;
    if (j.killedTarget) { rows.push([`${fullName(def)} crossed off`, def.bounty]); total += def.bounty; }
    const extraKills = j.kills.filter(k => !k.target && !k.cop);
    if (extraKills.length) { const v = extraKills.length * Math.round(def.bounty * 0.3); rows.push([`Naughty household (${extraKills.length})`, v]); total += v; }
    const cops = j.kills.filter(k => k.cop).length;
    if (cops) { rows.push([`Pigs in blankets (${cops} police)`, cops * 35]); total += cops * 35; }
    if (j.killedTarget && !j.spotted) { const v = Math.round(def.bounty * 0.4); rows.push(['Silent Night (never seen)', v]); total += v; }
    if (j.overkill) { const v = Math.min(30, j.overkill * 2); rows.push([`Overkill (${j.overkill} mutilations)`, v]); total += v; }
    if (j.card) { rows.push(['Calling card (coal in the stocking)', 15]); total += 15; }
    if (j.escaped.length) { const v = -j.escaped.length * 20; rows.push([`Witnesses escaped (${j.escaped.length})`, v]); total += v; }
    if (save.has('sack') && total > 0) { const v = Math.round(total * 0.25); rows.push(['Bigger Sack', v]); total += v; }
    if (busted) { rows.length = 0; const loss = Math.round(d.coal * 0.2); rows.push(['BUSTED - bounty seized', 0], ['Bail', -loss]); total = -loss; }
    total = Math.max(-d.coal, total);
    d.coal += total; d.jobs++; d.kills += j.kills.length; d.copKills = (d.copKills || 0) + cops;
    if (j.killedTarget && !busted) { def.done = true; d.crossed.push(fullName(def)); } else if (!busted && !j.killedTarget) { def.failed = j.targetEscaped || false; }
    save.write();
    if (total > 0) audio.play('coins_gather_medium');
    const title = busted ? 'BUSTED' : j.killedTarget ? 'CROSSED OFF' : j.targetEscaped ? 'THEY GOT AWAY' : 'JOB ABANDONED';
    const flavor = busted ? 'The cops dragged you out of the van. You were back on the street by midnight, but it cost you.' :
      j.killedTarget ? pickFlavor(def) : 'The name stays on the list. For now.';
    const el = screen(`<div class="center-panel panel"><h1>${title}</h1><div class="flavor">${esc(flavor)}</div>
      ${rows.map(([a, b]) => `<div class="row"><span>${esc(a)}</span><span class="${b < 0 ? 'neg' : ''}">${b >= 0 ? '+' : ''}${b}</span></div>`).join('')}
      <div class="row total"><span>TOTAL</span><span>&#9670; ${total >= 0 ? '+' : ''}${total}</span></div>
      <div class="btns"><button class="btn big" id="cont">BACK TO THE LAIR</button></div></div>`);
    await fade(false);
    el.querySelector('#cont').onclick = () => { audio.play('select_1'); this.hub.render(); };
    this.finishing = false;
  }
  async finishFreeRoam(busted) {
    const j = this.job, d = save.data;
    await fade(true);
    this.mode.exit?.();
    await releaseCharacterCache(save.data.skin);
    this.mode = this.hub; await this.hub.enter();
    clearLog();
    const rows = [];
    let total = 0;
    // free roam is for fun: only killing police pays
    const civ = j.kills.filter(k => !k.cop), cops = j.kills.filter(k => k.cop);
    if (civ.length) rows.push([`Bodies left behind (${civ.length}) - nobody pays for these`, 0]);
    if (cops.length) { rows.push([`Pigs in blankets (${cops.length} police)`, cops.length * 35]); total += cops.length * 35; }
    if (save.has('sack') && total > 0) { const v = Math.round(total * 0.25); rows.push(['Bigger Sack', v]); total += v; }
    if (busted) { rows.length = 0; const loss = Math.round(d.coal * 0.2); rows.push(['BUSTED - everything you took is seized', 0], ['Bail', -loss]); total = -loss; }
    total = Math.max(-d.coal, total);
    d.coal += total; d.kills += j.kills.length; d.copKills = (d.copKills || 0) + cops.length;
    save.write();
    if (total > 0) audio.play('coins_gather_medium');
    const title = busted ? 'BUSTED' : 'THE NIGHT IS OVER';
    const flavor = busted ? 'They boxed in the van and dragged you out. Everything you took tonight is evidence now.'
      : `${j.houses} ${j.houses === 1 ? 'house' : 'houses'} visited, ${j.kills.length} ${j.kills.length === 1 ? 'name' : 'names'} nobody wrote down. Frostmill County will be talking about this one.`;
    const el = screen(`<div class="center-panel panel"><h1>${title}</h1><div class="flavor">${esc(flavor)}</div>
      ${rows.map(([a, b]) => `<div class="row"><span>${esc(a)}</span><span class="${b < 0 ? 'neg' : ''}">${b >= 0 ? '+' : ''}${b}</span></div>`).join('')}
      <div class="row total"><span>TOTAL</span><span>&#9670; ${total >= 0 ? '+' : ''}${total}</span></div>
      <div class="btns"><button class="btn big" id="cont">BACK TO THE LAIR</button></div></div>`);
    await fade(false);
    el.querySelector('#cont').onclick = () => { audio.play('select_1'); this.hub.render(); };
  }
  async killerDied() {
    const d = save.data; const loss = Math.round(d.coal * 0.25);
    d.coal -= loss; if (!this.job?.free) d.jobs++; d.kills += this.job?.kills.length || 0;
    const def = this.job?.free ? null : this.job?.def, dead = this.job?.killedTarget && def && !def.done;
    if (dead) { def.done = true; d.crossed.push(fullName(def)); }
    save.write();
    await new Promise(r => setTimeout(r, 1800));
    await fade(true);
    this.mode.exit?.();
    if (this.mode === this.house) await releaseCharacterCache(save.data.skin);
    this.mode = this.hub; await this.hub.enter();
    clearLog();
    const el = screen(`<div class="center-panel panel"><h1>YOU WERE PUT DOWN</h1><div class="flavor">Krampus doesn't stay dead. But it costs coal to crawl back out of the snow.${dead ? ` ${esc(def.first)} is still crossed off, but nobody pays a dead Krampus.` : ''}</div>
      <div class="row total"><span>Lost</span><span class="neg">&#9670; -${loss}</span></div>
      <div class="btns"><button class="btn big" id="cont">RISE AGAIN</button></div></div>`);
    await fade(false);
    el.querySelector('#cont').onclick = () => { audio.play('growl', { vol: 0.6 }); this.hub.render(); };
  }
  loop(t) {
    const dt = Math.min(0.05, (t - this.last) / 1000); this.last = t;
    this.touch.update();
    if (this.mode) {
      if (!this.paused) this.mode.update(dt * (this.timeScale || 1));
      if (this.mode.scene) this.psx.render(this.mode.scene, this.mode.camera);
    }
    requestAnimationFrame((t2) => this.loop(t2));
  }
}
function pickFlavor(def) {
  const n = def.first;
  const opts = [`${n} won't be making the list next year.`, `Another name scratched out in red. ${n} was very naughty.`, `The neighbours will find ${n} in the morning. Merry Christmas.`, `${n}'s stocking is full of coal. And ${n}.`];
  return opts[Math.floor(Math.random() * opts.length)];
}

addEventListener('error', (e) => showError(e.error || e.message));
addEventListener('unhandledrejection', (e) => showError(e.reason));

const game = new Game();
window.__game = game;
game.boot().catch(e => { console.error(e); document.getElementById('load-text').textContent = 'Error: ' + e.message; });

