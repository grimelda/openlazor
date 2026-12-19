// Library tab: browse pattern and effect libraries stored on the laser, with previews.
// Device reads run in the background at low priority, so clicks always go first.

const $ = (s) => document.querySelector(s);
let ctx;
let currentPage = +(localStorage.getItem('ol.page') || 255);
let selected = null;       // step / pattern number selected in the current library
let bgToken = 0;

export const cache = JSON.parse(localStorage.getItem('ol.cache3') || '{}'); // 'pat:lib.idx' -> thumb, 'eff:page' -> {step: meta}
export const saveCache = () => { try { localStorage.setItem('ol.cache3', JSON.stringify(cache)); } catch { /* quota */ } };

export function libInfo(page) {
  return ctx.libraryOptions().find((o) => o.page === page) || { page, label: `Page ${page}`, kind: '?', files: 0 };
}

/** Device info for one item: for effects the step meta (pattern, time, channels). */
export function stepMeta(page, n) { return cache[`eff:${page}`]?.[n] || null; }

/** Preview for any library item. */
export function thumbFor(page, n) {
  const info = libInfo(page);
  if (info.kind === 'effect') {
    const m = stepMeta(page, n);
    return m ? cache[`pat:${m.lib}.${m.idx}`] || null : null;
  }
  return cache[`pat:${page}.${n}`] || null;
}

/** Make a timeline item for a library entry. */
export function makeItem(page, n, extra = {}) {
  const info = libInfo(page);
  const m = info.kind === 'effect' ? stepMeta(page, n) : null;
  return {
    id: crypto.randomUUID(), page, n, kind: info.kind, name: `${info.label} #${n}`,
    seconds: m?.ms ? Math.max(0.5, m.ms / 1000) : 5, look: {}, ...extra,
  };
}

// ---------- drawing ----------
export function drawThumb(canvas, t, size = 112) {
  const g = canvas.getContext('2d');
  const W = canvas.width = canvas.height = size;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
  if (!t?.pts?.length) {
    g.fillStyle = '#30363d'; g.font = '12px system-ui'; g.textAlign = 'center';
    g.fillText(t ? 'no preview' : '…', W / 2, W / 2 + 4); return;
  }
  const s = W / 256;
  g.lineWidth = Math.max(1, size / 90); g.shadowBlur = 4;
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
  for (const o of ctx.libraryOptions()) {
    if (o.kind !== lastKind && ctx.KIND_LABEL[o.kind]) {
      const h = document.createElement('span'); h.className = 'chiphead'; h.textContent = ctx.KIND_LABEL[o.kind] + 's';
      box.appendChild(h); lastKind = o.kind;
    }
    const b = document.createElement('button');
    b.className = o.page === currentPage ? 'active' : '';
    b.textContent = o.label;
    const sm = document.createElement('small'); sm.textContent = o.files || `p${o.page}`; b.appendChild(sm);
    b.addEventListener('click', () => openLibrary(o.page));
    box.appendChild(b);
  }
}

function openLibrary(page) {
  currentPage = page; selected = null;
  localStorage.setItem('ol.page', page);
  renderChips(); render();
  startBackground();
}

export function render() {
  const info = libInfo(currentPage);
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  const n = info.files || 12;
  const playing = ctx.player.item;
  for (let f = 1; f <= n; f++) {
    const t = thumbFor(currentPage, f);
    const m = info.kind === 'effect' ? stepMeta(currentPage, f) : null;
    const d = document.createElement('div');
    d.className = 'preset';
    if (selected === f) d.classList.add('selected');
    if (playing && playing.page === currentPage && playing.n === f) d.classList.add('playing');
    if (ctx.lastSent?.page === currentPage && ctx.lastSent?.n === f && !ctx.player.active) d.classList.add('playing');
    const c = document.createElement('canvas'); drawThumb(c, t); d.appendChild(c);
    const l = document.createElement('div'); l.className = 'lbl';
    l.textContent = `#${f}` + (m?.ms ? ` · ${(m.ms / 1000).toFixed(m.ms % 1000 ? 1 : 0)}s` : '');
    d.appendChild(l);
    d.title = `${info.label} #${f}` + (m ? `\npattern ${m.lib}.${m.idx} · device time ${m.ms / 1000}s\nchannels: ${m.channels.join(' ')}` : '');
    d.addEventListener('click', () => select(f));
    d.addEventListener('dblclick', () => ctx.addToTimeline([makeItem(currentPage, f)]));
    grid.appendChild(d);
  }
  renderActions();
}

function select(f) {
  selected = f;
  render();
  // While a timeline plays, clicks only select. Otherwise the click plays the step.
  if (ctx.player.state !== 'playing') ctx.playNow(makeItem(currentPage, f));
}

function renderActions() {
  const bar = $('#libActions');
  const info = libInfo(currentPage);
  bar.hidden = false;
  $('#libSel').textContent = selected ? `${info.label} #${selected} selected` : (ctx.player.state === 'playing' ? 'Timeline is playing: clicks only select.' : 'Click a tile to play it.');
  for (const id of ['#libPlay', '#libAdd', '#libEdit', '#libDownload']) $(id).disabled = !selected;
  $('#libAddAll').hidden = info.kind !== 'effect';
  const sel = $('#libTl');
  const cur = sel.value;
  sel.innerHTML = '';
  for (const t of ctx.timelines()) sel.add(new Option(t.name, t.id));
  if (cur) sel.value = cur;
}

// ---------- background reading ----------
async function ensureEffect(page) {
  if (cache[`eff:${page}`]) return;
  const eff = await ctx.laser.readEffect(page);
  ctx.dump.effects[page] = eff;
  cache[`eff:${page}`] = Object.fromEntries(eff.steps.map((s) => [s.step, {
    ms: s.durationMs, lib: s.channels[0], idx: s.channels[1], subSteps: s.subSteps, channels: s.channels,
  }]));
  saveCache();
}

async function ensurePattern(lib, idx) {
  const k = `pat:${lib}.${idx}`;
  if (cache[k]) return;
  const pat = await ctx.laser.readPattern(lib, idx, ctx.PALETTE);
  cache[k] = pat ? toThumb(pat) : { pts: [] };
  saveCache();
}

async function startBackground() {
  const { laser } = ctx;
  if (!laser.connected) return;
  const token = ++bgToken;
  laser.cancelBackground();
  const page = currentPage, info = libInfo(page);
  const alive = () => token === bgToken && laser.connected;
  try {
    const todo = [];
    // first: what the timeline needs, then the open library
    for (const it of ctx.currentTimelineItems()) todo.push([it.page, it.n]);
    for (let f = 1; f <= (info.files || 12); f++) todo.push([page, f]);
    let done = 0;
    for (const [pg, n] of todo) {
      if (!alive()) return;
      done++;
      if (libInfo(pg).kind === 'effect') {
        if (!cache[`eff:${pg}`]) { ctx.setStatus('Reading steps (background)…', 'busy'); await ensureEffect(pg); refresh(); }
        const m = stepMeta(pg, n);
        if (!m || cache[`pat:${m.lib}.${m.idx}`]) continue;
        ctx.setStatus(`Previews ${done}/${todo.length} (background)`, 'busy');
        await ensurePattern(m.lib, m.idx);
      } else {
        if (cache[`pat:${pg}.${n}`]) continue;
        ctx.setStatus(`Previews ${done}/${todo.length} (background)`, 'busy');
        await ensurePattern(pg, n);
      }
      refresh();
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
  requestAnimationFrame(() => { refreshQueued = false; render(); ctx.onPreviews(); });
}

export function init(c) {
  ctx = c;
  $('#libPlay').addEventListener('click', () => selected && ctx.playNow(makeItem(currentPage, selected), true));
  $('#libAdd').addEventListener('click', () => selected && ctx.addToTimeline([makeItem(currentPage, selected)], $('#libTl').value));
  $('#libEdit').addEventListener('click', () => selected && ctx.openEditor(makeItem(currentPage, selected), 'library'));
  $('#libDownload').addEventListener('click', () => selected && ctx.downloadStep(makeItem(currentPage, selected)));
  $('#libAddAll').addEventListener('click', () => {
    const info = libInfo(currentPage);
    ctx.addToTimeline(Array.from({ length: info.files }, (_, i) => makeItem(currentPage, i + 1)), $('#libTl').value);
  });
  $('#btnPreviews').addEventListener('click', () => {
    for (const k of Object.keys(cache)) if (k.startsWith(`pat:${currentPage}.`) || k === `eff:${currentPage}`) delete cache[k];
    saveCache(); render(); startBackground();
  });
  renderChips(); render();
}

export const onConnected = () => { renderChips(); render(); startBackground(); };
export const onLibrariesChanged = () => { renderChips(); render(); startBackground(); };
export const kick = () => startBackground();
