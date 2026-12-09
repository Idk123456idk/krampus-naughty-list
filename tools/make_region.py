#!/usr/bin/env python3
"""Builds data/Frostmill Region.fieldwork.map.json: a big forest region with several small towns and lone houses.

Everything is made from the pieces of the original Frostmill Hollow map (data/Frostmill Hollow.fieldwork.map.json):
  * the 8x8 m road piece and the 4-way junction, laid on the same 8 m grid,
  * the street lamps, placed like in the original town (both sides of a street, 10.5 m apart, arm over the road),
  * the Retro House Pack houses (house1-5), facing their street like the original houses but much further apart,
  * the edge mountains: the original terrain's outer rings of heights, repeated around the bigger edge,
  * the two village trees, which the game scatters at load time wherever the map is empty (see "forest").

Run from the repository root:  python3 tools/make_region.py
"""
import json, math, random, uuid

random.seed(1225)
SRC = 'data/Frostmill Hollow.fieldwork.map.json'
OUT = 'data/Frostmill Region.fieldwork.map.json'
old = json.load(open(SRC))

U = 8.0                      # road grid (one road piece)
ROAD_Y = -0.32
ROAD, CROSS, LAMP = 'a346763dff4aba234d196f3e', '34694057f22eeeeb1dc382a5', 'f4cdea4402ebecd6a7ce4cf1'
# Retro House Pack: asset id, name, centred half width (x) and half depth (z; the front door is on +z)
HOUSES = [
    ('43c6759c5127ee908a46c8db', 'House1', 4.53, 7.08),
    ('a45aaad63d0756394bc2f0be', 'House2', 4.50, 4.00),
    ('69a007d86c6f0f289104d473', 'House3', 3.24, 5.90),
    ('4cac9dc7a1bd6792e9162155', 'House4', 4.00, 6.10),
    ('38dd61f84a777c46c3a93113', 'House5', 5.00, 4.15),
]
CELLS = 48                   # terrain: same 27.5 m step as the original, 48 x 48 cells
STEP = 27.5
SIZE = CELLS * STEP          # 1320 m
LIMIT = 70                   # roads stay within +-70 grid units (560 m); mountains start at ~605 m

objects = []
def rec(asset, name, pos, yaw, tag, scale=1.0, **extra):
    o = {'id': str(uuid.UUID(int=random.getrandbits(128))), 'asset': asset, 'name': name, 'parent': None,
         'position': [round(pos[0], 3), round(pos[1], 4), round(pos[2], 3)], 'rotation': [0, round(yaw, 2), 0],
         'scale': [scale, scale, scale], 'materials': {}, 'tag': tag, 'notes': '', 'hidden': False, 'locked': False}
    o.update(extra)
    objects.append(o)
    return o

# ---------------------------------------------------------------- road network (grid units)
cells = {}                   # (i, j) -> road name
def seg(a, b, name):
    (i0, j0), (i1, j1) = a, b
    assert i0 == i1 or j0 == j1
    n = max(abs(i1 - i0), abs(j1 - j0))
    for k in range(n + 1):
        c = (i0 + (i1 - i0) * k // n, j0 + (j1 - j0) * k // n) if n else (i0, j0)
        cells.setdefault(c, name)

NETWORK = [
    ((-68, -10), (68, -10), 'County Road'),
    ((-40, -10), (-40, 52), 'Sawmill Road'),
    ((-64, 52), (24, 52), 'Ridge Road'),
    ((24, -10), (24, 52), 'Hollow Pass'),
    ((44, -10), (44, -60), 'Pinewick Road'),
    ((44, -60), (-30, -60), 'Lake Road'),
    ((-30, -60), (-30, -10), 'Quarry Road'),
    ((24, 28), (62, 28), 'Timber Lane'),
    ((-40, 20), (-66, 20), 'Wolf Run'),
    ((-30, -36), (-62, -36), 'Black Creek Road'),
]
for a, b, n in NETWORK: seg(a, b, n)

# towns: a stretch of a country road becomes the main street; cross streets run off it like in the original town
TOWNS = [
    {'name': 'Frostmill Hollow', 'axis': 'x', 'main': -10, 'cross': [-16, -8, 0], 'half': 7,
     'streets': ['Holly Lane', 'Mistletoe Court', 'Evergreen Drive']},
    {'name': 'Krampen Ridge', 'axis': 'x', 'main': 52, 'cross': [-58, -50], 'half': 6,
     'streets': ['Candlewick Way', 'Tinsel Row']},
    {'name': 'Pinewick', 'axis': 'x', 'main': -60, 'cross': [0, 8], 'half': 6,
     'streets': ['Frostfall Circle', 'Wreath Avenue']},
    {'name': 'Elk Crossing', 'axis': 'z', 'main': 24, 'cross': [16, 24], 'half': 5,
     'streets': ['Yule Log Road', 'Chimney Hill']},
]
for t in TOWNS:
    for c, street in zip(t['cross'], t['streets']):
        if t['axis'] == 'x': seg((c, t['main'] - t['half']), (c, t['main'] + t['half']), street)
        else: seg((t['main'] - t['half'], c), (t['main'] + t['half'], c), street)

def grid_pos(c): return (c[0] * U, c[1] * U)

houses = []                  # (x0, z0, x1, z1) footprints, for spacing checks
lamps = []
def lamp(x, z, px, pz):
    """Lamp beside a road, (px, pz) = unit vector from the road centre to the lamp; the arm reaches over the road."""
    lamps.append((x, z))
    rec(LAMP, 'Streetlamp 01', (x, ROAD_Y, z), math.degrees(math.atan2(px, pz)), 'lamp')

def road_box_hit(box, pad, ignore=()):
    x0, z0, x1, z1 = box
    for c in cells:
        if c in ignore: continue
        cx, cz = grid_pos(c)
        if cx + 4 + pad > x0 and cx - 4 - pad < x1 and cz + 4 + pad > z0 and cz - 4 - pad < z1: return True
    return False

def house_box(x, z, kind, yaw):
    _, _, hw, hd = kind
    if abs(math.sin(math.radians(yaw))) > 0.5: hw, hd = hd, hw
    return (x - hw, z - hd, x + hw, z + hd)

def place_house(x, z, nx, nz, kind, address, town, ignore=()):
    """House centre (x, z); (nx, nz) = unit vector from its street to the house: the front door faces back along it."""
    yaw = math.degrees(math.atan2(-nx, -nz))
    box = house_box(x, z, kind, yaw)
    if road_box_hit(box, 2.0, ignore): return False
    for b in houses:
        if b[0] - 6 < box[2] and b[2] + 6 > box[0] and b[1] - 6 < box[3] and b[3] + 6 > box[1]: return False
    houses.append(box)
    rec(kind[0], kind[1], (x, -0.3, z), yaw, 'house', address=address, town=town)
    return True

# town houses: both sides of every cross street, staggered, 32 m apart on each side (16 m between neighbours across)
for t in TOWNS:
    numbers = {}
    for c, street in zip(t['cross'], t['streets']):
        for side in (-1, 1):
            for k in range(2, t['half'] + 3, 4):
                for sgn in (-1, 1):
                    along = sgn * (k + (2 if side > 0 else 0))
                    if abs(along) > t['half']: continue
                    kind = random.choice(HOUSES)
                    off = 4 + 3.5 + kind[3]
                    if t['axis'] == 'x':
                        cx, cz = c * U, (t['main'] + along) * U
                        x, z, nx, nz = cx + side * off, cz, side, 0
                    else:
                        cx, cz = (t['main'] + along) * U, c * U
                        x, z, nx, nz = cx, cz + side * off, 0, side
                    num = numbers.get((street, side), 1 if side < 0 else 2)
                    if place_house(x, z, nx, nz, kind, f'{num} {street}, {t["name"]}', t['name']): numbers[(street, side)] = num + 2
        # street lamps along the cross street, both sides, 10.5 m apart (like the original town)
        L = t['half'] * U
        d = 10.5 / 2
        while d <= L:
            for sgn in (-1, 1):
                for side in (-1, 1):
                    if t['axis'] == 'x': lamp(c * U + side * 4.3, t['main'] * U + sgn * d, side, 0)
                    else: lamp(t['main'] * U + sgn * d, c * U + side * 4.3, 0, side)
            d += 21
    # lamps along the main street through town
    lo, hi = min(t['cross']) - 4, max(t['cross']) + 4
    k = lo * U
    while k <= hi * U:
        if all(abs(k - c * U) > 9 for c in t['cross']):
            for side in (-1, 1):
                if t['axis'] == 'x': lamp(k, t['main'] * U + side * 4.3, 0, side)
                else: lamp(t['main'] * U + side * 4.3, k, side, 0)
        k += 21

def town_of(c):
    for t in TOWNS:
        lo, hi = min(t['cross']) - 9, max(t['cross']) + 9
        a, b = (c[0], c[1]) if t['axis'] == 'x' else (c[1], c[0])
        if lo <= a <= hi and abs(b - t['main']) <= t['half'] + 6: return t
    return None

# lone houses: a short drive off a country road, far from towns and from each other
singles = 0
road_nums = {}
candidates = [c for c in cells if town_of(c) is None]
random.shuffle(candidates)
for c in candidates:
    if singles >= 18: break
    i, j = c
    horiz = (i - 1, j) in cells and (i + 1, j) in cells and (i, j - 1) not in cells and (i, j + 1) not in cells
    vert = (i, j - 1) in cells and (i, j + 1) in cells and (i - 1, j) not in cells and (i + 1, j) not in cells
    if not (horiz or vert): continue
    s = random.choice((-1, 1))
    di, dj = (0, s) if horiz else (s, 0)
    length = random.randint(2, 4)
    drive = [(i + di * k, j + dj * k) for k in range(1, length + 1)]
    end = drive[-1]
    if max(abs(end[0]), abs(end[1])) > LIMIT - 4: continue
    # nothing else of the road network near the drive
    near = False
    for k, d in enumerate(drive):
        for a in range(-2, 3):
            for b in range(-2, 3):
                q = (d[0] + a, d[1] + b)
                if q in cells and q not in drive and q != c and (q[0] - i) * di + (q[1] - j) * dj != 0:
                    near = True
    if near: continue
    if any(math.hypot(h[0] + h[2] - 2 * end[0] * U, h[1] + h[3] - 2 * end[1] * U) / 2 < 110 for h in houses): continue
    kind = random.choice(HOUSES)
    ex, ez = grid_pos(end)
    off = 4 + 3.5 + kind[3]
    x, z = ex + di * off, ez + dj * off
    yaw = math.degrees(math.atan2(-di, -dj))
    if road_box_hit(house_box(x, z, kind, yaw), 2.0, ignore=set(drive)): continue
    name = cells[c]
    num = road_nums.setdefault(name, random.randint(3, 9) * 100)
    road_nums[name] += random.randint(40, 160)
    if not place_house(x, z, di, dj, kind, f'{num} {name}', None, ignore=set(drive)): continue
    for d in drive: cells[d] = name
    # porch light at the end of the drive
    px, pz = (1, 0) if horiz else (0, 1)
    lamp(ex + px * 4.3, ez + pz * 4.3, px, pz)
    singles += 1

# one lamp on a corner of every junction out in the country, so the crossroads can be found at night
for (i, j) in list(cells):
    nx = (i - 1, j) in cells or (i + 1, j) in cells
    nz = (i, j - 1) in cells or (i, j + 1) in cells
    if nx and nz and town_of((i, j)) is None:
        lamp(i * U + 4.3, j * U + 4.3, 0.7071, 0.7071)

# road pieces: a cell with neighbours on both axes is a junction
for (i, j), name in sorted(cells.items()):
    nx = (i - 1, j) in cells or (i + 1, j) in cells
    nz = (i, j - 1) in cells or (i, j + 1) in cells
    if nx and nz: rec(CROSS, 'Road Intersection 4Way 01', (i * U, ROAD_Y, j * U), 0, 'road')
    else: rec(ROAD, 'Road Straight 8X8M 01', (i * U, ROAD_Y, j * U), 90 if nz else 0, 'road')

spawn = rec(None, 'County line', (-68 * U, -0.21, -10 * U), 90, 'spawn')

# ---------------------------------------------------------------- terrain: flat forest floor, the original mountains at the edge
ot = old['terrain']; on = ot['columns'] + 1; oh = ot['heights']
def ring(h, n, r):
    """Vertex indices of ring r of an n x n vertex grid, clockwise from the top-left corner."""
    m = n - 1 - r
    pts = [(r, c) for c in range(r, m)] + [(rr, m) for rr in range(r, m)] + [(m, c) for c in range(m, r, -1)] + [(rr, r) for rr in range(m, r, -1)]
    return pts
N = CELLS + 1
heights = [-0.3] * (N * N)
for r in range(3):
    src = [oh[a * on + b] for a, b in ring(oh, on, r)]
    dst = ring(heights, N, r)
    REP = 3
    for p, (a, b) in enumerate(dst):
        v = src[int(p * len(src) * REP / len(dst)) % len(src)]
        if v > 1: v *= random.uniform(0.85, 1.15)
        heights[a * N + b] = round(v, 3)

terrain = dict(ot)
terrain.update({'columns': CELLS, 'rows': CELLS, 'width': SIZE, 'depth': SIZE, 'step': STEP,
                'heights': heights, 'paint': [0] * (N * N)})

region = {
    'version': old['version'], 'mapId': 'frostmill-region-2026-12-09', 'name': 'Frostmill County',
    'objects': objects, 'materials': old.get('materials', {}), 'terrain': terrain,
    'environment': old['environment'], 'camera': old.get('camera'),
    # The game fills every empty spot of the map with the original map's two trees (deterministic, seeded).
    'forest': {'seed': 1225, 'assets': ['eaa864e676090f0adc481a4e-0', 'eaa864e676090f0adc481a4e-2'],
               'spacing': 6.0, 'farSpacing': 12, 'near': 38, 'band': 115, 'scale': [0.8, 1.2],
               'clear': {'road': 5.5, 'house': 5, 'lamp': 1.6}},
}
json.dump(region, open(OUT, 'w'), separators=(',', ':'))
tags = {}
for o in objects: tags[o['tag']] = tags.get(o['tag'], 0) + 1
print(OUT, tags, 'singles', singles)
