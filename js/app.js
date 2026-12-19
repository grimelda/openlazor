import * as P from './protocol.js';
import { Laser, finalParams } from './device.js';
import { PALETTE } from './palette.js';
import { Player } from './player.js';
import * as TL from './timeline.js';
import * as LIB from './library.js';
import * as ED from './stepedit.js';
import * as BANKS from './banks.js';
import { colorPicker } from './colors.js';
import { flowPicker } from './flow.js';
import * as TLS from './tlsettings.js';
import { SoundMode, settings as soundSettings, saveSettings as saveSound, calmSet, hecticSet } from './sound.js';
import { styleOf, iconCss, FLOW_MIN, FLOW_MAX } from './flow.js';

const $ = (s) => document.querySelector(s);
const laser = new Laser();
window.laser = laser; // handy for experimenting from DevTools

// ---------- state ----------
let libs = JSON.parse(localStorage.getItem('ol.libs') || 'null');   // read from device
if (libs && !libs[0]?.kind) libs = null; // stored by an older version
let runParams = { ...P.defaultRunParams(), ...JSON.parse(localStorage.getItem('ol.run2') || '{}') };
let laserOn = false;
let lastSent = null;       // last item sent to the laser outside the timeline player
const dump = { device: null, libraries: null, playLists: null, effects: {}, patterns: {} };

// ---------- helpers ----------
function setStatus(text, cls) { const s = $('#status'); s.textContent = text; s.className = 'status ' + cls; }
async function guard(fn) {
  try { return await fn(); }
  catch (e) { console.error(e); log({ dir: 'sys', msg: 'error: ' + e.message }); alertLine(e.message); }
}
function alertLine(m) { setStatus('Error: ' + m, 'busy'); setTimeout(() => refreshStatus(), 4000); }
function flash(m) { setStatus(m, 'on'); setTimeout(() => refreshStatus(), 2500); }
function refreshStatus() {
  if (laser.connected) setStatus(`Connected: ${laser.info.name}`, 'on');
  else setStatus('Not connected', 'off');
  $('#mOn').disabled = !laser.connected;
  $('#mOn').checked = laser.connected && laserOn;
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
  return Array.from({ length: 12 }, (_, i) => i + 1).map((n) => ({ page: n, label: `Page ${n}`, kind: '?', name: `Page ${n}`, files: 0 }));
}

// ---------- master ----------
const master = { brightness: 100, size: 100, speed: 100, length: 1, color: 0, cspeed: 30, ctype: 'fade', flow: 8, ...JSON.parse(localStorage.getItem('ol.master2') || '{}') };
delete master.fps; delete master.scan;   // moved to Fine-tune look
const lengthFactor = () => master.length || 1;
const saveMaster = () => localStorage.setItem('ol.master2', JSON.stringify(master));
const MASTER_UI = [
  ['#mBright', 'brightness', (v) => v + '%'], ['#mSize', 'size', (v) => v + '%'],
  ['#mSpeed', 'speed', (v) => v + '%'], ['#mLength', 'length', (v) => '×' + v],
];
const masterPicker = colorPicker(master.color, (v) => {
  master.color = v ?? 0; saveMaster(); resendLook();   // master color is applied on the laser only; tiles keep the steps' own colors
});
$('#mColors').appendChild(masterPicker);
const toFlow = () => { if (master.color !== 'flow') { master.color = 'flow'; masterPicker.setValue('flow'); } };
$('#mFlowPick').appendChild(flowPicker(master.flow, (n) => { master.flow = n; toFlow(); saveMaster(); resendLook(); }));
for (const [sel, key, fmt] of MASTER_UI) {
  const el = $(sel), out = $(sel + 'V');
  el.value = master[key];
  out.textContent = fmt(master[key]);
  // slow-changing color settings are only sent when you let go: every write blanks the laser briefly
  const live = key !== 'cspeed';
  el.addEventListener('input', () => {
    master[key] = +el.value;
    out.textContent = fmt(master[key]);
    if (live) { saveMaster(); if (key === 'length') TL.render(); else resendLook(); }
  });
  el.addEventListener('change', () => {
    if (live) return;
    toFlow(); saveMaster(); resendLook();
  });
}
// color speed: two sliders, fade per item and color running through; the one moved last is used
master.cfade ??= master.ctype === 'fade' ? master.cspeed : 30;
master.crun ??= master.ctype === 'run' ? master.cspeed : 30;
const drawCs = () => {
  for (const [t, k, id] of [['fade', 'cfade', 'mFade'], ['run', 'crun', 'mRun']]) {
    $('#' + id).value = master[k];
    $('#' + id + 'V').textContent = master[k] + '%';
    $('#' + id + 'Box').classList.toggle('dim', master.ctype !== t);
  }
};
for (const [t, k, id] of [['fade', 'cfade', 'mFade'], ['run', 'crun', 'mRun']]) {
  const r = $('#' + id);
  r.addEventListener('input', () => { master[k] = +r.value; master.ctype = t; drawCs(); });
  // sent only when you let go: every write blanks the laser briefly
  r.addEventListener('change', () => { master[k] = +r.value; master.ctype = t; master.cspeed = master[k]; drawCs(); toFlow(); saveMaster(); resendLook(); });
}
drawCs();
// master bar: always on top, compact while scrolled down
let compact = false;
window.addEventListener('scroll', () => {
  const want = compact ? window.scrollY > 10 : window.scrollY > 90;
  if (want !== compact) { compact = want; $('#top').classList.toggle('compact', compact); }
}, { passive: true });
$('#mOn').addEventListener('change', () => guard(async () => {
  const on = $('#mOn').checked;
  await laser.laser(on); laserOn = on; refreshStatus();
}));

// ---------- sending ----------
/** Send an item (library entry or timeline step) to the laser with its look. */
let lastPlayAt = 0;
/** The look to send: a step inside the playing timeline also gets the timeline's settings. */
function lookOf(item) {
  let look = item && player.active && player.item === item && player.timeline ? TLS.lookFor(player.timeline, item, player.mod) : { ...(item?.look || {}) };
  const o = sound.on && sound.overlay;
  if (o) {   // sound mode decides color and flow; it only slows or keeps the motion
    look = { ...look, color: o.color, flow: o.flow ?? look.flow, cspeed: o.cspeed ?? look.cspeed, ctype: o.ctype ?? look.ctype };
    if (o.speed) look.speed = Math.round((look.speed ?? 100) * o.speed / 100);
  }
  return look;
}
async function sendItem(item) {
  lastPlayAt = Date.now();
  await laser.setRunParams(finalParams(runParams, lookOf(item), master));
  if (item.channels?.length) await laser.playChannels(item.channels, (player.item === item ? player.duration : 8000));
  else await laser.playPreset(item.page, item.n);
  laserOn = true; refreshStatus();
  LIB.want(item);   // read its preview now if it is missing
}
async function playNow(item, force = false) {
  if (player.state === 'playing' && !force) return;
  if (force && player.state === 'playing') player.pause();
  lastSent = item;
  if (!laser.connected) { LIB.render(); return; }
  await guard(() => sendItem(item));
  LIB.render();
}
/** Editor changed the look of the step that is showing: only resend the run parameters. */
function previewLook(item) {
  lastSent = item;
  resendLook();
}
/** Master or fine-tune changed: resend run parameters for whatever is showing.
 *  At most one write in flight; while you drag, only the latest values are sent (about 6 per second). */
let lookBusy = false, lookAgain = false;
function resendLook() {
  localStorage.setItem('ol.run2', JSON.stringify(runParams));
  if (!laser.connected) return;
  lastPlayAt = Date.now();   // counts as using the laser: background reads wait
  if (lookBusy) { lookAgain = true; return; }
  lookBusy = true;
  (async () => {
    do {
      lookAgain = false;
      const look = lookOf(player.active ? player.item : lastSent);
      await guard(() => laser.setRunParams(finalParams(runParams, look, master)));
      await new Promise((r) => setTimeout(r, 150));
    } while (lookAgain && laser.connected);
    lookBusy = false;
  })();
}

// ---------- sound mode ----------
const sound = new SoundMode();
const STATE_TEXT = { calm: 'calm', serene: 'serene', burst: 'burst', static: 'static' };
sound.addEventListener('change', () => { $('#sState').textContent = sound.on ? STATE_TEXT[sound.state] : ''; resendLook(); });
sound.addEventListener('level', () => {
  const pct = Math.max(0, Math.min(100, (sound.level + 70) * 1.6));
  $('#sMeter').style.width = pct + '%';
  $('#sMeter').className = sound.state;
});
$('#sSens').value = soundSettings.sensitivity;
$('#sSens').addEventListener('input', (e) => { soundSettings.sensitivity = +e.target.value; saveSound(); });
$('#sOn').addEventListener('change', (e) => guard(async () => {
  if (e.target.checked) {
    try { await sound.start(); } catch (err) { e.target.checked = false; throw new Error('microphone not available: ' + err.message); }
  } else sound.stop();
}));
$('#sSetup').addEventListener('click', (e) => { e.stopPropagation(); soundSetup(e.currentTarget); });
function soundSetup(anchor) {
  document.querySelector('.fpop.snd')?.remove();
  const pop = document.createElement('div'); pop.className = 'fpop snd';
  const draw = () => {
    const calm = calmSet(), hectic = hecticSet();
    pop.innerHTML = '<div class="hint">Click a style to sort it: <b class="c">calm</b> (the baseline) → <b class="h">hectic</b> (short bursts on sudden sound) → not used.</div>';
    const grid = document.createElement('div'); grid.className = 'fgrid';
    for (let n = FLOW_MIN; n <= FLOW_MAX; n++) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'fitem ' + (calm.includes(n) ? 'calm' : hectic.includes(n) ? 'hectic' : '');
      b.title = `Style ${n}: ${styleOf(n).label}`;
      const i = document.createElement('i'); i.style.background = iconCss(n);
      b.append(i, Object.assign(document.createElement('small'), { textContent: n }));
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        let c = calmSet().slice(), h = hecticSet().slice();
        if (c.includes(n)) { c = c.filter((x) => x !== n); h.push(n); }
        else if (h.includes(n)) h = h.filter((x) => x !== n);
        else c.push(n);
        soundSettings.calm = c; soundSettings.hectic = h; saveSound(); draw();
      });
      grid.appendChild(b);
    }
    const opts = document.createElement('div'); opts.className = 'fname';
    for (const [k, label] of [['hectics', 'Hectic bursts'], ['statics', 'Static moments']]) {
      const l = document.createElement('label');
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: soundSettings[k] });
      cb.addEventListener('change', () => { soundSettings[k] = cb.checked; saveSound(); });
      l.append(cb, ' ' + label); opts.appendChild(l);
    }
    const reset = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Automatic sorting' });
    reset.addEventListener('click', (ev) => { ev.stopPropagation(); soundSettings.calm = null; soundSettings.hectic = null; saveSound(); draw(); });
    opts.appendChild(reset);
    pop.append(grid, opts);
  };
  draw();
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(4, Math.min(window.innerWidth - pop.offsetWidth - 4, r.left - 200)) + 'px';
  pop.style.top = (r.bottom + 4) + 'px';
  const outside = (ev) => { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', outside, true); } };
  setTimeout(() => document.addEventListener('click', outside, true), 0);
}

// ---------- player ----------
const player = new Player((item) => guard(() => sendItem(item)));
player.lengthFactor = lengthFactor;
player.secondsOf = (tl, item, mod) => TLS.seconds(tl, item, mod);
player.modFor = (tl, n) => TLS.modFor(tl, n);
player.addEventListener('change', () => LIB.render());
$('#tabTlIcon').addEventListener('click', (e) => { e.stopPropagation(); player.toggle(TL.currentTimeline()); });

// ---------- log ----------
const logEl = $('#log');
// Log lines are kept in memory and only drawn while the Console tab is open (drawing every packet is slow).
const logLines = [];
let logDirty = false;
function log({ dir, msg, bytes }) {
  const time = new Date().toLocaleTimeString();
  logLines.push([dir, `${time} ${dir.padEnd(3)} ${msg || ''}${bytes ? ' [' + bytes.length + '] ' + P.hex(bytes) : ''}`]);
  if (logLines.length > 800) logLines.splice(0, logLines.length - 800);
  if (!logDirty && $('#tab-console').classList.contains('active')) { logDirty = true; requestAnimationFrame(drawLog); }
}
function drawLog() {
  logDirty = false;
  logEl.textContent = '';
  const frag = document.createDocumentFragment();
  for (const [dir, text] of logLines) { const d = document.createElement('div'); d.className = dir; d.textContent = text; frag.appendChild(d); }
  logEl.appendChild(frag);
  logEl.scrollTop = logEl.scrollHeight;
}
laser.addEventListener('log', (e) => log(e.detail));
laser.addEventListener('disconnected', () => {
  laserOn = false; refreshStatus(); player.pause();
  if (!laser.userDisconnect) setTimeout(() => autoReconnect(5), 1000);   // dropped: try to get it back
});

// ---------- tabs ----------
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'console') drawLog();
}));

// ---------- connect ----------
if (!Laser.supported()) { $('#unsupported').hidden = false; $('#btnConnect').disabled = true; }
$('#btnConnect').addEventListener('click', () => guard(async () => {
  if (reconnecting) return;
  if (laser.connected) { await laser.disconnect(); refreshStatus(); return; }
  setStatus('Connecting…', 'busy');
  try { await laser.connect(); }
  catch (e) { refreshStatus(); throw e; }
  await afterConnect();
}));

/** After any connect: refresh the library list (cheap) so changed libraries drop their cached previews. */
async function afterConnect() {
  dump.device = { ...laser.info, setModel: laser.setModel };
  refreshStatus();
  try {
    setStatus('Checking libraries…', 'busy');
    const fresh = await laser.readLibraries();
    if (fresh?.length) { libs = fresh; dump.libraries = libs; localStorage.setItem('ol.libs', JSON.stringify(libs)); }
  } catch (e) { log({ dir: 'sys', msg: 'library check: ' + e.message }); }
  LIB.checkSignatures(libs);
  renderLibs(); TL.render(); refreshStatus();
  LIB.onConnected();
}

let reconnecting = false;
/** Reconnect to the laser used last time, without the chooser (Chrome remembers allowed devices). */
async function autoReconnect(tries = 3) {
  if (reconnecting || laser.connected || !Laser.supported()) return;
  const dev = await Laser.rememberedDevice().catch(() => null);
  if (!dev) return;
  reconnecting = true;
  setStatus(`Reconnecting to ${dev.name}…`, 'busy');
  try { await laser.reconnect({ tries }); reconnecting = false; await afterConnect(); }
  catch (e) { log({ dir: 'sys', msg: 'reconnect: ' + e.message }); setStatus('Laser not found. Press Connect.', 'off'); setTimeout(refreshStatus, 4000); }
  finally { reconnecting = false; }
}

// ---------- fine-tune look ----------
const PARAM_UI = [
  ['frameRate', 'Frame rate (Hz)', 30, 120], ['scannerRate', 'Scan speed (kpps)', 10, 40],
  ['sizeX', 'Size X', 10, 100], ['sizeY', 'Size Y', 10, 100],
  ['positionX', 'Position X', 0, 255], ['positionY', 'Position Y', 0, 255],
  ['rotateZ', 'Rotate Z', 0, 360], ['rotateX', 'Rotate X', 0, 360], ['rotateY', 'Rotate Y', 0, 360],
  ['whiteMax', 'White %', 0, 100], ['redMax', 'Red %', 0, 100], ['greenMax', 'Green %', 0, 100], ['blueMax', 'Blue %', 0, 100],
  ['playMode', 'Device play mode', 0, 3, P.PLAY_MODES],
];
const DEFAULTS = P.defaultRunParams();
// older versions kept frame rate and scan speed in the master bar
{ const old = JSON.parse(localStorage.getItem('ol.master2') || '{}');
  if (old.fps && !localStorage.getItem('ol.fpsMoved')) { runParams.frameRate = old.fps; runParams.scannerRate = old.scan || 30; localStorage.setItem('ol.fpsMoved', '1'); } }
let linkSize = localStorage.getItem('ol.linkSize') !== '0';
const paramEls = {};
const liveParam = () => { localStorage.setItem('ol.run2', JSON.stringify(runParams)); if ($('#liveParams').checked) resendLook(); };
function setParam(key, value) {
  runParams[key] = value;
  const [el, v] = paramEls[key];
  el.value = value; if (v) v.textContent = value;
}
for (const [key, label, min, max, names] of PARAM_UI) {
  const l = document.createElement('div');
  l.className = 'prow';
  const reset = Object.assign(document.createElement('button'), { className: 'ghost small', textContent: '↺', title: `Default (${DEFAULTS[key]})` });
  reset.addEventListener('click', () => {
    setParam(key, DEFAULTS[key]);
    if (linkSize && (key === 'sizeX' || key === 'sizeY')) setParam(key === 'sizeX' ? 'sizeY' : 'sizeX', DEFAULTS[key]);
    liveParam();
  });
  if (names) {
    const s = document.createElement('select');
    names.forEach((n, i) => s.add(new Option(n, i)));
    s.value = runParams[key];
    paramEls[key] = [s, null];
    s.addEventListener('change', () => { runParams[key] = +s.value; liveParam(); });
    l.append(Object.assign(document.createElement('span'), { textContent: label }), s, reset);
  } else {
    const r = Object.assign(document.createElement('input'), { type: 'range', min, max, value: runParams[key] });
    const v = Object.assign(document.createElement('span'), { className: 'v', textContent: runParams[key] });
    paramEls[key] = [r, v];
    r.addEventListener('input', () => {
      runParams[key] = +r.value; v.textContent = r.value;
      if (linkSize && (key === 'sizeX' || key === 'sizeY')) setParam(key === 'sizeX' ? 'sizeY' : 'sizeX', +r.value);
      liveParam();
    });
    l.append(Object.assign(document.createElement('span'), { textContent: label }), r, v, reset);
  }
  $('#runParams').appendChild(l);
  if (key === 'sizeY') {
    const ll = document.createElement('label');
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: linkSize });
    cb.addEventListener('change', () => { linkSize = cb.checked; localStorage.setItem('ol.linkSize', linkSize ? '1' : '0'); });
    ll.append(cb, 'Link size X+Y');
    $('#runParams').appendChild(ll);
  }
}
$('#btnSendParams').addEventListener('click', () => { resendLook(); });
$('#btnResetParams').addEventListener('click', () => {
  for (const [key] of PARAM_UI) setParam(key, DEFAULTS[key]);
  liveParam();
});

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
        await playNow(LIB.makeItem(l.pageNumber, f), true);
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
  LIB.checkSignatures(libs);
  renderLibs(); LIB.onLibrariesChanged(); TL.render(); refreshStatus();
}));
$('#btnForgetLibs').addEventListener('click', () => { libs = null; localStorage.removeItem('ol.libs'); renderLibs(); LIB.onLibrariesChanged(); TL.render(); });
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
$('#cClear').addEventListener('click', () => { logLines.length = 0; logEl.innerHTML = ''; });
$('#cInfo').addEventListener('click', () => log({ dir: 'sys', msg: JSON.stringify({ info: laser.info, setModel: laser.setModel }, null, 1) }));

// ---------- steps: add, edit, download ----------
function addToTimeline(items, tlId) {
  const tl = TL.addItems(items, tlId);
  flash(`Added ${items.length} step${items.length > 1 ? 's' : ''} to “${tl.name}”`);
  LIB.render(); LIB.kick();
}
function downloadStep(item) {
  download(`${item.name.replace(/\W+/g, '_')}.step.openlazor.json`, {
    format: 'openlazor-step', version: 1,
    step: { page: item.page, n: item.n, kind: item.kind, parts: item.parts, name: item.name, factor: item.factor, look: item.look || {}, channels: item.channels },
    device: LIB.stepMeta(item.page, item.n),
    previews: LIB.patternsOf(item).map(([l, i]) => ({ lib: l, idx: i, ...(LIB.cache[`pt:${l}.${i}`] || {}) })),
  });
}

// ---------- banks ----------
/** Ask which bank (or a new one), then save a copy of the item there. */
function chooseBank(title = 'Save to a bank') {
  return new Promise((resolve) => {
    const dlg = $('#bankDlg'), sel = $('#bankSel');
    dlg.querySelector('h2').textContent = title;
    sel.innerHTML = '';
    for (const b of BANKS.list()) sel.add(new Option(`${b.name} (${b.items.length})`, b.id));
    sel.add(new Option('+ New bank…', ''));
    const cur = localStorage.getItem('ol.lastBank');
    if (cur && BANKS.get(cur)) sel.value = cur; else sel.value = BANKS.list()[0]?.id || '';
    const sync = () => { $('#bankNewRow').hidden = sel.value !== ''; };
    sel.onchange = sync; sync();
    $('#bankNew').value = '';
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return resolve(null);
      let id = sel.value;
      if (!id) id = BANKS.create($('#bankNew').value.trim() || 'My effects').id;
      localStorage.setItem('ol.lastBank', id);
      resolve(id);
    };
    dlg.returnValue = '';
    dlg.showModal();
  });
}
async function saveToBank(item) {
  const id = await chooseBank();
  if (!id) return null;
  const copy = BANKS.addItem(id, item);
  LIB.refreshAll(); LIB.kick();
  flash(`Saved to bank “${BANKS.get(id).name}”`);
  return copy;
}
function setTileSize(px) {
  document.documentElement.style.setProperty('--tile', px + 'px');
  localStorage.setItem('ol.tile', px);
}
if (localStorage.getItem('ol.tile')) setTileSize(+localStorage.getItem('ol.tile'));

const shared = {
  laser, player, libraryOptions, KIND_LABEL, setStatus, refreshStatus, guard, log: (x) => log(x), PALETTE, dump, download,
  importBank: (bank) => { const b = BANKS.create(bank.name || 'Imported'); for (const it of bank.items || []) BANKS.addItem(b.id, it); LIB.refreshAll(); },
  lastPlayAt: () => lastPlayAt, resendLook: () => resendLook(),
  lengthFactor, playNow, previewLook, addToTimeline, downloadStep, saveToBank, setTileSize, KIND: KIND_LABEL,
  openEditor: (item, context) => ED.open(item, context),
  updateItem: (item) => TL.updateItem(item),
  updateBankItem: (item) => { BANKS.updateItem(item); LIB.refreshAll(); },
  drawItem: (...a) => LIB.drawItem(...a), stepMeta: (...a) => LIB.stepMeta(...a), patternsOf: (...a) => LIB.patternsOf(...a),
  timelines: () => TL.list(), currentTimelineItems: () => TL.currentItems(),
  onTimelineChanged: () => { LIB.render(); LIB.kick(); },
  onPreviews: () => TL.render(),
  get lastSent() { return lastSent; },
};
await LIB.loadCache();
ED.init(shared);
LIB.init(shared);
TL.init(shared);

refreshStatus();
autoReconnect();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
