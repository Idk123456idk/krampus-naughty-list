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
  police: { label: 'Police Officer', hp: 170, courage: 0.9, armed: true, melee: 10, sight: 1.35, speed: 3.4, gunDmg: 16 },
  monster: { label: 'Rival Killer', hp: 650, courage: 1.0, armed: false, melee: 34, sight: 1.6, speed: 4.0 },
};

export const TIERS = {
  1: { label: 'Mildly Naughty', bounty: [20, 35], extras: [0, 1], types: ['civ'], extraTypes: ['civ'], req: null },
  2: { label: 'Naughty', bounty: [45, 75], extras: [1, 2], types: ['civ', 'doc'], extraTypes: ['civ'], req: null },
  3: { label: 'Very Naughty', bounty: [95, 150], extras: [1, 3], types: ['doc', 'hazmat', 'fire'], extraTypes: ['civ', 'doc'], req: { tool: 'lockpicks', text: 'Requires Lockpick Set (house is locked up tight)' } },
  4: { label: 'Wicked', bounty: [190, 290], extras: [2, 3], types: ['police'], extraTypes: ['civ', 'police'], req: { upgrade: 'health', level: 2, text: 'Requires Health level 2 (they shoot back)' } },
  5: { label: 'Irredeemable', bounty: [400, 650], extras: [2, 3], types: ['monster'], extraTypes: ['civ', 'police'], req: { power: 100, text: 'Requires a weapon that hits for 100+ damage (base damage x Damage upgrades)' } },
};

// Weapons. file: assets/weapons/<file>.glb  len: in-hand length in meters  grip: fraction from handle end
// Each weapon has its own swing (anim) and a trait that changes how a fight plays out:
//   bleed: bleeding added per hit (hurts over time)   stagger: seconds the victim reels   knock: knockback (m)
//   arc: hits everyone inside this swing angle         pierce: hits this many people in a line
//   crit: [chance, multiplier]   multi: hits per swing   limb: chance to take an arm off the living
//   cripple: seconds the victim hobbles   shock: stagger radius around the impact   noise: hit noise radius
//   gore: blood multiplier   headpop / bisect / guts: chance on a kill   decap: chance to take the head on a kill
//   shells/reload/spread: shotgun   combo: each hit in a row swings faster
export const WEAPONS = [
  { id: 'dagger', name: 'Rusty Dagger', file: 'dagger', price: 0, dmg: 30, rate: 0.5, reach: 1.1, len: 0.42, grip: 0.18, kind: 'stab', anim: 'stab',
    bleed: 5, quiet: true, backstab: 5, guts: 0.25, gore: 0.8, noise: 0, stagger: 0.4,
    trait: 'SILENT · Unaware kills make no sound. Deep cuts bleed. Backstabs monsters for 5x.',
    desc: 'Short, quiet, intimate. Krampus\' oldest friend.',
    kills: ['You open {n}\'s throat from ear to ear and hold them while it empties.', 'Six fast stabs. {n} counts every one.', 'You slide the blade under {n}\'s ribs and twist.'] },
  { id: 'wrench', name: 'Pipe Wrench', file: 'Wrench', price: 350, dmg: 36, rate: 0.75, reach: 1.2, len: 0.45, grip: 0.15, kind: 'blunt', anim: 'overhead',
    stagger: 1.2, teeth: true, gore: 0.9, noise: 5,
    trait: 'STUN · Victims reel for over a second. Knocks teeth loose.',
    desc: 'Loosens bolts. And teeth.',
    kills: ['{n} spits teeth across the carpet, then stops spitting.', 'You tighten the wrench around {n}\'s windpipe. Lefty-loosey.', 'The jaw goes first. Then the rest of {n}\'s face.'] },
  { id: 'hammer', name: 'Claw Hammer', file: 'Hammer', price: 550, dmg: 40, rate: 0.6, reach: 1.15, len: 0.4, grip: 0.15, kind: 'blunt', anim: 'overhead',
    crit: [0.3, 2.2], headpop: 0.35, stagger: 0.6, gore: 1, noise: 5,
    trait: 'SKULL CRACK · 30% chance of a 2.2x critical. Crits can pop heads.',
    desc: 'Every problem looks like a skull.',
    kills: ['The claw end goes in. It comes out with a piece of {n}.', 'Tap. Tap. Crack. {n}\'s skull gives like an egg.', 'You nail {n} to the floor. The hard way.'] },
  { id: 'saw', name: 'Bone Saw', file: 'Saw', price: 1000, dmg: 54, rate: 0.95, reach: 1.3, len: 0.62, grip: 0.1, kind: 'saw', anim: 'saw',
    multi: 3, bleed: 9, limb: 0.35, decap: 0.35, guts: 0.3, gore: 1.5, stagger: 0.7, noise: 6,
    trait: 'GRINDER · Saws three times per swing. Heavy bleeding. Takes arms off the living.',
    desc: 'Back and forth. Back and forth. Back and forth.',
    kills: ['You saw into {n}\'s neck while they scream.', 'The teeth catch on bone. You keep sawing.', '{n} is sawn open like a Christmas ham.'] },
  { id: 'shovel', face: 'x', name: 'Grave Shovel', file: 'Shovel', price: 1300, dmg: 50, rate: 0.95, reach: 1.7, len: 1.15, grip: 0.12, kind: 'blunt', anim: 'sweep',
    arc: 1.4, knock: 1.4, stagger: 0.9, gore: 1, noise: 7, decap: 0.12,
    trait: 'SWEEP · Wide swing hits everyone in front and knocks them flat. The edge can take a head.',
    desc: 'Kill them and bury them with the same tool.',
    kills: ['The flat of the shovel rings off {n}\'s skull like a church bell.', 'You dig the blade into {n}\'s neck. Six feet, later.', '{n} goes down. You keep digging.'] },
  { id: 'axe', edge: -1, name: 'Wood Axe', file: 'Axe', price: 1900, dmg: 62, rate: 0.95, reach: 1.5, len: 0.88, grip: 0.12, kind: 'chop', anim: 'overhead',
    limb: 0.3, decap: 0.3, bisect: 0.1, guts: 0.2, gore: 1.2, stagger: 0.6, noise: 6,
    trait: 'LUMBERJACK · Chops arms off the living. Disarmed cops can\'t shoot.',
    desc: 'For chopping Christmas trees. And families.',
    kills: ['You split {n} down to the collarbone.', 'The blade bites deep. {n} comes apart.', 'You chop {n} like firewood.'] },
  { id: 'pickaxe', name: 'Pickaxe', file: 'Pickaxe', price: 2400, dmg: 66, rate: 1.0, reach: 1.5, len: 0.9, grip: 0.12, kind: 'stab', anim: 'overhead',
    cripple: 8, bleed: 3, guts: 0.45, gore: 1.2, stagger: 0.8, noise: 6, headpop: 0.15,
    trait: 'CRIPPLE · The spike goes through bone. Victims hobble at half speed and can\'t escape.',
    desc: 'Mines for coal. Finds it in their chest.',
    kills: ['The spike punches through {n}\'s sternum and pins them to the floor.', 'You pry {n}\'s ribcage open like a seam of coal.', 'One swing through the top of {n}\'s head.'] },
  { id: 'mace', name: 'Spiked Mace', file: 'mace', price: 3100, dmg: 72, rate: 1.0, reach: 1.4, len: 0.8, grip: 0.12, kind: 'blunt', anim: 'overhead',
    bleed: 4, stagger: 0.9, knock: 0.6, headpop: 0.3, gore: 1.4, noise: 8,
    trait: 'FLAYER · Spikes tear skin off on every hit: bleeding, stagger and knockback.',
    desc: 'Medieval problem solving.',
    kills: ['The spikes come away with most of {n}\'s face.', '{n}\'s head bursts like a dropped pumpkin.', 'You tenderise {n}. Thoroughly.'] },
  { id: 'sawedoff', name: 'Sawed-Off Shotgun', file: 'Shotgun_SawedOff', price: 3800, dmg: 90, rate: 0.6, reach: 6.0, len: 0.7, grip: 0.3, kind: 'gun', anim: 'gun', gun: true,
    shells: 2, reload: 1.9, spread: 0.55, knock: 2.2, guts: 1, headpop: 0.4, gore: 2, noise: 40,
    trait: 'BUCKSHOT · Two shells, then a slow reload. Hits everyone in the cone. Leaves very little behind.',
    desc: 'Loud. Very loud. Everyone in the house will hear it.',
    kills: ['{n} is blown across the room.', 'The buckshot takes most of {n} with it.', 'There is not much left of {n}\'s chest.', '{n} is painted across the wallpaper.'] },
  { id: 'katana', name: 'Katana', file: 'katana', price: 4600, dmg: 72, rate: 0.55, reach: 1.7, len: 1.0, grip: 0.16, kind: 'slash', anim: 'slash',
    combo: true, crit: [0.2, 1.8], decap: 0.55, bisect: 0.2, limb: 0.15, bleed: 3, gore: 1.3, stagger: 0.45, noise: 3,
    trait: 'FLOW · Every hit in a row swings faster (up to 4x). Clean cuts: heads, arms, halves.',
    desc: 'Fast and clean. Heads come off easy.',
    kills: ['A single cut. {n} doesn\'t understand yet that it\'s dead.', 'You carve {n} open shoulder to hip.', 'Red ribbons everywhere. {n} drops.'] },
  { id: 'spear', name: 'Boar Spear', file: 'spear', price: 5200, dmg: 78, rate: 0.85, reach: 2.4, len: 1.9, grip: 0.3, kind: 'stab', anim: 'thrust',
    pierce: 2, pin: 1.4, cripple: 4, guts: 0.4, bleed: 3, gore: 1.2, noise: 4,
    trait: 'SKEWER · Long reach. Runs through two people in a line and pins them in place.',
    desc: 'Pin them to the drywall.',
    kills: ['You run {n} through and lift them off the floor.', 'The spear goes in the front and out the back of {n}.', '{n} slides down the shaft toward you, still reaching.'] },
  { id: 'warhammer', name: 'War Hammer', file: 'war_hammer', price: 6600, dmg: 110, rate: 1.3, reach: 1.6, len: 1.1, grip: 0.12, kind: 'blunt', anim: 'heavy',
    shock: 2.6, stagger: 1.4, knock: 1.6, headpop: 0.6, gore: 1.7, noise: 12,
    trait: 'QUAKE · Every impact staggers everyone nearby. Kills often turn heads to paste.',
    desc: 'Turns people into paste.',
    kills: ['{n} folds up like a lawn chair.', 'There is a {n}-shaped dent in the floor now.', 'The hammer comes down. {n}\'s head is no longer a shape.'] },
  { id: 'doubleaxe', name: 'Executioner\'s Axe', file: 'double_axe', price: 8400, dmg: 115, rate: 1.15, reach: 1.7, len: 1.05, grip: 0.12, kind: 'chop', anim: 'heavy',
    decap: 0.7, execDecap: true, limb: 0.35, bisect: 0.25, guts: 0.3, gore: 1.6, stagger: 1.0, noise: 8,
    trait: 'HEADSMAN · Executions always take the head. Kills can split them in two.',
    desc: 'Built for necks.',
    kills: ['The axe comes down and {n} comes apart at the waist.', 'You chop through {n} and into the floorboards.', 'A headsman\'s swing. {n} never finishes the scream.'] },
  { id: 'halberd', edge: -1, name: 'Halberd', file: 'halberd', price: 10500, dmg: 118, rate: 1.2, reach: 2.6, len: 2.1, grip: 0.3, kind: 'chop', anim: 'sweep',
    arc: 1.1, knock: 1.0, limb: 0.3, decap: 0.5, bisect: 0.2, guts: 0.3, gore: 1.5, stagger: 0.8, noise: 7,
    trait: 'POLEARM · Longest reach. Sweeping arc hits everyone at the end of the pole.',
    desc: 'Reach out and remove someone.',
    kills: ['The hook catches {n} and opens them up on the way back.', 'You reach across the room and take {n} apart.', '{n} is chopped down like a winter tree.'] },
  { id: 'zwei', name: 'Krampus Greatsword', file: 'zweinhander', price: 15000, dmg: 150, rate: 1.3, reach: 2.0, len: 1.5, grip: 0.12, kind: 'slash', anim: 'sweep',
    arc: 1.9, knock: 1.2, decap: 0.6, bisect: 0.5, limb: 0.4, guts: 0.5, gore: 2, stagger: 1.0, noise: 8,
    trait: 'CLEAVER · Huge arc cleaves through everyone in front. Cuts people clean in half.',
    desc: 'The last thing the naughtiest ever see.',
    kills: ['The greatsword goes through {n} like they were never there.', '{n} is cut in two. Both halves are still screaming.', 'One swing. Two pieces of {n}.'] },  { id: 'chainsaw', name: 'Chainsaw', build: 'chainsaw', price: 24000, dmg: 160, rate: 0.95, reach: 1.7, len: 1.1, grip: 0.08, kind: 'saw', anim: 'saw',
    multi: 5, vsplit: true, limb: 0.45, guts: 0.6, bleed: 5, gore: 3, stagger: 0.7, noise: 30,
    trait: 'RIPSAW · Chews through anyone in reach. Every kill splits them top to bottom into two halves. Loud: the whole house hears it.',
    desc: 'The engine never stops. Neither do you.',
    kills: ['The chain bites into {n}\'s skull and doesn\'t stop until it reaches the floor.', 'You run the saw straight down {n}. The halves fall away from each other.', '{n} comes apart down the middle, left and right.', 'The engine screams. {n} screams louder, then in two places at once.'] },
];

export const TOOLS = [
  { id: 'lockpicks', name: 'Lockpick Set', price: 600, desc: 'Pick the back door instead of kicking the front in. You still have to work the pins. Required for Very Naughty targets.' },
  { id: 'cutter', name: 'Wire Cutters', price: 700, desc: 'Cut the phone line on entry. Victims can\'t call the police (escapees still can).' },
  { id: 'chains', name: 'Snow Chains', price: 600, desc: 'Your van drives 30% faster.' },
  { id: 'plating', name: 'Plow Plating', price: 1400, desc: 'Steel plates bolted to the van. Crashes and police rams do half the damage, so it takes twice as long to wreck.' },
  { id: 'sack', name: 'Bigger Sack', price: 1800, desc: '+25% bounty from every job, and room for 6 bodies instead of 3. Bodies in the sack are burned at the lair, where the police never find them.' },
];

// Krampus' four upgrade paths. Each has 5 levels; every level costs more than the last.
export const UPGRADES = [
  { id: 'health', name: 'Health', desc: '+35 max HP per level. Bullets and blows do 6% less damage per level.' },
  { id: 'stealth', name: 'Stealth', desc: 'Quieter footsteps, muffled bells (silent from level 3) and people take longer to notice you. Lockpicking gets easier.' },
  { id: 'damage', name: 'Damage', desc: '+15% damage per level with every weapon. Each weapon keeps its own base damage.' },
  { id: 'speed', name: 'Speed', desc: '+6% movement speed and +5% swing speed per level.' },
];
export const UPGRADE_COST = [250, 600, 1300, 2600, 4800];
export const MAX_LEVEL = UPGRADE_COST.length;
// What the upgrade levels do, in one place. lv = { health, stealth, damage, speed }
export const perks = (lv = {}) => ({
  maxHp: 100 + 35 * (lv.health || 0),
  armor: 1 - 0.06 * (lv.health || 0),
  noise: 1 - 0.14 * (lv.stealth || 0),
  notice: 1 - 0.1 * (lv.stealth || 0),
  bells: lv.stealth >= 3 ? 0 : 1 - 0.35 * (lv.stealth || 0),
  dmg: 1 + 0.15 * (lv.damage || 0),
  move: 1 + 0.06 * (lv.speed || 0),
  swing: 1 / (1 + 0.05 * (lv.speed || 0)),
});
export const weaponDamage = (w, lv) => Math.round(w.dmg * perks(lv).dmg);

export const SKINS = [
  { id: 'Character_Monster_04', name: 'Krampus', price: 0 },
  { id: 'Character_Killer_04', name: 'The Mangled', price: 1000 },
  { id: 'Character_Killer_05', name: 'Pig Mask', price: 1500 },
  { id: 'Character_Killer', name: 'The Farmer', price: 2000 },
  { id: 'Character_Monster_03', name: 'The Pale One', price: 3000 },
  { id: 'Character_Killer_06', name: 'The Clown', price: 3800 },
  { id: 'Character_Monster', name: 'The Long Man', price: 6000 },
];

export const CARS = [
  { id: 'Car4', name: 'Krampus Van', price: 0, armor: 120, desc: 'Slow, heavy, takes a beating.' },
  { id: 'Car6', name: 'The Burnout', price: 1300, armor: 80, speed: 1.12, desc: 'Fast and flimsy.' },
  { id: 'Car2', name: 'Unmarked Sedan', price: 2200, armor: 100, speed: 1.06, desc: 'Quick and quiet. Average under a beating.' },
  { id: 'Car7', name: '1920s Hearse', price: 3000, armor: 170, speed: 0.95, desc: 'Built like a coffin. Shrugs off rams.' },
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
export const BISECT_TEXT = ['{n} is cut clean in half at the waist.', 'The top half of {n} slides off the bottom half.', '{n} comes apart in two pieces.'];
export const HEADPOP_TEXT = ['{n}\'s head bursts like a dropped pumpkin.', 'There\'s nothing above {n}\'s shoulders anymore. Just red mist.', '{n}\'s skull comes apart in a spray of bone and brains.'];
export const GUTS_TEXT = ['{n}\'s guts slop out onto the floor.', '{n} tries to hold their insides in. It doesn\'t work.', 'You open {n} up and everything falls out.'];
export const BLEED_TEXT = ['{n} bleeds out on the carpet.', '{n} slumps against the wall and stops moving. Bled dry.', '{n} runs out of blood before they run out of house.'];
export const STEALTH_TEXT = ['{n} never saw you coming.', 'You clamp a hand over {n}\'s mouth and finish it quietly.', '{n} dies without a sound.'];
export const SPOTTED_LINES = ['WHAT THE HELL IS THAT?!', 'OH GOD! OH GOD!', 'GET OUT OF MY HOUSE!', 'SOMEBODY HELP!', 'NO NO NO NO', 'IT\'S IN THE HOUSE!', 'RUN! RUN!'];
export const COP_LINES = ['FREEZE!', 'POLICE! DROP IT!', 'SHOTS FIRED!', 'DON\'T MOVE!'];
export const MONSTER_LINES = ['MY LIST. MY KILLS.', 'YOU\'RE ON MY LIST TOO.', 'COME HERE, GOAT.'];
export const SUS_LINES = ['Hello?', 'Honey, is that you?', 'Who\'s there?', 'Did you hear that?', 'Jingle bells?'];
export const POWER_LINES = ['The power went out!', 'Ugh, the breaker again...', 'Who turned off the lights?'];
