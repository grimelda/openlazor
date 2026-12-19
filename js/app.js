import * as P from './protocol.js';
import { Laser } from './device.js';
import { PALETTE } from './palette.js';
import * as TL from './timeline.js';

const $ = (s) => document.querySelector(s);
const laser = new Laser();
window.laser = laser; // handy for experimenting from DevTools

// ---------- state ----------
let libs = JSON.parse(localStorage.getItem('ol.libs') || 'null');   // read from device
if (libs && !libs[0]?.kind) libs = null; // stored by an older version
if (localStorage.getItem('ol.thumbsVer') !== '2') { localStorage.removeItem('ol.thumbs'); localStorage.setItem('ol.thumbsVer', '2'); }
let runParams = { ...P.defaultRunParams(), ...JSON.parse(localStorage.getItem('ol.run') || '{}') };
let laserOn = false;
const dump = { device: null, libraries: null, playLists: null, effects: {}, patterns: {} };

// ---------- helpers ----------
function setStatus(text, cls) { const s = $('#status'); s.textContent = text; s.className = 'status ' + cls; }
function toast(msg) { log({ dir: 'sys', msg }); setStatus(msg, laser.connected ? 'on' : 'off'); }
async function guard(fn) {
  try { return await fn(); }
  catch (e) { console.error(e); log({ dir: 'sys', msg: 'error: ' + e.message }); alertLine(e.message); }
}
function alertLine(m) { setStatus('Error: ' + m, 'busy'); setTimeout(() => refreshStatus(), 4000); }
function refreshStatus() {
  if (laser.connected) setStatus(`Connected: ${laser.info.name}`, 'on');
  else setStatus('Not connected', 'off');
  $('#btnLaser').disabled = !laser.connected;
  $('#btnLaser').textContent = laserOn ? 'Laser off' : 'Laser on';
  $('#btnConnect').textContent = laser.connected ? 'Disconnect' : 'Connect laser';
}
function download(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const KIND_LABEL = { pattern: 'Pattern', effect: 'Effect', download: 'Mine' };
export function libraryOptions() {
  if (libs?.length && libs[0].kind) {
    const order = { pattern: 0, effect: 1, download: 2 };
    return libs.filter((l) => l.count > 0).sort((a, b) => order[a.kind] - order[b.kind]).map((l) => ({
      page: l.pageNumber, label: l.name, kind: l.kind, files: l.count,
      name: `${KIND_LABEL[l.kind]} · ${l.name}`,
    }));
  }
  // Not read yet: plain page numbers.
  return Array.from({ length: 12 }, (_, i) => i + 1).map((n) => ({ page: n, label: `Page ${n}`, kind: '?', name: `Page ${n}`, files: 0 }));
}

// ---------- master ----------
laser.master = { brightness: 255, speed: 100, colorSpeed: 8, fps: 60, scan: 30, ...JSON.parse(localStorage.getItem('ol.master') || '{}') };
const M = [['#mBright', 'brightness', '#mBrightV'], ['#mSpeed', 'speed', '#mSpeedV'], ['#mColor', 'colorSpeed', '#mColorV'], ['#mFps', 'fps', '#mFpsV'], ['#mScan', 'scan', '#mScanV']];
for (const [sel, key, out] of M) {
  const el = $(sel);
  el.value = laser.master[key];
  if (out) $(out).textContent = el.value;
  el.addEventListener('input', () => {
    laser.master[key] = +el.value;
    if (out) $(out).textContent = el.value;
    localStorage.setItem('ol.master', JSON.stringify(laser.master));
    sendParamsSoon(true);
  });
}

// ---------- log ----------
const logEl = $('#log');
function log({ dir, msg, bytes }) {
  const line = document.createElement('div');
  line.className = dir;
  const time = new Date().toLocaleTimeString();
  line.textContent = `${time} ${dir.padEnd(3)} ${msg || ''}${bytes ? ' [' + bytes.length + '] ' + P.hex(bytes) : ''}`;
  logEl.appendChild(line);
  if (logEl.childElementCount > 1500) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}
laser.addEventListener('log', (e) => log(e.detail));
laser.addEventListener('disconnected', () => { laserOn = false; refreshStatus(); TL.stop(); });

// ---------- tabs ----------
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
}));

// ---------- connect ----------
if (!Laser.supported()) { $('#unsupported').hidden = false; $('#btnConnect').disabled = true; }
$('#btnConnect').addEventListener('click', () => guard(async () => {
  if (laser.connected) { await laser.disconnect(); refreshStatus(); return; }
  setStatus('Connecting…', 'busy');
  try { await laser.connect(); }
  catch (e) { refreshStatus(); throw e; }
  dump.device = { ...laser.info, setModel: laser.setModel };
  refreshStatus();
  if (!libs?.length || !libs[0].kind) $('#btnReadLibs').click();
}));
$('#btnLaser').addEventListener('click', () => guard(async () => {
  await laser.laser(!laserOn); laserOn = !laserOn; refreshStatus();
}));

// ---------- play: preset browser ----------
let currentPage = +(localStorage.getItem('ol.page') || 7);
let playingKey = null;
const thumbs = JSON.parse(localStorage.getItem('ol.thumbs') || '{}');
const saveThumbs = () => { try { localStorage.setItem('ol.thumbs', JSON.stringify(thumbs)); } catch {} };

function libInfo(page) { return libraryOptions().find((o) => o.page === page) || { page, name: `Page ${page}`, files: 0 }; }

function renderChips() {
  const box = $('#libChips');
  box.innerHTML = '';
  let lastKind = null;
  for (const o of libraryOptions()) {
    if (o.kind !== lastKind && KIND_LABEL[o.kind]) {
      const h = document.createElement('span'); h.className = 'chiphead'; h.textContent = KIND_LABEL[o.kind] + 's';
      box.appendChild(h); lastKind = o.kind;
    }
    const b = document.createElement('button');
    b.className = o.page === currentPage ? 'active' : '';
    b.textContent = o.label;
    const sm = document.createElement('small'); sm.textContent = o.files ? o.files : `p${o.page}`; b.appendChild(sm);
    b.addEventListener('click', () => { currentPage = o.page; localStorage.setItem('ol.page', o.page); renderChips(); renderPresets(); });
    box.appendChild(b);
  }
}

function drawThumb(canvas, t) {
  const g = canvas.getContext('2d');
  const W = canvas.width = canvas.height = 96;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
  if (!t?.pts?.length) { g.fillStyle = '#30363d'; g.font = '12px system-ui'; g.textAlign = 'center'; g.fillText(t ? 'empty' : '?', W / 2, W / 2 + 4); return; }
  const s = W / 256;
  g.lineWidth = 1.2; g.shadowBlur = 3;
  let prev = null;
  for (const [x, y, r, gg, bb, blank] of t.pts) {
    if (prev && !blank) {
      const col = `rgb(${r},${gg},${bb})`;
      g.strokeStyle = col; g.shadowColor = col;
      g.beginPath(); g.moveTo(prev[0] * s, W - prev[1] * s); g.lineTo(x * s, W - y * s); g.stroke();
    }
    prev = [x, y];
  }
}

function renderPresets() {
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  const info = libInfo(currentPage);
  const n = info.files || Math.max(12, ...Object.keys(thumbs).filter((k) => k.startsWith(currentPage + '.')).map((k) => +k.split('.')[1]));
  for (let f = 1; f <= n; f++) {
    const key = `${currentPage}.${f}`;
    const t = thumbs[key];
    const d = document.createElement('div');
    d.className = 'preset' + (playingKey === key ? ' playing' : '');
    d.title = `${info.label} ${info.kind === 'effect' ? 'step' : '#'} ${f} (page ${currentPage})${t?.ms ? ' · ' + (t.ms / 1000) + ' s' : ''}`;
    const c = document.createElement('canvas');
    drawThumb(c, t);
    d.appendChild(c);
    d.append(`#${f}` + (t?.ms ? ` · ${(t.ms / 1000).toFixed(t.ms % 1000 ? 2 : 0)}s` : ''));
    if (t) {
      const badge = document.createElement('span');
      const anim = t.frames > 1;
      badge.className = 'badge ' + (anim ? 'anim' : 'still');
      badge.textContent = anim ? `${t.frames} fr` : 'still';
      d.appendChild(badge);
    }
    d.addEventListener('click', () => guard(async () => {
      await laser.playPreset(currentPage, f);
      playingKey = key; laserOn = true; refreshStatus(); renderPresets();
    }));
    grid.appendChild(d);
  }
  if (!info.files) {
    const more = Object.assign(document.createElement('button'), { textContent: '+ more' });
    more.addEventListener('click', () => { thumbs[`${currentPage}.${n + 12}`] ??= null; renderPresets(); });
    grid.appendChild(more);
  }
}

function toThumb(pat, extra = {}) {
  const step = Math.max(1, Math.ceil(pat.points.length / 500));
  return {
    frames: pat.frameTotal, points: pat.pointTotal, ...extra,
    pts: pat.points.filter((_, i) => i % step === 0).map((p) => [p.x, p.y, ...p.rgb, p.blank ? 1 : 0]),
  };
}

async function loadPreviews() {
  const page = currentPage, info = libInfo(page);
  const n = info.files || 12;
  let steps = null;
  if (info.kind === 'effect') {
    setStatus('Reading effect steps…', 'busy');
    const eff = await laser.readEffect(page);
    dump.effects[page] = eff;
    steps = new Map(eff.steps.map((s) => [s.step, s]));
  }
  for (let f = 1; f <= n; f++) {
    if (page !== currentPage) return;
    if (thumbs[`${page}.${f}`]) continue;
    setStatus(`Reading preview ${f}/${n}…`, 'busy');
    let pat = null, extra = {};
    try {
      if (steps) {
        const st = steps.get(f);
        if (!st) continue;
        // Effect step: [patternLib, patternIndex, ...channels]; preview the pattern it shows.
        extra = { ms: st.durationMs, lib: st.channels[0], idx: st.channels[1], channels: st.channels };
        pat = await laser.readPattern(st.channels[0], st.channels[1], PALETTE, 4);
        if (!pat) { thumbs[`${page}.${f}`] = { frames: 0, pts: [], ...extra }; saveThumbs(); renderPresets(); continue; }
      } else {
        pat = await laser.readPattern(page, f, PALETTE, 4);
      }
    } catch (e) { log({ dir: 'sys', msg: `preview ${page}.${f}: ${e.message}` }); }
    if (!pat) { if (!info.files) break; continue; }
    thumbs[`${page}.${f}`] = toThumb(pat, extra);
    saveThumbs(); renderPresets();
  }
  refreshStatus();
}
$('#btnPreviews').addEventListener('click', () => guard(loadPreviews));
renderChips(); renderPresets();

const PARAM_UI = [
  ['whiteMax', 'White', 0, 255], ['redMax', 'Red', 0, 255], ['greenMax', 'Green', 0, 255], ['blueMax', 'Blue', 0, 255],
  ['sizeX', 'Size X', 10, 100], ['sizeY', 'Size Y', 10, 100],
  ['positionX', 'Position X', 0, 255], ['positionY', 'Position Y', 0, 255],
  ['rotateZ', 'Rotate Z', 0, 360], ['rotateX', 'Rotate X', 0, 360], ['rotateY', 'Rotate Y', 0, 360],
  ['playMode', 'Device play mode', 0, 3, P.PLAY_MODES],
];
let sendTimer = null;
function sendParamsSoon(force = false) {
  localStorage.setItem('ol.run', JSON.stringify(runParams));
  if ((!force && !$('#liveParams').checked) || !laser.connected) return;
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => guard(() => laser.setRunParams(runParams)), 120);
}
for (const [key, label, min, max, names] of PARAM_UI) {
  const l = document.createElement('label');
  if (names) {
    const s = document.createElement('select');
    names.forEach((n, i) => s.add(new Option(n, i)));
    s.value = runParams[key];
    s.addEventListener('change', () => { runParams[key] = +s.value; sendParamsSoon(); });
    l.append(label, s);
  } else {
    const r = Object.assign(document.createElement('input'), { type: 'range', min, max, value: runParams[key] });
    const v = Object.assign(document.createElement('span'), { className: 'v', textContent: runParams[key] });
    r.addEventListener('input', () => { runParams[key] = +r.value; v.textContent = r.value; sendParamsSoon(); });
    l.append(label, r, v);
  }
  $('#runParams').appendChild(l);
}
$('#btnSendParams').addEventListener('click', () => guard(() => laser.setRunParams(runParams)));

// ---------- device presets ----------
function renderLibs() {
  const box = $('#libs');
  box.innerHTML = '';
  if (!libs?.length) return;
  const grid = document.createElement('div'); grid.className = 'libs';
  for (const l of libs) {
    const d = document.createElement('div'); d.className = 'lib';
    d.innerHTML = `<b></b><small class="hint"></small><div class="files"></div>`;
    d.querySelector('b').textContent = l.name;
    d.querySelector('small').textContent = `${l.kind} · page ${l.pageNumber} · ${l.count} ${l.isEffect ? 'steps' : 'patterns'}`;
    for (let f = 1; f <= l.count; f++) {
      const b = document.createElement('button'); b.textContent = f;
      b.title = `Play ${l.name} #${f}`;
      b.addEventListener('click', () => guard(async () => {
        await laser.playPreset(l.pageNumber, f); laserOn = true; refreshStatus();
        $('#detPage').value = l.pageNumber; $('#detIdx').value = f;
      }));
      d.querySelector('.files').appendChild(b);
    }
    grid.appendChild(d);
  }
  box.appendChild(grid);
}
renderLibs();
$('#btnReadLibs2').addEventListener('click', () => $('#btnReadLibs').click());
$('#btnReadLibs').addEventListener('click', () => guard(async () => {
  setStatus('Reading libraries…', 'busy');
  libs = await laser.readLibraries();
  dump.libraries = libs;
  localStorage.setItem('ol.libs', JSON.stringify(libs));
  renderLibs(); renderChips(); renderPresets(); TL.render(); refreshStatus();
}));
$('#btnForgetLibs').addEventListener('click', () => { libs = null; localStorage.removeItem('ol.libs'); renderLibs(); renderChips(); renderPresets(); TL.render(); });
$('#btnReadLists').addEventListener('click', () => guard(async () => {
  setStatus('Reading play lists…', 'busy');
  dump.playLists = await laser.readPlayLists();
  $('#detail').textContent = JSON.stringify(dump.playLists, null, 1);
  refreshStatus();
}));
$('#btnReadEffect').addEventListener('click', () => guard(async () => {
  setStatus('Reading effect…', 'busy');
  const page = +$('#detPage').value;
  const eff = await laser.readEffect(page);
  dump.effects[page] = eff;
  $('#detail').textContent = JSON.stringify(eff, null, 1);
  refreshStatus();
}));
$('#btnReadPattern').addEventListener('click', () => guard(async () => {
  setStatus('Reading pattern…', 'busy');
  const page = +$('#detPage').value, idx = +$('#detIdx').value;
  const pat = await laser.readPattern(page, idx, PALETTE);
  dump.patterns[`${page}.${idx}`] = pat;
  drawPattern(pat);
  $('#detail').textContent = JSON.stringify({ ...pat, points: `${pat?.points.length} points` }, null, 1);
  refreshStatus();
}));
$('#btnExportDump').addEventListener('click', () => download(`openlazor-device-${Date.now()}.json`, { format: 'openlazor-dump', version: 1, ...dump }));

function drawPattern(pat) {
  const c = $('#preview'), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  if (!pat?.points?.length) return;
  const s = c.width / 256;
  let prev = null;
  g.lineWidth = 1.5;
  for (const p of pat.points) {
    if (prev && !p.blank) {
      g.strokeStyle = `rgb(${p.rgb.join(',')})`;
      g.beginPath(); g.moveTo(prev.x * s, c.height - prev.y * s); g.lineTo(p.x * s, c.height - p.y * s); g.stroke();
    }
    prev = p;
  }
}

// ---------- console ----------
$('#keyMode').value = laser.keyMode;
$('#keyMode').addEventListener('change', () => { laser.keyMode = $('#keyMode').value; localStorage.setItem('ol.keyMode', laser.keyMode); });
$('#cSend').addEventListener('click', () => guard(async () => {
  const data = $('#cData').value.trim() ? P.parseHex($('#cData').value) : null;
  const r = await laser.command(+$('#cFn').value, +$('#cAct').value, data);
  const d = P.dataPayload(r);
  log({ dir: 'sys', msg: d ? `data reply, totalBytes ${d.totalBytes}` : `ack status ${P.parseAck(r).status}` });
}));
$('#cClear').addEventListener('click', () => { logEl.innerHTML = ''; });
$('#cInfo').addEventListener('click', () => log({ dir: 'sys', msg: JSON.stringify({ info: laser.info, setModel: laser.setModel }, null, 1) }));

// ---------- timeline ----------
TL.init({ laser, guard, libraryOptions, onPlayState: (on) => { if (on) { laserOn = true; refreshStatus(); } }, getRunParams: () => runParams, download });

refreshStatus();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
