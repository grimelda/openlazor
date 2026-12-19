// Preview rendering, ported from the vendor app (patternLibData.vue + app-canvas drawDeviceImage).
// Points are {x, y, c:[r,g,b], state}; state 64 = "move here without drawing" (blank or segment start).
// Coordinates are 0-255 with y pointing down, exactly as the vendor app draws them.
import { PALETTE } from './palette.js';

const BASE = PALETTE.slice(1, 8);           // white, red, yellow, green, cyan, blue, magenta
const RGB3 = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];

/** From a cached thumb ([x,y,r,g,b,state] rows) to point objects, merging repeated points like the vendor app. */
export const MAX_POINTS = 250;
/** Thin out a long point list for a thumbnail, keeping every "move" so shapes don't get joined up. */
export function thin(rows, max = MAX_POINTS) {
  if (!rows || rows.length <= max) return rows || [];
  const step = Math.ceil(rows.length / max), out = [];
  let move = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r[5]) move = true;
    if (i % step === 0 || (r[5] && out.length < max * 2)) { out.push(move && !r[5] ? [r[0], r[1], r[2], r[3], r[4], 1] : r); move = false; }
  }
  return out;
}

export function toPoints(rows) {
  const out = [];
  for (const [x, y, r, g, b, st] of thin(rows)) {
    const p = { x, y, c: [r, g, b], state: st ? 64 : 0 };
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) {
      if (r || g || b) { p.state = last.state; out[out.length - 1] = p; }
    } else out.push(p);
  }
  return out;
}

const clone = (pts) => pts.map((p) => ({ ...p, c: p.c }));
const centroid = (pts) => [pts.reduce((a, p) => a + p.x, 0) / pts.length, pts.reduce((a, p) => a + p.y, 0) / pts.length];
function rotate(p, cx, cy, deg) {
  const a = (deg * Math.PI) / 180, dx = p.x - cx, dy = p.y - cy, co = Math.cos(a), si = Math.sin(a);
  return { x: co * dx - si * dy + cx, y: si * dx + co * dy + cy };
}

function waveBand(v) {
  if (v >= 1 && v <= 31) return 1; if (v <= 63 && v >= 32) return 2; if (v >= 64 && v <= 127) return 1;
  if (v >= 128 && v <= 191) return 2; if (v >= 192) return 3; return 0;
}

/** Channel values -> transform for one of the two pattern groups of an effect step. */
function params(group, ch, o) {
  const a = ch[o.h] || 0, v = ch[o.v] || 0;
  return {
    group,
    size: 1 - (0.99 * (ch[o.size] || 0)) / 255,
    horizontal: a === 128 || a === 0 ? 0 : (a / 128) * 255 - 255,
    vertical: v === 128 || v === 0 ? 0 : (v / 128) * 255 - 255,
    color: ch[o.color] || 0, colorSpeed: ch[o.cs] || 0,
    waveX: waveBand(ch[o.wx] || 0), waveY: waveBand(ch[o.wy] || 0),
    rotateZ: (Math.max(0, Math.min(127, ch[o.rz] || 0)) / 127) * 360,
    copy: ch[39] || 0, copyEffect: ch[40] || 0, copyStep: ch[42] || 0,
  };
}
const G1 = { size: 3, h: 4, v: 5, color: 6, wx: 16, wy: 17, rz: 9, cs: 43 };
const G2 = { size: 21, h: 22, v: 23, color: 24, wx: 34, wy: 35, rz: 27, cs: 44 };

function wave(pts, fx, fy) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), w = Math.max(...xs) - x0 || 1, y0 = Math.min(...ys), h = Math.max(...ys) - y0 || 1;
  return pts.map((p) => {
    if (fx > 0) return { ...p, y: Math.max(0, Math.min(255, 128 + 30 * Math.sin(2 * Math.PI * fx * ((p.x - x0) / w)))) };
    if (fy > 0) return { ...p, x: Math.max(0, Math.min(255, 128 + 30 * Math.sin(2 * Math.PI * fy * ((p.y - y0) / h)))) };
    return p;
  });
}

// Color segment table of the vendor app: c = indexes into BASE, f = number of segments.
export const SEG = {
  1: { c: [0, 1, 2, 3, 4, 5, 6], f: 0 }, 2: { c: [1, 0], f: 2 }, 3: { c: [3, 0], f: 2 }, 4: { c: [5, 0], f: 2 },
  5: { c: [2, 0], f: 2 }, 6: { c: [4, 0], f: 2 }, 7: { c: [6, 0], f: 2 }, 8: { c: [4, 6, 0], f: 3 },
  9: { c: [3, 2, 0], f: 3 }, 10: { c: [1, 6, 0], f: 3 }, 11: { c: [4, 5, 0], f: 3 }, 12: { c: [1, 3, 5], f: 3 },
  13: { c: [2, 4, 6], f: 3 }, 14: { c: [1, 0], f: 4 }, 15: { c: [2, 6], f: 4 }, 16: { c: [3, 0, 5, 0], f: 4 },
  17: { c: [2, 0, 6, 4], f: 4 }, 18: { c: [1, 0], f: 8 }, 19: { c: [3, 0], f: 8 }, 20: { c: [5, 0], f: 8 },
  21: { c: [2, 6], f: 8 }, 22: { c: [0, 1, 2, 3, 4, 5, 6], f: 7 }, 23: { c: [0, 1, 2, 3, 4, 5, 6], f: 7, b: true },
  24: { c: [1, 0], f: 16 }, 25: { c: [3, 0], f: 16 }, 26: { c: [5, 0], f: 16 }, 27: { c: [2, 0], f: 16 },
  28: { c: [2, 6], f: 16 }, 29: { c: [2, 4], f: 16 }, 30: { c: [4, 6], f: 16 }, 31: { c: [1, 4], f: 16 },
  32: { c: [5, 4], f: 16 }, 33: { c: [3, 6], f: 16 }, 34: { c: [5, 2], f: 16 }, 35: { c: [1, 0, 3, 0, 5, 0], f: 16 },
  36: { c: [0, 1, 2, 3, 4, 5, 6], f: 16 }, 37: { c: [1, 0], f: 32 }, 38: { c: [3, 0], f: 32 }, 39: { c: [5, 0], f: 32 },
  40: { c: [2, 0], f: 32 }, 41: { c: [1, 0, 3, 0, 5, 0], f: 32 }, 42: { c: [0, 1], f: 32 },
  43: { c: [1, 0], f: 16, b: true }, 44: { c: [3, 0], f: 16, b: true }, 45: { c: [5, 0], f: 16, b: true },
  46: { c: [2, 6], f: 16, b: true }, 47: { c: [2, 4], f: 16, b: true }, 48: { c: [4, 6], f: 16, b: true },
};

// stable "random" so previews don't change on every redraw
const pick = (arr, seed) => arr[Math.abs(Math.floor(Math.sin(seed * 12.9898) * 43758.5453)) % arr.length];

function colorize(pts, t) {
  const o = t.color;
  let cols = [], f = 0, b = false;
  if (o >= 4 && o <= 31) cols = [BASE[Math.floor((o - 4) / 4)]];
  else if (o >= 32 && o <= 35) cols = [pick(BASE, o + pts.length)];
  else if (o >= 36 && o <= 39) cols = [pick(RGB3, o + pts.length)];
  else if (o >= 44 && o <= 239) {
    const s = SEG[Math.floor((o - 44) / 4)];
    cols = (s?.c || []).map((i) => BASE[i]); f = s?.f || 0; b = !!s?.b;
  }
  if (cols.length) {
    if (f <= 0) pts.forEach((p, i) => { p.c = cols[i % cols.length]; });
    else {
      const n = Math.min(f, pts.length), per = Math.floor(pts.length / n), extra = pts.length % n;
      let i = 0;
      for (let k = 0; k < n; k++) for (let j = 0; j < (k < extra ? per + 1 : per); j++) pts[i++].c = cols[k % cols.length];
    }
  }
  if (b && pts.length) {
    let prev = pts[pts.length - 1].c;
    pts.forEach((p) => { if (p.c !== prev) p.state = 64; prev = p.c; });
  }
  if (o >= 240) {
    const counts = [1, 2, 4, 6], k = Math.floor((o - 240) / 4);
    const segs = Math.min(t.colorSpeed < 128 ? counts[k] : counts[k] + 1, pts.length);
    const per = Math.floor(pts.length / segs), extra = pts.length % segs;
    const start = Math.floor(pts.length) % BASE.length;
    let i = 0;
    for (let s = 0; s < segs; s++) {
      const col = t.colorSpeed < 128 ? BASE[1 + (start % (BASE.length - 1))] : BASE[(start + s) % BASE.length];
      for (let j = 0; j < (s < extra ? per + 1 : per); j++, i++) pts[i].c = t.colorSpeed < 128 && j === 0 ? [255, 255, 255] : col;
    }
  }
  return pts;
}

function copies(pts, t) {
  const n = t.group === 1 ? Math.floor(t.copy / 16) : Math.floor((t.copy - 127) / 16);
  if (n <= 0) return pts;
  const mode = Math.floor(t.copyEffect / 10), out = [pts];
  for (let k = 0; k < n; k++) {
    const c = clone(pts);
    if (mode === 6) c.forEach((p) => Object.assign(p, rotate(p, 127.5, 127.5, ((360 * t.copyStep) / 255) * (k + 1))));
    else if (mode >= 8 && mode <= 10) c.forEach((p) => { if (mode !== 9) p.x = 255 - p.x; if (mode !== 8) p.y = 255 - p.y; });
    out.push(c);
  }
  return out.flat();
}

function transform(src, t) {
  let pts = clone(src);
  if (!pts.length) return pts;
  const [mx, my] = centroid(pts);
  const cx = mx + t.horizontal, cy = my + t.vertical, s = t.size;
  pts.forEach((p) => {
    p.x = (p.x + t.horizontal) * s + (cx - cx * s);
    p.y = (p.y + t.vertical) * s + (cy - cy * s);
    if (t.rotateZ > 0) Object.assign(p, rotate(p, cx, cy, t.rotateZ));
  });
  if (t.waveX > 0) pts = wave(pts, t.waveX, 0); else if (t.waveY > 0) pts = wave(pts, 0, t.waveY);
  return copies(colorize(pts, t), t);
}

/** Which patterns an effect step shows: [lib, idx] of group 1 and (optional) group 2. */
export function stepPatterns(ch) {
  const out = [];
  if (ch[1] > 0) out.push([ch[0], ch[1]]);
  if (ch[19] > 0) out.push([ch[18], ch[19]]);
  return out;
}

/** Compose one effect step (both pattern groups with their size/position/rotation/color/copies). */
export function composeStep(ch, a, b) {
  const t1 = params(1, ch, G1), t2 = params(2, ch, G2);
  if (ch[36] === 255) t2.size *= 2;
  let out = [];
  const A = a?.length ? transform(a, t1) : null;
  if (A) out.push(...A);
  if (b?.length) {
    const B = transform(b, t2);
    if (ch[36] === 255 && A) {
      // pattern 1 is stamped along the path of pattern 2
      out = [];
      // (at most 30 stamps in a thumbnail; the vendor app stamps on every n-th point)
      const every = Math.max(Math.floor(((ch[26] || 0) % 128) / 4 + 1), Math.ceil(B.length / 30));
      const [ax, ay] = centroid(A);
      for (let i = 0; i < B.length; i += every) {
        for (const p of A) out.push({ ...p, x: p.x + (B[i].x - ax), y: p.y + (B[i].y - ay) });
      }
      const xs = out.map((p) => p.x), ys = out.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      if (w > 250 || h > 250) {
        const k = Math.min(250 / w, 250 / h), [mx, my] = centroid(out);
        out.forEach((p) => { p.x = p.x * k + (mx - mx * k); p.y = p.y * k + (my - my * k); });
      }
    } else out.push(...B);
  }
  return out;
}

/** Center a pattern like the vendor library view does. */
export function centered(pts) {
  if (!pts.length) return pts;
  const [mx, my] = centroid(pts);
  return pts.map((p) => ({ ...p, x: p.x - mx + 127.5, y: p.y - my + 127.5 }));
}

/** Recolor for the step's color choice, so the tile shows roughly what the laser will show. */
export function tint(pts, mask) {
  if (!mask) return pts;
  return pts.map((p) => {
    if (!(p.c[0] || p.c[1] || p.c[2])) return p;
    if (mask.fixed) return { ...p, c: mask.fixed };
    const c = [mask.r ? p.c[0] : 0, mask.g ? p.c[1] : 0, mask.b ? p.c[2] : 0];
    return { ...p, c: c[0] || c[1] || c[2] ? c : [mask.r ? 255 : 0, mask.g ? 255 : 0, mask.b ? 255 : 0] };
  });
}

/** Draw points into a square cell, like the vendor canvas: lines into every point not marked 64, dots for lone points.
 *  No glow effects and one path per color run, so even busy previews draw in well under a millisecond. */
export function drawPoints(g, pts, x0, y0, W) {
  g.save();
  g.beginPath(); g.rect(x0, y0, W, W); g.clip();
  g.fillStyle = '#000'; g.fillRect(x0, y0, W, W);
  if (!pts.length) { g.restore(); return; }
  const s = W / 255, dot = Math.max(1, W / 90);
  g.lineWidth = Math.max(1, W / 110); g.lineCap = 'round'; g.lineJoin = 'round';
  const lit = (c) => c[0] || c[1] || c[2];
  const col = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  let cur = null;
  const flush = () => { if (cur) { g.stroke(); cur = null; } };
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], d = pts[i + 1];
    if (d.state === 64 || !lit(d.c)) continue;
    const c = col(d.c);
    if (c !== cur) { flush(); g.strokeStyle = c; g.beginPath(); cur = c; g.moveTo(x0 + p.x * s, y0 + p.y * s); }
    else g.moveTo(x0 + p.x * s, y0 + p.y * s);
    g.lineTo(x0 + d.x * s, y0 + d.y * s);
  }
  flush();
  // lone points (point beams)
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], d = pts[i + 1];
    if (p.state === 64 && (!d || d.state === 64) && lit(p.c)) { g.fillStyle = col(p.c); g.fillRect(x0 + p.x * s - dot, y0 + p.y * s - dot, dot * 2, dot * 2); }
  }
  g.restore();
}
