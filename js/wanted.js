// The wanted level: what the police know about Krampus, kept for the whole save. After every night they go over
// the scenes he left behind. Bodies they find, officers that never came back, witnesses, phone calls and arrests
// all add heat; the more heat, the more stars, and the harder the police come at him next time.
// Bodies packed in the sack are never found, as long as they are burned at the lair before the police get the sack.
// People run down by the van don't count: nobody can say who was driving.
import { save } from './save.js';

export const STARS = [0, 12, 30, 55, 90, 140];   // heat needed for each star
export const MAX_STARS = STARS.length - 1;
export const HEAT = { body: 4, cop: 8, witness: 3, call: 3, card: 2, busted: 12, downed: 6, seized: 4 };

export function stars(heat = save.data.heat || 0) {
  let s = 0;
  while (s < MAX_STARS && heat >= STARS[s + 1]) s++;
  return s;
}
export const starText = (s = stars()) => '★'.repeat(s) + '☆'.repeat(MAX_STARS - s);
// 0..1 of the way to the next star (1 at the top)
export function toNext(heat = save.data.heat || 0) {
  const s = stars(heat);
  return s >= MAX_STARS ? 1 : (heat - STARS[s]) / (STARS[s + 1] - STARS[s]);
}

// How the police come at Krampus with s stars.
export function police(s = stars()) {
  return {
    s,
    arrive: 40 - s * 5,                         // seconds from a call to the door being kicked in
    swatFrom: [2, 2, 1, 1, 0, 0][s],            // first indoor wave that is SWAT
    waveGap: 1 - s * 0.09,                      // time between waves
    extra: Math.floor((s + 1) / 2),             // extra officers per wave inside, extra cruisers outside
    aim: s * 0.03, gunDmg: 1 + s * 0.14, fireRate: 1 - s * 0.08,
    hp: 1 + s * 0.15,
    carSpeed: s * 0.07,                         // cruiser top speed, on top of the chase's own build-up
    plating: s >= 2 ? Math.min(3, s - 1) : 0,   // armour plates bolted on: heavier in a shove
    ram: 1 + s * 0.22,                          // damage their rams do to the van
    lead: 1 + s * 0.35,                         // how far ahead of the van they aim
    near: s * 14,                               // cruisers turn up this much closer
    footSwat: s >= 3,                           // SWAT gets out of the cruisers instead of patrol officers
    loseDist: 170 + s * 12, loseTime: 15 + s * 3,
  };
}
export function describe(s = stars()) {
  if (!s) return 'Nobody is looking for you. Yet.';
  const p = police(s), bits = [`police arrive in ${p.arrive}s`];
  if (p.swatFrom === 0) bits.push('SWAT from the first wave'); else if (p.swatFrom === 1) bits.push('SWAT from the second wave');
  bits.push(`cruisers +${Math.round(p.carSpeed * 100)}% faster`);
  if (p.plating) bits.push('armour-plated cruisers');
  bits.push(`rams hit ${Math.round((p.ram - 1) * 100)}% harder`, `officers shoot ${Math.round((p.gunDmg - 1) * 100)}% harder`);
  if (p.footSwat) bits.push('SWAT on the street');
  return bits.join(' · ');
}

// ---- the sack ----------------------------------------------------------------------------------------
export const sackSize = () => save.has('sack') ? 6 : 3;
export const sackRoom = () => sackSize() - (save.data.sack || []).length;
// put a kill record's body in the sack; false if it's full
export function pack(job, rec, name, cop = false, model = null, height = 1.75) {
  const d = save.data;
  d.sack ||= [];
  if (d.sack.length >= sackSize()) return false;
  d.sack.push({ name, cop: !!cop, night: job?.id || 0, model, height });
  if (rec) rec.packed = true;
  save.write();
  return true;
}
export function burn() {
  const d = save.data, n = (d.sack || []).length;
  d.burned = (d.burned || 0) + n; d.sack = [];
  save.write();
  return n;
}

// ---- the investigation ---------------------------------------------------------------------------------
// After the night (busted: arrested; downed: Krampus was put down). Returns the police report's rows
// ([label, heat]), and the heat before and after. Arrested or put down, the sack is seized with whatever is in it.
export function investigate(job, { busted = false, downed = false } = {}) {
  const d = save.data, before = d.heat || 0, rows = [];
  let heat = 0;
  const add = (label, h) => { rows.push([label, h]); heat += h; };
  const kills = job?.kills || [], seized = busted || downed;
  const tonight = (job?.id && (d.sack || []).filter(s => s.night === job.id)) || [];
  const found = kills.filter(k => !k.cop && !k.van && (!k.packed || seized));
  const cops = kills.filter(k => k.cop);
  const runDown = kills.filter(k => k.van && !k.cop).length;
  const hidden = kills.filter(k => k.packed && !k.cop).length;
  if (found.length) add(`Bodies found (${found.length})`, found.length * HEAT.body);
  if (cops.length) add(`Officers killed (${cops.length})`, cops.length * HEAT.cop);
  const witnesses = (job?.escaped || []).length;
  if (witnesses) add(`Witnesses who got away (${witnesses})`, witnesses * HEAT.witness);
  if (job?.calls) add(`Calls to the police (${job.calls})`, job.calls * HEAT.call);
  if (job?.cards) add(`Calling cards left (${job.cards})`, job.cards * HEAT.card);
  if (busted) add('Arrested at the scene', HEAT.busted);
  if (downed) add('Put down by the police', HEAT.downed);
  if (seized) {
    const old = (d.sack || []).filter(s => !tonight.includes(s));
    if (old.length) add(`Unburned bodies in the seized sack (${old.length})`, old.length * HEAT.seized);
    if ((d.sack || []).length) d.sack = [];
  } else if (hidden) rows.push([`Packed in the sack (${hidden}) - never found`, 0]);
  if (runDown) rows.push([`Run down by the van (${runDown}) - nobody saw the driver`, 0]);
  if (job?.anonCalls) rows.push([`Hit-and-run calls (${job.anonCalls}) - no description`, 0]);
  // Heat only cools after a clean job: a name crossed off tonight and nothing at all for the police to go on.
  // Driving out and straight back (or a night of doing nothing) changes nothing.
  if (heat === 0 && before > 0 && !seized && (job?.crossed || []).length) {
    const cool = Math.min(before, Math.max(3, Math.round(before * 0.15)));
    add('A clean job - the trail goes cold', -cool);
  }
  d.heat = Math.max(0, before + heat);
  d.bodiesFound = (d.bodiesFound || 0) + found.length;
  if (busted) d.arrests = (d.arrests || 0) + 1;
  save.write();
  return { rows, before, after: d.heat, from: stars(before), to: stars(d.heat) };
}
