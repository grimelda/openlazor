// Library tab: pattern and effect libraries on the laser, plus your own banks.
// Previews are read once in the background (low priority) and kept in IndexedDB;
// they are only read again when the laser reports a changed library.
import * as store from './store.js';
import * as BANKS from './banks.js';
import { showMenu } from './menu.js';

const $ = (s) => document.querySelector(s);
let ctx;
let current = localStorage.getItem('ol.lib') || 'p255';   // 'p<page>' or a bank id
let selectedKey = null;
let bgToken = 0;

export const cache = {};   // 'pat:lib.idx' -> thumb, 'eff:page' -> {step: meta}, 'sig:page' -> signature

function setCache(k, v) { cache[k] = v; store.put(k, v).catch(() => {}); }
function dropCache(k) { delete cache[k]; store.del(k).catch(() => {}); }

export async function loadCache() {
  try {
    Object.assign(cache, await store.loadAll());
    const old = localStorage.getItem('ol.cache3');           // migrate from localStorage
    if (old) { for (const [k, v] of Object.entries(JSON.parse(old))) if (!(k in cache)) setCache(k, v); localStorage.removeItem('ol.cache3'); }
  } catch (e) { console.warn('cache unavailable', e); }
}

/** Forget cached data for libraries whose signature on the laser changed. */
export function checkSignatures(libs) {
  for (const l of libs || []) {
    const sig = [l.count, l.size, l.stepTotal, l.fileTotal, l.fileNameKeyId, l.flags].join(':');
    const k = `sig:${l.pageNumber}`;
    if (cache[k] && cache[k] !== sig) {
      for (const key of Object.keys(cache)) if (key === `eff:${l.pageNumber}` || key.startsWith(`pat:${l.pageNumber}.`)) dropCache(key);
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

/** The patterns an item shows (one for a pattern, one per part for an effect preset). */
export function patternsOf(item) {
  if (item.kind === 'effect') {
    const parts = item.parts || 1;
    const out = [];
    for (let s = item.n; s < item.n + parts; s++) {
      const m = stepMeta(item.page, s);
      if (m) out.push([m.lib, m.idx]);
    }
    if (item.channels && out.length) out[0] = [item.channels[0], item.channels[1]];
    return out;
  }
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
function drawPattern(g, t, x0, y0, W) {
  g.fillStyle = '#000'; g.fillRect(x0, y0, W, W);
  if (!t?.pts?.length) return false;
  const s = W / 256;
  g.lineWidth = Math.max(1, W / 90);
  let prev = null;
  for (const [x, y, r, gg, bb, blank] of t.pts) {
    if (prev && !blank) {
      const col = `rgb(${r},${gg},${bb})`;
      g.strokeStyle = col; g.shadowColor = col;
      g.beginPath(); g.moveTo(x0 + prev[0] * s, y0 + W - prev[1] * s); g.lineTo(x0 + x * s, y0 + W - y * s); g.stroke();
    }
    prev = [x, y];
  }
  return true;
}

/** Draw an item: effect presets with several parts show each part in a small grid. */
export function drawItem(canvas, item, size = 112) {
  const g = canvas.getContext('2d');
  const W = canvas.width = canvas.height = size;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
  g.shadowBlur = 3;
  const pats = patternsOf(item).map(([l, i]) => cache[`pat:${l}.${i}`]);
  if (!pats.length || pats.every((p) => !p)) {
    g.fillStyle = '#30363d'; g.font = '12px system-ui'; g.textAlign = 'center';
    g.fillText(pats.length ? '…' : 'loading', W / 2, W / 2 + 4); return;
  }
  const n = Math.min(pats.length, 9);
  const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const cell = W / cols;
  for (let k = 0; k < n; k++) drawPattern(g, pats[k], (k % cols) * cell, Math.floor(k / cols) * cell, cell - (cols > 1 ? 2 : 0));
  if (pats.length > 9) { g.fillStyle = '#fff'; g.font = '11px system-ui'; g.fillText(`+${pats.length - 9}`, W - 22, W - 6); }
}

function toThumb(pat) {
  const step = Math.max(1, Math.ceil(pat.points.length / 700));
  return {
    frames: pat.frameTotal, points: pat.pointTotal,
    pts: pat.points.filter((_, i) => i % step === 0).map((p) => [p.x, p.y, ...p.rgb, p.blank ? 1 : 0]),
  };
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
    more.addEventListener('click', (e) => { e.stopPropagation(); selectedKey = key; render(); tileMenu(more, it); });
    d.appendChild(more);
    d.addEventListener('click', () => {
      selectedKey = key; render();
      if (ctx.player.state !== 'playing') ctx.playNow(it);   // while a timeline plays, clicks only select
    });
    d.addEventListener('dblclick', () => ctx.addToTimeline([fresh(it)]));
    grid.appendChild(d);
  }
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
  for (const k of Object.keys(cache)) if (k.startsWith(`pat:${page}.`) || k === `eff:${page}`) dropCache(k);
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

async function ensurePattern(lib, idx) {
  const k = `pat:${lib}.${idx}`;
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
      if (!cache[`eff:${p}`]) { ctx.setStatus('Reading effect library…', 'busy'); await ensureEffect(p); refresh(); }
    }
    // then the previews: timeline items first, then the open library
    const want = [];
    for (const it of ctx.currentTimelineItems()) want.push(...patternsOf(it));
    for (const it of currentItems()) want.push(...patternsOf(it));
    const todo = [...new Map(want.map(([l, i]) => [`${l}.${i}`, [l, i]])).values()].filter(([l, i]) => !cache[`pat:${l}.${i}`]);
    for (let k = 0; k < todo.length && alive(); k++) {
      ctx.setStatus(`Previews ${k + 1}/${todo.length} (background)`, 'busy');
      if (await ensurePattern(...todo[k])) refresh();
    }
  } catch (e) {
    if (e.message !== 'cancelled') ctx.log({ dir: 'sys', msg: 'background read: ' + e.message });
  } finally {
    if (token === bgToken) ctx.refreshStatus();
  }
}

let refreshQueued = false;
function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => { refreshQueued = false; renderChips(); render(); ctx.onPreviews(); });
}

export function init(c) {
  ctx = c;
  $('#libMore').addEventListener('click', (e) => { e.stopPropagation(); fieldMenu(e.currentTarget); });
  renderChips(); render();
}

export const onConnected = () => { renderChips(); render(); startBackground(); };
export const onLibrariesChanged = () => { renderChips(); render(); startBackground(); };
export const kick = () => startBackground();
export const refreshAll = () => { renderChips(); render(); };
