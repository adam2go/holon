// The office page: connects to the local server, feeds the world to the stage and the interface, handles mouse and keyboard
import { tr } from './i18n.js';
import { $, btn, clip, h, store, fill } from './dom.js';
import { asked, listen, picture, post } from './net.js';
import { createStage } from './scene/stage.js';
import { music, play, ready, setSound, wake } from './sound.js';
import { A, labelOf, P, PER, S, scene, waits } from './state.js';
import * as bar from './ui/bar.js';
import { act, calm, hideSheet, menu, oops, sheet, toast, ui, view } from './ui/core.js';
import * as dlg from './ui/dialogue.js';
import * as host from './ui/host.js';
import * as hud from './ui/hud.js';
import * as palette from './ui/palette.js';
import * as set from './ui/settings.js';
import * as sheets from './ui/sheets.js';
import * as hi from './ui/welcome.js';

document.title = tr('Office');
for (const [k, t] of Object.entries({ view: tr('Office'), dlg: tr('Conversation'), sheet: tr('Details') })) $('#' + k).setAttribute('aria-label', t);
const canvas = $('#view');
const Q = new URLSearchParams(location.search);
ui.still = Q.has('still');
ui.quiet = true;
ui.play = play;
ui.pictures = {};
document.body.classList.toggle('still', ui.still);

let stage;
try {
  stage = ui.stage = createStage(canvas, (e) => {
    if (e.k === 'hop') return play('hop', e.n);
    if (S.reel) return;
    const here = !S.room || S.room === e.room;
    if (e.k === 'letter') play('knock');
    if (e.k === 'parcel' && here) play('drop');
    if (e.k === 'done') play('done');
    if (e.k === 'ask') play('knock');
    if (e.k === 'hello' && here) play('hello');
    if (e.k === 'kid' && here) play('pop');
    if (e.k === 'kid-done' && here) play('give');
  });
} catch (e) {
  $('#cover').className = 'full';
  $('#cover').append(
    h(
      'div.hello',
      null,
      h('h2', null, tr('This browser did not open the 3D view')),
      h('p', null, tr('The office needs WebGL. Turn on hardware acceleration in your browser settings, or try another browser.')),
      h('p.dim', null, e.message),
    ),
  );
  throw e;
}

// ---- Where to go, what to open
act.page = (id) => {
  const i = S.world.projects.findIndex((p) => p.id === id);
  if (i < 0 || Math.floor(i / PER) === S.page) return;
  S.page = Math.floor(i / PER);
  ui.quiet = true;
  sync();
};
act.go = (id) => {
  dlg.hang();
  hideSheet();
  S.key = null;
  if (id) act.page(id);
  const was = S.room;
  S.room = id || null;
  store('room', S.room);
  view();
  act.paint();
  if (was !== S.room) {
    play(id ? 'open' : 'close');
    stage.host(id ? { k: 'in', room: id, follow: true } : { k: 'desk' });
    if (id) hud.entered();
    host.leaveTour();
    host.shush();
    if (id && !S.reel) setTimeout(() => S.room === id && !S.key && !S.dlg && !hi.showing() && host.greet(), calm() ? 0 : 1300);
  }
};
act.goto = (id, key, more) => {
  if (S.room !== id) act.go(id);
  act.open(key, more);
};
act.reach = (key) => {
  if (S.room && !/^(host|cat|player)$/.test(key)) stage.approach(key);
  act.open(key);
};
act.shut = () => {
  const had = S.key || S.dlg;
  dlg.hang();
  hideSheet();
  set.closed();
  S.key = null;
  if (had) {
    view();
    canvas.focus({ preventScroll: true });
    if (S.room) stage.host({ k: 'in', room: S.room, follow: true });
  }
  return !!had;
};
const SHEET = {
  board: sheets.board,
  door: (at) => sheets.door(at, false),
  tray: (at) => sheets.door(at, true),
  rack: (at) => sheets.rack(at),
  table: sheets.table,
  rules: sheets.rules,
  cabinet: sheets.cabinet,
  coffee: sheets.hours,
  easel: sheets.easel,
};
// Panels grow out of the button you clicked
const from = (q) => {
  const r = q && $(q)?.getBoundingClientRect();
  return r?.width ? [r.left + r.width / 2, r.top + r.height / 2] : null;
};
act.open = (key, more) => {
  if (!key) return;
  host.shush();
  if (key === 'me') return act.settings('me');
  if (key === 'player') return act.set({ music: !S.world.ui.music });
  if (key === 'cat') {
    stage.pet();
    return play('purr');
  }
  if (key === 'host') return host.greet();
  if (key.startsWith('agent:')) {
    hideSheet();
    set.closed();
    S.key = null;
    dlg.talkTo(key.slice(6), more);
    return stage.host({ k: 'in', room: S.room, by: key.slice(6) });
  }
  const at =
    S.room && !/tray|coffee/.test(key) && (key.startsWith('kid:') || stage.has(S.room, key))
      ? stage.spot(S.room, key)
      : from(key === 'tray' ? '#sum .hot' : key === 'coffee' ? '#fuel' : '');
  if (!S.room && !/tray|coffee/.test(key)) return; // Things in a room: go into the room first
  dlg.hang();
  set.closed();
  S.key = key;
  if (key.startsWith('kid:')) sheets.kid(at, key.slice(4));
  else if (key.startsWith('seat:')) sheets.seat(at, typeof more === 'string' ? more : '');
  else SHEET[key]?.(at, more);
  view();
  if (key === 'door' && S.room) stage.host({ k: 'in', room: S.room, by: 'door' });
};
act.settings = (tab) => {
  dlg.hang();
  host.shush();
  palette.close();
  S.key = 'settings';
  set.open(tab).then(view);
};
act.dress = (id) => {
  const p = P();
  const a = A(id, p);
  dlg.hang();
  S.key = 'agent:' + id;
  set.dress(p, a);
  view();
};
act.palette = () => S.world && (host.shush(), palette.open());
act.tour = host.startTour;
act.reel = host.startReel;
act.shush = host.shush;
act.welcome = hi.welcome;
act.paint = () => (hud.paint(), bar.paint());
act.aim = bar.aim;
act.recentre = () => (stage.release(), host.greet());
act.editor = (p) => post('open', { project: p.id }).catch(oops);
act.said = () => {
  stage.you.say = 1.6;
};
act.set = async (x) => {
  Object.assign(S.world.ui, x);
  tune();
  hud.foot();
  await set.patch({ ui: x }).catch(oops);
};
// Light: follows the time of day, or stays fixed. During a rewind it uses the time being shown
let reelHour = null;
act.hour = (d) => {
  reelHour = d ? d.getHours() + d.getMinutes() / 60 : null;
  light();
};
function light() {
  const l = S.world?.ui?.light;
  const d = new Date();
  stage.hour(Q.has('h') ? +Q.get('h') : (reelHour ?? (l === 'day' ? 12 : l === 'night' ? 22 : d.getHours() + d.getMinutes() / 60)));
}
function tune() {
  const u = S.world.ui;
  setSound(u.sound);
  music(u.music && ready());
  stage.record(u.music);
  light();
}

// ---- Data arrived
const before = new Map();
function notice() {
  // Someone's state changed: tell the human when it matters
  for (const p of S.world.projects)
    for (const a of p.agents) {
      const k = p.id + '|' + a.id;
      const was = before.get(k);
      before.set(k, a.state);
      if (!was || was === a.state || S.reel || (S.room === p.id && S.dlg?.id === a.id && !document.hidden)) continue;
      const t =
        {
          ask: tr('{0} is asking you: {1}', a.name, clip(a.ask?.q || tr('something'), 40)),
          done: tr('{0} is done: {1}', a.name, clip(a.title, 34)),
          limit: tr('{0} has used up its quota and is taking a break.', a.name),
        }[a.state] || (a.state === 'stopped' && a.job?.error ? tr('{0} stopped: {1}', a.name, clip(a.job.error, 50)) : '');
      if (!t) continue;
      const go = () => act.goto(p.id, 'agent:' + a.id);
      toast(S.world.projects.length > 1 ? `${p.name} · ${t}` : t, { go, bad: a.state === 'stopped', secs: a.state === 'ask' ? 14 : 7 });
      if (document.hidden && S.world.ui.notify && window.Notification?.permission === 'granted') {
        const n = new Notification(p.name, { body: t, tag: k });
        n.onclick = () => (window.focus(), go(), n.close());
      }
    }
}
function sync() {
  stage.sync(scene(), { quiet: ui.quiet, me: S.world.ui.me, still: calm() });
  ui.quiet = false;
}
act.apply = () => {
  if (S.room && !P()) act.go(null);
  sync();
  act.paint();
  hud.chatter();
  if (!S.reel) dlg.onState();
};
let first = true;
function boot() {
  first = false;
  tune();
  view();
  set.load().catch(() => {});
  if (asked.embed && parent !== window) parent.postMessage({ type: 'ready' }, '*');
  if (!S.world.ui.onboarded && !asked.embed) return hi.welcome();
  const to = asked.project || (asked.embed && store('room'));
  if (to && S.world.projects.some((p) => p.id === to)) {
    act.go(to);
    if (asked.text) take(asked.text);
  } else {
    if (asked.project) stranger(asked.project);
    stage.host({ k: 'desk' });
    host.greet(11000);
  }
}
// The editor has a folder open that the office does not know yet
function stranger(path) {
  toast(tr('This folder is not in the office yet.'), {
    label: tr('Add it'),
    go: () =>
      post('projects', { path })
        .then(() => act.go(path))
        .catch(oops),
    secs: 14,
  });
}
// Text was selected in the editor: who should get it
function take(text) {
  const p = P();
  if (!p) return;
  const all = p.agents.filter((a) => a.state !== 'limit');
  menu(
    [innerWidth / 2 - 150, innerHeight / 2 - 60],
    [
      tr('Who gets the selected text?'),
      ...all.map((a) => ({ icon: 'user', t: a.name, f: () => dlg.talkTo(a.id, { text }) })),
      { icon: 'plus', t: tr('Bring in someone new'), f: () => act.open('seat:0', text) },
    ],
  );
}
const jobs = new Map();
listen((k, d) => {
  if (k === 'locked') return locked(d);
  if (k === 'off') {
    S.offline = true;
    return S.world && hud.paint();
  }
  S.offline = false;
  if (k === 'state') {
    S.live = d;
    if (S.reel) return;
    S.world = d;
    if (first) {
      sync();
      notice();
      act.paint();
      hud.chatter();
      return boot();
    }
    notice();
    tune();
    act.apply();
  } else if (k === 'job') {
    jobs.set(d.id, d.project);
    dlg.onJob(d);
  } else if (k === 'ev') {
    if (d.k === 'tool_end' && d.a.image) hangUp(jobs.get(d.job), d.a.image);
    dlg.onEvent(d);
  } else if (k === 'agents') {
    set.agentsChanged();
    hi.refresh();
  }
});
// New pictures hang on the easel
async function hangUp(project, path) {
  if (!project) return;
  try {
    const url = await picture('image', { path });
    const img = new Image();
    img.onload = () => {
      stage.hang(project, img);
      ui.pictures[project] = { url };
      hud.paint();
    };
    img.src = url;
  } catch {
    /* The picture could not be read, never mind */
  }
}
function locked(why) {
  $('#cover').className = 'full';
  fill(
    $('#cover'),
    h(
      'div.hello',
      null,
      h('h2', null, tr('The door is locked')),
      h('p', null, why),
      h(
        'p.dim',
        null,
        tr(
          'To keep it private, only a page opened from your terminal gets in. Run "holon office" once in a terminal: it opens by itself, and this browser is remembered from then on.',
        ),
      ),
      h(
        'div.foot',
        null,
        btn('main', tr('I have opened it, try again'), () => location.reload()),
      ),
    ),
  );
}

// ---- Mouse
let down = null;
let over = null;
let moved = null;
canvas.addEventListener('pointerdown', (e) => {
  wake();
  if (S.world) tune();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(e.pointerId);
  down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, drag: false };
});
canvas.addEventListener('pointermove', (e) => {
  moved = e;
  stage.pointer(e.clientX, e.clientY, e.pointerType === 'mouse');
  if (!down) return;
  if (!down.drag && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.drag = true;
  if (down.drag) stage.turn(e.clientX - down.lx, e.clientY - down.ly);
  down.lx = e.clientX;
  down.ly = e.clientY;
});
canvas.addEventListener('pointerup', (e) => {
  const d = down;
  down = null;
  stage.release();
  if (!d || d.drag || !S.world) return;
  const x = stage.hit(e.clientX, e.clientY);
  if (!S.room) {
    if (x?.key && x.room) act.goto(x.room, x.key);
    else if (x?.room) act.go(x.room);
    else if (x) act.open(x.key);
    else if (!act.shut()) host.shush();
    return;
  }
  const k = x?.key;
  if (S.key || S.dlg) {
    if (!k || k.startsWith('seat:')) return act.shut();
  }
  if (!k || k.startsWith('seat:')) {
    if (k && !usedSeat(+k.slice(5))) return act.open(k);
    host.shush();
    return stage.walk(e.clientX, e.clientY);
  }
  act.reach(k);
});
canvas.addEventListener('pointercancel', () => {
  down = null;
  stage.release();
});
canvas.addEventListener('pointerleave', () => {
  stage.pointer(0, 0, false);
  stage.hot((over = null));
  stage.hover(null);
});
const usedSeat = (i) => [...(stage.debug(S.room)?.figs.values() || [])].some((a) => a.desk === i);
function hover() {
  if (!moved || down?.drag) return;
  const e = moved;
  moved = null;
  if (e.target !== canvas) return;
  const x = S.world && stage.hit(e.clientX, e.clientY);
  let k = x?.key || null;
  if (k?.startsWith('seat:') && usedSeat(+k.slice(5))) k = null;
  if (!S.room) stage.hover(x?.room || null);
  if (k !== over) stage.hot((over = k));
  hud.pointAt(k, x?.room);
  canvas.style.cursor = k || (x?.room && !S.room) ? 'pointer' : '';
}
// Wheel: forward moves into a room, back returns to the desk
let roll = 0;
let rest = 0;
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const t = performance.now();
    if (t < rest || !S.world) return;
    if (t - rest > 1200 && Math.sign(roll) !== Math.sign(e.deltaY)) roll = 0;
    roll += e.deltaY * (e.ctrlKey ? 6 : 1);
    if (roll < -150 && !S.room) {
      const x = stage.hit(e.clientX, e.clientY);
      if (x?.room) {
        act.go(x.room);
        rest = t + 900;
      }
      roll = 0;
    }
    if (roll > 150 && S.room) {
      if (!act.shut()) act.go(null);
      rest = t + 900;
      roll = 0;
    }
  },
  { passive: false },
);
// Dropping a picture on someone opens a conversation with it attached
canvas.addEventListener('dragover', (e) => {
  if (!S.room) return;
  e.preventDefault();
  const k = stage.hit(e.clientX, e.clientY)?.key;
  stage.hot(k?.startsWith('agent:') ? k : null);
});
canvas.addEventListener('drop', async (e) => {
  e.preventDefault();
  const k = S.room && stage.hit(e.clientX, e.clientY)?.key;
  const fs = [...e.dataTransfer.files];
  if (!k?.startsWith('agent:') || !fs.length) return;
  act.reach(k);
  dlg.dropImages(fs);
});
// The goal card at the bottom: click to see the board, drag onto someone to hand it over
const line = $('#line');
line.addEventListener('pointerdown', (e) => {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let g = null;
  let to = null;
  line.setPointerCapture(e.pointerId);
  const move = (m) => {
    if (!g && Math.hypot(m.clientX - x0, m.clientY - y0) > 8) document.body.append((g = h('div.ghost', null, clip(P().line.t, 30))));
    if (!g) return;
    g.style.transform = `translate(${m.clientX - 30}px,${m.clientY - 24}px) rotate(-3deg)`;
    const k = stage.hit(m.clientX, m.clientY)?.key;
    to = k?.startsWith('agent:') ? k.slice(6) : null;
    stage.hot(to ? k : null);
    hud.aim(to);
  };
  const up = () => {
    line.removeEventListener('pointermove', move);
    line.removeEventListener('pointerup', up);
    line.removeEventListener('pointercancel', up);
    hud.aim(null);
    stage.hot(null);
    if (!g) return;
    g.remove();
    line.dataset.drag = '1';
    setTimeout(() => delete line.dataset.drag, 50);
    if (to) {
      const p = P();
      const c = p.holon && p.cards.find((x) => x.t === p.line.t);
      sheets.hand(A(to), c ? dlg.goalText(c) : tr('Please carry on with this: {0}', p.line.t));
      play('give');
    }
  };
  line.addEventListener('pointermove', move);
  line.addEventListener('pointerup', up);
  line.addEventListener('pointercancel', up);
});
line.addEventListener('click', () => !line.dataset.drag && act.open('board'));

// ---- Keyboard. Uses the physical key, so walking works with an input method switched on
const MOVE = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };
const typing = (e) => e.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
addEventListener('keydown', (e) => {
  wake();
  if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
    e.preventDefault();
    return palette.shown() ? palette.close() : act.palette();
  }
  if (e.key === 'Escape') {
    if (e.isComposing || hi.showing()) return;
    if (palette.close()) return;
    if (S.reel) return host.endReel();
    if (host.tour) return (host.leaveTour(), act.go(null));
    if (act.shut()) return;
    if ($('#talk').classList.contains('on')) return host.shush();
    return S.room && act.go(null);
  }
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || !S.world || $('#cover').firstChild) return;
  const free = S.room && !S.key && !S.dlg && !host.tour;
  if (free && MOVE[e.code]) {
    e.preventDefault();
    host.shush();
    return stage.you.keys.add(MOVE[e.code]);
  }
  if (e.repeat) return;
  if (free && e.code === 'KeyE' && hud.nearest()) {
    e.preventDefault();
    return act.reach(hud.nearest());
  }
  if (/^Digit[1-9]$/.test(e.code) && !S.dlg) {
    const p = S.world.projects[+e.code.slice(5) - 1];
    if (p && p.id !== S.room) act.go(p.id);
    return;
  }
  if (e.key === '/' || e.code === 'Slash') {
    if (S.key || S.dlg || S.reel) return;
    e.preventDefault();
    return bar.focus();
  }
  if (e.code === 'Comma') return act.settings();
  if (e.code === 'Space' && (e.target === canvas || e.target === document.body)) {
    e.preventDefault();
    return act.recentre();
  }
  if (free && e.code === 'KeyB') return act.open('board');
  if (!S.room && /^Arrow(Left|Right)$/.test(e.code) && hud.pages() > 1) {
    S.page = (S.page + (e.code === 'ArrowRight' ? 1 : -1) + hud.pages()) % hud.pages();
    ui.quiet = true;
    act.apply();
  }
});
addEventListener('keyup', (e) => MOVE[e.code] && stage.you.keys.delete(MOVE[e.code]));
addEventListener('blur', () => stage.you.keys.clear());
addEventListener('resize', () => {
  stage.resize(innerWidth, innerHeight);
  if (S.world) (view(), bar.paint());
});
// The editor extension embeds the office in a panel and passes messages in
addEventListener('message', (e) => {
  if (!/^vscode-(webview|file):\/\//.test(e.origin) || e.source !== parent || !e.data || !S.world) return;
  const { type, project, text } = e.data;
  if (type !== 'office' || typeof project !== 'string') return;
  if (project && !S.world.projects.some((p) => p.id === project)) return stranger(project);
  if (project && S.room !== project) act.go(project);
  if (typeof text === 'string' && text) take(text.slice(0, 20000));
});

// Inside an editor panel, links outside have to be opened by the editor
if (asked.embed && parent !== window)
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="http"]');
    if (!a) return;
    e.preventDefault();
    parent.postMessage({ type: 'link', url: a.href }, '*');
  });

// ---- Main loop
canvas.tabIndex = 0;
stage.resize(innerWidth, innerHeight);
let clock = 3;
let last = 0;
let slow = 0;
let stepAt = 0;
let skip = false;
function frame(ms) {
  requestAnimationFrame(frame);
  if (!S.world) return;
  // Draw every other frame when nobody is touching it, to save power
  const lazy = !stage.busy && !S.reel && performance.now() - (moved?.timeStamp || 0) > 4000;
  skip = lazy && !skip;
  if (skip) return;
  const dt = Math.min(0.1, (ms - last) / 1000 || 0.016);
  last = ms;
  clock += dt;
  if (!lazy && !document.hidden) {
    slow = dt > 0.026 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 50) {
      slow = 0;
      stage.slower();
    }
  }
  hover();
  if (S.reel) host.reelTick(dt);
  host.tick(ms);
  stage.render(clock, dt);
  hud.float(ms);
  const y = stage.you;
  if (S.room && (y.keys.size || y.m.moving) && clock > stepAt) {
    stepAt = clock + 0.3;
    play('step');
  }
}
requestAnimationFrame(frame);
setInterval(() => S.world && !S.reel && !document.hidden && (light(), hud.paint()), 30000);
window.office = { S, act, stage, labelOf, waits, sheet }; // For debugging and tests
