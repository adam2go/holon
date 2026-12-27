// Shared by all parts of the interface: going places, opening and closing things, toasts, menus
import { tr } from '../i18n.js';
import { $, btn, h, ibtn, reduced, fill } from '../dom.js';
import { icon } from '../icons.js';
import { play } from '../sound.js';
import { P, S } from '../state.js';

export const ui = { stage: null, still: false }; // Filled in when app.js starts
export const act = {}; // Each module registers its actions here, so they need not import each other
export const wide = () => innerWidth > 859;
export const calm = () => ui.still || reduced() || S.world?.ui?.motion === 'calm';

// ---- Toasts
export function toast(text, { go, label = tr('Go and look'), bad = false, secs = 6 } = {}) {
  const t = h('div.toast', { class: bad ? 'bad' : '' }, h('span', null, text));
  if (go) t.append(btn('soft', label, () => (t.remove(), go())));
  t.append(ibtn('x', tr('Close'), () => t.remove()));
  $('#toasts').append(t);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => t.remove(), secs * 1000);
}
export const oops = (e) => toast(e.message || String(e), { bad: true, secs: 9 });
export const run = (f) => async (e) => {
  const b = e?.currentTarget;
  if (b) b.disabled = true;
  try {
    await f(e);
  } catch (x) {
    oops(x);
  } finally {
    if (b) b.disabled = false;
  }
};

// ---- Menus: items holds {icon or c (a colour dot),t,d,on,f}, '-', or a heading string
let menuOff = null;
export function menu(at, items) {
  menuOff?.();
  const m = h('div.menu', { role: 'menu' });
  for (const x of items) {
    if (!x) continue;
    if (x === '-') m.append(h('hr'));
    else if (typeof x === 'string') m.append(h('h5', null, x));
    else
      m.append(
        btn(
          '',
          [
            x.icon && icon(x.icon),
            x.c && h('i.led', { style: { '--c': x.c } }),
            h('span', null, x.t, x.d && h('small', null, x.d)),
            x.on && icon('check', 16),
          ],
          () => (menuOff(), x.f()),
          {
            role: 'menuitem',
          },
        ),
      );
  }
  document.body.append(m);
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at[0], right: at[0], top: at[1], bottom: at[1] };
  const up = r.top > innerHeight - r.bottom;
  m.style.left = Math.max(10, Math.min(innerWidth - m.offsetWidth - 10, r.left)) + 'px';
  m.style.top = Math.max(10, up ? r.top - m.offsetHeight - 8 : Math.min(innerHeight - m.offsetHeight - 10, r.bottom + 8)) + 'px';
  const off = (e) => {
    if (e && m.contains(e.target)) return;
    m.remove();
    removeEventListener('pointerdown', off, true);
    removeEventListener('keydown', key, true);
    menuOff = null;
    if (!e) at.focus?.({ preventScroll: true });
  };
  const key = (e) => {
    const bs = [...m.querySelectorAll('button')];
    const i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') off();
    else if (e.key === 'ArrowDown') bs[(i + 1) % bs.length]?.focus();
    else if (e.key === 'ArrowUp') bs[(i - 1 + bs.length) % bs.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  menuOff = () => off();
  addEventListener('pointerdown', off, true);
  addEventListener('keydown', key, true);
  $('button', m)?.focus({ preventScroll: true });
}

// ---- Panel on the right
let from = null;
export function sheet(kids, { cls = '', at = null, label = tr('Details') } = {}) {
  const s = $('#sheet');
  const was = s.classList.contains('on') && s.dataset.cls === cls;
  const inner = kids instanceof Node && kids.classList.contains('set') ? kids : h('div.in', null, kids);
  fill(
    s,
    ibtn('x', tr('Close'), () => act.shut(), 'shut'),
    inner,
  );
  s.className = cls + (was ? ' on' : '');
  s.dataset.cls = cls;
  s.setAttribute('aria-label', label);
  s.inert = false;
  if (!was) {
    // Grows out of the point you clicked
    const r = s.getBoundingClientRect();
    from = at;
    const [x, y] = at || [innerWidth / 2, innerHeight / 2];
    s.style.setProperty('--dx', x - (r.left + r.width / 2) + 'px');
    s.style.setProperty('--dy', y - (r.top + r.height / 2) + 'px');
    s.style.setProperty('--sc', at ? 0.12 : 0.94);
    void s.offsetWidth;
    s.classList.add('on');
    play('open');
  }
  s.tabIndex = -1;
  s.focus({ preventScroll: true });
  return inner;
}
export function hideSheet() {
  const s = $('#sheet');
  if (!s.classList.contains('on')) return;
  s.classList.remove('on');
  s.inert = true;
  if (!from) s.style.setProperty('--sc', 0.94);
  play('close');
}

// ---- Camera: when a panel covers one side, keep the subject on the other
export function view() {
  const st = ui.stage;
  const p = P();
  if (S.room && !p) S.room = null;
  document.body.dataset.at = S.room ? 'room' : 'desk';
  document.body.dataset.open = !!(S.key || S.dlg);
  let pad = S.room ? { l: 10, r: 10, t: 56, b: wide() ? 74 : 126 } : { l: 0, r: 0, t: 58, b: wide() ? 108 : 172, bar: $('#bar').offsetWidth };
  let key = null;
  if (S.room && S.dlg) {
    key = S.dlg.key;
    pad = { l: 0, r: 0, t: 40, b: Math.min($('#dlg').offsetHeight, innerHeight * 0.6) + 10 };
  } else if (S.room && S.key) {
    const big = $('#sheet').classList.contains('big') || $('#sheet').classList.contains('wide');
    key = big ? null : S.key;
    if (!big) pad = wide() ? { l: 0, r: $('#sheet').offsetWidth + 20, t: 40, b: 20 } : { l: 0, r: 0, t: 56, b: innerHeight * 0.62 };
  }
  st.view(S.room, key && (/^(agent|kid):/.test(key) || st.has(S.room, key)) ? key : null, pad, !!S.dlg);
  st.hover(null);
}
