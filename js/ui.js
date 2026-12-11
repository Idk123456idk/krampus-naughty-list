// DOM helpers: log, labels, HUD, fades.
import * as THREE from 'three';

export const $ = (id) => document.getElementById(id);
export function log(text, cls = '') {
  const d = document.createElement('div'); d.textContent = text; if (cls) d.className = cls;
  const l = $('log'); l.appendChild(d); while (l.children.length > 6) l.removeChild(l.firstChild);
  setTimeout(() => d.remove(), 7200);
}
export function clearLog() { $('log').innerHTML = ''; }
export function fade(on) { $('fade').classList.toggle('on', on); return new Promise(r => setTimeout(r, 550)); }
export function screen(html) { const s = $('screen'); s.innerHTML = html || ''; return s; }
export function hud(show) { $('hud').classList.toggle('hidden', !show); }
export function setHud(id, text) { const e = $(id); if (e && e.textContent !== text) e.textContent = text; }
export function tip(text, x, y) { const t = $('cursor-tip'); t.textContent = text || ''; t.style.left = x + 'px'; t.style.top = y + 'px'; }

export class Labels {
  constructor() { this.root = $('labels'); this.items = new Map(); }
  set(key, text, cls, worldPos, camera) {
    let el = this.items.get(key);
    if (!el) { el = document.createElement('div'); el.className = 'label'; this.root.appendChild(el); this.items.set(key, el); }
    el.className = 'label ' + (cls || ''); if (el.textContent !== text) el.textContent = text;
    const v = worldPos.clone().project(camera);
    const vis = v.z < 1 && v.z > -1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
    el.style.display = vis && text ? 'block' : 'none';
    el.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; el.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
  }
  remove(key) { const el = this.items.get(key); if (el) { el.remove(); this.items.delete(key); } }
  clear() { for (const el of this.items.values()) el.remove(); this.items.clear(); }
}

// Show an error on screen instead of failing silently (tap/click to dismiss).
export function showError(err, note = '') {
  let box = $('errbox');
  if (!box) { box = document.createElement('div'); box.id = 'errbox'; box.onclick = () => box.remove(); document.body.appendChild(box); }
  const msg = (err && (err.message || err.reason?.message || String(err))) || 'Unknown error';
  box.textContent = `${note ? note + ' ' : ''}Error: ${msg}  (tap to close)`;
}

export function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// A message over everything about the graphics (lost or blocked). Pass nothing to take it away.
export function gfxNotice(html) {
  let box = $('gfx');
  if (!html) { box?.remove(); return null; }
  if (!box) { box = document.createElement('div'); box.id = 'gfx'; document.body.appendChild(box); }
  box.innerHTML = `<div class="panel">${html}</div>`;
  return box;
}
