// Bayview GPS Map (Waze-style): road map around the car, speed and GPS target.
// Roads are drawn once into cached tiles; each frame only places the tiles.
const w = window.nfsu2Widget;
const roads = JSON.parse(w.assetText('roads.json'));
const D = JSON.parse(w.assetText('districts.json'));

// ---- Road data -----------------------------------------------------------
// Each piece: [class, x, y, wLeft, wRight, ...]. Class 0 minor, 1 local, 2 main, 3 highway.
const CELL = 200;
const key = (gx, gy) => gx * 100000 + gy;
const polys = [];             // { cls, pts: Float32Array outline }
const grid = new Map();       // cell -> poly indices
const centres = new Map();    // cell -> [x, y, halfWidth, ...] for "am I on a road?"
const addTo = (m, k, v) => { let a = m.get(k); if (!a) m.set(k, a = []); a.push(v); };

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
  for (let k = n - 1; k >= 0; k--) L.push(R[k * 2], R[k * 2 + 1]);
  const i = polys.push({ cls, pts: Float32Array.from(L) }) - 1;
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
    for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) addTo(grid, key(gx, gy), i);
}

// Distance (m) from a point to the nearest known road edge (approx.).
function offRoad(x, y) {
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

// ---- Learned roads (driven where the map has no road) ----------------------
const LEARN_KEY = 'learnedRoads.v1';
let learned = [];             // [[x, y, x, y, ...], ...]
try { learned = JSON.parse(w.getKV(LEARN_KEY) || '[]'); } catch { learned = []; }
let crumb = null, lastCrumb = null, dirty = false, lastSave = 0;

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
  if (k === 'forgetLearned') { learned = []; w.setKV(LEARN_KEY, null); tiles.clear(); }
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
  night: { bg: '#1f2833', casing: '#0d1218', roads: ['#3b4858', '#71839a', '#d3dce6', '#f6b93b'],
    hwCasing: '#6b4300', shadow: 'rgba(0,0,0,.65)', pin: '#ff5d73' },
  day: { bg: '#e9edf1', casing: '#9aa7b5', roads: ['#d5dce3', '#ffffff', '#fff2a6', '#ffb02e'],
    hwCasing: '#b87400', shadow: 'rgba(0,0,0,.30)', pin: '#e8384f' },
};

// ---- Tile cache --------------------------------------------------------------
const TILE = 512;                         // px per tile
const tiles = new Map();                  // "lvl:tx:ty:theme" -> { cv, used }
let tileTheme = '', buildBudget = 0;

function tileKey(p, tx, ty) { return `${p}:${tx}:${ty}`; }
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
  const byCls = [[], [], [], []], seen = new Set(), m = 60;
  for (let gx = Math.floor((x0 - m) / CELL); gx <= Math.floor((x0 + tw + m) / CELL); gx++)
    for (let gy = Math.floor((y0 - m) / CELL); gy <= Math.floor((y0 + tw + m) / CELL); gy++) {
      const list = grid.get(key(gx, gy));
      if (list) for (const i of list) if (!seen.has(i)) { seen.add(i); byCls[polys[i].cls].push(polys[i].pts); }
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
  g.lineJoin = 'round'; g.lineCap = 'round';
  // Ground roads: casings first, then fills (covers inner lane outlines).
  g.strokeStyle = T.casing; g.lineWidth = 2.4 / Math.max(p, 0.6);
  for (const k of [0, 1, 2]) if (byCls[k].length) { path(byCls[k]); g.stroke(); }
  if (near.length) { learnedPath(); g.lineWidth = 12; g.stroke(); }
  for (const k of [0, 1, 2]) if (byCls[k].length) { path(byCls[k]); g.fillStyle = T.roads[k]; g.fill('nonzero'); }
  if (near.length) { learnedPath(); g.strokeStyle = T.roads[1]; g.lineWidth = 9; g.stroke(); }
  if (byCls[3].length) {
    path(byCls[3]);
    g.save();
    g.shadowColor = T.shadow; g.shadowBlur = 8;
    g.strokeStyle = T.hwCasing; g.lineWidth = 3.2 / Math.max(p, 0.6);
    g.stroke();
    g.restore();
    g.fillStyle = T.roads[3];
    g.fill('nonzero');
  }
  return cv;
}

function getTile(p, tx, ty, T) {
  const k = tileKey(p, tx, ty);
  let t = tiles.get(k);
  if (!t && buildBudget > 0) {
    buildBudget--;
    t = { cv: buildTile(p, tx, ty, T), used: performance.now() };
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
let zoomMul = 1, userHidden = false, spanNow = 0;
w.on('settings', (s) => { if (s.surveyArea !== S.surveyArea) surveyIdx = -1; S = { ...s }; zoomMul = 1; });
w.on('hotkey', (id) => {
  if (id === 'zoomIn') zoomMul = Math.max(0.25, zoomMul / 1.4);
  if (id === 'zoomOut') zoomMul = Math.min(4, zoomMul * 1.4);
  if (id === 'toggle') userHidden = !userHidden;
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
  const rotate = S.rotate !== false;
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
  const reach = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) / s + 20;
  buildBudget = 2;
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

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const toScreen = (x, y) => {
    const dx = x - px, dy = y - py;
    return [cx + dx * cs - dy * sn, cy - (dx * sn + dy * cs)];
  };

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
    setText(gpsDist, fmtDist(Math.hypot(c.gps.pos[0] - px, c.gps.pos[1] - py), c.units));
    showDist = true;
  }
  gpsDist.hidden = !showDist;

  drawCar(cx, cy, rotate ? 0 : Math.PI / 2 - c.yaw, S.car || '#33ccff');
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
  if (S.survey) t = `Recording: ${AREAS[surveyArea()]} · ${survey.length / 3} pts`;
  if (S.showCoords) {
    if (t) t += '  ·  ';
    const deg = Math.round(((c.yaw * 180 / Math.PI) % 360 + 360) % 360);
    t += `x ${c.pos[0].toFixed(0)}  y ${c.pos[1].toFixed(0)}  z ${(c.pos[2] || 0).toFixed(0)}  ${deg}°`;
  }
  setText(info, t);
}

w.on('car', (c) => {
  const show = !userHidden && c.car && c.state.world && !c.state.menu &&
    (c.map === 'bayview' || c.map === '');
  wrap.hidden = !show;
  if (!show) return;
  learn(c);
  saveLearned(performance.now());
  surveyStep(c);
  surveySave(performance.now());
  draw(c);
  drawBar(c);
});
