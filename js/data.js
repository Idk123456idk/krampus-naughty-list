// Static game data: names, sins, roster, weapons, tools. All text – no assets generated here.

export const MALE_NAMES = ['Gary', 'Todd', 'Brent', 'Derek', 'Chad', 'Randall', 'Doug', 'Kevin', 'Marty', 'Dale', 'Lyle', 'Hank', 'Clint', 'Wade', 'Neil', 'Rodney', 'Carl', 'Barry', 'Glen', 'Russ', 'Stuart', 'Vince', 'Floyd', 'Ernie', 'Dwayne', 'Mitch', 'Kurt', 'Lance', 'Gordon', 'Howard', 'Otis', 'Leland', 'Duane', 'Ricky', 'Terrence', 'Milo', 'Jasper', 'Felix', 'Bert', 'Norman'];
export const FEMALE_NAMES = ['Karen', 'Debra', 'Linda', 'Sharon', 'Tammy', 'Brenda', 'Cheryl', 'Darlene', 'Trish', 'Wendy', 'Rhonda', 'Gail', 'Bev', 'Joanne', 'Patty', 'Lorraine', 'Connie', 'Marla', 'Stacy', 'Denise', 'Becky', 'Holly', 'Ivy', 'Noelle', 'Carol', 'Gloria', 'Mildred', 'Agnes', 'Vera', 'Trudy', 'Doreen', 'Phyllis', 'Rosalind', 'Kim', 'Tina', 'Shelly', 'Bonnie', 'Faye', 'Opal', 'Ruth'];
export const LAST_NAMES = ['Hollister', 'Pruitt', 'Vandermeer', 'Kowalski', 'Grubb', 'Thistlewood', 'McAllister', 'Dunbar', 'Fenwick', 'Haskett', 'Lumley', 'Mortimer', 'Ostrander', 'Pickering', 'Quimby', 'Rasmussen', 'Slocum', 'Tidwell', 'Underhill', 'Voss', 'Whitlock', 'Yarborough', 'Zane', 'Blevins', 'Crandall', 'Dabney', 'Eckhart', 'Folger', 'Gribble', 'Holloway', 'Ingram', 'Jessup', 'Kimball', 'Lockwood', 'Merriweather', 'Nesbitt', 'Pemberton', 'Ridley', 'Stroud', 'Treadwell', 'Winterbottom', 'Frost', 'Hargrove', 'Mulligan'];
export const STREETS = ['Holly Lane', 'Mistletoe Court', 'Evergreen Drive', 'Candlewick Way', 'Tinsel Row', 'Frostfall Circle', 'Wreath Avenue', 'Chimney Hill', 'Snowdrift Lane', 'Silent Night Court', 'Yule Log Road'];

export const SINS = {
  1: ['Re-gifted grandma\'s fruitcake. Again.', 'Never returns shopping carts.', 'Tells kids Santa is "just Dad".', 'Steals the neighbors\' newspaper every morning.', 'Leaves the lights up until July.', 'Spoiled the ending of every movie this year.', 'Kicks snowmen over on the walk home.', 'Took the last cookie and denied it.'],
  2: ['Ran over the neighbor\'s cat and blamed the snowplow.', 'Fakes charity donations for the tax write-off.', 'Poisoned the HOA president\'s hedges.', 'Screams at retail workers every Black Friday.', 'Sold a dying puppy to a family on Christmas Eve.', 'Stole presents from the church toy drive.', 'Cheated on spouse at the office party. Twice.'],
  3: ['Botched three surgeries "on purpose, for fun".', 'Burned down a warehouse for the insurance money.', 'Sells fake medicine to the elderly.', 'Left a patient to die so he could make his tee time.', 'Dumped toxic sludge in the town reservoir.', 'Evicted an orphanage the week before Christmas.'],
  4: ['Shot an unarmed man and got paid leave.', 'Plants evidence on whoever annoys him.', 'Runs a protection racket on the toy stores.', 'Beat a homeless man for sleeping near the precinct.', 'Sells seized drugs back to the dealers.', 'Lost a suspect "down the stairs". Six times.'],
  5: ['Has a basement nobody comes back up from.', 'Wears the faces of the people who wronged it.', 'Ate the last mall Santa.', 'Hunts carolers for sport.', 'Keeps a freezer full of postmen.', 'Thinks it can take your place on the list.'],
};

// Model roster per category (files under assets/characters/<name>.glb). Female_01 has no texture and is excluded.
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const pad = (n) => String(n).padStart(2, '0');
export const ROSTER = {
  civ_m: [...range(1, 16).map(n => `Character_${pad(n)}`), 'Character_29', 'Character_30', 'Character_31', 'Character_32'],
  civ_f: [...range(2, 16).map(n => `Character_Female_${pad(n)}`), 'Character_29_Female', 'Character_30_Female', 'Character_31_Female', 'Character_32_Female', 'Character_33_Female'],
  police_m: ['Character_17_Police', 'Character_18_Police', 'Character_19_Police', 'Character_20_Police', 'Character_21_Police', 'Character_22_Police'],
  police_f: ['Character_17_Female_Police', 'Character_18_Female_Police', 'Character_19_Female_Police', 'Character_20_Female_Police', 'Character_25_Female_Police', 'Character_26_Female_Police'],
  fire_m: ['Character_23_Firefighter', 'Character_24_Firefighter'],
  fire_f: ['Character_21_Female_Firefighter', 'Character_22_Female_Firefighter'],
  doc_m: ['Character_25_Doctor', 'Character_26_Doctor'],
  doc_f: ['Character_23_Female_Doctor', 'Character_24_Female_Doctor'],
  hazmat_m: ['Character_27_HM', 'Character_28_HM'],
  hazmat_f: ['Character_27_Female_HM', 'Character_28_Female_HM'],
  monster: ['Character_Killer', 'Character_Killer_01', 'Character_Killer_02', 'Character_Killer_03', 'Character_Killer_05', 'Character_Killer_06', 'Character_Killer_07', 'Character_Monster', 'Character_Monster_01', 'Character_Monster_02', 'Character_Monster_03', 'Character_Monster_05'],
};

// Archetypes: hp, damage they deal, perception, behaviour
export const ARCHETYPES = {
  civ: { label: 'Civilian', hp: 60, courage: 0.15, armed: false, melee: 4, sight: 1.0, speed: 2.9 },
  doc: { label: 'Doctor', hp: 70, courage: 0.25, armed: false, melee: 5, sight: 1.1, speed: 3.0 },
  hazmat: { label: 'Hazmat Worker', hp: 110, courage: 0.4, armed: false, melee: 8, sight: 0.9, speed: 2.7 },
  fire: { label: 'Firefighter', hp: 150, courage: 0.7, armed: false, melee: 12, sight: 1.0, speed: 3.1 },
  police: { label: 'Police Officer', hp: 120, courage: 0.9, armed: true, melee: 8, sight: 1.25, speed: 3.1, gunDmg: 14 },
  monster: { label: 'Rival Monster', hp: 320, courage: 1.0, armed: false, melee: 22, sight: 1.3, speed: 3.4 },
};

export const TIERS = {
  1: { label: 'Mildly Naughty', bounty: [60, 110], extras: [0, 1], types: ['civ'], extraTypes: ['civ'], req: null },
  2: { label: 'Naughty', bounty: [130, 220], extras: [1, 2], types: ['civ', 'doc'], extraTypes: ['civ'], req: null },
  3: { label: 'Very Naughty', bounty: [260, 420], extras: [1, 3], types: ['doc', 'hazmat', 'fire'], extraTypes: ['civ', 'doc'], req: { tool: 'lockpicks', text: 'Requires Lockpick Set (house is locked up tight)' } },
  4: { label: 'Wicked', bounty: [520, 820], extras: [2, 3], types: ['police'], extraTypes: ['civ', 'police'], req: { tool: 'hide', text: 'Requires Thick Hide (they shoot back)' } },
  5: { label: 'Irredeemable', bounty: [1100, 1900], extras: [2, 3], types: ['monster'], extraTypes: ['civ', 'police'], req: { power: 70, text: 'Requires a weapon with 70+ damage' } },
};

// Weapons. file: assets/weapons/<file>.glb  len: in-hand length in meters  grip: fraction from handle end
export const WEAPONS = [
  { id: 'dagger', name: 'Rusty Dagger', file: 'dagger', price: 0, dmg: 30, rate: 0.55, reach: 1.1, len: 0.42, grip: 0.18, kind: 'stab', desc: 'Short, quiet, intimate. Krampus\' oldest friend.' },
  { id: 'wrench', name: 'Pipe Wrench', file: 'Wrench', price: 140, dmg: 36, rate: 0.75, reach: 1.2, len: 0.45, grip: 0.15, kind: 'blunt', desc: 'Loosens bolts. And teeth.' },
  { id: 'hammer', name: 'Claw Hammer', file: 'Hammer', price: 220, dmg: 42, rate: 0.7, reach: 1.15, len: 0.4, grip: 0.15, kind: 'blunt', desc: 'Every problem looks like a skull.' },
  { id: 'saw', name: 'Bone Saw', file: 'Saw', price: 420, dmg: 48, rate: 0.85, reach: 1.3, len: 0.62, grip: 0.1, kind: 'saw', decap: 0.35, desc: 'Back and forth. Back and forth. Back and forth.' },
  { id: 'shovel', name: 'Grave Shovel', file: 'Shovel', price: 520, dmg: 52, rate: 0.95, reach: 1.7, len: 1.15, grip: 0.12, kind: 'blunt', desc: 'Kill them and bury them with the same tool.' },
  { id: 'axe', name: 'Wood Axe', file: 'Axe', price: 750, dmg: 62, rate: 0.95, reach: 1.5, len: 0.88, grip: 0.12, kind: 'chop', decap: 0.3, desc: 'For chopping Christmas trees. And families.' },
  { id: 'pickaxe', name: 'Pickaxe', file: 'Pickaxe', price: 950, dmg: 68, rate: 1.05, reach: 1.5, len: 0.9, grip: 0.12, kind: 'stab', desc: 'Mines for coal. Finds it in their chest.' },
  { id: 'mace', name: 'Spiked Mace', file: 'mace', price: 1250, dmg: 74, rate: 1.0, reach: 1.4, len: 0.8, grip: 0.12, kind: 'blunt', desc: 'Medieval problem solving.' },
  { id: 'sawedoff', name: 'Sawed-Off Shotgun', file: 'Shotgun_SawedOff', price: 1500, dmg: 85, rate: 1.4, reach: 6.0, len: 0.7, grip: 0.3, kind: 'gun', gun: true, desc: 'Loud. Very loud. Everyone in the house will hear it.' },
  { id: 'katana', name: 'Katana', file: 'katana', price: 1800, dmg: 80, rate: 0.6, reach: 1.7, len: 1.0, grip: 0.16, kind: 'slash', decap: 0.55, desc: 'Fast and clean. Heads come off easy.' },
  { id: 'spear', name: 'Boar Spear', file: 'spear', price: 2000, dmg: 78, rate: 0.85, reach: 2.4, len: 1.9, grip: 0.3, kind: 'stab', desc: 'Pin them to the drywall.' },
  { id: 'warhammer', name: 'War Hammer', file: 'war_hammer', price: 2600, dmg: 105, rate: 1.25, reach: 1.6, len: 1.1, grip: 0.12, kind: 'blunt', desc: 'Turns people into paste.' },
  { id: 'doubleaxe', name: 'Executioner\'s Axe', file: 'double_axe', price: 3400, dmg: 115, rate: 1.15, reach: 1.7, len: 1.05, grip: 0.12, kind: 'chop', decap: 0.7, desc: 'Built for necks.' },
  { id: 'halberd', name: 'Halberd', file: 'halberd', price: 4200, dmg: 120, rate: 1.2, reach: 2.6, len: 2.1, grip: 0.3, kind: 'chop', decap: 0.5, desc: 'Reach out and remove someone.' },
  { id: 'zwei', name: 'Krampus Greatsword', file: 'zweinhander', price: 6000, dmg: 150, rate: 1.3, reach: 2.0, len: 1.5, grip: 0.12, kind: 'slash', decap: 0.85, desc: 'The last thing the naughtiest ever see.' },
];

export const TOOLS = [
  { id: 'lockpicks', name: 'Lockpick Set', price: 300, desc: 'Enter silently through the back door. Required for Very Naughty targets.' },
  { id: 'muffler', name: 'Bell Muffler', price: 250, desc: 'Wrap your chains and bells. Footsteps make half the noise.' },
  { id: 'hide', name: 'Thick Hide', price: 650, desc: '+60 max HP. Required to survive Wicked (armed) targets.' },
  { id: 'hide2', name: 'Iron Hide', price: 1600, needs: 'hide', desc: '+80 more max HP. Bullets just make you angrier.' },
  { id: 'shield', name: 'Riot Shield (on back)', price: 1100, desc: 'Halves gunfire damage.' },
  { id: 'hooves', name: 'Cloven Hooves', price: 700, desc: '+25% movement speed. They can\'t outrun you.' },
  { id: 'cutter', name: 'Wire Cutters', price: 400, desc: 'Cut the phone line on entry. Victims can\'t call the police.' },
  { id: 'sack', name: 'Bigger Sack', price: 900, desc: '+25% bounty from every job.' },
  { id: 'chains', name: 'Snow Chains', price: 350, desc: 'Your van drives 30% faster.' },
];

export const SKINS = [
  { id: 'Character_Monster_04', name: 'Krampus', price: 0 },
  { id: 'Character_Killer_04', name: 'The Mangled', price: 400 },
  { id: 'Character_Killer_05', name: 'Pig Mask', price: 600 },
  { id: 'Character_Killer', name: 'The Farmer', price: 800 },
  { id: 'Character_Monster_03', name: 'The Pale One', price: 1200 },
  { id: 'Character_Killer_06', name: 'The Clown', price: 1500 },
  { id: 'Character_Monster', name: 'The Long Man', price: 2500 },
];

export const CARS = [
  { id: 'Car4', name: 'Krampus Van', price: 0 },
  { id: 'Car6', name: 'The Burnout', price: 500 },
  { id: 'Car7', name: '1920s Hearse', price: 1200 },
  { id: 'Car2', name: 'Unmarked Sedan', price: 900 },
];

// Kill flavour text. {n} = victim first name
export const KILL_TEXT = {
  stab: ['You punch the blade into {n}\'s gut and drag it upward.', 'You stab {n} in the neck until the gurgling stops.', '{n} gets the blade between the ribs. Then again. Then again.', 'You open {n} from navel to sternum.'],
  blunt: ['{n}\'s skull caves in with a wet crack.', 'You keep swinging long after {n} stops moving.', '{n}\'s jaw comes loose and skitters across the floor.', 'You beat {n} until the face is gone.'],
  chop: ['You split {n} down to the collarbone.', 'The blade bites deep. {n} comes apart.', 'You chop {n} like firewood.', 'One swing. {n} folds in half.'],
  slash: ['A single cut. {n} doesn\'t understand yet that it\'s dead.', 'You carve {n} open shoulder to hip.', 'Red ribbons everywhere. {n} drops.'],
  saw: ['You saw into {n}\'s neck while they scream.', 'The teeth catch on bone. You keep sawing.', '{n} is sawn open like a Christmas ham.'],
  gun: ['{n} is blown across the room.', 'The buckshot takes most of {n} with it.', 'There is not much left of {n}\'s chest.'],
};
export const DECAP_TEXT = ['{n}\'s head rolls under the couch.', 'You take {n}\'s head clean off.', '{n}\'s head hits the floor a second before the body does.'];
export const STEALTH_TEXT = ['{n} never saw you coming.', 'You clamp a hand over {n}\'s mouth and finish it quietly.', '{n} dies without a sound.'];
export const SPOTTED_LINES = ['WHAT THE HELL IS THAT?!', 'OH GOD! OH GOD!', 'GET OUT OF MY HOUSE!', 'SOMEBODY HELP!', 'NO NO NO NO', 'IT\'S IN THE HOUSE!', 'RUN! RUN!'];
export const COP_LINES = ['FREEZE!', 'POLICE! DROP IT!', 'SHOTS FIRED!', 'DON\'T MOVE!'];
export const MONSTER_LINES = ['MY LIST. MY KILLS.', 'YOU\'RE ON MY LIST TOO.', 'COME HERE, GOAT.'];
export const SUS_LINES = ['Hello?', 'Honey, is that you?', 'Who\'s there?', 'Did you hear that?', 'Jingle bells?'];
export const POWER_LINES = ['The power went out!', 'Ugh, the breaker again...', 'Who turned off the lights?'];
