// The dressing mirror: a separate small canvas showing one person
import * as THREE from 'three';
import { lookOf, makeDoll } from './figures.js';

export function mirror(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  r.setSize(180, 210, false);
  r.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(24, 180 / 210, 0.1, 50);
  cam.position.set(1.6, 1.9, 5.6);
  cam.lookAt(0, 0.92, 0);
  scene.add(new THREE.HemisphereLight('#ffffff', '#e8c39a', 2.1));
  const sun = new THREE.DirectionalLight('#fff1d9', 2.4);
  sun.position.set(-3, 5, 4);
  scene.add(sun);
  let doll = null;
  let on = true;
  let t = 0;
  let last = 0;
  let wave = 1.6;
  (function loop(ms) {
    if (!on) return;
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (ms - last) / 1000 || 0.016);
    last = ms;
    t += dt;
    wave = Math.max(0, wave - dt);
    if (doll) {
      doll.root.rotation.y = 0.28 + Math.sin(t * 0.5) * 0.25;
      doll.pose('stand', t, { dt, gaze: 0, look: 0, wave: wave > 0 });
    }
    r.render(scene, cam);
  })(0);
  return {
    wear(family, n, over, color) {
      doll?.root.removeFromParent();
      doll = makeDoll(lookOf(family, n, over), color);
      scene.add(doll.root);
      wave = 1.2;
    },
    off() {
      on = false;
      scene.traverse((o) => o.geometry?.dispose());
      r.dispose();
      r.forceContextLoss();
    },
  };
}
