// Persistent progress (per-browser convenience; the game works without it).
const KEY = 'krampus-naughty-list-v1';
const DEFAULT = () => ({
  coal: 150,
  weapons: ['dagger'],
  weapon: 'dagger',
  tools: [],
  skins: ['Character_Monster_04'],
  skin: 'Character_Monster_04',
  cars: ['Car4'],
  car: 'Car4',
  kills: 0,
  jobs: 0,
  crossed: [],      // names crossed off forever
  list: null,       // current naughty list
  listNo: 1,
});
export const save = {
  data: DEFAULT(),
  load() { try { const s = localStorage.getItem(KEY); if (s) this.data = Object.assign(DEFAULT(), JSON.parse(s)); } catch (e) { } return this.data; },
  write() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { } },
  reset() { this.data = DEFAULT(); this.write(); },
  has(tool) { return this.data.tools.includes(tool); },
};
