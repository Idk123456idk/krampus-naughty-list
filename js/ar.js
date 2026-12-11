// Augmented reality, made for the iPad: the rear camera is the background, the tilt sensor keeps a floor (or a
// table top) in place while the iPad turns, and a household is set down on it. They stand still. Pinch them with
// your real hand in front of the camera (or press on them with a finger), lift them, swing them, throw them.
//
// Safari on iPad gives web pages no surface detection (no WebXR), so the surface is not found in the camera image:
// it is a level plane at an assumed distance below the camera (FLOOR: the iPad held at chest height, life size;
// TABLE: the iPad held over a table, the household in miniature). The sensor knows how the iPad is turned, not
// where it is, so walking around makes the household slide. Turning and tilting on the spot works.
import * as THREE from 'three';
import { Actor } from './actor.js';
import { Ragdoll } from './ragdoll.js';
import { Gore } from './fx.js';
import { audio } from './audio.js';
import { randomPerson, fullName } from './list.js';
import { releaseCharacterCache, pick, rand, clamp } from './assets.js';
import { save } from './save.js';
import { screen, hud, esc, log, clearLog } from './ui.js';

// Horizontal field of view of the iPad's rear (wide) camera along the video's long side, in degrees.
const CAMERA_FOV = 60;
// camH: the camera's height above the surface in the game world (people are life size there).
// On the TABLE the iPad is held about 45 cm over the table and the household is a fifth of life size: in game
// units that is the camera 2.25 m up. A fifth-size body falls in less time, so its physics runs faster (k).
const SURFACES = {
  floor: { label: 'FLOOR', camH: 1.35, k: 1, help: 'Point the iPad at the floor in front of you.' },
  table: { label: 'TABLE', camH: 2.25, k: 2.2, help: 'Hold the iPad about 45 cm over a table and point it at the table top.' },
};
// joints a hand can take hold of: ragdoll joint -> bone
const HOLDS = { Hd: 'Head', C: 'Spine2', H: 'Hips', LH: 'LeftHand', RH: 'RightHand', LF: 'LeftForeArm', RF: 'RightForeArm', LL: 'LeftLeg', RL: 'RightLeg', LT: 'LeftFoot', RT: 'RightFoot' };
const HOUSEHOLD = ['civ', 'civ', 'doc', 'civ', 'police'];
// hand landmarks (MediaPipe): wrist, thumb tip, index tip, middle finger base
const WRIST = 0, THUMB = 4, INDEX = 8, MIDDLE_BASE = 9;
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

const _ray = new THREE.Raycaster(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _ndc = new THREE.Vector2();
const _e = new THREE.Euler(), _qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), _qz = new THREE.Quaternion();
const _floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class AR {
  constructor(game) {
    this.game = game;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
    this.surface = 'floor';
    this.npcs = [];
    this.onOrient = (e) => { if (e.alpha != null) this.device = e; };
    this.onDown = (e) => this.pointerDown(e);
    this.onMove = (e) => this.pointerMove(e);
    this.onUp = (e) => this.pointerUp(e);
  }
  // Has to run straight from the tap that starts AR: iPadOS only asks for the camera and the tilt sensor then.
  requestAccess() {
    const sensor = typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission
      ? DeviceOrientationEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
    const camera = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      : Promise.reject(Error('This browser has no camera access.'));
    camera.catch(() => {});
    this.access = { sensor, camera };
  }
  build() {
    const s = this.scene = new THREE.Scene();
    s.add(new THREE.HemisphereLight(0xdde4ff, 0x302820, 1.6));
    const sun = new THREE.DirectionalLight(0xfff0dd, 1.6); sun.position.set(2, 6, 3); s.add(sun);
    this.gore = new Gore(s); this.gore.setSurfaces(null, 0);
    // where the household will stand: a ring on the surface in the middle of the picture
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.8, depthWrite: false }));
    this.reticle.position.y = 0.01; s.add(this.reticle);
    this.shadowGeo = new THREE.CircleGeometry(0.32, 20).rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false });
    this.video = document.createElement('video');
    this.video.setAttribute('playsinline', ''); this.video.muted = true; this.video.autoplay = true;
    this.videoTex = new THREE.VideoTexture(this.video);
    this.videoTex.colorSpace = THREE.SRGBColorSpace;
    this.videoTex.minFilter = this.videoTex.magFilter = THREE.LinearFilter;
  }

  async enter() {
    if (!this.scene) this.build();
    if (!this.access) this.requestAccess();
    this.ready = false; this.placed = false; this.hand = null; this.grab = null; this.device = null; this.orientQ = null;
    hud(false); clearLog();
    this.game.psx.setBaseHeight(480);   // the camera picture needs more than 240 lines
    this.ui();
    this.status('Starting the camera...');
    audio.stopAllLoops();
    audio.playMusic('house', 0.25);
    addEventListener('deviceorientation', this.onOrient);
    const c = this.game.canvas;
    c.addEventListener('pointerdown', this.onDown); addEventListener('pointermove', this.onMove); addEventListener('pointerup', this.onUp); addEventListener('pointercancel', this.onUp);
    c.style.touchAction = 'none';
    try {
      this.stream = await this.access.camera;
      this.video.srcObject = this.stream;
      await this.video.play();
      this.scene.background = this.videoTex;
    } catch (e) {
      console.warn('AR camera', e);
      this.status(`No camera: ${esc(e.message || e)}. Allow camera access for this site in the iPad's Settings (Safari) and try again.`, true);
      this.scene.background = new THREE.Color(0x101014);
    }
    if ((await this.access.sensor) !== 'granted') log('No tilt sensor: the surface will not follow the iPad when it turns.', 'grey');
    this.access = null;
    this.ready = true;
    if (this.stream) this.status(SURFACES[this.surface].help + ' Tap the screen (or pinch in front of the camera) to set the household down.');
    this.loadHands();
  }
  // Hand tracking: Google's MediaPipe hand landmarker, loaded the first time AR is opened.
  async loadHands() {
    if (this.hands || this.handsLoading) return;
    this.handsLoading = true;
    try {
      const { HandLandmarker, FilesetResolver } = await import('../lib/mediapipe/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(new URL('../lib/mediapipe/wasm', import.meta.url).href);
      const model = new URL('../assets/ar/hand_landmarker.task', import.meta.url).href;
      for (const delegate of ['GPU', 'CPU']) {
        try {
          this.hands = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: model, delegate }, runningMode: 'VIDEO', numHands: 1 });
          break;
        } catch (e) { console.warn('hand tracking', delegate, e); }
      }
      if (this.game.mode !== this) { this.hands?.close(); this.hands = null; }
      else if (this.hands) log('Hand tracking ready: pinch thumb and index finger to grab.', 'gold');
      else log('Hand tracking could not start. Use a finger on the screen instead.', 'grey');
    } catch (e) { console.warn('hand tracking', e); log('Hand tracking could not load. Use a finger on the screen instead.', 'grey'); }
    this.handsLoading = false;
  }

  exit() {
    this.ready = false;
    removeEventListener('deviceorientation', this.onOrient);
    const c = this.game.canvas;
    c.removeEventListener('pointerdown', this.onDown); removeEventListener('pointermove', this.onMove); removeEventListener('pointerup', this.onUp); removeEventListener('pointercancel', this.onUp);
    c.style.touchAction = '';
    for (const t of this.stream?.getTracks() || []) t.stop();
    this.stream = null; this.video.srcObject = null; this.scene.background = null;
    this.clearHousehold();
    // the hand tracker holds a lot of memory (and its own graphics context): let it go
    this.hands?.close(); this.hands = null;
    this.game.psx.setBaseHeight(240);
    this.hideOverlay();
    screen('');
    releaseCharacterCache(save.data.skin);
  }

  // ---- interface ---------------------------------------------------------------------
  ui() {
    const el = screen(`<div class="ar-ui">
      <canvas id="ar-hand"></canvas>
      <div class="ar-top"><span id="ar-status"></span></div>
      <div class="ar-bar">
        <button class="btn" id="ar-back">BACK TO THE LAIR</button>
        <span class="ar-pick">${Object.entries(SURFACES).map(([k, s]) => `<button class="btn ${k === this.surface ? 'sel' : ''}" data-surface="${k}">${s.label}</button>`).join('')}</span>
        <button class="btn" id="ar-new">NEW HOUSEHOLD</button>
      </div></div>`);
    el.querySelector('#ar-back').onclick = () => { audio.play('select_1'); this.game.leaveAR(); };
    el.querySelector('#ar-new').onclick = () => { audio.play('page_turn'); this.clearHousehold(); this.placed = false; this.status('Tap the screen (or pinch) to set a new household down.'); };
    el.querySelectorAll('[data-surface]').forEach(b => b.onclick = () => {
      audio.play('select_1');
      this.surface = b.dataset.surface;
      el.querySelectorAll('[data-surface]').forEach(x => x.classList.toggle('sel', x === b));
      this.clearHousehold(); this.placed = false;
      this.status(SURFACES[this.surface].help + ' Then tap (or pinch) to set the household down.');
    });
    this.overlay = el.querySelector('#ar-hand');
  }
  status(html, error = false) { const s = document.getElementById('ar-status'); if (s) { s.innerHTML = html; s.classList.toggle('neg', error); } }
  hideOverlay() { const c = this.overlay; if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height); }
  onKey(e) { if (e.code === 'Escape') this.game.leaveAR(); }

  // ---- the household -----------------------------------------------------------------
  async placeHousehold(at) {
    if (this.placing) return;
    this.placing = true; this.placed = true;
    this.status('Setting them down...');
    const toCam = _v.set(this.camera.position.x - at.x, 0, this.camera.position.z - at.z).normalize();
    const side = new THREE.Vector3(toCam.z, 0, -toCam.x);
    const n = HOUSEHOLD.length;
    try {
      for (let i = 0; i < n; i++) {
        const p = randomPerson(HOUSEHOLD[i]);
        const height = rand(1.62, 1.85);
        const actor = await Actor.create(p.model, height);
        if (this.game.mode !== this || !this.placed) { actor.dispose(); return; }
        // a loose arc facing the camera
        const off = (i - (n - 1) / 2) * 0.85;
        const pos = at.clone().addScaledVector(side, off).addScaledVector(toCam, -Math.abs(off) * 0.35 + rand(-0.15, 0.15));
        actor.root.position.copy(pos);
        actor.root.rotation.y = Math.atan2(toCam.x, toCam.z) + rand(-0.3, 0.3);
        actor.animate(0, 'idle');
        const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat); shadow.position.set(pos.x, 0.004, pos.z);
        this.scene.add(actor.root, shadow);
        this.npcs.push({ p, actor, height, shadow, ragdoll: null, t: rand(0, 3), key: 'ar' + i });
      }
      audio.play('jingle_bells_2', { vol: 0.5 });
      this.status(`${this.npcs.map(n => esc(n.p.first)).join(', ')}. ${this.hands ? 'Pinch' : 'Press'} one to pick them up. Let go to drop, or flick to throw.`);
    } finally { this.placing = false; }
  }
  clearHousehold() {
    this.endGrab();
    for (const n of this.npcs) { n.actor.dispose(); this.scene.remove(n.shadow); }
    this.npcs = [];
    this.gore?.clear();
  }

  // ---- grabbing (hand or finger: both give a point on the screen) ----------------------
  rayFrom(x, y) {
    _ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
    _ray.setFromCamera(_ndc, this.camera);
    return _ray.ray;
  }
  // x, y: screen point; scale: the hand's size on screen (null for a finger)
  startGrab(x, y, scale) {
    if (!this.ready) return;
    const ray = this.rayFrom(x, y);
    if (!this.placed) {
      if (ray.intersectPlane(_floor, _v)) this.placeHousehold(_v.clone());
      return;
    }
    // the nearest joint close to the line of sight (an angle, so far and near people are as easy to pick)
    let best = null, bestA = 0.09;
    for (const n of this.npcs) for (const [key, bone] of Object.entries(HOLDS)) {
      const p = n.ragdoll ? n.ragdoll.p[key].pos : n.actor.boneWorld(bone, _w);
      const along = _v.subVectors(p, ray.origin).dot(ray.direction);
      if (along <= 0.1) continue;
      const a = ray.distanceToPoint(p) / along;
      if (a < bestA) { bestA = a; best = { n, key, dist: along }; }
    }
    if (!best) return;
    const n = best.n;
    if (!n.ragdoll) {
      try {
        n.ragdoll = new Ragdoll(n.actor, { floorY: 0, onImpact: (p, nrm, speed) => this.impact(n, p, nrm, speed) });
      } catch (e) { console.warn('ragdoll', e); return; }
    }
    const target = ray.at(best.dist, new THREE.Vector3());
    n.ragdoll.pin(best.key, target);
    this.grab = { n, key: best.key, dist: best.dist, scale0: scale, target, last: target.clone(), vel: new THREE.Vector3(), t: performance.now() };
    audio.play(pick(['man_1', 'man_3', 'man_5', 'man_7', 'man_9']), { vol: 0.8, rate: n.p.gender === 'f' ? rand(1.25, 1.4) : rand(0.95, 1.1) });
    audio.play('whoosh_1', { vol: 0.4 });
    log(`${fullName(n.p)} is in your hand.`, 'red');
  }
  moveGrab(x, y, scale, dt) {
    const g = this.grab; if (!g) return;
    // a hand that comes closer to the camera looks bigger: bring the body closer by as much
    const dist = scale && g.scale0 ? clamp(g.dist * g.scale0 / scale, g.dist * 0.4, g.dist * 2.5) : g.dist;
    this.rayFrom(x, y).at(dist, g.target);
    if (g.target.y < 0.05) g.target.y = 0.05;
    if (dt > 0) g.vel.lerp(_v.subVectors(g.target, g.last).divideScalar(dt), 0.5);
    g.last.copy(g.target);
    g.n.ragdoll.movePin(g.target);
  }
  endGrab() {
    const g = this.grab; if (!g) return;
    this.grab = null;
    // the body's physics runs k times faster than the clock: hand speed in its own time is slower by k
    const k = SURFACES[this.surface].k, vel = g.vel.clone().divideScalar(k);
    if (vel.length() > 12) vel.setLength(12);
    g.n.ragdoll.unpin(vel);
    if (vel.length() > 3) audio.play('whoosh_2', { vol: 0.6 });
  }
  impact(n, p, nrm, speed) {
    if (speed < 2.2) { if (speed > 1.2) audio.play('clothing_thud', { vol: 0.35 }); return; }
    audio.play(speed > 6 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(1, 0.3 + speed * 0.08), rate: rand(0.8, 1.1) });
    const dir = new THREE.Vector3(rand(-1, 1), 0.6, rand(-1, 1));
    this.gore.blood.burst(p, Math.min(120, speed * 9), 1 + speed * 0.18, dir, 0);
    this.gore.decals.splat(p.clone().setY(0.002), nrm, Math.min(0.6, 0.12 + speed * 0.05), null);
    if (speed > 7) {
      audio.play(pick(['crunch_splat', 'bone_snap', 'crunch_splat_2']), { vol: 0.9 });
      this.gore.gibBurst(p, dir, Math.round(speed * 0.6), 1.5 + speed * 0.12);
      this.gore.decals.pool(p.clone().setY(0), rand(0.4, 0.7), 6);
    }
  }

  // ---- pointer (a finger on the screen, or the mouse) ------------------------------------
  pointerDown(e) {
    if (this.grab || !this.ready) return;
    this.pointer = e.pointerId;
    this.startGrab(e.clientX, e.clientY, null);
    this.lastMove = performance.now();
  }
  pointerMove(e) {
    if (e.pointerId !== this.pointer || !this.grab || this.grab.byHand) return;
    const now = performance.now();
    this.moveGrab(e.clientX, e.clientY, null, (now - this.lastMove) / 1000); this.lastMove = now;
  }
  pointerUp(e) {
    if (e.pointerId !== this.pointer) return;
    this.pointer = null;
    if (this.grab && !this.grab.byHand) this.endGrab();
  }

  // ---- the hand -----------------------------------------------------------------------
  // The video fills the screen like CSS "cover": part of it is cut off on two sides. view() says which part.
  view() {
    const v = this.video, vw = v.videoWidth || 16, vh = v.videoHeight || 9;
    const va = vw / vh, sa = innerWidth / innerHeight;
    const rx = va > sa ? sa / va : 1, ry = va > sa ? 1 : va / sa;
    return { vw, vh, rx, ry, ox: (1 - rx) / 2, oy: (1 - ry) / 2 };
  }
  trackHand(dt) {
    const v = this.video;
    if (!this.hands || v.readyState < 2 || v.currentTime === this.videoT) return;
    this.videoT = v.currentTime;
    let res;
    try { res = this.hands.detectForVideo(v, performance.now()); } catch (e) { console.warn('hand tracking', e); return; }
    const lm = res?.landmarks?.[0];
    const vw = this.view();
    // video (0..1) -> screen pixels
    const pts = lm ? lm.map(p => ({ x: (p.x - vw.ox) / vw.rx * innerWidth, y: (p.y - vw.oy) / vw.ry * innerHeight })) : null;
    this.hand = pts;
    if (!pts) {
      // lost the hand for a moment: hold on briefly, then drop what it held
      if (this.grab?.byHand && performance.now() - this.grab.seen > 300) this.endGrab();
      if (!this.grab) this.pinched = false;
      return;
    }
    const size = Math.hypot(pts[MIDDLE_BASE].x - pts[WRIST].x, pts[MIDDLE_BASE].y - pts[WRIST].y) || 1;
    const gap = Math.hypot(pts[THUMB].x - pts[INDEX].x, pts[THUMB].y - pts[INDEX].y) / size;
    const px = (pts[THUMB].x + pts[INDEX].x) / 2, py = (pts[THUMB].y + pts[INDEX].y) / 2;
    this.pinchAt = this.pinchAt ? { x: this.pinchAt.x + (px - this.pinchAt.x) * 0.6, y: this.pinchAt.y + (py - this.pinchAt.y) * 0.6 } : { x: px, y: py };
    // pinch with a little slack either way, so it doesn't flicker on the edge
    const was = this.pinched;
    this.pinched = was ? gap < 0.55 : gap < 0.35;
    if (this.pinched && !was && !this.grab) {
      this.startGrab(this.pinchAt.x, this.pinchAt.y, size);
      if (this.grab) this.grab.byHand = true;
    } else if (this.grab?.byHand) {
      if (!this.pinched) this.endGrab();
      else this.moveGrab(this.pinchAt.x, this.pinchAt.y, size, dt);
    }
    if (this.grab?.byHand) this.grab.seen = performance.now();
  }
  drawHand() {
    const c = this.overlay; if (!c) return;
    if (c.width !== innerWidth || c.height !== innerHeight) { c.width = innerWidth; c.height = innerHeight; }
    const x = c.getContext('2d');
    x.clearRect(0, 0, c.width, c.height);
    const h = this.hand; if (!h) return;
    x.strokeStyle = 'rgba(255,60,60,0.55)'; x.lineWidth = 2;
    x.beginPath(); for (const [a, b] of BONES) { x.moveTo(h[a].x, h[a].y); x.lineTo(h[b].x, h[b].y); } x.stroke();
    if (this.pinchAt) {
      x.strokeStyle = this.grab?.byHand ? '#ff2020' : this.pinched ? '#ffb020' : 'rgba(255,255,255,0.8)'; x.lineWidth = 3;
      x.beginPath(); x.arc(this.pinchAt.x, this.pinchAt.y, this.grab?.byHand ? 10 : 16, 0, Math.PI * 2); x.stroke();
    }
  }

  // ---- every frame -------------------------------------------------------------------
  update(dt) {
    if (!this.scene) return;
    const S = SURFACES[this.surface], cam = this.camera;
    // where the camera looks: from the tilt sensor, or straight ahead and down without one
    cam.position.set(0, S.camH, 0);
    if (this.device) {
      const d = this.device, rad = THREE.MathUtils.DEG2RAD;
      const orient = (window.screen.orientation?.angle ?? window.orientation ?? 0) * rad;
      _e.set(d.beta * rad, d.alpha * rad, -d.gamma * rad, 'YXZ');
      const q = new THREE.Quaternion().setFromEuler(_e).multiply(_qx).multiply(_qz.setFromAxisAngle(_w.set(0, 0, 1), -orient));
      this.orientQ = this.orientQ ? this.orientQ.slerp(q, 0.5) : q;
      cam.quaternion.copy(this.orientQ);
    } else cam.rotation.set(-0.42, 0, 0, 'YXZ');
    // the picture: cover the screen, and match the virtual camera's view to the real one
    const vw = this.view(), t = this.videoTex;
    t.repeat.set(vw.rx, vw.ry); t.offset.set(vw.ox, vw.oy);
    const half = Math.tan(CAMERA_FOV / 2 * THREE.MathUtils.DEG2RAD);
    const vHalf = vw.vw >= vw.vh ? half * vw.vh / vw.vw : half;   // vertical half-angle of the whole video
    const fov = 2 * Math.atan(vHalf * vw.ry) * THREE.MathUtils.RAD2DEG;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
    if (!this.ready) return;
    this.trackHand(dt);
    this.drawHand();
    // the ring shows where the household will go
    this.reticle.visible = !this.placed;
    if (!this.placed) {
      const ray = this.rayFrom(innerWidth / 2, innerHeight / 2);
      const hit = ray.intersectPlane(_floor, _v);
      this.reticle.visible = !!hit && hit.distanceTo(cam.position) < 12;
      if (hit) this.reticle.position.set(hit.x, 0.01, hit.z);
      this.reticle.material.opacity = 0.55 + Math.sin(performance.now() / 180) * 0.3;
    }
    // they stand where they were put; the ones not being held flinch while someone is in Krampus' hand
    const sim = dt * S.k;
    for (const n of this.npcs) {
      n.t += dt;
      if (n.ragdoll) n.ragdoll.update(sim);
      else n.actor.animate(dt, this.grab ? 'cower' : 'idle', { t: n.t });
      const h = n.ragdoll ? n.ragdoll.hips : n.actor.root.position;
      n.shadow.position.set(h.x, 0.004, h.z);
      n.shadow.scale.setScalar(clamp(1 - h.y * 0.25, 0.4, 1.2));
    }
    this.gore.update(sim);
  }
}
