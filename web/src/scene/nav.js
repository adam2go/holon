// Getting around a room: what the furniture blocks, where people can stand, and paths between places
const E = Math.PI / 2;
export const K = 1.22; // Scale of the desks and chairs
export const BOUNDS = { x0: -6.85, x1: 6.95, z0: -4.75, z1: 4.4 };

// Furniture in the way. r means round, w/d means a box (half width, half depth)
const SOLID = [
  ...[
    [-4.6, -1.4],
    [-1.2, -1.4],
    [-4.6, 2.05],
    [-1.2, 2.05],
  ].map(([x, z]) => ({ x, z, w: 1.16, d: 0.53 })),
  { x: 1.4, z: -4.68, w: 0.87, d: 0.3 }, // Shelf
  { x: 3.1, z: -4.72, w: 0.55, d: 0.32 }, // Filing cabinet
  { x: 3.75, z: -1.6, r: 1.16 }, // Round table
  { x: 4.5, z: 1.4, w: 1.92, d: 0.56 }, // Sofa
  { x: 4.2, z: 3.35, r: 0.6 },
  { x: 6.35, z: 3.3, r: 0.4 },
  { x: 6.6, z: -0.5, r: 0.34 },
  { x: -6.45, z: 4.1, r: 0.3 },
  { x: -6.4, z: -0.6, r: 0.3 },
  { x: 1.3, z: 2.95, w: 0.07, d: 1.6 }, // Partition
  { x: -6.78, z: -3.35, w: 0.28, d: 0.95 }, // Coffee bar
  { x: 0.3, z: 3.3, w: 0.36, d: 0.3 }, // Easel
];

// Places to stand. face is the direction, 0 looks at the camera; seat means sitting down
export const SPOT = {
  desk0: { x: -4.6, z: -2.4, face: 0, seat: 'desk' },
  desk1: { x: -1.2, z: -2.4, face: 0, seat: 'desk' },
  desk2: { x: -4.6, z: 1.05, face: 0, seat: 'desk' },
  desk3: { x: -1.2, z: 1.05, face: 0, seat: 'desk' },
  door0: { x: 4.75, z: -3.55, face: 0.45 },
  door1: { x: 6.05, z: -3.0, face: -0.1 },
  door2: { x: 4.15, z: -3.2, face: 0.5 },
  rack0: { x: 2.42, z: -3.95, face: 0.1 },
  rack1: { x: 1.75, z: -3.35, face: 0.3 },
  rack2: { x: 0.5, z: -3.95, face: 0.2 },
  sofa0: { x: 3.5, z: 1.5, face: 0, seat: 'sofa' },
  sofa1: { x: 4.5, z: 1.5, face: 0, seat: 'sofa' },
  sofa2: { x: 5.5, z: 1.5, face: 0, seat: 'sofa' },
  sofa3: { x: 6.35, z: 3.3, face: -0.3, seat: 'sofa' },
  board0: { x: -2.1, z: -4.4, face: Math.PI - 0.55 },
  board1: { x: -3.7, z: -4.4, face: Math.PI - 0.5 },
  coffee: { x: -6.1, z: -3.55, face: -E - 0.1 },
  window0: { x: -6.45, z: 1.7, face: -E },
  window1: { x: -6.45, z: 2.9, face: -E },
  plant0: { x: 5.95, z: 0.42, face: 2.4 },
  plant1: { x: -5.62, z: -0.62, face: -E },
  rug: { x: 5.55, z: 2.55, face: 0.2 },
  mat: { x: 2.55, z: 3.3, face: 0.6 },
  cabinet: { x: 3.1, z: -4.0, face: Math.PI - 0.5 },
  easel: { x: -0.5, z: 4.05, face: 2.3 },
  chat0: { x: 0.05, z: 0.1, face: E },
  chat1: { x: 1.0, z: 0.1, face: -E },
  chat2: { x: 2.4, z: 0.35, face: E },
  chat3: { x: 3.3, z: 0.35, face: -E },
  walk0: { x: 0.45, z: 1.6, face: 0.4 },
  walk1: { x: -2.9, z: 3.7, face: 0.3 },
  walk2: { x: 0.45, z: -2.3, face: 0.4 },
  entry: { x: 5.55, z: -4.2, face: 0 },
  host: { x: -2.5, z: 3.75, face: 0.8 },
};
// Stools for helpers: in front of their owner's desk first, around the round table when that is full
for (let i = 0; i < 4; i++)
  for (const [k, dx] of [-0.95, 0, 0.95].entries())
    SPOT[`kid${i}${k}`] = { x: SPOT['desk' + i].x + dx, z: SPOT['desk' + i].z + 2.02, face: dx * -0.35 + 0.1, seat: 'stool' };
for (let i = 0; i < 4; i++) {
  const a = 0.5 + i * E;
  SPOT['table' + i] = { x: 3.75 + Math.cos(a) * 1.53, z: -1.6 + Math.sin(a) * 1.53, face: Math.atan2(-Math.cos(a), -Math.sin(a)), seat: 'round' };
}

const C = 0.2; // Size of a grid cell
const W = Math.ceil((BOUNDS.x1 - BOUNDS.x0) / C);
const H = Math.ceil((BOUNDS.z1 - BOUNDS.z0) / C);
const wall = new Uint8Array(W * H);
const cx = (i) => BOUNDS.x0 + (i + 0.5) * C;
const cz = (j) => BOUNDS.z0 + (j + 0.5) * C;
const solid = (x, z, pad) =>
  SOLID.some((s) => (s.r ? Math.hypot(x - s.x, z - s.z) < s.r + pad : Math.abs(x - s.x) < s.w + pad && Math.abs(z - s.z) < s.d + pad));
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) wall[j * W + i] = solid(cx(i), cz(j), 0.2) ? 1 : 0;

export const free = (x, z) => x > BOUNDS.x0 && x < BOUNDS.x1 && z > BOUNDS.z0 && z < BOUNDS.z1 && !solid(x, z, 0.16);
const clear = (a, b) => {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);
  for (let i = 0; i <= n; i++) if (solid(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, 0.17)) return false;
  return true;
};
function cell(x, z) {
  const i0 = Math.max(0, Math.min(W - 1, Math.floor((x - BOUNDS.x0) / C)));
  const j0 = Math.max(0, Math.min(H - 1, Math.floor((z - BOUNDS.z0) / C)));
  let best = -1;
  let bd = 1e9;
  for (let r = 0; r < 9 && best < 0; r++)
    for (let j = Math.max(0, j0 - r); j <= Math.min(H - 1, j0 + r); j++)
      for (let i = Math.max(0, i0 - r); i <= Math.min(W - 1, i0 + r); i++) {
        const d = (i - i0) ** 2 + (j - j0) ** 2;
        if (!wall[j * W + i] && d < bd) [best, bd] = [j * W + i, d];
      }
  return best;
}

// A*, then straighten the needless corners
export function route(from, to) {
  if (clear(from, to)) return [to];
  const s = cell(...from);
  const e = cell(...to);
  if (s < 0 || e < 0) return [to];
  const g = new Float32Array(W * H).fill(1e9);
  const prev = new Int32Array(W * H).fill(-1);
  const h = (n) => Math.hypot((n % W) - (e % W), Math.floor(n / W) - Math.floor(e / W));
  const open = [[h(s), s]];
  g[s] = 0;
  while (open.length) {
    let m = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i;
    const [, n] = open.splice(m, 1)[0];
    if (n === e) break;
    const x = n % W;
    const z = Math.floor(n / W);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const i = x + dx;
        const j = z + dz;
        if ((!dx && !dz) || i < 0 || j < 0 || i >= W || j >= H) continue;
        const q = j * W + i;
        if (wall[q] || (dx && dz && (wall[z * W + i] || wall[j * W + x]))) continue;
        const c = g[n] + (dx && dz ? 1.414 : 1);
        if (c < g[q] - 1e-4) {
          g[q] = c;
          prev[q] = n;
          open.push([c + h(q), q]);
        }
      }
  }
  const pts = [];
  for (let n = e; n >= 0; n = prev[n]) pts.unshift([cx(n % W), cz(Math.floor(n / W))]);
  if (pts.length < 2) return [to];
  const out = [];
  let at = pts[0];
  for (let i = 1; i < pts.length;) {
    let k = i;
    while (k + 1 < pts.length && clear(at, pts[k + 1])) k++;
    out.push((at = pts[k]));
    i = k + 1;
  }
  out.push(to);
  return out;
}

export const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Everything that walks uses this: people, helpers, you, the cat
export class Mover {
  constructor(x, z, face = 0, speed = 2.7) {
    Object.assign(this, { x, z, face, speed, path: [], turn: face, still: 0 });
  }
  get moving() {
    return this.path.length > 0;
  }
  go(x, z, face = null) {
    this.path = route([this.x, this.z], [x, z]);
    this.turn = face;
    this.still = 0;
  }
  put(x, z, face = this.face) {
    Object.assign(this, { x, z, face, turn: face, path: [], still: 9 });
  }
  step(dt) {
    let left = this.speed * dt * (this.path.length > 3 ? 1.25 : 1);
    let want = this.turn;
    while (this.path.length && left > 0) {
      const [x, z] = this.path[0];
      const d = Math.hypot(x - this.x, z - this.z);
      if (d > 1e-3) want = Math.atan2(x - this.x, z - this.z);
      if (d <= left) {
        this.x = x;
        this.z = z;
        this.path.shift();
        left -= d;
      } else {
        this.x += ((x - this.x) / d) * left;
        this.z += ((z - this.z) / d) * left;
        left = 0;
      }
    }
    this.still = this.path.length ? 0 : this.still + dt;
    if (want != null) this.face += angle(want - this.face) * Math.min(1, dt * 10);
  }
}
