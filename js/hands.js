// Krampus' hands are your hands. You stand in a family's living room, seen through Krampus' eyes, and the front
// camera of the iPad (or a webcam) watches your own hands. Every finger moves Krampus' fingers; reach towards the
// screen and his arm reaches into the room. Close your hand (or pinch) on someone to grab them, swing them, throw
// them; a fast swing knocks them over. The household stands still and waits for it.
//
// The hand tracker (MediaPipe's hand landmarker) gives each hand as 21 points: where they are in the picture and
// their shape in metres. Where the hand is in the picture says where Krampus' hand goes on the screen; how big the
// hand looks says how far it reaches into the room (closer to the camera = deeper in). The shape turns his wrist
// and bends his fingers, bone by bone. If the target is out of his reach, he leans and crouches after it.
import * as THREE from 'three';
import { Actor } from './actor.js';
import { Ragdoll } from './ragdoll.js';
import { Gore } from './fx.js';
import { furnishHouse } from './interior.js';
import { audio } from './audio.js';
import { randomPerson, fullName } from './list.js';
import { releaseCharacterCache, freeGPU, pick, rand, clamp } from './assets.js';
import { save } from './save.js';
import { screen, hud, esc, log, clearLog } from './ui.js';

const KRAMPUS = 'Character_Monster_04', KRAMPUS_HEIGHT = 2.1;
const HOUSEHOLD = ['civ', 'civ', 'doc', 'civ', 'police'];
const FOV = 70, PITCH = -0.4;
// joints a hand can take hold of: ragdoll joint -> bone
const HOLDS = { Hd: 'Head', N: 'Neck', C: 'Spine2', H: 'Hips', LH: 'LeftHand', RH: 'RightHand', LF: 'LeftForeArm', RF: 'RightForeArm', LA: 'LeftArm', RA: 'RightArm', LL: 'LeftLeg', RL: 'RightLeg', LT: 'LeftFoot', RT: 'RightFoot' };
// hand landmarks: 0 wrist, then four per finger from the base out (thumb 1-4, index 5-8, middle 9-12, ring 13-16,
// pinky 17-20). The Krampus rig has the same joints: Thumb1-4, Index1-4, Middle1-4, Ring1-4, Pinky1-4.
const FINGERS = [['Thumb', 1], ['Index', 5], ['Middle', 9], ['Ring', 13], ['Pinky', 17]];
const TIPS = [8, 12, 16, 20];
const LINES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
// pairs of landmarks on the flat of the hand, measured to tell how far the hand is from the camera
const PALM = [[0, 5], [0, 9], [0, 17], [5, 17]];
const NEAR = 0.45, FAR = 2.3;   // how deep into the room a hand reaches, from the eyes (m)

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _v = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _ndc = new THREE.Vector2(), _ray = new THREE.Raycaster();

// An orthonormal frame from a hand's forward (wrist to middle knuckle) and side (pinky knuckle to index knuckle).
function handFrame(fwd, side, out) {
  const y = _c.copy(fwd).normalize();
  const x = _d.copy(side).addScaledVector(y, -side.dot(y)).normalize();
  const z = _v.crossVectors(x, y);
  return out.setFromRotationMatrix(_m.makeBasis(x, y, z));
}

// A made-up hand for the mouse or a finger on the screen: palm down, fingers ahead, curled 0 (open) .. 1 (fist).
// Points in the view's frame (x right, y up, -z ahead), metres from the wrist. s: 1 right hand, -1 left.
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

function newHand(side) {
  const pts = () => Array.from({ length: 21 }, () => new THREE.Vector3());
  return { side, sign: side === 'R' ? 1 : -1, bone: side === 'R' ? 'Right' : 'Left', active: false, src: null, seen: -1,
    w: pts(), raw: pts(), goal: new THREE.Vector3(), target: new THREE.Vector3(), depth: 1.2, fresh: true,
    fist: false, pinch: false, closed: false, grab: null, grip: new THREE.Vector3(), lastGrip: new THREE.Vector3(), vel: new THREE.Vector3(), img: null, slapT: 0 };
}

export class Hands {
  constructor(game) {
    this.game = game;
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.04, 60);
    this.view = new THREE.PerspectiveCamera(FOV, 1, 0.04, 60);   // where the eyes are with Krampus standing up straight
    this.npcs = [];
    this.token = 0;
    this.handDown = (e) => this.pointerDown(e);
    this.handMove = (e) => this.pointerMove(e);
    this.handUp = (e) => this.pointerUp(e);
    this.handWheel = (e) => { this.mouseDepth = clamp(this.mouseDepth - e.deltaY * 0.0015, NEAR, FAR); e.preventDefault(); };
  }
  // Has to run straight from the tap that opens this mode: iPadOS only asks for the camera then.
  requestAccess() {
    const camera = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } })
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
    this.lean = new THREE.Vector3(); this.pointer = null; this.mouseDepth = 1.5; this.near = null;
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x0a0809); s.fog = new THREE.Fog(0x0a0809, 9, 24);
    s.add(new THREE.HemisphereLight(0x9098c0, 0x2a1a12, 0.6));
    // a glow that goes where Krampus looks, so his own arms aren't black shapes in front of him
    if (!this.lamp) { this.lamp = new THREE.PointLight(0xff9a70, 4, 3.2, 1.4); this.lamp.position.set(0, -0.35, -0.25); this.camera.add(this.lamp); }
    s.add(this.camera);
    this.gore = new Gore(s);
    const room = await furnishHouse({ name: 'the living room ' + ((this.visits = (this.visits || 0) + 1) % 7) });
    if (!live()) { freeGPU(room.root); return; }
    this.room = room; this.floorY = room.floor;
    s.add(room.root);
    room.root.updateMatrixWorld(true);
    this.gore.setSurfaces(room.meshes, room.floor);
    for (const [x, y, z] of room.lights) { const l = new THREE.PointLight(0xffcf8d, 15, 11, 1.5); l.position.set(x, y, z); s.add(l); }
    const tv = new THREE.PointLight(0x7794ff, 5, 5, 1.4); tv.position.copy(room.tvPos).y += 0.46; s.add(tv);
    const tree = new THREE.PointLight(0xff6050, 3, 3.5, 1.4); tree.position.copy(room.treePos).y += 0.95; s.add(tree);
    // the house is built open at the top for the cutaway view: put a ceiling on it
    const box = new THREE.Box3().setFromObject(room.shell), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    this.ceiling = new THREE.Mesh(new THREE.PlaneGeometry(size.x + 1, size.z + 1).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x5a4c44 }));
    this.ceiling.position.set(mid.x, box.max.y, mid.z); s.add(this.ceiling);
    // Krampus
    this.status('Krampus is getting up...');
    const k = this.k = await Actor.create(KRAMPUS, KRAMPUS_HEIGHT);
    if (!live()) { k.dispose(); return; }
    k.hideBone('Neck');   // the head would be in the way of the eyes inside it
    this.placeKrampus();
    s.add(k.root);
    this.ready = true;
    await this.placeHousehold();
    if (!live()) return;
    this.status('Hold your hands up in front of the camera. Close a hand (or pinch) on someone to grab them.');
    this.startCamera(token);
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
      this.status(`No camera (${esc(e.message || e)}). Use the mouse or a finger instead: move to reach, hold to grab, scroll for depth. On an iPad, allow camera access for this site in Settings, Safari.`, true);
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
        try { tracker = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: model, delegate }, runningMode: 'VIDEO', numHands: 2 }); break; }
        catch (e) { console.warn('hand tracking', delegate, e); }
      }
    } catch (e) { console.warn('hand tracking', e); }
    if (!live()) { tracker?.close(); return; }
    this.tracker = tracker;
    if (tracker) this.status('Hands up! Reach towards the screen to reach into the room. Make a fist or pinch to grab, open to let go, swing to throw.');
    else this.status('Hand tracking could not start on this device. Use the mouse or a finger instead: move to reach, hold to grab.', true);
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
    this.k?.dispose(); this.k = null;
    if (this.scene) { freeGPU(this.scene); this.ceiling?.material.dispose(); }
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
  // Krampus stands by a wall of the living room, looking down its length.
  placeKrampus() {
    const r = this.room, rooms = r.rooms || [];
    const living = rooms.find(x => x.type === 'living') || [...rooms].sort((a, b) => (b.x1 - b.x0) * (b.z1 - b.z0) - (a.x1 - a.x0) * (a.z1 - a.z0))[0];
    let pos, yaw;
    if (living) {
      const cx = (living.x0 + living.x1) / 2, cz = (living.z0 + living.z1) / 2, inset = 0.6;
      const options = [
        [living.x0 + inset, cz, Math.PI / 2, living.x1 - living.x0], [living.x1 - inset, cz, -Math.PI / 2, living.x1 - living.x0],
        [cx, living.z0 + inset, 0, living.z1 - living.z0], [cx, living.z1 - inset, Math.PI, living.z1 - living.z0],
      ];
      let best = null;
      for (const [x, z, y, len] of options) {
        const p = r.grid.nearestPoint(x, z); if (!p) continue;
        // the longest clear view down the room, from a spot that is really where it was asked for
        const score = len - p.distanceTo(_v.set(x, p.y, z)) * 2;
        if (!best || score > best.score) best = { p, yaw: y, score };
      }
      if (best) { pos = best.p; yaw = best.yaw; }
    }
    if (!pos) { pos = r.grid.randomPoint(); yaw = Math.random() * Math.PI * 2; }
    this.base = pos.clone().setY(this.floorY); this.yaw = yaw;
    const k = this.k;
    k.root.position.copy(this.base); k.root.rotation.y = yaw;
    k.animate(0, 'idle');
    k.root.updateMatrixWorld(true);
    // measured once, standing straight: the eyes, the shoulders and the length of the arms
    const local = (name) => k.root.worldToLocal(k.boneWorld(name, new THREE.Vector3()));
    this.eye = local('Head').add(new THREE.Vector3(0, 0.07, 0.13));
    this.arm = {};
    for (const S of ['Right', 'Left']) {
      const a = k.boneWorld(S + 'Arm', new THREE.Vector3()), f = k.boneWorld(S + 'ForeArm', new THREE.Vector3()), h = k.boneWorld(S + 'Hand', new THREE.Vector3());
      this.arm[S] = { shoulder: local(S + 'Arm'), upper: a.distanceTo(f), lower: f.distanceTo(h) };
    }
    this.fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    this.right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    this.view.position.copy(k.root.localToWorld(this.eye.clone()));
    this.view.rotation.set(PITCH, yaw + Math.PI, 0, 'YXZ');
    this.view.updateMatrixWorld(true);
  }
  // A loose arc in front of Krampus, a little more than an arm's length away.
  async placeHousehold() {
    const token = this.token, n = HOUSEHOLD.length, mine = [];
    for (let i = 0; i < n; i++) {
      const p = randomPerson(HOUSEHOLD[i]);
      const height = rand(1.6, 1.85);
      const actor = await Actor.create(p.model, height);
      if (this.token !== token || !this.scene) { actor.dispose(); return; }
      const ang = (i - (n - 1) / 2) * 0.36 + rand(-0.05, 0.05);
      let at = null;
      for (const dist of [1.6, 2.1, 2.6, 1.3]) {
        const want = this.base.clone().addScaledVector(this.fwd, Math.cos(ang) * dist).addScaledVector(this.right, Math.sin(ang) * dist);
        const q = this.room.grid.nearestPoint(want.x, want.z) || want;
        if (q.distanceTo(this.base) > 0.9 && !this.npcs.some(o => o.actor.root.position.distanceTo(q) < 0.5)) { at = q; break; }
      }
      at = (at || this.base.clone().addScaledVector(this.fwd, 1.6 + i * 0.3)).setY(this.floorY);
      actor.root.position.copy(at);
      actor.root.rotation.y = Math.atan2(this.base.x - at.x, this.base.z - at.z) + rand(-0.25, 0.25);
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
    for (const h of Object.values(this.hand || {})) h.grab = null;
    for (const n of this.npcs) n.actor.dispose();
    this.npcs = [];
    this.gore?.clear();
  }

  // ---- reading the hands ---------------------------------------------------------------
  // The camera faces you, so its picture is a mirror image of what you see: your right hand is on its left.
  // MediaPipe names hands as if the picture had been mirrored for a selfie, so on this raw picture its "Left" is
  // your right hand.
  trackHands() {
    const v = this.video, now = performance.now();
    if (!this.tracker || !v || v.readyState < 2 || v.currentTime === this.videoT) return;
    this.videoT = v.currentTime;
    let res;
    try { res = this.tracker.detectForVideo(v, now); } catch (e) { console.warn('hand tracking', e); return; }
    const found = [];
    for (let i = 0; i < (res?.landmarks?.length || 0); i++) {
      const img = res.landmarks[i], world = res.worldLandmarks?.[i];
      if (!img || !world) continue;
      const label = res.handedness?.[i]?.[0]?.categoryName;
      found.push({ img, world, side: label === 'Left' ? 'R' : label === 'Right' ? 'L' : null, x: 1 - img[0].x });
    }
    // two hands with the same name (it happens when they cross): the one further right on your side is the right
    if (found.length === 2 && (found[0].side === found[1].side || !found[0].side || !found[1].side)) {
      found.sort((a, b) => a.x - b.x); found[0].side = 'L'; found[1].side = 'R';
    }
    for (const f of found) {
      if (!f.side) f.side = f.x < 0.5 ? 'L' : 'R';
      this.fromCamera(this.hand[f.side], f, now);
    }
  }
  fromCamera(h, f, now) {
    const { img, world } = f, W = this.video.videoWidth || 640, H = this.video.videoHeight || 480;
    // shape: from the camera's frame (x right, y down, z away from the camera) to the view's, mirrored
    // (x = your right, y up, z towards you). Turning both x and y over keeps it a rotation, not a reflection.
    for (let k = 0; k < 21; k++) h.raw[k].set(-(world[k].x - world[0].x), -(world[k].y - world[0].y), world[k].z - world[0].z);
    // distance: the hand's size in the picture against its real size (both measured across the camera's view,
    // so a tilted hand doesn't look further away)
    let px = 0, m = 0;
    for (const [a, b] of PALM) {
      px += Math.hypot((img[a].x - img[b].x) * W, (img[a].y - img[b].y) * H);
      m += Math.hypot(world[a].x - world[b].x, world[a].y - world[b].y);
    }
    if (m > 0.03) {
      const s = Math.log(px / m / W);   // grows as the hand comes closer to the camera
      // The range is learnt as you play (cameras differ a lot in how wide they see): the closest and furthest the
      // hand has been lately. It slowly forgets, so it follows you if you sit back.
      if (!this.near) this.near = { lo: s - 0.35, hi: s + 0.35 };
      const n = this.near;
      n.lo = Math.min(n.lo, s); n.hi = Math.max(n.hi, s);
      const u = clamp((s - n.lo) / (n.hi - n.lo), 0, 1);
      h.depthGoal = NEAR + u * (FAR - NEAR);
    }
    if (h.depthGoal == null) h.depthGoal = 1.2;
    // where: through the wrist's spot in the (mirrored) picture, a little beyond the picture's edges so the
    // edges of the screen can be reached without the hand leaving the camera's view
    h.ndc = { x: clamp(((1 - img[0].x) * 2 - 1) * 1.2, -1, 1), y: clamp(-(img[0].y * 2 - 1) * 1.2, -1, 1) };
    // a fist: the finger tips come back to the wrist. A pinch: thumb and index tips together. A little slack
    // either way, so it doesn't flicker on the edge.
    const r = h.raw, palm = r[9].length() || 0.09;
    const curl = TIPS.reduce((acc, t) => acc + r[t].length(), 0) / TIPS.length / palm;
    const pinch = r[4].distanceTo(r[8]) / palm;
    h.fist = h.fist ? curl < 1.45 : curl < 1.2;
    h.pinch = h.pinch ? pinch < 0.5 : pinch < 0.3;
    h.closed = h.fist || h.pinch;
    h.img = img;
    this.see(h, 'camera', now);
  }
  // the mouse or a finger on the screen moves the right hand while the camera doesn't see it
  fromPointer(now) {
    const p = this.pointer, h = this.hand.R;
    if (!p || (h.src === 'camera' && now - h.seen < 500)) return;
    synthHand(p.down ? 1 : 0.15, 1, h.raw);
    for (const q of h.raw) q.applyAxisAngle(_a.set(1, 0, 0), 1.1);   // fingers up, the back of the hand to you
    h.ndc = { x: p.x / innerWidth * 2 - 1, y: -(p.y / innerHeight) * 2 + 1 };
    h.depthGoal = this.mouseDepth;
    h.closed = p.down;
    h.img = null;
    this.see(h, 'pointer', now);
  }
  see(h, src, now) {
    const q = this.view.quaternion, k = h.fresh ? 1 : 0.6;
    for (let i = 0; i < 21; i++) h.w[i].lerp(_a.copy(h.raw[i]).applyQuaternion(q), k);
    h.depth = h.fresh ? h.depthGoal : h.depth + (h.depthGoal - h.depth) * 0.5;
    _ndc.set(h.ndc.x, h.ndc.y);
    _ray.setFromCamera(_ndc, this.view);
    _ray.ray.at(h.depth, h.goal);
    h.goal.y = Math.max(h.goal.y, this.floorY + 0.1);
    if (h.fresh) h.target.copy(h.goal);
    h.fresh = false; h.active = true; h.src = src; h.seen = now;
  }

  // ---- Krampus' body ---------------------------------------------------------------------
  // Lean (and crouch) towards whatever the hands reach for that is beyond the arms' length.
  leanFor(dt) {
    const want = _b.set(0, 0, 0); let n = 0;
    const root = this.k.root;
    for (const h of Object.values(this.hand)) {
      if (!h.active) continue;
      const A = this.arm[h.bone];
      const shoulder = _a.copy(A.shoulder).applyAxisAngle(_c.set(0, 1, 0), this.yaw).add(this.base);
      const to = _d.subVectors(h.target, shoulder), reach = (A.upper + A.lower) * 0.92, len = to.length();
      if (len > reach) want.addScaledVector(to, (len - reach) / len);
      n++;
    }
    if (n) want.divideScalar(n);
    const flat = Math.hypot(want.x, want.z);
    if (flat > 0.9) { want.x *= 0.9 / flat; want.z *= 0.9 / flat; }
    want.y = clamp(want.y, -1.2, 0.1);
    this.lean.lerp(want, 1 - Math.exp(-dt * 7));
    root.position.copy(this.base).add(this.lean);
  }
  // Turn a bone (in the world) so that the point `from` on it (usually its child joint) swings to point along `dir`.
  aim(bone, from, dir) {
    const o = bone.getWorldPosition(_a);
    const cur = _b.subVectors(from, o);
    if (cur.lengthSq() < 1e-10 || dir.lengthSq() < 1e-10) return;
    _q.setFromUnitVectors(cur.normalize(), _c.copy(dir).normalize());
    this.turn(bone, _q);
  }
  // apply a world-space rotation to a bone
  turn(bone, q) {
    bone.getWorldQuaternion(_q2).premultiply(q);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(_q2));
    bone.updateMatrixWorld(true);
  }
  drive(h) {
    const B = this.k.bones, S = h.bone, A = this.arm[S];
    const arm = B[S + 'Arm'], fore = B[S + 'ForeArm'], hand = B[S + 'Hand'];
    if (!arm || !fore || !hand) return;
    // the arm: two bones reaching for the wrist's target, the elbow down, out and back
    const s = arm.getWorldPosition(new THREE.Vector3());
    const to = new THREE.Vector3().subVectors(h.target, s);
    const d = clamp(to.length(), 0.05, (A.upper + A.lower) * 0.999);
    to.normalize();
    const along = (A.upper * A.upper - A.lower * A.lower + d * d) / (2 * d);
    const up = Math.sqrt(Math.max(0, A.upper * A.upper - along * along));
    const pole = new THREE.Vector3(0, -1, 0).addScaledVector(this.right, h.sign * 0.7).addScaledVector(this.fwd, -0.3);
    pole.addScaledVector(to, -pole.dot(to)).normalize();
    const elbow = s.clone().addScaledVector(to, along).addScaledVector(pole, up);
    this.aim(arm, fore.getWorldPosition(new THREE.Vector3()), elbow.sub(s));
    const e = fore.getWorldPosition(new THREE.Vector3());
    this.aim(fore, hand.getWorldPosition(new THREE.Vector3()), _v.copy(s).addScaledVector(to, d).sub(e));
    // the wrist: turn Krampus' hand so its knuckles lie the way yours do
    const w = h.w, mid = B[S + 'HandMiddle1'] || B[S + 'Middle1'], idx = B[S + 'HandIndex1'] || B[S + 'Index1'], pinky = B[S + 'HandPinky1'] || B[S + 'Pinky1'];
    if (mid && idx && pinky) {
      const hp = hand.getWorldPosition(new THREE.Vector3());
      const model = handFrame(mid.getWorldPosition(new THREE.Vector3()).sub(hp), idx.getWorldPosition(new THREE.Vector3()).sub(pinky.getWorldPosition(new THREE.Vector3())), new THREE.Quaternion());
      const yours = handFrame(_a.subVectors(w[9], w[0]), new THREE.Vector3().subVectors(w[5], w[17]), new THREE.Quaternion());
      this.turn(hand, yours.multiply(model.invert()));
    }
    // the fingers, base to tip, each joint along the matching stretch of yours
    for (const [name, b] of FINGERS) {
      for (let j = 1; j <= 3; j++) {
        const bone = B[S + 'Hand' + name + j] || B[S + name + j], next = B[S + 'Hand' + name + (j + 1)] || B[S + name + (j + 1)];
        if (!bone || !next) break;
        this.aim(bone, next.getWorldPosition(new THREE.Vector3()), new THREE.Vector3().subVectors(w[b + j], w[b + j - 1]));
      }
    }
    // where things are held: the middle of the palm
    const hp = hand.getWorldPosition(new THREE.Vector3());
    if (mid) h.grip.copy(mid.getWorldPosition(new THREE.Vector3())).add(hp).multiplyScalar(0.5);
    else h.grip.copy(hp).addScaledVector(hp.clone().sub(fore.getWorldPosition(new THREE.Vector3())).normalize(), 0.08);
  }

  // ---- grabbing ---------------------------------------------------------------------------
  held(n) { return Object.values(this.hand).some(h => h.grab?.n === n); }
  nearest(p, radius, free = true) {
    let best = null, bestD = radius;
    for (const n of this.npcs) {
      if (free && this.held(n)) continue;
      for (const [key, bone] of Object.entries(HOLDS)) {
        const q = n.ragdoll ? n.ragdoll.p[key].pos : n.actor.boneWorld(bone, _a);
        const dd = q.distanceTo(p);
        if (dd < bestD) { bestD = dd; best = { n, key, at: q.clone() }; }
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
    const hit = this.nearest(h.grip, 0.38);
    if (!hit || !this.limp(hit.n)) { audio.play('whoosh_1', { vol: 0.2, rate: 1.3 }); return; }
    hit.n.ragdoll.pin(hit.key, h.grip);
    h.grab = { n: hit.n, key: hit.key };
    audio.play(pick(['man_1', 'man_3', 'man_5', 'man_7', 'man_9']), { vol: 0.8, rate: hit.n.p.gender === 'f' ? rand(1.25, 1.4) : rand(0.95, 1.1) });
    audio.play('clothing_thud', { vol: 0.4 });
    log(`${esc(fullName(hit.n.p))} is in Krampus' hand.`, 'red');
  }
  release(h) {
    const g = h.grab; h.grab = null;
    if (!g?.n.ragdoll) return;
    const vel = h.vel.clone(); if (vel.length() > 14) vel.setLength(14);
    g.n.ragdoll.unpin(vel);
    if (vel.length() > 3) audio.play('whoosh_2', { vol: 0.6 });
  }
  // an open hand swung into someone knocks them over
  slap(h, now) {
    const speed = h.vel.length();
    if (speed < 2.5 || now < h.slapT) return;
    const hit = this.nearest(h.grip, 0.38);
    if (!hit || !this.limp(hit.n)) return;
    h.slapT = now + 350;
    const dir = h.vel.clone().normalize();
    hit.n.ragdoll.impulse(hit.at, dir, speed * 0.9, 0.6);
    hit.n.ragdoll.wake?.();
    audio.play(speed > 6 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(1, 0.3 + speed * 0.07), rate: rand(0.9, 1.15) });
    if (speed > 5) this.gore.blood.burst(hit.at, Math.min(60, speed * 6), 1 + speed * 0.15, dir, this.floorY);
  }
  impact(n, p, nrm, speed) {
    if (speed < 2.2) { if (speed > 1.2) audio.play('clothing_thud', { vol: 0.35 }); return; }
    audio.play(speed > 6 ? 'harsh_thud' : 'clothing_thud', { vol: Math.min(1, 0.3 + speed * 0.08), rate: rand(0.8, 1.1) });
    const dir = nrm.clone().multiplyScalar(0.6).add(_a.set(rand(-1, 1), 0.3, rand(-1, 1)));
    this.gore.blood.burst(p, Math.min(120, speed * 9), 1 + speed * 0.18, dir, this.floorY);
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
    if (!this.ready || !this.k) return;
    const now = performance.now();
    if (this.view.aspect !== this.camera.aspect) { this.view.aspect = this.camera.aspect; this.view.updateProjectionMatrix(); }
    this.trackHands();
    this.fromPointer(now);
    for (const h of Object.values(this.hand)) {
      // lost from view: hold on for a moment (the tracker misses a frame now and then), then let go
      if (h.active && now - h.seen > (h.src === 'pointer' ? 1e9 : 400)) {
        h.active = false; h.fresh = true; h.closed = h.fist = h.pinch = false;
        if (h.grab) this.release(h);
      }
      if (h.active) h.target.lerp(h.goal, 1 - Math.exp(-dt * 20));
    }
    this.leanFor(dt);
    const k = this.k;
    k.animate(dt, 'idle');
    k.root.updateMatrixWorld(true);
    for (const h of Object.values(this.hand)) {
      if (!h.active) { h.wasClosed = h.on = false; continue; }
      this.drive(h);
      if (!h.on) { h.on = true; h.lastGrip.copy(h.grip); h.vel.set(0, 0, 0); }
      if (dt > 0) h.vel.lerp(_a.subVectors(h.grip, h.lastGrip).divideScalar(dt), 0.5);
      h.lastGrip.copy(h.grip);
      if (h.closed && !h.wasClosed && !h.grab) this.grab(h);
      else if (!h.closed && h.grab) this.release(h);
      else if (!h.closed) this.slap(h, now);
      h.wasClosed = h.closed;
      if (h.grab) h.grab.n.ragdoll?.movePin(h.grip);
    }
    // the eyes go where the body leans
    const cam = this.camera;
    cam.position.copy(k.root.localToWorld(_a.copy(this.eye)));
    cam.rotation.set(PITCH + this.lean.y * 0.25, this.yaw + Math.PI, 0, 'YXZ');
    cam.updateMatrixWorld();
    // they stand where they are; the ones not in a hand flinch while someone is
    const scared = Object.values(this.hand).some(h => h.grab);
    for (const n of this.npcs) {
      n.t += dt;
      if (n.ragdoll) n.ragdoll.update(dt);
      else n.actor.animate(dt, scared ? 'cower' : 'idle', { t: n.t });
    }
    this.gore.update(dt);
    this.drawPreview();
  }
}
