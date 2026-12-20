#!/usr/bin/env python3
"""Find parking lots, plazas and short-cut paths on the in-game Bayview map.

The AI route files (extract_routes.py) have no data for lots, plazas and
small short-cuts. The game's own map texture shows them as flat grey areas.
This script reads that texture and turns those grey areas into outlines in
world metres, so the widget can draw them under the roads.

Source: TEXPACKS/detailed.pak of the nfsu2.xyz web build (the "Detailed Map"
texture pack, 2048 px), entry TRACKS/TRACKMAP4000 (free roam map).
Only two small byte ranges of the pack are downloaded (HTTP Range).

Pack format (nfsu2-web tools/texpacks.py, MIT):
  header 'NTXP', u32 version (2), u32 count, u32 0
  count x 40-byte entries: u32 crc, u32 adler, u16 ow, u16 oh, 4s ofmt,
    u16 w, u16 h, 4s fmt, u32 levels, u32 offset, u32 size, u32 name offset
  version 2: then count x (u32 base offset, u32 base size); a level blob
    with a base is XORed with the base's inflated levels.
  blobs are raw deflate of all mip levels, largest first.

Output (stdout or -o): {"lots": [[x, y, x, y, ...], ...]} rings in metres,
fill with the even-odd rule (holes are rings too).
"""
import argparse, json, os, struct, sys, urllib.request, zlib

PAK_URL = 'https://nfsu2.xyz/data/TEXPACKS/detailed.pak'
ENTRY = 'TRACKS/TRACKMAP4000'
# texture pixel = A * world + B (found by matching the route lanes, 97% hit)
AX, BX = 0.3647, 1246.75
AY, BY = 0.3648, 1196.5
MIN_AREA = 40  # pixels (about 300 m2)


def fetch(url, start, end):
    req = urllib.request.Request(url, headers={'User-Agent': 'bayview-gps-build',
                                               'Range': f'bytes={start}-{end - 1}'})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    if len(data) != end - start:  # server ignored Range: cut what we need
        data = data[start:end]
    return data


class Pak:
    def __init__(self, path=None):
        self.path = path
        self.head = self.read(0, 8192)
        magic, ver, n, _ = struct.unpack_from('<4sIII', self.head, 0)
        if magic != b'NTXP':
            raise ValueError('not a texture pack')
        need = 16 + 40 * n + (8 * n if ver >= 2 else 0)
        names_end = max(struct.unpack_from('<I', self.head, 16 + 40 * i + 36)[0] for i in range(n)) + 256
        if max(need, names_end) > len(self.head):
            self.head = self.read(0, max(need, names_end))
        self.entries = {}
        for i in range(n):
            e = struct.unpack_from('<IIHH4sHH4sIIII', self.head, 16 + 40 * i)
            at = e[11]
            name = self.head[at:self.head.index(b'\0', at)].decode('ascii', 'replace')
            boff, bsize = struct.unpack_from('<II', self.head, 16 + 40 * n + 8 * i) if ver >= 2 else (0, 0)
            self.entries[name] = dict(w=e[5], h=e[6], fmt=e[7], levels=e[8], off=e[9], size=e[10],
                                      boff=boff, bsize=bsize)

    def read(self, start, end):
        if self.path:
            with open(self.path, 'rb') as f:
                f.seek(start)
                return f.read(end - start)
        return fetch(PAK_URL, start, end)

    def levels(self, name):
        e = self.entries[name]
        data = zlib.decompressobj(-15).decompress(self.read(e['off'], e['off'] + e['size']))
        if e['boff']:
            base = zlib.decompressobj(-15).decompress(self.read(e['boff'], e['boff'] + e['bsize']))
            data = bytes(a ^ b for a, b in zip(data, base)) + data[len(base):]
        return e, data


def is_lot(r, g, b):
    """Flat grey (not green land, not blue water, darker than roads)."""
    lum = int(r * 0.3 + g * 0.59 + b * 0.11)
    return 55 <= lum < 100 and g - max(r, b) <= 1 and b - r <= 12


def lot_mask(data, w, h):
    """Decode DXT5 colour blocks; return one int bitset per row (bit x = pixel x)."""
    rows = [0] * h
    bw = w // 4
    cache = {}
    for blk in range(bw * (h // 4)):
        p = blk * 16 + 8  # skip the alpha half
        c0, c1, bits = struct.unpack_from('<HHI', data, p)
        key = (c0, c1)
        sel = cache.get(key)
        if sel is None:
            a = [(c0 >> 11 & 31) * 255 / 31, (c0 >> 5 & 63) * 255 / 63, (c0 & 31) * 255 / 31]
            b = [(c1 >> 11 & 31) * 255 / 31, (c1 >> 5 & 63) * 255 / 63, (c1 & 31) * 255 / 31]
            pal = [a, b, [(2 * x + y) / 3 for x, y in zip(a, b)], [(x + 2 * y) / 3 for x, y in zip(a, b)]]
            sel = 0
            for k, c in enumerate(pal):
                if is_lot(*(round(v) for v in c)):
                    sel |= 1 << k
            cache[key] = sel
        if not sel:
            continue
        bx, by = (blk % bw) * 4, (blk // bw) * 4
        for j in range(16):
            if sel >> (bits >> 2 * j & 3) & 1:
                rows[by + (j >> 2)] |= 1 << (bx + (j & 3))
    return rows


def _hdil(r, k, full):
    out = r
    for j in range(1, k + 1):
        out |= (r << j) | (r >> j)
    return out & full


def dilate(rows, r, w):
    full = (1 << w) - 1
    reach = {0: r, 1: r, 2: 1} if r == 2 else {0: 1, 1: 1}
    h = len(rows)
    hd = {k: [_hdil(x, k, full) for x in rows] for k in set(reach.values())}
    out = []
    for y in range(h):
        v = 0
        for dy, k in reach.items():
            for yy in {y - dy, y + dy}:
                if 0 <= yy < h:
                    v |= hd[k][yy]
        out.append(v)
    return out


def erode(rows, r, w):
    full = (1 << w) - 1
    return [~x & full for x in dilate([~x & full for x in rows], r, w)]


def components(rows, w, min_area):
    pix = set()
    for y, r in enumerate(rows):
        while r:
            low = r & -r
            pix.add((low.bit_length() - 1, y))
            r ^= low
    keep = set()
    while pix:
        start = pix.pop()
        comp, stack = [start], [start]
        while stack:
            x, y = stack.pop()
            for q in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if q in pix:
                    pix.remove(q)
                    comp.append(q)
                    stack.append(q)
        if len(comp) >= min_area:
            keep.update(comp)
    return keep


def rings(pix):
    """Pixel-edge outlines as closed rings of corner points (CCW around filled)."""
    nxt = {}
    for x, y in pix:
        if (x, y - 1) not in pix:
            nxt.setdefault((x, y), []).append((x + 1, y))
        if (x + 1, y) not in pix:
            nxt.setdefault((x + 1, y), []).append((x + 1, y + 1))
        if (x, y + 1) not in pix:
            nxt.setdefault((x + 1, y + 1), []).append((x, y + 1))
        if (x - 1, y) not in pix:
            nxt.setdefault((x, y + 1), []).append((x, y))
    out = []
    while nxt:
        start = next(iter(nxt))
        ring, p = [start], start
        while True:
            lst = nxt[p]
            q = lst.pop()
            if not lst:
                del nxt[p]
            if q == start:
                break
            ring.append(q)
            p = q
            if p not in nxt:
                break
        if len(ring) >= 4:
            out.append(ring)
    return out


def simplify(pts, eps):
    """Ramer-Douglas-Peucker on a closed ring."""
    def rdp(a, b):
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        n = (dx * dx + dy * dy) ** 0.5 or 1e-9
        best, at = 0, -1
        for i in range(a + 1, b):
            d = abs((pts[i][0] - x1) * dy - (pts[i][1] - y1) * dx) / n
            if d > best:
                best, at = d, i
        if best > eps:
            return rdp(a, at)[:-1] + rdp(at, b)
        return [pts[a], pts[b]]
    if len(pts) < 4:
        return pts
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
    pts = pts + [pts[0]]
    sys.setrecursionlimit(max(10000, 4 * len(pts)))
    return rdp(0, far)[:-1] + rdp(far, len(pts) - 1)[:-1]


def load_texture(pak_path=None):
    """The free roam map texture: (DXT5 level-0 bytes, width, height)."""
    pak = Pak(pak_path)
    e, data = pak.levels(ENTRY)
    if e['fmt'] != b'DXT5':
        raise ValueError('unexpected texture format %r' % e['fmt'])
    return data, e['w'], e['h']


def lum_at(tex, u, v, _cache={}):
    """Brightness of one texture pixel (0-255)."""
    data, w, h = tex
    if not (0 <= u < w and 0 <= v < h):
        return 0
    blk = (v // 4) * (w // 4) + u // 4
    key = (id(data), blk)
    pal = _cache.get(key)
    if pal is None:
        c0, c1, bits = struct.unpack_from('<HHI', data, blk * 16 + 8)
        a = [(c0 >> 11 & 31) * 255 / 31, (c0 >> 5 & 63) * 255 / 63, (c0 & 31) * 255 / 31]
        b = [(c1 >> 11 & 31) * 255 / 31, (c1 >> 5 & 63) * 255 / 63, (c1 & 31) * 255 / 31]
        cols = [a, b, [(2 * x + y) / 3 for x, y in zip(a, b)], [(x + 2 * y) / 3 for x, y in zip(a, b)]]
        lums = [int(round(c[0]) * 0.3 + round(c[1]) * 0.59 + round(c[2]) * 0.11) for c in cols]
        pal = _cache[key] = (lums, bits)
    lums, bits = pal
    j = (v % 4) * 4 + u % 4
    return lums[bits >> 2 * j & 3]


def highway_pieces(raw, tex):
    """Route pieces drawn white on the game map: highways, bridges and their ramps.
    raw = {region: [[name, id, [x, y, wl, wr, ...]], ...]}; returns {"L4RA:12", ...}."""
    out = set()
    for region, recs in raw.items():
        for i, (_, _, f) in enumerate(recs):
            n = len(f) // 4
            if not n:
                continue
            white = 0
            for k in range(n):
                u, v = round(AX * f[4 * k] + BX), round(BY - AY * f[4 * k + 1])
                if max(lum_at(tex, u + dx, v + dy) for dx in range(-2, 3) for dy in range(-2, 3)) >= 185:
                    white += 1
            if white / n >= 0.6:
                out.add(f'{region}:{i}')
    return out


def extract(pak_path=None, tex=None):
    data, w, h = tex or load_texture(pak_path)
    m = lot_mask(data, w, h)
    m = erode(dilate(m, 2, w), 2, w)   # close DXT speckle gaps
    m = dilate(erode(m, 1, w), 1, w)   # drop thin road-edge fringes
    pix = components(m, w, MIN_AREA)
    out = []
    for ring in rings(pix):
        s = simplify(ring, 0.8)
        if len(s) < 3:
            continue
        flat = []
        for u, v in s:
            flat += [round((u - 0.5 - BX) / AX, 1), round((BY - (v - 0.5)) / AY, 1)]
        out.append(flat)
    return {'lots': out}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pak', help='local detailed.pak (default: download the needed parts from nfsu2.xyz)')
    ap.add_argument('-o', '--out', help='write JSON here (default: stdout)')
    a = ap.parse_args()
    res = extract(a.pak)
    txt = json.dumps(res, separators=(',', ':'))
    print(f'lots: {len(res["lots"])} outlines', file=sys.stderr)
    if a.out:
        with open(a.out, 'w') as f:
            f.write(txt)
    else:
        print(txt)


if __name__ == '__main__':
    main()
