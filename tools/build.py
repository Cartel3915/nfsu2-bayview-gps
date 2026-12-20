#!/usr/bin/env python3
"""Build the ready-to-install widget ZIP.

  python tools/build.py                 # downloads road files from nfsu2.xyz
  python tools/build.py --game "C:/Games/NFSU2"   # or use your own game copy

Output: dist/bayview-gps-widget.zip (add it in the game's Widgets menu).
The game's road data is never stored in this repository; it is read from
your game files each time you build.
"""
import argparse, json, math, os, sys, zipfile
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import extract_routes  # noqa: E402
import extract_places  # noqa: E402
import extract_lots  # noqa: E402

SNAP = 6.0     # metres: road ends closer than this are connected
STEP = 8.0     # metres: max spacing after smoothing


def road_class(region, P):
    if region == 'L4RD':
        return 3                      # highway
    if region in ('L4RC', 'L4RF'):
        return 0                      # minor
    ws = sorted(p[2] + p[3] for p in P)
    return 2 if ws[len(ws) // 2] >= 19 else 1


def main_component(segs):
    par = list(range(len(segs)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    grid = defaultdict(set)
    for i, (_, P) in enumerate(segs):
        for p in P:
            grid[(int(p[0] // SNAP), int(p[1] // SNAP))].add(i)
    for i, (_, P) in enumerate(segs):
        for p in (P[0], P[-1]):
            gx, gy = int(p[0] // SNAP), int(p[1] // SNAP)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in grid[(gx + dx, gy + dy)]:
                        if j != i and any(math.hypot(q[0] - p[0], q[1] - p[1]) <= SNAP for q in segs[j][1]):
                            par[find(i)] = find(j)
    size = defaultdict(int)
    for i, (_, P) in enumerate(segs):
        size[find(i)] += len(P)
    big = max(size, key=size.get)
    return [s for i, s in enumerate(segs) if find(i) == big]


def smooth(P):
    """Catmull-Rom so points are at most STEP metres apart."""
    out, n = [], len(P)
    for k in range(n - 1):
        p0, p1, p2, p3 = P[max(0, k - 1)], P[k], P[k + 1], P[min(n - 1, k + 2)]
        m = max(1, math.ceil(math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / STEP))
        for s in range(m):
            t = s / m
            t2, t3 = t * t, t * t * t

            def cr(a, b, c, d):
                return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
            out.append([round(cr(p0[0], p1[0], p2[0], p3[0]), 1), round(cr(p0[1], p1[1], p2[1], p3[1]), 1),
                        round(p1[2] + (p2[2] - p1[2]) * t, 1), round(p1[3] + (p2[3] - p1[3]) * t, 1)])
    out.append(list(P[-1]))
    return out


def build_roads(raw, hw_keys=()):
    drop = set(json.load(open(os.path.join(ROOT, 'data', 'not-roads.json')))['drop'])
    segs, keys = [], {}
    for region, recs in raw.items():
        for i, (_, _, f) in enumerate(recs):
            P = [f[k:k + 4] for k in range(0, len(f), 4)]
            if len(P) >= 2 and f'{region}:{i}' not in drop:
                segs.append((region, P))
                keys[id(P)] = f'{region}:{i}'
    keep = main_component(segs)
    out = [[road_class(r, P)] + [v for p in smooth(P) for v in p] for r, P in keep]
    hw = [j for j, (r, P) in enumerate(keep) if keys[id(P)] in hw_keys]
    print(f'roads: {len(keep)} pieces kept, {len(segs) - len(keep)} not connected', file=sys.stderr)
    return {'v': 2, 'fmt': '[class, then x,y,wLeft,wRight per point]; class 0 minor 1 local 2 main 3 highway',
            'segs': out, 'hw': hw}


def build_places(places, roads):
    """Keep places that are on the free-roam map; merge race starts at the same spot."""
    cell = defaultdict(list)
    for f in roads['segs']:
        for k in range(1, len(f), 4):
            cell[(int(f[k] // 50), int(f[k + 1] // 50))].append((f[k], f[k + 1]))

    def near_road(x, y, r=80):
        for dx in (-2, -1, 0, 1, 2):
            for dy in (-2, -1, 0, 1, 2):
                for px, py in cell.get((int(x // 50) + dx, int(y // 50) + dy), ()):
                    if math.hypot(px - x, py - y) <= r:
                        return True
        return False
    shops = list(places['shops'])
    races = []
    for ev, kind, x, y, z in places['races']:
        if not near_road(x, y):
            continue
        same = next((r for r in races if r[0] == kind and math.hypot(r[1] - x, r[2] - y) < 60), None)
        if same:
            same[4] += 1
        else:
            races.append([kind, x, y, z, 1])
    print(f'places: {len(shops)} shops, {len(races)} race starts', file=sys.stderr)
    return {'v': 1, 'fmt': 'shops [kind,x,y,z]; races [kind,x,y,z,events]', 'shops': shops, 'races': races}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--game', help='your NFSU2 folder (contains TRACKS). Default: download from nfsu2.xyz')
    ap.add_argument('--raw', help='use an already extracted raw.json')
    ap.add_argument('--places', help='use an already extracted places.json')
    ap.add_argument('--lots', help='use an already extracted lots.json')
    ap.add_argument('--pak', help='local TEXPACKS/detailed.pak (map texture for parking lots and plazas)')
    ap.add_argument('--no-lots', action='store_true', help='skip the map texture (parking lots, ramps)')
    ap.add_argument('--hw', help='use an already made list of highway/ramp piece keys (JSON)')
    ap.add_argument('-o', '--out', default=os.path.join(ROOT, 'dist', 'bayview-gps-widget.zip'))
    a = ap.parse_args()
    if a.raw:
        raw = json.load(open(a.raw))
    else:
        raw = {r: extract_routes.parse(extract_routes.load(r, a.game)) for r in extract_routes.REGIONS}
    tex = None
    if not a.no_lots and not (a.lots and a.hw):
        try:
            tex = extract_lots.load_texture(a.pak)
        except Exception as e:  # the map still works without it
            print(f'map texture: skipped ({e})', file=sys.stderr)
    hw = set(json.load(open(a.hw))) if a.hw else extract_lots.highway_pieces(raw, tex) if tex else set()
    road_data = build_roads(raw, hw)
    print(f"ramps: {len(road_data['hw'])} highway and ramp pieces", file=sys.stderr)
    if a.lots:
        road_data['lots'] = json.load(open(a.lots))['lots']
    elif tex:
        road_data['lots'] = extract_lots.extract(tex=tex)['lots']
        print(f"lots: {len(road_data['lots'])} parking lots and plazas", file=sys.stderr)
    roads = json.dumps(road_data, separators=(',', ':'))
    if a.places:
        pl = json.load(open(a.places))
    else:
        pl = extract_places.extract(a.game)
    places = json.dumps(build_places(pl, road_data), separators=(',', ':'))
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    w = os.path.join(ROOT, 'widget')
    with zipfile.ZipFile(a.out, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in ('widget.json', 'index.html', 'style.css', 'main.js'):
            z.write(os.path.join(w, f), f)
        z.write(os.path.join(ROOT, 'data', 'districts.json'), 'districts.json')
        z.writestr('roads.json', roads)
        z.writestr('places.json', places)
    print('built', a.out, file=sys.stderr)


if __name__ == '__main__':
    main()
