// Small floating things: bubbles over heads, symbols that fly out while typing, the globe and gears on a desk
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ICON } from '../icons.js';
import { canvasTex, FONT, std } from './kit.js';

const cache = new Map();
const once = (k, f) => {
  if (!cache.has(k)) cache.set(k, f());
  return cache.get(k);
};
const spriteMat = (map) => new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: false });

const bubbleTex = (name, ink, paper) =>
  once('b' + name + ink + paper, () =>
    canvasTex(160, 160, (g) => {
      g.shadowColor = 'rgba(10,40,36,.35)';
      g.shadowBlur = 12;
      g.shadowOffsetY = 4;
      g.fillStyle = paper;
      g.beginPath();
      g.roundRect(18, 12, 124, 112, 44);
      g.fill();
      g.beginPath();
      g.moveTo(66, 118);
      g.lineTo(80, 146);
      g.lineTo(94, 118);
      g.fill();
      g.shadowColor = 'transparent';
      g.translate(40, 28);
      g.scale(3.34, 3.34);
      g.strokeStyle = ink;
      g.lineWidth = name === 'dots' ? 4 : 2.3;
      g.lineCap = g.lineJoin = 'round';
      g.stroke(new Path2D(ICON[name]));
    }),
  );
const glyphTex = (t, c) =>
  once('g' + t + c, () =>
    canvasTex(128, 96, (g, w, h) => {
      g.font = `800 62px ui-monospace,Menlo,${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 12;
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(255,255,255,.92)';
      g.strokeText(t, w / 2, h / 2);
      g.fillStyle = c;
      g.fillText(t, w / 2, h / 2);
    }),
  );

// A bubble over a head
export class Bubble {
  constructor(parent) {
    this.s = new THREE.Sprite(spriteMat(bubbleTex('dots', '#22302f', '#ffffff')));
    this.s.center.set(0.5, 0.08);
    this.s.renderOrder = 12;
    this.s.visible = false;
    this.left = this.age = 0;
    parent.add(this.s);
  }
  show(name, secs = 2.4, ink = '#22302f', paper = '#ffffff') {
    this.s.material.map = bubbleTex(name, ink, paper);
    if (this.left <= 0) this.age = 0;
    this.left = secs;
  }
  tick(dt, x, y, z, size = 0.62) {
    this.left -= dt;
    this.age += dt;
    this.s.visible = this.left > 0;
    if (!this.s.visible) return;
    const pop = Math.min(1, this.age * 6) * Math.min(1, this.left * 6);
    const over = this.age < 0.35 ? 1 + Math.sin((this.age / 0.35) * Math.PI) * 0.18 : 1;
    this.s.position.set(x, y + Math.sin(this.age * 2.6) * 0.03, z);
    this.s.scale.setScalar(size * pop * over);
  }
}

// Floating symbols, one kind per type of work
const BITS = {
  type: [['{ }', '</>', ';'], 'rise'],
  say: [['“', '…', '”'], 'rise'],
  nap: [['z', 'z', 'Z'], 'sleep'],
  sleep: [['z', 'z', 'Z'], 'sleep'],
  guitar: [['♪', '♫', '♪'], 'rise'],
  juggle: null,
  water: [['·', '·', '·'], 'fall'],
  test: [['°', '○', '°'], 'rise'],
  game: [['+1', '♥', '+5'], 'rise'],
  signal: [[')', ')', ')'], 'rise'],
  error: [['!', '×', '!'], 'rise'],
  pet: [['♥', '♥', '♥'], 'rise'],
  think: [['·', '·', '·'], 'dots'],
};
export class Bits {
  constructor(parent, color) {
    this.color = color;
    this.kind = '';
    this.on = 0;
    this.s = [0, 1, 2].map(() => {
      const s = new THREE.Sprite(spriteMat(null));
      s.visible = false;
      s.renderOrder = 11;
      parent.add(s);
      return s;
    });
  }
  // x,y,z is the head position; fx,fz is the direction the person faces
  tick(kind, clock, dt, x, y, z, fx, fz, k = 1) {
    const def = BITS[kind];
    if (kind !== this.kind) {
      this.kind = kind;
      this.on = 0;
      if (def)
        this.s.forEach((s, i) => {
          s.material.map = glyphTex(
            def[0][i],
            kind === 'pet'
              ? '#e0567a'
              : kind === 'error'
                ? '#c9281d'
                : /nap|sleep/.test(kind)
                  ? '#7d93c9'
                  : kind === 'water'
                    ? '#3f8fd0'
                    : this.color,
          );
          s.material.needsUpdate = true;
        });
    }
    this.on = Math.min(1, this.on + dt * 1.5);
    this.s.forEach((s, i) => {
      s.visible = !!def && this.on > 0.02;
      if (!s.visible) return;
      const t = (clock * (def[1] === 'sleep' ? 0.36 : 0.5) + i / 3) % 1;
      const wob = Math.sin(t * 6 + i * 2.1) * 0.1;
      if (def[1] === 'fall') s.position.set(x + fx * 0.75 + wob * 0.6, y - 0.55 - t * 0.6, z + fz * 0.75);
      else if (def[1] === 'dots')
        s.position.set(x + 0.34 + i * 0.13, y + 0.38 + Math.max(0, Math.sin(clock * 5 - i * 0.8)) * 0.1, z - 0.34 - i * 0.13);
      else if (def[1] === 'sleep') s.position.set(x + 0.3 + t * 0.4 + wob, y + t * 1.05, z - t * 0.3);
      else s.position.set(x + fx * 0.55 + wob * 1.6 + (i - 1) * 0.22, y - 0.1 + t * 0.95, z + fz * 0.55);
      const size = (def[1] === 'sleep' ? 0.3 + t * 0.3 : def[1] === 'dots' ? 0.55 : 0.46) * k;
      s.scale.set(size * 1.33, size, 1);
      s.material.opacity = (def[1] === 'dots' ? 1 : Math.sin(t * Math.PI)) * this.on;
    });
  }
}

// Desk props that only appear for this kind of work
const put = (p, geo, m, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  p.add(o);
  return o;
};
const gearGeo = (r, n) => {
  const s = new THREE.Shape();
  for (let i = 0; i <= n * 4; i++) {
    const a = (i / (n * 4)) * Math.PI * 2;
    const q = r * (i % 4 < 2 ? 1 : 0.78);
    s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q);
  }
  const h = new THREE.Path();
  h.absarc(0, 0, r * 0.3, 0, Math.PI * 2);
  s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, {
    depth: 0.06,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
    curveSegments: 18,
  }).translate(0, 0, -0.03);
};
const PROPS = {
  web(g, c) {
    const b = new THREE.Group();
    b.position.y = 0.46;
    g.add(b);
    put(b, new THREE.SphereGeometry(0.21, 32, 24), std('#8fcdee', { clearcoat: 1, roughness: 0.3 }));
    for (const [a, e, s] of [
      [0.4, 0.5, 0.13],
      [2.1, -0.1, 0.15],
      [3.6, 0.4, 0.12],
      [5.1, -0.5, 0.13],
    ])
      put(
        b,
        new THREE.SphereGeometry(s, 16, 12),
        std('#57a872'),
        Math.cos(a) * Math.cos(e) * 0.11,
        Math.sin(e) * 0.12,
        Math.sin(a) * Math.cos(e) * 0.11,
      );
    const r = put(g, new THREE.TorusGeometry(0.27, 0.014, 10, 48), std(c), 0, 0.46, 0);
    put(g, new THREE.CylinderGeometry(0.1, 0.13, 0.04, 24), std('#d9a873'), 0, 0.02, 0);
    put(g, new THREE.CylinderGeometry(0.014, 0.014, 0.2, 8), std('#d9a873'), 0, 0.12, 0);
    return (t) => {
      b.rotation.y = t * 1.5;
      r.rotation.set(1.2, Math.sin(t * 0.7) * 0.5, t * 0.6);
    };
  },
  run(g, c) {
    const a = put(g, gearGeo(0.2, 9), std(c), -0.05, 0.32, 0);
    const b = put(g, gearGeo(0.14, 7), std('#f6b92f'), 0.2, 0.53, 0);
    g.rotation.y = Math.PI / 4;
    return (t) => {
      a.rotation.z = t * 1.5;
      b.rotation.z = -t * 1.95 + 0.3;
    };
  },
  build(g, c) {
    const bs = [
      [-0.16, 0],
      [0, 0],
      [0.16, 0],
      [-0.08, 1],
      [0.08, 1],
      [0, 2],
    ].map(([x, y], i) => put(g, new RoundedBoxGeometry(0.15, 0.15, 0.15, 3, 0.025), std([c, '#f6b92f', '#fdfcf8'][i % 3]), x, 0.08 + y * 0.152, 0));
    g.rotation.y = 0.5;
    return (t) => {
      const n = (t * 1.7) % 8;
      bs.forEach((b, i) => {
        b.visible = n > i;
        const k = Math.min(1, (n - i) * 3);
        b.position.y = 0.08 + (i < 3 ? 0 : i < 5 ? 1 : 2) * 0.152 + (1 - k) * 0.35;
      });
    };
  },
  fetch(g, c) {
    put(g, new RoundedBoxGeometry(0.4, 0.2, 0.32, 3, 0.02), std('#cda97a'), 0, 0.1, 0);
    put(g, new THREE.BoxGeometry(0.34, 0.01, 0.26), std('#7c5c38'), 0, 0.202, 0);
    const ps = [0, 1].map((i) => put(g, new RoundedBoxGeometry(0.16, 0.13, 0.15, 3, 0.02), std(i ? '#f6b92f' : c)));
    return (t) =>
      ps.forEach((p, i) => {
        const k = (t * 0.8 + i * 0.5) % 1;
        p.position.set(0, 1.25 - k * k * 1.15, 0);
        p.rotation.set(k * 3, k * 2, 0);
        p.scale.setScalar(k > 0.88 ? (1 - k) * 8 : Math.min(1, k * 8));
      });
  },
  git(g, c) {
    const ss = [0, 1, 2, 3].map((i) => {
      const s = put(g, new RoundedBoxGeometry(0.34, 0.03, 0.26, 2, 0.008), std('#ffffff'), 0, 0.02 + i * 0.034, 0);
      s.rotation.y = [0.1, -0.06, 0.08, 0][i];
      put(s, new THREE.CylinderGeometry(0.055, 0.055, 0.004, 24), std(c), 0.07, 0.018, 0.04);
      return s;
    });
    return (t) => ss.forEach((s, i) => (s.visible = (t * 0.9) % 5 > i));
  },
  find(g) {
    const ss = [0, 1, 2, 3].map(() => put(g, new RoundedBoxGeometry(0.2, 0.26, 0.01, 2, 0.004), std('#ffffff', { side: 2 })));
    return (t) =>
      ss.forEach((s, i) => {
        const a = t * 0.9 + (i * Math.PI) / 2;
        s.position.set(Math.cos(a) * 0.3, 0.5 + Math.sin(t * 1.7 + i) * 0.08, Math.sin(a) * 0.3);
        s.rotation.y = -a + Math.PI / 2;
      });
  },
  test(g, c) {
    put(g, new RoundedBoxGeometry(0.42, 0.06, 0.14, 3, 0.02), std('#d9a873'), 0, 0.12, 0);
    put(g, new RoundedBoxGeometry(0.42, 0.03, 0.18, 3, 0.012), std('#d9a873'), 0, 0.015, 0);
    const gl = std('#e9fbff', { transparent: true, opacity: 0.4, clearcoat: 1 });
    const fs = [c, '#f6b92f', '#57d3a4'].map((q, i) => {
      put(g, new THREE.CylinderGeometry(0.042, 0.042, 0.3, 18), gl, (i - 1) * 0.13, 0.19, 0).castShadow = false;
      return put(
        g,
        new THREE.CylinderGeometry(0.034, 0.034, 0.26, 16).translate(0, 0.13, 0),
        std(q, { emissive: q, emissiveIntensity: 0.25 }),
        (i - 1) * 0.13,
        0.05,
        0,
      );
    });
    return (t) => fs.forEach((f, i) => (f.scale.y = 0.25 + 0.75 * Math.abs(Math.sin(t * 0.8 + i * 1.1))));
  },
  wait(g, c) {
    const h = new THREE.Group();
    h.position.y = 0.24;
    g.add(h);
    const gl = std('#e9fbff', { transparent: true, opacity: 0.45, clearcoat: 1 });
    for (const s of [-1, 1]) {
      put(h, new THREE.CylinderGeometry(0.12, 0.12, 0.03, 24), std(c), 0, s * 0.21, 0);
      put(h, new THREE.ConeGeometry(0.095, 0.2, 24), gl, 0, s * 0.1, 0).rotation.x = s > 0 ? Math.PI : 0;
    }
    const sand = [1, -1].map((s) => {
      const o = put(h, new THREE.ConeGeometry(0.075, 0.15, 20).translate(0, -0.075, 0), std('#f6b92f'), 0, s > 0 ? 0.0 : -0.19, 0);
      if (s > 0) o.rotation.x = Math.PI;
      else o.geometry.translate(0, 0.15, 0);
      return o;
    });
    return (t) => {
      const k = (t % 6) / 6;
      sand[0].scale.setScalar(Math.max(0.02, 1 - k));
      sand[1].scale.setScalar(Math.max(0.02, k));
      h.rotation.z = k > 0.94 ? ((k - 0.94) / 0.06) * Math.PI : 0;
    };
  },
};
export class DeskProps {
  constructor(parent, color) {
    Object.assign(this, { parent, color, made: {}, now: '', k: 0 });
  }
  tick(kind, clock, dt, x, z) {
    const want = PROPS[kind] ? kind : '';
    if (want !== this.now) {
      this.k -= dt * 7;
      if (this.k <= 0 || !this.now) {
        if (this.now) this.made[this.now].g.visible = false;
        this.now = want;
        this.k = 0;
      }
    } else this.k = Math.min(1, this.k + dt * 4.5);
    if (!this.now) return;
    if (!this.made[this.now]) {
      const g = new THREE.Group();
      this.parent.add(g);
      this.made[this.now] = { g, run: PROPS[this.now](g, this.color) };
    }
    const { g, run } = this.made[this.now];
    g.visible = true;
    g.position.set(x - 0.82, 0.88, z + 1.02);
    g.scale.setScalar(Math.max(0.001, this.k * 1.55 * (1 + Math.sin(this.k * Math.PI) * 0.15)));
    run(clock);
  }
  dispose() {
    for (const k in this.made) this.made[k].g.removeFromParent();
  }
}
