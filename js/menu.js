// Small dropdown menu. items: [{label, action, disabled, danger}] or '-' for a separator.
let open = null;
export function closeMenu() { open?.remove(); open = null; }
document.addEventListener('click', (e) => { if (open && !open.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('scroll', closeMenu, true);

export function showMenu(anchor, items) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  for (const it of items) {
    if (it === '-') { m.appendChild(Object.assign(document.createElement('hr'))); continue; }
    if (it.header) { m.appendChild(Object.assign(document.createElement('div'), { className: 'mh', textContent: it.header })); continue; }
    const b = document.createElement('button');
    b.textContent = it.label;
    b.disabled = !!it.disabled;
    if (it.danger) b.className = 'danger';
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.action(); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, r.left)) + 'px';
  m.style.top = (r.bottom + h + 4 > window.innerHeight ? Math.max(4, r.top - h - 4) : r.bottom + 4) + 'px';
  open = m;
  setTimeout(() => { open = m; }, 0);
}
