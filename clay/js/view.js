// Meshes for organs and bones, kept in "body local" coordinates inside `root`.
import * as THREE from 'three';
const V3 = THREE.Vector3;

function bump(geo, fn) {
  const p = geo.attributes.position, v = new V3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); fn(v); p.setXYZ(i, v.x, v.y, v.z); }
  geo.computeVertexNormals();
  return geo;
}

function makeGeos() {
  const G = {};
  G.brain = bump(new THREE.SphereGeometry(1, 40, 28), v => {
    const n = v.clone().normalize();
    let r = 1 + 0.055 * Math.sin(n.x * 13 + n.y * 7) * Math.sin(n.z * 11 - n.y * 9) + 0.03 * Math.sin(n.y * 23 + n.z * 5);
    r -= 0.16 * Math.exp(-(n.x * n.x) / 0.004) * (n.y > -0.2 ? 1 : 0.2); // the split between halves
    v.copy(n).multiplyScalar(r); v.x *= 0.86; v.y *= 0.78; v.z *= 1.08;
  });
  G.heart = bump(new THREE.SphereGeometry(1, 28, 20), v => {
    if (v.y < 0) { const t = 1 + v.y * 0.55; v.x *= t; v.z *= t; v.y *= 1.25; }
    v.x += 0.12 * Math.max(0, v.y) * Math.sign(v.x) * (Math.abs(v.x) > 0.3 ? 1 : 0);
    v.applyAxisAngle(new V3(0, 0, 1), -0.35);
  });
  G.lung = bump(new THREE.SphereGeometry(1, 24, 18), v => { v.x *= 0.62; v.y *= 1.25; v.z *= 0.78; if (v.y > 0) { v.x *= 1 - v.y * 0.2; v.z *= 1 - v.y * 0.25; } });
  G.liver = bump(new THREE.SphereGeometry(1, 24, 16), v => { v.x *= 1.35; v.y *= 0.58 * (1 - v.x * 0.18); v.z *= 0.82; });
  G.stomach = new THREE.TorusGeometry(0.62, 0.42, 14, 24, Math.PI * 1.05);
  G.stomach.rotateZ(Math.PI * 0.2);
  G.kidney = new THREE.TorusGeometry(0.42, 0.46, 12, 18, Math.PI * 0.95);
  G.kidney.rotateZ(Math.PI * 0.55);
  G.gut = new THREE.TorusKnotGeometry(0.62, 0.17, 160, 12, 3, 7);
  G.gut.scale(1, 0.7, 0.85);
  G.eyeball = new THREE.SphereGeometry(1, 24, 18);
  G.iris = new THREE.SphereGeometry(0.52, 18, 12); G.iris.scale(1, 1, 0.45); G.iris.translate(0, 0, 0.82);
  G.pupil = new THREE.SphereGeometry(0.27, 14, 10); G.pupil.scale(1, 1, 0.4); G.pupil.translate(0, 0, 0.97);
  G.unitSphere = new THREE.SphereGeometry(1, 16, 12);
  G.cyl = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true); G.cyl.translate(0, 0.5, 0);
  G.vert = new THREE.CylinderGeometry(1, 1, 1, 10); G.vert.translate(0, 0.5, 0);
  G.skull = bump(new THREE.SphereGeometry(1, 32, 22, 0, Math.PI * 2, 0, Math.PI * 0.82), v => { v.z *= 1.08; });
  return G;
}

const BONE_COLOR = 0xf1e6cc;

export class AnatomyView {
  constructor() {
    this.G = makeGeos();
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.organs = new Map();   // key -> {mesh, mat, target data}
    this.boneGroup = new THREE.Group();
    this.root.add(this.boneGroup);
    this.boneMat = new THREE.MeshStandardMaterial({ color: BONE_COLOR, roughness: 0.55, metalness: 0, emissive: 0x2a2418 });
    this.skullMat = new THREE.MeshStandardMaterial({ color: BONE_COLOR, roughness: 0.55, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, emissive: 0x2a2418 });
    this.crackMat = new THREE.MeshStandardMaterial({ color: 0xff5a4a, roughness: 0.6, emissive: 0x501008 });
    this.t = 0;
    this.bpm = 70;
    this.beat = 0;
    this.alive = true;
    this.A = null;
  }

  organMesh(o) {
    const G = this.G, d = o.def;
    const mat = new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.45, metalness: 0, emissive: new THREE.Color(d.color).multiplyScalar(0.18) });
    let mesh;
    if (o.type === 'eyes') {
      mesh = new THREE.Group();
      const ball = new THREE.Mesh(G.eyeball, new THREE.MeshStandardMaterial({ color: 0xfbf7f0, roughness: 0.25 }));
      const iris = new THREE.Mesh(G.iris, new THREE.MeshStandardMaterial({ color: 0x2c9e8c, roughness: 0.3 }));
      const pupil = new THREE.Mesh(G.pupil, new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.2 }));
      mesh.add(ball, iris, pupil);
      mesh.userData.parts = { ball, iris, pupil };
      mesh.userData.mats = [ball.material];
    } else {
      mesh = new THREE.Mesh(G[d.geo], mat);
      mesh.userData.mats = [mat];
    }
    mesh.traverse(m => { m.castShadow = false; });
    return { mesh, base: new THREE.Color(d.color), hp: 1 };
  }

  apply(A, instant = false) {
    this.A = A;
    const seen = new Set();
    if (A) for (const o of A.organs) {
      seen.add(o.key);
      let e = this.organs.get(o.key);
      if (!e) {
        e = this.organMesh(o);
        e.pos = o.pos.clone(); e.r = 0.001; e.quat = o.quat.clone();
        this.organs.set(o.key, e); this.root.add(e.mesh);
        e.mesh.visible = this.inner !== false || o.type === 'eyes';
        if (instant) e.r = o.r;
      }
      e.o = o; e.tPos = o.pos.clone(); e.tR = o.r; e.tQuat = o.quat.clone();
      if (instant) { e.pos.copy(o.pos); e.r = o.r; e.quat.copy(o.quat); }
    }
    for (const [k, e] of this.organs) if (!seen.has(k)) { this.root.remove(e.mesh); this.organs.delete(k); }
    this.buildBones(A);
  }

  buildBones(A) {
    for (const c of [...this.boneGroup.children]) { this.boneGroup.remove(c); c.traverse(m => { if (m.geometry && m.userData.own) m.geometry.dispose(); }); }
    if (!A) return;
    const G = this.G;
    for (const b of A.bones) {
      b.meshes = [];
      if (b.type === 'skull') {
        const m = new THREE.Mesh(G.skull, this.skullMat);
        m.position.copy(b.c); m.scale.setScalar(b.r);
        m.quaternion.setFromUnitVectors(new V3(0, 1, 0), b.up);
        m.renderOrder = 4;
        this.boneGroup.add(m); b.meshes.push(m);
      } else if (b.type === 'spine') {
        const pts = b.pts; const step = b.r * 1.55;
        const arc = [0]; for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + pts[i].distanceTo(pts[i - 1]));
        const total = arc[arc.length - 1];
        for (let s = 0; s < total; s += step) {
          let i = 1; while (i < pts.length - 1 && arc[i] < s) i++;
          const t = (s - arc[i - 1]) / (arc[i] - arc[i - 1] || 1);
          const p = pts[i - 1].clone().lerp(pts[i], t);
          const dir = pts[i].clone().sub(pts[i - 1]).normalize();
          const m = new THREE.Mesh(G.vert, this.boneMat);
          m.position.copy(p); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), dir);
          m.scale.set(b.r, step * 0.62, b.r);
          this.boneGroup.add(m); b.meshes.push(m);
        }
      } else if (b.type === 'ribs' || b.type === 'pelvis') {
        const curves = b.type === 'ribs' ? b.curves : [b.pts];
        for (const pts of curves) {
          const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, b.r, 6, false);
          const m = new THREE.Mesh(geo, this.boneMat); m.userData.own = true;
          this.boneGroup.add(m); b.meshes.push(m);
        }
      } else if (b.type === 'limb') {
        b.meshes.push(...this.limbMeshes(b.a, b.b, b.r, this.boneMat));
      }
    }
  }

  limbMeshes(a, b, r, mat) {
    const G = this.G, out = [];
    const d = b.clone().sub(a), L = d.length();
    const m = new THREE.Mesh(G.cyl, mat);
    m.position.copy(a); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()); m.scale.set(r * 0.8, L, r * 0.8);
    const k1 = new THREE.Mesh(G.unitSphere, mat); k1.position.copy(a); k1.scale.setScalar(r * 1.25);
    const k2 = new THREE.Mesh(G.unitSphere, mat); k2.position.copy(b); k2.scale.setScalar(r * 1.25);
    for (const x of [m, k1, k2]) { this.boneGroup.add(x); out.push(x); }
    return out;
  }

  // fracture visuals
  breakBone(b, rot, pivot) {
    if (b.type === 'limb') {
      for (const m of b.meshes) this.boneGroup.remove(m);
      const mid = b.a.clone().lerp(b.b, 0.5);
      const gap = b.b.clone().sub(b.a).normalize().multiplyScalar(b.r * 0.5);
      const near = this.limbMeshes(b.a, mid.clone().sub(gap), b.r, this.crackMat);
      const far = this.limbMeshes(mid.clone().add(gap), b.b, b.r, this.crackMat);
      b.meshes = [...near, ...far];
      return far;
    }
    for (const m of b.meshes) m.material = b.type === 'skull' ? this.skullMat : this.crackMat;
    if (b.type === 'skull') { this.skullMat.color.set(0xff8a70); }
    return [];
  }

  setOrganHealth(key, hp) {
    const e = this.organs.get(key); if (!e) return;
    e.hp = hp;
    const grey = new THREE.Color(0x3b2622);
    for (const m of e.mesh.userData.mats) {
      m.color.copy(e.base).lerp(grey, 1 - Math.max(0, hp) * 0.85 - (hp <= 0 ? 0.15 : 0));
      if (m.emissive) m.emissive.copy(m.color).multiplyScalar(hp > 0 ? 0.15 : 0.02);
    }
  }

  resetHealth() {
    for (const [, e] of this.organs) {
      e.hp = 1;
      for (const m of e.mesh.userData.mats) { m.color.copy(e.base); if (m.emissive) m.emissive.copy(e.base).multiplyScalar(0.18); }
      if (e.mesh.userData.parts) e.mesh.userData.parts.ball.material.color.set(0xfbf7f0);
    }
    this.skullMat.color.set(BONE_COLOR);
    this.alive = true;
  }

  setInnerVisible(on) {
    this.inner = on;
    this.boneGroup.visible = on;
    for (const [, e] of this.organs) e.mesh.visible = on || e.o.type === 'eyes';
  }

  update(dt) {
    this.t += dt;
    const k = 1 - Math.exp(-dt * 7);
    if (this.alive) this.beat += dt * this.bpm / 60;
    const ph = this.beat % 1;
    const pulse = this.alive ? (Math.exp(-((ph - 0.08) ** 2) / 0.002) * 0.12 + Math.exp(-((ph - 0.3) ** 2) / 0.003) * 0.07) : 0;
    const breath = this.alive ? Math.sin(this.t * 1.6) * 0.06 : 0;
    for (const [, e] of this.organs) {
      e.pos.lerp(e.tPos, k); e.r += (e.tR - e.r) * k; e.quat.slerp(e.tQuat, k);
      const m = e.mesh, type = e.o.type, dead = e.hp <= 0;
      m.position.copy(e.pos); m.quaternion.copy(e.quat);
      let s = e.r;
      if (!dead && (type === 'heart' || type === 'heart2')) s *= 1 + pulse;
      if (!dead && type === 'lungs') s *= 1 + breath;
      if (dead && type !== 'eyes') s *= 0.82;
      m.scale.setScalar(s);
      if (type === 'eyes') {
        const blink = !this.alive ? 0.12 : ((this.t + (e.o.side > 0 ? 0 : 0.03)) % 4.2 < 0.12 ? 0.15 : 1);
        m.scale.set(s, s * (dead ? 0.15 : blink), s);
        const P = m.userData.parts;
        P.pupil.visible = this.alive && !dead;
        P.iris.material.color.set(dead || !this.alive ? 0x5a5550 : 0x2c9e8c);
      }
    }
  }
}
