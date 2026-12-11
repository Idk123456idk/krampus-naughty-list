// Naughty list generation + portrait rendering of the target's model.
import * as THREE from 'three';
import { MALE_NAMES, FEMALE_NAMES, LAST_NAMES, SINS, ROSTER, TIERS, ARCHETYPES } from './data.js';
import { pick, randi, rand } from './assets.js';
import { Actor } from './actor.js';

function person(type, lastName) {
  const female = Math.random() < 0.5;
  let pool = type === 'monster' ? ROSTER.monster : ROSTER[`${type}_${female ? 'f' : 'm'}`] || ROSTER[`civ_${female ? 'f' : 'm'}`];
  const model = pick(pool);
  const g = type === 'monster' ? 'x' : female ? 'f' : 'm';
  const first = type === 'monster' ? pick(['The Butcher', 'Old Nick', 'Mr. Jingles', 'The Stocking Stuffer', 'Ugly Hans', 'The Chimney Man', 'Frostbite', 'Gutter Santa']) : pick(female ? FEMALE_NAMES : MALE_NAMES);
  return { first, last: type === 'monster' ? '' : (lastName || pick(LAST_NAMES)), gender: g, model, type };
}

export function makeJob(tier, houses, usedHouses) {
  const houseCount = houses.length;
  const T = TIERS[tier];
  const type = pick(T.types);
  const p = person(type);
  let house; do { house = randi(0, houseCount - 1); } while (usedHouses.has(house) && usedHouses.size < houseCount);
  usedHouses.add(house);
  const nExtra = randi(T.extras[0], T.extras[1]);
  const extras = [];
  for (let k = 0; k < nExtra; k++) extras.push(person(pick(T.extraTypes), Math.random() < 0.7 ? p.last : null));
  const A = ARCHETYPES[type];
  return {
    id: Math.random().toString(36).slice(2, 9), tier, ...p,
    age: type === 'monster' ? '???' : randi(19, 78),
    sin: pick(SINS[tier]),
    bounty: Math.round(rand(T.bounty[0], T.bounty[1]) / 5) * 5,
    address: houses[house].name,
    house, extras, done: false, failed: false,
    label: A.label,
    asleep: Math.random() < (tier <= 2 ? 0.45 : 0.25),
  };
}

// Free roam: a household for any house in the county. Harder households only show up once you could take them on
// the list (canTier), and they are rarer.
export function makeFreeHouse(index, houses, canTier) {
  const weights = { 1: 5, 2: 4, 3: 2, 4: 1, 5: 0.5 };
  const tiers = Object.keys(weights).map(Number).filter(t => canTier(t));
  let roll = Math.random() * tiers.reduce((s, t) => s + weights[t], 0), tier = tiers[0] || 1;
  for (const t of tiers) { if ((roll -= weights[t]) <= 0) { tier = t; break; } }
  const job = makeJob(tier, houses, new Set());
  job.house = index; job.address = houses[index].name;
  return job;
}

export function makeList(houses, listNo) {
  const used = new Set();
  const jobs = [];
  // harder lists over time, but always a mix
  const base = Math.min(3, 1 + Math.floor((listNo - 1) / 2));
  const tiers = [1, Math.max(1, base), 2, Math.min(5, base + 1), 3, 4, 5].slice(0, 7);
  tiers.sort((a, b) => a - b);
  for (const t of tiers) jobs.push(makeJob(t, houses, used));
  return jobs;
}

// a random person of a type (civ, doc, police, ...), for people met outside
export const randomPerson = (type) => person(type);

export const fullName = (p) => p.last ? `${p.first} ${p.last}` : p.first;

// ---- portraits ---------------------------------------------------------------
// Drawn with the game's own renderer into a small off-screen target. (A second renderer meant a second WebGL
// context with its own copy of every character texture, which phones run out of memory for.)
const PW = 76, PH = 96;
let pr = null, renderer = null;
const cache = new Map();
export function usePortraitRenderer(r) { renderer = r; }
export async function portrait(model) {
  if (cache.has(model)) return cache.get(model);
  if (!renderer) return '';
  if (!pr) {
    // an sRGB target stores the colours the way a screen shows them, like the old renderer's canvas did
    const rt = new THREE.WebGLRenderTarget(PW, PH, { colorSpace: THREE.SRGBColorSpace });
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1a1412);
    scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const dl = new THREE.DirectionalLight(0xffeedd, 2.2); dl.position.set(1, 2, 3); scene.add(dl);
    const cam = new THREE.PerspectiveCamera(26, PW / PH, 0.1, 20);
    const canvas = document.createElement('canvas'); canvas.width = PW; canvas.height = PH;
    pr = { rt, scene, cam, canvas, ctx: canvas.getContext('2d'), px: new Uint8Array(PW * PH * 4) };
  }
  const a = await Actor.create(model, 1.75);
  a.animate(0.016, 'idle');
  pr.scene.add(a.root);
  const head = a.boneWorld('Head');
  pr.cam.position.set(0.35, head.y + 0.02, 1.75); pr.cam.lookAt(0, head.y - 0.18, 0);
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(pr.rt);
  renderer.render(pr.scene, pr.cam);
  renderer.readRenderTargetPixels(pr.rt, 0, 0, PW, PH, pr.px);
  renderer.setRenderTarget(before);
  pr.scene.remove(a.root);
  // the pixels come back bottom row first
  const img = pr.ctx.createImageData(PW, PH);
  for (let y = 0; y < PH; y++) {
    const row = pr.px.subarray((PH - 1 - y) * PW * 4, (PH - y) * PW * 4);
    img.data.set(row, y * PW * 4);
  }
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  pr.ctx.putImageData(img, 0, 0);
  const url = pr.canvas.toDataURL();
  cache.set(model, url);
  return url;
}
