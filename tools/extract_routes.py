#!/usr/bin/env python3
"""Extract Bayview road lanes from NFSU2's RoutesFreeRoam.bin files.

Reads TRACKS/ROUTESL4R?/RoutesFreeRoam.bin from your own game copy
(a local folder) or from the nfsu2.xyz web build, and writes raw.json:
  {"L4RA": [[name, id, [x, y, widthLeft, widthRight, ...]], ...], ...}

Format notes (thanks to OpenUG2 docs/FORMATS.md, MIT):
  chunk 0x34121 holds route records. Each record:
    +2  u16 id, +8 name ("TrackRoutesA10"), +44 u16 point count,
    +128 points, 56 bytes each: +4 f32 x, +8 f32 y (metres, z up),
    +24 u16 left width * 256, +26 u16 right width * 256.
  Records are padded; the next one starts 8 bytes before its "Track" name.
"""
import argparse, json, os, struct, sys, urllib.request

REGIONS = ['L4RA', 'L4RB', 'L4RC', 'L4RD', 'L4RF', 'L4RG']


def load_file(region, name, folder):
    if folder:
        with open(os.path.join(folder, 'TRACKS', 'ROUTES' + region, name), 'rb') as f:
            return f.read()
    url = f'https://nfsu2.xyz/data/TRACKS/ROUTES{region}/{name}'
    req = urllib.request.Request(url, headers={'User-Agent': 'bayview-gps-build'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def load(region, folder):
    return load_file(region, 'RoutesFreeRoam.bin', folder)


def parse(buf):
    cid, size = struct.unpack_from('<II', buf, 0)
    if cid != 0x34121:
        raise ValueError('not a routes file (chunk %x)' % cid)
    end = min(len(buf), 8 + size)
    q = buf.find(b'Track', 8)
    q = q - 8 if q >= 8 else end
    out = []
    while 0 <= q and q + 128 <= end:
        rid = struct.unpack_from('<H', buf, q + 2)[0]
        name = buf[q + 8:q + 40].split(b'\0')[0].decode('ascii', 'replace')
        n = struct.unpack_from('<H', buf, q + 44)[0]
        flat = []
        for i in range(n):
            p = q + 128 + 56 * i
            if p + 56 > end:
                break
            x, y = struct.unpack_from('<ff', buf, p + 4)
            wl, wr = struct.unpack_from('<HH', buf, p + 24)
            flat += [round(x, 1), round(y, 1), round(wl / 256, 1), round(wr / 256, 1)]
        out.append([name.replace('TrackRoutes', ''), rid, flat])
        nxt = buf.find(b'Track', q + 128 + 56 * n)
        q = nxt - 8 if 0 <= nxt < end else -1
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--game', help='game folder (contains TRACKS). Default: download from nfsu2.xyz')
    ap.add_argument('-o', '--out', default='build/raw.json')
    a = ap.parse_args()
    data = {}
    for r in REGIONS:
        recs = parse(load(r, a.game))
        data[r] = recs
        print(r, len(recs), 'pieces', sum(len(f) // 4 for _, _, f in recs), 'points', file=sys.stderr)
    os.makedirs(os.path.dirname(a.out) or '.', exist_ok=True)
    with open(a.out, 'w') as f:
        json.dump(data, f, separators=(',', ':'))


if __name__ == '__main__':
    main()
