// Banks: your own saved steps, kept in the browser (library chips under "My banks").
const KEY = 'ol.banks';
let banks = [];
try { banks = JSON.parse(localStorage.getItem(KEY)) || []; } catch { banks = []; }
const save = () => localStorage.setItem(KEY, JSON.stringify(banks));

export const list = () => banks;
export const get = (id) => banks.find((b) => b.id === id);
export function create(name) { const b = { id: 'bank-' + crypto.randomUUID().slice(0, 8), name, items: [] }; banks.push(b); save(); return b; }
export function addItem(bankId, item) {
  const b = get(bankId); if (!b) return null;
  const copy = { ...JSON.parse(JSON.stringify(item)), id: crypto.randomUUID(), bank: b.id };
  b.items.push(copy); save(); return copy;
}
export function updateItem(item) {
  for (const b of banks) { const i = b.items.findIndex((x) => x.id === item.id); if (i >= 0) { b.items[i] = item; save(); return true; } }
  return false;
}
export function removeItem(item) {
  for (const b of banks) { const i = b.items.findIndex((x) => x.id === item.id); if (i >= 0) { b.items.splice(i, 1); save(); return true; } }
  return false;
}
export function rename(id, name) { const b = get(id); if (b) { b.name = name; save(); } }
export function remove(id) { banks = banks.filter((b) => b.id !== id); save(); }
