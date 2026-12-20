// Bayview GPS Map (Waze-style): road map around the car, speed and GPS target.
// Roads are drawn once into cached tiles; each frame only places the tiles.
const w = window.nfsu2Widget;
const VERSION = (() => { try { return JSON.parse(w.assetText('widget.json')).version; } catch { return '?'; } })();
const roads = JSON.parse(w.assetText('roads.json'));
const D = JSON.parse(w.assetText('districts.json'));
let PLACES = { shops: [], races: [] };
try { PLACES = JSON.parse(w.assetText('places.json')); } catch { /* built without places */ }

// ---- Road data -----------------------------------------------------------
// Each piece: [class, x, y, wLeft, wRight, ...]. Class 0 minor, 1 local, 2 main, 3 highway.
const CELL = 200;
const key = (gx, gy) => gx * 100000 + gy;
const polys = [];             // { cls, start, n, L, R, box, runs: [{ up, pts }] }
const grid = new Map();       // cell -> poly indices
const centres = new Map();    // cell -> [x, y, halfWidth, ...] for "am I on a road?"
const addTo = (m, k, v) => { let a = m.get(k); if (!a) m.set(k, a = []); a.push(v); };

let nodeCount = 0;
for (const f of roads.segs) {
  const cls = f[0], n = (f.length - 1) / 4, L = [], R = [];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const at = (k, j) => f[1 + k * 4 + j];
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
    const dx = at(b, 0) - at(a, 0), dy = at(b, 1) - at(a, 1);
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;            // left normal
    const x = at(k, 0), y = at(k, 1), wl = at(k, 2), wr = at(k, 3);
    L.push(x + nx * wl, y + ny * wl);
    R.push(x - nx * wr, y - ny * wr);
    x0 = Math.min(x0, x - 40); x1 = Math.max(x1, x + 40);
    y0 = Math.min(y0, y - 40); y1 = Math.max(y1, y + 40);
    const c = centres.get(key(Math.floor(x / 50), Math.floor(y / 50)));
    if (c) c.push(x, y, Math.max(wl, wr)); else centres.set(key(Math.floor(x / 50), Math.floor(y / 50)), [x, y, Math.max(wl, wr)]);
  }
  const i = polys.push({ cls, start: nodeCount, n, L: Float32Array.from(L), R: Float32Array.from(R),
    box: [x0, y0, x1, y1], runs: [] }) - 1;
  nodeCount += n;
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
    for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) addTo(grid, key(gx, gy), i);
}

// Outline of nodes k0..k1 of a piece (left side forward, right side back).
function runPts(P, k0, k1) {
  const o = new Float32Array((k1 - k0 + 1) * 4);
  let j = 0;
  for (let k = k0; k <= k1; k++) { o[j++] = P.L[k * 2]; o[j++] = P.L[k * 2 + 1]; }
  for (let k = k1; k >= k0; k--) { o[j++] = P.R[k * 2]; o[j++] = P.R[k * 2 + 1]; }
  return o;
}

// Parking lots, plazas and short-cuts traced from the game's own map texture.
// Rings in metres, filled even-odd. Drawn under the roads; not used for routing.
const lots = (roads.lots || []).map((f) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < f.length; i += 2) {
    x0 = Math.min(x0, f[i]); x1 = Math.max(x1, f[i]); y0 = Math.min(y0, f[i + 1]); y1 = Math.max(y1, f[i + 1]);
  }
  return { f, box: [x0, y0, x1, y1] };
});
function inLot(x, y) {
  for (const l of lots) {
    const b = l.box, f = l.f;
    if (x < b[0] - 4 || x > b[2] + 4 || y < b[1] - 4 || y > b[3] + 4) continue;
    let inside = false;
    for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2)
      if ((f[i + 1] > y) !== (f[j + 1] > y) && x < f[j] + (y - f[j + 1]) * (f[i] - f[j]) / (f[i + 1] - f[j + 1])) inside = !inside;
    if (inside) return true;
  }
  return false;
}

// Distance (m) from a point to the nearest known road edge (approx.).
function offRoad(x, y) {
  if (lots.length && inLot(x, y)) return 0;
  const gx = Math.floor(x / 50), gy = Math.floor(y / 50);
  let best = Infinity;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const a = centres.get(key(gx + dx, gy + dy));
      if (!a) continue;
      for (let i = 0; i < a.length; i += 3) best = Math.min(best, Math.hypot(a[i] - x, a[i + 1] - y) - a[i + 2]);
    }
  for (const line of learned) for (let i = 0; i < line.length; i += 2) best = Math.min(best, Math.hypot(line[i] - x, line[i + 1] - y) - 6);
  return best;
}

// Area lookup: 20 m grid traced from the Bayview area map (district + neighbourhood).
function placeAt(x, y) {
  const i = Math.min(D.nx - 1, Math.max(0, Math.floor((x - D.x0) / D.cell)));
  const j = Math.min(D.ny - 1, Math.max(0, Math.floor((y - D.y0) / D.cell)));
  const k = D.rows[j].charCodeAt(i) - 97;
  return { d: D.district[k] || '', n: D.names[k] || '' };
}

// ---- Routing: road graph + A* (fastest / shortest) ------------------------
// Nodes are the road points. Edges: along each piece, piece ends snapped to the
// nearest point of another piece (junctions), and links between parallel lanes.
const SPEED = [12, 17, 24, 38];            // m/s typical speed by class: minor, local, main, highway
const RG = (() => {
  let n = 0;
  for (const f of roads.segs) n += (f.length - 1) / 4;
  const X = new Float32Array(n), Y = new Float32Array(n), C = new Uint8Array(n), H = new Float32Array(n);
  const seg = new Int32Array(n), junc = new Uint8Array(n);
  const ends = [];
  let i = 0, s = 0;
  for (const f of roads.segs) {
    const m = (f.length - 1) / 4, start = i;
    for (let k = 0; k < m; k++, i++) {
      X[i] = f[1 + k * 4]; Y[i] = f[2 + k * 4]; C[i] = f[0]; seg[i] = s;
      const a = Math.max(0, k - 1), b = Math.min(m - 1, k + 1);
      H[i] = Math.atan2(f[2 + b * 4] - f[2 + a * 4], f[1 + b * 4] - f[1 + a * 4]);
    }
    ends.push(start, i - 1);
    s++;
  }
  const G = 10, gk = (x, y) => Math.floor(x / G) * 100000 + Math.floor(y / G);
  const cell = new Map();
  for (let k = 0; k < n; k++) addTo(cell, gk(X[k], Y[k]), k);
  const near = (x, y, r, fn) => {
    const c = Math.ceil(r / G), bx = Math.floor(x / G), by = Math.floor(y / G);
    for (let dx = -c; dx <= c; dx++) for (let dy = -c; dy <= c; dy++) {
      const a = cell.get((bx + dx) * 100000 + by + dy);
      if (a) for (const k of a) fn(k);
    }
  };
  const adj = Array.from({ length: n }, () => []);       // [node, length, penalty]
  const link = (a, b, pen) => {
    const L = Math.hypot(X[a] - X[b], Y[a] - Y[b]);
    adj[a].push(b, L, pen); adj[b].push(a, L, pen);
  };
  for (let k = 0; k + 1 < n; k++) if (seg[k] === seg[k + 1]) link(k, k + 1, 0);
  for (const e of ends) {                                 // junctions
    const best = new Map();
    near(X[e], Y[e], 9, (k) => {
      if (seg[k] === seg[e]) return;
      const d = Math.hypot(X[k] - X[e], Y[k] - Y[e]);
      if (d <= 9 && d < (best.get(seg[k])?.[1] ?? Infinity)) best.set(seg[k], [k, d]);
    });
    for (const [k] of best.values()) { link(e, k, 0); junc[e] = 1; junc[k] = 1; }
  }
  for (let k = 0; k < n; k += 3) {                        // parallel lanes (lane change, U-turn)
    let bk = -1, bd = 8;
    near(X[k], Y[k], 8, (j) => {
      if (seg[j] === seg[k]) return;
      const da = Math.abs(Math.sin(H[j] - H[k]));         // parallel or opposite
      const d = Math.hypot(X[j] - X[k], Y[j] - Y[k]);
      if (da < 0.35 && d < bd) { bd = d; bk = j; }
    });
    if (bk >= 0) link(k, bk, 4);
  }
  return { n, X, Y, C, H, adj, junc, seg, near };
})();

function nearestNode(x, y, r = 60) {
  let best = -1, bd = r;
  RG.near(x, y, r, (k) => { const d = Math.hypot(RG.X[k] - x, RG.Y[k] - y); if (d < bd) { bd = d; best = k; } });
  return best;
}

// Two road points on different levels (learned heights, or a parallel link between bridge and ground).
// pen > 0 = a lane-change link; those never join a bridge and the road below it.
// A plain street (not white on the game map) never joins a highway-level lane directly: only ramps do.
function otherLevel(u, v, pen = 0) {
  if (!isNaN(Z[u]) && !isNaN(Z[v])) return Math.abs(Z[u] - Z[v]) > 4.5;
  if (pen > 0) return UP[u] !== UP[v];
  if (RG.seg[u] === RG.seg[v]) return false;
  if (Math.abs(Math.cos(RG.H[u] - RG.H[v])) > 0.85) return false;    // road carries straight on: same level
  if ((HI[u] && !HWN[v]) || (HI[v] && !HWN[u])) return true;          // street crossing under a highway lane
  return HWN[u] !== HWN[v] && (STACK[u] || STACK[v]);   // street meets a white piece right under a highway
}
// Road points with a highway-level lane of another piece within 12 m (stacked spots).
let STACK = null;
function initStack() {
  STACK = new Uint8Array(RG.n);
  for (let k = 0; k < RG.n; k++) {
    if (HI[k]) continue;
    RG.near(RG.X[k], RG.Y[k], 12, (j) => {
      if (!STACK[k] && HI[j] && RG.seg[j] !== RG.seg[k] && Math.hypot(RG.X[j] - RG.X[k], RG.Y[j] - RG.Y[k]) < 12) STACK[k] = 1;
    });
  }
}

// Start of a route: a road point near the car, going your way, on your level.
function startNode(c) {
  const [x, y, z] = c.pos, moving = Math.abs(c.speed || 0) > 1;
  let best = -1, bs = Infinity;
  RG.near(x, y, 40, (k) => {
    const d = Math.hypot(RG.X[k] - x, RG.Y[k] - y);
    if (d > 40) return;
    let sc = d;
    if (Math.abs(Math.cos(RG.H[k] - c.yaw)) < 0.7) sc += moving ? 30 : 15;   // parked cars still face their way
    if (!isNaN(Z[k]) && z !== undefined) { if (Math.abs(Z[k] - z) > 4) sc += 200; }
    else if (E.node >= 0 && UP[k] !== E.up) sc += 60;
    if (sc < bs) { bs = sc; best = k; }
  });
  return best >= 0 ? best : nearestNode(x, y, 80);
}

// A* with a binary heap. Returns node list or null.
function findRoute(from, to, fastest, yaw) {
  const { n, X, Y, C, adj } = RG;
  const g = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
  const heap = [], hk = [];
  const hmax = fastest ? 1 / SPEED[3] : 1;
  const push = (v, f) => {
    let i = heap.length; heap.push(v); hk.push(f);
    while (i) { const p = (i - 1) >> 1; if (hk[p] <= f) break; heap[i] = heap[p]; hk[i] = hk[p]; i = p; }
    heap[i] = v; hk[i] = f;
  };
  const pop = () => {
    const top = heap[0], v = heap.pop(), f = hk.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= f) break;
        heap[i] = heap[c]; hk[i] = hk[c]; i = c;
      }
      heap[i] = v; hk[i] = f;
    }
    return top;
  };
  const tx = X[to], ty = Y[to];
  g[from] = 0; push(from, 0);
  let seen = 0;
  while (heap.length) {
    const u = pop();
    if (u === to) break;
    if (++seen > 400000) return null;
    const a = adj[u];
    for (let i = 0; i < a.length; i += 3) {
      const v = a[i];
      if (otherLevel(u, v, a[i + 2])) continue;     // no jumping between stacked roads
      const cost = fastest ? a[i + 1] / SPEED[Math.min(C[u], C[v])] + a[i + 2] : a[i + 1] + a[i + 2] * 10;
      let nd = g[u] + cost;
      if (u === from && yaw !== undefined &&                // starting backwards costs a U-turn
        (X[v] - X[u]) * Math.cos(yaw) + (Y[v] - Y[u]) * Math.sin(yaw) < 0) nd += fastest ? 12 : 120;
      if (nd < g[v]) { g[v] = nd; prev[v] = u; push(v, nd + Math.hypot(X[v] - tx, Y[v] - ty) * hmax); }
    }
  }
  if (prev[to] < 0 && from !== to) return null;
  const path = [];
  for (let v = to; v >= 0; v = prev[v]) path.push(v);
  return path.reverse();
}


// ---- Elevation: learn road heights from the car, split roads into ground / bridge parts ----
// Without learned heights, highways count as bridges (same as before).
const ELEV_KEY = 'heights.v1';
const Z = new Float32Array(RG.n).fill(NaN);       // learned height per road point
const UP = new Uint8Array(RG.n);                  // 1 = bridge / above the roads around it
// Highway level: class-3 roads, plus lanes of the same freeway that the route data files under city
// roads (drawn white on the game map and running right beside a highway for nearly all their length).
const HI = (() => {
  const hw = new Set(roads.hw || []), hi = new Uint8Array(RG.n);
  for (let k = 0; k < RG.n; k++) hi[k] = RG.C[k] === 3 ? 1 : 0;
  // A white piece joins the highway level when nearly all of it runs beside highway-level road.
  const pass = (r, cos, need) => {
    const cnt = new Map();
    for (let k = 0; k < RG.n; k++) {
      if (hi[k] || !hw.has(RG.seg[k])) continue;
      let near = false;
      RG.near(RG.X[k], RG.Y[k], r, (j) => {
        if (!near && hi[j] && Math.abs(Math.cos(RG.H[j] - RG.H[k])) > cos &&
          Math.hypot(RG.X[j] - RG.X[k], RG.Y[j] - RG.Y[k]) < r) near = true;
      });
      const c = cnt.get(RG.seg[k]) || [0, 0];
      c[0]++; if (near) c[1]++;
      cnt.set(RG.seg[k], c);
    }
    const add = new Set();
    for (const [s, [n, m]] of cnt) if (n >= 8 && m / n >= need) add.add(s);
    for (let k = 0; k < RG.n; k++) if (add.has(RG.seg[k])) hi[k] = 1;
    return add.size;
  };
  pass(12, 0.95, 0.9);                            // lanes right beside a highway
  for (let i = 0; i < 3 && pass(25, 0.8, 0.85); i++);   // then the lanes and links next to those
  // Short white links with both ends on highway-level road (U-turns, lane links) are up there too.
  const first = new Map(), last = new Map();
  for (let k = 0; k < RG.n; k++) { if (!first.has(RG.seg[k])) first.set(RG.seg[k], k); last.set(RG.seg[k], k); }
  const endUp = (e) => {
    let yes = false;
    RG.near(RG.X[e], RG.Y[e], 9, (j) => {
      if (!yes && hi[j] && RG.seg[j] !== RG.seg[e] && Math.hypot(RG.X[j] - RG.X[e], RG.Y[j] - RG.Y[e]) < 9) yes = true;
    });
    return yes;
  };
  for (const [s, a] of first) {
    const b = last.get(s);
    if (hi[a] || !hw.has(s)) continue;
    let len = 0;
    for (let k = a; k < b; k++) len += Math.hypot(RG.X[k + 1] - RG.X[k], RG.Y[k + 1] - RG.Y[k]);
    if (len < 150 && endUp(a) && endUp(b)) for (let k = a; k <= b; k++) hi[k] = 1;
  }
  return hi;
})();
for (let k = 0; k < RG.n; k++) UP[k] = HI[k];

function setRuns(P) {
  P.runs = [];
  let k0 = 0;
  for (let k = 1; k <= P.n; k++) {
    if (k === P.n || UP[P.start + k] !== UP[P.start + k0]) {
      P.runs.push({ up: UP[P.start + k0], pts: runPts(P, k0, Math.min(P.n - 1, k)) });  // overlap 1 point
      k0 = k;
    }
  }
}
for (const P of polys) setRuns(P);

// Are you up on a bridge? 1 yes, 0 no, -1 unknown (from learned ground heights around you).
function carUp(x, y, z) {
  let lo = Infinity;
  RG.near(x, y, 120, (k) => { if (!UP[k] && Z[k] < lo) lo = Z[k]; });
  return lo === Infinity ? -1 : z > lo + 5 ? 1 : 0;
}
// Nearest road point that runs along the car, on your level. Roads whose height isn't learned yet
// are judged by bridge / ground; with no heights at all, the ground road wins a close call.
function matchNode(x, y, yaw, r = 7, z) {
  let best = -1, bs = Infinity;
  const up = z === undefined ? -2 : carUp(x, y, z);
  RG.near(x, y, r, (k) => {
    if (z !== undefined && !isNaN(Z[k]) && Math.abs(Z[k] - z) > 4) return;
    const d = Math.hypot(RG.X[k] - x, RG.Y[k] - y);
    if (d > r || Math.abs(Math.cos(RG.H[k] - yaw)) <= 0.8) return;
    let sc = d;
    if (isNaN(Z[k]) && up > -2) sc += up === -1 ? (UP[k] ? 6 : 0) : (UP[k] !== up ? 8 : 0);
    if (sc < bs) { bs = sc; best = k; }
  });
  return best;
}

// Re-decide bridge / ground for road points around (x, y). Returns changed pieces.
function relevel(x, y, r = 50) {
  const { X, Y, C, H, seg } = RG, changed = new Set();
  RG.near(x, y, r, (k) => {
    let z = Z[k], up;
    if (isNaN(z)) {                               // not driven: copy from a driven parallel lane nearby
      let bd = 10, bj = -1;
      RG.near(X[k], Y[k], 10, (j) => {
        if (isNaN(Z[j])) return;
        const d = Math.hypot(X[j] - X[k], Y[j] - Y[k]);
        if (d < bd && Math.abs(Math.sin(H[j] - H[k])) < 0.35) { bd = d; bj = j; }
      });
      if (bj >= 0) z = Z[bj];
    }
    if (isNaN(z)) up = HI[k];
    else {
      let lower = false, same = false;
      RG.near(X[k], Y[k], 40, (j) => {
        if (seg[j] === seg[k] || isNaN(Z[j]) || Math.hypot(X[j] - X[k], Y[j] - Y[k]) > 40) return;
        if (Z[j] < z - 4.5) lower = true;
        else if (Math.abs(Z[j] - z) < 2 && Math.abs(Math.sin(H[j] - H[k])) > 0.35) same = true;
      });
      up = lower ? 1 : same ? 0 : HI[k];
    }
    if (UP[k] !== up) { UP[k] = up; changed.add(seg[k]); }
  });
  return changed;
}
function applyChanges(changed) {
  for (const i of changed) {
    const P = polys[i];
    setRuns(P);
    const [x0, y0, x1, y1] = P.box;
    for (const [k, t] of tiles) if (t.r && t.r[0] < x1 && t.r[2] > x0 && t.r[1] < y1 && t.r[3] > y0) tiles.delete(k);
  }
}
try {                                             // saved heights: [x, y, z, ...]
  const a = JSON.parse(w.getKV(ELEV_KEY) || '[]'), touched = new Set();
  for (let i = 0; i + 2 < a.length; i += 3) {
    const k = nearestNode(a[i], a[i + 1], 2);
    if (k >= 0) { Z[k] = a[i + 2]; touched.add(Math.floor(a[i] / 80) * 100000 + Math.floor(a[i + 1] / 80)); }
  }
  for (const t of touched) relevel(Math.floor(t / 100000) * 80 + 40, (t % 100000 + 100000) % 100000 * 80 + 40, 100);
  for (const P of polys) setRuns(P);
} catch { /* no saved heights */ }

const E = { last: null, lastRelevel: 0, dirty: false, lastSave: 0, node: -1, up: 0 };
function learnHeight(c, now) {
  const [x, y, z] = c.pos;
  E.node = matchNode(x, y, c.yaw, 7, z);
  E.up = E.node >= 0 ? UP[E.node] : 0;
  if (S.learnHeights === false || !c.state.roam || c.airborne || Math.abs(c.speed || 0) < 3 || E.node < 0) return;
  if (E.last && Math.hypot(E.last[0] - x, E.last[1] - y) < 4) return;
  E.last = [x, y];
  const k = E.node;
  Z[k] = isNaN(Z[k]) ? z : Z[k] * 0.7 + z * 0.3;
  E.dirty = true;
  if (now - E.lastRelevel > 300) { E.lastRelevel = now; applyChanges(relevel(x, y)); }
}
function saveHeights(now) {
  if (!E.dirty || now - E.lastSave < 10000) return;
  E.lastSave = now; E.dirty = false;
  const out = [];
  for (let k = 0; k < RG.n; k++) if (!isNaN(Z[k])) out.push(Math.round(RG.X[k] * 10) / 10, Math.round(RG.Y[k] * 10) / 10, Math.round(Z[k] * 10) / 10);
  w.setKV(ELEV_KEY, JSON.stringify(out));
}
function pointIn(o, x, y) {                       // point in polygon (even-odd)
  let inside = false;
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
    if ((o[i + 1] > y) !== (o[j + 1] > y) && x < (o[j] - o[i]) * (y - o[i + 1]) / (o[j + 1] - o[i + 1]) + o[i]) inside = !inside;
  }
  return inside;
}

// Active route state
const R = { path: null, pts: null, cum: null, time: null, turns: [], target: null, mode: '', at: 0, last: -1e9 };

function buildRoute(path) {
  const { X, Y, C, junc, seg } = RG, m = path.length;
  const pts = new Float32Array(m * 2), cum = new Float32Array(m), time = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    pts[i * 2] = X[path[i]]; pts[i * 2 + 1] = Y[path[i]];
    if (i) {
      const L = Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
      cum[i] = cum[i - 1] + L;
      time[i] = time[i - 1] + L / SPEED[Math.min(C[path[i]], C[path[i - 1]])];
    }
  }
  // Heading change measured 25 m before and after each junction node.
  const back = (i, d) => { let j = i; while (j > 0 && cum[i] - cum[j] < d) j--; return j; };
  const fwd = (i, d) => { let j = i; while (j < m - 1 && cum[j] - cum[i] < d) j++; return j; };
  const turns = [];
  for (let i = 1; i < m - 1; i++) {
    const sw = seg[path[i]] !== seg[path[i - 1]] || seg[path[i]] !== seg[path[i + 1]];
    if (!junc[path[i]] && !sw) continue;
    const a = back(i, 35), b = fwd(i, 35);
    if (a === i || b === i) continue;
    const h1 = Math.atan2(pts[i * 2 + 1] - pts[a * 2 + 1], pts[i * 2] - pts[a * 2]);
    const h2 = Math.atan2(pts[b * 2 + 1] - pts[i * 2 + 1], pts[b * 2] - pts[i * 2]);
    let d = h2 - h1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) < 0.45) continue;                     // under ~26 deg: keep going
    const last = turns[turns.length - 1];
    if (last && cum[i] - cum[last.i] < 40) { if (Math.abs(d) > Math.abs(last.d)) { last.i = i; last.d = d; } continue; }
    turns.push({ i, d });
  }
  return { pts, cum, time, turns };
}

function updateRoute(c, now) {
  if (S.route === false || !c.gps || !c.gps.on) { R.path = null; R.target = null; return; }
  const [px, py] = c.pos, [gx, gy] = c.gps.pos;
  const mode = S.routeMode || 'fastest';
  const moved = !R.target || Math.hypot(R.target[0] - gx, R.target[1] - gy) > 15 || R.mode !== mode;
  let off = false;
  if (R.path) {                                           // progress: nearest route point ahead
    const { pts } = R, m = R.cum.length;
    let bi = R.at, bd = Infinity;
    for (let i = Math.max(0, R.at - 5); i < Math.min(m, R.at + 60); i++) {
      const d = Math.hypot(pts[i * 2] - px, pts[i * 2 + 1] - py);
      if (d < bd) { bd = d; bi = i; }
    }
    R.at = bi;
    off = bd > 35;
  }
  if ((moved || off || !R.path) && now - R.last > (R.path || moved ? 800 : 3000)) {
    R.last = now; R.target = [gx, gy]; R.mode = mode;
    const a = startNode(c);
    let b = nearestNode(gx, gy, 300);
    if (b < 0) b = nearestNode(gx, gy, 1500);        // target far from any road: go as close as we can
    const t0 = performance.now();
    const path = a >= 0 && b >= 0 ? findRoute(a, b, mode === 'fastest', Math.abs(c.speed || 0) > 1 ? c.yaw : undefined) : null;
    R.ms = performance.now() - t0;
    if (path && path.length > 1) { Object.assign(R, buildRoute(path)); R.path = path; R.at = 0; }
    else R.path = null;
  }
}

// ---- Learned roads (driven where the map has no road) ----------------------
const LEARN_KEY = 'learnedRoads.v1';
let learned = [];             // [[x, y, x, y, ...], ...]
try { learned = JSON.parse(w.getKV(LEARN_KEY) || '[]'); } catch { learned = []; }
let crumb = null, lastCrumb = null, dirty = false, lastSave = 0;

// ---- Interchange highlight: the ramp you're on, from where it starts to the next split ----
const RAMP = { pts: null, nodes: null, last: -1e9, made: -1e9 };
// Highways, bridges and their ramps: pieces drawn white on the game's own map (roads.hw).
const HWN = new Uint8Array(RG.n);
{
  const hw = new Set(roads.hw || []);
  for (let k = 0; k < RG.n; k++) HWN[k] = RG.C[k] === 3 || hw.has(RG.seg[k]) ? 1 : 0;
}
initStack();
// Ways to go on from node j when travelling along (hx, hy); returns [[node, dir], ...] one per piece.
function onward(j, dir, hx, hy) {
  const out = [], { X, Y, seg, adj } = RG;
  const step = (q, d) => {
    const q2 = q + d;
    if (q2 < 0 || q2 >= RG.n || seg[q2] !== seg[q]) return false;
    const dx = X[q2] - X[q], dy = Y[q2] - Y[q], L = Math.hypot(dx, dy) || 1;
    return (dx * hx + dy * hy) / L > 0.5;
  };
  if (step(j, dir)) out.push([j, dir]);
  const a = adj[j], used = new Set([seg[j]]);
  for (let i = 0; i < a.length; i += 3) {
    const q = a[i];
    if (a[i + 2] !== 0 || used.has(seg[q]) || otherLevel(j, q)) continue;
    for (const d of [1, -1]) if (step(q, d)) { out.push([q, d]); used.add(seg[q]); break; }
  }
  return out;
}
// Walk from node k in direction dir until the road splits (or merges, going back); max len metres.
function walk(k, dir, len) {
  const { X, Y } = RG, nodes = [k];
  let d = 0, j = k, jd = dir, hx = Math.cos(RG.H[k]) * dir, hy = Math.sin(RG.H[k]) * dir;
  for (let guard = 0; guard < 2000 && d < len; guard++) {
    const opts = onward(j, jd, hx, hy);
    if (opts.length !== 1 && d > 25) break;              // split ahead: the next interchange starts here
    if (!opts.length) break;
    let [q, qd] = opts[0];
    if (opts.length > 1) [q, qd] = opts.find((o) => o[0] === j) || opts[0];
    if (q !== j) { nodes.push(q); j = q; jd = qd; }
    const n2 = j + jd;
    const dx = X[n2] - X[j], dy = Y[n2] - Y[j], L = Math.hypot(dx, dy) || 1;
    hx = dx / L; hy = dy / L; d += L;
    nodes.push(n2); j = n2;
  }
  return nodes;
}
const EX = { list: null, dist: 0, split: -1 };           // exits at the next split ahead
// A ground road running right under a highway looks white on the game map too: not a ramp.
function underHighway(k) {
  if (UP[k] || HI[k]) return false;
  let yes = false;
  RG.near(RG.X[k], RG.Y[k], 15, (j) => {
    if (!yes && (UP[j] || HI[j]) && Math.abs(Math.cos(RG.H[j] - RG.H[k])) > 0.8 &&
      Math.hypot(RG.X[j] - RG.X[k], RG.Y[j] - RG.Y[k]) < 15 && (isNaN(Z[j]) || isNaN(Z[k]) || Z[j] - Z[k] > 4)) yes = true;
  });
  return yes;
}
// Keep the shown exits steady: a new split replaces the shown one only after it has been seen
// 3 times in a row (~0.75 s); the shown one stays until you pass it, or ~1.5 s without a match.
const XS = { shown: null, at: [0, 0], cand: null, candAt: [0, 0], n: 0, lost: 0 };
function sigOf(list) { return list.map((o) => o.side + ':' + o.name).join('|'); }
function steadyExits(c, now) {
  const fresh = EX.list, fAt = fresh ? [RG.X[EX.split], RG.Y[EX.split]] : null;
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 30;
  const ahead = (p) => {                                    // still in front of the car?
    const vx = p[0] - c.pos[0], vy = p[1] - c.pos[1];
    return vx * Math.cos(c.yaw) + vy * Math.sin(c.yaw) > -5 && Math.hypot(vx, vy) < EXIT_RANGE + 100;
  };
  if (XS.shown && !ahead(XS.at)) XS.shown = null;           // passed it
  if (fresh && XS.shown && same(fAt, XS.at)) {              // same split: refresh names and distance
    XS.shown = fresh; XS.at = fAt; XS.lost = now; XS.n = 0;
  } else if (fresh) {
    if (XS.cand && same(fAt, XS.candAt) && sigOf(fresh) === sigOf(XS.cand)) XS.n++;
    else { XS.cand = fresh; XS.candAt = fAt; XS.n = 1; }
    XS.cand = fresh;
    if (!XS.shown || XS.n >= 3) { XS.shown = fresh; XS.at = fAt; XS.lost = now; XS.n = 0; }
  } else {
    XS.cand = null; XS.n = 0;
    if (XS.shown && now - XS.lost > 1500) XS.shown = null;
  }
  EX.list = XS.shown;
  if (XS.shown) EX.dist = Math.hypot(XS.at[0] - c.pos[0], XS.at[1] - c.pos[1]);
}
function updateRamp(c, now) {
  const [x, y] = c.pos;
  if (now - RAMP.last < 250) return;
  RAMP.last = now;
  const keep = RAMP.pts && (() => {                       // keep the ramp while you stay on it
    let bd = Infinity;
    for (let i = 0; i < RAMP.pts.length; i += 2) bd = Math.min(bd, Math.hypot(RAMP.pts[i] - x, RAMP.pts[i + 1] - y));
    return bd < 18;
  })();
  const k = Math.abs(c.speed || 0) < 2 ? -1 : matchNode(x, y, c.yaw, 12, c.pos[2]);
  if (k < 0) { if (!keep) RAMP.pts = null; EX.list = null; steadyExits(c, now); return; }
  const dir = Math.cos(RG.H[k] - c.yaw) >= 0 ? 1 : -1;
  // Only on highways, bridges and their ramps (several exits); not on city streets.
  if (!HWN[k] || underHighway(k)) { if (!keep) RAMP.pts = null; EX.list = null; steadyExits(c, now); return; }
  const fwd = walk(k, dir, 2500);
  updateExits(fwd, c);
  steadyExits(c, now);
  if (keep && now - RAMP.made < 4000) return;
  RAMP.pts = null;
  if (HI[k] && !EX.list) return;                // plain highway, no exit coming: nothing to show
  const back = walk(k, -dir, 500);
  const nodes = back.reverse().concat(fwd.slice(1));
  if (nodes.length < 3) return;
  RAMP.nodes = nodes; RAMP.made = now;
  RAMP.pts = new Float32Array(nodes.length * 2);
  nodes.forEach((v, i) => { RAMP.pts[i * 2] = RG.X[v]; RAMP.pts[i * 2 + 1] = RG.Y[v]; });
}
// Keep driving "most straight" at each split; returns the node where you'd be after len metres.
function follow(w, len, seen) {
  let d = 0, nodes = w;
  for (let hop = 0; hop < 12; hop++) {
    if (seen) for (const v of nodes) seen.push(v);
    for (let i = 1; i < nodes.length; i++) d += Math.hypot(RG.X[nodes[i]] - RG.X[nodes[i - 1]], RG.Y[nodes[i]] - RG.Y[nodes[i - 1]]);
    const j = nodes[nodes.length - 1], pj = nodes[nodes.length - 2];
    if (d >= len || pj === undefined) return j;
    const hx = RG.X[j] - RG.X[pj], hy = RG.Y[j] - RG.Y[pj], L = Math.hypot(hx, hy) || 1;
    const opts = onward(j, j > pj && RG.seg[j] === RG.seg[pj] ? 1 : -1, hx / L, hy / L);
    if (!opts.length) return j;
    let best = opts[0], bc = -2;
    for (const [q, qd] of opts) {
      const q2 = q + qd, dx = RG.X[q2] - RG.X[q], dy = RG.Y[q2] - RG.Y[q];
      const c = (dx * hx + dy * hy) / ((Math.hypot(dx, dy) || 1) * L);
      if (c > bc) { bc = c; best = [q, qd]; }
    }
    nodes = walk(best[0], best[1], len - d);
  }
  return nodes[nodes.length - 1];
}

// Where the road splits ahead: one entry per way out, sorted left to right, with the area it leads to.
const EXIT_RANGE = 1000;                                  // metres ahead to look for the next split
function updateExits(fwd, c) {
  EX.list = null;
  if (fwd.length < 3) return;
  let d = 0;
  for (let i = 1; i < fwd.length; i++) d += Math.hypot(RG.X[fwd[i]] - RG.X[fwd[i - 1]], RG.Y[fwd[i]] - RG.Y[fwd[i - 1]]);
  if (d > EXIT_RANGE) return;
  const j = fwd[fwd.length - 1], pj = fwd[fwd.length - 2];
  if (c) {                                                  // only splits in the car's beam, not behind walls to the side
    const vx = RG.X[j] - c.pos[0], vy = RG.Y[j] - c.pos[1], vd = Math.hypot(vx, vy);
    const cone = vd < 40 ? 0.17 : 0.64;                     // ~80 deg close by, ~50 deg further on
    if (vd > 8 && (vx * Math.cos(c.yaw) + vy * Math.sin(c.yaw)) / vd < cone) return;
  }
  const hx = RG.X[j] - RG.X[pj], hy = RG.Y[j] - RG.Y[pj], L = Math.hypot(hx, hy) || 1;
  const h0 = Math.atan2(hy, hx);
  const dirAt = j > pj && RG.seg[j] === RG.seg[pj] ? 1 : -1;
  const opts = onward(j, dirAt, hx / L, hy / L);
  if (opts.length < 2) return;
  const here = placeAt(RG.X[j], RG.Y[j]), hereName = here.n || here.d;
  const onHw = HI[j] === 1;
  const list = opts.map(([q, qd]) => {
    const w = walk(q, qd, 900);
    let i = 0, run = 0;
    while (i + 1 < w.length && run < 120) { run += Math.hypot(RG.X[w[i + 1]] - RG.X[w[i]], RG.Y[w[i + 1]] - RG.Y[w[i]]); i++; }
    let a = Math.atan2(RG.Y[w[i]] - RG.Y[j], RG.X[w[i]] - RG.X[j]) - h0;
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    // Name: the first new area this way enters (like a road sign), or "Highway" when it climbs onto one.
    const seen = [];
    follow(w, 1500, seen);
    let name = '', dist = 0, hw = false;
    for (let i = 0; i < seen.length; i += 3) {
      const v = seen[i];
      if (i) dist += Math.hypot(RG.X[v] - RG.X[seen[i - 3]], RG.Y[v] - RG.Y[seen[i - 3]]);
      if (!onHw && dist < 600 && HI[v]) hw = true;
      const pl = placeAt(RG.X[v], RG.Y[v]), nm = pl.n || pl.d;
      if (nm && nm !== hereName) { name = nm; break; }
    }
    if (hw) name = name ? `Highway · ${name}` : 'Highway';
    return { a, name, nodes: new Set(w.slice(0, 6)) };
  });
  if (list.every((o) => o.name === list[0].name)) for (const o of list) o.name = '';   // same name: arrows only
  list.sort((p, q) => q.a - p.a);                          // most left first
  const ahead = list.reduce((b, o) => (Math.abs(o.a) < Math.abs(b.a) ? o : b), list[0]);
  for (const o of list) o.side = o === ahead ? 'ahead' : o.a > 0 ? 'left' : 'right';
  EX.list = list; EX.dist = d; EX.split = j;
}

function learn(c) {
  if (S.learn === false || !c.state.roam || c.airborne || Math.abs(c.speed || 0) < 4) { endCrumb(); return; }
  const [x, y] = c.pos;
  if (lastCrumb && Math.hypot(x - lastCrumb[0], y - lastCrumb[1]) < 8) return;
  if (offRoad(x, y) > 6) {
    if (!crumb || (lastCrumb && Math.hypot(x - lastCrumb[0], y - lastCrumb[1]) > 30)) { endCrumb(); crumb = []; }
    crumb.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
    lastCrumb = [x, y];
    if (crumb.length >= 12) { const tail = crumb.slice(-2); endCrumb(); crumb = tail; }
  } else endCrumb();
}
function endCrumb() {
  if (crumb && crumb.length >= 4) {
    learned.push(crumb);
    dirty = true;
    invalidateNear(crumb);
  }
  crumb = null;
}
function saveLearned(now) {
  if (!dirty || now - lastSave < 5000) return;
  lastSave = now; dirty = false;
  w.setKV(LEARN_KEY, JSON.stringify(learned.slice(-3000)));
}
w.on('action', (k) => {
  if (k === 'exportDebug') dbgExport();
  if (k === 'forgetLearned') { learned = []; w.setKV(LEARN_KEY, null); tiles.clear(); }
  if (k === 'forgetHeights') { Z.fill(NaN); for (let i = 0; i < RG.n; i++) UP[i] = HI[i]; for (const P of polys) setRuns(P); w.setKV(ELEV_KEY, null); tiles.clear(); }
  if (k === 'clearSurvey') { survey = []; w.setKV(SURVEY_KEY, null); }
  if (k === 'exportSurvey') {
    w.setKV(SURVEY_KEY, JSON.stringify(survey));
    w.exportFile('Area survey', 'bayview-area-survey.json', 'application/json',
      JSON.stringify({ v: 1, areas: AREAS, pts: survey }));
  }
});


// ---- Area survey: record which neighbourhood you're in, to build the area map ----
const AREAS = ["Jackson Heights", "Pigeon Park", "Beacon Hill East", "Beacon Hill West", "Hotel Plaza", "City Center", "Fort Union", "El Norte", "South Market", "Stadium", "Airport", "Coal Harbor East", "Coal Harbor West"];
const SURVEY_KEY = 'areaSurvey.v1';
let survey = [];               // [x, y, areaIndex, ...]
try { survey = JSON.parse(w.getKV(SURVEY_KEY) || '[]'); } catch { survey = []; }
let surveyIdx = -1, surveyLast = null, surveyDirty = false, surveySaved = 0;
const surveyArea = () => (surveyIdx >= 0 ? surveyIdx : Math.max(0, AREAS.indexOf(S.surveyArea)));
function surveyStep(c) {
  if (!S.survey || !c.state.world) return;
  const [x, y] = c.pos;
  if (surveyLast && Math.hypot(x - surveyLast[0], y - surveyLast[1]) < 20) return;
  surveyLast = [x, y];
  survey.push(Math.round(x), Math.round(y), surveyArea());
  surveyDirty = true;
}
function surveySave(now) {
  if (!surveyDirty || now - surveySaved < 5000) return;
  surveySaved = now; surveyDirty = false;
  w.setKV(SURVEY_KEY, JSON.stringify(survey));
}

// ---- Themes (Waze-like) --------------------------------------------------
const THEMES = {
  night: { bg: '#1f2833', lot: '#334052', casing: '#0d1218', roads: ['#3b4858', '#71839a', '#d3dce6', '#f6b93b'],
    hwCasing: '#6b4300', route: '#3fe0ff', routeCasing: '#05505e', ramp: '#ffffff', rampCasing: '#0d1218', shadow: 'rgba(0,0,0,.65)', pin: '#ff5d73' },
  day: { bg: '#e9edf1', lot: '#d8dee5', casing: '#9aa7b5', roads: ['#d5dce3', '#ffffff', '#fff2a6', '#ffb02e'],
    hwCasing: '#b87400', route: '#0098c8', routeCasing: '#003f52', ramp: '#ffffff', rampCasing: '#5f6b7a', shadow: 'rgba(0,0,0,.30)', pin: '#e8384f' },
};

// ---- Tile cache --------------------------------------------------------------
const TILE = 512;                         // px per tile
const tiles = new Map();                  // "lvl:tx:ty:theme" -> { cv, used }
let tileTheme = '', buildBudget = 0;

let tileMode = '';                 // 'u' = you're under a bridge: bridges drawn see-through
function tileKey(p, tx, ty) { return `${tileMode}${p}:${tx}:${ty}`; }
function invalidateNear(line) {
  for (const k of [...tiles.keys()]) {
    const [p, tx, ty] = k.split(':').map(Number), tw = TILE / p;
    for (let i = 0; i < line.length; i += 2)
      if (line[i] > tx * tw - 30 && line[i] < (tx + 1) * tw + 30 && line[i + 1] > ty * tw - 30 && line[i + 1] < (ty + 1) * tw + 30) { tiles.delete(k); break; }
  }
}

function buildTile(p, tx, ty, T) {
  const tw = TILE / p, x0 = tx * tw, y0 = ty * tw;
  const cv = document.createElement('canvas');
  cv.width = cv.height = TILE;
  const g = cv.getContext('2d');
  g.setTransform(p, 0, 0, -p, -x0 * p, (y0 + tw) * p);   // world -> tile px (north up)
  const ground = [[], [], [], []], up = [[], [], [], []], seen = new Set(), m = 60;
  for (let gx = Math.floor((x0 - m) / CELL); gx <= Math.floor((x0 + tw + m) / CELL); gx++)
    for (let gy = Math.floor((y0 - m) / CELL); gy <= Math.floor((y0 + tw + m) / CELL); gy++) {
      const list = grid.get(key(gx, gy));
      if (list) for (const i of list) if (!seen.has(i)) {
        seen.add(i);
        for (const r of polys[i].runs) (r.up ? up : ground)[polys[i].cls].push(r.pts);
      }
    }
  const path = (list) => {
    g.beginPath();
    for (const o of list) {
      g.moveTo(o[0], o[1]);
      for (let k = 2; k < o.length; k += 2) g.lineTo(o[k], o[k + 1]);
      g.closePath();
    }
  };
  const near = learned.filter((l) => l.some((v, i) => i % 2 === 0 && v > x0 - m && v < x0 + tw + m && l[i + 1] > y0 - m && l[i + 1] < y0 + tw + m));
  const learnedPath = () => {
    g.beginPath();
    for (const l of near) { g.moveTo(l[0], l[1]); for (let i = 2; i < l.length; i += 2) g.lineTo(l[i], l[i + 1]); }
  };
  const px1 = 1 / Math.max(p, 0.6);
  g.lineJoin = 'round'; g.lineCap = 'round';
  // Parking lots and plazas: flat areas under everything else.
  const lotList = lots.filter((l) => l.box[2] > x0 - m && l.box[0] < x0 + tw + m && l.box[3] > y0 - m && l.box[1] < y0 + tw + m);
  if (lotList.length) {
    g.beginPath();
    for (const { f } of lotList) {
      g.moveTo(f[0], f[1]);
      for (let i = 2; i < f.length; i += 2) g.lineTo(f[i], f[i + 1]);
      g.closePath();
    }
    g.fillStyle = T.lot; g.fill('evenodd');
    g.strokeStyle = T.lot; g.lineWidth = 3; g.stroke();
  }
  // Ground level: casings first, then fills (covers inner lane outlines).
  g.strokeStyle = T.casing; g.lineWidth = 2.4 * px1;
  for (const k of [0, 1, 2, 3]) if (ground[k].length) { path(ground[k]); g.stroke(); }
  if (near.length) { learnedPath(); g.lineWidth = 12; g.stroke(); }
  for (const k of [0, 1, 2, 3]) if (ground[k].length) { path(ground[k]); g.fillStyle = T.roads[k]; g.fill('nonzero'); }
  if (near.length) { learnedPath(); g.strokeStyle = T.roads[1]; g.lineWidth = 9; g.stroke(); }
  // Bridges: dark gap + drop shadow so roads clearly pass underneath, then casing and fill.
  const all = up.flat();
  if (all.length && tileMode === 'u') {
    path(all);
    g.globalAlpha = 0.28; g.fillStyle = T.roads[3]; g.fill('nonzero');
    g.globalAlpha = 0.9; g.setLineDash([5 * px1, 4 * px1]); g.strokeStyle = T.roads[3]; g.lineWidth = 2 * px1; g.stroke();
    g.setLineDash([]); g.globalAlpha = 1;
  } else if (all.length) {
    path(all);
    g.save();
    g.shadowColor = T.shadow; g.shadowBlur = 12; g.shadowOffsetY = 5;
    g.strokeStyle = T.bg; g.lineWidth = 7 / p; g.stroke();
    g.restore();
    for (const k of [0, 1, 2, 3]) {
      if (!up[k].length) continue;
      path(up[k]);
      g.strokeStyle = k === 3 ? T.hwCasing : T.casing; g.lineWidth = 3.2 * px1; g.stroke();
    }
    for (const k of [0, 1, 2, 3]) if (up[k].length) { path(up[k]); g.fillStyle = T.roads[k]; g.fill('nonzero'); }
  }
  return cv;
}

function getTile(p, tx, ty, T) {
  const k = tileKey(p, tx, ty);
  let t = tiles.get(k);
  if (!t && buildBudget > 0) {
    buildBudget--;
    t = { cv: buildTile(p, tx, ty, T), used: performance.now(), r: [tx * TILE / p, ty * TILE / p, (tx + 1) * TILE / p, (ty + 1) * TILE / p] };
    tiles.set(k, t);
    if (tiles.size > 160) {                     // drop least recently used (never the new one)
      let oldK = null, oldU = Infinity;
      for (const [kk, v] of tiles) if (kk !== k && v.used < oldU) { oldU = v.used; oldK = kk; }
      tiles.delete(oldK);
    }
  }
  if (t) t.used = performance.now();
  return t ? t.cv : null;
}

// ---- DOM -----------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const wrap = $('wrap'), frame = $('frame'), cv = $('map'), info = $('info');
const place = $('place'), districtEl = $('district'), areaEl = $('area');
const speedEl = $('speed'), spdNum = $('spdNum'), spdUnit = $('spdUnit'), gpsDist = $('gpsDist');
const ctx = cv.getContext('2d');

let S = { ...w.settings };
let zoomMul = 1, userHidden = false, spanNow = 0, northUp = false;
w.on('settings', (s) => { if (s.surveyArea !== S.surveyArea) surveyIdx = -1; S = { ...s }; zoomMul = 1; });
w.on('hotkey', (id) => {
  if (id === 'zoomIn') zoomMul = Math.max(0.25, zoomMul / 1.4);
  if (id === 'zoomOut') zoomMul = Math.min(4, zoomMul * 1.4);
  if (id === 'toggle') userHidden = !userHidden;
  if (id === 'bugMark') dbgMark(lastCar);
  if (id === 'northUp') northUp = !northUp;
  if (id === 'areaNext') surveyIdx = (surveyArea() + 1) % AREAS.length;
  if (id === 'areaPrev') surveyIdx = (surveyArea() + AREAS.length - 1) % AREAS.length;
});

const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
let lastLayout = '';

function layout(size, tilt, W, H, carY) {
  const sig = [S.corner, S.marginX, S.marginY, size, S.theme, S.shape, tilt, W, H].join('|');
  if (sig === lastLayout) return;
  lastLayout = sig;
  const c = S.corner || 'bottom-left';
  const mx = `${S.marginX ?? 24}px`, my = `${S.marginY ?? 24}px`, st = wrap.style;
  st.left = c.endsWith('left') ? mx : 'auto';
  st.right = c.endsWith('right') ? mx : 'auto';
  st.top = c.startsWith('top') ? my : 'auto';
  st.bottom = c.startsWith('bottom') ? my : 'auto';
  st.width = `${size}px`;
  wrap.classList.toggle('day', S.theme === 'day');
  frame.className = S.shape === 'circle' ? 'circle' : 'square';
  frame.style.width = frame.style.height = `${size}px`;
  cv.style.width = `${W}px`;
  cv.style.left = `${(size - W) / 2}px`;
  cv.style.height = `${H}px`;
  cv.style.transformOrigin = `50% ${carY}px`;
  cv.classList.toggle('tilt', tilt);
}

function fmtDist(m, units) {
  if (units === 'mph') {
    const mi = m / 1609.344;
    return mi >= 0.1 ? `${mi.toFixed(1)} mi` : `${Math.round(m * 3.28084 / 10) * 10} ft`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}

// ---- Drawing -------------------------------------------------------------
function draw(c) {
  const size = S.size || 280;
  const T = THEMES[S.theme] || THEMES.night;
  if (tileTheme !== (S.theme || 'night')) { tiles.clear(); tileTheme = S.theme || 'night'; }
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const rotate = S.rotate !== false && !northUp;
  const tilt = !!(S.tilt && rotate);
  const H = tilt ? Math.round(size * 1.9) : size;            // taller and wider canvas fills the tilted view
  const W = tilt ? Math.round(size * 1.9) : size;
  const ox = (W - size) / 2;                                // canvas x of the frame's left edge
  const carY = rotate && (S.lookAhead !== false || tilt) ? H - size * 0.36 : size / 2;
  layout(size, tilt, W, H, carY);
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }

  // Zoom: base span, optional speed-based zoom-out, eased.
  const kmh = Math.abs(c.speed || 0) * 3.6;
  let target = (S.zoom || 400) * zoomMul;
  if (S.autoZoom !== false) target *= 1 + Math.min(kmh, 220) / 220 * 0.9;
  spanNow = spanNow ? spanNow + (target - spanNow) * 0.06 : target;
  const span = spanNow, s = size / span;

  const [px, py] = c.pos;
  const rot = rotate ? Math.PI / 2 - c.yaw : 0;
  const cs = Math.cos(rot) * s, sn = Math.sin(rot) * s;
  const cx = W / 2, cy = carY;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = T.bg;
  ctx.fillRect(0, 0, W, H);

  // Tiles: pick the level just sharper than the screen scale.
  const want = s * dpr;
  let p = 0.25;
  while (p < want && p < 8) p *= 2;
  const tw = TILE / p;
  let reach = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) / s + 20;
  buildBudget = 2;
  let under = false;                                      // under a bridge? then use see-through tiles
  if (S.seeThrough !== false && !E.up) {
    const seen = new Set();
    for (let gx = Math.floor((px - 60) / CELL); gx <= Math.floor((px + 60) / CELL) && !under; gx++)
      for (let gy = Math.floor((py - 60) / CELL); gy <= Math.floor((py + 60) / CELL) && !under; gy++) {
        const l = grid.get(key(gx, gy));
        if (l) for (const i of l) if (!seen.has(i)) {
          seen.add(i);
          for (const run of polys[i].runs) if (run.up && pointIn(run.pts, px, py)) { under = true; break; }
          if (under) break;
        }
      }
  }
  tileMode = under ? 'u' : '';
  ctx.setTransform(dpr * cs, -dpr * sn, -dpr * sn, -dpr * cs,
    dpr * (cx - px * cs + py * sn), dpr * (cy + px * sn + py * cs));
  ctx.imageSmoothingEnabled = true;
  const t0x = Math.floor((px - reach) / tw), t1x = Math.floor((px + reach) / tw);
  const t0y = Math.floor((py - reach) / tw), t1y = Math.floor((py + reach) / tw);
  for (let tx = t0x; tx <= t1x; tx++)
    for (let ty = t0y; ty <= t1y; ty++) {
      let img = getTile(p, tx, ty, T), pp = p, ttx = tx, tty = ty;
      if (!img) {                                    // fall back to a coarser cached tile
        for (let q = p / 2; q >= 0.25 && !img; q /= 2) {
          const qtw = TILE / q;
          const k = tileKey(q, Math.floor(tx * tw / qtw), Math.floor(ty * tw / qtw));
          if (tiles.has(k)) { img = tiles.get(k).cv; pp = q; ttx = Math.floor(tx * tw / qtw); tty = Math.floor(ty * tw / qtw); }
        }
      }
      if (!img) continue;
      const ptw = TILE / pp;
      ctx.save();
      ctx.transform(1 / pp, 0, 0, -1 / pp, ttx * ptw, (tty + 1) * ptw);
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    }
  // Road being learned right now
  if (crumb && crumb.length >= 4) {
    ctx.beginPath();
    ctx.moveTo(crumb[0], crumb[1]);
    for (let i = 2; i < crumb.length; i += 2) ctx.lineTo(crumb[i], crumb[i + 1]);
    ctx.lineTo(px, py);
    ctx.strokeStyle = T.roads[1];
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // While a route (or ramp) is shown, other roads fade so the line stands out.
  const showRamp = !R.path && S.rampHighlight !== false && RAMP.pts;
  const dim = (R.path || showRamp) && S.dimOthers !== false;
  if (dim) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.6; ctx.fillStyle = T.bg; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.restore();
  }
  if (showRamp) {
    const q = RAMP.pts;
    ctx.beginPath(); ctx.moveTo(q[0], q[1]);
    for (let i = 2; i < q.length; i += 2) ctx.lineTo(q[i], q[i + 1]);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = T.rampCasing; ctx.lineWidth = 13 / s; ctx.stroke();
    ctx.strokeStyle = T.ramp; ctx.lineWidth = 8 / s; ctx.stroke();
  }

  // Elevation layers drawn live: bridge above you turns see-through; route passes under bridges.
  const runsNear = (r, want) => {
    const out = [], seen = new Set();
    for (let gx = Math.floor((px - r) / CELL); gx <= Math.floor((px + r) / CELL); gx++)
      for (let gy = Math.floor((py - r) / CELL); gy <= Math.floor((py + r) / CELL); gy++) {
        const l = grid.get(key(gx, gy));
        if (l) for (const i of l) if (!seen.has(i)) {
          seen.add(i);
          for (const run of polys[i].runs) if (want(run)) out.push([polys[i].cls, run.pts]);
        }
      }
    return out;
  };
  const shape = (list) => {
    ctx.beginPath();
    for (const [, o] of list) { ctx.moveTo(o[0], o[1]); for (let k = 2; k < o.length; k += 2) ctx.lineTo(o[k], o[k + 1]); ctx.closePath(); }
  };
  const fillBy = (list) => {
    for (let k = 0; k < 4; k++) {
      const l = list.filter((e) => e[0] === k);
      if (l.length) { shape(l); ctx.fillStyle = T.roads[k]; ctx.fill('nonzero'); }
    }
  };
  const lx = (x) => ctx.lineWidth = x / s;
  // Route line (Waze-style blue with a dark casing), from the car onward.
  if (R.path) {
    const { pts } = R, m = R.cum.length;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let i = R.at + 1; i < m; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = T.routeCasing; ctx.lineWidth = 13 / s; ctx.stroke();
    ctx.strokeStyle = T.route; ctx.lineWidth = 8 / s; ctx.stroke();
    if (!under) {                                         // bridges over the route stay on top; route shows dashed beneath
      const bridges = runsNear(Math.min(reach, 600), (q) => q.up);
      if (bridges.length) {
        ctx.save();
        shape(bridges); ctx.fillStyle = T.bg; ctx.fill('nonzero');
        if (dim) ctx.globalAlpha = 0.4;
        shape(bridges); ctx.strokeStyle = T.hwCasing; lx(3); ctx.stroke();
        fillBy(bridges);
        ctx.globalAlpha = 1;
        shape(bridges); ctx.clip('nonzero');
        ctx.beginPath(); ctx.moveTo(px, py);
        for (let i = R.at + 1; i < m; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
        ctx.setLineDash([6 / s, 5 / s]); ctx.strokeStyle = T.routeCasing; lx(4); ctx.stroke();
        ctx.restore();
        ctx.beginPath();                                  // parts of the route that are ON a bridge stay on top
        for (let i = Math.max(1, R.at + 1); i < m; i++) {
          if (!UP[R.path[i]] || !UP[R.path[i - 1]]) continue;
          ctx.moveTo(pts[i * 2 - 2], pts[i * 2 - 1]); ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
        }
        if (E.up) ctx.moveTo(px, py), ctx.lineTo(pts[(R.at + 1 < m ? R.at + 1 : R.at) * 2], pts[(R.at + 1 < m ? R.at + 1 : R.at) * 2 + 1]);
        ctx.strokeStyle = T.routeCasing; lx(13); ctx.stroke();
        ctx.strokeStyle = T.route; lx(8); ctx.stroke();
      }
    }
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const toScreen = (x, y) => {
    const dx = x - px, dy = y - py;
    return [cx + dx * cs - dy * sn, cy - (dx * sn + dy * cs)];
  };

  drawPlaces(toScreen, ox, size, H, span, px, py);

  // GPS target pin (kept at the edge when off the map).
  let showDist = false;
  if (c.gps && c.gps.on) {
    let [tx, ty] = toScreen(c.gps.pos[0], c.gps.pos[1]);
    const top = H - size + 36, m = 18;
    const inside = tx > ox + m && tx < ox + size - m && ty > top && ty < H - m;
    if (!inside) {
      const dx = tx - cx, dy = ty - cy;
      const k = Math.min(Math.abs((dx > 0 ? ox + size - m - cx : cx - ox - m) / (dx || 1e-6)),
        Math.abs((dy > 0 ? H - m - cy : cy - top) / (dy || 1e-6)));
      tx = cx + dx * k; ty = cy + dy * k;
    }
    drawPin(tx, ty, T.pin);
    if (!R.path || S.showTurn === false) {
      setText(gpsDist, fmtDist(R.path ? R.cum[R.cum.length - 1] - R.cum[R.at] : Math.hypot(c.gps.pos[0] - px, c.gps.pos[1] - py), c.units));
      showDist = true;
    }
  }
  gpsDist.hidden = !showDist;
  drawTurn(c);
  drawExits();

  // Compass: the red tip always points north on the map.
  compass.hidden = S.showCompass === false;
  if (!compass.hidden) {
    const deg = Math.round(-rot * 1800 / Math.PI) / 10;
    if (deg !== lastDeg) { needle.style.transform = `rotate(${deg}deg)`; lastDeg = deg; }
    compass.classList.toggle('below', !gpsDist.hidden);
    compass.classList.toggle('locked', !rotate);
  }

  drawCar(cx, cy, rotate ? 0 : Math.PI / 2 - c.yaw, S.car || '#33ccff');
}

// Next-turn banner: arrow, distance to the turn, then time and distance left.
const compass = $('compass'), needle = $('needle');
let lastDeg = NaN;
const exitsEl = $('exits'), exCells = { left: $('ex_left'), ahead: $('ex_ahead'), right: $('ex_right') };
const exitsTop = $('exitsTop'), exTop = { left: $('exT_left'), ahead: $('exT_ahead'), right: $('exT_right') };
$('ver').textContent = `Bayview GPS v${VERSION}`;
const turnEl = $('turn'), turnIcon = $('turnIcon'), turnDist = $('turnDist'), turnText = $('turnText'), turnEta = $('turnEta');
const tctx = turnIcon.getContext('2d');
let lastIcon = '';
function turnName(d) {
  const a = Math.abs(d), side = d > 0 ? 'left' : 'right';
  if (a > 2.6) return ['u', 'Make a U-turn'];
  if (a > 1.95) return ['sharp-' + side, 'Sharp ' + side];
  if (a > 1.0) return [side, 'Turn ' + side];
  return ['slight-' + side, 'Keep ' + side];
}
function drawIcon(kind) {
  if (kind === lastIcon) return;
  lastIcon = kind;
  const g = tctx, k = turnIcon.width / 44;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, 44, 44);
  g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
  if (kind === 'arrive') {                                   // chequered flag
    g.fillRect(12, 8, 3, 30);
    for (let r = 0; r < 3; r++) for (let q = 0; q < 4; q++) if ((r + q) % 2 === 0) g.fillRect(15 + q * 5, 8 + r * 5, 5, 5);
    g.lineWidth = 1.5; g.strokeRect(15, 8, 20, 15);
    return;
  }
  const ang = { straight: 0, u: Math.PI, left: -Math.PI / 2, right: Math.PI / 2, 'slight-left': -Math.PI / 4,
    'slight-right': Math.PI / 4, 'sharp-left': -2.4, 'sharp-right': 2.4 }[kind] ?? 0;
  g.beginPath();
  if (kind === 'u') { g.moveTo(28, 38); g.lineTo(28, 18); g.arc(21, 18, 7, 0, Math.PI, true); g.lineTo(14, 28); g.stroke(); drawHead(g, 14, 32, Math.PI); return; }
  g.moveTo(22, 40); g.lineTo(22, 24);
  const ex = 22 + Math.sin(ang) * 13, ey = 24 - Math.cos(ang) * 13;
  g.lineTo(ex, ey); g.stroke();
  drawHead(g, ex, ey, ang);
}
function drawHead(g, x, y, ang) {
  g.save(); g.translate(x, y); g.rotate(ang);
  g.beginPath(); g.moveTo(0, -8); g.lineTo(8, 2); g.lineTo(-8, 2); g.closePath(); g.fill();
  g.restore();
}
function fmtTime(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
function drawExits() {
  const on = !!EX.list && S.exitPanel !== false, where = S.exitWhere || 'map';
  const onMap = on && where !== 'top', onTop = on && where !== 'map';
  exitsEl.hidden = !onMap;
  exitsTop.hidden = !onTop;
  if (!on) return;
  if (onMap) {
    gpsDist.hidden = true;                                 // the panel takes the top spot
  }
  if (onTop) exitsTop.style.opacity = String(Math.max(0, Math.min(100, S.exitOpacity ?? 85)) / 100);
  if (R.path && R.ps !== R.path) { R.pset = new Set(R.path); R.ps = R.path; }
  const onRoute = (o) => !!(o && R.path && [...o.nodes].some((v) => R.pset.has(v)));
  const mine = EX.list.some(onRoute);                       // with a GPS route: only the way you're going
  for (const side of ['left', 'ahead', 'right']) {
    let o = EX.list.find((e) => e.side === side);
    const route = onRoute(o);
    if (mine && !route) o = null;
    const cap = side === 'ahead' ? 'Straight ahead' : `Exit on the ${side}`;
    for (const el of [exCells[side], exTop[side]]) {
      el.classList.toggle('off', !o);
      el.classList.toggle('route', route);
      setText(el.children[1], o ? cap : '');
      setText(el.lastChild, o ? o.name : '');
    }
  }
}

function drawTurn(c) {
  const on = !!R.path && S.showTurn !== false;
  turnEl.hidden = !on;
  if (!on) return;
  const m = R.cum.length, here = R.cum[R.at];
  const next = R.turns.find((t) => t.i > R.at + 1);
  const left = R.cum[m - 1] - here;
  const k = Math.min(m - 1, R.at + 3), hx = R.pts[k * 2] - c.pos[0], hy = R.pts[k * 2 + 1] - c.pos[1];
  const back = Math.abs(c.speed || 0) > 1 && Math.hypot(hx, hy) > 4 && hx * Math.cos(c.yaw) + hy * Math.sin(c.yaw) < -0.5 * Math.hypot(hx, hy);
  if (back) {
    drawIcon('u');
    setText(turnDist, 'Now');
    setText(turnText, 'Make a U-turn');
  } else if (next && R.cum[next.i] - here < left - 30) {
    const [kind, text] = turnName(next.d);
    drawIcon(kind);
    setText(turnDist, fmtDist(R.cum[next.i] - here, c.units));
    setText(turnText, text);
  } else {
    drawIcon(left < 60 ? 'arrive' : 'straight');
    setText(turnDist, fmtDist(left, c.units));
    setText(turnText, left < 60 ? 'Arriving' : 'To destination');
  }
  setText(turnEta, `${fmtTime(R.time[m - 1] - R.time[R.at])} · ${fmtDist(left, c.units)}`);
}


// ---- Places: shops, garage and race starts (icons drawn once into small sprites) ----
const PLACE_STYLE = {
  perf: ['#1f63c4', 'Performance shop'], body: ['#1e7d40', 'Body shop'], spec: ['#f2c200', 'Car specialties'],
  graphics: ['#c62828', 'Graphics shop'], lot: ['#0b7d8f', 'Car lot'], megalow: ['#1f63c4', 'Mega Low Shop'],
  garage: ['#7b3fc4', 'Garage'], circuit: ['#15181d', 'Circuit'], sprint: ['#15181d', 'Sprint'], drag: ['#15181d', 'Drag'],
  drift: ['#15181d', 'Drift'], streetx: ['#15181d', 'Street X'], url: ['#15181d', 'URL race'], race: ['#15181d', 'Race'],
};
const sprites = {};
function sprite(kind) {
  if (sprites[kind]) return sprites[kind];
  if (kind === 'megalow') return (sprites[kind] = sprite('perf'));   // a performance shop with its own sign
  const dpr = Math.max(1, window.devicePixelRatio || 1), S0 = 26;
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(S0 * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr); g.translate(S0 / 2, S0 / 2);
  const [bg] = PLACE_STYLE[kind] || PLACE_STYLE.race;
  g.beginPath(); g.arc(0, 0, 11, 0, Math.PI * 2);
  g.fillStyle = bg; g.fill();
  g.lineWidth = 2; g.strokeStyle = '#ffffff'; g.stroke();
  const fg = kind === 'spec' ? '#15181d' : '#ffffff';
  g.fillStyle = fg; g.strokeStyle = fg; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  switch (kind) {
    case 'perf': {                                         // wrench
      g.save(); g.rotate(-Math.PI / 4);
      g.fillRect(-1.6, -2, 3.2, 9);
      g.beginPath(); g.arc(0, -4.5, 4.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = bg; g.fillRect(-1.5, -9.5, 3, 5.5);
      g.restore(); break;
    }
    case 'graphics': {                                     // paintbrush
      g.save(); g.rotate(Math.PI / 4);
      g.fillRect(-1.2, -8, 2.4, 7);                        // handle
      g.fillRect(-2.4, -1.5, 4.8, 2.2);                    // ferrule
      g.beginPath(); g.moveTo(-2.6, 1.2); g.lineTo(2.6, 1.2); g.quadraticCurveTo(2.4, 6, 0, 8.5);
      g.quadraticCurveTo(-2.4, 6, -2.6, 1.2); g.fill();     // bristles
      g.restore(); break;
    }
    case 'spec': {                                         // light bulb
      g.beginPath(); g.arc(0, -2, 5, Math.PI * 0.8, Math.PI * 2.2); g.lineTo(2, 3.5); g.lineTo(-2, 3.5); g.closePath(); g.fill();
      g.fillRect(-2.2, 4.5, 4.4, 1.4); g.fillRect(-1.6, 6.6, 3.2, 1.3); break;
    }
    case 'body': {                                         // car (filled, side view)
      g.beginPath(); g.moveTo(-7.5, 3); g.lineTo(-7.5, 0); g.lineTo(-5, -0.5); g.lineTo(-2.5, -4); g.lineTo(3, -4);
      g.lineTo(5.5, -0.5); g.lineTo(7.5, 0.5); g.lineTo(7.5, 3); g.closePath(); g.fill();
      g.fillStyle = bg; g.beginPath(); g.arc(-4, 3.2, 2.6, 0, Math.PI * 2); g.arc(4, 3.2, 2.6, 0, Math.PI * 2); g.fill();
      g.fillStyle = fg; g.beginPath(); g.arc(-4, 3.2, 1.7, 0, Math.PI * 2); g.arc(4, 3.2, 1.7, 0, Math.PI * 2); g.fill();
      break;
    }
    case 'garage': {                                       // house
      g.beginPath(); g.moveTo(-7, -0.5); g.lineTo(0, -7); g.lineTo(7, -0.5); g.lineTo(5, -0.5); g.lineTo(5, 6.5);
      g.lineTo(-5, 6.5); g.lineTo(-5, -0.5); g.closePath(); g.fill();
      g.fillStyle = bg; g.fillRect(-1.8, 2, 3.6, 4.5); break;
    }
    case 'lot': g.font = '800 14px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 0, 1); break;
    default: {                                            // chequered flag
      g.fillRect(-5, -7, 1.6, 14);
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) if ((r + q) % 2 === 0) g.fillRect(-3.4 + q * 3, -7 + r * 3, 3, 3);
      g.lineWidth = 1; g.strokeRect(-3.4, -7, 9, 9);
    }
  }
  sprites[kind] = c;
  return c;
}
function drawPlaces(toScreen, ox, size, H, span, px, py) {
  const list = [];                                        // races first so shops sit on top
  if (S.showRaces !== false && span < 800) for (const p of PLACES.races) list.push(p);
  if (S.showShops !== false) for (const p of PLACES.shops) list.push(p);
  const top = H - size, m = 8;
  const shown = [];
  for (const p of list) {
    const [sx, sy] = toScreen(p[1], p[2]);
    if (sx < ox + m || sx > ox + size - m || sy < top + m || sy > H - m) continue;
    const z = p.length > 4 ? 21 : 26;                    // race starts a bit smaller than shops
    ctx.drawImage(sprite(p[0]), sx - z / 2, sy - z / 2, z, z);
    shown.push([Math.hypot(p[1] - px, p[2] - py), p, sx, sy, z]);
  }
  if (S.placeLabels === false) return;
  // Labels: closest places first, skipped where they would cover another label or icon.
  shown.sort((a, b) => a[0] - b[0]);
  const boxes = shown.map(([, , sx, sy, z]) => [sx - z / 2, sy - z / 2, sx + z / 2, sy + z / 2]);
  const hit = (r) => boxes.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  let n = 0;
  for (const [, p, sx, sy, z] of shown) {
    if (n >= 8) break;
    const t = (PLACE_STYLE[p[0]] || PLACE_STYLE.race)[1] + (p[4] > 1 ? ` · ${p[4]}` : '');
    const tw = ctx.measureText(t).width + 10;
    let lx = Math.min(Math.max(sx - tw / 2, ox + 4), ox + size - tw - 4), ly = sy + z / 2 + 1;
    let r = [lx, ly, lx + tw, ly + 16];
    if (hit(r)) { ly = sy - z / 2 - 17; r = [lx, ly, lx + tw, ly + 16]; }   // try above
    if (hit(r) || ly < top + 2 || ly + 16 > H - 2) continue;
    boxes.push(r); n++;
    ctx.fillStyle = 'rgba(16,22,30,.88)';
    ctx.beginPath(); ctx.roundRect(lx, ly, tw, 16, 5); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.fillText(t, lx + 5, ly + 8.5);
  }
}

function drawPin(x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-4, -8, -11, -12, -11, -21);
  ctx.arc(0, -21, 11, Math.PI, 0);
  ctx.bezierCurveTo(11, -12, 4, -8, 0, 0);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -21, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawCar(x, y, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 20, 0, Math.PI * 2);
  ctx.fillStyle = color + '33';
  ctx.fill();
  ctx.rotate(angle);
  if (S.carIcon === 'dot') {
    ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(6, -11); ctx.lineTo(-6, -11); ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.restore();
    return;
  }
  if (S.carIcon === 'car') {                              // top-down car
    ctx.beginPath(); ctx.roundRect(-8, -14, 16, 28, 6);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    ctx.fillStyle = color; ctx.fill();
    ctx.fillStyle = 'rgba(10,20,30,.75)';
    ctx.beginPath(); ctx.roundRect(-6, -7, 12, 6, 2); ctx.fill();           // windscreen
    ctx.beginPath(); ctx.roundRect(-5.5, 6, 11, 4, 2); ctx.fill();           // rear window
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(11, 11);
  ctx.lineTo(0, 5);
  ctx.lineTo(-11, 11);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0,0,0,.35)';
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawBar(c) {
  const p = placeAt(c.pos[0], c.pos[1]);
  const d = (c.district || '').trim() || p.d;
  const sub = p.n && p.n !== d ? p.n : '';
  place.hidden = S.showPlace === false || !d;
  setText(districtEl, d);
  setText(areaEl, sub);

  speedEl.hidden = S.showSpeed === false;
  const mph = c.units === 'mph';
  setText(spdNum, String(Math.round(Math.abs(c.speed || 0) * (mph ? 2.236936 : 3.6))));
  setText(spdUnit, mph ? 'mph' : 'km/h');

  let t = '';
  if (performance.now() - DBG.flash < 2500) t = `Bug marked (${DBG.marks.length}/5). Save it in widget settings.`;
  if (S.survey) t += `Recording: ${AREAS[surveyArea()]} · ${survey.length / 3} pts`;
  if (S.showCoords) {
    if (t) t += '  ·  ';
    const deg = Math.round(((c.yaw * 180 / Math.PI) % 360 + 360) % 360);
    if (R.path) t += `route ${R.ms.toFixed(0)} ms  `;
    t += `x ${c.pos[0].toFixed(0)}  y ${c.pos[1].toFixed(0)}  z ${(c.pos[2] || 0).toFixed(0)}  ${deg}°`;
  }
  setText(info, t);
}

// ---- Debug recording: last 2 minutes of drive data + marks, saved as a bug report ----
const DBG = { rows: [], marks: [], errors: [], last: 0, t0: performance.now(), frameMs: 0, flash: 0 };
const DBG_COLS = ['t_ms', 'x', 'y', 'z', 'yaw', 'speed', 'flags', 'gpsX', 'gpsY', 'routeLeft_m', 'frame_ms', 'roadNode', 'onBridge'];
// flags: 1 roam, 2 airborne, 4 gps on, 8 route found, 16 under a bridge, 32 north up
function dbgError(msg) {
  DBG.errors.push({ t: Math.round(performance.now() - DBG.t0), msg: String(msg).slice(0, 500) });
  if (DBG.errors.length > 30) DBG.errors.shift();
}
window.addEventListener('error', (e) => dbgError(`${e.message} @${e.lineno}:${e.colno}`));
window.addEventListener('unhandledrejection', (e) => dbgError(e.reason));
function dbgStep(c, now) {
  if (S.debugRec === false || now - DBG.last < 100) return;      // 10 samples a second
  DBG.last = now;
  const r1 = (v) => Math.round(v * 10) / 10;
  const flags = (c.state.roam ? 1 : 0) | (c.airborne ? 2 : 0) | (c.gps && c.gps.on ? 4 : 0) | (R.path ? 8 : 0) |
    (tileMode === 'u' ? 16 : 0) | (northUp ? 32 : 0);
  DBG.rows.push([Math.round(now - DBG.t0), r1(c.pos[0]), r1(c.pos[1]), r1(c.pos[2] || 0), Math.round(c.yaw * 1000) / 1000,
    r1(c.speed || 0), flags, c.gps && c.gps.on ? r1(c.gps.pos[0]) : null, c.gps && c.gps.on ? r1(c.gps.pos[1]) : null,
    R.path ? Math.round(R.cum[R.cum.length - 1] - R.cum[R.at]) : null, Math.round(DBG.frameMs * 100) / 100, E.node, E.up]);
  while (DBG.rows.length && DBG.rows[DBG.rows.length - 1][0] - DBG.rows[0][0] > 120000) DBG.rows.shift();
}
function dbgMark(c) {
  let shot = null;
  try { shot = cv.toDataURL('image/png'); } catch { /* canvas not readable */ }
  DBG.marks.push({ t: Math.round(performance.now() - DBG.t0), pos: c ? c.pos.map((v) => Math.round(v * 10) / 10) : null, screenshot: shot });
  if (DBG.marks.length > 5) DBG.marks.shift();
  DBG.flash = performance.now();
}
function dbgExport() {
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const name = `bayview-gps-debug-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  let heights = 0;
  for (let k = 0; k < RG.n; k++) if (!isNaN(Z[k])) heights++;
  const report = {
    v: 1, widget: 'hc88.bayview-gps', version: VERSION, saved: d.toISOString(),
    env: { userAgent: navigator.userAgent, dpr: window.devicePixelRatio, screen: [screen.width, screen.height] },
    settings: S, data: { roadPieces: roads.segs.length, learnedRoads: learned.length, learnedHeights: heights },
    route: R.path ? { mode: R.mode, target: R.target, nodes: R.path.length, at: R.at, turns: R.turns.length } : null,
    columns: DBG_COLS, rows: DBG.rows, marks: DBG.marks, errors: DBG.errors,
  };
  w.exportFile('Bug report', name, 'application/json', JSON.stringify(report));
}

let lastCar = null;
w.on('car', (c) => {
  const show = !userHidden && c.car && c.state.world && !c.state.menu &&
    (c.map === 'bayview' || c.map === '');
  wrap.hidden = !show;
  if (!show) exitsTop.hidden = true;
  if (!show) return;
  learn(c);
  saveLearned(performance.now());
  surveyStep(c);
  surveySave(performance.now());
  lastCar = c;
  const t0 = performance.now();
  try {
    learnHeight(c, t0);
    saveHeights(t0);
    updateRoute(c, t0);
    updateRamp(c, t0);
    draw(c);
    drawBar(c);
  } catch (e) { dbgError(e && e.stack ? e.stack : e); }
  DBG.frameMs = performance.now() - t0;
  dbgStep(c, t0);
});
