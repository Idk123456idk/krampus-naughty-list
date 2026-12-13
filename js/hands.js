// Krampus' hands are your hands. A family's living room lies open below you like a dollhouse, the household
// standing in it no bigger than chess pieces next to two giant Krampus hands. The front camera of the iPad (or a
// webcam) watches your own hands and the giant ones copy them, every finger.
//
// Where your hand is in the picture is where his hand is on the screen. Bring your hand closer to the camera to
// lower his into the room, further away to lift it. Close your hand (or pinch) over someone to pick them up: the
// one under the hand is marked with a red ring and jumps into the palm, however high the hand is. Open the hand
// to drop them, swing it to throw them, sweep an open hand through them to knock them over.
import * as THREE from 'three';
import { Actor } from './actor.js';
import { Ragdoll } from './ragdoll.js';
import { Gore } from './fx.js';
import { furnishHouse } from './interior.js';
import { House } from './house.js';
import { CLIP } from './psx.js';
import { audio } from './audio.js';
import { randomPerson, fullName } from './list.js';
import { releaseCharacterCache, freeGPU, pick, rand, clamp } from './assets.js';
import { save } from './save.js';
import { screen, hud, esc, log, clearLog } from './ui.js';

const KRAMPUS = 'Character_Monster_04';
const HAND_LENGTH = 3.0;   // wrist to middle finger tip (m): people are 1.6-1.85 m, so next to it they are chess pieces
const SIM = 1.7;           // their world runs this much faster, so they fall and tumble like small things do
const LOW = 0.45, HIGH = 3.0;   // how high above the floor the palm can be (m)
const PICK = 0.17;         // how close (on screen, in half screen heights) someone must be to the hand to be picked up
const HOUSEHOLD = ['civ', 'civ', 'doc', 'civ', 'police', 'civ'];
// joints a hand can take hold of: ragdoll joint -> bone
const HOLDS = { Hd: 'Head', N: 'Neck', C: 'Spine2', H: 'Hips', LH: 'LeftHand', RH: 'RightHand', LF: 'LeftForeArm', RF: 'RightForeArm', LL: 'LeftLeg', RL: 'RightLeg', LT: 'LeftFoot', RT: 'RightFoot' };
// hand landmarks: 0 wrist, then four per finger from the base out (thumb 1-4, index 5-8, middle 9-12, ring 13-16,
// pinky 17-20). The Krampus rig has the same joints: Thumb1-4, Index1-4, Middle1-4, Ring1-4, Pinky1-4.
const FINGERS = [['Thumb', 1], ['Index', 5], ['Middle', 9], ['Ring', 13], ['Pinky', 17]];
const TIPS = [8, 12, 16, 20];
const LINES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
const PALM = [[0, 5], [0, 9], [0, 17], [5, 17]];   // pairs on the flat of the hand, measured for its distance

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _v = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _s = new THREE.Vector3();
const _ndc = new THREE.Vector2(), _ray = new THREE.Raycaster(), _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

// An orthonormal frame from a hand's forward (wrist to middle knuckle) and side (pinky knuckle to index knuckle).
function handFrame(fwd, side, out) {
  const y = _c.copy(fwd).normalize();
  const x = _d.copy(side).addScaledVector(y, -side.dot(y)).normalize();
  const z = _v.crossVectors(x, y);
  return out.setFromRotationMatrix(_m.makeBasis(x, y, z));
}

// A made-up hand for the mouse or a finger on the screen: palm down, fingers ahead, curled 0 (open) .. 1 (fist).
// Points with x right, y up, -z ahead, metres from the wrist. s: 1 right hand, -1 left.
export function synthHand(curl, s, out) {
  out[0].set(0, 0, 0);
  const p = _a.set(-0.025 * s, -0.012, -0.025), d = _b.set(-0.55 * s, -0.25, -0.8).normalize(), into = _c.set(0.6 * s, -0.5, -0.4).normalize();
  out[1].copy(p);
  for (const [j, len] of [0.035, 0.03, 0.026].entries()) { d.lerp(into, curl * 0.45).normalize(); out[2 + j].copy(p.addScaledVector(d, len)); }
  const bases = [[5, -0.025, -0.09, [0.04, 0.025, 0.022]], [9, 0, -0.095, [0.045, 0.028, 0.024]], [13, 0.022, -0.088, [0.042, 0.026, 0.022]], [17, 0.042, -0.078, [0.032, 0.02, 0.02]]];
  for (const [b, x, z, lens] of bases) {
    out[b].set(x * s, 0, z); p.copy(out[b]);
    let ang = 0.1;
    for (let j = 0; j < 3; j++) { ang += curl * [1.5, 1.7, 1.0][j]; out[b + 1 + j].copy(p.add(_d.set(0, -Math.sin(ang), -Math.cos(ang)).multiplyScalar(lens[j]))); }
  }
  return out;
}

// The "one euro" filter: smooths jitter hard while the hand is still, and hardly at all while it moves fast, so
// it neither shakes nor lags.
class OneEuro {
  constructor(minCutoff, beta) { this.min = minCutoff; this.beta = beta; this.t = null; }
  static alpha(cutoff, dt) { return 1 / (1 + 1 / (2 * Math.PI * cutoff * dt)); }
  reset() { this.t = null; }
  filter(x, t) {
    if (this.t === null) { this.t = t; this.x = x; this.dx = 0; return x; }
    const dt = Math.max(1e-3, t - this.t); this.t = t;
    this.dx += OneEuro.alpha(1, dt) * ((x - this.x) / dt - this.dx);
    this.x += OneEuro.alpha(this.min + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    return this.x;
  }
}

function newHand(side) {
  const pts = () => Array.from({ length: 21 }, () => new THREE.Vector3());
  return { side, sign: side === 'R' ? 1 : -1, bone: side === 'R' ? 'Right' : 'Left', active: false, on: false, src: null, seen: -1, sx: 0.5,
    w: pts(), raw: pts(), goal: new THREE.Vector3(), target: new THREE.Vector3(), fresh: true, height: 1.6,
    fx: new OneEuro(1.6, 1.2), fy: new OneEuro(1.6, 1.2), fu: new OneEuro(0.9, 0.6),
    fist: false, pinch: false, closed: false, open: 0, grab: null, cand: null, grip: new THREE.Vector3(), lastGrip: new THREE.Vector3(), vel: new THREE.Vector3(), img: null, slapT: 0 };
}

export class Hands {
  constructor(game) {
    this.game = game;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 80);
    this.npcs = [];
    this.token = 0;
    this.handDown = (e) => this.pointerDown(e);
    this.handMove = (e) => this.pointerMove(e);
    this.handUp = (e) => this.pointerUp(e);
    this.handWheel = (e) => { this.mouseHeight = clamp(this.mouseHeight + e.deltaY * 0.004, LOW, HIGH); e.preventDefault(); };
  }
  // Has to run straight from the tap that opens this mode: iPadOS only asks for the camera then.
  requestAccess() {
    const camera = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } })
      : Promise.reject(Error('This browser has no camera access.'));
    camera.catch(() => {});
    this.access = camera;
  }

  async enter() {
    const token = ++this.token, live = () => this.game.mode === this && this.token === token;
    this.ready = false;
    if (!this.access) this.requestAccess();
    hud(false); clearLog();
    this.ui();
    this.status('Building the room...');
    audio.stopAllLoops();
    audio.playMusic('house', 0.25);
    this.hand = { R: newHand('R'), L: newHand('L') };
    this.pointer = null; this.mouseHeight = 1.8; this.near = null;
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x07060a);
    s.add(new THREE.HemisphereLight(0xb0b8e0, 0x3a2418, 0.9));
    const sun = new THREE.DirectionalLight(0xffe2c0, 0.9); sun.position.set(3, 10, 5); s.add(sun);
    // light from behind the viewer, so the backs of the hands (dark fur) show their fingers
    this.fill = new THREE.DirectionalLight(0xffd8b8, 1.6); s.add(this.fill, this.fill.target);
    this.gore = new Gore(s);
    const room = await furnishHouse({ name: 'the living room ' + ((this.visits = (this.visits || 0) + 1) % 7) });
    if (!live()) { freeGPU(room.root); return; }
    this.room = room; this.floorY = room.floor;
    s.add(room.root);
    room.root.updateMatrixWorld(true);
    this.gore.setSurfaces(room.meshes, room.floor);
    for (const [x, y, z] of room.lights) { const l = new THREE.PointLight(0xffcf8d, 10, 9, 1.5); l.position.set(x, y, z); s.add(l); }
    const tree = new THREE.PointLight(0xff6050, 3, 3.5, 1.4); tree.position.copy(room.treePos).y += 0.95; s.add(tree);
    // snow around the house, so what is thrown out of it lands on something
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x3a3f4a }));
    ground.position.set(room.treePos.x, this.floorY - 0.02, room.treePos.z); s.add(ground);
    // cut the walls off low, like a dollhouse with the roof lifted (the house mode does the same)
    House.prototype.setClip.call({ shell: room.shell }, true);
    CLIP.constant = this.floorY + 1.1;
    this.frameRoom();
    // the hands
    this.status('Krampus is reaching in...');
    for (const h of Object.values(this.hand)) {
      h.model = await this.makeHand(h);
      if (!live()) { h.model?.actor.dispose(); return; }
      h.model.actor.root.visible = false;
      s.add(h.model.actor.root);
    }
    // a soft shadow under each hand, and a ring on whoever it would pick up: the eye needs both to judge depth
    const shadowGeo = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2), ringGeo = new THREE.RingGeometry(0.4, 0.52, 32).rotateX(-Math.PI / 2);
    for (const h of Object.values(this.hand)) {
      h.shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.4, depthWrite: false }));
      h.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.85, depthWrite: false, depthTest: false }));
      h.shadow.renderOrder = 2; h.ring.renderOrder = 3; h.shadow.visible = h.ring.visible = false;
      s.add(h.shadow, h.ring);
    }
    this.ready = true;
    await this.placeHousehold();
    if (!live()) return;
    this.status('Hold your hands up in front of the camera.');
    this.startCamera(token);
  }
  // Krampus' hand alone: a whole Krampus with everything but one hand shrunk to nothing (as for a severed
  // limb), scaled up until the hand is HAND_LENGTH long. Where it goes is set by moving the whole model.
  async makeHand(h) {
    const a = await Actor.create(KRAMPUS, 2.1), B = a.bones, S = h.bone;
    const bone = (name) => B[S + 'Hand' + name] || B[S + name];
    const hand = B[S + 'Hand'], tip = bone('Middle4') || bone('Middle3');
    if (!hand || !tip || !bone('Index1') || !bone('Pinky1')) throw Error('the Krampus model has no ' + S + ' hand bones');
    a.root.updateMatrixWorld(true);
    const grow = HAND_LENGTH / hand.getWorldPosition(_a).distanceTo(tip.getWorldPosition(_b));
    a.inner.scale.multiplyScalar(grow); a.inner.position.multiplyScalar(grow);
    B.Hips.scale.setScalar(0.001);
    let s = 1; for (let p = hand.parent; p && p !== B.Hips; p = p.parent) s *= p.scale.x;
    hand.scale.setScalar(1000 / s);
    a.root.updateMatrixWorld(true);
    const H = hand.matrixWorld.clone(), Hq = new THREE.Quaternion(), Hs = new THREE.Vector3();
    H.decompose(_v, Hq, Hs);
    const at = (name) => bone(name).getWorldPosition(new THREE.Vector3()), wrist = hand.getWorldPosition(new THREE.Vector3());
    // the knuckles' frame, as seen from the hand bone, to match yours against
    const frame = handFrame(at('Middle1').sub(wrist), at('Index1').sub(at('Pinky1')), new THREE.Quaternion());
    const fingers = [];
    for (const [name, base] of FINGERS) for (let j = 1; j <= 3; j++) {
      const b = bone(name + j), next = bone(name + (j + 1));
      if (b && next) fingers.push({ b, next, from: base + j - 1, to: base + j });
    }
    const palm = at('Middle1').add(wrist).multiplyScalar(0.5).applyMatrix4(H.clone().invert());
    return { actor: a, hand, inv: H.clone().invert(), scale: Hs, frameInv: Hq.clone().invert().multiply(frame).invert(), palm, fingers };
  }
  async startCamera(token) {
    const live = () => this.game.mode === this && this.token === token;
    try {
      const stream = await this.access;
      if (!live()) { for (const t of stream.getTracks()) t.stop(); return; }
      this.stream = stream;
      const v = this.video = document.createElement('video');
      v.setAttribute('playsinline', ''); v.muted = true; v.autoplay = true;
      v.srcObject = stream;
      await v.play();
      if (!live()) return;
      this.loadTracker(token);
    } catch (e) {
      console.warn('hands camera', e);
      if (!live()) return;
      this.status(`No camera (${esc(e.message || e)}). Use the mouse or a finger instead: move over someone, hold to pick them up, scroll to raise or lower the hand. On an iPad, allow camera access for this site in Settings, Safari.`, true);
    }
    this.access = null;
  }
  async loadTracker(token) {
    const live = () => this.game.mode === this && this.token === token;
    this.status('Loading the hand tracker...');
    let tracker = null;
    try {
      const { HandLandmarker, FilesetResolver } = await import('../lib/mediapipe/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(new URL('../lib/mediapipe/wasm', import.meta.url).href);
      const model = new URL('../assets/hands/hand_landmarker.task', import.meta.url).href;
      for (const delegate of ['GPU', 'CPU']) {
        if (!live()) break;
        try {
          // a little lower than the default confidences: a hand held still in poor light is kept instead of lost
          tracker = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: model, delegate }, runningMode: 'VIDEO', numHands: 2,
            minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4 });
          break;
        } catch (e) { console.warn('hand tracking', delegate, e); }
      }
    } catch (e) { console.warn('hand tracking', e); }
    if (!live()) { tracker?.close(); return; }
    this.tracker = tracker;
    if (tracker) this.status('Hands up! Move a hand over someone (a red ring shows who) and close it to pick them up. Closer to the camera lowers the hand. Open to drop, swing to throw.');
    else this.status('Hand tracking could not start on this device. Use the mouse or a finger instead: move over someone, hold to pick them up.', true);
  }

  exit() {
    this.token++;
    this.ready = false;
    this.listen(false);
    for (const t of this.stream?.getTracks() || []) t.stop();
    if (this.video) this.video.srcObject = null;
    this.stream = this.video = null; this.access = null;
    // the tracker holds a lot of memory (and its own graphics context): let it go
    this.tracker?.close(); this.tracker = null;
    this.clearHousehold();
    for (const h of Object.values(this.hand || {})) { h.model?.actor.dispose(); h.model = null; h.shadow?.material.dispose(); h.ring?.material.dispose(); }
    if (this.room) House.prototype.setClip.call({ shell: this.room.shell }, false);
    CLIP.constant = 1000;
    if (this.scene) freeGPU(this.scene);
    this.scene = null; this.room = null;
    screen('');
    releaseCharacterCache(save.data.skin);
  }

  // ---- interface ---------------------------------------------------------------------
  ui() {
    const el = screen(`<div class="hands-ui">
      <canvas id="hands-cam" width="200" height="150"></canvas>
      <div class="hands-top"><span id="hands-status"></span></div>
      <div class="hands-bar">
        <button class="btn" id="hands-back">BACK TO THE LAIR</button>
        <button class="btn" id="hands-new">NEW HOUSEHOLD</button>
      </div></div>`);
    el.querySelector('#hands-back').onclick = () => { audio.play('select_1'); this.game.leaveHands(); };
    el.querySelector('#hands-new').onclick = () => { audio.play('page_turn'); this.newHousehold(); };
    this.preview = el.querySelector('#hands-cam');
    this.listen(true);
  }
  listen(on) {
    const c = this.game.canvas, f = on ? 'addEventListener' : 'removeEventListener';
    c[f]('pointerdown', this.handDown); window[f]('pointermove', this.handMove); window[f]('pointerup', this.handUp); window[f]('pointercancel', this.handUp);
    c[f]('wheel', this.handWheel, { passive: false });
    c.style.touchAction = on ? 'none' : '';
  }
  status(html, error = false) { const s = document.getElementById('hands-status'); if (s) { s.innerHTML = html; s.classList.toggle('neg', error); } }
  onKey(e) { if (e.code === 'Escape') this.game.leaveHands(); }

  // ---- the room --------------------------------------------------------------------------
  // the living room, seen from above and from the side, its long wall across the screen
  frameRoom() {
    const rooms = this.room.rooms || [];
    let r = rooms.find(x => x.type === 'living') || [...rooms].sort((a, b) => (b.x1 - b.x0) * (b.z1 - b.z0) - (a.x1 - a.x0) * (a.z1 - a.z0))[0];
    if (!r) { const p = this.room.grid.randomPoint(); r = { x0: p.x - 2.5, x1: p.x + 2.5, z0: p.z - 2.5, z1: p.z + 2.5 }; }
    this.area = r;
    const c = this.room.grid.nearestPoint((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2) || new THREE.Vector3((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2);
    c.y = this.floorY;
    const alongX = r.x1 - r.x0 >= r.z1 - r.z0;
    // about 11 m of room across the screen: the household in the middle, room around it for the hands
    this.look = { c, dir: alongX ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(-1, 0, 0), long: 11 };
    this.aspect = 0;
  }
  placeCamera() {
    const cam = this.camera, { c, dir, long } = this.look;
    this.aspect = cam.aspect;
    const hHalf = Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect);
    const dist = clamp((long / 2) / Math.tan(hHalf), 7.5, 13), pitch = 0.95;
    cam.position.copy(c).addScaledVector(dir, -Math.cos(pitch) * dist).add(_a.set(0, Math.sin(pitch) * dist, 0));
    cam.lookAt(c.x, c.y + 0.3, c.z);
    cam.updateMatrixWorld();
    this.fill.position.copy(cam.position).add(_a.set(0, 2, 0)); this.fill.target.position.copy(c);
  }
  // a loose crowd in the middle of the view, facing the camera
  async placeHousehold() {
    const token = this.token, c = this.look.c, grid = this.room.grid, spots = [];
    for (let i = 0; i < 400 && spots.length < HOUSEHOLD.length; i++) {
      const reach = i < 200 ? 2.2 : 3.2, a = rand(0, Math.PI * 2), d = Math.sqrt(Math.random()) * reach;
      const p = grid.nearestPoint(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d);
      if (p && p.distanceTo(c) < reach + 0.3 && !spots.some(q => q.distanceTo(p) < 0.85)) spots.push(p);
    }
    const mine = [];
    for (const [i, type] of HOUSEHOLD.entries()) {
      const at = spots[i]; if (!at) break;
      const p = randomPerson(type), height = rand(1.6, 1.85);
      const actor = await Actor.create(p.model, height);
      if (this.token !== token || !this.scene) { actor.dispose(); return; }
      actor.root.position.copy(at).setY(this.floorY);
      actor.root.rotation.y = Math.atan2(this.camera.position.x - at.x, this.camera.position.z - at.z) + rand(-0.6, 0.6);
      actor.animate(0, 'idle');
      this.scene.add(actor.root);
      const npc = { p, actor, height, ragdoll: null, t: rand(0, 3), hits: 0 };
      this.npcs.push(npc); mine.push(npc);
    }
    audio.play('jingle_bells_2', { vol: 0.5 });
    log(`${mine.map(n => esc(n.p.first)).join(', ')} ${mine.length > 1 ? 'are' : 'is'} home.`, 'gold');
  }
  newHousehold() {
    if (!this.ready || this.adding) return;
    this.clearHousehold();
    this.adding = true;
    this.placeHousehold().finally(() => { this.adding = false; });
  }
  clearHousehold() {
    for (const h of Object.values(this.hand || {})) { h.grab = null; h.cand = null; }
    for (const n of this.npcs) n.actor.dispose();
    this.npcs = [];
    this.gore?.clear();
  }

  // ---- reading the hands ---------------------------------------------------------------
  // The camera faces you, so its picture is a mirror image of what you see: your right hand is on its left.
  trackHands(now) {
    const v = this.video;
    if (!this.tracker || !v || v.readyState < 2 || v.currentTime === this.videoT) return;
    this.videoT = v.currentTime;
    let res;
    try { res = this.tracker.detectForVideo(v, now); } catch (e) { console.warn('hand tracking', e); return; }
    const found = [];
    for (let i = 0; i < (res?.landmarks?.length || 0); i++) {
      const img = res.landmarks[i], world = res.worldLandmarks?.[i];
      if (!img || !world) continue;
      // MediaPipe names hands as if the picture had been mirrored for a selfie: on this raw picture its "Left"
      // is your right hand
      const label = res.handedness?.[i]?.[0]?.categoryName;
      found.push({ img, world, side: label === 'Left' ? 'R' : label === 'Right' ? 'L' : null, x: 1 - img[0].x });
    }
    // Which hand is which: the names flicker from frame to frame, so go by where the hands are. Two hands: the
    // one on the right is the right. One hand: the one that was nearest a moment ago, or else its name.
    if (found.length >= 2) {
      found.sort((a, b) => a.x - b.x); found.splice(1, found.length - 2);
      found[0].side = 'L'; found[1].side = 'R';
    } else if (found.length === 1) {
      const f = found[0], R = this.hand.R, L = this.hand.L;
      const rOn = R.src === 'camera' && now - R.seen < 600, lOn = L.src === 'camera' && now - L.seen < 600;
      if (rOn && lOn) f.side = Math.abs(f.x - R.sx) < Math.abs(f.x - L.sx) ? 'R' : 'L';
      else if (rOn && Math.abs(f.x - R.sx) < 0.2) f.side = 'R';
      else if (lOn && Math.abs(f.x - L.sx) < 0.2) f.side = 'L';
      else f.side ||= f.x < 0.5 ? 'L' : 'R';
    }
    for (const f of found) this.fromCamera(this.hand[f.side], f, now);
  }
  fromCamera(h, f, now) {
    const { img, world } = f, W = this.video.videoWidth || 640, H = this.video.videoHeight || 480;
    // shape: from the camera's frame (x right, y down, z away from the camera) to the screen's, mirrored
    // (x = your right, y up, z towards you). Turning both x and y over keeps it a rotation, not a reflection.
    for (let k = 0; k < 21; k++) h.raw[k].set(-(world[k].x - world[0].x), -(world[k].y - world[0].y), world[k].z - world[0].z);
    // height: how big the hand looks against how big it really is (both measured across the camera's view, so a
    // tilted hand doesn't look further away). The range is learnt as you play, as cameras differ a lot in how
    // wide they see: the closest and furthest the hand has been lately, slowly forgotten.
    let px = 0, m = 0;
    for (const [a, b] of PALM) {
      px += Math.hypot((img[a].x - img[b].x) * W, (img[a].y - img[b].y) * H);
      m += Math.hypot(world[a].x - world[b].x, world[a].y - world[b].y);
    }
    if (m > 0.03) {
      const s = Math.log(px / m / W);
      if (!this.near) this.near = { lo: s - 0.4, hi: s + 0.4, t: now };
      const n = this.near, dt = Math.min(0.2, (now - n.t) / 1000); n.t = now;
      n.lo = Math.min(n.lo, s); n.hi = Math.max(n.hi, s);
      const mid = (n.lo + n.hi) / 2, span = Math.max(0.7, (n.hi - n.lo) * (1 - dt * 0.02));
      n.lo = mid - span / 2; n.hi = mid + span / 2;
      // closer to the camera: lower into the room
      h.u = h.fu.filter(clamp((s - n.lo) / (n.hi - n.lo), 0, 1), now / 1000);
    }
    h.heightGoal = HIGH - (h.u ?? 0.5) * (HIGH - LOW);
    // where: the middle of the palm's spot in the (mirrored) picture, stretched a little so the screen's edges
    // can be reached without the hand leaving the camera's view
    const cx = (img[0].x + img[5].x + img[9].x + img[17].x) / 4, cy = (img[0].y + img[5].y + img[9].y + img[17].y) / 4;
    h.ndc = { x: h.fx.filter(clamp(((1 - cx) * 2 - 1) * 1.25, -1, 1), now / 1000), y: h.fy.filter(clamp(-(cy * 2 - 1) * 1.25, -1, 1), now / 1000) };
    h.sx = f.x;
    // a fist: the finger tips come back to the wrist. A pinch: thumb and index tips together. Some slack either
    // way, so it doesn't flicker on the edge.
    const r = h.raw, palm = r[9].length() || 0.09;
    const curl = TIPS.reduce((acc, t) => acc + r[t].length(), 0) / TIPS.length / palm;
    const pinch = r[4].distanceTo(r[8]) / palm;
    h.fist = h.fist ? curl < 1.65 : curl < 1.4;
    h.pinch = h.pinch ? pinch < 0.6 : pinch < 0.38;
    h.img = img;
    this.see(h, 'camera', now, h.fist || h.pinch, this.camera.quaternion);
  }
  // the mouse or a finger on the screen moves the right hand while the camera doesn't see it
  fromPointer(now) {
    const p = this.pointer, h = this.hand.R;
    if (!p || (h.src === 'camera' && now - h.seen < 600)) return;
    // palm down, fingers away from you, tipped a little towards the floor
    synthHand(p.down ? 1 : 0.15, 1, h.raw);
    for (const q of h.raw) q.applyAxisAngle(_a.set(1, 0, 0), -0.35);
    h.ndc = { x: p.x / innerWidth * 2 - 1, y: -(p.y / innerHeight) * 2 + 1 };
    h.heightGoal = this.mouseHeight;
    h.img = null;
    this.see(h, 'pointer', now, p.down, _q.setFromEuler(new THREE.Euler(0, Math.atan2(-this.look.dir.x, -this.look.dir.z), 0)));
  }
  see(h, src, now, closed, turn) {
    const k = h.fresh ? 1 : 0.55;
    for (let i = 0; i < 21; i++) h.w[i].lerp(_a.copy(h.raw[i]).applyQuaternion(turn), k);
    h.height = h.fresh ? h.heightGoal : h.height + (h.heightGoal - h.height) * 0.5;
    // the hand goes where your hand points on the screen, at its height above the floor
    _ndc.set(h.ndc.x, h.ndc.y);
    _ray.setFromCamera(_ndc, this.camera);
    _plane.constant = -(this.floorY + h.height);
    if (!_ray.ray.intersectPlane(_plane, h.goal) || h.goal.distanceTo(this.camera.position) > 25) _ray.ray.at(8, h.goal);
    if (h.fresh) h.target.copy(h.goal);
    // closing grabs at once; opening only lets go after two frames in a row, so a glitch doesn't drop anyone
    if (closed) { h.closed = true; h.open = 0; } else if (++h.open >= 2 || !h.grab) h.closed = false;
    h.fresh = false; h.active = true; h.src = src; h.seen = now;
  }

  // ---- the giant hands ---------------------------------------------------------------------
  // Turn a bone (in the world) so that the point `from` on it swings to point along `dir`.
  aim(bone, from, dir) {
    const o = bone.getWorldPosition(_a);
    const cur = _b.subVectors(from, o);
    if (cur.lengthSq() < 1e-10 || dir.lengthSq() < 1e-10) return;
    _q.setFromUnitVectors(cur.normalize(), _c.copy(dir).normalize());
    bone.getWorldQuaternion(_q2).premultiply(_q);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(_q2));
    bone.updateMatrixWorld(true);
  }
  // Put the model where the palm goes, turned the way yours is, then bend its fingers like yours.
  drive(h) {
    const M = h.model, a = M.actor, w = h.w;
    a.root.visible = true;
    // the hand bone's turn: your knuckles' frame, less the model's own
    const turn = handFrame(_a.subVectors(w[9], w[0]), new THREE.Vector3().subVectors(w[5], w[17]), new THREE.Quaternion()).multiply(M.frameInv);
    _m.compose(_v.set(0, 0, 0), turn, M.scale);
    const palm = _b.copy(M.palm).applyMatrix4(_m);
    _m.setPosition(_c.subVectors(h.target, palm));
    // the whole model goes wherever puts its hand bone there
    _m2.multiplyMatrices(_m, M.inv).decompose(a.root.position, a.root.quaternion, _s);
    a.root.scale.copy(_s);
    for (const f of M.fingers) f.b.quaternion.copy(a.rest.get(f.b));
    a.root.updateMatrixWorld(true);
    for (const f of M.fingers) this.aim(f.b, f.next.getWorldPosition(new THREE.Vector3()), new THREE.Vector3().subVectors(w[f.to], w[f.from]));
    h.grip.copy(h.target);
  }

  // ---- picking people up ----------------------------------------------------------------------
  held(n) { return Object.values(this.hand).some(h => h.grab?.n === n); }
  joint(n, key, out) { return n.ragdoll ? out.copy(n.ragdoll.p[key].pos) : n.actor.boneWorld(HOLDS[key], out); }
  // whoever is under the hand on the screen, however high the hand is above them
  candidate(h) {
    const cam = this.camera, g = _a.copy(h.grip).project(cam), aspect = cam.aspect;
    let best = null, bestD = PICK;
    for (const n of this.npcs) {
      if (this.held(n)) continue;
      for (const key of Object.keys(HOLDS)) {
        const q = this.joint(n, key, _b).project(cam);
        if (q.z > 1) continue;
        const d = Math.hypot((q.x - g.x) * aspect, q.y - g.y) - (key === 'C' || key === 'H' ? 0.02 : 0);
        if (d < bestD) { bestD = d; best = { n, key }; }
      }
    }
    return best;
  }
  limp(n) {
    if (n.ragdoll) return true;
    try { n.ragdoll = new Ragdoll(n.actor, { map: this.gore.map, floorY: this.floorY, onImpact: (p, nrm, speed) => this.impact(n, p, nrm, speed) }); }
    catch (e) { console.warn('ragdoll', e); return false; }
    return true;
  }
  grab(h) {
    const c = h.cand;
    if (!c || !this.limp(c.n)) { audio.play('whoosh_1', { vol: 0.25, rate: 0.8 }); return; }
    // they don't drop into the hand: they are pulled up into it over a moment
    const from = this.joint(c.n, c.key, new THREE.Vector3());
    c.n.ragdoll.pin(c.key, from);
    h.grab = { n: c.n, key: c.key, from, t: 0, at: new THREE.Vector3() };
    h.cand = null;
    audio.play(pick(['man_1', 'man_3', 'man_5', 'man_7', 'man_9']), { vol: 0.8, rate: c.n.p.gender === 'f' ? rand(1.4, 1.6) : rand(1.15, 1.3) });
    audio.play('whoosh_1', { vol: 0.4 });
    log(`${esc(fullName(c.n.p))} is in Krampus' hand.`, 'red');
  }
  release(h) {
    const g = h.grab; h.grab = null;
    if (!g?.n.ragdoll) return;
    // their world runs SIM times faster: the hand's speed in their time is that much slower
    const vel = h.vel.clone().divideScalar(SIM); if (vel.length() > 11) vel.setLength(11);
    g.n.ragdoll.unpin(vel);
    g.n.thrownT = performance.now() + 800;   // the hand that let go isn't slapping them on the way out
    if (vel.length() > 3) audio.play('whoosh_2', { vol: 0.6 });
  }
  // an open hand swept through someone knocks them flying
  slap(h, now) {
    const speed = h.vel.length();
    if (speed < 6 || now < h.slapT) return;
    let hit = null, bestD = 1.1;
    for (const n of this.npcs) {
      if (this.held(n) || now < (n.thrownT || 0)) continue;
      for (const key of ['Hd', 'C', 'H']) { const d = this.joint(n, key, _a).distanceTo(h.grip); if (d < bestD) { bestD = d; hit = { n, key }; } }
    }
    if (!hit || !this.limp(hit.n)) return;
    h.slapT = now + 350;
    const dir = h.vel.clone().normalize(), at = this.joint(hit.n, hit.key, new THREE.Vector3()), v = Math.min(10, speed / SIM);
    hit.n.ragdoll.impulse(at, dir, v, 0.8);
    hit.n.ragdoll.wake?.();
    audio.play(v > 5 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(1, 0.4 + v * 0.07), rate: rand(0.9, 1.15) });
    if (v > 6) this.gore.blood.burst(at, Math.min(40, v * 5), 1 + v * 0.15, dir, this.floorY);
  }
  impact(n, p, nrm, speed) {
    if (speed < 2.2) { if (speed > 1.2) audio.play('clothing_thud', { vol: 0.35 }); return; }
    audio.play(speed > 6 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(1, 0.3 + speed * 0.08), rate: rand(0.9, 1.2) });
    const dir = nrm.clone().multiplyScalar(0.6).add(_a.set(rand(-1, 1), 0.3, rand(-1, 1)));
    this.gore.blood.burst(p, Math.min(80, speed * 7), 1 + speed * 0.18, dir, this.floorY);
    this.gore.decals.splat(p, nrm, Math.min(0.6, 0.12 + speed * 0.05), nrm.clone().negate());
    if (speed > 7) {
      audio.play(pick(['crunch_splat', 'bone_snap', 'crunch_splat_2']), { vol: 0.9 });
      this.gore.gibBurst(p, dir, Math.round(speed * 0.6), 1.5 + speed * 0.12);
      if (nrm.y > 0.5) this.gore.decals.pool(p.clone(), rand(0.4, 0.7), 6);
      if (++n.hits === 1) log(`${esc(n.p.first)} won't be getting up.`, 'red');
    }
  }

  // ---- pointer (the mouse, or a finger on the screen) ------------------------------------
  pointerDown(e) {
    if (!this.ready || e.button > 0) return;
    this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, down: true, touch: e.pointerType === 'touch' };
  }
  pointerMove(e) {
    if (!this.ready || e.target.closest?.('button')) return;
    const p = this.pointer;
    if (p && p.down && e.pointerId !== p.id) return;
    if (!p) { if (e.pointerType !== 'touch') this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, down: false }; return; }
    p.x = e.clientX; p.y = e.clientY;
  }
  pointerUp(e) {
    const p = this.pointer; if (!p || e.pointerId !== p.id) return;
    p.down = false;
    if (p.touch) this.pointer = null;
  }

  // ---- the little camera picture, with the hands the tracker sees --------------------------
  drawPreview() {
    const c = this.preview; if (!c) return;
    const x = c.getContext('2d'), v = this.video;
    c.style.display = v ? '' : 'none';
    if (!v || v.readyState < 2) return;
    x.save(); x.scale(-1, 1); x.drawImage(v, -c.width, 0, c.width, c.height); x.restore();
    for (const h of Object.values(this.hand)) {
      if (!h.img || h.src !== 'camera' || performance.now() - h.seen > 300) continue;
      x.strokeStyle = h.grab ? '#ff2020' : h.closed ? '#ffb020' : h.side === 'R' ? '#7cf' : '#fc7'; x.lineWidth = 2;
      x.beginPath();
      for (const [a, b] of LINES) { x.moveTo((1 - h.img[a].x) * c.width, h.img[a].y * c.height); x.lineTo((1 - h.img[b].x) * c.width, h.img[b].y * c.height); }
      x.stroke();
    }
  }

  // ---- every frame -------------------------------------------------------------------
  update(dt) {
    if (!this.ready) return;
    const now = performance.now(), cam = this.camera;
    if (cam.aspect !== this.aspect) this.placeCamera();
    this.trackHands(now);
    this.fromPointer(now);
    for (const h of Object.values(this.hand)) {
      // lost from view: hold on for a moment (the tracker misses a frame now and then), then let go
      if (h.active && h.src === 'camera' && now - h.seen > 450) {
        h.active = false; h.fresh = true; h.closed = h.fist = h.pinch = false; h.u = null;
        h.fx.reset(); h.fy.reset(); h.fu.reset();
        if (h.grab) this.release(h);
      }
      const M = h.model;
      if (!h.active || !M) {
        h.on = false; h.wasClosed = false; h.cand = null;
        if (M) M.actor.root.visible = false;
        h.shadow.visible = h.ring.visible = false;
        continue;
      }
      h.target.lerp(h.goal, 1 - Math.exp(-dt * 22));
      this.drive(h);
      if (!h.on) { h.on = true; h.lastGrip.copy(h.grip); h.vel.set(0, 0, 0); }
      if (dt > 0) h.vel.lerp(_a.subVectors(h.grip, h.lastGrip).divideScalar(dt), 0.5);
      h.lastGrip.copy(h.grip);
      // who would be picked up, marked with a ring at their feet
      h.cand = h.grab ? null : this.candidate(h);
      if (h.closed && !h.wasClosed && !h.grab) this.grab(h);
      else if (!h.closed && h.grab) this.release(h);
      else if (!h.closed) this.slap(h, now);
      h.wasClosed = h.closed;
      if (h.grab) {
        const g = h.grab;
        g.t = Math.min(1, g.t + dt / 0.18);
        g.n.ragdoll.movePin(g.at.lerpVectors(g.from, h.grip, 1 - (1 - g.t) * (1 - g.t)));
      }
      const c = h.cand;
      h.ring.visible = !!c && !h.closed;
      if (h.ring.visible) {
        const p = c.n.ragdoll ? c.n.ragdoll.hips : c.n.actor.root.position;
        h.ring.position.set(p.x, this.gore.surfaceY(p.x, p.y + 0.3, p.z) + 0.03, p.z);
        h.ring.material.opacity = 0.6 + Math.sin(now / 120) * 0.3;
      }
      // the shadow: on whatever is under the palm, bigger and fainter the higher the hand
      const floor = this.gore.surfaceY(h.grip.x, h.grip.y, h.grip.z), above = Math.max(0, h.grip.y - floor);
      h.shadow.visible = true;
      h.shadow.position.set(h.grip.x, floor + 0.02, h.grip.z);
      h.shadow.scale.setScalar(0.7 + above * 0.18);
      h.shadow.material.opacity = clamp(0.55 - above * 0.08, 0.12, 0.55);
    }
    // they stand where they are; the ones not in a hand flinch while someone is
    const scared = Object.values(this.hand).some(h => h.grab);
    const sim = dt * SIM;
    for (const n of this.npcs) {
      n.t += dt;
      if (n.ragdoll) n.ragdoll.update(sim);
      else n.actor.animate(sim, scared ? 'cower' : 'idle', { t: n.t });
    }
    this.gore.update(sim);
    this.drawPreview();
  }
}
