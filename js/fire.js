// Fire for the pit in the lair: rising flame particles (additive), smoke, ember bursts and a flickering light.
// `level` 0..1 is how hard it burns; burning bodies add their own flames through `sources`.
import * as THREE from 'three';

const FLAME = 520, SMOKE = 90;
const HOT = new THREE.Color(0.62, 0.44, 0.14), MID = new THREE.Color(0.52, 0.17, 0.03), COOL = new THREE.Color(0.24, 0.03, 0.01);

function system(n, size, blending, opacity) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3).fill(-999), col = new Float32Array(n * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, opacity, blending, depthWrite: false, sizeAttenuation: true });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
  return { pts, pos, col, vel: new Float32Array(n * 3), life: new Float32Array(n), max: new Float32Array(n).fill(1), next: 0, n };
}

export class Fire {
  constructor(scene, center, radius = 0.9) {
    this.center = center.clone(); this.radius = radius; this.level = 0.25; this.sources = []; this.acc = 0; this.sacc = 0;
    this.flame = system(FLAME, 0.15, THREE.AdditiveBlending, 1);
    this.smoke = system(SMOKE, 0.32, THREE.NormalBlending, 0.22);
    this.light = new THREE.PointLight(0xff6a20, 4, 9, 1.5);
    this.light.position.copy(center).add(new THREE.Vector3(0, 0.9, 0));
    scene.add(this.flame.pts, this.smoke.pts, this.light);
  }
  emit(s, p, vx, vy, vz, life) {
    const i = s.next; s.next = (s.next + 1) % s.n;
    s.pos[i * 3] = p.x; s.pos[i * 3 + 1] = p.y; s.pos[i * 3 + 2] = p.z;
    s.vel[i * 3] = vx; s.vel[i * 3 + 1] = vy; s.vel[i * 3 + 2] = vz;
    s.life[i] = s.max[i] = life;
  }
  // a spray of sparks, e.g. when a body collapses into the coals
  burst(p, n = 60, speed = 3) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, u = Math.random();
      this.emit(this.flame, p, Math.cos(a) * speed * u, speed * (0.6 + Math.random()), Math.sin(a) * speed * u, 0.5 + Math.random() * 0.8);
    }
    for (let k = 0; k < n / 15; k++) this.emit(this.smoke, p, (Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6, 2.5 + Math.random());
  }
  update(dt, t) {
    const c = this.center, L = this.level, tmp = new THREE.Vector3();
    // flames: from the bed of the pit, and from every body on it
    this.acc += dt * (45 + L * 230);
    while (this.acc >= 1) {
      this.acc--;
      const src = this.sources.length && Math.random() < 0.6 ? this.sources[Math.floor(Math.random() * this.sources.length)]() : null;
      if (src) tmp.copy(src).add(new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.15, (Math.random() - 0.5) * 0.35));
      else { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * this.radius * 0.75; tmp.set(c.x + Math.cos(a) * r, c.y + 0.12, c.z + Math.sin(a) * r); }
      this.emit(this.flame, tmp, (Math.random() - 0.5) * 0.4, (0.9 + Math.random() * 1.4) * (0.6 + L * 0.8), (Math.random() - 0.5) * 0.4, 0.3 + Math.random() * (0.3 + L * 0.35));
    }
    this.sacc += dt * (3 + L * 16);
    while (this.sacc >= 1) {
      this.sacc--;
      tmp.set(c.x + (Math.random() - 0.5) * this.radius, c.y + 1.1 + L * 0.6, c.z + (Math.random() - 0.5) * this.radius);
      this.emit(this.smoke, tmp, (Math.random() - 0.5) * 0.7, 0.4 + Math.random() * 0.4, (Math.random() - 0.5) * 0.7, 2 + Math.random() * 1.5);
    }
    this.step(this.flame, dt, (k, out) => {
      // white-yellow at the base, then orange, red and out (additive: black is invisible)
      if (k < 0.3) out.copy(HOT).lerp(MID, k / 0.3); else if (k < 0.65) out.copy(MID).lerp(COOL, (k - 0.3) / 0.35); else out.copy(COOL).multiplyScalar(1 - (k - 0.65) / 0.35);
    }, 1.2);
    this.step(this.smoke, dt, (k, out) => out.setScalar(0.05 + 0.04 * (1 - k)), -0.1);
    this.light.intensity = 2.5 + L * 6 + Math.sin(t * 17) * (0.5 + L) + Math.random() * (0.6 + L * 1.2);
  }
  step(s, dt, color, lift) {
    const out = new THREE.Color();
    for (let i = 0; i < s.n; i++) {
      if (s.life[i] <= 0) continue;
      s.life[i] -= dt;
      if (s.life[i] <= 0) { s.pos[i * 3 + 1] = -999; continue; }
      s.vel[i * 3 + 1] += lift * dt;
      s.vel[i * 3] *= 0.98; s.vel[i * 3 + 2] *= 0.98;
      for (let a = 0; a < 3; a++) s.pos[i * 3 + a] += s.vel[i * 3 + a] * dt;
      color(1 - s.life[i] / s.max[i], out);
      s.col[i * 3] = out.r; s.col[i * 3 + 1] = out.g; s.col[i * 3 + 2] = out.b;
    }
    s.pts.geometry.attributes.position.needsUpdate = true;
    s.pts.geometry.attributes.color.needsUpdate = true;
  }
}
