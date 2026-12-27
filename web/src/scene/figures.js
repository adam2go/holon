// Original characters built from plain geometry, no outside assets. look decides the appearance; agents of one vendor share a clothes colour
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fuse } from './kit.js';

const E = Math.PI / 2;

const mat = (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.58, clearcoat: 0.2, clearcoatRoughness: 0.45, ...o });
const add = (p, geo, m, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  p.add(o);
  return o;
};
const grp = (p, x = 0, y = 0, z = 0) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  p.add(g);
  return g;
};
const sph = (r, a = 36, b = 26) => new THREE.SphereGeometry(r, a, b);
const lathe = (pts) => new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(28), 44);

// Ten looks per vendor, dealt out in order across projects, so no two people look the same
const SKIN = ['#fbe0cb', '#e9b994', '#f4cfae', '#c98d66', '#f8dcc8', '#a86f4c'],
  HAIR = ['#4a2d22', '#23262e', '#d9a441', '#8a4b2b', '#6b6f78', '#b5533c'];
const LOOKS = {
  claude: [
    ['bun', 'stripe', 0, 0, 1],
    ['curl', 'scarf', 3, 1],
    ['bob', 'tee', 1, 2],
    ['side', 'hood', 2, 3],
    ['pony', 'stripe', 5, 4],
    ['cap', 'bib', 0, 5],
    ['spike', 'tee', 4, 0],
    ['curl', 'hood', 1, 5, 1],
    ['bun', 'bib', 2, 2],
    ['bob', 'scarf', 0, 3],
  ],
  codex: [
    ['flat', 'bib', 1, 2, 0, 1],
    ['pony', 'hood', 0, 0],
    ['spike', 'stripe', 2, 4],
    ['side', 'bib', 4, 1, 1],
    ['bob', 'stripe', 3, 5],
    ['cap', 'tee', 1, 3],
    ['bun', 'hood', 1, 4],
    ['curl', 'bib', 0, 3],
    ['flat', 'tee', 5, 0],
    ['side', 'scarf', 2, 2],
  ],
  agy: [
    ['cap', 'hood', 2, 3],
    ['spike', 'bib', 1, 0],
    ['side', 'tee', 5, 1],
    ['curl', 'stripe', 4, 2, 1],
    ['flat', 'hood', 0, 5, 0, 1],
    ['bob', 'hood', 2, 4],
    ['pony', 'tee', 1, 3],
    ['bun', 'stripe', 3, 0],
    ['cap', 'bib', 0, 2],
    ['spike', 'scarf', 4, 5],
  ],
};
const PANTS = { claude: ['#5b3a30', '#f3e7d8', '#3b4a5c'], codex: ['#1c7f86', '#2b3440', '#e9e2d3'], agy: ['#2d2a52', '#e6e0f2', '#4b4f5c'] };
// over: what the user changed in the settings
export function lookOf(family, n, over = null) {
  if (family === 'host') return { hair: 'swirl', top: 'coat', hc: '#f2f1ee', skin: '#f8dcc8', pants: '#26324d', tall: 1.13, sd: 3 };
  const L = LOOKS[family] || LOOKS[['claude', 'codex', 'agy'][(family.length + family.charCodeAt(0)) % 3]];
  const [hair, top, h, s, glasses, phones] = L[n % L.length];
  const o = over || {};
  const t = o.top || top;
  return {
    hair: o.hair || hair,
    top: t,
    hc: HAIR[o.hc ?? h],
    skin: SKIN[o.skin ?? s],
    glasses: o.glasses ?? glasses,
    phones: o.phones ?? phones,
    pants: t === 'bib' ? null : (PANTS[family] || PANTS.codex)[n % 3],
    tall: 1 + ((n * 7) % 5) * 0.022,
    sd: (n * 3.7 + family.length) % 10,
  };
}
// Helpers: one size smaller, same clothes colour as their owner, a little antenna on top so you can tell whose they are
export const kidLook = (n) => ({
  hair: 'antenna',
  top: ['tee', 'hood', 'stripe'][n % 3],
  hc: '#ffffff',
  skin: SKIN[(n * 2 + 1) % SKIN.length],
  pants: '#3b4a5c',
  tall: 0.66,
  sd: (n * 2.3) % 10,
  kid: true,
});

export function makeDoll(s, color) {
  const root = new THREE.Group(),
    sd = s.sd,
    tall = s.tall,
    host = s.top === 'coat',
    bib = s.top === 'bib',
    h = s.hair;
  const cloth = mat(color, {
    roughness: 0.88,
    clearcoat: 0,
    sheen: 0.6,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color('#fff'), 0.5),
  });
  const skin = mat(s.skin, { roughness: 0.5 }),
    hair = mat(s.hc, { roughness: 0.55 }),
    ink = mat('#1d1a1a', { roughness: 0.2, clearcoat: 1 }),
    white = mat('#fbfaf6'),
    yellow = mat('#f6b92f', { roughness: 0.85, clearcoat: 0 });
  const pants = mat(s.pants || color, { roughness: 0.9, clearcoat: 0 });

  const body = grp(root),
    hips = grp(body, 0, 0.3, 0),
    torso = grp(hips);
  const leg = (x) => {
    const g = grp(hips, x, 0, 0);
    add(g, new THREE.CapsuleGeometry(0.078, 0.16, 8, 20), pants, 0, -0.12, 0);
    const f = add(g, sph(0.088), host ? yellow : ink, 0, -0.25, 0.028);
    f.scale.set(0.95, 0.62, 1.35);
    return g;
  };
  const lL = leg(-0.1),
    lR = leg(0.1);
  const shirt = bib ? mat('#f7f3ea', { roughness: 0.9, clearcoat: 0 }) : cloth;
  add(
    torso,
    host
      ? lathe([
          [0, -0.16],
          [0.27, -0.16],
          [0.25, 0.05],
          [0.2, 0.26],
          [0.13, 0.4],
          [0, 0.42],
        ])
      : lathe([
          [0, -0.07],
          [0.19, -0.06],
          [0.232, 0.06],
          [0.2, 0.24],
          [0.12, 0.385],
          [0, 0.41],
        ]),
    shirt,
  );
  if (bib) {
    add(
      torso,
      lathe([
        [0, -0.08],
        [0.2, -0.07],
        [0.242, 0.05],
        [0.226, 0.15],
        [0, 0.155],
      ]),
      cloth,
    );
    add(torso, new RoundedBoxGeometry(0.2, 0.17, 0.05, 3, 0.02), cloth, 0, 0.2, 0.19).rotation.x = -0.14;
    for (const x of [-0.085, 0.085]) {
      const st = add(torso, new THREE.TorusGeometry(0.2, 0.018, 8, 24, Math.PI * 0.95), cloth, x, 0.18, 0);
      st.rotation.set(0, Math.PI / 2, 0);
      st.scale.set(0.98, 1.03, 1);
    }
  }
  if (s.top === 'stripe') {
    const c = add(torso, new THREE.TorusGeometry(0.115, 0.04, 14, 32), cloth, 0, 0.38, 0);
    c.rotation.x = Math.PI / 2;
    for (const y of [0.09, 0.19]) {
      const st = add(torso, new THREE.TorusGeometry(y === 0.09 ? 0.227 : 0.212, 0.012, 8, 44), white, 0, y, 0);
      st.rotation.x = Math.PI / 2;
    }
  }
  if (s.top === 'scarf') {
    const c = add(torso, new THREE.TorusGeometry(0.125, 0.052, 14, 32), yellow, 0, 0.38, 0.005);
    c.rotation.x = Math.PI / 2;
    add(torso, new RoundedBoxGeometry(0.085, 0.22, 0.04, 3, 0.02), yellow, 0.09, 0.27, 0.185).rotation.set(-0.25, 0, 0.12);
  }
  if (s.top === 'hood') {
    const c = add(torso, new THREE.TorusGeometry(0.135, 0.06, 14, 32), cloth, 0, 0.37, -0.03);
    c.rotation.x = Math.PI / 2 - 0.25;
    for (const x of [-0.045, 0.045]) add(torso, new THREE.CapsuleGeometry(0.009, 0.1, 6, 10), white, x, 0.27, 0.175).rotation.x = -0.25;
    const pk = add(torso, new RoundedBoxGeometry(0.22, 0.11, 0.05, 3, 0.03), cloth, 0, 0.08, 0.205);
    pk.rotation.x = 0.05;
  }
  if (s.top === 'tee') {
    const c = add(torso, new THREE.TorusGeometry(0.105, 0.022, 12, 32), white, 0, 0.385, 0.005);
    c.rotation.x = Math.PI / 2;
    add(torso, new RoundedBoxGeometry(0.1, 0.085, 0.02, 3, 0.008), white, 0.08, 0.22, 0.2).rotation.set(-0.2, 0.32, 0);
  }
  if (host) {
    const c = add(torso, new THREE.TorusGeometry(0.13, 0.05, 14, 32), yellow, 0, 0.395, 0);
    c.rotation.x = Math.PI / 2;
    const e = add(torso, new RoundedBoxGeometry(0.09, 0.26, 0.04, 3, 0.02), yellow, -0.08, 0.265, 0.19);
    e.rotation.set(-0.24, 0, -0.08);
    for (const y of [0.02, 0.12]) add(torso, sph(0.018), yellow, 0.07, y, 0.25 - y * 0.12);
  }

  const arm = (x) => {
    const g = grp(torso, x, 0.315, 0);
    const sl = add(g, new THREE.CapsuleGeometry(0.058, 0.17, 8, 18), shirt, 0, -0.105, 0);
    sl.scale.x = 1;
    add(g, sph(0.062), skin, 0, -0.245, 0);
    return g;
  };
  const aL = arm(-0.185),
    aR = arm(0.185);

  const head = grp(torso, 0, 0.415, 0),
    skull = add(head, sph(0.31, 48, 36), skin, 0, 0.245, 0);
  skull.scale.set(1.04, 0.95, 0.97);
  const eyes = [-0.108, 0.108].map((x) => {
    const e = add(head, sph(0.032), ink, x, 0.215, 0.286);
    e.scale.set(0.9, 1.3, 0.55);
    e.castShadow = false;
    const g = add(e, sph(0.01), new THREE.MeshBasicMaterial({ color: '#fff' }), 0.01, 0.012, 0.028);
    g.castShadow = false;
    return e;
  });
  const blush = new THREE.MeshBasicMaterial({ color: '#f08a76', transparent: true, opacity: 0.42 });
  for (const x of [-0.185, 0.185]) {
    const c = add(head, new THREE.CircleGeometry(0.042, 24), blush, x, 0.15, 0.252);
    c.rotation.set(0.12, x * 3.1, 0);
    c.castShadow = false;
  }
  const mouth = add(head, new THREE.TorusGeometry(0.03, 0.0085, 8, 20, Math.PI), ink, 0, 0.148, 0.302);
  mouth.rotation.set(-0.1, 0, Math.PI);
  mouth.castShadow = false;
  for (const x of [-0.318, 0.318]) add(head, sph(0.052), skin, x, 0.215, 0).scale.set(0.6, 1, 1);
  const cap = (phi, tilt, r = 0.332) => {
    const c = add(head, new THREE.SphereGeometry(r, 48, 30, 0, Math.PI * 2, 0, phi), hair, 0, 0.25, -0.012);
    c.material.side = THREE.DoubleSide;
    c.rotation.x = tilt;
    c.scale.set(1.04, 0.98, 1);
    return c;
  };
  let hat = null;
  let bob = null;
  if (h === 'bun') {
    cap(1.42, -0.42);
    add(head, sph(0.125), hair, 0, 0.62, -0.09);
    const f = add(head, sph(0.15), hair, 0.085, 0.43, 0.2);
    f.scale.set(1.15, 0.5, 0.62);
    f.rotation.z = -0.35;
  }
  if (s.glasses) {
    for (const x of [-0.108, 0.108]) {
      const g = add(head, new THREE.TorusGeometry(0.076, 0.011, 10, 36), mat('#2b2322'), x, 0.215, 0.297);
      g.rotation.y = x * 1.6;
      g.castShadow = false;
      const tm = add(head, new THREE.CapsuleGeometry(0.008, 0.25, 4, 8), mat('#2b2322'), Math.sign(x) * 0.262, 0.225, 0.14);
      tm.rotation.set(Math.PI / 2, 0, -Math.sign(x) * 0.52);
    }
    add(head, new THREE.CapsuleGeometry(0.008, 0.04, 4, 8), mat('#2b2322'), 0, 0.22, 0.306).rotation.z = Math.PI / 2;
  }
  if (h === 'curl') {
    cap(1.3, -0.38);
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2,
        y = 0.4 + Math.sin(i * 2.1) * 0.06;
      if (Math.sin(a) > 0.5) add(head, sph(0.088, 20, 16), hair, Math.cos(a) * 0.24, 0.48, Math.sin(a) * 0.2);
      else add(head, sph(0.105, 20, 16), hair, Math.cos(a) * 0.3, y, Math.sin(a) * 0.27);
    }
    for (let i = 0; i < 6; i++) add(head, sph(0.12, 20, 16), hair, Math.cos(i * 1.05) * 0.15, 0.57, Math.sin(i * 1.05) * 0.14);
  }
  if (h === 'flat') {
    cap(1.34, -0.3);
    const top = add(head, new RoundedBoxGeometry(0.5, 0.17, 0.46, 5, 0.075), hair, 0, 0.525, 0.0);
    top.rotation.x = -0.05;
  }
  if (s.phones) {
    const band = add(head, new THREE.TorusGeometry(0.365, 0.024, 12, 40, Math.PI), white, 0, 0.27, 0);
    band.scale.y = 1.05;
    for (const x of [-0.355, 0.355]) {
      const c = add(head, new THREE.CylinderGeometry(0.105, 0.105, 0.085, 32), cloth, x, 0.225, 0);
      c.rotation.z = Math.PI / 2;
      const w = add(head, new THREE.CylinderGeometry(0.06, 0.06, 0.1, 28), white, x, 0.225, 0);
      w.rotation.z = Math.PI / 2;
    }
  }
  if (h === 'cap') {
    cap(1.5, -0.45);
    for (let i = 0; i < 5; i++) {
      const t = add(head, sph(0.09, 20, 16), hair, -0.17 + i * 0.085, 0.42 + Math.sin(i * 1.7) * 0.02, 0.215 - Math.abs(i - 2) * 0.02);
      t.scale.set(0.75, 1.1, 0.6);
    }
    hat = grp(head, 0, 0.4, -0.03);
    const d = add(hat, new THREE.SphereGeometry(0.352, 40, 24, 0, Math.PI * 2, 0, Math.PI / 2), cloth);
    d.scale.y = 0.95;
    const r = add(hat, new THREE.TorusGeometry(0.342, 0.044, 14, 48), white, 0, 0.005, 0);
    r.rotation.x = Math.PI / 2;
    add(hat, sph(0.075), white, 0, 0.36, 0);
  }
  if (h === 'bob') {
    cap(1.5, -0.42);
    for (const x of [-1, 1]) {
      const l = add(head, sph(0.15), hair, x * 0.27, 0.17, -0.03);
      l.scale.set(0.55, 1.35, 1.25);
    }
    add(head, sph(0.26), hair, 0, 0.17, -0.13).scale.set(1.12, 0.95, 0.8);
    const f = add(head, new THREE.CapsuleGeometry(0.062, 0.3, 8, 18), hair, 0, 0.435, 0.225);
    f.rotation.z = Math.PI / 2;
    f.scale.z = 0.6;
  }
  if (h === 'pony') {
    cap(1.4, -0.4);
    const f = add(head, sph(0.16), hair, -0.09, 0.43, 0.19);
    f.scale.set(1.15, 0.45, 0.6);
    f.rotation.z = 0.35;
    add(head, new THREE.TorusGeometry(0.05, 0.02, 10, 24), yellow, 0, 0.42, -0.33);
    const p = add(head, sph(0.14), hair, 0, 0.27, -0.42);
    p.scale.set(0.75, 1.5, 0.75);
    p.rotation.x = 0.35;
  }
  if (h === 'spike') {
    cap(1.32, -0.34);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2,
        r = i % 2 ? 0.12 : 0.2,
        c = add(head, new THREE.ConeGeometry(0.09, 0.2, 14), hair, Math.cos(a) * r, 0.58 - r * 0.35, Math.sin(a) * r * 0.9);
      c.rotation.set(Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65);
    }
  }
  if (h === 'side') {
    cap(1.36, -0.36);
    const f = add(head, sph(0.2), hair, 0.07, 0.475, 0.12);
    f.scale.set(1.25, 0.5, 0.95);
    f.rotation.z = -0.22;
    add(head, sph(0.12), hair, -0.2, 0.44, 0.12).scale.set(0.8, 0.7, 0.9);
  }
  if (h === 'swirl') {
    cap(1.4, -0.46);
    const w = add(head, sph(0.19), hair, 0.07, 0.49, 0.12);
    w.scale.set(1.25, 0.62, 1);
    w.rotation.z = -0.3;
    const w2 = add(head, sph(0.13), hair, -0.16, 0.46, 0.14);
    w2.scale.set(1, 0.7, 0.9);
    add(head, sph(0.12), hair, 0, 0.2, -0.29).scale.set(1.5, 1.4, 0.7);
  }

  if (h === 'antenna') {
    add(head, new THREE.SphereGeometry(0.335, 40, 26, 0, Math.PI * 2, 0, 1.25), cloth, 0, 0.25, -0.01).scale.set(1.04, 0.98, 1);
    bob = grp(head, 0, 0.56, 0);
    add(bob, new THREE.CylinderGeometry(0.012, 0.012, 0.2, 10), white, 0, 0.1, 0);
    add(bob, sph(0.055, 20, 16), yellow, 0, 0.22, 0);
  }
  root.scale.setScalar(tall * 1.36);

  // Parts that never move are merged per joint, from about sixty meshes per person down to a dozen
  const joints = [hips, lL, lR, torso, aL, aR, head, hat, bob].filter(Boolean);
  const keep = new Set([...eyes, mouth]);
  for (const j of joints) fuse(j, new Set(joints), keep);

  // Things held in the hands, made when first needed
  const made = {};
  const HOLD = {
    sheet: ['T', (g) => (add(g, new RoundedBoxGeometry(0.34, 0.26, 0.012, 2, 0.005), mat('#ffffff', { side: 2 })).rotation.x = -0.75), 0, 0.17, 0.4],
    book: [
      'T',
      (g) => {
        for (const x of [-1, 1])
          add(g, new RoundedBoxGeometry(0.17, 0.24, 0.03, 2, 0.008), mat(x < 0 ? color : '#ffffff'), x * 0.088, 0, 0).rotation.set(
            -0.85,
            x * 0.25,
            0,
          );
      },
      0,
      0.16,
      0.4,
    ],
    pkg: [
      'T',
      (g) => {
        add(g, new RoundedBoxGeometry(0.3, 0.22, 0.26, 4, 0.03), mat(color));
        add(g, new RoundedBoxGeometry(0.06, 0.226, 0.266, 2, 0.01), mat('#fff'));
      },
      0,
      0.12,
      0.38,
    ],
    card: ['T', (g) => (add(g, new RoundedBoxGeometry(0.26, 0.26, 0.015, 2, 0.005), mat(color)).rotation.x = -0.3), 0, 0.2, 0.36],
    phone: [
      'T',
      (g) => {
        add(g, new RoundedBoxGeometry(0.11, 0.2, 0.02, 3, 0.012), mat('#26324d')).rotation.x = -0.7;
        add(g, new THREE.PlaneGeometry(0.09, 0.17), new THREE.MeshBasicMaterial({ color: '#cfeaff' }), 0, 0.008, 0.011).rotation.x = -0.7;
      },
      0.02,
      0.2,
      0.36,
    ],
    pad: [
      'T',
      (g) => {
        add(g, new RoundedBoxGeometry(0.3, 0.13, 0.05, 4, 0.03), mat('#f7f6f2')).rotation.x = -0.6;
        add(
          g,
          new RoundedBoxGeometry(0.15, 0.1, 0.02, 2, 0.01),
          mat('#2b3440', { emissive: '#7fe0c0', emissiveIntensity: 0.7 }),
          0,
          0.015,
          0.024,
        ).rotation.x = -0.6;
      },
      0,
      0.16,
      0.38,
    ],
    tablet: [
      'T',
      (g) => {
        add(g, new RoundedBoxGeometry(0.34, 0.24, 0.02, 3, 0.015), mat('#30343d')).rotation.x = -0.9;
        add(g, new THREE.PlaneGeometry(0.3, 0.2), new THREE.MeshBasicMaterial({ color: '#dff1ff' }), 0, 0.009, 0.008).rotation.x = -0.9;
      },
      0,
      0.12,
      0.36,
    ],
    guitar: [
      'T',
      (g) => {
        const w = mat('#c98a4b', { clearcoat: 1 });
        for (const [x, r] of [
          [-0.1, 0.15],
          [0.05, 0.115],
        ]) {
          const c = add(g, new THREE.CylinderGeometry(r, r, 0.07, 28), w, x, 0, 0);
          c.rotation.x = E;
        }
        add(g, new RoundedBoxGeometry(0.36, 0.035, 0.03, 2, 0.01), mat('#5b3722'), 0.3, 0.02, 0.02);
        g.rotation.z = 0.35;
      },
      0.02,
      0.1,
      0.3,
    ],
    sign: [
      'T',
      (g) => {
        add(g, new THREE.CylinderGeometry(0.014, 0.014, 0.5, 10), mat('#d9a873'));
        const p = add(g, new RoundedBoxGeometry(0.34, 0.3, 0.03, 4, 0.03), mat('#f6b92f'), 0, 0.36, 0);
        add(p, new THREE.TorusGeometry(0.05, 0.018, 8, 20, Math.PI * 1.25), mat('#3a2900'), 0, 0.045, 0.018).rotation.z = -0.8;
        add(p, new THREE.CylinderGeometry(0.018, 0.018, 0.05, 8), mat('#3a2900'), 0.012, -0.02, 0.018);
        add(p, sph(0.02, 12, 10), mat('#3a2900'), 0.012, -0.08, 0.018);
      },
      0.24,
      0.52,
      0.2,
    ],
    mug: [
      'R',
      (g) => {
        const c = add(g, new THREE.CylinderGeometry(0.055, 0.046, 0.1, 24), yellow);
        c.rotation.x = E;
      },
      0,
      -0.29,
      0.05,
    ],
    lens: [
      'R',
      (g) => {
        add(g, new THREE.TorusGeometry(0.1, 0.02, 12, 32), mat('#26324d'));
        add(g, new THREE.CircleGeometry(0.095, 28), mat('#dff4ff', { transparent: true, opacity: 0.45, side: 2 }));
        add(g, new THREE.CylinderGeometry(0.02, 0.024, 0.16, 12), mat('#d9a873'), 0, 0.17, 0);
      },
      0,
      -0.46,
      0.04,
    ],
    hammer: [
      'R',
      (g) => {
        add(g, new THREE.CylinderGeometry(0.017, 0.02, 0.26, 12), mat('#d9a873'));
        add(g, new RoundedBoxGeometry(0.17, 0.085, 0.085, 3, 0.02), mat('#8f99a0', { metalness: 0.5 }), 0, -0.13, 0);
        g.rotation.x = E * 0.9;
      },
      0,
      -0.29,
      0.12,
    ],
    stamp: [
      'R',
      (g) => {
        add(g, sph(0.05, 18, 14), mat(color), 0, 0.05, 0);
        add(g, new THREE.CylinderGeometry(0.03, 0.05, 0.08, 18), mat(color));
        add(g, new THREE.CylinderGeometry(0.07, 0.07, 0.03, 24), mat('#26324d'), 0, -0.05, 0);
      },
      0,
      -0.32,
      0.02,
    ],
    brush: [
      'R',
      (g) => {
        add(g, new THREE.CylinderGeometry(0.012, 0.016, 0.26, 10), mat('#d9a873'));
        add(g, new THREE.ConeGeometry(0.03, 0.09, 14), mat('#e8613a'), 0, -0.17, 0).rotation.x = Math.PI;
      },
      0,
      -0.36,
      0.05,
    ],
    pen: ['R', (g) => add(g, new THREE.CylinderGeometry(0.014, 0.014, 0.18, 10), mat('#26324d')), 0, -0.33, 0.02],
    can: [
      'R',
      (g) => {
        add(g, new THREE.CylinderGeometry(0.085, 0.1, 0.16, 24), mat('#7fb0a5'));
        const sp = add(g, new THREE.CylinderGeometry(0.018, 0.028, 0.24, 12), mat('#7fb0a5'), 0, 0.02, 0.17);
        sp.rotation.x = 1.05;
        add(g, new THREE.TorusGeometry(0.07, 0.013, 8, 22, Math.PI), mat('#7fb0a5'), 0, 0.09, -0.02).rotation.y = E;
        g.rotation.x = E * 0.75;
      },
      0,
      -0.34,
      0.03,
    ],
    flask: [
      'R',
      (g) => {
        const c = mat('#e9fbff', { transparent: true, opacity: 0.45, clearcoat: 1 });
        add(g, new THREE.ConeGeometry(0.105, 0.19, 26, 1, true), c);
        add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.09, 16, 1, true), c, 0, 0.12, 0);
        g.userData.fill = add(
          g,
          new THREE.ConeGeometry(0.082, 0.1, 26),
          mat('#57d3a4', { emissive: '#2fae7c', emissiveIntensity: 0.4 }),
          0,
          -0.04,
          0,
        );
        g.rotation.x = Math.PI;
      },
      0,
      -0.36,
      0.06,
    ],
    scope: [
      'L',
      (g) => {
        for (const x of [-0.055, 0.055]) {
          const c = add(g, new THREE.CylinderGeometry(0.045, 0.058, 0.17, 20), mat('#26324d'), x, 0, 0);
          c.rotation.x = E;
        }
        add(g, new RoundedBoxGeometry(0.07, 0.04, 0.06, 2, 0.01), mat('#f6b92f'));
      },
      0,
      0,
      0,
    ],
    tray: [
      'L',
      (g) => {
        const c = add(g, new THREE.CylinderGeometry(0.17, 0.17, 0.02, 28), mat('#fdf6e9'));
        c.scale.z = 0.8;
        for (const [x, z, q] of [
          [-0.08, 0.03, '#e8613a'],
          [0, -0.07, '#f6b92f'],
          [0.08, 0.03, '#1c7f86'],
          [0, 0.07, '#6a5fd6'],
        ])
          add(g, sph(0.032, 14, 10), mat(q), x, 0.015, z).scale.y = 0.4;
      },
      0,
      -0.27,
      0.12,
    ],
    balls: [
      'T',
      (g) => {
        g.userData.b = ['#e8613a', '#f6b92f', '#1c7f86'].map((q) => add(g, sph(0.062, 20, 16), mat(q)));
      },
      0,
      0.3,
      0.36,
    ],
    bag: [
      'T',
      (g) => {
        add(g, new RoundedBoxGeometry(0.36, 0.3, 0.24, 5, 0.09), mat('#d9a873'));
        add(g, new RoundedBoxGeometry(0.22, 0.12, 0.05, 3, 0.03), mat('#c48b50'), 0, -0.04, 0.12);
        g.userData.lid = add(g, new RoundedBoxGeometry(0.34, 0.06, 0.23, 4, 0.028), mat('#c48b50'), 0, 0.18, 0);
      },
      0,
      0.02,
      0.42,
    ],
  };
  function hold(names) {
    for (const k in made) made[k].visible = names.includes(k);
    for (const k of names)
      if (k && !made[k] && HOLD[k]) {
        const [w, build, x, y, z] = HOLD[k];
        made[k] = grp(w === 'R' ? aR : w === 'L' ? aL : torso, x, y, z);
        build(made[k]);
      }
  }

  const S0 = { was: '', at: 0 };
  return {
    root,
    tall,
    face: 0,
    top: h === 'cap' ? 1.5 : h === 'bun' ? 1.42 : h === 'antenna' ? 1.5 : 1.32,
    kid: !!s.kid,
    held: made,
    // name is the action, see POSE below; the rest describes the situation
    pose(name, t, { seat = '', dt = 0.016, gaze = null, look = 0, wave = false, cheer = 0, tired = false, carry = '' }) {
      const T = t + sd;
      if (S0.was !== name) Object.assign(S0, { was: name, at: t });
      const o = {
        hy: 0.3,
        hz: 0,
        lx: [0, 0],
        lz: 0,
        tr: 0,
        ty: 0,
        hd: [0, 0, 0],
        L: [0.1, -0.12],
        R: [0.1, 0.12],
        by: 0,
        bx: 0,
        sq: 1 + Math.sin(T * 2.1) * 0.008,
        mouth: 1,
        smile: 1,
        shut: false,
        hold: [],
        lie: 0,
      };
      if (seat) {
        o.hy = seat === 'sofa' ? 0.42 : seat === 'stool' ? 0.36 : 0.46;
        o.lx = [-1.4, -1.4];
        o.hz = seat === 'sofa' ? 0.05 : 0;
      }
      (POSE[name] || POSE.stand)(o, T, { t: t - S0.at, seat, made, sd });
      if (carry) {
        o.hold = [carry];
        o.L = [-1.15, 0.18];
        o.R = [-1.15, -0.18];
      }
      if (tired && /^(type|read|find|run|think|web)$/.test(name)) {
        const n = Math.max(0, Math.sin(T * 0.55)) ** 3;
        o.hd[0] += 0.1 + n * 0.28;
        o.tr += 0.05 + n * 0.12;
      }
      if (gaze != null && !/^(sleep|nap|walk|error|yoga|paint|write|sad)$/.test(name)) {
        o.hd[1] += (Math.max(-0.95, Math.min(0.95, gaze)) - o.hd[1]) * look;
        o.hd[0] *= 1 - look * 0.8;
      }
      if (wave && !/^(sleep|nap|walk)$/.test(name) && !carry) {
        o.R = [-0.35, 2.35 + Math.sin(T * 12) * 0.38];
        o.hd[2] = 0.12;
        o.smile = 1.4;
      }
      if (cheer > 0) {
        const j = Math.abs(Math.sin(cheer * 6.5));
        Object.assign(o, {
          by: j * 0.34,
          L: [-0.2, -2.7 + j * 0.3],
          R: [-0.2, 2.7 - j * 0.3],
          hd: [-0.15, 0, Math.sin(cheer * 6.5) * 0.12],
          lx: [-j * 0.5, j * 0.3],
          sq: 0.96 + j * 0.08,
          mouth: 1.6,
          smile: 1.5,
          hold: [],
        });
        if (seat) o.hy = 0.62;
      }
      hold(o.hold);
      const k = dt > 0.4 ? 1 : 1 - Math.exp(-dt * 22);
      const m = (q, a, v) => (q.rotation[a] += (v - q.rotation[a]) * k);
      hips.position.y += (o.hy - hips.position.y) * k;
      hips.position.z = o.hz;
      m(lL, 'x', o.lx[0]);
      m(lR, 'x', o.lx[1]);
      m(lL, 'z', -o.lz);
      m(lR, 'z', o.lz);
      m(torso, 'x', o.tr);
      m(torso, 'y', o.ty);
      torso.scale.y = o.sq;
      body.position.y += (o.by - body.position.y) * Math.min(1, k * 1.6);
      m(body, 'z', o.bx);
      m(body, 'x', o.lie);
      m(aL, 'x', o.L[0]);
      m(aL, 'z', o.L[1]);
      m(aR, 'x', o.R[0]);
      m(aR, 'z', o.R[1]);
      m(head, 'x', o.hd[0]);
      m(head, 'y', o.hd[1]);
      m(head, 'z', o.hd[2]);
      const bl = o.shut ? 0.12 : T % 3.7 < 0.12 ? 0.1 : 1;
      for (const e of eyes) e.scale.y = 1.3 * bl;
      mouth.scale.set(o.smile > 1 ? o.smile : 1, o.smile < 0 ? o.smile : o.mouth, 1);
      if (hat) {
        hat.position.y = 0.4 + Math.max(0, Math.sin(T * 1.8)) * 0.012;
        hat.rotation.set(-0.3, 0, Math.sin(T * 1.1) * 0.03);
      }
      if (bob) bob.rotation.set(Math.sin(T * 6) * 0.12, 0, Math.cos(T * 5) * 0.16);
    },
  };
}

const sin = Math.sin;
const abs = Math.abs;
const part = (T, len, n) => Math.floor(T / len) % n; // Switch to another small gesture now and then, so nobody looks frozen
const chew = (T) => 0.7 + abs(sin(T * 9)) * 1.1; // The mouth while talking

// Which joints each action moves. L and R are the arms [forward, outward], hd is the head [down, turn, tilt]
const POSE = {
  stand(o, T) {
    o.hd = [0, sin(T * 0.5) * 0.22, 0];
    o.L = [0.05, -0.12 - sin(T * 1.2) * 0.02];
    o.R = [0.05, 0.12 + sin(T * 1.2) * 0.02];
  },
  walk(o, T) {
    const w = T * 10.5;
    o.lx = [sin(w) * 0.75, -sin(w) * 0.75];
    o.L = [-sin(w) * 0.7, -0.14];
    o.R = [sin(w) * 0.7, 0.14];
    o.by = abs(sin(w)) * 0.045;
    o.tr = 0.07;
    o.hd[2] = sin(w) * 0.03;
  },

  // ---- Working
  type(o, T) {
    const v = part(T, 6, 4);
    const f = v === 1 ? 22 : 14;
    o.L = [-1.12 + sin(T * f) * 0.1, 0.2];
    o.R = [-1.12 - sin(T * (f - 2)) * 0.1, -0.2];
    o.tr = v === 1 ? 0.2 : 0.1;
    o.hd = [-0.02 + sin(T * 0.9) * 0.03, 0.3 + sin(T * 0.6) * 0.1, 0];
    o.by = abs(sin(T * f * 0.5)) * 0.006;
    if (v === 2) o.hd = [0.05, 0.12 + sin(T * 2) * 0.16, 0.06]; // Reads line by line
    if (v === 3 && T % 6 < 2.2) Object.assign(o, { R: [-2.0, -0.5], hd: [-0.05, 0.3, 0.12] }); // Pauses to think
  },
  read(o, T) {
    const flip = T % 3.4 < 0.45;
    o.hold = ['sheet'];
    o.L = [-1.5, 0.24];
    o.R = flip ? [-1.75, -0.6 + sin(T * 14) * 0.2] : [-1.5, -0.24];
    o.hd = [0.1, 0.12 + sin(T * 1.7) * 0.18, 0];
    o.tr = 0.02;
  },
  find(o, T) {
    o.hold = ['lens'];
    o.L = [-0.95, 0.15];
    o.R = [-1.75 + sin(T * 1.3) * 0.12, -0.3 + sin(T * 1.9) * 0.4];
    o.hd = [0.14, 0.1 + sin(T * 1.9) * 0.3, sin(T * 1.9) * 0.08];
    o.tr = 0.2;
  },
  web(o, T) {
    o.L = [-1.0, 0.15];
    o.R = [-1.5 + sin(T * 2.2) * 0.12, -0.1 + sin(T * 1.4) * 0.45]; // Spins the little globe in front of them
    o.hd = [-0.08, 0.15 + sin(T * 0.9) * 0.2, 0];
    o.tr = 0.06;
    o.smile = 1.2;
  },
  run(o, T) {
    const v = part(T, 5, 3);
    o.L = [-0.95, 0.25];
    o.R = v === 0 ? [-1.15 - (T % 5 < 0.3 ? 0.35 : 0), -0.1] : [-2.02, -0.5]; // Presses the button, then waits chin in hand
    o.hd = [-0.05, 0.36 + sin(T * 0.7) * 0.06, 0.08];
    if (v === 2) Object.assign(o, { L: [-1.0, 0.5], R: [-1.0, -0.5], hd: [0, 0.2 + sin(T * 1.2) * 0.15, 0], bx: sin(T * 3) * 0.02 });
  },
  test(o, T, { made }) {
    o.hold = ['flask'];
    o.L = [-0.95, 0.2];
    o.R = [-1.62 + sin(T * 9) * 0.06, -0.12 + sin(T * 9 + 1) * 0.07];
    o.hd = [-0.12, 0.05, 0.1];
    o.tr = 0.03;
    const f = made.flask?.userData.fill;
    if (f) f.material.color.setHSL(0.42 + sin(T * 0.8) * 0.16, 0.65, 0.58);
  },
  build(o, T) {
    const h = (T * 1.7) % 1;
    o.hold = ['hammer'];
    o.L = [-1.0, 0.25];
    o.R = [h < 0.6 ? -1.25 - h * 2 : -2.45 + ((h - 0.6) / 0.4) * 1.2, -0.05];
    o.hd = [0.1, 0.05, 0];
    o.tr = h < 0.6 ? 0.02 : 0.12;
  },
  fetch(o, T) {
    const h = (T * 0.8) % 1;
    o.L = [-1.9 + h * 0.8, 0.12];
    o.R = [-1.9 + h * 0.8, -0.12];
    o.hd = [-0.35 + h * 0.4, 0, sin(T * 2) * 0.05];
    o.smile = 1.3;
  },
  git(o, T) {
    const h = (T * 0.9) % 1;
    o.hold = ['stamp'];
    o.L = [-1.0, 0.2];
    o.R = [h < 0.7 ? -1.15 - sin((h / 0.7) * Math.PI) * 1.0 : -1.05, -0.15];
    o.hd = [0.12, 0.1, 0];
    o.tr = h > 0.62 && h < 0.8 ? 0.14 : 0.05;
  },
  draw(o, T) {
    o.hold = ['brush', 'tray'];
    o.L = [-0.95, 0.35];
    o.R = [-1.55 + sin(T * 3.1) * 0.28, -0.15 + sin(T * 2.1) * 0.32];
    o.hd = [0.02, sin(T * 1.1) * 0.2, sin(T * 0.8) * 0.16];
  },
  paint(o, T) {
    POSE.draw(o, T);
    if (T % 7 < 1.6) Object.assign(o, { R: [-2.3, -0.2], hd: [-0.06, 0.1, 0.22], tr: -0.12 }); // Steps back and measures with the pencil
  },
  look(o, T) {
    o.hold = ['scope'];
    o.L = [-2.05, 0.42];
    o.R = [-2.05, -0.42];
    o.hd = [-0.04, sin(T * 0.7) * 0.35, 0];
    o.ty = sin(T * 0.7) * 0.18;
  },
  write(o, T) {
    o.hold = ['pen'];
    o.R = [-2.15 + sin(T * 5) * 0.12, 0.1 + sin(T * 3.4) * 0.14];
    o.hd = [-0.12, 0, 0];
  },
  say(o, T) {
    o.L = [-0.5 + sin(T * 3) * 0.18, -0.2];
    o.R = [-1.35 + sin(T * 4.2) * 0.3, 0.3];
    o.hd = [sin(T * 5) * 0.05, sin(T * 1.2) * 0.16, sin(T * 2.4) * 0.05];
    o.mouth = chew(T);
  },
  think(o, T) {
    const v = part(T, 5.5, 4);
    if (v === 0) Object.assign(o, { L: [-0.2, 0], R: [-2.0, -0.5], hd: [-0.08, 0.25, 0.1] }); // Chin in hand
    if (v === 1) Object.assign(o, { L: [-1.85, -1.35], R: [-1.85, 1.35], hd: [-0.35, sin(T * 0.8) * 0.15, 0], tr: -0.22 }); // Leans back, hands behind the head
    if (v === 2) Object.assign(o, { hold: ['pen'], L: [-0.95, 0.2], R: [-1.35, -0.15 + sin(T * 16) * 0.22], hd: [-0.12, 0.35, 0] }); // Twirls the pen
    if (v === 3) Object.assign(o, { L: [-0.9, 0.2], R: [-0.4, 2.6 + sin(T * 8) * 0.14], hd: [0.06, 0.1, 0.16] }); // Scratches the head
  },
  wait(o, T) {
    const v = part(T, 5, 3);
    o.L = [-1.05, 0.55];
    o.R = [-1.05 - abs(sin(T * 7)) * 0.08, -0.55];
    o.hd = [-0.05, sin(T * 0.6) * 0.35, 0];
    if (v === 1) Object.assign(o, { L: [-1.5, 0.75], R: [-0.9, -0.5], hd: [0.22, -0.25, 0] }); // Checks the watch
    if (v === 2) Object.assign(o, { hold: ['mug'], R: [-1.7 + sin(T * 0.9) * 0.35, -0.35], hd: [-0.05, 0.1, 0] });
  },
  pack(o, T, { made }) {
    const h = abs(sin(T * 3.4));
    o.hold = ['bag'];
    o.L = [-1.0 - h * 0.35, 0.05];
    o.R = [-1.0 - h * 0.35, -0.05];
    o.tr = 0.08 + (1 - h) * 0.14;
    o.hd = [0.16, 0, sin(T * 1.7) * 0.05];
    const l = made.bag?.userData.lid;
    if (l) l.position.y = 0.18 + h * 0.09;
  },
  signal(o, T) {
    o.hold = ['phone'];
    o.L = [-0.4, -0.3];
    o.R = [-2.55, 0.2 + sin(T * 1.6) * 0.5];
    o.hd = [-0.38, sin(T * 1.6) * 0.3, 0];
    o.smile = -0.8;
  },
  error(o, T) {
    o.L = [-0.35, -2.5];
    o.R = [-0.35, 2.5];
    o.hd = [-0.02, 0.1 + sin(T * 8) * 0.13, 0];
    o.smile = -0.8;
  },
  knock(o, T) {
    if (part(T, 4.5, 2) === 0)
      Object.assign(o, {
        L: [0.12, -0.14],
        R: [-0.2, 2.25 + sin(T * 9) * 0.28],
        by: Math.max(0, sin(T * 5)) * 0.06,
        hd: [-0.1, 0, sin(T * 4.5) * 0.06],
      });
    else Object.assign(o, { hold: ['sign'], L: [-0.1, -0.3], R: [-1.9, 0.1], hd: [-0.06, sin(T * 1.4) * 0.12, 0], by: abs(sin(T * 2.4)) * 0.025 }); // Holds up a sign for you
  },
  review(o, T) {
    const v = part(T, 5, 3);
    o.hold = ['pkg'];
    o.L = [-1.15, 0.18];
    o.R = [-1.15, -0.18];
    o.hd = [0.05, 0.15 + sin(T * 1.3) * 0.18, sin(T * 0.8) * 0.08];
    if (v === 1) Object.assign(o, { L: [-1.8, 0.1], R: [-1.8, -0.1], hd: [-0.18, 0, 0], by: abs(sin(T * 3)) * 0.04, smile: 1.4 }); // Holds it up for you to see
    if (v === 2) o.R = [-1.25, -0.1 + sin(T * 10) * 0.2]; // Wipes it down
  },
  sleep(o, T) {
    o.tr = 0.62;
    o.hd = [0.42, 0, 0.35];
    o.L = [-1.75, 0.55];
    o.R = [-1.75, -0.55];
    o.sq = 1 + sin(T * 1.5) * 0.022;
    o.shut = true;
  },
  sad(o, T) {
    o.hd = [0.2, sin(T) * 0.12, 0.1];
    o.tr = 0.06;
    o.L = [-0.05, -0.05];
    o.R = [-0.05, 0.05];
    o.smile = -0.8;
  },

  // ---- Resting
  idle(o, T, { seat }) {
    if (seat) o.hold = ['mug'];
    o.L = [-0.5, 0.05];
    o.R = [-1.35 + sin(T * 0.7) * 0.25, -0.25];
    o.hd = [-0.03, sin(T * 0.45) * 0.4, sin(T * 0.5) * 0.06];
    o.tr = seat ? -0.1 : 0;
  },
  brew(o, T) {
    o.hold = part(T, 6, 2) ? ['mug'] : [];
    o.L = [-0.9, 0.1];
    o.R = part(T, 6, 2) ? [-1.9 + sin(T * 0.9) * 0.2, -0.35] : [-1.25 + sin(T * 5) * 0.12, 0];
    o.hd = [0.06, 0, sin(T * 1.2) * 0.08];
  },
  phone(o, T) {
    o.hold = ['phone'];
    o.L = [-1.15, 0.3];
    o.R = [-1.22 + (T % 1.6 < 0.2 ? 0.16 : 0), -0.24];
    o.hd = [0.26, 0, 0];
    o.tr = -0.05;
    if (part(T, 7, 3) === 1) Object.assign(o, { by: abs(sin(T * 12)) * 0.012, smile: 1.5, mouth: 1.4 });
  },
  book(o, T) {
    o.hold = ['book'];
    o.L = [-1.2, 0.2];
    o.R = T % 5 < 0.5 ? [-1.45, -0.5] : [-1.2, -0.2];
    o.hd = [0.2, sin(T * 1.2) * 0.12, 0];
    o.tr = -0.08;
  },
  gaze(o, T) {
    o.L = [0.5, 0.35];
    o.R = [0.5, -0.35]; // Hands behind the back
    o.hd = [-0.08, sin(T * 0.35) * 0.35, 0];
    o.bx = sin(T * 0.8) * 0.015;
  },
  water(o, T) {
    o.hold = ['can'];
    o.L = [-0.1, -0.2];
    o.R = [-1.15 + sin(T * 0.9) * 0.22, 0.05];
    o.hd = [0.2, sin(T * 0.9) * 0.1, 0.06];
    o.smile = 1.3;
  },
  yoga(o, T) {
    const v = part(T, 5, 4);
    const w = sin((T % 5) * 0.63);
    if (v === 0) Object.assign(o, { L: [0, -1.5 - w * 1.4], R: [0, 1.5 + w * 1.4], hd: [-0.15 * w, 0, 0], shut: true });
    if (v === 1) Object.assign(o, { L: [0, -2.9], R: [0, 0.3], bx: w * 0.34, hd: [0, 0, w * 0.2] });
    if (v === 2) Object.assign(o, { L: [0, -0.3], R: [0, 2.9], bx: -w * 0.34, hd: [0, 0, -w * 0.2] });
    if (v === 3) Object.assign(o, { lx: [0, -0.9 * w], L: [-0.3, -2.8], R: [-0.3, 2.8], shut: true }); // Stands on one leg
  },
  chat(o, T, { sd }) {
    const mine = Math.floor(T / 3.2 + sd) % 2 === 0;
    if (mine) return POSE.say(o, T);
    o.hd = [abs(sin(T * 2.6)) * 0.14, 0, 0.06]; // Nods
    o.L = [-0.75, 0.55];
    o.R = [-0.75, -0.55];
    o.smile = part(T, 3.2, 3) === 1 ? 1.5 : 1;
  },
  game(o, T) {
    const l = sin(T * 1.3) + sin(T * 2.9) * 0.4;
    o.hold = ['pad'];
    o.L = [-1.1 + sin(T * 17) * 0.05, 0.25];
    o.R = [-1.1 - sin(T * 19) * 0.05, -0.25];
    o.bx = l * 0.09;
    o.hd = [0.16, 0, l * 0.12];
    if (part(T, 9, 3) === 2 && T % 9 < 1.4)
      Object.assign(o, { hold: ['pad'], L: [-2.6, -0.2], R: [-2.6, 0.2], by: abs(sin(T * 9)) * 0.08, smile: 1.5, mouth: 1.5, hd: [-0.2, 0, 0] }); // Won
  },
  nap(o, T) {
    o.tr = -0.34;
    o.hd = [0.3, 0.1, 0.42];
    o.L = [-0.55, 0.3];
    o.R = [-0.55, -0.3];
    o.sq = 1 + sin(T * 1.5) * 0.022;
    o.shut = true;
  },
  juggle(o, T, { made }) {
    o.hold = ['balls'];
    const w = T * 5.2;
    o.L = [-1.25 + sin(w) * 0.28, 0.12];
    o.R = [-1.25 - sin(w) * 0.28, -0.12];
    o.hd = [-0.22, sin(w * 0.5) * 0.12, 0];
    o.smile = 1.2;
    const b = made.balls?.userData.b;
    if (b)
      b.forEach((x, i) => {
        const p = (T * 0.83 + i / 3) % 1;
        const side = Math.floor(T * 0.83 + i / 3) % 2 ? 1 : -1;
        x.position.set(side * (0.17 - p * 0.34), 0.02 + sin(p * Math.PI) * 0.62, 0);
      });
  },
  guitar(o, T) {
    o.hold = ['guitar'];
    o.L = [-1.15, -0.55 + sin(T * 1.1) * 0.12];
    o.R = [-0.85 + sin(T * 9) * 0.16, -0.32];
    o.hd = [0.05, sin(T * 1.1) * 0.12, sin(T * 2.2) * 0.12];
    o.bx = sin(T * 2.2) * 0.035;
    o.shut = part(T, 6, 2) === 1;
    o.mouth = part(T, 6, 2) ? chew(T * 0.5) : 1;
  },
  pet(o, T) {
    o.tr = 0.55;
    o.hy -= 0.08;
    o.L = [-0.6, 0.2];
    o.R = [-1.15 + sin(T * 4) * 0.2, -0.05];
    o.hd = [0.1, 0, sin(T * 2) * 0.1];
    o.smile = 1.5;
  },
};
export const POSES = Object.keys(POSE);
