// Small helpers for building page elements. Text always goes through textContent, never HTML
import { tr } from './i18n.js';
import { icon } from './icons.js';

export const $ = (s, p = document) => p.querySelector(s);
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || (v === false && !k.startsWith('aria-'))) continue;
    if (k === 'class') e.className = [e.className, v].filter(Boolean).join(' ');
    else if (k === 'style') for (const [a, b] of Object.entries(v)) e.style.setProperty(a, b);
    else if (k.startsWith('on')) e[k] = v;
    else if (k.startsWith('aria-')) e.setAttribute(k, String(v));
    else if (k in e && !/^(list|form|type|role|width|height)$/.test(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  add(e, kids);
  return e;
}
// Replace the contents; empty items are skipped
export function fill(e, ...kids) {
  e.replaceChildren();
  add(e, kids);
  return e;
}
function add(e, kids) {
  for (const k of kids) {
    if (k == null || k === false || k === '') continue;
    if (Array.isArray(k)) add(e, k);
    else e.append(k);
  }
}
export const btn = (cls, text, f, props) =>
  h('button' + (cls ? '.' + cls.trim().split(/\s+/).join('.') : ''), { type: 'button', onclick: f, ...props }, text);
// Button with an icon
export const ibtn = (name, label, f, cls = '') => btn('ib ' + cls, icon(name), f, { title: label, 'aria-label': label });
export const lbtn = (name, label, f, cls = '') => btn(cls || 'soft', [icon(name, 16), label], f);
export const clip = (s, n) => ((s = String(s || '')), s.length > n ? s.slice(0, n - 1) + '…' : s);

export function ago(t, now = Date.now() / 1000) {
  const s = now - t;
  return s < 50
    ? tr('just now')
    : s < 3570
      ? tr('{0} min ago', Math.max(1, Math.round(s / 60)))
      : s < 86000
        ? tr('{0} h ago', Math.round(s / 3600))
        : tr('{0} {0|day|days} ago', Math.round(s / 86400));
}
export function clock(t) {
  const d = new Date(t * 1000);
  const p = (x) => String(x).padStart(2, '0');
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  const day =
    days === 0
      ? ''
      : days === 1
        ? tr('yesterday ')
        : days === -1
          ? tr('tomorrow ')
          : days < 0 && days > -7
            ? tr('Sun,Mon,Tue,Wed,Thu,Fri,Sat').split(',')[d.getDay()] + ' '
            : tr('{0}/{1} ', d.getMonth() + 1, d.getDate());
  return day + p(d.getHours()) + ':' + p(d.getMinutes());
}
export const store = (k, v) => {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem('office.' + k) || 'null');
    localStorage.setItem('office.' + k, JSON.stringify(v));
  } catch {
    /* Works without storage too, as in private windows */
  }
  return null;
};
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const copy = (t) => navigator.clipboard?.writeText(t).catch(() => {});
