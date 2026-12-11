// Naughty list generation + portrait rendering of the target's model.
import * as THREE from 'three';
import { MALE_NAMES, FEMALE_NAMES, LAST_NAMES, SINS, ROSTER, TIERS, ARCHETYPES } from './data.js';
import { pick, randi, rand } from './assets.js';
import { Actor } from './actor.js';
import { psxify } from './psx.js';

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
let pr = null;
const cache = new Map();
export async function portrait(model) {
  if (cache.has(model)) return cache.get(model);
  if (!pr) {
    const canvas = document.createElement('canvas'); canvas.width = 76; canvas.height = 96;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1); renderer.setSize(76, 96, false);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1a1412);
    scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const dl = new THREE.DirectionalLight(0xffeedd, 2.2); dl.position.set(1, 2, 3); scene.add(dl);
    const cam = new THREE.PerspectiveCamera(26, 76 / 96, 0.1, 20);
    pr = { renderer, scene, cam, canvas };
  }
  const a = await Actor.create(model, 1.75);
  a.animate(0.016, 'idle');
  pr.scene.add(a.root);
  const head = a.boneWorld('Head');
  pr.cam.position.set(0.35, head.y + 0.02, 1.75); pr.cam.lookAt(0, head.y - 0.18, 0);
  pr.renderer.render(pr.scene, pr.cam);
  const url = pr.canvas.toDataURL();
  pr.scene.remove(a.root);
  cache.set(model, url);
  return url;
}
