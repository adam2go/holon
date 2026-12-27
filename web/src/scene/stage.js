// One desk with a small room for each project. The camera zooms continuously: desk → room → one thing in the room
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Bubble } from './bits.js';
import { lookOf, makeDoll } from './figures.js';
import { FAM, std } from './kit.js';
import { Mover, SPOT } from './nav.js';
import { Cat, You } from './party.js';
import { People } from './people.js';
import { DESK_Y, makeRoom } from './room.js';

const E = Math.PI / 2;
// Light through the day: time, desk colour, sun colour and strength, ambient light, how dark, sun height
const SKY = [
  [0, '#2c4746', '#88a8ff', 0.62, 0.3, 0.2, 1, 1],
  [5.4, '#334e4d', '#93aeff', 0.62, 0.3, 0.2, 1, 1],
  [7, '#9ab3a8', '#ffcfa4', 2.1, 0.46, 0.55, 0.25, 0.62],
  [9, '#86aaa2', '#fff1d9', 2.5, 0.55, 0.66, 0, 1],
  [16.2, '#86aaa2', '#ffeed4', 2.5, 0.55, 0.66, 0, 1],
  [18, '#93a79c', '#ffb27c', 2.2, 0.42, 0.5, 0.35, 0.55],
  [19.4, '#35504f', '#8ea9ff', 0.65, 0.3, 0.22, 0.95, 1],
  [24, '#2c4746', '#88a8ff', 0.62, 0.3, 0.2, 1, 1],
].map(([h, t, c, ...r]) => ({ h, t: new THREE.Color(t), c: new THREE.Color(c), r }));
const TILT = {
  uniforms: {
    tDiffuse: { value: null },
    res: { value: new THREE.Vector2(1, 1) },
    amt: { value: 6 },
    focus: { value: 0.5 },
    band: { value: 0.5 },
    vig: { value: 0.16 },
    low: { value: 1 },
  },
  vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 res; uniform float amt, focus, band, vig, low; varying vec2 u;
void main(){ float d = smoothstep(band, 1.25, abs(u.y - focus) * 2.), r = d * amt * (u.y < focus ? low : 1.); vec4 c = vec4(0.); if (r < .4) c = texture2D(tDiffuse, u); else { for (int i = 0; i < 22; i++) { float k = float(i) + .5, a = k * 2.39996; c += texture2D(tDiffuse, u + vec2(cos(a), sin(a)) * sqrt(k / 22.) * r / res); } c /= 22.; } vec2 q = u - .5; c.rgb *= 1. - vig * smoothstep(.25, .95, dot(q, q) * 2.4); c.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .009 * (c.rgb + .04); gl_FragColor = c; }`,
};

export function createStage(canvas, onNews = () => {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 400),
    DIR = new THREE.Vector3(1, 0.93, 1).normalize(),
    YAW = Math.PI / 4,
    PITCH = Math.asin(DIR.y);
  scene.background = new THREE.Color('#a9cfc6');
  const pm = new THREE.PMREMGenerator(renderer),
    env = new THREE.Scene();
  env.background = new THREE.Color('#b4bfbd');
  for (const [c, i, w, h, x, y, z] of [
    ['#ffffff', 3.2, 9, 9, 0, 9, 0],
    ['#fff0d8', 2.4, 5, 7, -9, 4, 3],
    ['#dff1ff', 1.4, 6, 6, 8, 3, 6],
  ]) {
    const p = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }),
    );
    p.position.set(x, y, z);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  scene.environment = pm.fromScene(env, 0.03).texture;
  const hemi = new THREE.HemisphereLight('#ffffff', '#e8c39a', 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1d9', 2.5),
    SUN = new THREE.Vector3(-7.5, 11, 6.5).normalize();
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const lamps = [0, 1, 2, 3, 4, 5].map(() => {
    const l = new THREE.PointLight('#ffc27a', 0, 17, 1.5);
    l.position.y = -50;
    scene.add(l);
    return l;
  });

  const tableM = std('#86aaa2', { roughness: 0.95, clearcoat: 0 }),
    table = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), tableM);
  table.rotation.x = -E;
  table.position.y = DESK_Y;
  table.receiveShadow = true;
  scene.add(table);
  const mk = (geo, mat, x, y, z, p) => {
      const o = new THREE.Mesh(geo, mat);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      p.add(o);
      return o;
    },
    hot = (k, w, h, d, y, p) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
      o.position.y = y;
      o.userData.key = k;
      p.add(o);
      return o;
    };

  const yel = std('#f6b92f', { roughness: 0.45 }),
    white = std('#ffffff', { roughness: 0.9, clearcoat: 0 });

  // The host: there is only one. Stands by the message bar on the desk and hops after you into any room, like a game piece
  const host = makeDoll(lookOf('host'), FAM.host),
    hostBubble = new Bubble(scene),
    you = new You(scene),
    cat = new Cat(scene);
  scene.add(host.root);
  const hostS = host.root.scale.x,
    hp = hot('host', 1, 1.8, 1, 0.8, host.root),
    mp = hot('me', 1, 1.8, 1, 0.8, scene),
    H = {
      at: { k: 'desk' },
      p: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      t: 1,
      n: 1,
      s: 1.7,
      s0: 1.7,
      s1: 1.7,
      face: 0,
      talk: 0,
      init: false,
      m: new Mover(0, 0, 0, 3.1),
      inside: false,
      act: 0,
    };
  const beside = { desk: [1.62, 0.55], door: [-1.75, 0.2], rack: [-1.1, 0.95], sofa: [-0.2, 1.5] };
  // Open spots where the host usually stands: clear of desks and helpers
  const REST = [
    [-2.5, 3.75, YAW - 0.1],
    [2.15, 2.55, YAW - 0.1],
    [5.7, 0.3, YAW - 0.1],
  ];
  // Where the host should be: room coordinates inside a room, desk coordinates outside
  function hostSpot() {
    const a = H.at,
      r = a.room && rooms.get(a.room);
    if (!r) return { p: place3(...bounds.host, DESK_Y), s: bounds.size, f: YAW - 0.25 };
    const o = r.root.position;
    if (a.k === 'front') return { p: new THREE.Vector3(o.x + R.x * 6.6 + D.x * 6, DESK_Y, o.z + R.z * 6.6 + D.z * 6), s: bounds.size, f: YAW - 0.5 };
    const f = a.by && r.people.figs.get(a.by);
    let q = [SPOT.host.x, SPOT.host.z, SPOT.host.face];
    if (f && ![...r.people.kids.values()].some((c) => c.boss === a.by)) {
      const s = SPOT[f.st] || f.m,
        b = beside[(f.st || 'desk').replace(/\d/, '')] || [1.2, 0.8];
      q = [s.x + b[0], s.z + b[1], YAW - 0.35];
    } else if (a.by === 'door') q = [5.4, -0.1, YAW];
    else if (you.room === r.root && a.follow) {
      // Follows you without crowding you
      const far = (s) => Math.hypot(you.m.x - s[0], you.m.z - s[1]);
      if (H.want && !(you.m.still > 0.4 && far(H.want) > 4.4)) q = [H.want[0], H.want[1], YAW - 0.1];
      else [q] = REST.filter((s) => far(s) > 1.3).sort((s, t) => far(s) - far(t));
    }
    H.want = q;
    return { p: new THREE.Vector3(o.x + q[0], 0, o.z + q[1]), s: 1, f: q[2], q, r };
  }
  function hostGo(to) {
    if (JSON.stringify(to) === JSON.stringify(H.at)) return;
    const same = H.inside && to.room === H.at.room && to.k !== 'front';
    H.at = to;
    if (same) return; // Same room: just walk over
    H.want = null;
    H.a.copy(H.p);
    H.s0 = H.s;
    H.inside = false;
    const S = hostSpot();
    H.b.copy(S.p);
    H.s1 = S.s;
    H.n = Math.max(1, Math.min(4, Math.round(S.p.distanceTo(H.p) / 9)));
    H.t = 0;
    onNews({ k: 'hop', n: H.n });
  }

  // You clicked the floor: a ring lights up there
  const ringM = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
  const ringAt = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 40), ringM);
  ringAt.rotation.x = -E;
  ringAt.userData.t = 9;
  ringAt.visible = false;
  scene.add(ringAt);
  let fams = [],
    orderKey = '';

  const comp = new EffectComposer(renderer, new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 })),
    bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.3, 0.6, 1.02),
    tilt = new ShaderPass(TILT);
  comp.addPass(new RenderPass(scene, cam));
  comp.addPass(bloom);
  comp.addPass(tilt);
  comp.addPass(new OutputPass());
  let W = 1,
    Hh = 1,
    order = [],
    dpr = Math.min(2, devicePixelRatio || 1);
  const rooms = new Map(),
    look = { x: 0, y: 0, z: 0, h: 30, l: 0, r: 0, t: 0, b: 0 },
    goal = { ...look },
    bounds = { k: 16, c: 10, size: 1.7, host: [12, 30] };
  let at0 = null,
    key0 = null,
    close = false,
    pads = { l: 0, r: 0, t: 0, b: 0 },
    desk = { l: 0, r: 0, t: 58, b: 108, bar: 560 },
    first = true;
  const v = new THREE.Vector3(),
    ray = new THREE.Raycaster();
  const R = new THREE.Vector3(1, 0, -1).normalize(),
    D = new THREE.Vector3(1, 0, 1).normalize(),
    SIN = Math.sin(PITCH),
    place3 = (u, w, y = 0) => new THREE.Vector3(R.x * u + D.x * w, y, R.z * u + D.z * w),
    place = (o, u, w, y = 0) => o.position.copy(place3(u, w, y));
  const orb = { y: 0, p: 0, gy: 0, gp: 0, drag: 0 },
    ptr = { x: 0, y: 0, on: false },
    sky = { h: 12, want: 12, night: 0 },
    flights = [];
  let hotKey = null;

  // Space one room takes: CW wide to each side, TALL on screen from the roof to the front corner
  const CW = 20.5,
    BACK = 13.5,
    TALL = (BACK + 9.3) * SIN;
  // Desk layout: try rooms per row and keep the one that makes them largest. The signs overlap the front corner to save height
  function layout() {
    const n = Math.max(1, order.length),
      thin = W < 860,
      card = thin ? 66 : 74,
      aw = W - (thin ? 12 : 40),
      ah = Math.max(200, Hh - desk.t - desk.b);
    let k = 0,
      cols = 1;
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c),
        x = Math.max(3, Math.min(aw / (c * CW), (ah - r * card) / (r * TALL), ah / 19));
      if (x > k * 1.12) [k, cols] = [x, c];
    }
    const rows = Math.ceil(n / cols),
      each = TALL * k + card,
      more = Math.max(0, Math.min(44, (ah - rows * each) / (rows + 1))),
      rh = (each + more) / (k * SIN);
    order.forEach((id, i) => {
      const r = Math.floor(i / cols),
        inRow = Math.min(cols, n - r * cols);
      place(rooms.get(id).root, ((i % cols) - (inRow - 1) / 2) * CW, r * rh);
    });
    bounds.k = k;
    bounds.c = (rows * each + (rows - 1) * more) / (2 * k * SIN) - BACK;
    // You and the host stand on either side of the message bar, always the same height on screen
    const px = Math.max(56, Math.min(84, Hh * 0.084)),
      at = (x, y) => [(x - W / 2) / k, bounds.c + (y - desk.t - ah / 2) / (k * SIN)],
      y = thin ? Hh - 82 : Hh - 34,
      off = desk.bar / 2 + px * 0.62;
    bounds.size = px / (k * Math.cos(PITCH) * host.top * hostS);
    bounds.host = at(thin ? W - 44 : W / 2 + off, y);
    you.table = { p: place3(...at(thin ? W - 44 - px : W / 2 - off, y), DESK_Y), s: bounds.size, f: YAW + 0.25 };
    cat.table.copy(place3(...(thin ? at(44, Hh - 128) : at(W / 2 + off + px * 1.15, y - 4)), DESK_Y));
    cat.big = bounds.size * 2.3;
  }
  function aimAt() {
    if (!at0 || !rooms.has(at0)) {
      Object.assign(goal, { x: D.x * bounds.c, y: DESK_Y, z: D.z * bounds.c, h: Hh / (2 * bounds.k) });
    } else {
      const r = rooms.get(at0),
        o = r.root.position,
        fit = (h) => Math.max((h * Hh) / (Hh - pads.t - pads.b), (h * 1.42 * Hh) / (W - pads.l - pads.r));
      // The camera leans a little towards you as you walk
      if (!key0) Object.assign(goal, { x: o.x + you.m.x * 0.13, y: 0.75, z: o.z + you.m.z * 0.13, h: fit(6.4) });
      else if (/^(agent|kid):/.test(key0)) {
        const f = key0.startsWith('kid:') ? r.people.kids.get(key0.slice(4)) : r.people.figs.get(key0.slice(6));
        if (f)
          Object.assign(goal, {
            x: o.x + f.root.position.x + (close ? 0.5 : 0),
            y: close ? 1.25 : 0.95,
            z: o.z + f.root.position.z + (close ? 0.3 : 0),
            h: fit(close ? 2.9 : 2.15),
          });
      } else if (r.aim[key0]) {
        const [x, y, z, h] = r.aim[key0];
        Object.assign(goal, { x: o.x + x, y, z: o.z + z, h: fit(h) });
      }
    }
    Object.assign(goal, { l: pads.l, r: pads.r, t: pads.t, b: pads.b });
  }
  function camera(dt) {
    // The model turns slightly with the mouse; hold and drag to look around
    const s = Math.min(1, dt * 6),
      px = ptr.on ? ptr.x * 0.05 : 0,
      py = ptr.on ? ptr.y * 0.025 : 0;
    if (!orb.drag) {
      orb.gy *= Math.exp(-dt * 1.1);
      orb.gp *= Math.exp(-dt * 1.1);
    }
    orb.y += (orb.gy + px - orb.y) * (orb.drag ? Math.min(1, dt * 18) : s);
    orb.p += (orb.gp + py - orb.p) * (orb.drag ? Math.min(1, dt * 18) : s);
    const ya = YAW - orb.y,
      pi = PITCH + orb.p;
    DIR.set(Math.sin(ya) * Math.cos(pi), Math.sin(pi), Math.cos(ya) * Math.cos(pi));
    const u = (2 * look.h) / Hh,
      dx = ((look.r - look.l) / 2) * u,
      dy = ((look.t - look.b) / 2) * u;
    cam.left = (-W / 2) * u + dx;
    cam.right = (W / 2) * u + dx;
    cam.top = look.h + dy;
    cam.bottom = -look.h + dy;
    cam.position.set(look.x + DIR.x * 150, look.y + DIR.y * 150, look.z + DIR.z * 150);
    cam.lookAt(look.x, look.y, look.z);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const e = Math.min(66, Math.max(9, Math.max(look.h / SIN, (look.h * W) / Hh) * 1.18)),
      c = sun.shadow.camera;
    sun.target.position.set(look.x, 0, look.z);
    sun.position.copy(sun.target.position).addScaledVector(SUN, 90);
    if (Math.abs(c.right - e) > 0.05) {
      Object.assign(c, { left: -e, right: e, top: e, bottom: -e, near: 1, far: 220 });
      c.updateProjectionMatrix();
    }
  }
  function light(dt) {
    let d = sky.want - sky.h;
    if (Math.abs(d) > 12) d -= Math.sign(d) * 24;
    sky.h = (sky.h + (dt > 0.5 ? d : d * Math.min(1, dt * 2.6)) + 24) % 24;
    let i = 0;
    while (SKY[i + 1].h <= sky.h && i < SKY.length - 2) i++;
    const a = SKY[i],
      b = SKY[i + 1],
      k = Math.max(0, Math.min(1, (sky.h - a.h) / (b.h - a.h))),
      m = a.r.map((x, j) => x + (b.r[j] - x) * k);
    tableM.color.lerpColors(a.t, b.t, k);
    sun.color.lerpColors(a.c, b.c, k);
    sun.intensity = m[0];
    hemi.intensity = m[1];
    scene.environmentIntensity = m[2];
    sky.night = m[3];
    SUN.set(-7.5, 11 * m[4], 6.5).normalize();
    scene.background.copy(tableM.color);
    const N = sky.night;
    bloom.enabled = N > 0.1;
    bloom.strength = 0.36 * N;
    order.forEach((id, j) => {
      const r = rooms.get(id),
        l = lamps[j];
      r.night = N;
      l.position.set(r.root.position.x + 0.4, 6.4, r.root.position.z + 0.6);
      l.intensity = (N * 40 * Math.max(0, (r.lit || 0) - 0.35)) / 0.65;
    });
    for (let j = order.length; j < 6; j++) lamps[j].intensity = 0;
  }
  const ease = (t) => t * t * (3 - 2 * t);
  function fly(mesh, from, to, dur, arc, spin, end) {
    mesh.position.copy(from());
    scene.add(mesh);
    flights.push({ mesh, from, to, t: 0, dur, arc, spin, end });
  }
  const parcel = (color, size = 1) => {
    const g = new THREE.Group();
    mk(new RoundedBoxGeometry(0.39 * size, 0.3 * size, 0.39 * size, 3, 0.03), std(color), 0, 0, 0, g);
    mk(new RoundedBoxGeometry(0.08 * size, 0.305 * size, 0.4 * size, 2, 0.02), white, 0, 0, 0, g);
    return g;
  };
  const toScreen = () => {
    v.project(cam);
    return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * Hh];
  };
  const spots = (x, y) => ray.setFromCamera(v.set((x / W) * 2 - 1, 1 - (y / Hh) * 2, 0), cam);
  const floorAt = (x, y, h = 0) => {
    spots(x, y);
    return ray.ray.at((h - ray.ray.origin.y) / ray.ray.direction.y, new THREE.Vector3());
  };
  const boxOf = (key) => {
    const r = rooms.get(at0);
    return r?.picks.find((p) => p.userData.key === key);
  };
  let lag = 0;
  let calm = false;
  return {
    sky,
    you,
    SPOT,
    debug: (id) => rooms.get(id)?.people, // For tests
    resize(w, h) {
      W = w;
      Hh = h;
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      comp.setPixelRatio(dpr);
      comp.setSize(w, h);
      tilt.uniforms.res.value.set(w * dpr, h * dpr);
      if (order.length) layout();
    },
    // Drawing too slowly: lower the resolution first
    slower() {
      if (dpr <= 1.05) return false;
      dpr = Math.max(1, dpr - 0.35);
      this.resize(W, Hh);
      return true;
    },
    // list holds six rooms at most
    sync(list, { quiet, me, still }) {
      calm = still;
      you.dress(lookOf('codex', 0, me), me.color);
      const ids = list.map((p) => p.id);
      const face = list.map((p) => p.id + p.theme + p.name).join('|');
      if (face !== orderKey) {
        const keep = new Map(list.map((p) => [p.id, p.theme + p.name]));
        for (const [id, r] of rooms)
          if (keep.get(id) !== r.face) {
            if (you.room === r.root) {
              you.enter(null);
              cat.enter(null);
            }
            scene.remove(r.root);
            r.dispose();
            rooms.delete(id);
          }
        for (const p of list)
          if (!rooms.has(p.id)) {
            const r = makeRoom(p.theme, p.name);
            r.face = p.theme + p.name;
            r.people = new People(r, (color, from, to) => {
              const o = r.root.position;
              fly(
                parcel(color, 0.62),
                () => new THREE.Vector3(o.x + from[0], o.y + from[1], o.z + from[2]),
                () => new THREE.Vector3(...to()).add(o),
                0.6,
                0.7,
                3,
              );
            });
            scene.add(r.root);
            rooms.set(p.id, r);
          }
        order = ids;
        orderKey = face;
        layout();
      }
      for (const p of list) {
        const r = rooms.get(p.id);
        r.awake = p.awake;
        const news = [...r.draw(p), ...r.people.sync({ ...p, calm }, quiet)];
        if (quiet) continue;
        const o = r.root.position;
        const at = (x, y, z) => () => new THREE.Vector3(o.x + x, o.y + y, o.z + z);
        for (const e of news) {
          onNews({ ...e, room: p.id });
          // New file: flies onto the shelf from the hands that made it, or drops from above when nobody knows who did
          if (e.k === 'parcel') {
            const q = e.by && r.people.figs.get(e.by)?.root.position;
            const s = r.slot(0);
            fly(parcel(e.f || '#cda97a'), q ? at(q.x, 1.2, q.z) : at(s.x, 4.6, s.z), at(s.x, s.y + 0.35, s.z), q ? 1 : 0.7, q ? 1.6 : 0, 5);
          }
          if (e.k === 'letter' && !at0) {
            const g = new THREE.Group();
            mk(new RoundedBoxGeometry(2.6, 0.1, 1.7, 3, 0.04), white, 0, 0, 0, g);
            mk(new RoundedBoxGeometry(0.5, 0.12, 0.5, 3, 0.05), yel, 0, 0.01, 0, g);
            g.rotation.y = Math.PI / 4;
            fly(
              g,
              at(5.7, 1.4, -4),
              () => H.p.clone().setY(H.p.y + 1.6 * H.s),
              1.3,
              9,
              6,
              () => hostBubble.show('bell', 2.4),
            );
          }
        }
      }
    },
    view(room, key, p, near = false) {
      if (room !== at0) {
        const r = rooms.get(room);
        you.enter(r?.root || null);
        cat.enter(r?.root || null);
      }
      at0 = room;
      key0 = key;
      pads = p;
      if (!room && JSON.stringify(p) !== JSON.stringify(desk)) {
        desk = p;
        if (order.length) layout();
      }
      close = near;
    },
    host: hostGo,
    talk(t) {
      H.talk = t;
    },
    hostSays(icon) {
      hostBubble.show(icon, 2.4);
    },
    hour(h) {
      sky.want = h;
    },
    pointer(x, y, on) {
      Object.assign(ptr, { x: (x / W) * 2 - 1, y: (y / Hh) * 2 - 1, on, sx: x, sy: y });
    },
    turn(dx, dy) {
      const m = at0 ? 0.72 : 0.2;
      orb.drag = 1;
      orb.gy = Math.max(-m, Math.min(m, orb.gy - dx * 0.006 * (at0 ? 1 : 0.4)));
      orb.gp = Math.max(at0 ? -0.2 : -0.08, Math.min(at0 ? 0.5 : 0.25, orb.gp + dy * 0.004 * (at0 ? 1 : 0.5)));
    },
    release() {
      orb.drag = 0;
    },
    hot(k) {
      hotKey = k;
    },
    hit(x, y) {
      spots(x, y);
      if (!at0) {
        const h = ray.intersectObjects([...[...rooms.values()].map((r) => r.shell), hp, mp, cat.box], false)[0];
        if (!h) return null;
        const k = h.object.userData.key;
        if (k !== 'room') return { key: k };
        const [id, r] = [...rooms].find(([, r]) => r.shell === h.object);
        // People are tiny on the desk, so a click next to them counts
        let who = null;
        let near = Math.max(17, bounds.k * 0.85);
        for (const [a, f] of r.people.figs) {
          v.set(f.m.x, f.top * f.base * 0.5, f.m.z).add(r.root.position);
          const [fx, fy] = toScreen();
          const d = Math.hypot(fx - x, (fy - y) * 0.75);
          if (d < near) [near, who] = [d, 'agent:' + a];
        }
        return { room: id, key: who };
      }
      const r = rooms.get(at0);
      const h = r && ray.intersectObjects([...r.picks, hp, cat.box], false)[0];
      return h ? { room: at0, key: h.object.userData.key } : null;
    },
    // Clicked the floor: walk there
    walk(x, y) {
      const r = rooms.get(at0);
      if (!r) return false;
      const p = floorAt(x, y).sub(r.root.position);
      if (p.x < -7 || p.x > 7.2 || p.z < -5 || p.z > 4.7) return false;
      you.walk(p.x, p.z);
      ringAt.position.set(p.x + r.root.position.x, 0.03, p.z + r.root.position.z);
      ringAt.userData.t = 0;
      return true;
    },
    // Walk up to a thing, then open it
    approach(key, then) {
      const r = rooms.get(at0);
      if (!r || calm) return then?.();
      if (/^agent:/.test(key)) {
        const f = r.people.figs.get(key.slice(6));
        return f ? you.near(f.m.x, f.m.z, 1.75, then, 0.9) : then?.();
      }
      const s = {
        board: [-2.9, -3.7],
        door: [5.2, -3.6],
        rack: [1.6, -3.7],
        table: [3.75, 0.0],
        rules: [-6.0, -2.2],
        cabinet: [3.1, -3.9],
        player: [3.1, -3.9],
        coffee: [-6.05, -2.7],
        easel: [0.75, 4.15],
      }[key];
      if (s) {
        const b = boxOf(key);
        const q = new THREE.Vector3();
        b?.getWorldPosition(q).sub(r.root.position);
        you.walk(...s, b ? Math.atan2(q.x - s[0], q.z - s[1]) : null, then);
      } else then?.();
    },
    // The nearest thing around you
    nearest() {
      const r = rooms.get(at0);
      if (!r || !you.room) return null;
      let best = null;
      const q = new THREE.Vector3();
      const all = [...r.picks.filter((p) => !p.userData.key.startsWith('seat:')), cat.box, hp];
      for (const p of all) {
        p.getWorldPosition(q).sub(r.root.position);
        const k = p.userData.key;
        const reach = /^(agent|kid)/.test(k) ? 2.1 : /cat|host/.test(k) ? 1.3 : /board|door/.test(k) ? 2.3 : 1.7;
        const d = Math.hypot(q.x - you.m.x, q.z - you.m.z) / reach;
        if (d < 1 && (!best || d < best.d)) best = { d, key: k };
      }
      return best?.key || null;
    },
    // Hand a card from you (or a point on the page) to someone
    give(id, color, from) {
      const r = rooms.get(at0);
      const a = r?.people.figs.get(id);
      if (!a) return;
      const o = r.root.position;
      const g = new THREE.Group();
      mk(new RoundedBoxGeometry(0.4, 0.4, 0.03, 2, 0.01), std(color), 0, 0, 0, g);
      const p = from ? floorAt(...from, 1.6) : new THREE.Vector3(o.x + you.m.x, 1.2, o.z + you.m.z);
      fly(
        g,
        () => p,
        () => new THREE.Vector3(o.x + a.m.x, 1.25, o.z + a.m.z),
        0.75,
        0.9,
        8,
        () => {
          a.bubble.show('check', 1.8, '#ffffff', a.color);
          if (!a.m.moving) a.cheer = Math.max(a.cheer, 0.7);
        },
      );
    },
    emote(id, icon) {
      rooms.get(at0)?.people.figs.get(id)?.bubble.show(icon, 2.2);
    },
    pet() {
      cat.pet();
    },
    record(on) {
      for (const r of rooms.values()) r.spin = on;
    },
    hang(room, img) {
      rooms.get(room)?.hang(img);
    },
    has: (room, key) => !!rooms.get(room)?.picks.some((p) => p.userData.key === key),
    kidsOf(room, id) {
      return [...(rooms.get(room)?.people.kids.values() || [])].filter((c) => c.boss === id);
    },
    spot(room, key) {
      const r = rooms.get(room);
      if (!r) return [-999, -999];
      if (key === 'card') v.set(D.x * 9.3, DESK_Y, D.z * 9.3).add(r.root.position);
      else if (key === 'roof') v.set(0, 3.2, 0).add(r.root.position);
      else if (key.startsWith('seat:')) {
        const q = SPOT['desk' + key.slice(5)];
        v.set(q.x, 1.15, q.z + 0.4).add(r.root.position);
      } else if (/^(agent|kid):/.test(key)) {
        const f = key[0] === 'a' ? r.people.figs.get(key.slice(6)) : r.people.kids.get(key.slice(4));
        if (!f) return [-999, -999];
        v.set(f.m.x, f.top * f.base * f.size + (f.bubble.left > 0 ? 0.62 : 0.08) + (f.seated ? 0.1 : 0), f.m.z).add(r.root.position);
      } else v.set(...r.anchor[key]).add(r.root.position);
      return toScreen();
    },
    hostAt() {
      v.set(0, 1.42, 0).applyMatrix4(host.root.matrixWorld);
      return toScreen();
    },
    // Under the feet of the two on the desk, for their names
    feetAt(me) {
      v.copy(me ? you.root.position : H.p);
      return toScreen();
    },
    youAt() {
      v.set(0, you.top + 0.15, 0).applyMatrix4(you.root.matrixWorld);
      return toScreen();
    },
    boardRect(room) {
      const r = rooms.get(room);
      const P = [
        [-5, 2.5],
        [-0.8, 2.5],
        [-5, 0.65],
        [-0.8, 0.65],
      ].map(([x, y]) => {
        v.set(x, y, -4.9).add(r.root.position);
        return toScreen();
      });
      const xs = P.map((p) => p[0]);
      const ys = P.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    },
    hover(room) {
      for (const [id, r] of rooms) r.up = id === room;
    },
    get gap() {
      return (CW * Hh) / (2 * look.h);
    },
    // Pixels per unit on screen
    get unit() {
      return Hh / (2 * look.h);
    },
    get busy() {
      return (
        orb.drag ||
        H.t < 1 ||
        flights.length ||
        you.m.moving ||
        you.keys.size ||
        Math.abs(sky.want - sky.h) > 0.02 ||
        Object.keys(goal).some((i) => Math.abs(goal[i] - look[i]) > 0.02)
      );
    },
    info: renderer.info,
    render(clock, dt) {
      aimAt();
      const k = first || dt > 0.5 ? 1 : 1 - Math.exp(-dt * 5.2);
      first = false;
      for (const i in look) look[i] = i === 'h' ? look.h * (goal.h / look.h) ** k : look[i] + (goal[i] - look[i]) * k;
      camera(dt);
      light(dt);
      const camYaw = YAW - orb.y;
      const P = at0 && ptr.on ? floorAt(ptr.sx, ptr.sy, 1.2) : null;
      lag += dt;
      const slow = lag > 0.12;
      for (const [id, r] of rooms) {
        const here = id === at0;
        r.litGoal = at0 && !here ? 0.1 : r.awake || here ? 1 : 0.22;
        r.vy = (r.vy || 0) + (((r.up && !at0 ? 0.75 : 0) - r.root.position.y) * 190 - (r.vy || 0) * 15) * Math.min(dt, 0.03);
        if (dt > 0.4) r.root.position.y = r.vy = 0;
        else r.root.position.y += r.vy * Math.min(dt, 0.03);
        const gone = at0 && !here && r.lit < 0.12; // These rooms are barely visible while you are in another one, so they can move slowly
        if (gone && !slow) continue;
        const news = r.people.tick(clock, gone ? lag : dt, {
          look: here && P ? { x: P.x - r.root.position.x, z: P.z - r.root.position.z } : null,
          hot: here || r.up ? hotKey : null,
          near: here ? key0 : null,
          cam: camYaw,
          me: here && you.room ? you.m : null,
          cat: here ? cat : null,
          night: sky.night,
          dim: gone,
        });
        for (const e of news) onNews({ ...e, room: id });
      }
      if (slow) lag = 0;
      if (you.root) you.tick(clock, dt, camYaw, hotKey === 'me');
      mp.position.copy(you.root.position).setY(you.root.position.y + 0.8 * bounds.size);
      mp.scale.setScalar(bounds.size);
      cat.tick(clock, dt, calm);
      ringAt.userData.t += dt * 2.2;
      const rt = ringAt.userData.t;
      ringAt.visible = rt < 1;
      ringAt.scale.setScalar(0.3 + rt * 0.5);
      ringM.opacity = Math.max(0, 1 - rt) * 0.8;

      // The host
      const S0 = hostSpot();
      H.t = !H.init || dt > 0.5 ? 1 : Math.min(1, H.t + dt / (0.2 + H.n * 0.24));
      if (!H.init) H.b.copy(S0.p);
      H.init = true;
      let act = 'stand';
      let hop = 0;
      if (H.inside && S0.q) {
        const [x, z, f] = S0.q;
        const key = x.toFixed(1) + z.toFixed(1);
        if (H.goKey !== key) {
          H.goKey = key;
          H.m.go(x, z, f);
        }
        H.m.step(dt);
        const o = S0.r.root.position;
        H.p.set(o.x + H.m.x, o.y, o.z + H.m.z);
        host.face = H.m.face;
        H.s = 1;
        if (H.m.moving) act = 'walk';
      } else {
        const e = ease(H.t);
        hop = H.t < 1 ? Math.abs(Math.sin(H.t * Math.PI * H.n)) : 0;
        if (H.t >= 1) H.b.copy(S0.p);
        H.p.lerpVectors(H.a, H.b, e);
        H.s = H.s0 + (S0.s - H.s0) * e;
        let fa = (H.t < 1 ? Math.atan2(H.b.x - H.a.x, H.b.z - H.a.z) : S0.f) - host.face;
        fa = Math.atan2(Math.sin(fa), Math.cos(fa));
        host.face += fa * Math.min(1, dt > 0.5 ? 1 : dt * 11);
        if (H.t >= 1) {
          H.p.copy(S0.p);
          H.s = S0.s;
          if (S0.q) {
            H.inside = true;
            H.m.put(S0.q[0], S0.q[1], host.face);
            H.goKey = S0.q[0].toFixed(1) + S0.q[1].toFixed(1);
          }
        }
      }
      const land = H.t < 1 ? 1 + (hop - 0.35) * 0.16 : 1;
      host.root.position.copy(H.p);
      host.root.position.y += hop * (H.n > 1 ? 3 : 1.5) * (0.6 + H.s * 0.4);
      host.root.scale.set((hostS * H.s) / Math.sqrt(land), hostS * H.s * land, (hostS * H.s) / Math.sqrt(land));
      host.root.rotation.y = host.face;
      H.talk = Math.max(0, H.talk - dt);
      if (act === 'stand') act = H.talk && H.t >= 1 ? 'say' : clock % 23 < 5 ? 'read' : clock % 23 > 18 ? 'gaze' : 'stand';
      host.pose(act, clock, {
        seat: '',
        dt,
        gaze: camYaw - host.face,
        look: act === 'read' ? 0 : 0.8,
        wave: hotKey === 'host',
        cheer: H.t < 1 ? 0.001 : 0,
      });
      hostBubble.tick(dt, H.p.x, H.p.y + host.top * hostS * H.s + 0.1, H.p.z, 0.66 * H.s);

      for (let i = flights.length - 1; i >= 0; i--) {
        const f = flights[i];
        f.t = Math.min(1, f.t + dt / f.dur);
        const q = ease(f.t);
        f.mesh.position.lerpVectors(f.from(), f.to(), f.arc ? q : f.t * f.t);
        f.mesh.position.y += Math.sin(q * Math.PI) * f.arc;
        f.mesh.rotation.x = Math.sin(q * Math.PI) * f.spin * 0.25;
        f.mesh.scale.setScalar(Math.min(1, f.t * 6));
        if (f.t >= 1) {
          scene.remove(f.mesh);
          f.end?.();
          flights.splice(i, 1);
        }
      }
      tilt.uniforms.amt.value = (at0 ? (key0 ? 7 : 3) : 6) * dpr;
      tilt.uniforms.band.value = at0 && !key0 ? 0.8 : 0.62;
      tilt.uniforms.low.value = at0 ? 1 : 0;
      tilt.uniforms.vig.value = 0.1 + sky.night * 0.3;
      comp.render();
    },
  };
}
