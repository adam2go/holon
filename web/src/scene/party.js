// The three who belong to no room: you, the host and the cat
import * as THREE from 'three';
import { Bits, Bubble } from './bits.js';
import { makeDoll } from './figures.js';
import { fuse, std } from './kit.js';
import { angle, BOUNDS, free, Mover, SPOT } from './nav.js';

const E = Math.PI / 2;

// The cat: orange, our own drawing
export function makeCat() {
  const root = new THREE.Group();
  const fur = std('#e9a04e', { roughness: 0.9, clearcoat: 0 });
  const dark = std('#c97b2c', { roughness: 0.9, clearcoat: 0 });
  const cream = std('#fdf1dd', { roughness: 0.9, clearcoat: 0 });
  const ink = std('#1d1a1a', { roughness: 0.2, clearcoat: 1 });
  const grp = (p, x, y, z) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    p.add(g);
    return g;
  };
  const add = (p, geo, m, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    p.add(o);
    return o;
  };
  const body = grp(root, 0, 0.24, 0);
  add(body, new THREE.CapsuleGeometry(0.135, 0.26, 10, 24), fur).rotation.x = E;
  add(body, new THREE.SphereGeometry(0.1, 20, 16), cream, 0, -0.05, 0.16).scale.set(1, 0.9, 1.1);
  for (const z of [-0.12, -0.02, 0.08]) {
    const s = add(body, new THREE.TorusGeometry(0.13, 0.014, 8, 24, Math.PI), dark, 0, 0.008, z);
    s.scale.set(1.02, 1.02, 1.6);
  }
  const legs = [
    [-0.075, 0.15],
    [0.075, 0.15],
    [-0.075, -0.16],
    [0.075, -0.16],
  ].map(([x, z], i) => {
    const g = grp(root, x, 0.17, z);
    add(g, new THREE.CapsuleGeometry(0.036, 0.1, 6, 14), fur, 0, -0.06, 0);
    add(g, new THREE.SphereGeometry(0.042, 14, 10), cream, 0, -0.13, 0.015).scale.set(1, 0.7, 1.2);
    return g;
  });
  const head = grp(body, 0, 0.13, 0.27);
  add(head, new THREE.SphereGeometry(0.155, 32, 24), fur).scale.set(1.08, 0.94, 0.96);
  add(head, new THREE.SphereGeometry(0.07, 20, 16), cream, 0, -0.045, 0.115).scale.set(1.2, 0.75, 0.7);
  add(head, new THREE.SphereGeometry(0.016, 12, 10), std('#e07b6c'), 0, -0.02, 0.163);
  for (const x of [-1, 1]) {
    const e = add(head, new THREE.ConeGeometry(0.062, 0.12, 4), fur, x * 0.1, 0.15, 0);
    e.rotation.set(0, E / 2, -x * 0.22);
    add(head, new THREE.CapsuleGeometry(0.006, 0.05, 4, 6), dark, x * 0.035, 0.125, 0.085).rotation.x = -0.9;
  }
  const eyes = [-0.06, 0.06].map((x) => {
    const e = add(head, new THREE.SphereGeometry(0.02, 14, 10), ink, x, 0.022, 0.135);
    e.scale.set(0.9, 1.3, 0.6);
    return e;
  });
  const tail = [];
  let p = grp(body, 0, 0.05, -0.25);
  for (let i = 0; i < 5; i++) {
    tail.push(p);
    add(p, new THREE.CapsuleGeometry(0.03 - i * 0.002, 0.07, 6, 12), i > 3 ? cream : fur, 0, 0, -0.045).rotation.x = E;
    p = grp(p, 0, 0, -0.085);
  }
  const joints = new Set([body, head, ...legs, ...tail]);
  for (const j of joints) fuse(j, joints, new Set(eyes));
  const m = (q, a, v, k) => (q.rotation[a] += (v - q.rotation[a]) * k);
  return {
    root,
    pose(name, t, dt) {
      const k = 1 - Math.exp(-dt * 12);
      const s = Math.sin;
      const o = {
        y: 0.24,
        pitch: 0,
        legs: [0, 0, 0, 0],
        short: [1, 1, 1, 1],
        hd: [0, s(t * 0.6) * 0.3, 0],
        tail: 0.5,
        wag: s(t * 1.6) * 0.18,
        shut: false,
        roll: 0,
      };
      if (name === 'walk') {
        const w = t * 11;
        Object.assign(o, {
          y: 0.24 + Math.abs(s(w)) * 0.012,
          legs: [s(w) * 0.6, -s(w) * 0.6, -s(w) * 0.6, s(w) * 0.6],
          hd: [0, 0, 0],
          tail: 0.85,
          wag: s(t * 5) * 0.12,
        });
      }
      if (name === 'sit' || name === 'lick')
        Object.assign(o, {
          y: 0.22,
          pitch: -0.72,
          legs: [0.1, 0.1, -1.4, -1.4],
          short: [1.15, 1.15, 0.8, 0.8],
          hd: [0.7, s(t * 0.7) * 0.5, 0],
          tail: 0.1,
          wag: s(t * 1.2) * 0.3,
        });
      if (name === 'lick') Object.assign(o, { hd: [1.15 + s(t * 7) * 0.12, 0.3, 0.2], legs: [-1.1, 0.1, -1.4, -1.4], shut: true });
      if (name === 'sleep')
        Object.assign(o, {
          y: 0.125,
          legs: [-1.5, -1.5, 1.5, 1.5],
          short: [0.5, 0.5, 0.5, 0.5],
          hd: [0.5, 1.1, 0.3],
          tail: 0,
          wag: 0.62,
          shut: true,
        });
      if (name === 'purr')
        Object.assign(o, {
          y: 0.13,
          roll: 0.9 + s(t * 2) * 0.1,
          legs: [-0.9 + s(t * 6) * 0.2, -0.9 - s(t * 6) * 0.2, 0.9, 0.9],
          hd: [-0.2, 0.2, 0.3],
          tail: 0.2,
          wag: s(t * 3) * 0.4,
          shut: true,
        });
      if (name === 'stretch') Object.assign(o, { pitch: 0.42, y: 0.2, legs: [-1, -1, 0, 0], hd: [-0.5, 0, 0], tail: 1.1, shut: true });
      body.position.y += (o.y - body.position.y) * k;
      m(body, 'x', o.pitch, k);
      m(body, 'z', o.roll, k);
      legs.forEach((l, i) => {
        m(l, 'x', o.legs[i], k);
        l.scale.y += (o.short[i] - l.scale.y) * k;
      });
      m(head, 'x', o.hd[0], k);
      m(head, 'y', o.hd[1], k);
      m(head, 'z', o.hd[2], k);
      tail.forEach((q, i) => {
        m(q, 'x', i ? o.tail * 0.42 : o.tail, k);
        m(q, 'y', o.wag * (i ? 1.1 : 1), k);
      });
      body.scale.y = 1 + s(t * 2.2) * (name === 'sleep' ? 0.035 : 0.012);
      const b = o.shut ? 0.12 : t % 4.3 < 0.12 ? 0.1 : 1;
      for (const e of eyes) e.scale.y = 1.3 * b;
    },
  };
}

export class Cat {
  constructor(scene) {
    Object.assign(this, {
      scene,
      cat: makeCat(),
      m: new Mover(0, 0, 0, 1.7),
      act: 'sleep',
      until: 0,
      room: null,
      love: 0,
      table: new THREE.Vector3(),
      big: 4,
      hop: 1,
    });
    this.root = this.cat.root;
    scene.add(this.root);
    this.bubble = new Bubble(scene);
    this.box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.9), new THREE.MeshBasicMaterial({ visible: false }));
    this.box.position.y = 0.3;
    this.box.userData.key = 'cat';
    this.root.add(this.box);
  }
  get x() {
    return this.m.x;
  }
  get z() {
    return this.m.z;
  }
  get calm() {
    return !!this.room && !this.m.moving && /sit|lick|sleep|purr/.test(this.act);
  }
  enter(root) {
    if (this.room === root) return;
    this.room = root;
    (root || this.scene).add(this.root);
    (root || this.scene).add(this.bubble.s);
    if (root) {
      this.m.put(SPOT.entry.x - 0.4, SPOT.entry.z + 0.3, 0);
      this.m.go(2.7, 2.4);
      this.act = 'walk';
      this.until = 0;
    }
  }
  pet() {
    this.love = 3.4;
    this.m.path = [];
    this.bubble.show('heart', 2.8, '#e0567a');
  }
  tick(clock, dt, quiet) {
    const { m } = this;
    this.love = Math.max(0, this.love - dt);
    if (!this.room) {
      // On the desk it sleeps curled up to one side
      this.root.position.copy(this.table);
      this.root.rotation.y = 0.9;
      this.root.scale.setScalar(this.big);
      this.cat.pose(this.love ? 'purr' : clock % 47 < 4 ? 'lick' : 'sleep', clock, dt);
      this.bubble.tick(dt, this.table.x, this.table.y + 0.62 * this.big, this.table.z, 0.56 * this.big);
      return;
    }
    m.step(dt);
    if (this.love) this.act = 'purr';
    else if (m.moving) this.act = 'walk';
    else if (this.act === 'walk' || this.act === 'purr' || clock > this.until) {
      if (this.act === 'walk' || quiet) {
        this.act = quiet ? 'sleep' : ['sit', 'lick', 'sleep', 'sit', 'stretch'][(Math.random() * 5) | 0];
        this.until = clock + (this.act === 'sleep' ? 26 : this.act === 'stretch' ? 2.6 : 9) * (0.7 + Math.random() * 0.7);
      } else {
        const to = [
          [2.7, 2.4],
          [5.4, 2.6],
          [0.4, -0.7],
          [-2.9, 0.6],
          [-6.1, 2.4],
          [-2.9, 3.7],
          [4.2, -3.4],
          [2.4, -3.2],
        ][(Math.random() * 8) | 0];
        m.go(to[0] + Math.random() * 0.3, to[1] + Math.random() * 0.3, Math.random() * 1.6 - 0.2);
      }
    }
    this.root.position.set(m.x, 0, m.z);
    this.root.rotation.y = m.face;
    this.root.scale.setScalar(1.25);
    this.cat.pose(this.act, clock, dt);
    this.bubble.tick(dt, m.x, 0.85, m.z, 0.55);
  }
}

// You: walk with the arrow keys, or click the floor
export class You {
  constructor(scene) {
    Object.assign(this, {
      scene,
      m: new Mover(0, 0, 0, 3.7),
      keys: new Set(),
      room: null,
      size: 0,
      table: { p: new THREE.Vector3(), s: 1.7, f: 0 }, // Where to stand on the desk
      to: 0,
      key: '',
      cheer: 0,
      say: 0,
      wave: 0,
      then: null,
      tired: false,
    });
    this.bubble = new Bubble(scene);
    this.bits = new Bits(scene, '#f6b92f');
  }
  dress(look, color) {
    const key = JSON.stringify([look, color]);
    if (key === this.key) return;
    const again = !!this.key;
    this.key = key;
    this.root?.removeFromParent();
    Object.assign(this, makeDoll(look, color));
    this.base = this.root.scale.x;
    (this.room || this.scene).add(this.root);
    if (again) this.cheer = 1.4; // New clothes: hop once to show them
  }
  // All dressed: turn around to show it
  show() {
    this.cheer = 1.6;
    this.bubble.show('star', 2.4, '#ffffff', '#f6b92f');
  }
  enter(root) {
    if (this.room === root) return;
    this.room = root;
    this.then = null;
    this.size = 0.01;
    if (!root) {
      this.keys.clear();
      this.scene.add(this.root, this.bubble.s);
      return;
    }
    root.add(this.root, this.bubble.s);
    for (const s of this.bits.s) root.add(s);
    this.m.put(SPOT.entry.x, SPOT.entry.z, 0);
    this.m.go(1.7, -0.3, 0.6);
  }
  // Walk there, then run `then`
  walk(x, z, face = null, then = null) {
    this.m.go(x, z, face);
    this.then = then;
  }
  near(x, z, gap = 1.35, then = null, front = null) {
    // Find the nearest free spot around the target
    let best = null;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const p = [x + Math.sin(a) * gap, z + Math.cos(a) * gap];
      if (!free(...p)) continue;
      const d = Math.hypot(p[0] - this.m.x, p[1] - this.m.z) + (front != null ? Math.abs(angle(a - front)) * 1.6 : 0);
      if (!best || d < best[0]) best = [d, p];
    }
    if (best) this.walk(...best[1], Math.atan2(x - best[1][0], z - best[1][1]), then);
    else then?.();
  }
  tick(clock, dt, cam, hot = false) {
    const m = this.m;
    this.size += (1 - this.size) * Math.min(1, dt * 6);
    if (!this.room) {
      // On the desk: stands next to the message bar
      const { p, s, f } = this.table;
      this.cheer = Math.max(0, this.cheer - dt);
      this.root.position.copy(p);
      this.root.rotation.y = f;
      this.root.scale.setScalar(this.base * s * this.size);
      this.pose('stand', clock, { seat: '', dt, gaze: angle(cam - f), look: 0.8, wave: hot, cheer: this.cheer, carry: '' });
      this.bubble.tick(dt, p.x, p.y + this.top * this.base * s + 0.08, p.z, 0.66 * s);
      return;
    }
    let act = 'stand';
    let kx = 0;
    let kz = 0;
    for (const k of this.keys) {
      if (k === 'up') kz -= 1;
      if (k === 'down') kz += 1;
      if (k === 'left') kx -= 1;
      if (k === 'right') kx += 1;
    }
    if (kx || kz) {
      m.path = [];
      this.then = null;
      // Walks in screen directions, also after the camera has turned
      const l = Math.hypot(kx, kz);
      const vx = (kx * Math.cos(cam) + kz * Math.sin(cam)) / l;
      const vz = (-kx * Math.sin(cam) + kz * Math.cos(cam)) / l;
      const d = 3.9 * dt;
      const x = Math.max(BOUNDS.x0 + 0.05, Math.min(BOUNDS.x1 - 0.05, m.x + vx * d));
      const z = Math.max(BOUNDS.z0 + 0.05, Math.min(BOUNDS.z1 - 0.05, m.z + vz * d));
      if (free(x, z)) [m.x, m.z] = [x, z];
      else if (free(x, m.z)) m.x = x;
      else if (free(m.x, z)) m.z = z;
      else if (!free(m.x, m.z)) [m.x, m.z] = [x, z]; // Stuck in the furniture: let them out
      m.face += angle(Math.atan2(vx, vz) - m.face) * Math.min(1, dt * 14);
      m.turn = m.face;
      act = 'walk';
    } else {
      m.step(dt);
      if (m.moving) act = 'walk';
      else if (this.then) {
        const f = this.then;
        this.then = null;
        f();
      }
    }
    this.cheer = Math.max(0, this.cheer - dt);
    this.say = Math.max(0, this.say - dt);
    this.wave = Math.max(0, this.wave - dt);
    if (act === 'stand' && this.say) act = 'say';
    this.root.position.set(m.x, 0, m.z);
    this.root.rotation.y = m.face;
    this.root.scale.setScalar(this.base * this.size);
    this.pose(act, clock, {
      seat: '',
      dt,
      gaze: angle(cam - m.face),
      look: act === 'stand' && m.still > 4 ? 0.7 : 0,
      wave: this.wave > 0,
      cheer: this.cheer,
      carry: act === 'walk' ? this.carry || '' : this.carry || '',
    });
    this.bubble.tick(dt, m.x, this.top * this.base + 0.08, m.z);
  }
}
