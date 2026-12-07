// Blood particles & screen effects (code-driven effects, no textures/models).
import * as THREE from 'three';
import { rand } from './assets.js';

const MAX = 7000;
export class Blood {
  constructor(scene) {
    this.pos = new Float32Array(MAX * 3); this.vel = new Float32Array(MAX * 3); this.floor = new Float32Array(MAX); this.live = new Uint8Array(MAX);
    this.col = new Float32Array(MAX * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.mat = new THREE.PointsMaterial({ size: 0.07, vertexColors: true, sizeAttenuation: true });
    this.points = new THREE.Points(this.geo, this.mat); this.points.frustumCulled = false;
    this.pos.fill(-9999);
    scene.add(this.points);
    this.head = 0; this.emitters = [];
  }
  clear() { this.pos.fill(-9999); this.live.fill(0); this.emitters = []; this.geo.attributes.position.needsUpdate = true; }
  burst(p, n = 40, power = 3, dir = null, floorY = 0) {
    for (let k = 0; k < n; k++) {
      const i = this.head; this.head = (this.head + 1) % MAX;
      this.pos[i * 3] = p.x + rand(-0.05, 0.05); this.pos[i * 3 + 1] = p.y + rand(-0.05, 0.05); this.pos[i * 3 + 2] = p.z + rand(-0.05, 0.05);
      let vx = rand(-1, 1), vy = rand(0.2, 1.4), vz = rand(-1, 1);
      if (dir) { vx = vx * 0.6 + dir.x * 1.6; vy = vy * 0.6 + dir.y * 1.2 + 0.4; vz = vz * 0.6 + dir.z * 1.6; }
      const s = power * rand(0.4, 1.1);
      this.vel[i * 3] = vx * s; this.vel[i * 3 + 1] = vy * s; this.vel[i * 3 + 2] = vz * s;
      this.floor[i] = floorY + 0.012; this.live[i] = 1;
      const d = rand(0.25, 0.55); this.col[i * 3] = d; this.col[i * 3 + 1] = 0; this.col[i * 3 + 2] = rand(0, 0.03);
    }
    this.geo.attributes.color.needsUpdate = true;
  }
  // continuous spray (neck stump etc.)
  spray(getPos, dur, rate, floorY, dirFn) { this.emitters.push({ getPos, t: dur, rate, floorY, dirFn, acc: 0 }); }
  update(dt) {
    for (const e of this.emitters) {
      e.t -= dt; e.acc += dt * e.rate;
      const n = Math.floor(e.acc); e.acc -= n;
      if (n > 0) this.burst(e.getPos(), n, 2.2 * Math.min(1, e.t + 0.3), e.dirFn ? e.dirFn() : new THREE.Vector3(0, 1.4, 0), e.floorY);
    }
    this.emitters = this.emitters.filter(e => e.t > 0);
    const P = this.pos, V = this.vel;
    for (let i = 0; i < MAX; i++) {
      if (!this.live[i]) continue;
      V[i * 3 + 1] -= 9.8 * dt;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
      if (P[i * 3 + 1] <= this.floor[i]) { P[i * 3 + 1] = this.floor[i]; this.live[i] = 0; }
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

export class Snow {
  constructor(scene, n = 2500) {
    this.n = n; this.pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { this.pos[i * 3] = rand(-40, 40); this.pos[i * 3 + 1] = rand(0, 25); this.pos[i * 3 + 2] = rand(-40, 40); }
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(this.geo, new THREE.PointsMaterial({ color: 0xdde4ff, size: 0.07, sizeAttenuation: true, fog: true }));
    // keep flakes right next to the camera from ballooning into big squares
    this.points.material.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n  gl_PointSize = min(gl_PointSize, 3.0);'); };
    this.points.frustumCulled = false; scene.add(this.points);
  }
  update(dt, center) {
    const P = this.pos, t = performance.now() * 0.001;
    for (let i = 0; i < this.n; i++) {
      P[i * 3 + 1] -= dt * (1.2 + (i % 7) * 0.12);
      P[i * 3] += Math.sin(t + i) * dt * 0.3;
      let dx = P[i * 3] - center.x, dz = P[i * 3 + 2] - center.z;
      if (dx > 40) P[i * 3] -= 80; else if (dx < -40) P[i * 3] += 80;
      if (dz > 40) P[i * 3 + 2] -= 80; else if (dz < -40) P[i * 3 + 2] += 80;
      if (P[i * 3 + 1] < 0) P[i * 3 + 1] += 25;
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

let shake = 0;
export function addShake(v) { shake = Math.min(1, shake + v); }
export function applyShake(camera, dt) {
  if (shake <= 0) return;
  camera.position.x += rand(-1, 1) * shake * 0.15; camera.position.y += rand(-1, 1) * shake * 0.15;
  shake = Math.max(0, shake - dt * 2.5);
}
export function bloodFlash(strength = 0.8) {
  const el = document.getElementById('bloodflash');
  el.style.transition = 'none'; el.style.opacity = strength;
  requestAnimationFrame(() => { el.style.transition = 'opacity 0.6s'; el.style.opacity = 0; });
}
