import * as THREE from 'three';
import { Clay } from './clay.js';
import { analyze, describe, ORGAN_DEFS, BONE_DEFS, ORGAN_ORDER, BONE_ORDER, DEFAULT_CFG } from './anatomy.js';
import { AnatomyView } from './view.js';
import { Lab, WEAPONS } from './lab.js';
import { sfx, sound, unlockAudio } from './audio.js';
import { loadImage, segment, symmetry, makeShape, buildModel, drawPreview } from './photo.js';

const $ = id => document.getElementById(id);
const V3 = THREE.Vector3;

// ---------------------------------------------------------------- renderer + scene
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const BG_STUDIO = new THREE.Color(0x231915), BG_LAB = new THREE.Color(0x1f2a2c);
scene.background = BG_STUDIO.clone();
scene.fog = new THREE.Fog(0x231915, 14, 40);
const FOG_STUDIO = [14, 40], FOG_LAB = [30, 85];
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);

scene.add(new THREE.HemisphereLight(0xfff1e0, 0x3a2a22, 1.15));
const key = new THREE.DirectionalLight(0xfff0dc, 2.3);
key.position.set(4, 9, 6); key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
key.shadow.bias = -0.0008; key.shadow.normalBias = 0.02;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x9fe9ff, 0.9); rim.position.set(-5, 3, -6); scene.add(rim);

// studio: a turntable under the clay
const studio = new THREE.Group(); scene.add(studio);
const stand = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.18, 48), new THREE.MeshStandardMaterial({ color: 0x5b3f30, roughness: 0.7 }));
stand.receiveShadow = true; studio.add(stand);
const standFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.5, 1.6, 24), new THREE.MeshStandardMaterial({ color: 0x3c2a21, roughness: 0.8 }));
studio.add(standFoot);

// ---------------------------------------------------------------- clay
const clay = new Clay(6);
const clayColor = new THREE.Color(0xd9835a);
const clayMat = new THREE.MeshStandardMaterial({ color: clayColor.clone(), roughness: 0.72, metalness: 0, transparent: true, opacity: 1 });
const sculptMesh = new THREE.Mesh(clay.geo, clayMat);
sculptMesh.castShadow = true; sculptMesh.renderOrder = 10;
scene.add(sculptMesh);

// brush cursor: a ring on the clay (and its mirror image)
const ringGeo = new THREE.RingGeometry(0.9, 1, 48);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false });
const rings = [new THREE.Mesh(ringGeo, ringMat), new THREE.Mesh(ringGeo, ringMat.clone())];
rings[1].material.opacity = 0.35;
for (const r of rings) { r.renderOrder = 20; r.visible = false; scene.add(r); }
const hover = { x: 0, y: 0, on: false, dirty: false };
function placeRings(point, normal) {
  const show = point && state.mode === 'sculpt' && state.tool !== 'turn';
  rings[0].visible = !!show; rings[1].visible = !!show && clay.mirror && Math.abs(point.x) > state.size * 0.3;
  if (!show) return;
  const n = normal.clone().normalize();
  rings[0].position.copy(point).addScaledVector(n, 0.01);
  rings[0].quaternion.setFromUnitVectors(new V3(0, 0, 1), n);
  rings[1].position.set(-point.x, point.y, point.z).addScaledVector(new V3(-n.x, n.y, n.z), 0.01);
  rings[1].quaternion.setFromUnitVectors(new V3(0, 0, 1), new V3(-n.x, n.y, n.z));
  for (const r of rings) r.scale.setScalar(state.size);
  ringMat.color.set(state.tool === 'carve' ? 0xff9a7a : state.tool === 'smooth' ? 0x9fe9ff : 0xffffff);
}

const view = new AnatomyView();
scene.add(view.root);

const state = {
  mode: 'sculpt', tool: 'grab', testTool: 'grab', size: 0.42, force: 0.5, xray: false, cfg: { ...DEFAULT_CFG },
};
let A = null;

// ---------------------------------------------------------------- UI helpers
const ui = {
  clayColor,
  pop(world, text, cls = '') {
    const p = world.clone().project(camera);
    if (p.z > 1) return;
    const el = document.createElement('div');
    el.className = 'pop ' + cls; el.textContent = text;
    el.style.left = ((p.x * 0.5 + 0.5) * innerWidth) + 'px';
    el.style.top = ((-p.y * 0.5 + 0.5) * innerHeight + (Math.random() - 0.5) * 24) + 'px';
    $('pops').appendChild(el);
    setTimeout(() => el.remove(), 1400);
  },
  shakeAmt: 0,
  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); },
  died(cause, st) {
    const d = $('death');
    const bits = [];
    if (st.hits) bits.push(`${st.hits} hard hit${st.hits === 1 ? '' : 's'} (worst ${st.maxImpact.toFixed(1)} m/s)`);
    if (st.punctures) bits.push(`${st.punctures} puncture${st.punctures === 1 ? '' : 's'}`);
    if (st.fractures) bits.push(`${st.fractures} broken bone${st.fractures === 1 ? '' : 's'}`);
    const took = bits.length ? ` and took ${bits.length > 1 ? bits.slice(0, -1).join(', ') + ' and ' + bits.at(-1) : bits[0]}` : '';
    d.innerHTML = `<h2>It died</h2><p>${cause}. It survived ${st.time.toFixed(1)} s${took}.</p>
      <div class="btns"><button type="button" class="on" id="dRevive">Revive</button><button type="button" id="dSculpt">Back to sculpt</button><button type="button" id="dClose">Keep playing</button></div>`;
    d.hidden = false;
    $('dRevive').onclick = () => { d.hidden = true; startLab(); };
    $('dSculpt').onclick = () => { d.hidden = true; setMode('sculpt'); };
    $('dClose').onclick = () => { d.hidden = true; };
  },
};
const lab = new Lab(scene, view, clayMat, ui);

let hintTimer = 0;
function hint(text, ms = 4200) {
  const h = $('hint'); h.textContent = text; h.classList.remove('off');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => h.classList.add('off'), ms);
}

// ---------------------------------------------------------------- anatomy
const rc = new THREE.Raycaster();
function rayFromInside(origin, dir) {
  rc.set(origin, dir); rc.far = 20;
  clayMat.side = THREE.DoubleSide;
  const hits = rc.intersectObject(sculptMesh, false);
  clayMat.side = THREE.FrontSide;
  return hits.length ? hits[0].point : null;
}
function recompute(instant = false, quick = false) {
  const t0 = performance.now();
  try {
    A = analyze(clay.pos, clay.idx, clay.nrm, state.cfg, rayFromInside, quick ? 30 : 46);
  } catch (err) { console.error(err); }
  view.apply(A, instant);
  renderInfo();
  lastAnatomyMs = performance.now() - t0;
}
let lastAnatomyMs = 0, anatomyDirty = false;
let anatomyDue = 0, anatomyQuick = false;
function scheduleAnatomy(delay = 120, quick = false) { anatomyDirty = true; anatomyQuick = quick; anatomyDue = performance.now() + delay; }

function renderInfo() {
  const box = $('info');
  if (state.mode === 'test' || !A) { box.innerHTML = ''; return; }
  box.innerHTML = describe(A).map(([k, v]) => `<span>${k} <b>${v}</b></span>`).join('');
}

function updateStand() {
  const bb = new THREE.Box3().setFromBufferAttribute(clay.geo.attributes.position);
  stand.position.y = bb.min.y - 0.1;
  standFoot.position.y = stand.position.y - 0.88;
  const w = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
  stand.scale.setScalar(Math.max(0.6, Math.min(1.5, w * 0.55)));
}

// ---------------------------------------------------------------- camera orbit
const orbit = {
  target: new V3(0, 0, 0), r: 4.6, th: 0.0, ph: 1.32, tgtGoal: new V3(), follow: true,
  apply() {
    const s = Math.sin(this.ph);
    camera.position.set(this.target.x + this.r * s * Math.sin(this.th), this.target.y + this.r * Math.cos(this.ph), this.target.z + this.r * s * Math.cos(this.th));
    if (ui.shakeAmt > 0.001) camera.position.add(new V3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(ui.shakeAmt * 0.25));
    camera.lookAt(this.target);
  },
  rotate(dx, dy) { this.th -= dx * 0.008; this.ph = Math.max(0.12, Math.min(state.mode === 'test' ? 1.52 : 2.95, this.ph - dy * 0.008)); },
  zoom(f) { this.r = Math.max(state.mode === 'test' ? 3 : 1.6, Math.min(state.mode === 'test' ? 45 : 12, this.r * f)); },
};

let viewFrac = 1;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 55 : 42;
  const dockH = $('dock').offsetHeight, topH = $('top').offsetHeight;
  document.documentElement.style.setProperty('--dockh', dockH + 'px');
  // centre the picture in the space between the top bar and the dock
  const shift = Math.max(0, (dockH - topH) / 2);
  viewFrac = Math.max(0.35, (h - dockH - topH) / h);
  // in the lab, nudge the picture right of the vitals panel on narrow screens
  const vit = $('vitals');
  const sx = state.mode === 'test' && !vit.hidden && w < 900 ? -vit.offsetWidth * 0.42 : 0;
  camera.setViewOffset(w, h, sx, shift, w, h);
  camera.updateProjectionMatrix();
}
function fitCamera() {
  clay.geo.computeBoundingSphere();
  const bs = clay.geo.boundingSphere;
  orbit.target.copy(bs.center);
  const half = THREE.MathUtils.degToRad(camera.fov / 2);
  const tv = Math.tan(half) * viewFrac, th = Math.tan(half) * camera.aspect;
  orbit.r = Math.max(2.2, bs.radius * 1.12 / Math.sin(Math.atan(Math.min(tv, th))));
}
addEventListener('resize', resize);

// ---------------------------------------------------------------- input
const ptrs = new Map();
let gesture = null;
const ndc = new THREE.Vector2();
function rayAt(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  rc.setFromCamera(ndc, camera); rc.far = 100;
  return rc;
}
// two fingers drag the world under them: the camera moves, the creature stays.
// in the lab it slides along the ground, in the studio along the screen.
function startPan(x, y) {
  const plane = state.mode === 'test'
    ? new THREE.Plane(new V3(0, 1, 0), -orbit.target.y)
    : new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new V3()), orbit.target);
  const anchor = planePoint(x, y, plane);
  if (!anchor) return { type: 'orbit' };
  return { type: 'pan', plane, anchor };
}
function panTo(g, x, y) {
  const q = planePoint(x, y, g.plane);
  if (!q) return;
  const d = g.anchor.clone().sub(q);
  if (d.length() > 8) d.setLength(8);
  orbit.target.add(d);
  if (state.mode === 'test') {
    orbit.target.x = Math.max(-58, Math.min(58, orbit.target.x));
    orbit.target.z = Math.max(-58, Math.min(58, orbit.target.z));
  } else if (orbit.target.length() > 6) orbit.target.setLength(6);
  orbit.apply();
}
function startPinch() {
  const [a, b] = [...ptrs.values()];
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  return { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mx0: mx, my0: my, moving: false };
}
function hitClay(x, y) {
  clay.geo.computeBoundingSphere();
  const h = rayAt(x, y).intersectObject(sculptMesh, false);
  return h.length ? h[0] : null;
}
function planePoint(x, y, plane) {
  const out = new V3();
  return rayAt(x, y).ray.intersectPlane(plane, out) ? out : null;
}

canvas.addEventListener('pointerdown', e => {
  unlockAudio();
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
  if (ptrs.size === 2) {
    if (gesture && gesture.type === 'sculpt') cancelStroke();
    if (gesture && gesture.type === 'grab') lab.grabEnd();
    gesture = startPinch();
    placeRings(null);
    return;
  }
  if (ptrs.size > 2) return;
  const x = e.clientX, y = e.clientY;
  if (state.mode === 'sculpt' && state.tool !== 'turn') {
    const h = hitClay(x, y);
    if (h) { beginStroke(h, x, y); return; }
  } else if (state.mode === 'test' && lab.active) {
    if (state.testTool === 'grab') {
      const h = lab.pick(rayAt(x, y));
      if (h) {
        const n = camera.getWorldDirection(new V3());
        gesture = { type: 'grab', plane: new THREE.Plane().setFromNormalAndCoplanarPoint(n, h.point) };
        lab.grabStart(h.point);
        return;
      }
    } else { gesture = { type: 'tap', id: e.pointerId }; return; }
  }
  gesture = { type: 'orbit' };
  // double tap on empty space frames the creature again
  const now = performance.now();
  if (now - lastEmptyTap < 320 && state.mode !== 'test') { fitCamera(); lastEmptyTap = 0; } else lastEmptyTap = now;
});
let lastEmptyTap = 0;

canvas.addEventListener('pointermove', e => {
  hover.x = e.clientX; hover.y = e.clientY; hover.on = e.pointerType === 'mouse'; hover.dirty = true;
  const p = ptrs.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (!gesture) return;
  if (gesture.type === 'pinch' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (gesture.d > 0 && d > 0) orbit.zoom(gesture.d / d);
    gesture.d = d;
    // the fingers have to travel a bit before it counts as moving, so a plain pinch only zooms
    if (!gesture.moving && Math.hypot(mx - gesture.mx0, my - gesture.my0) > 14) {
      gesture.moving = true;
      if (state.mode === 'test' && orbit.follow) { orbit.follow = false; $('follow').classList.remove('on'); }
      const p = startPan(mx, my); gesture.plane = p.plane; gesture.anchor = p.anchor;
    }
    if (gesture.moving && gesture.anchor) panTo(gesture, mx, my); else orbit.apply();
  } else if (gesture.type === 'orbit') {
    orbit.rotate(dx, dy);
  } else if (gesture.type === 'tap') {
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 12) gesture = { type: 'orbit' };
  } else if (gesture.type === 'sculpt') {
    gesture.x = e.clientX; gesture.y = e.clientY;
    if (state.tool === 'grab') {
      const q = planePoint(e.clientX, e.clientY, gesture.plane);
      if (q) {
        const d = q.sub(gesture.start); clay.moveGrab(d.x, d.y, d.z); gesture.moved = true;
        rings[0].position.copy(gesture.start).add(d); rings[1].position.set(-rings[0].position.x, rings[0].position.y, rings[0].position.z);
      }
      if (performance.now() - gesture.lastAnat > Math.max(450, lastAnatomyMs * 5)) { gesture.lastAnat = performance.now(); scheduleAnatomy(0, true); }
    }
  } else if (gesture.type === 'grab') {
    const q = planePoint(e.clientX, e.clientY, gesture.plane);
    if (q) lab.grabMove(q);
  }
});

function endPointer(e) {
  const p = ptrs.get(e.pointerId); if (!p) return;
  ptrs.delete(e.pointerId);
  if (!gesture) return;
  if (gesture.type === 'pinch') {
    gesture = ptrs.size === 1 ? { type: 'orbit' } : null;
    return;
  }
  if (gesture.type === 'sculpt') endStroke();
  else if (gesture.type === 'grab') lab.grabEnd();
  else if (gesture.type === 'tap' && e.type === 'pointerup') {
    const r = rayAt(p.x, p.y);
    if (state.testTool === 'hammer') lab.hammer(r); else lab.fire(state.testTool, r);
  }
  gesture = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointerleave', () => { hover.on = false; placeRings(null); });
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', e => { e.preventDefault(); orbit.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
canvas.addEventListener('contextmenu', e => e.preventDefault());

function beginStroke(h, x, y) {
  clay.pushUndo();
  gesture = { type: 'sculpt', x, y, moved: false, lastAnat: performance.now() };
  if (state.tool === 'grab') {
    const n = camera.getWorldDirection(new V3());
    gesture.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, h.point);
    gesture.start = h.point.clone();
    clay.beginGrab(h.point, state.size);
    placeRings(h.point, h.face.normal);
  }
  sfx.sculpt();
}
function cancelStroke() {
  placeRings(null);
  if (state.tool === 'grab') clay.stroke = null;
  clay.undo();
  gesture = null;
}
function endStroke() {
  if (state.tool === 'grab') clay.endGrab();
  placeRings(null); hover.dirty = true;
  updateStand();
  scheduleAnatomy(30);
  scheduleSave();
}
function brushTick(dt) {
  if (state.mode === 'sculpt' && hover.dirty && !(gesture && gesture.type === 'sculpt')) {
    hover.dirty = false;
    const h = hover.on ? hitClay(hover.x, hover.y) : null;
    placeRings(h && h.point, h && h.face.normal);
  }
  if (!gesture || gesture.type !== 'sculpt' || state.tool === 'grab') return;
  // re-aim when the finger moved (and now and then, as the clay grows under it)
  gesture.aim = (gesture.aim || 0) + 1;
  if (!gesture.hit || gesture.x !== gesture.hx || gesture.y !== gesture.hy || gesture.aim % 4 === 0) {
    gesture.hit = hitClay(gesture.x, gesture.y) || gesture.hit; gesture.hx = gesture.x; gesture.hy = gesture.y;
  }
  const h = gesture.hit;
  if (!h) return;
  placeRings(h.point, h.face.normal);
  const f = state.force;
  if (state.tool === 'add') clay.inflate(h.point, state.size, f * 0.55 * dt, h.face.normal);
  else if (state.tool === 'carve') clay.inflate(h.point, state.size, -f * 0.45 * dt, h.face.normal);
  else if (state.tool === 'smooth') clay.smooth(h.point, state.size, Math.min(1, f * 6 * dt));
  gesture.ticks = (gesture.ticks || 0) + dt;
  if (gesture.ticks > 0.5) { gesture.ticks = 0; scheduleAnatomy(0, true); sfx.sculpt(); }
}

// ---------------------------------------------------------------- modes
function setXray(on) {
  state.xray = on;
  clayMat.opacity = on ? 0.3 : 1;
  clayMat.depthWrite = !on;
  clayMat.needsUpdate = true;
  view.setInnerVisible(on);
  $('xray').classList.toggle('on', on);
}
function startLab() {
  recompute(true);
  lab.start(clay, A, state.cfg);
  lab.setFirm(+$('firm').value);
  orbit.target.copy(lab.c);
}
function setMode(m) {
  const prev = state.mode;
  if (m === prev && m !== 'test') return;
  state.mode = m;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('p-sculpt').hidden = m !== 'sculpt';
  $('p-anatomy').hidden = m !== 'anatomy';
  $('p-test').hidden = m !== 'test';
  $('vitals').hidden = m !== 'test';
  placeRings(null);
  $('death').hidden = true;
  if (m === 'test') {
    sculptMesh.visible = false; studio.visible = false;
    scene.background.copy(BG_LAB); scene.fog.color.copy(BG_LAB); [scene.fog.near, scene.fog.far] = FOG_LAB;
    orbit.follow = true; $('follow').classList.add('on');
    startLab();
    orbit.r = 10; orbit.ph = 1.18; orbit.th = 0.35;
    hint('Drag the creature to throw it · one finger turns the camera · two fingers move and zoom', 5000);
  } else {
    if (prev === 'test') {
      lab.stop();
      view.root.matrix.identity(); view.root.matrixWorldNeedsUpdate = true;
      clayMat.color.copy(clayColor);
      sculptMesh.visible = true; studio.visible = true;
      scene.background.copy(BG_STUDIO); scene.fog.color.copy(BG_STUDIO); [scene.fog.near, scene.fog.far] = FOG_STUDIO;
      key.position.set(4, 9, 6); key.target.position.set(0, 0, 0);
      orbit.ph = 1.32;
      recompute(true);
      requestAnimationFrame(() => { resize(); fitCamera(); });
    }
    if (m === 'anatomy') { setXray(true); hint('Tap organs and bones to add or remove them · they rearrange to fit the body'); }
    else hint('Drag on the clay to sculpt · one finger beside it turns · two fingers move and zoom · double-tap to frame');
  }
  renderInfo();
  requestAnimationFrame(resize);
}

// ---------------------------------------------------------------- UI wiring
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { unlockAudio(); setMode(b.dataset.mode); });
document.querySelectorAll('#sculptTools button').forEach(b => b.onclick = () => {
  state.tool = b.dataset.tool;
  document.querySelectorAll('#sculptTools button').forEach(x => x.classList.toggle('on', x === b));
  const tips = { grab: 'Pull: drag clay out to make limbs, heads and tails', add: 'Add: hold to build up clay', carve: 'Carve: hold to dig in', smooth: 'Smooth: rub to even out lumps', turn: 'Turn: one finger rotates the view' };
  hint(tips[state.tool], 2600);
});
document.querySelectorAll('#testTools button').forEach(b => b.onclick = () => {
  state.testTool = b.dataset.tool;
  document.querySelectorAll('#testTools button').forEach(x => x.classList.toggle('on', x === b));
  const w = WEAPONS[state.testTool];
  hint(state.testTool === 'grab' ? 'Drag the creature and let go to throw it' : state.testTool === 'hammer' ? 'Tap to smash with the hammer' : `Tap to stab with the ${w.name.toLowerCase()}`, 2600);
});
$('size').oninput = e => { state.size = +e.target.value; };
$('force').oninput = e => { state.force = +e.target.value; };
$('mirror').onclick = () => { clay.mirror = !clay.mirror; $('mirror').classList.toggle('on', clay.mirror); hint(clay.mirror ? 'Mirror on: both sides change together' : 'Mirror off', 1800); };
$('undo').onclick = () => { if (clay.undo()) { updateStand(); scheduleAnatomy(0); scheduleSave(); sfx.pop(); } };
$('newClay').onclick = () => { clay.pushUndo(); clay.reset(); updateStand(); scheduleAnatomy(0); scheduleSave(); sfx.pop(); };
$('xray').onclick = () => setXray(!state.xray);
$('snd').onclick = () => { unlockAudio(); sound.on = !sound.on; $('snd').classList.toggle('on', sound.on); };
$('snd').classList.toggle('on', sound.on);
$('drop').onclick = () => lab.active && lab.drop();
$('launch').onclick = () => lab.active && lab.launch();
$('spikes').onclick = () => { lab.setSpikes(!lab.spikesOn); $('spikes').classList.toggle('on', lab.spikesOn); if (lab.spikesOn) hint('Spike bed on the floor · try Launch', 2600); };
$('slowmo').onclick = () => { lab.timeScale = lab.timeScale < 1 ? 1 : 0.25; $('slowmo').classList.toggle('on', lab.timeScale < 1); };
$('reset').onclick = () => { $('death').hidden = true; startLab(); sfx.pop(); };
$('firm').oninput = e => lab.setFirm(+e.target.value);
$('follow').onclick = () => { orbit.follow = !orbit.follow; $('follow').classList.toggle('on', orbit.follow); };

function chipHTML(key, def, color) {
  return `<button type="button" data-k="${key}" class="${state.cfg[key] ? 'on' : ''}"><span class="dot" style="background:${color}"></span>${def.name}</button>`;
}
function renderChips() {
  $('organChips').innerHTML = ORGAN_ORDER.map(k => chipHTML(k, ORGAN_DEFS[k], '#' + new THREE.Color(ORGAN_DEFS[k].color).getHexString())).join('');
  $('boneChips').innerHTML = BONE_ORDER.map(k => chipHTML(k, BONE_DEFS[k], '#f1e6cc')).join('');
  document.querySelectorAll('#organChips button, #boneChips button').forEach(b => b.onclick = () => {
    const k = b.dataset.k; state.cfg[k] = !state.cfg[k];
    b.classList.toggle('on', state.cfg[k]);
    sfx.pop();
    recompute(false); scheduleSave();
  });
}

const SHAPES = [
  { id: 'ball', name: 'Plain ball', note: 'Start from scratch' },
  { id: 'biped', name: 'Walker', note: 'Head, two arms, two legs' },
  { id: 'quad', name: 'Four-legger', note: 'Long body, head and tail' },
  { id: 'worm', name: 'Worm', note: 'Long and limbless' },
  { id: 'star', name: 'Star', note: 'Five arms, no head' },
  { id: 'squid', name: 'Squid', note: 'Big head, many tentacles' },
];
const COLORS = [0xd9835a, 0xb9a48e, 0x8fb08a, 0x7e9ec9, 0xd98fb0, 0x6b5a50];
function buildShape(id) {
  clay.pushUndo();
  const m = clay.mirror; clay.mirror = true;
  clay.reset();
  if (id === 'biped') {
    clay.pullAt([0, 1, 0], 0.5, [0, 0.85, 0]);
    clay.pullAt([0, 1.85, 0], 0.42, [0, 0.6, 0]);
    clay.bulb([0, 2.05, 0], 0.5, 0.025, 22);
    clay.pullAt([1, 0.25, 0], 0.34, [0.95, -0.15, 0]);
    clay.bulb([1.45, 0.12, 0], 0.3, 0.02, 8);
    clay.pullAt([0.5, -0.86, 0], 0.34, [0.1, -1.0, 0]);
    clay.bulb([0.6, -1.5, 0], 0.3, 0.02, 8);
    clay.smoothAll(0.3, 2);
  } else if (id === 'quad') {
    clay.pullAt([0, 0, 1], 0.95, [0, 0, 1.0]);
    clay.pullAt([0, 0, -1], 0.95, [0, 0, -1.0]);
    clay.smoothAll(0.4, 3);
    clay.pullAt([0.5, -0.85, 1.1], 0.36, [0.05, -1.05, 0]);
    clay.pullAt([0.5, -0.85, -1.1], 0.36, [0.05, -1.05, 0]);
    clay.pullAt([0, 0.45, 1.95], 0.46, [0, 1.0, 1.0]);
    clay.bulb([0, 1.3, 2.75], 0.5, 0.025, 20);
    clay.pullAt([0, 0.3, -2.0], 0.24, [0, 0.6, -1.6]);
    clay.smoothAll(0.3, 2);
  } else if (id === 'worm') {
    clay.pullAt([0, 0, 1], 1.1, [0, 0, 2.3]);
    clay.pullAt([0, 0, -1], 1.1, [0, 0, -2.3]);
    clay.smoothAll(0.4, 4);
  } else if (id === 'star') {
    clay.pullAt([0, 1, 0], 1.0, [0, -0.85, 0]);
    clay.mirror = false;
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2;
      clay.pullAt([Math.sin(a), 0, Math.cos(a)], 0.36, [Math.sin(a) * 1.1, 0, Math.cos(a) * 1.1]);
    }
    clay.smoothAll(0.3, 2);
  } else if (id === 'squid') {
    clay.bulb([0, 0.4, 0], 0.9, 0.02, 10);
    clay.mirror = false;
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + 0.3;
      clay.pullAt([Math.sin(a) * 0.55, -1, Math.cos(a) * 0.55], 0.24, [Math.sin(a) * 0.35, -1.2, Math.cos(a) * 0.35]);
    }
    clay.smoothAll(0.3, 2);
  }
  clay.mirror = m;
  clay.changed();
  orbit.th = 0.55; orbit.ph = 1.25;
  updateStand(); recompute(false); scheduleSave(); sfx.pop(); fitCamera();
}
function renderSheet() {
  $('shapeList').innerHTML = SHAPES.map(s => `<button type="button" data-s="${s.id}"><b>${s.name}</b><small>${s.note}</small></button>`).join('') +
    `<div style="grid-column:1/-1" class="sub">Clay colour</div><div style="grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap">${COLORS.map(c => `<button type="button" data-c="${c}" aria-label="Clay colour" style="width:44px;padding:0;background:#${new THREE.Color(c).getHexString()}"></button>`).join('')}</div>`;
  document.querySelectorAll('#shapeList [data-s]').forEach(b => b.onclick = () => { $('sheet').hidden = true; buildShape(b.dataset.s); });
  document.querySelectorAll('#shapeList [data-c]').forEach(b => b.onclick = () => { setClayColor(+b.dataset.c); scheduleSave(); });
}
function setClayColor(c) { clayColor.set(c); clayMat.color.set(c); state.color = c; }
$('shapes').onclick = () => { $('sheet').hidden = false; };
$('sheetClose').onclick = () => { $('sheet').hidden = true; };
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').hidden = true; };

// ---------------------------------------------------------------- picture -> creature
const pic = { src: null, seg: null, view: 'side', busy: false };
$('fromPic').onclick = () => { $('picFile').value = ''; $('picFile').click(); };
$('picFile').onchange = async () => {
  const f = $('picFile').files && $('picFile').files[0]; if (!f) return;
  try {
    pic.src = await loadImage(f);
  } catch (err) { hint(err.message || 'That picture could not be opened', 3000); return; }
  $('sheet').hidden = true;
  $('pic').hidden = false;
  const cv = $('picCv'), k = pic.src.w / pic.src.h;
  cv.width = 640; cv.height = Math.round(Math.max(260, Math.min(520, 640 / k)));
  cutPicture(true);
};
function setPicView(v) {
  pic.view = v;
  document.querySelectorAll('#pic .seg button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
}
function cutPicture(guessView) {
  pic.seg = segment(pic.src.data, +$('picTol').value);
  drawPreview($('picCv'), pic.src, pic.seg);
  const note = $('picNote');
  const ok = pic.seg.frac > 0.015 && pic.seg.frac < 0.96;
  if (guessView && ok) setPicView(symmetry(pic.seg) > 0.8 ? 'front' : 'side');
  note.classList.toggle('bad', !ok);
  note.textContent = ok ? 'The green line shows what becomes clay. Move the slider if it cut off too much or too little.'
    : 'Could not find a creature. Try the slider, or a picture with a plain background.';
  $('picGo').disabled = !ok;
}
$('picTol').oninput = () => { if (pic.src) cutPicture(false); };
document.querySelectorAll('#pic .seg button').forEach(b => b.onclick = () => setPicView(b.dataset.v));
$('picCancel').onclick = () => { $('pic').hidden = true; };
$('pic').onclick = e => { if (e.target === $('pic')) $('pic').hidden = true; };
$('picGo').onclick = () => {
  if (pic.busy || !pic.seg) return;
  pic.busy = true; $('picGo').disabled = true; $('picGo').textContent = 'Shaping…';
  setTimeout(() => {
    try {
      const S = makeShape(pic.seg, pic.view);
      clay.pushUndo();
      buildModel(S, clay);
      clay.changed();
      $('pic').hidden = true;
      if (state.mode !== 'sculpt') setMode('sculpt');
      // look at it the way the picture shows it
      orbit.th = pic.view === 'side' ? -Math.PI / 2 : 0; orbit.ph = 1.35;
      updateStand(); recompute(false); scheduleSave(); sfx.pop(); fitCamera();
      hint('Here it is. Fix anything with Pull, Add, Carve and Smooth · Undo brings the old one back', 4200);
    } catch (err) {
      console.error(err);
      hint('That picture did not work out. Try another one', 3000);
    }
    pic.busy = false; $('picGo').disabled = false; $('picGo').textContent = 'Make it';
  }, 40);
};

// ---------------------------------------------------------------- vitals panel
let vitalsAll = false;
$('vmore').onclick = () => { vitalsAll = !vitalsAll; $('vmore').classList.toggle('on', vitalsAll); $('vmore').setAttribute('aria-expanded', vitalsAll); renderVitals(); };
function renderVitals() {
  if (state.mode !== 'test' || !lab.active) return;
  const s = lab.status();
  const st = $('vstate');
  st.textContent = s.alive ? (s.crit ? 'Critical' : 'Alive') : 'Dead';
  st.className = s.alive ? (s.crit ? 'crit' : '') : 'dead';
  $('vbpm').textContent = s.alive ? (s.bpm ? `${Math.round(s.bpm)} bpm` : 'no pulse') : s.cause;
  const rows = [];
  const bar = (name, frac, cls = '', always = false) => {
    const f = Math.max(0, Math.min(1, frac));
    if (!vitalsAll && !always && f >= 0.999) return;
    const c = cls + (f <= 0 ? ' gone' : f < 0.5 ? ' hurt' : '');
    rows.push(`<div class="vb ${c}"><span>${name}</span><i><b style="width:${(f * 100).toFixed(0)}%"></b></i></div>`);
  };
  bar('Blood', s.blood / 100, 'blood', true);
  if (s.had.lungs && s.oxygen < 100) bar('Oxygen', s.oxygen / 100, '', true);
  if (s.toxins > 0) bar('Toxins', 1 - s.toxins / 40, '', true);
  for (const o of s.organs) {
    const side = o.key.endsWith('L') ? ' L' : o.key.endsWith('R') ? ' R' : '';
    bar((o.type === 'eyes' ? 'Eye' : o.def.name) + side, o.hp / o.max);
  }
  let limbHp = 0, limbMax = 0, broken = 0;
  for (const b of s.bones) {
    if (b.type === 'limb') { limbHp += b.hp; limbMax += b.max; if (b.broken) broken++; continue; }
    bar(b.def.name, b.hp / b.max, 'bone');
  }
  if (limbMax) bar(broken ? `Limbs (${broken} broken)` : 'Limb bones', broken ? Math.min(limbHp / limbMax, 0.49) : limbHp / limbMax, 'bone');
  if (!s.organs.length && vitalsAll) rows.push('<div class="vb"><span>No organs: just clay</span></div>');
  $('vbars').innerHTML = rows.join('');
  const t = s.stats;
  $('vstats').innerHTML = `Hits ${t.hits} · hardest ${t.maxImpact.toFixed(1)} m/s<br>Stabs ${t.punctures} · through ${t.through} · fractures ${t.fractures}`;
}

// ---------------------------------------------------------------- save / load
const KEY = 'clayborn.v2', OLD_KEY = 'clayborn.v1';
function b64(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) {
  const bin = atob(s); const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Float32Array(u8.buffer);
}
function snapshot() {
  return { pos: b64(clay.pos), cfg: state.cfg, color: state.color || 0xd9835a };
}
let saveTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(snapshot())); } catch (_) {} }, 600);
}
function load(data) {
  if (!data) { try { data = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem(OLD_KEY) || 'null'); } catch (_) { data = null; } }
  if (!data) return false;
  try {
    if (data.pos) clay.setPositions(unb64(data.pos));
    if (data.cfg) state.cfg = { ...DEFAULT_CFG, ...data.cfg };
    if (data.color) setClayColor(data.color);
    return true;
  } catch (_) { return false; }
}

// ---------------------------------------------------------------- loop
let last = performance.now(), vitalsT = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state.mode === 'test') {
    lab.update(dt);
    if (lab.active) {
      key.position.set(lab.c.x + 4, 9, lab.c.z + 6); key.target.position.set(lab.c.x, 0, lab.c.z);
    }
    if (lab.active && orbit.follow) {
      orbit.tgtGoal.copy(lab.c); orbit.tgtGoal.y = Math.max(0.8, Math.min(6, orbit.tgtGoal.y));
      orbit.target.lerp(orbit.tgtGoal, 1 - Math.exp(-dt * 3));
    }
    vitalsT -= dt; if (vitalsT <= 0) { vitalsT = 0.15; renderVitals(); }
  } else {
    brushTick(dt);
    if (anatomyDirty && now >= anatomyDue && !(gesture && gesture.type === 'sculpt' && !anatomyQuick)) { anatomyDirty = false; recompute(false, anatomyQuick); updateStand(); }
  }
  ui.shakeAmt *= Math.exp(-dt * 9);
  view.update(dt);
  orbit.apply();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function start(data) {
  const restored = load(data);
  renderChips(); renderSheet();
  updateStand();
  recompute(true);
  setXray(false);
  resize(); fitCamera();
  hint('Drag on the clay to sculpt · one finger beside it turns · two fingers move and zoom', 5000);
  requestAnimationFrame(frame);
}
const hot = window.claude && window.claude.hot;
if (hot) { try { hot.snapshot(() => snapshot()); } catch (_) {} }
if (hot && hot.ready) hot.ready(d => start(d && d.pos ? d : null)); else start(null);
window.__clay = { clay, lab, state, get A() { return A; }, setMode, buildShape, recompute, orbit, renderer, scene, camera };
