// Library tab: pattern and effect libraries on the laser, plus your own banks.
// Previews are read once in the background (low priority) and kept in IndexedDB;
// they are only read again when the laser reports a changed library.
import * as store from './store.js';
import * as BANKS from './banks.js';
import { showMenu } from './menu.js';
import * as R from './render.js';
import { colorMask } from './colors.js';

const $ = (s) => document.querySelector(s);
let ctx;
let current = localStorage.getItem('ol.lib') || 'p255';   // 'p<page>' or a bank id
let selectedKey = null;
let bgToken = 0;

export const cache = {};   // 'pt:lib.idx' -> thumb, 'eff:page' -> {step: meta}, 'sig:page' -> signature

const drawn = new Map();   // rendered tiles, so re-renders only copy pixels
function setCache(k, v) { cache[k] = v; store.put(k, v).catch(() => {}); }
function dropCache(k) { drawn.clear(); delete cache[k]; store.del(k).catch(() => {}); }

export async function loadCache() {
  try {
    Object.assign(cache, await store.loadAll());
    // previews before v4 lost the segment-start flags: drop them so they are read again
    for (const k of Object.keys(cache)) if (k.startsWith('pat:')) dropCache(k);
    // older previews kept thousands of points: slim them once
    for (const [k, v] of Object.entries(cache)) if (k.startsWith('pt:') && v?.pts?.length > 300) setCache(k, { ...v, pts: R.thin(v.pts, 300) });
    const old = localStorage.getItem('ol.cache3');           // migrate from localStorage
    if (old) { for (const [k, v] of Object.entries(JSON.parse(old))) if (!(k in cache) && !k.startsWith('pat:')) setCache(k, v); localStorage.removeItem('ol.cache3'); }
  } catch (e) { console.warn('cache unavailable', e); }
}

/** Forget cached data for libraries whose signature on the laser changed. */
export function checkSignatures(libs) {
  for (const l of libs || []) {
    const sig = [l.count, l.size, l.stepTotal, l.fileTotal, l.fileNameKeyId, l.flags].join(':');
    const k = `sig:${l.pageNumber}`;
    if (cache[k] && cache[k] !== sig) {
      for (const key of Object.keys(cache)) if (key === `eff:${l.pageNumber}` || key.startsWith(`pt:${l.pageNumber}.`)) dropCache(key);
    }
    if (cache[k] !== sig) setCache(k, sig);
  }
}

// ---------- model ----------
const pageOf = (key) => (key?.startsWith('p') ? +key.slice(1) : null);
export function libInfo(page) {
  return ctx.libraryOptions().find((o) => o.page === page) || { page, label: `Page ${page}`, kind: '?', files: 0 };
}
export function stepMeta(page, n) { return cache[`eff:${page}`]?.[n] || null; }

/** Effect presets: consecutive steps grouped by the first step's sub-step count. */
export function effectPresets(page) {
  const eff = cache[`eff:${page}`];
  if (!eff) return null;
  const steps = Object.keys(eff).map(Number).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < steps.length;) {
    const first = steps[i];
    const parts = Math.max(1, eff[first].subSteps || 1);
    const group = steps.slice(i, i + parts);
    out.push({ first, parts: group.length, steps: group, ms: group.reduce((a, s) => a + (eff[s].ms || 0), 0) });
    i += group.length;
  }
  return out;
}

/** Raw channel values of each part of an item (effects only). */
function partChannels(item) {
  const out = [];
  for (let s = item.n; s < item.n + (item.parts || 1); s++) {
    const m = stepMeta(item.page, s);
    const ch = s === item.n && item.channels?.length ? item.channels : (m?.channels || (m ? [m.lib, m.idx] : null));
    if (ch) out.push(ch);
  }
  return out;
}

/** The patterns an item needs (one for a pattern, up to two per part for an effect preset). */
export function patternsOf(item) {
  if (item.kind === 'effect') return partChannels(item).flatMap((ch) => R.stepPatterns(ch));
  return [[item.page, item.n]];
}

export function makeItem(page, n, extra = {}) {
  const info = libInfo(page);
  let parts = 1, ms = null;
  if (info.kind === 'effect') {
    const p = effectPresets(page)?.find((g) => g.first === n);
    if (p) { parts = p.parts; ms = p.ms; }
  }
  const idx = info.kind === 'effect' ? (effectPresets(page)?.findIndex((g) => g.first === n) ?? -1) + 1 || n : n;
  return {
    id: crypto.randomUUID(), page, n, parts, kind: info.kind, name: `${info.label} #${idx}`,
    seconds: ms ? Math.max(0.5, Math.round(ms / 100) / 10) : 5, look: {}, ...extra,
  };
}

// ---------- drawing ----------
const pts = (l, i) => { const t = cache[`pt:${l}.${i}`]; return t ? R.toPoints(t.pts) : null; };

/** Point lists to draw for an item: one per part. null = not read yet. */
function framesOf(item) {
  if (item.kind === 'effect') {
    return partChannels(item).map((ch) => {
      const need = R.stepPatterns(ch);
      const got = need.map(([l, i]) => pts(l, i));
      if (got.some((p) => !p)) return null;
      const a = ch[1] > 0 ? got[0] : null, b = ch[19] > 0 ? got[got.length - 1] : null;
      return R.composeStep(ch, a, b);
    });
  }
  const p = pts(item.page, item.n);
  return [p ? R.centered(p) : null];
}

/** Draw an item: effect presets with several parts show each part in a small grid. */
function renderItem(canvas, item, size) {
  const g = canvas.getContext('2d');
  const W = canvas.width = canvas.height = size;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
    const frames = framesOf(item);
  if (!frames.length || frames.every((f) => !f)) {
    g.fillStyle = '#30363d'; g.font = '12px system-ui'; g.textAlign = 'center';
    g.fillText(frames.length ? '…' : 'loading', W / 2, W / 2 + 4); return;
  }
  const mask = colorMask(item.look?.color);
  const n = Math.min(frames.length, 9);
  const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const cell = W / cols;
  for (let k = 0; k < n; k++) R.drawPoints(g, R.tint(frames[k] || [], mask), (k % cols) * cell, Math.floor(k / cols) * cell, cell - (cols > 1 ? 2 : 0));
  if (frames.length > 9) { g.fillStyle = '#fff'; g.font = '11px system-ui'; g.fillText(`+${frames.length - 9}`, W - 22, W - 6); }
}

export function drawItem(canvas, item, size = 112) {
  // key includes which of the needed patterns are loaded, so a tile is redrawn only when one arrives
  const have = patternsOf(item).map(([l, i]) => (cache[`pt:${l}.${i}`] ? 1 : 0)).join('');
  const key = JSON.stringify([item.page, item.n, item.kind, item.parts, item.channels, item.look?.color, size, have, !!cache[`eff:${item.page}`]]);
  canvas.width = canvas.height = size;
  const img = drawn.get(key);
  if (img) { canvas.getContext('2d').drawImage(img, 0, 0); return; }
  // not drawn yet: do it in small time slices so the page stays responsive
  const g = canvas.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  drawQueue.push({ canvas, item, size, key });
  if (!drawScheduled) { drawScheduled = true; requestAnimationFrame(drainDraws); }
}
const drawQueue = [];
let drawScheduled = false;
function drainDraws() {
  const until = performance.now() + 8;
  while (drawQueue.length && performance.now() < until) {
    const { canvas, item, size, key } = drawQueue.shift();
    if (!canvas.isConnected) continue;          // tile was replaced meanwhile
    let img = drawn.get(key);
    if (!img) {
      img = document.createElement('canvas');
      renderItem(img, item, size);
      drawn.set(key, img); if (drawn.size > 800) drawn.delete(drawn.keys().next().value);
    }
    canvas.getContext('2d').drawImage(img, 0, 0);
  }
  drawScheduled = drawQueue.length > 0;
  if (drawScheduled) requestAnimationFrame(drainDraws);
}

function toThumb(pat) {
  // keep every point (moves matter); state 1 = move without drawing (blank or segment start)
  const rows = pat.points.map((p) => [p.x, p.y, ...p.rgb, p.blank || p.start ? 1 : 0]);
  return { frames: pat.frameTotal, points: pat.pointTotal, pts: R.thin(rows, 300) };
}

// ---------- rendering ----------
export function renderChips() {
  const box = $('#libChips');
  box.innerHTML = '';
  let lastKind = null;
  const chip = (key, label, count, kindHead) => {
    if (kindHead && kindHead !== lastKind) {
      box.appendChild(Object.assign(document.createElement('span'), { className: 'chiphead', textContent: kindHead }));
      lastKind = kindHead;
    }
    const b = document.createElement('button');
    b.className = key === current ? 'active' : '';
    b.textContent = label;
    b.appendChild(Object.assign(document.createElement('small'), { textContent: count }));
    b.addEventListener('click', () => openLib(key));
    box.appendChild(b);
  };
  for (const o of ctx.libraryOptions()) {
    const cnt = o.kind === 'effect' ? (effectPresets(o.page)?.length ?? '…') : (o.files || '');
    chip('p' + o.page, o.label, cnt, ctx.KIND_LABEL[o.kind] ? ctx.KIND_LABEL[o.kind] + 's' : null);
  }
  for (const b of BANKS.list()) chip(b.id, b.name, b.items.length, 'My banks');
  const add = Object.assign(document.createElement('button'), { textContent: '+ bank', className: 'ghost' });
  add.addEventListener('click', () => { const n = prompt('Name for the new bank', 'My bank'); if (n) { openLib(BANKS.create(n).id); } });
  if (lastKind !== 'My banks') box.appendChild(Object.assign(document.createElement('span'), { className: 'chiphead', textContent: 'My banks' }));
  box.appendChild(add);
}

function openLib(key) {
  current = key; selectedKey = null;
  localStorage.setItem('ol.lib', key);
  renderChips(); render();
  startBackground();
}

/** Items of the open library. */
function currentItems() {
  const page = pageOf(current);
  if (page == null) return (BANKS.get(current)?.items || []);
  const info = libInfo(page);
  if (info.kind === 'effect') {
    const pres = effectPresets(page);
    if (!pres) return [];
    return pres.map((g) => makeItem(page, g.first));
  }
  return Array.from({ length: info.files || 12 }, (_, i) => makeItem(page, i + 1));
}
const keyOf = (it) => `${it.page}.${it.n}.${it.id && it.bank ? it.id : ''}`;

export function render() {
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  const items = currentItems();
  const page = pageOf(current);
  $('#libEmpty').textContent = page == null && !items.length ? 'This bank is empty. Use “Save as new step” in a step editor to add steps here.'
    : page != null && libInfo(page).kind === 'effect' && !cache[`eff:${page}`] ? (ctx.laser.connected ? 'Reading this effect library from the laser…' : 'Connect the laser to read this library.') : '';
  const playing = ctx.player.active ? ctx.player.item : ctx.lastSent;
  for (const it of items) {
    const key = keyOf(it);
    const d = document.createElement('div');
    d.className = 'preset';
    if (key === selectedKey) d.classList.add('selected');
    if (playing && playing.page === it.page && playing.n === it.n && (!it.bank || playing.id === it.id)) d.classList.add('playing');
    const c = document.createElement('canvas'); drawItem(c, it); d.appendChild(c);
    const lbl = document.createElement('div'); lbl.className = 'lbl';
    lbl.textContent = it.name.replace(/^.* #/, '#') + (it.parts > 1 ? ` · ${it.parts} parts` : '') + (it.kind === 'effect' || it.bank ? ` · ${it.seconds}s` : '');
    if (it.bank) lbl.textContent = it.name;
    d.appendChild(lbl);
    const more = Object.assign(document.createElement('button'), { className: 'more', textContent: '⋯', title: 'Options' });
    more.addEventListener('click', (e) => { e.stopPropagation(); selectedKey = key; markSelected(); tileMenu(more, it); });
    d.appendChild(more);
    d.dataset.key = key;
    d.addEventListener('click', () => {
      selectedKey = key; markSelected();
      if (ctx.player.state !== 'playing') ctx.playNow(it);   // while a timeline plays, clicks only select
    });
    d.addEventListener('dblclick', () => ctx.addToTimeline([fresh(it)]));
    grid.appendChild(d);
  }
}

function markSelected() {
  document.querySelectorAll('#presetGrid .preset').forEach((el) => el.classList.toggle('selected', el.dataset.key === selectedKey));
}

const fresh = (it) => ({ ...JSON.parse(JSON.stringify(it)), id: crypto.randomUUID(), bank: undefined });

function tileMenu(anchor, it) {
  const tls = ctx.timelines();
  const items = [
    { label: '▶ Play now', action: () => ctx.playNow(it, true) },
    { label: 'Edit…', action: () => ctx.openEditor(it, it.bank ? 'bank' : 'library') },
    '-', { header: 'Add to timeline' },
    ...tls.map((t) => ({ label: `+ ${t.name}`, action: () => ctx.addToTimeline([fresh(it)], t.id) })),
    '-',
    { label: 'Save to a bank…', action: () => ctx.saveToBank(fresh(it)) },
    { label: 'Download step file', action: () => ctx.downloadStep(it) },
  ];
  if (it.bank) {
    items.push('-', { label: 'Remove from bank', danger: true, action: () => { BANKS.removeItem(it); renderChips(); render(); } });
  }
  showMenu(anchor, items);
}

function fieldMenu(anchor) {
  const page = pageOf(current);
  const bank = page == null ? BANKS.get(current) : null;
  const items = [
    { label: '+ Add all to current timeline', action: () => ctx.addToTimeline(currentItems().map(fresh)) },
    { label: 'Reload previews from the laser', disabled: page == null, action: () => reloadPreviews(page) },
    '-', { header: 'Tile size' },
    ...[['Small', 88], ['Medium', 120], ['Large', 170]].map(([n, px]) => ({ label: n, action: () => ctx.setTileSize(px) })),
  ];
  if (bank) {
    items.push('-',
      { label: 'Rename bank…', action: () => { const n = prompt('Bank name', bank.name); if (n) { BANKS.rename(bank.id, n); renderChips(); } } },
      { label: 'Download bank', action: () => ctx.download(`${bank.name.replace(/\W+/g, '_')}.bank.openlazor.json`, { format: 'openlazor-bank', version: 1, bank }) },
      { label: 'Delete bank', danger: true, action: () => { if (confirm(`Delete bank “${bank.name}”?`)) { BANKS.remove(bank.id); openLib('p255'); } } });
  }
  showMenu(anchor, items);
}

function reloadPreviews(page) {
  for (const k of Object.keys(cache)) if (k.startsWith(`pt:${page}.`) || k === `eff:${page}`) dropCache(k);
  render(); startBackground();
}

// ---------- background reading ----------
async function ensureEffect(page) {
  if (cache[`eff:${page}`]) return;
  const eff = await ctx.laser.readEffect(page);
  ctx.dump.effects[page] = eff;
  setCache(`eff:${page}`, Object.fromEntries(eff.steps.map((s) => [s.step, {
    ms: s.durationMs, lib: s.channels[0], idx: s.channels[1], subSteps: s.subSteps, channels: s.channels,
  }])));
}

/** Wait until the laser is left alone: no timeline playing and nothing sent for 4 s.
 *  Reading pattern data makes the laser stutter (the vendor app even switches it off while syncing). */
async function quiet(alive) {
  while (alive() && (ctx.player.state === 'playing' || Date.now() - ctx.lastPlayAt() < 4000)) {
    ctx.setStatus('Previews wait until the laser is idle', 'busy');
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function ensurePattern(lib, idx) {
  const k = `pt:${lib}.${idx}`;
  if (cache[k]) return false;
  const pat = await ctx.laser.readPattern(lib, idx, ctx.PALETTE);
  setCache(k, pat ? toThumb(pat) : { pts: [] });
  return true;
}

async function startBackground() {
  const { laser } = ctx;
  if (!laser.connected) return;
  const token = ++bgToken;
  laser.cancelBackground();
  const alive = () => token === bgToken && laser.connected;
  try {
    // effect libraries first (cheap), so presets and their parts are known
    const effPages = new Set([...ctx.currentTimelineItems().filter((i) => i.kind === 'effect').map((i) => i.page)]);
    const page = pageOf(current);
    if (page != null && libInfo(page).kind === 'effect') effPages.add(page);
    for (const p of effPages) {
      if (!alive()) return;
      if (!cache[`eff:${p}`]) { await quiet(alive); ctx.setStatus('Reading effect library…', 'busy'); await ensureEffect(p); refresh(); }
    }
    // then the previews: what is playing first, then the timeline, then the open library
    const want = [];
    for (const it of urgent) {
      if (it.kind === 'effect' && !cache[`eff:${it.page}`]) { await quiet(alive); await ensureEffect(it.page); refresh(); }
      want.push(...patternsOf(it));
    }
    urgent.length = 0;
    // first the first pattern of every tile (so each tile shows something), then the remaining parts
    const items = [...ctx.currentTimelineItems(), ...currentItems()];
    for (const it of items) want.push(...patternsOf(it).slice(0, 1));
    for (const it of items) want.push(...patternsOf(it).slice(1));
    const todo = [...new Map(want.map(([l, i]) => [`${l}.${i}`, [l, i]])).values()].filter(([l, i]) => !cache[`pt:${l}.${i}`]);
    for (let k = 0; k < todo.length && alive(); k++) {
      await quiet(alive);
      if (!alive()) break;
      ctx.setStatus(`Previews ${k + 1}/${todo.length} (background)`, 'busy');
      if (await ensurePattern(...todo[k])) refresh();
    }
  } catch (e) {
    if (e.message !== 'cancelled') ctx.log({ dir: 'sys', msg: 'background read: ' + e.message });
  } finally {
    if (token === bgToken) ctx.refreshStatus();
  }
}

// redraw at most every 700 ms while previews stream in
let refreshTimer = null;
function refresh() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => { refreshTimer = null; renderChips(); render(); ctx.onPreviews(); }, 700);
}

const urgent = [];
/** Something is playing: make sure its preview is read first. */
export function want(item) {
  if (!item || patternsOf(item).every(([l, i]) => cache[`pt:${l}.${i}`]) && (item.kind !== 'effect' || cache[`eff:${item.page}`])) return;
  urgent.push(item);
  startBackground();
}

// ---------- import files into a bank ----------
/** Steps from an openlazor file: a step, a bank or a timeline (its steps). */
function stepsOf(d) {
  if (d.format === 'openlazor-step' && d.step) return { name: d.step.name, items: [{ ...d.step, channels: d.step.channels || d.device?.channels }] };
  if (d.format === 'openlazor-bank' && d.bank) return { name: d.bank.name, items: d.bank.items || [] };
  if (d.format === 'openlazor-timeline' && d.timeline) return { name: d.timeline.name, items: d.timeline.items || [] };
  throw new Error('not an OpenLazor file');
}
const cleanStep = (st) => {
  const it = { page: st.page, n: st.n, kind: st.kind || 'effect', parts: st.parts || 1, name: st.name || `Step ${st.n}`,
    seconds: st.seconds || 8, factor: st.factor ?? 1, look: st.look || {} };
  if (st.channels?.length) it.channels = st.channels;
  return it;
};
async function importFiles(files) {
  const got = [];
  let name = null;
  for (const f of files) {
    try { const s = stepsOf(JSON.parse(await f.text())); got.push(...s.items.map(cleanStep)); name ??= s.name; }
    catch (err) { ctx.setStatus(`Could not import ${f.name}: ${err.message}`, 'busy'); }
  }
  if (!got.length) return;
  const into = (bank) => {
    for (const it of got) BANKS.addItem(bank.id, it);
    ctx.setStatus(`Added ${got.length} step${got.length > 1 ? 's' : ''} to bank “${bank.name}”`, 'on');
    openLib(bank.id);
  };
  const banks = BANKS.list();
  const items = [
    { header: `${got.length} step${got.length > 1 ? 's' : ''} to import` },
    { label: `+ New bank “${name || 'Imported'}”`, action: () => into(BANKS.create(name || 'Imported')) },
  ];
  if (banks.length) items.push('-', { header: 'Add to an existing bank' }, ...banks.map((b) => ({ label: `${b.name} (${b.items.length})`, action: () => into(b) })));
  showMenu($('#libImport'), items);
}

export function init(c) {
  ctx = c;
  $('#libImport').addEventListener('click', () => $('#libFile').click());
  $('#libFile').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; importFiles(fs); });
  $('#libMore').addEventListener('click', (e) => { e.stopPropagation(); fieldMenu(e.currentTarget); });
  renderChips(); render();
}

export const onConnected = () => { renderChips(); render(); startBackground(); };
export const onLibrariesChanged = () => { renderChips(); render(); startBackground(); };
export const kick = () => startBackground();
export const refreshAll = () => { renderChips(); render(); };
