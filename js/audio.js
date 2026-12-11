// Web Audio wrapper. All sounds are the downloaded CC0 files in assets/sfx and assets/music.
// Sound effects are decoded up front; music is streamed (see playMusic).
const SFX = [
  'bone_snap', 'crunch', 'crunch_quick', 'crunch_splat', 'crunch_splat_2', 'splat_double_quick', 'splat_quick', 'squelching_1', 'squelching_2', 'squelching_3', 'squelching_4', 'swipe', 'punch', 'kick',
  'man_0', 'man_1', 'man_2', 'man_3', 'man_4', 'man_5', 'man_6', 'man_7', 'man_8', 'man_9', 'man_10',
  'shot_muffled', 'sword_slice', 'sword_unsheath', 'weapon_equip', 'weapon_upgrade', 'harsh_thud', 'weapon_pick_up',
  'coins_gather_medium', 'coin_collect', 'jingle_bells_1', 'jingle_bells_2', 'keys_jingling', 'pencil_scribble', 'page_turn', 'map_open', 'map_close',
  'ambient_wind', 'clock_ticking', 'creaky_door_long', 'creaky_door_short', 'door_close', 'door_knock', 'door_open', 'lock_unlock', 'water_dripping',
  'foley_footstep_vinyl_1', 'foley_footstep_vinyl_2', 'foley_footstep_vinyl_3', 'foley_footstep_vinyl_4', 'foley_footstep_concrete_1', 'foley_footstep_concrete_2',
  'drill_whizz', 'razor_buzz', 'metal_clang', 'clothing_thud', 'cork_stabbed',
  'select_1', 'select_2', 'cancel', 'pop_1', 'synth_error', 'synth_warning', 'click_double_on',
  'whoosh_1', 'whoosh_2', 'ghost_long', 'light_match', 'growl', 'jumpscare1', 'jumpscare2', 'eerie',
];
const OGG = ['Car2_Engine_Loop', 'Car2_Engine_Start_Up', 'Car2_Engine_Turning_Off', 'Car_Acceleration', 'Car_Door_Close', 'Car_Door_Open', 'Car_Engine_Loop', 'Car_Engine_Start_Up', 'Car_Engine_Turning_Off', 'Car_Horn', 'Car_Parking_Brake', 'Car_Trunk_Open'];

class AudioSys {
  constructor() { this.buffers = new Map(); this.ctx = null; this.loops = new Map(); }
  init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
    this.mus = this.ctx.createGain(); this.mus.gain.value = 0.45; this.mus.connect(this.master);
  }
  async loadAll(onEach) {
    this.init();
    const jobs = [...SFX.map(n => [n, `assets/sfx/${n}.wav`]), ...OGG.map(n => [n, `assets/sfx/${n}.ogg`])];
    let done = 0;
    await Promise.all(jobs.map(async ([n, url]) => {
      try { const ab = await (await fetch(url)).arrayBuffer(); this.buffers.set(n, await this.ctx.decodeAudioData(ab)); } catch (e) { console.warn('sfx fail', n, e); }
      onEach && onEach(++done / jobs.length);
    }));
  }
  play(name, { vol = 1, rate = 1, offset = 0, dur, loop = false } = {}) {
    if (!this.ctx) return null;
    const b = this.buffers.get(name); if (!b) return null;
    const src = this.ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate; src.loop = loop;
    const g = this.ctx.createGain(); g.gain.value = vol; src.connect(g); g.connect(this.sfx);
    if (dur) { g.gain.setValueAtTime(vol, this.ctx.currentTime + dur * 0.7); g.gain.linearRampToValueAtTime(0, this.ctx.currentTime + dur); src.start(0, offset, dur + 0.05); }
    else src.start(0, offset);
    return { src, gain: g };
  }
  // named persistent loops (engine, wind...)
  loop(id, name, vol = 1, rate = 1) {
    let l = this.loops.get(id);
    if (!l) { l = this.play(name, { vol, rate, loop: true }); if (!l) return null; this.loops.set(id, l); }
    l.gain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.05);
    l.src.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.05);
    return l;
  }
  stopLoop(id) { const l = this.loops.get(id); if (l) { try { l.src.stop(); } catch (e) { } this.loops.delete(id); } }
  stopAllLoops() { for (const id of [...this.loops.keys()]) this.stopLoop(id); }
  // Music streams from one <audio> element instead of being decoded into memory. Decoded, the three loops took
  // about 80 MB of memory, and decoding the 14 MB house track happened right as you walked into a house, on top of
  // building the house: on phones that was enough to crash the page's graphics.
  initMusic() {
    if (this.el) return;
    const el = this.el = new Audio();
    el.loop = true; el.preload = 'auto';
    this.elGain = this.ctx.createGain(); this.elGain.gain.value = 0; this.elGain.connect(this.mus);
    try { this.ctx.createMediaElementSource(el).connect(this.elGain); this.routed = true; } catch (e) { this.routed = false; }
    // a browser that refused to start the music gets another try at the next tap or key
    const retry = () => { if (this.musicName && el.paused) el.play().catch(() => {}); };
    addEventListener('pointerdown', retry); addEventListener('keydown', retry);
  }
  musicVolume(v, tc) {
    if (!this.routed) { this.el.volume = Math.min(1, v); return; }
    const g = this.elGain.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setTargetAtTime(v, t, tc);
  }
  // Call it straight from a tap or click the first time: phones only let an <audio> element start inside one.
  playMusic(name, vol = 0.45) {
    if (!this.ctx || this.musicName === name) return;
    this.musicName = name;
    this.initMusic();
    const el = this.el;
    clearTimeout(this.musicT);
    const start = () => {
      if (this.musicName !== name) return;
      if (!name) { el.pause(); return; }
      el.src = `assets/music/${name}.mp3`;
      el.play().catch(() => {});
      this.musicVolume(0, 0.01); this.musicVolume(vol, 0.8);
    };
    if (el.paused || !el.src) start();
    else { this.musicVolume(0, 0.15); this.musicT = setTimeout(start, 450); }
  }
}
export const audio = new AudioSys();
