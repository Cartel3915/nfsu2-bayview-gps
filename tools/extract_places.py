#!/usr/bin/env python3
"""Shops, garage and race starts from NFSU2's TRACKS/ROUTES<region> files.

  TrackPosMarkersFreeRoam.bin  named free-roam markers (shops, garage)
  TrackPosMarkersAll.bin       start grids of every race event
  Paths<event>.bin             event catalog (circuit or sprint, length)

Chunk 0x34146 (markers), after 0x11111111 filler, 48-byte records:
  +8 u32 name hash (h = 0xffffffff; h = h*33 + c), +12 u32 slot,
  +16/+20/+24 f32 x/y/z, +32 u16 heading, +36 u32 track id (4000 = free roam).
Chunk 0x3414c (catalog), after filler, 272-byte records:
  +0 u16 event id, +3 u8 circuit flag, +5 u8 length hint (x100 m).
Format notes: OpenUG2 docs/FORMATS.md (MIT).
"""
import struct

import extract_routes


def name_hash(s):
    h = 0xffffffff
    for c in s.encode('ascii'):
        h = (h * 33 + c) & 0xffffffff
    return h


# Marker names the game uses for its shops (district prefix + kind).
SHOP_KINDS = {'BODYSHOP': 'body', 'PERF_SHOP': 'perf', 'CAR_SPECIALTY': 'spec', 'GRAPHICS': 'graphics',
              'CAR_LOT': 'lot', 'MEGALOW': 'megalow', 'CRIB': 'garage'}
SHOP_NAMES = {}
for pre in ('CC', 'UC', 'SH', 'IND', 'AP', 'JH', 'BH'):
    for kind_name, kind in SHOP_KINDS.items():
        for suf in ('', '_1', '_2', '_3', '_4'):
            SHOP_NAMES[name_hash(f'{pre}_{kind_name}{suf}')] = kind
for suf in ('', '_1', '_2', '_3'):
    SHOP_NAMES[name_hash('CRIB' + suf)] = 'garage'
START_LINE = name_hash('ForwardStartLine')
START_POS = name_hash('ForwardStartingPosition')
FILLER = 0x11111111


def chunks(buf, want):
    """Yield (start, end) of every chunk with this id (searched on 4-byte steps)."""
    i = 0
    while i + 8 <= len(buf):
        cid, size = struct.unpack_from('<II', buf, i)
        if cid == want:
            yield i + 8, min(len(buf), i + 8 + size)
            i += 8 + size
        else:
            i += 4


def skip_filler(buf, q, end):
    while q + 4 <= end and struct.unpack_from('<I', buf, q)[0] == FILLER:
        q += 4
    return q


def markers(buf):
    out = []
    for start, end in chunks(buf, 0x34146):
        q = skip_filler(buf, start, end)
        while q + 48 <= end:
            h, slot = struct.unpack_from('<II', buf, q + 8)
            x, y, z = struct.unpack_from('<fff', buf, q + 16)
            track = struct.unpack_from('<I', buf, q + 36)[0]
            out.append((h, slot, x, y, z, track))
            q += 48
    return out


def catalog(buf):
    out = {}
    for start, end in chunks(buf, 0x3414c):
        q = skip_filler(buf, start, end)
        while q + 272 <= end:
            ev = struct.unpack_from('<H', buf, q)[0]
            if 4000 < ev < 5000:
                out[ev] = (buf[q + 3], buf[q + 5])
            q += 272
    return out


def race_kind(ev, circuit):
    """Best guess from the event id range (checked against a few known events)."""
    band = ev // 100
    kind = {40: 'circuit', 41: 'sprint', 42: 'drag', 43: 'drift', 44: 'sprint', 46: 'streetx', 47: 'url'}.get(band, 'race')
    if band == 40 and circuit == 0:
        kind = 'sprint'
    return kind


def load_opt(region, name, game):
    try:
        return extract_routes.load_file(region, name, game)
    except Exception:
        return None


def extract(game=None):
    shops, starts, cat = [], {}, {}
    for r in extract_routes.REGIONS:
        fr = load_opt(r, 'TrackPosMarkersFreeRoam.bin', game)
        if fr:
            for h, slot, x, y, z, track in markers(fr):
                if track == 4000 and h in SHOP_NAMES:
                    shops.append([SHOP_NAMES[h], round(x), round(y), round(z)])
        al = load_opt(r, 'TrackPosMarkersAll.bin', game)
        if not al:
            continue
        for h, slot, x, y, z, track in markers(al):
            if track == 4000:
                continue
            s = starts.setdefault(track, {})
            if h == START_LINE:
                s['line'] = (x, y, z)
            elif h == START_POS and 'grid' not in s:
                s['grid'] = (x, y, z)
            s.setdefault('any', (x, y, z))
        if starts:
            for ev in sorted(starts):
                if ev in cat:
                    continue
                pb = load_opt(r, f'Paths{ev}.bin', game)
                if pb:
                    cat.update(catalog(pb))
                    break
    races = []
    for ev, s in sorted(starts.items()):
        x, y, z = s.get('line') or s.get('grid') or s['any']
        circuit, length = cat.get(ev, (None, 0))
        races.append([ev, race_kind(ev, circuit), round(x), round(y), round(z)])
    return {'shops': shops, 'races': races}
