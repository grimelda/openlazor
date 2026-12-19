// Preset browser: library chips, pattern tiles, and an editable step sequence for effect libraries.
// Device reads run in the background at low priority, so clicks always go first.

const $ = (s) => document.querySelector(s);
let ctx;                       // { laser, libraryOptions, KIND_LABEL, setStatus, refreshStatus, guard, log, PALETTE, dump, onPlay }
let currentPage = +(localStorage.getItem('ol.page') || 255);
let playingKey = null;
let selected = null;           // selected step number in an effect
let bgToken = 0;
let seqRun = null;

const cache = JSON.parse(localStorage.getItem('ol.cache3') || '{}'); // 'pat:lib.idx' -> thumb, 'eff:page' -> steps meta
const saveCache = () => { try { localStorage.setItem('ol.cache3', JSON.stringify(cache)); } catch { /* quota: keep in memory */ } };
const seqKey = (page) => `ol.seq.${page}`;

function libInfo(page) {
  return ctx.libraryOptions().find((o) => o.page === page) || { page, label: `Page ${page}`, kind: '?', files: 0 };
}

// ---------- sequence model (effects) ----------
function effMeta(page) { return cache[`eff:${page}`]; }
function stepMeta(page, step) { return effMeta(page)?.[step]; }

function loadSeq(page, count) {
  let seq = null;
  try { seq = JSON.parse(localStorage.getItem(seqKey(page))); } catch {}
  if (!Array.isArray(seq)) seq = [];
  const have = new Set(seq.map((s) => s.step));
  for (let i = 1; i <= count; i++) if (!have.has(i)) seq.push({ step: i });
  for (const it of seq) if (it.ms == null && !it.edited) it.ms = stepMeta(page, it.step)?.ms ?? null;
  return seq;
}
function saveSeq(page, seq) { localStorage.setItem(seqKey(page), JSON.stringify(seq)); }

// ---------- drawing ----------
function drawThumb(canvas, t) {
  const g = canvas.getContext('2d');
  const W = canvas.width = canvas.height = 112;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, W);
  if (!t?.pts?.length) {
    g.fillStyle = '#30363d'; g.font = '12px system-ui'; g.textAlign = 'center';
    g.fillText(t ? 'no preview' : '…', W / 2, W / 2 + 4); return;
  }
  const s = W / 256;
  g.lineWidth = 1.3; g.shadowBlur = 4;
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
  stopSeq();
  currentPage = page; selected = null;
  localStorage.setItem('ol.page', page);
  renderChips(); render();
  startBackground();
}

export function render() {
  const info = libInfo(currentPage);
  $('#seqBar').hidden = info.kind !== 'effect';
  if (info.kind === 'effect') renderEffect(info); else renderPatterns(info);
}

function tileBase(t, label, key) {
  const d = document.createElement('div');
  d.className = 'preset' + (playingKey === key ? ' playing' : '');
  const c = document.createElement('canvas');
  drawThumb(c, t);
  d.appendChild(c);
  const l = document.createElement('div'); l.className = 'lbl'; l.textContent = label; d.appendChild(l);
  if (t?.frames > 1) {
    const badge = document.createElement('span');
    badge.className = 'badge anim'; badge.textContent = `${t.frames} frames`;
    d.appendChild(badge);
  }
  return d;
}

function renderPatterns(info) {
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  const n = info.files || 12;
  for (let f = 1; f <= n; f++) {
    const key = `${currentPage}.${f}`;
    const d = tileBase(cache[`pat:${key}`], `#${f}`, key);
    d.title = `${info.label} #${f}`;
    d.addEventListener('click', () => play(currentPage, f));
    grid.appendChild(d);
  }
}

const fmt = (ms) => ms == null ? '?' : (ms / 1000).toFixed(ms % 1000 ? 1 : 0) + 's';

function renderEffect(info) {
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  const seq = loadSeq(currentPage, info.files);
  let dragFrom = null;
  seq.forEach((it, pos) => {
    const meta = stepMeta(currentPage, it.step);
    const t = meta ? cache[`pat:${meta.lib}.${meta.idx}`] : null;
    const key = `${currentPage}.${it.step}`;
    const d = tileBase(t, `#${it.step}`, key);
    d.classList.add('step');
    if (it.skip) d.classList.add('skipped');
    if (selected === it.step) d.classList.add('selected');
    d.title = `Step ${it.step}` + (meta ? ` · pattern ${meta.lib}.${meta.idx} · device time ${fmt(meta.ms)}\nchannels: ${meta.channels.join(' ')}` : '');

    // duration slider
    const row = document.createElement('div'); row.className = 'dur';
    const r = Object.assign(document.createElement('input'), { type: 'range', min: 0.5, max: 30, step: 0.5, value: (it.ms ?? 5000) / 1000 });
    const v = document.createElement('span'); v.textContent = fmt(it.ms ?? null);
    r.addEventListener('click', (e) => e.stopPropagation());
    r.addEventListener('mousedown', (e) => e.stopPropagation());
    r.addEventListener('input', () => { it.ms = Math.round(r.value * 1000); it.edited = true; v.textContent = fmt(it.ms); saveSeq(currentPage, seq); });
    row.append(r, v); d.appendChild(row);

    if (selected === it.step) {
      const sk = Object.assign(document.createElement('button'), { className: 'skipbtn', textContent: it.skip ? 'Include' : 'Skip' });
      sk.addEventListener('click', (e) => { e.stopPropagation(); it.skip = !it.skip; saveSeq(currentPage, seq); render(); });
      d.appendChild(sk);
    }

    // drag and drop to reorder
    d.draggable = true;
    d.addEventListener('dragstart', (e) => { dragFrom = pos; d.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    d.addEventListener('dragend', () => d.classList.remove('dragging'));
    d.addEventListener('dragover', (e) => { e.preventDefault(); d.classList.add('dropover'); });
    d.addEventListener('dragleave', () => d.classList.remove('dropover'));
    d.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragFrom == null || dragFrom === pos) return;
      const [moved] = seq.splice(dragFrom, 1);
      seq.splice(pos, 0, moved);
      saveSeq(currentPage, seq); render();
    });

    d.addEventListener('click', () => { selected = it.step; render(); play(currentPage, it.step); });
    grid.appendChild(d);
  });
  const active = seq.filter((s) => !s.skip);
  const total = active.reduce((a, s) => a + (s.ms ?? 5000), 0);
  $('#seqInfo').textContent = `${active.length} of ${seq.length} steps · loop ${Math.round(total / 1000)}s` + (seqRun ? ` · playing step ${seqRun.step}` : '');
}

async function play(page, n) {
  await ctx.guard(async () => {
    await ctx.laser.playPreset(page, n);
    playingKey = `${page}.${n}`;
    ctx.onPlay();
    render();
  });
}

// ---------- sequence playback (app-driven, so every step can have its own time) ----------
function wait(ms, run) {
  return new Promise((res) => { const t = setTimeout(res, ms); run.cancel = () => { clearTimeout(t); res(); }; });
}
export function stopSeq() { if (seqRun) { seqRun.stopped = true; seqRun.cancel?.(); } seqRun = null; if (ctx) render(); }

async function playSeq() {
  stopSeq();
  const page = currentPage;
  const run = { stopped: false };
  seqRun = run;
  while (!run.stopped) {
    const seq = loadSeq(page, libInfo(page).files).filter((s) => !s.skip);
    if (!seq.length) break;
    for (const it of seq) {
      if (run.stopped || currentPage !== page) { run.stopped = true; break; }
      run.step = it.step;
      await play(page, it.step);
      await wait(it.ms ?? 5000, run);
    }
  }
  if (seqRun === run) seqRun = null;
  render();
}

// ---------- background reading ----------
async function startBackground() {
  const { laser } = ctx;
  if (!laser.connected) return;
  const token = ++bgToken;
  laser.cancelBackground();
  const page = currentPage, info = libInfo(page);
  const alive = () => token === bgToken && page === currentPage && laser.connected;
  try {
    if (info.kind === 'effect') {
      if (!effMeta(page)) {
        ctx.setStatus('Reading steps in background…', 'busy');
        const eff = await laser.readEffect(page);
        ctx.dump.effects[page] = eff;
        cache[`eff:${page}`] = Object.fromEntries(eff.steps.map((s) => [s.step, {
          ms: s.durationMs, lib: s.channels[0], idx: s.channels[1], subSteps: s.subSteps, channels: s.channels,
        }]));
        saveCache();
        if (!alive()) return;
        render();
      }
      const metas = Object.entries(effMeta(page) || {});
      for (let i = 0; i < metas.length && alive(); i++) {
        const m = metas[i][1];
        const k = `pat:${m.lib}.${m.idx}`;
        if (cache[k]) continue;
        ctx.setStatus(`Previews ${i + 1}/${metas.length} (background)`, 'busy');
        const pat = await laser.readPattern(m.lib, m.idx, ctx.PALETTE);
        cache[k] = pat ? toThumb(pat) : { pts: [] };
        saveCache();
        if (alive()) render();
      }
    } else {
      const n = info.files || 12;
      for (let f = 1; f <= n && alive(); f++) {
        const k = `pat:${page}.${f}`;
        if (cache[k]) continue;
        ctx.setStatus(`Previews ${f}/${n} (background)`, 'busy');
        const pat = await laser.readPattern(page, f, ctx.PALETTE);
        cache[k] = pat ? toThumb(pat) : { pts: [] };
        saveCache();
        if (alive()) render();
      }
    }
  } catch (e) {
    if (e.message !== 'cancelled') ctx.log({ dir: 'sys', msg: 'background read: ' + e.message });
  } finally {
    if (token === bgToken) ctx.refreshStatus();
  }
}

export function init(c) {
  ctx = c;
  $('#seqPlay').addEventListener('click', () => playSeq());
  $('#seqStop').addEventListener('click', () => stopSeq());
  $('#seqNext').addEventListener('click', () => seqRun?.cancel?.());
  $('#seqReset').addEventListener('click', () => {
    if (!confirm('Reset order, times and skips to the device defaults?')) return;
    localStorage.removeItem(seqKey(currentPage)); render();
  });
  $('#seqExport').addEventListener('click', () => {
    const info = libInfo(currentPage);
    ctx.download(`${info.label.replace(/\W+/g, '_')}.effect.openlazor.json`, {
      format: 'openlazor-effect-sequence', version: 1, page: currentPage, name: info.label,
      steps: loadSeq(currentPage, info.files).map((s) => ({ ...s, device: stepMeta(currentPage, s.step) || null })),
    });
  });
  $('#btnPreviews').addEventListener('click', () => {
    for (const k of Object.keys(cache)) if (k.startsWith(`pat:${currentPage}.`) || k === `eff:${currentPage}`) delete cache[k];
    saveCache(); render(); startBackground();
  });
  renderChips(); render();
}

export const onConnected = () => { renderChips(); render(); startBackground(); };
export const onLibrariesChanged = () => { renderChips(); render(); startBackground(); };
