// Shared scene tools: materials, canvas textures, merging parts that never move
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const FONT = '"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
export const FAM = { claude: '#e8613a', codex: '#1c7f86', agy: '#6a5fd6', host: '#26324d', you: '#f6b92f' };
export const std = (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.62, clearcoat: 0.12, clearcoatRoughness: 0.5, ...o });
export const canvasTex = (w, h, draw) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (draw) draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData = { g, w, h };
  return t;
};

// Merges the meshes under base that never move on their own, per material. stops are the joints that do move; merging ends there
export function fuse(base, stops, keep = new Set()) {
  base.updateWorldMatrix(true, true);
  const inv = base.matrixWorld.clone().invert();
  const map = new Map();
  const gone = [];
  (function walk(o) {
    if (o !== base && (stops.has(o) || keep.has(o))) return;
    if (o.isMesh) {
      const k = o.material.uuid + o.castShadow + (o.material.transparent ? o.uuid : '');
      if (!map.has(k)) map.set(k, { mat: o.material, cast: o.castShadow, geos: [] });
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      map.get(k).geos.push(g.applyMatrix4(inv.clone().multiply(o.matrixWorld)));
      gone.push(o);
    }
    o.children.slice().forEach(walk);
  })(base);
  for (const o of gone) o.removeFromParent();
  for (const { mat, cast, geos } of map.values()) {
    const o = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos) : geos[0], mat);
    o.castShadow = cast;
    o.receiveShadow = true;
    base.add(o);
  }
}
