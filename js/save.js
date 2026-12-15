// Persistent progress (per-browser convenience; the game works without it).
// v2: the slow economy and the four upgrade paths. Every save starts again from zero.
const KEY = 'krampus-naughty-list-v2';
const OLD_KEYS = ['krampus-naughty-list-v1'];
const DEFAULT = () => ({
  coal: 0,
  weapons: ['dagger'],
  weapon: 'dagger',
  tools: [],
  upgrades: { health: 0, stealth: 0, damage: 0, speed: 0 },
  skins: ['Character_Monster_04'],
  skin: 'Character_Monster_04',
  cars: ['Car4'],
  car: 'Car4',
  kills: 0,
  copKills: 0,
  jobs: 0,
  crossed: [],      // names crossed off forever
  list: null,       // current naughty list
  listNo: 1,
  heat: 0,          // the wanted level (see wanted.js): what the police know, kept for the whole save
  sack: [],         // bodies packed in the sack and not yet burned at the lair
  burned: 0,
  bodiesFound: 0,
  arrests: 0,
});
export const save = {
  data: DEFAULT(),
  load() {
    try {
      for (const k of OLD_KEYS) localStorage.removeItem(k);
      const s = localStorage.getItem(KEY);
      if (s) { const d = JSON.parse(s); this.data = Object.assign(DEFAULT(), d); this.data.upgrades = Object.assign(DEFAULT().upgrades, d.upgrades); }
    } catch (e) { }
    return this.data;
  },
  write() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { } },
  reset() { this.data = DEFAULT(); this.write(); },
  has(tool) { return this.data.tools.includes(tool); },
  level(id) { return this.data.upgrades[id] || 0; },
};
