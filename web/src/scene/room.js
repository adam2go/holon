// One room: furniture, things on the walls, lights. The people are in people.js
import { tr } from '../i18n.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex, FAM, FONT, std } from './kit.js';
import { K, SPOT } from './nav.js';

const E = Math.PI / 2;
export const DESK_Y = -1.02;
export const THEMES = [
  ['#2f7468', '#e59a86', '#f3d9cd'],
  ['#3f5288', '#efb765', '#dfe4f3'],
  ['#b0573f', '#7fb0a5', '#f1ddc8'],
  ['#7b4d70', '#e3aebd', '#efe0ea'],
  ['#45708f', '#e2926f', '#dbe7ee'],
  ['#66763f', '#d9a08a', '#ece6cf'],
];
const fit = (g, t, w) => {
  if (g.measureText(t).width <= w) return t;
  while (t && g.measureText(t + '…').width > w) t = t.slice(0, -1);
  return t.trimEnd() + '…';
};
// Largest font up to `size` that keeps the text within w
const shrink = (g, t, w, weight, size) => {
  g.font = `${weight} ${size}px ${FONT}`;
  const k = Math.min(1, w / g.measureText(t).width);
  if (k < 1) g.font = `${weight} ${Math.floor(size * k)}px ${FONT}`;
};
// Two short lines for a sticky note: whole words when the text has spaces, a few characters otherwise
const chunk = (t) => {
  if (/^[\x00-\u024f]+$/.test(t)) {
    const L = [''];
    for (const x of t.split(/\s+/)) {
      const one = (L[L.length - 1] + ' ' + x).trim();
      if (one.length <= 9 || !L[L.length - 1]) L[L.length - 1] = one;
      else if (L.push(x) > 2) break;
    }
    return L.slice(0, 2);
  }
  const s = t.replace(/[「」《》（）()\s:：]/g, '');
  return /^[\x00-\xff]+/.test(s) && s.match(/^[\x00-\xff]+/)[0].length > 5 ? [s.slice(0, 6), s.slice(6, 12)] : [s.slice(0, 4), s.slice(4, 8)];
};

export const shared = {
  floor: null,
  coffee: std('#5b3722', { roughness: 0.25, clearcoat: 1 }),
  glass: std('#ffffff', { transparent: true, opacity: 0.3, roughness: 0.05, clearcoat: 1, depthWrite: false }),
};
export function makeRoom(theme, name) {
  const root = new THREE.Group(),
    room = new THREE.Group();
  root.add(room);
  const [cWall, cSofa, cRug] = THEMES[theme % THEMES.length],
    mats = [];
  const m = (c, o) => {
    const x = std(c, o);
    mats.push([x, x.color.clone(), x.emissiveIntensity]);
    return x;
  };
  const M = {
    wall: m('#fffaf2', { roughness: 0.9, clearcoat: 0, emissive: '#ffe9d2', emissiveIntensity: 0.3 }),
    wall2: m(cWall, { roughness: 0.9, clearcoat: 0 }),
    cap: m('#ffffff'),
    wood: m('#d9a873'),
    top: m('#fdfcf8', { roughness: 0.4 }),
    dark: m('#30343d'),
    metal: m('#c9ced2', { metalness: 0.5, roughness: 0.35 }),
    sofa: m(cSofa, { roughness: 0.95, clearcoat: 0 }),
    rug: m(cRug, { roughness: 1, clearcoat: 0 }),
    leaf: m('#3d8f5f'),
    leaf2: m('#57a872'),
    pot: m('#f7f6f2'),
    paper: m('#ffffff', { roughness: 0.9, clearcoat: 0 }),
    yellow: m('#f6b92f', { roughness: 0.45 }),
    glass: shared.glass,
    bean: shared.coffee,
  };
  const put = (geo, mat, x, y, z, parent = room) => {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    parent.add(o);
    return o;
  };
  const box = (w, h, d, mat, x, y, z, r = 0.04, parent = room) =>
    put(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.05, h / 2.05, d / 2.05)), mat, x, y + h / 2, z, parent);
  const cyl = (r1, r2, h, mat, x, y, z, parent = room) => put(new THREE.CylinderGeometry(r1, r2, h, 32), mat, x, y + h / 2, z, parent);
  const flat = (o) => {
    o.castShadow = false;
    return o;
  };

  // Base and floor, with the project name on the front
  box(14.9, 0.94, 10.3, M.cap, 0, DESK_Y, -0.3, 0.16);
  const plate = canvasTex(1024, 88, (g, w, h) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#8a9a97';
    g.font = `600 56px ${FONT}`;
    g.textBaseline = 'middle';
    g.fillText(name, 12, h / 2 + 2);
  });
  flat(put(new THREE.PlaneGeometry(6.6, 0.567), m('#ffffff', { map: plate }), -3.75, -0.54, 4.853));
  shared.floor ||= canvasTex(1792, 1280, (g, w, h) => {
    g.fillStyle = '#ecca9f';
    g.fillRect(0, 0, w, h);
    let sd = 7;
    const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    for (let y = 0; y < h; y += 64)
      for (let x = -rnd() * 300; x < w;) {
        const l = 260 + rnd() * 260,
          k = rnd();
        g.fillStyle = `hsl(${31 + k * 4} ${56 + k * 10}% ${74 + k * 6}%)`;
        g.fillRect(x, y, l - 2, 62);
        x += l;
      }
  });
  const fl = flat(put(new THREE.PlaneGeometry(14.4, 9.8), m('#ffffff', { map: shared.floor, roughness: 0.55, clearcoat: 0.25 }), 0, -0.055, -0.3));
  fl.rotation.x = -E;

  // Walls
  const H = 2.75,
    WX = -7.1,
    WZ = -5.1,
    wallW = (z0, z1, y0, y1) => box(0.18, y1 - y0, z1 - z0, M.wall, WX, y0 - 0.05, (z0 + z1) / 2, 0.02);
  wallW(-5.19, 0.8, 0, H);
  wallW(3.9, 4.6, 0, H);
  wallW(0.8, 3.9, 0, 0.85);
  wallW(0.8, 3.9, 2.35, H);
  for (const z of [0.83, 2.35, 3.87]) box(0.1, 1.5, 0.07, M.cap, WX, 0.8, z, 0.02);
  box(0.1, 0.07, 3.1, M.cap, WX, 1.56, 2.35, 0.02);
  box(0.42, 0.07, 3.3, M.cap, WX + 0.12, 0.8, 2.35, 0.03);
  box(14.38, H, 0.18, M.wall2, 0, -0.05, WZ, 0.02);
  box(14.42, 0.09, 0.22, M.cap, 0, H - 0.07, WZ, 0.03);
  box(0.22, 0.09, 9.8, M.cap, WX, H - 0.07, -0.3, 0.03);
  box(14.2, 0.14, 0.05, M.cap, 0, -0.05, WZ + 0.11, 0.02);
  box(0.05, 0.14, 9.7, M.cap, WX + 0.11, -0.05, -0.3, 0.02);

  // Four desks: the stool and the dot behind the screen take the colour of whoever sits there
  const desks = [0, 1, 2, 3].map((i) => {
    const s = SPOT['desk' + i],
      g = new THREE.Group();
    g.position.set(s.x, 0, s.z + 1);
    g.scale.setScalar(K);
    room.add(g);
    const seatM = m('#d5dad6', { roughness: 0.9 });
    box(1.9, 0.08, 0.86, M.top, 0, 0.64, 0, 0.04, g);
    for (const x of [-0.84, 0.84]) for (const z of [-0.33, 0.33]) cyl(0.03, 0.022, 0.64, M.wood, x, 0, z, g);
    const lap = new THREE.Group();
    lap.position.set(0, 0.725, -0.02);
    g.add(lap);
    lap.userData.dyn = true;
    box(0.6, 0.025, 0.38, M.metal, 0, 0, -0.06, 0.012, lap);
    const lid = new THREE.Group();
    lid.position.set(0, 0.02, 0.13);
    lid.rotation.x = 0.3;
    lap.add(lid);
    box(0.6, 0.38, 0.022, M.metal, 0, 0, 0, 0.012, lid);
    flat(put(new THREE.CircleGeometry(0.045, 24), seatM, 0, 0.19, 0.0125, lid));
    cyl(0.09, 0.1, 0.03, M.dark, 0.74, 0.72, -0.18, g);
    cyl(0.014, 0.014, 0.42, M.dark, 0.74, 0.74, -0.18, g);
    const bulb = std('#fff6e0', { emissive: '#ffd9a0', emissiveIntensity: 0.05 });
    put(new THREE.SphereGeometry(0.1, 24, 18), bulb, 0.74, 1.22, -0.18, g);
    if (i === 0) {
      box(0.34, 0.05, 0.26, M.sofa, -0.66, 0.72, 0.05, 0.015, g);
      box(0.3, 0.05, 0.24, M.paper, -0.65, 0.77, 0.06, 0.015, g);
    }
    if (i === 1) cyl(0.065, 0.055, 0.13, M.wall2, -0.62, 0.72, 0.08, g);
    if (i === 2) cyl(0.07, 0.05, 0.13, M.yellow, -0.66, 0.72, 0.05, g);
    if (i === 3)
      for (let j = 0; j < 3; j++)
        box(
          0.11,
          0.11,
          0.11,
          [M.sofa, M.yellow, M.paper][j],
          -0.7 + (j % 2) * 0.13 + (j === 2 ? 0.06 : 0),
          0.72 + (j === 2 ? 0.11 : 0),
          0.05,
          0.02,
          g,
        );
    cyl(0.25, 0.23, 0.08, seatM, 0, 0.36, -0.82, g);
    cyl(0.03, 0.03, 0.36, M.metal, 0, 0, -0.82, g);
    cyl(0.2, 0.2, 0.03, M.metal, 0, -0.05, -0.82, g);
    const mug = new THREE.Group();
    mug.position.set(0.42, 0.72, 0.2);
    mug.userData.dyn = true;
    g.add(mug);
    const cof = put(new THREE.CylinderGeometry(0.066, 0.06, 0.17, 20).translate(0, 0.085, 0), shared.coffee, 0, 0.008, 0, mug);
    put(new THREE.CylinderGeometry(0.08, 0.072, 0.2, 24, 1, true).translate(0, 0.1, 0), shared.glass, 0, 0, 0, mug).castShadow = false;
    cof.userData.keep = true;
    mug.visible = false;
    return { bulb, seat: mats.find((x) => x[0] === seatM), lap, mug, cof };
  });

  // Whiteboard
  const boardTex = canvasTex(1152, 512);
  box(4.3, 1.92, 0.08, M.wood, -2.9, 0.62, WZ + 0.13, 0.03);
  flat(put(new THREE.PlaneGeometry(4.14, 1.76), m('#ffffff', { map: boardTex, roughness: 0.35 }), -2.9, 1.58, WZ + 0.18));
  const drawBoard = (cols, cards) => {
    const { g, w, h } = boardTex.userData;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    const n = [0, 0, 0];
    cols.forEach((t, i) => {
      g.font = `600 38px ${FONT}`;
      g.fillStyle = '#59656a';
      g.fillText(t, (w * (i + 0.5)) / 3, 56);
      if (i) {
        g.fillStyle = '#dfe5e4';
        g.fillRect((w * i) / 3 - 2, 30, 4, h - 60);
      }
    });
    for (const c of cards) {
      const k = n[c.col]++;
      if (k > 8) continue;
      const x = (w * c.col) / 3 + 74 + (k % 3) * 118,
        y = 138 + Math.floor(k / 3) * 128;
      g.save();
      g.translate(x, y);
      g.rotate((((k * 7) % 3) - 1) * 0.025);
      g.fillStyle = c.color || FAM[c.f] || FAM.host;
      g.globalAlpha = c.col === 2 ? 0.42 : 1;
      g.fillRect(-54, -54, 108, 108);
      g.globalAlpha = 1;
      g.fillStyle = c.f === 'you' ? '#26324d' : '#fff';
      const [a, b] = chunk(c.t);
      shrink(g, b?.length > a.length ? b : a, 96, 600, 24);
      g.fillText(fit(g, a, 104), 0, b ? -6 : 8);
      if (b) g.fillText(fit(g, b, 104), 0, 26);
      g.restore();
    }
    boardTex.needsUpdate = true;
  };

  // The rules on the wall
  const ruleTex = canvasTex(512, 640);
  box(0.07, 1.46, 1.18, M.wood, WX + 0.13, 0.86, -3.05, 0.02);
  const rule = flat(put(new THREE.PlaneGeometry(1.06, 1.34), m('#ffffff', { map: ruleTex }), WX + 0.172, 1.59, -3.05));
  rule.rotation.y = E;
  const drawRules = (list) => {
    const { g, w, h } = ruleTex.userData;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'left';
    g.fillStyle = list.length ? '#26324d' : '#b6c0be';
    const head = list.length ? tr('Ask me first') : tr('No rules yet');
    shrink(g, head, w - 100, 700, 76);
    g.fillText(head, 56, 128);
    g.font = `500 38px ${FONT}`;
    g.fillStyle = '#59656a';
    list.slice(0, 6).forEach((t, i) => g.fillText(fit(g, t.replace(/[（(].*/, ''), w - 90), 56, 222 + i * 68));
    ruleTex.needsUpdate = true;
  };

  // The results shelf: things made recently
  const rackG = new THREE.Group();
  rackG.position.set(1.4, 0, WZ + 0.42);
  rackG.rotation.y = -E;
  rackG.scale.setScalar(1.15);
  room.add(rackG);
  for (const y of [0.32, 0.78, 1.24]) box(0.5, 0.05, 1.5, M.wood, 0, y, 0, 0.02, rackG);
  for (const z of [-0.72, 0.72]) box(0.5, 1.32, 0.05, M.wood, 0, -0.03, z, 0.02, rackG);
  const boxes = [
    [1.29, -0.38],
    [1.29, 0.02],
    [0.83, 0.3],
    [0.83, -0.3],
    [0.37, 0.2],
    [0.37, -0.32],
  ].map(([y, z]) => {
    const g = new THREE.Group(),
      c = m('#1c7f86');
    g.position.set(0, y, z);
    g.userData.dyn = true;
    g.visible = false;
    rackG.add(g);
    box(0.34, 0.26, 0.34, c, 0, 0, 0, 0.03, g);
    box(0.35, 0.265, 0.07, M.paper, 0, 0, 0, 0.02, g);
    return { g, c: mats[mats.length - 1] };
  });

  // Meeting table: papers lie on it when there are discussions
  const hd = new THREE.Group();
  hd.position.set(3.75, 0, -1.6);
  hd.scale.setScalar(1.16);
  room.add(hd);
  cyl(0.98, 0.98, 0.09, M.top, 0, 0.62, 0, hd);
  cyl(0.09, 0.09, 0.62, M.wood, 0, 0, 0, hd);
  cyl(0.46, 0.5, 0.05, M.wood, 0, -0.05, 0, hd);
  for (let i = 0; i < 4; i++) {
    const a = 0.5 + i * E;
    cyl(0.24, 0.22, 0.07, M.sofa, Math.cos(a) * 1.32, 0.32, Math.sin(a) * 1.32, hd);
    cyl(0.03, 0.03, 0.33, M.metal, Math.cos(a) * 1.32, 0, Math.sin(a) * 1.32, hd);
    cyl(0.17, 0.17, 0.03, M.metal, Math.cos(a) * 1.32, -0.05, Math.sin(a) * 1.32, hd);
  }
  const papers = new THREE.Group();
  papers.userData.dyn = true;
  hd.add(papers);
  for (const [x, z, r] of [
    [-0.3, -0.1, 0.3],
    [0.22, 0.16, -0.25],
    [0.05, -0.42, 0.1],
  ]) {
    const o = box(0.42, 0.015, 0.54, M.paper, x, 0.71, z, 0.005, papers);
    o.rotation.y = r;
  }
  box(0.03, 0.03, 0.34, M.yellow, 0.5, 0.72, -0.12, 0.012, papers).rotation.y = 0.6;

  // Your door: the sign lights up when something waits for you
  const dg = new THREE.Group();
  dg.position.set(5.75, 0, WZ + 0.1);
  dg.scale.set(1.08, 1, 1.08);
  room.add(dg);
  const doorM = std('#f6b92f', { roughness: 0.45, emissive: '#ffb21a', emissiveIntensity: 0 });
  box(1.42, 2.36, 0.12, M.cap, 0, -0.05, 0.02, 0.03, dg);
  box(1.16, 2.2, 0.1, doorM, 0, -0.02, 0.06, 0.03, dg);
  put(new THREE.SphereGeometry(0.055, 20, 14), M.metal, 0.42, 1.05, 0.16, dg);
  for (const y of [0.28, 1.2]) box(0.8, 0.7, 0.03, doorM, 0, y, 0.105, 0.02, dg);
  flat(box(1.3, 0.03, 0.8, M.dark, 0, -0.05, 0.85, 0.015, dg));
  const signTex = canvasTex(384, 160),
    signM = std('#ffffff', { map: signTex });
  flat(put(new THREE.PlaneGeometry(0.98, 0.41), signM, 0, 2.47, 0.16, dg));
  const drawSign = (n) => {
    const { g, w, h } = signTex.userData;
    g.fillStyle = n ? '#26324d' : '#e6e9e6';
    g.fillRect(0, 0, w, h);
    g.fillStyle = n ? '#ffd15c' : '#7d888a';
    const text = n ? tr('For you: {0}', n) : tr('All clear');
    shrink(g, text, w - 56, 700, 84);
    g.textAlign = 'center';
    g.fillText(text, w / 2, 110);
    signTex.needsUpdate = true;
  };

  // Lounge
  const rug = flat(cyl(2.35, 2.35, 0.03, M.rug, 4.6, -0.05, 2.7));
  rug.scale.z = 0.76;
  const sf = new THREE.Group();
  sf.position.set(4.5, 0, 1.38);
  sf.scale.setScalar(K);
  room.add(sf);
  box(3.1, 0.34, 0.86, M.sofa, 0, 0.08, 0.05, 0.14, sf);
  box(3.1, 0.62, 0.26, M.sofa, 0, 0.3, -0.38, 0.12, sf);
  for (const x of [-1.52, 1.52]) box(0.26, 0.52, 0.9, M.sofa, x, 0.08, 0.03, 0.12, sf);
  cyl(0.62, 0.62, 0.07, M.top, 4.2, 0.4, 3.35);
  cyl(0.06, 0.06, 0.4, M.wood, 4.2, 0, 3.35);
  cyl(0.08, 0.065, 0.14, M.yellow, 4.05, 0.47, 3.25);
  box(0.36, 0.04, 0.26, M.wall2, 4.4, 0.47, 3.45, 0.01);
  cyl(0.42, 0.35, 0.42, M.leaf2, 6.35, -0.05, 3.3);
  const plant = (x, z, k) => {
    cyl(0.26 * k, 0.19 * k, 0.4 * k, M.pot, x, -0.05, z);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4,
        r = 0.13 * k + (i % 3) * 0.05 * k,
        l = put(
          new THREE.SphereGeometry(0.2 * k, 16, 12),
          i % 2 ? M.leaf : M.leaf2,
          x + Math.cos(a) * r,
          (0.62 + (i % 4) * 0.2) * k,
          z + Math.sin(a) * r,
        );
      l.scale.set(0.55, 1.35, 0.32);
      l.rotation.set(Math.sin(a) * 0.5, -a, Math.cos(a) * 0.5);
    }
  };
  plant(6.6, -0.5, 1.2);
  plant(-6.45, 4.1, 1.05);
  plant(-6.4, -0.6, 1.1);
  box(0.09, 0.78, 3.2, m('#ffffff', { transparent: true, opacity: 0.34, roughness: 0.1 }), 1.3, -0.05, 2.95, 0.03);
  box(0.13, 0.05, 3.24, M.wood, 1.3, 0.72, 2.95, 0.02);

  // Coffee bar: on the left wall, the machine at the far end
  const cb = new THREE.Group();
  cb.position.set(-6.78, -0.05, -3.35);
  room.add(cb);
  box(0.5, 0.8, 1.86, M.wood, 0, 0, 0, 0.03, cb);
  box(0.58, 0.06, 1.94, M.top, 0, 0.8, 0, 0.02, cb);
  for (const z of [-0.46, 0.46]) box(0.02, 0.6, 0.84, M.top, 0.255, 0.1, z, 0.02, cb);
  box(0.4, 0.5, 0.42, M.dark, -0.02, 0.86, -0.62, 0.06, cb);
  box(0.12, 0.05, 0.3, M.metal, 0.2, 1.2, -0.62, 0.02, cb);
  box(0.2, 0.03, 0.32, M.metal, 0.22, 0.87, -0.62, 0.01, cb);
  cyl(0.05, 0.042, 0.1, M.yellow, 0.23, 0.9, -0.62, cb);
  for (const [z, c] of [
    [-0.2, M.sofa],
    [-0.05, M.top],
    [0.1, M.wall2],
  ])
    cyl(0.055, 0.046, 0.11, c, 0.08, 0.86, z, cb);
  cyl(0.1, 0.1, 0.24, M.glass, 0.02, 0.86, 0.6, cb);
  cyl(0.085, 0.085, 0.15, M.bean, 0.02, 0.87, 0.6, cb);

  // Filing cabinet: earlier conversations. A record player on top
  const cab = new THREE.Group();
  cab.position.set(3.1, -0.05, WZ + 0.4);
  room.add(cab);
  box(1.06, 1.16, 0.56, M.sofa, 0, 0, 0, 0.05, cab);
  for (const y of [0.08, 0.44, 0.8]) {
    box(0.94, 0.31, 0.03, M.top, 0, y, 0.285, 0.03, cab);
    box(0.24, 0.04, 0.04, M.metal, 0, y + 0.18, 0.31, 0.015, cab);
  }
  box(0.62, 0.12, 0.44, M.wood, -0.12, 1.16, 0, 0.03, cab);
  const disc = new THREE.Group();
  disc.position.set(-0.17, 1.3, 0);
  disc.userData.dyn = true;
  cab.add(disc);
  put(new THREE.CylinderGeometry(0.18, 0.18, 0.012, 40), M.dark, 0, 0, 0, disc);
  put(new THREE.CylinderGeometry(0.06, 0.06, 0.016, 24), M.yellow, 0, 0, 0, disc);
  put(new THREE.BoxGeometry(0.015, 0.018, 0.1), M.paper, 0.1, 0, 0, disc);
  box(0.02, 0.02, 0.26, M.metal, 0.09, 1.31, 0.02, 0.008, cab).rotation.y = 0.35;

  // Easel: generated pictures hang here
  const ez = new THREE.Group();
  ez.position.set(0.3, -0.05, 3.3);
  ez.rotation.y = 0.42;
  room.add(ez);
  for (const [x, z, r] of [
    [-0.3, 0.1, 0.1],
    [0.3, 0.1, -0.1],
  ])
    box(0.05, 1.5, 0.05, M.wood, x, 0, z, 0.02, ez).rotation.z = r;
  box(0.05, 1.45, 0.05, M.wood, 0, 0, -0.26, 0.02, ez).rotation.x = 0.22;
  box(0.86, 0.05, 0.12, M.wood, 0, 0.62, 0.15, 0.02, ez);
  const picTex = canvasTex(400, 300, (g, w, h) => {
    g.fillStyle = '#fffdf8';
    g.fillRect(0, 0, w, h);
  });
  box(0.92, 0.7, 0.04, M.top, 0, 0.67, 0.15, 0.015, ez);
  for (const d of [1, -1]) {
    const o = flat(
      put(new THREE.PlaneGeometry(0.84, 0.63), m('#ffffff', { map: picTex, roughness: 0.8, clearcoat: 0 }), 0, 1.02, 0.15 + d * 0.022, ez),
    );
    if (d < 0) o.rotation.y = Math.PI;
  }
  const paint = () => {
    const { g, w, h } = picTex.userData;
    const r = Math.random;
    g.globalAlpha = 0.85;
    g.strokeStyle = [cWall, cSofa, '#f6b92f', '#3d8f5f', '#6a5fd6', '#e8613a'][(r() * 6) | 0];
    g.lineWidth = 10 + r() * 26;
    g.lineCap = 'round';
    g.beginPath();
    const x = r() * w;
    const y = r() * h;
    g.moveTo(x, y);
    g.quadraticCurveTo(x + r() * 90, y - 60 + r() * 60, x + 60 + r() * 120, y + r() * 50);
    g.stroke();
    g.globalAlpha = 1;
    picTex.needsUpdate = true;
  };
  const hang = (img) => {
    const { g, w, h } = picTex.userData;
    const k = Math.max(w / img.width, h / img.height);
    g.globalAlpha = 1;
    g.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k);
    picTex.needsUpdate = true;
  };

  // Wall clock: shows the real time
  const ck = new THREE.Group();
  ck.position.set(0.3, 2.12, WZ + 0.12);
  room.add(ck);
  put(new THREE.CylinderGeometry(0.31, 0.31, 0.06, 44), M.wood, 0, 0, 0, ck).rotation.x = E;
  put(new THREE.CylinderGeometry(0.27, 0.27, 0.062, 44), M.top, 0, 0, 0.004, ck).rotation.x = E;
  for (let i = 0; i < 12; i++)
    box(0.016, i % 3 ? 0.03 : 0.055, 0.01, M.dark, Math.sin((i * E) / 3) * 0.225, Math.cos((i * E) / 3) * 0.225 - 0.02, 0.037, 0.004, ck).rotation.z =
      (-i * E) / 3;
  const hand = (l, w) => {
    const g = new THREE.Group();
    g.position.z = 0.045;
    g.userData.dyn = true;
    ck.add(g);
    put(new THREE.BoxGeometry(w, l, 0.01).translate(0, l / 2 - 0.02, 0), M.dark, 0, 0, 0, g);
    return g;
  };
  const hands = [hand(0.15, 0.028), hand(0.22, 0.018)];

  // Everything that never moves is merged per material, so six rooms still draw smoothly
  room.updateMatrixWorld(true);
  const groups = new Map(),
    bake = (node, base) => {
      const inv = base.matrixWorld.clone().invert(),
        map = new Map(),
        gone = [];
      (function walk(o) {
        if (o !== base && o.userData.dyn) {
          if (!groups.has(o)) {
            groups.set(o, 1);
            bake(o, o);
          }
          return;
        }
        if (o.isMesh && !o.userData.keep) {
          const k = o.material.uuid + o.castShadow;
          if (!map.has(k)) map.set(k, { mat: o.material, cs: o.castShadow, geos: [] });
          const ge = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
          map.get(k).geos.push(ge.applyMatrix4(inv.clone().multiply(o.matrixWorld)));
          gone.push(o);
        }
        o.children.slice().forEach(walk);
      })(node);
      for (const o of gone) o.removeFromParent();
      for (const { mat, cs, geos } of map.values()) {
        const o = new THREE.Mesh(mergeGeometries(geos), mat);
        o.castShadow = cs;
        o.receiveShadow = true;
        base.add(o);
      }
    };
  bake(room, room);

  const anchor = {
    board: [-2.9, 2.35, WZ + 0.2],
    door: [5.8, 2.95, WZ + 0.3],
    rack: [1.4, 1.95, WZ + 0.45],
    host: [0, 0, 0],
    table: [3.75, 1.25, -1.6],
    rules: [WX + 0.2, 2.5, -3.05],
    cabinet: [3.1, 1.75, WZ + 0.45],
    coffee: [-6.7, 1.5, -4.0],
    easel: [0.3, 1.75, 3.3],
    clock: [0.3, 2.5, WZ + 0.2],
  };
  const aim = {
    board: [-2.9, 1.5, WZ, 2.7],
    door: [5.2, 1.25, -4, 2.6],
    rack: [1.5, 0.95, -4.4, 2.4],
    table: [3.75, 0.8, -1.6, 2.6],
    rules: [WX, 1.55, -3.05, 1.9],
    cabinet: [3.1, 0.95, -4.5, 2.2],
    coffee: [-6.5, 0.9, -3.4, 2.4],
    easel: [0.1, 0.95, 3.5, 2.1],
  };
  const proxy = (k, w, h, d, x, y, z) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
    o.position.set(x, y, z);
    o.userData.key = k;
    root.add(o);
    return o;
  };
  const picks = [
    proxy('board', 4.3, 2, 0.3, -2.9, 1.55, WZ + 0.15),
    proxy('door', 1.5, 2.8, 0.5, 5.75, 1.3, WZ + 0.2),
    proxy('rack', 1.8, 1.6, 0.7, 1.4, 0.75, WZ + 0.42),
    proxy('table', 2.4, 1, 2.4, 3.75, 0.5, -1.6),
    proxy('rules', 0.3, 1.5, 1.2, WX + 0.15, 1.59, -3.05),
    proxy('player', 0.7, 0.4, 0.5, 2.98, 1.3, WZ + 0.4),
    proxy('cabinet', 1.1, 1.1, 0.6, 3.1, 0.5, WZ + 0.4),
    proxy('coffee', 0.6, 1.4, 1.95, -6.78, 0.65, -3.35),
    proxy('easel', 0.9, 1.5, 0.6, 0.3, 0.75, 3.3),
    ...[0, 1, 2, 3].map((i) => proxy('seat:' + i, 2.3, 1.1, 1.9, SPOT['desk' + i].x, 0.5, SPOT['desk' + i].z + 0.6)),
  ];
  const shell = proxy('room', 14.9, 3.4, 10.3, 0, 0.7, -0.3);

  let lit = -1;
  const cache = {};
  const changed = (k, v) => {
    const s = JSON.stringify(v);
    if (cache[k] === s) return false;
    cache[k] = s;
    return true;
  };
  const SLOTS = [
    [1.29, -0.38],
    [1.29, 0.02],
    [0.83, 0.3],
    [0.83, -0.3],
    [0.37, 0.2],
    [0.37, -0.32],
  ];
  return {
    root,
    picks,
    shell,
    anchor,
    aim,
    desks,
    paint,
    hang,
    lit: 1,
    litGoal: 1,
    night: 0,
    spin: false, // Whether the record is spinning
    slot(i) {
      const [y, z] = SLOTS[i] || SLOTS[0];
      return new THREE.Vector3(1.4 - z * 1.15, y * 1.15 + 0.15, WZ + 0.42);
    },
    // Repaint the walls and the shelf only when they change. Returns what is new: a letter, a parcel
    draw(v) {
      const news = [];
      const first = !('door' in cache);
      const was = +cache.door || 0;
      if (changed('board', [v.cols, v.board])) drawBoard(v.cols, v.board);
      if (changed('rules', v.rules)) drawRules(v.rules);
      if (changed('door', v.door)) {
        drawSign(v.door);
        doorM.userData.on = v.door > 0;
        if (!first && v.door > was) news.push({ k: 'letter' });
      }
      if (v.fresh && changed('fresh', v.fresh.id) && !first) news.push({ k: 'parcel', f: v.fresh.f, by: v.fresh.by });
      papers.visible = v.talks > 0;
      boxes.forEach((b, i) => {
        b.g.visible = i < v.rack.length;
        if (i < v.rack.length) b.c[1].set(v.rack[i] || '#cda97a');
      });
      return news;
    },
    seat(i, color, fill) {
      const d = desks[i];
      if (!d) return;
      d.seat[1].set(color || '#d5dad6');
      d.lap.visible = !!color;
      d.mug.visible = fill != null;
      if (fill != null) {
        d.cof.scale.y = Math.max(0.02, fill);
        d.cof.visible = fill > 0.02;
      }
    },
    // busy: which desk lamps should be on
    tick(clock, dt, busy) {
      lit = lit < 0 || dt > 0.5 ? this.litGoal : lit + (this.litGoal - lit) * Math.min(1, dt * 4);
      const N = this.night;
      desks.forEach((d, i) => {
        d.bulb.emissiveIntensity = busy.has(i) ? 0.6 + N * 2.6 : 0.03;
      });
      if (this.spin) disc.rotation.y -= dt * 3.4;
      const now = new Date();
      hands[0].rotation.z = -((now.getHours() % 12) + now.getMinutes() / 60) * (E / 3);
      hands[1].rotation.z = -(now.getMinutes() + now.getSeconds() / 60) * (E / 15);
      doorM.emissiveIntensity = doorM.userData.on ? 0.22 + N * 0.35 + Math.sin(clock * 2.4) * 0.12 : 0;
      if (Math.abs(lit - this.lit) > 0.001 || N !== this.nightWas || !this.painted) {
        for (const [x, c, e] of mats) {
          x.color.setRGB(c.r * (0.5 + 0.5 * lit), c.g * (0.57 + 0.43 * lit), c.b * (0.68 + 0.32 * lit));
          x.emissiveIntensity = e * lit * (1 - N * 0.75);
        }
        doorM.color.set('#f6b92f').multiplyScalar(0.6 + 0.4 * lit);
        this.painted = true;
      }
      this.lit = lit;
      this.nightWas = N;
    },
    dispose() {
      root.traverse((o) => {
        if (o.isMesh) o.geometry.dispose();
      });
      for (const [x] of mats) x.dispose();
      for (const t of [plate, boardTex, ruleTex, signTex, picTex]) t.dispose();
    },
  };
}
