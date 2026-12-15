import { releaseCharacterCache } from './assets.js';
import { PSXRenderer } from './psx.js';
import { readVillage } from './village.js';
import { audio } from './audio.js';
import { save } from './save.js';
import { Hub } from './hub.js';
import { Drive } from './drive.js';
import { House } from './house.js';
import { Hands } from './hands.js';
import { TouchControls } from './touch.js';
import { $, screen, fade, hud, esc, clearLog, showError, log, gfxNotice } from './ui.js';
import { WEAPONS } from './data.js';
import { investigate, starText, describe } from './wanted.js';
import { fullName, makeFreeHouse, usePortraitRenderer, portrait } from './list.js';

const RELOAD_ADVICE = `<p>Your coal, upgrades and list are saved.</p>
  <p>If the screen stays black after reloading, the browser has switched off 3D graphics for this page. Close the
  browser completely (swipe it away in the app switcher) and open the game again.</p>
  <button class="btn big" onclick="location.reload()">RELOAD</button>`;

class Game {
  constructor() {
    this.canvas = $('game');
    try { this.psx = new PSXRenderer(this.canvas); }
    catch (e) {
      // no WebGL at all: usually the browser blocking it for this page after an earlier graphics crash
      gfxNotice(`<h1>NO 3D GRAPHICS</h1><p>The browser would not start 3D graphics for the game (${esc(e.message || e)}).</p>${RELOAD_ADVICE}`);
      throw e;
    }
    usePortraitRenderer(this.psx.renderer);
    // Phones drop a page's graphics when they run low on memory. three.js asks for them back; until they are back
    // the game holds still, and if they don't come back, say what to do instead of leaving a black screen.
    this.canvas.addEventListener('webglcontextlost', () => {
      console.warn('WebGL context lost');
      this.glLost = true; this.keys.clear();
      gfxNotice('<h1>THE GRAPHICS CRASHED</h1><p>The browser ran out of graphics memory. Bringing them back...</p>');
      clearTimeout(this.glT);
      this.glT = setTimeout(() => { if (this.glLost) gfxNotice(`<h1>THE GRAPHICS CRASHED</h1><p>The browser did not give the graphics back.</p>${RELOAD_ADVICE}`); }, 5000);
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      console.warn('WebGL context restored');
      this.glLost = false; clearTimeout(this.glT); gfxNotice(null);
      this.psx.resize();
    });
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, nx: 0, ny: 0 };
    this.mode = null;
    let pointerType;
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyL' && (this.paused ? this.pauseView === 'list' : this.canOpenList())) { this.togglePause(!this.paused, 'list'); return; }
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
    $('list-btn').onclick = () => { if (this.canOpenList()) this.togglePause(true, 'list'); };
  }
  // ---- pause -------------------------------------------------------------------------
  canPause() { return (this.mode === this.drive || this.mode === this.house) && !!this.mode.ready && !$('hud').classList.contains('hidden') && !$('fade').classList.contains('on'); }
  // free roam, outside: the naughty list can be opened to pick (or change) who you are hunting tonight
  canOpenList() { return this.canPause() && this.mode === this.drive && !!this.job?.free && !this.drive.choosing && !this.drive.done; }
  togglePause(on = !this.paused, view = 'menu') {
    const was = this.paused;
    this.paused = on;
    this.pauseView = on ? view : null;
    this.keys.clear();
    const box = $('pause');
    box.hidden = !on;
    if (on !== !!was) {
      if (on) audio.ctx?.suspend(); else audio.ctx?.resume();
      if (audio.el && !audio.routed) { if (on) audio.el.pause(); else audio.el.play().catch(() => {}); }
    }
    if (!on) return;
    if (view === 'list') { this.renderListView(box); return; }
    const j = this.job, chased = j && (j.heat || j.policeCalled);
    const quit = j?.free ? (chased ? 'END THE NIGHT (counts as BUSTED)' : 'END THE NIGHT - back to the lair')
      : chased ? 'ABANDON THE JOB (counts as BUSTED)' : 'ABANDON THE JOB - back to the lair';
    const target = j?.free && j.target && !j.target.done ? `Hunting ${fullName(j.target)} · ${j.target.address}` : j?.free ? 'Free roam' : '';
    box.innerHTML = `<div class="panel pause-panel"><h1>PAUSED</h1>
      <div class="sub">${esc(target || (j?.def ? `${fullName(j.def)} · ${j.def.address}` : ''))}</div>
      <div class="btns"><button class="btn big" id="p-resume">RESUME</button>
      ${this.canOpenList() ? '<button class="btn" id="p-list">THE NAUGHTY LIST</button>' : ''}
      <button class="btn" id="p-quit">${esc(quit)}</button></div>
      <div class="hint"><span class="key">ESC / P to resume</span></div></div>`;
    box.querySelector('#p-resume').onclick = () => { audio.play('select_1'); this.togglePause(false); };
    const list = box.querySelector('#p-list');
    if (list) list.onclick = () => { audio.play('page_turn', { vol: 0.6 }); this.togglePause(true, 'list'); };
    box.querySelector('#p-quit').onclick = () => {
      // walking away with the police already on the way is a bust; otherwise it ends the job like driving off
      this.togglePause(false);
      this.mode.done = true; if (this.mode === this.house) this.house.over = true;
      this.finishJob(!!chased);
    };
  }
  // The naughty list, opened during free roam. Picking a name marks their house; crossing them off pays their bounty.
  renderListView(box) {
    const j = this.job, list = save.data.list || [];
    const open = list.filter(e => !e.done && !e.failed);
    box.innerHTML = `<div class="panel pause-panel list-panel"><h1>THE NAUGHTY LIST</h1>
      <div class="sub">Pick a name and their house is marked on the map. Cross them off for the bounty, paid when the night is over.</div>
      <div class="list">${list.map((e, i) => this.hub.entryHTML(e, i, j.target === e)).join('')}</div>
      ${open.length ? '' : '<div class="sub">Every name on this list is done. A new list is waiting back at the lair.</div>'}
      <div class="btns"><button class="btn big" id="l-back">BACK TO THE ROAD</button>
      ${j.target ? '<button class="btn" id="l-none">NO TARGET - JUST ROAM</button>' : ''}</div>
      <div class="hint"><span class="key">L / ESC to close</span></div></div>`;
    box.querySelector('#l-back').onclick = () => { audio.play('select_1'); this.togglePause(false); };
    const none = box.querySelector('#l-none');
    if (none) none.onclick = () => { audio.play('cancel'); this.setTarget(null); this.togglePause(false); };
    box.querySelectorAll('[data-hunt]').forEach(b => b.onclick = () => {
      audio.play('pencil_scribble', { vol: 0.7 });
      this.setTarget(list[+b.dataset.hunt]); this.togglePause(false);
    });
    for (const [i, e] of list.entries()) portrait(e.model).then(url => { const img = box.querySelector(`#pt-${i}`); if (img && url) img.src = url; });
  }
  setTarget(entry) {
    const j = this.job;
    if (!j?.free || j.target === entry) return;
    this.dropTarget();
    j.target = entry || null;
    if (entry) log(`${fullName(entry)}. ${entry.address}. ${entry.sin}`, 'red');
    this.drive.targetChanged();
  }
  // a target who ran out of their house and was left behind gets away
  dropTarget() {
    const j = this.job, t = j?.target;
    if (t && !t.done && j.targetEscaped) { t.failed = true; save.write(); }
    if (j) { j.target = null; j.targetEscaped = false; }
  }
  // the hunted name is dead (inside or outside): crossed off for good, paid at the end of the night
  crossOff(entry) {
    const j = this.job, d = save.data;
    if (!entry || entry.done) return;
    entry.done = true; d.crossed.push(fullName(entry));
    j.crossed.push(entry);
    if (j.target === entry) { j.target = null; j.targetEscaped = false; }
    save.write();
    this.drive.targetChanged();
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
    this.hub = new Hub(this); this.drive = new Drive(this); this.house = new House(this); this.hands = new Hands(this);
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
      // start the music inside the tap itself: phones refuse to start it later otherwise
      audio.init(); audio.playMusic('hub', 0.4); await audio.ctx.resume();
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
  // The night out: the whole county, any house. Hunting a name from the naughty list (picked at the lair or from
  // the list on the road) pays its bounty, and the target's house pays as a job always did (see mission()); police pay
  // anywhere. Police come when someone gets a call out.
  startFreeRoam(target = null) { return this.transition(() => this._startFreeRoam(target)); }
  async _startFreeRoam(target) {
    this.job = { id: Date.now(), free: true, def: null, target, crossed: [], kills: [], escaped: [], outside: [], visited: [], spotted: false, overkill: 0, card: false, heat: false, killedTarget: false, policeCalled: false, entry: null, houses: 0, missions: {},
      calls: 0, anonCalls: 0, cards: 0 };
    await fade(true);
    screen('');
    await this.setMode(this.drive, 'free');
    await fade(false);
  }
  // free roam: who lives in the house you are breaking into is decided at the door, unless it is your target's
  prepareFreeHouse(index) {
    const j = this.job, t = j.target;
    j.targetHere = !!t && !t.done && t.house === index;
    j.def = j.targetHere ? t : makeFreeHouse(index, this.world.houses, (tier) => this.hub.canHunt({ tier }));
    j.houseIndex = index; j.entry = null; j.exitEntry = null; j.jammed = false; j.lockNoise = false; j.outside = []; j.indoorCallT = 0;
    j.killedTarget = false;
  }
  // A target's house pays the way every job used to: the rest of the household, mutilations, a silent kill, the
  // calling card (and escaped witnesses cost). One record per target; random houses pay for police only.
  mission(id) {
    const j = this.job; if (!j) return null;
    j.missions ||= {};
    if (id) return j.missions[id] || null;
    if (!j.targetHere || !j.def) return null;
    return j.missions[j.def.id] ||= { id: j.def.id, name: fullName(j.def), bounty: j.def.bounty, household: [], overkill: 0, seen: false, card: false, escaped: [], killed: false };
  }
  // a name picked from the list at the lair: the night starts with them as the target
  startJob(job) { return this.startFreeRoam(job); }
  // Krampus' hands (from the lair). The camera is asked for right away, inside the tap: iPadOS insists.
  startHands() {
    if (this.switching) return;
    this.hands.requestAccess();
    return this.transition(async () => { await fade(true); screen(''); await this.setMode(this.hands); await fade(false); });
  }
  leaveHands() { return this.transition(async () => { await fade(true); await this.setMode(this.hub); await fade(false); }); }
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
        await this.setMode(this.drive, this.job.free ? 'free' : 'to', !!this.job.free);
        const parked = this.job.parked;
        if (parked) { this.drive.car.pos.copy(parked.pos); this.drive.car.heading = parked.heading; this.drive.car.speed = 0; this.drive.car.sync(); }
        log('Something went wrong getting inside. Try the door again.', 'red');

        await fade(false);
        this.drive.ready = true;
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
  // End of the night: back over the county line, ended from the pause menu, or busted.
  async finishJob(busted = false) {
    const j = this.job, d = save.data;
    if (this.finishing) return;
    this.finishing = true;
    if (this.paused) this.togglePause(false);
    this.dropTarget();
    await fade(true);
    this.mode.exit?.();
    await releaseCharacterCache(save.data.skin);
    this.mode = this.hub; await this.hub.enter();
    clearLog();
    const rows = [];
    let total = 0;
    // names crossed off the list pay their bounty, their houses pay for the rest, every dead police officer pays
    for (const t of j.crossed) { rows.push([`${fullName(t)} crossed off`, t.bounty]); total += t.bounty; }
    const add = (label, v) => { rows.push([label, v]); total += v; };
    for (const m of Object.values(j.missions || {})) {
      const first = m.name.split(' ')[0];
      if (m.household.length) add(`${first}'s naughty household (${m.household.length})`, m.household.reduce((s, v) => s + v, 0));
      if (m.killed && !m.seen) add(`Silent Night - ${first} never saw you coming`, Math.round(m.bounty * 0.4));
      if (m.overkill) add(`Overkill at ${first}'s (${m.overkill} mutilations)`, Math.min(30, m.overkill * 2));
      if (m.card) add(`Calling card at ${first}'s (coal in the stocking)`, 15);
      if (m.escaped.length) add(`Witnesses escaped ${first}'s house (${m.escaped.length})`, -m.escaped.length * 20);
    }
    const others = j.kills.filter(k => !k.cop && !k.target && !k.mission), cops = j.kills.filter(k => k.cop);
    if (others.length) rows.push([`Bodies away from a target's house (${others.length}) - nobody pays for these`, 0]);
    if (cops.length) { rows.push([`Pigs in blankets (${cops.length} police)`, cops.length * 35]); total += cops.length * 35; }
    if (save.has('sack') && total > 0) { const v = Math.round(total * 0.25); rows.push(['Bigger Sack', v]); total += v; }
    if (busted) { rows.length = 0; const loss = Math.round(d.coal * 0.2); rows.push(['BUSTED - every bounty tonight is seized', 0], ['Bail', -loss]); total = -loss; }
    total = Math.max(-d.coal, total);
    d.coal += total; d.kills += j.kills.length; d.copKills = (d.copKills || 0) + cops.length;
    if (j.crossed.length) d.jobs += j.crossed.length;
    save.write();
    // the police go over everything Krampus left behind tonight, whether or not they caught him
    const report = investigate(j, { busted });
    if (total > 0) audio.play('coins_gather_medium');
    const title = busted ? 'BUSTED' : j.crossed.length ? 'CROSSED OFF' : 'THE NIGHT IS OVER';
    const flavor = busted ? 'They boxed in the van and dragged you out. Everything you earned tonight is evidence now.'
      : j.crossed.length ? pickFlavor(j.crossed[j.crossed.length - 1])
      : `${j.houses} ${j.houses === 1 ? 'house' : 'houses'} visited, ${j.kills.length} ${j.kills.length === 1 ? 'name' : 'names'} nobody wrote down. Frostmill County will be talking about this one.`;
    const el = screen(`<div class="center-panel panel"><h1>${title}</h1><div class="flavor">${esc(flavor)}</div>
      ${rows.map(([a, b]) => `<div class="row"><span>${esc(a)}</span><span class="${b < 0 ? 'neg' : ''}">${b >= 0 ? '+' : ''}${b}</span></div>`).join('')}
      <div class="row total"><span>TOTAL</span><span>&#9670; ${total >= 0 ? '+' : ''}${total}</span></div>
      ${reportHTML(report)}
      <div class="btns"><button class="btn big" id="cont">BACK TO THE LAIR</button></div></div>`);
    await fade(false);
    el.querySelector('#cont').onclick = () => { audio.play('select_1'); this.hub.render(); };
    this.finishing = false;
  }
  async killerDied() {
    const d = save.data, j = this.job; const loss = Math.round(d.coal * 0.25);
    d.coal -= loss; d.kills += j?.kills.length || 0;
    // shot down by the police, they get the sack too; killed by something else in a house, they only find the bodies
    const report = investigate(j, { downed: this.mode === this.drive || !!this.house.copsArrived });
    this.dropTarget();
    // names crossed off tonight stay crossed off; their bounties are lost with the body
    const dead = j?.crossed || [];
    save.write();
    await new Promise(r => setTimeout(r, 1800));
    await fade(true);
    this.mode.exit?.();
    await releaseCharacterCache(save.data.skin);
    this.mode = this.hub; await this.hub.enter();
    clearLog();
    const el = screen(`<div class="center-panel panel"><h1>YOU WERE PUT DOWN</h1><div class="flavor">Krampus doesn't stay dead. But it costs coal to crawl back out of the snow.${dead.length ? ` ${esc(dead.map(t => t.first).join(', '))} ${dead.length > 1 ? 'are' : 'is'} still crossed off, but nobody pays a dead Krampus.` : ''}</div>
      <div class="row total"><span>Lost</span><span class="neg">&#9670; -${loss}</span></div>
      ${reportHTML(report)}
      <div class="btns"><button class="btn big" id="cont">RISE AGAIN</button></div></div>`);
    await fade(false);
    el.querySelector('#cont').onclick = () => { audio.play('growl', { vol: 0.6 }); this.hub.render(); };
  }
  loop(t) {
    // the next frame is asked for first: one error in a frame used to stop the loop for good, freezing the
    // game on whatever was on screen (black, if it happened behind a fade)
    requestAnimationFrame((t2) => this.loop(t2));
    const dt = Math.min(0.05, (t - this.last) / 1000); this.last = t;
    try {
      this.touch.update();
      if (this.mode && !this.glLost) {
        if (!this.paused) this.mode.update(dt * (this.timeScale || 1));
        if (this.mode.scene) this.psx.render(this.mode.scene, this.mode.camera);
      }
    } catch (e) {
      // report each different error once instead of sixty times a second
      const msg = String(e?.message || e);
      if (msg !== this.lastFrameError) { this.lastFrameError = msg; console.error(e); showError(e); }
    }
  }
}
// What the police worked out after the night, and where that leaves the wanted level.
function reportHTML(r) {
  const up = r.to > r.from, down = r.to < r.from;
  return `<div class="report"><h3>POLICE REPORT</h3>
    ${r.rows.length ? r.rows.map(([a, h]) => `<div class="row"><span>${esc(a)}</span><span class="${h > 0 ? 'neg' : ''}">${h ? `${h > 0 ? '+' : ''}${h} heat` : '-'}</span></div>`).join('') : '<div class="row"><span>Nothing to go on.</span><span>-</span></div>'}
    <div class="row total"><span>WANTED</span><span class="stars">${starText(r.to)}</span></div>
    <div class="flavor">${up ? 'The heat is rising. ' : down ? 'They are losing interest. ' : ''}${esc(describe(r.to))}</div></div>`;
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

