// The people in a room: where they should be, what they do, how they pass the time, how helpers come and go
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Bits, Bubble, DeskProps } from './bits.js';
import { kidLook, makeDoll } from './figures.js';
import { std } from './kit.js';
import { angle, Mover, SPOT } from './nav.js';

const E = Math.PI / 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (l) => l[(Math.random() * l.length) | 0];
const HOLD = 1.5; // Keep an action at least this long, so nobody changes three times a second
// Work that means leaving the desk. Skipped when it only takes a moment
const AWAY = { draw: ['easel'], board: ['board0', 'board1'], look: ['window0', 'window1'] };
// Ways to rest: [place, action, shortest, longest, weight, bubble shown on arrival]
const FUN = [
  [['coffee'], ['brew'], 9, 14, 3, 'cup'],
  [['sofa0', 'sofa1', 'sofa2', 'sofa3'], ['idle', 'phone', 'book', 'game', 'nap'], 22, 48, 6, ''],
  [['window0', 'window1'], ['gaze'], 14, 26, 2, ''],
  [['plant0', 'plant1'], ['water'], 9, 15, 2, 'leaf'],
  [['rug', 'mat'], ['yoga'], 15, 24, 2, ''],
  [['rug', 'mat'], ['juggle'], 12, 20, 1, 'ball'],
  [['mat', 'sofa3', 'rug'], ['guitar'], 20, 34, 2, 'note'],
  [['easel'], ['paint'], 18, 30, 2, 'brush'],
  [['cabinet'], ['read'], 9, 14, 1, 'book'],
];
const CHAT = ['chat', 'laugh', 'heart', 'bulb', 'cup', 'star', 'game', 'note'];
for (let i = 0; i < 4; i++) SPOT['side' + i] = { x: SPOT['desk' + i].x + 1.7, z: SPOT['desk' + i].z + 0.2, face: -E };

let stoolGeo = null;
const stoolMat = [std('#fdfcf8'), std('#d9a873')];
function stool(parent) {
  stoolGeo ||= [new THREE.CylinderGeometry(0.2, 0.18, 0.07, 28), new THREE.CylinderGeometry(0.12, 0.15, 0.24, 20)];
  const g = new THREE.Group();
  for (const [i, y] of [
    [0, 0.255],
    [1, 0.11],
  ]) {
    const o = new THREE.Mesh(stoolGeo[i], stoolMat[i]);
    o.position.y = y;
    o.castShadow = o.receiveShadow = true;
    g.add(o);
  }
  parent.add(g);
  return g;
}

class Actor {
  constructor(parent, look, color, spot, kid = false) {
    Object.assign(this, makeDoll(look, color), {
      color,
      kid,
      st: '',
      act: 'stand',
      actAt: -9,
      look: 0,
      gaze: 0,
      cheer: 0,
      hi: 0,
      size: 1,
      sizeTo: 1,
      state: '',
      kind: '',
      fun: null,
      carry: '',
      then: null,
    });
    this.base = this.root.scale.x;
    const s = SPOT[spot];
    this.m = new Mover(s.x, s.z, s.face, kid ? 2.5 : 2.7);
    parent.add(this.root);
    this.bubble = new Bubble(parent);
    this.bits = new Bits(parent, color);
    this.props = kid ? null : new DeskProps(parent, color);
  }
  get seated() {
    return !this.m.moving && this.st ? SPOT[this.st].seat || '' : '';
  }
  go(spot) {
    if (spot === this.st) return;
    this.st = spot;
    const s = SPOT[spot];
    this.m.go(s.x, s.z, s.face);
  }
  put(spot) {
    this.st = spot;
    const s = SPOT[spot];
    this.m.put(s.x, s.z, s.face);
  }
  // Change the action, but not too often
  do(name, clock, now = false) {
    if (name === this.act) return;
    if (!now && clock - this.actAt < HOLD) return;
    this.act = name;
    this.actAt = clock;
  }
  gone() {
    this.root.removeFromParent();
    this.bubble.s.removeFromParent();
    this.bits.s.forEach((s) => s.removeFromParent());
    this.props?.dispose();
    this.stool?.removeFromParent();
  }
  // Draw this moment
  draw(clock, dt, env, o = {}) {
    const m = this.m;
    m.step(dt);
    this.size += (this.sizeTo - this.size) * Math.min(1, dt * 7);
    const r = this.root;
    r.position.set(m.x, 0, m.z);
    r.rotation.y = m.face;
    r.scale.setScalar(this.base * Math.max(0.001, this.size));
    this.cheer = Math.max(0, this.cheer - dt);
    const walk = m.moving;
    const act = walk ? 'walk' : this.act;
    const busy = /^(type|read|run|find|web|test|build|git|fetch|pack|draw|write|board)$/.test(act);
    let gaze = null;
    let w = 0;
    if (o.hot || o.near) {
      gaze = env.cam - m.face;
      w = o.near && busy && !o.hot ? 0.45 : 0.95;
    } else if (o.at) {
      gaze = Math.atan2(o.at.x - m.x, o.at.z - m.z) - m.face;
      w = o.keen ?? (busy ? 0.35 : 0.85);
    } else if (env.look && !busy) {
      gaze = Math.atan2(env.look.x - m.x, env.look.z - m.z) - m.face;
      w = 0.5;
    }
    if (gaze != null && Math.abs((gaze = angle(gaze))) > 1.9) w = 0;
    this.look += (w - this.look) * Math.min(1, dt * 7);
    if (gaze != null && w) this.gaze = gaze;
    this.hi = o.hot || o.greet ? this.hi + dt : 0;
    this.pose(act, clock, {
      seat: this.seated,
      dt,
      gaze: this.gaze,
      look: this.look,
      wave: this.hi > 0 && this.hi < 1.5,
      cheer: this.cheer,
      tired: this.tired,
      carry: walk ? this.carry : '',
    });
    const top = this.top * this.base * this.size + (this.seated ? 0.1 : 0);
    const k = this.kid ? 0.72 : 1;
    this.bubble.tick(dt, m.x, top + 0.06, m.z, 0.66 * k);
    this.bits.tick(walk || this.bubble.left > 0 || env.dim ? '' : act, clock, dt, m.x, top - 0.18, m.z, Math.sin(m.face), Math.cos(m.face), k);
  }
}

export class People {
  constructor(room, fly) {
    Object.assign(this, {
      room,
      root: room.root,
      fly,
      figs: new Map(),
      kids: new Map(),
      used: new Map(),
      first: true,
      news: [],
      calm: false,
      awake: true,
    });
  }
  // ---- Taking seats
  free(names, id) {
    return names.filter((n) => !this.used.get(n) || this.used.get(n) === id);
  }
  take(a, spot) {
    if (a.spot && a.spot !== spot && this.used.get(a.spot) === a.id) this.used.delete(a.spot);
    a.spot = spot;
    this.used.set(spot, a.id);
    this.calm || this.first ? a.put(spot) : a.go(spot);
  }

  // ---- Data arrived
  sync(v, quiet) {
    const news = (this.news = []);
    this.awake = v.awake;
    this.calm = v.calm;
    const seats = new Set([...this.figs.values()].map((a) => a.desk));
    const keep = new Set();
    for (const p of v.agents) {
      keep.add(p.id);
      let a = this.figs.get(p.id);
      const face = JSON.stringify([p.look, p.color]);
      if (a && a.faceKey !== face) {
        const { desk, st, m, spot } = a;
        this.drop(a);
        seats.delete(desk);
        a = this.make(p, desk);
        a.st = st;
        a.spot = spot;
        if (spot) this.used.set(spot, a.id);
        a.m = m;
      }
      if (!a) {
        let desk = 0;
        while (seats.has(desk)) desk++;
        if (desk > 3) continue;
        seats.add(desk);
        a = this.make(p, desk);
        if (this.first || quiet || this.calm) a.put('desk' + desk);
        else {
          a.m.put(SPOT.entry.x, SPOT.entry.z, 0);
          a.size = 0.01;
          news.push({ k: 'hello', id: p.id });
        }
      }
      this.tell(a, p, news);
      this.helpers(a, p, quiet);
    }
    for (const a of [...this.figs.values()])
      if (!keep.has(a.id)) {
        this.drop(a);
        this.room.seat(a.desk, null, null);
      }
    this.first = false;
    return news;
  }
  make(p, desk) {
    const a = new Actor(this.root, p.look, p.color, 'desk' + desk);
    Object.assign(a, { id: p.id, desk, faceKey: JSON.stringify([p.look, p.color]), left: 0 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.35, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
    box.position.y = 0.66;
    box.userData.key = 'agent:' + p.id;
    a.root.add(box);
    a.box = box;
    this.room.picks.push(box);
    this.figs.set(p.id, a);
    return a;
  }
  drop(a) {
    a.gone();
    const i = this.room.picks.indexOf(a.box);
    if (i >= 0) this.room.picks.splice(i, 1);
    if (this.used.get(a.spot) === a.id) this.used.delete(a.spot);
    this.figs.delete(a.id);
    for (const [k, c] of this.kids)
      if (c.boss === a.id) {
        this.free1(c);
        c.gone();
        this.kids.delete(k);
      }
  }
  tell(a, p, news) {
    const was = a.state;
    a.state = p.state;
    a.kind = p.kind;
    a.slow = p.slow;
    a.tired = p.fill != null && p.fill < 0.15;
    if (p.bad && p.bad !== a.badAt) {
      if (a.badAt !== undefined) a.err = 2.4;
      a.badAt = p.bad;
    } else a.badAt ??= 0;
    if (was && was !== p.state) {
      a.fun = null;
      if (p.state === 'done') {
        a.cheer = 2.2;
        a.carry = 'pkg';
        news.push({ k: 'done', id: a.id });
      } else a.carry = '';
      if (p.state === 'ask') {
        a.bubble.show('ask', 3.5, '#3a2900', '#ffd15c');
        news.push({ k: 'ask', id: a.id });
      }
      if (p.state === 'work') a.bubble.show(was === 'ask' ? 'check' : 'bulb', 1.8);
      if (p.state === 'limit') a.bubble.show('cup', 3);
    }
    this.room.seat(a.desk, p.color, p.fill);
  }

  // ---- Helpers: the smaller ones an agent called in
  helpers(a, p, quiet) {
    const ids = new Set();
    for (const h of p.helpers || []) {
      const key = a.id + '/' + h.id;
      ids.add(key);
      let c = this.kids.get(key);
      if (!c) {
        if (h.state !== 'run') continue; // Finished long ago, no need to act it out again
        const near = this.free(
          [0, 1, 2].map((i) => `kid${a.desk}${i}`),
          key,
        );
        const spot = near[0] || this.free(['table0', 'table1', 'table2', 'table3', 'walk2', 'walk0'], key)[0];
        if (!spot) continue;
        c = new Actor(this.root, kidLook([...h.id].reduce((n, c) => n + c.charCodeAt(0), 0)), p.color, 'side' + a.desk, true);
        Object.assign(c, { id: key, hid: h.id, boss: a.id, phase: 'come', wait: 0 });
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.45, 0.8), new THREE.MeshBasicMaterial({ visible: false }));
        box.position.y = 0.72;
        box.userData.key = 'kid:' + key;
        c.root.add(box);
        c.box = box;
        this.room.picks.push(box);
        this.kids.set(key, c);
        this.used.set(spot, key);
        c.spot = spot;
        if (SPOT[spot].seat === 'stool') {
          c.stool = stool(this.root);
          c.stool.position.set(SPOT[spot].x, 0, SPOT[spot].z);
          c.stool.scale.setScalar(0.001);
        }
        if (this.first || quiet || this.calm) {
          c.put(spot);
          c.phase = 'work';
        } else {
          c.size = 0.01;
          c.carry = 'card';
          c.wait = 0.7;
          a.bubble.show('team', 2.2);
          this.news.push({ k: 'kid', id: key });
        }
      }
      c.kind = h.kind;
      c.name = h.name;
      if (h.state !== 'run' && /come|work/.test(c.phase)) {
        c.phase = h.state === 'done' ? 'back' : 'sad';
        c.wait = 0.9;
      }
    }
    for (const c of this.kids.values()) if (c.boss === a.id && !ids.has(c.id) && /come|work/.test(c.phase)) c.phase = 'leave';
  }
  free1(c) {
    if (this.used.get(c.spot) === c.id) this.used.delete(c.spot);
    const i = this.room.picks.indexOf(c.box);
    if (i >= 0) this.room.picks.splice(i, 1);
  }
  kid(c, clock, dt, env) {
    const a = this.figs.get(c.boss);
    c.wait -= dt;
    if (c.stool) {
      const s = c.stool.scale.x;
      const want = /come|work|sad/.test(c.phase) || (c.phase === 'back' && c.wait > 0) ? 1 : 0.001;
      c.stool.scale.setScalar(s + (want - s) * Math.min(1, dt * 8));
    }
    if (c.phase === 'come' && c.wait < 0) {
      if (c.st !== c.spot) c.go(c.spot);
      else if (!c.m.moving) c.phase = 'work';
    }
    if (c.phase === 'work') c.do(ACT[c.kind] || 'think', clock);
    if (c.phase === 'back') {
      if (c.wait > 0) c.do('review', clock, true);
      else if (c.st === c.spot) {
        c.carry = 'pkg';
        c.go('side' + (a?.desk ?? 0));
      } else if (!c.m.moving) {
        c.phase = 'give';
        c.wait = 1.5;
        c.carry = '';
        c.do('stand', clock, true);
        c.bubble.show('check', 1.4, '#ffffff', c.color);
        if (a) {
          this.fly(c.color, [c.m.x, 0.95, c.m.z], () => [a.m.x, 1.25, a.m.z]);
          a.bubble.show('heart', 1.8, '#e0567a');
          if (a.state === 'work') a.cheer = Math.max(a.cheer, 0.7);
        }
        this.news.push({ k: 'kid-done', id: c.id });
      }
    }
    if (c.phase === 'sad') {
      c.do('sad', clock, true);
      if (c.wait > 0.8) c.bubble.show('x', 2.2, '#c9281d');
      if (c.wait < -2.2) c.phase = 'leave';
    }
    if (c.phase === 'give' && c.wait < 0) c.phase = 'leave';
    if (c.phase === 'leave') {
      if (c.st !== 'entry') {
        if (this.used.get(c.spot) === c.id) this.used.delete(c.spot);
        c.go('entry');
      } else if (!c.m.moving) {
        c.sizeTo = 0;
        if (c.size < 0.05) {
          this.free1(c);
          c.gone();
          this.kids.delete(c.id);
          return;
        }
      }
    }
    c.draw(clock, dt, env, {
      hot: env.hot === 'kid:' + c.id,
      at: c.phase === 'give' && a ? a.m : env.me && Math.hypot(env.me.x - c.m.x, env.me.z - c.m.z) < 1.7 ? env.me : null,
      greet: c.phase === 'give',
      keen: 0.9,
    });
  }

  // ---- What everyone should be doing right now
  work(a, clock, dt) {
    const k = a.kind || 'think';
    a.err = Math.max(0, (a.err || 0) - dt);
    const kids = [...this.kids.values()].some((c) => c.boss === a.id);
    // Work away from the desk: walk over only after it has gone on for a while, then stay for a bit
    const spots = AWAY[k];
    a.kindAt = a.kindWas === k ? a.kindAt : clock;
    a.kindWas = k;
    const away = a.spot && !a.spot.startsWith('desk');
    if (spots && (away || clock - a.kindAt > (k === 'draw' ? 0.8 : 2.5))) {
      const s = this.free(spots, a.id)[0];
      if (s && !away) this.take(a, s);
      a.stay = clock + 5;
    } else if (!a.spot || (away && !(clock < a.stay))) this.take(a, 'desk' + a.desk);
    if (a.err > 0) return a.do('error', clock, true);
    if (a.slow) return a.do('signal', clock, true);
    const on = !!a.spot && !a.spot.startsWith('desk');
    if (on) a.do(a.spot.startsWith('board') ? 'write' : a.spot === 'easel' ? 'draw' : 'look', clock);
    else a.do(k === 'think' && kids ? 'wait' : ACT[k] || 'think', clock);
  }
  // Resting: pick something, do it for a while, then switch
  rest(a, clock, env) {
    if (!this.awake || this.calm) {
      if (!a.fun) {
        const s = this.free(['sofa' + a.desk], a.id)[0] || 'desk' + a.desk;
        this.take(a, s);
        a.fun = { act: this.awake ? pick(['idle', 'book', 'phone']) : s[0] === 'd' ? 'sleep' : 'nap', until: 1e9 };
      }
      return a.do(a.fun.act, clock);
    }
    if (a.fun && a.fun.act === 'nap' && a.fun.until > 1e8) a.fun = null; // Someone in the room is working again, wake up
    if (!a.fun || clock > a.fun.until) {
      const other = [...this.figs.values()].find((b) => b !== a && b.state === 'rest' && b.fun && !b.fun.pair && !b.m.moving && Math.random() < 0.45);
      const pair =
        other &&
        [
          ['chat0', 'chat1'],
          ['chat2', 'chat3'],
        ].find((q) => this.free(q, a.id).length === 2 && q.every((s) => !this.used.get(s)));
      if (pair && a.fun?.act !== 'chat') {
        const until = clock + rnd(16, 30);
        [a, other].forEach((x, i) => {
          this.take(x, pair[i]);
          x.fun = { act: 'chat', until, pair: true, next: clock + 4 + i * 3.2 };
        });
        return;
      }
      if (env.cat && env.cat.calm && Math.random() < 0.22 && !this.petting) {
        this.take(a, 'desk' + a.desk);
        a.st = 'rug';
        a.m.go(env.cat.x + 0.62, env.cat.z + 0.2, -E - 0.3);
        a.spot = '';
        this.petting = a.id;
        a.fun = { act: 'pet', until: clock + rnd(9, 13), icon: 'heart' };
        return;
      }
      if (this.petting === a.id) this.petting = '';
      const night = env.night > 0.5;
      const all = FUN.map((f) => [f, this.free(f[0], a.id).filter((s) => s !== a.spot)]).filter(
        ([f, s]) => s.length && !(a.fun && f[1].includes(a.fun.act)),
      );
      let n = rnd(
        0,
        all.reduce((x, [f]) => x + f[4], 0),
      );
      const [f, s] = all.find(([f]) => (n -= f[4]) <= 0) || all[0] || [];
      if (!f) return a.do('idle', clock);
      const act = night && f[1].length > 1 ? pick(['nap', 'book', 'nap']) : pick(f[1]);
      const mug = a.fun?.act === 'brew' && f[1].includes('idle');
      this.take(a, pick(s));
      a.carry = mug ? 'mug' : '';
      a.fun = { act: mug ? 'idle' : act, until: clock + rnd(f[2], f[3]) + 3, icon: f[5] };
      return;
    }
    if (a.m.moving) return;
    a.carry = '';
    if (a.act !== a.fun.act) {
      a.do(a.fun.act, clock, true);
      if (a.fun.icon) a.bubble.show(a.fun.icon, 2.2);
    }
    if (a.fun.pair && clock > a.fun.next) {
      a.fun.next = clock + 6.4;
      a.bubble.show(pick(CHAT), 2.4);
    }
    if (a.act === 'paint' && clock > (a.stroke || 0)) {
      a.stroke = clock + 0.7;
      this.room.paint();
    }
  }
  tick(clock, dt, env) {
    const busy = new Set();
    for (const a of this.figs.values()) {
      const s = a.state;
      if (s === 'work') this.work(a, clock, dt);
      else if (s === 'ask' || s === 'done') {
        // Has something for you: goes to the door. Finished: waits by the shelf holding the result
        const all = s === 'ask' ? ['door0', 'door1', 'door2'] : ['rack0', 'rack1', 'rack2'];
        if (!all.includes(a.spot) && !(a.cheer > 0)) this.take(a, this.free(all, a.id)[0] || 'desk' + a.desk);
        if (!a.m.moving) a.carry = '';
        a.do(s === 'ask' ? 'knock' : 'review', clock, true);
      } else if (s === 'rest') this.rest(a, clock, env);
      else {
        if (a.spot !== 'desk' + a.desk) this.take(a, 'desk' + a.desk);
        a.do(s === 'limit' ? 'sleep' : 'sad', clock, true);
      }
      const atDesk = a.st === 'desk' + a.desk && !a.m.moving;
      if (atDesk && s !== 'limit' && s !== 'rest') busy.add(a.desk);
      const me = env.me && Math.hypot(env.me.x - a.m.x, env.me.z - a.m.z) < 1.9;
      const kid = a.act === 'wait' && [...this.kids.values()].find((c) => c.boss === a.id);
      const mate = a.fun?.pair && [...this.figs.values()].find((b) => b !== a && b.fun?.pair && Math.hypot(b.m.x - a.m.x, b.m.z - a.m.z) < 1.5);
      a.draw(clock, dt, env, {
        hot: env.hot === 'agent:' + a.id,
        near: env.near === 'agent:' + a.id,
        greet: me && s !== 'work',
        at: me ? env.me : kid ? kid.m : mate ? mate.m : null,
        keen: kid || mate ? 0.9 : undefined,
      });
      a.props.tick(atDesk && s === 'work' && !a.cheer ? a.act : '', clock, dt, SPOT['desk' + a.desk].x, SPOT['desk' + a.desk].z);
    }
    for (const c of [...this.kids.values()]) this.kid(c, clock, dt, env);
    this.room.tick(clock, dt, busy);
    const n = this.news;
    this.news = [];
    return n;
  }
}
// Kind of work from the server → name of the action
const ACT = {
  type: 'type',
  read: 'read',
  find: 'find',
  web: 'web',
  run: 'run',
  test: 'test',
  build: 'build',
  fetch: 'fetch',
  git: 'git',
  draw: 'draw',
  board: 'type',
  look: 'look',
  pack: 'pack',
  say: 'say',
  think: 'think',
  wait: 'wait',
};
