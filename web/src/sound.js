// All sounds are synthesised, no audio files. Only plays when something really happened or you clicked something
let ctx = null,
  on = true;
export const setSound = (v) => {
  on = v;
};
export const wake = () => {
  try {
    ctx ||= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    /* Works without sound too */
  }
};
function tone(f, at, dur, vol, type = 'sine', to = f) {
  const o = ctx.createOscillator(),
    g = ctx.createGain(),
    t = ctx.currentTime + at;
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function hush(at, dur, vol, f) {
  const n = ctx.createBufferSource(),
    b = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate),
    d = b.getChannelData(0),
    q = ctx.createBiquadFilter(),
    g = ctx.createGain();
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  n.buffer = b;
  q.type = 'bandpass';
  q.frequency.value = f;
  g.gain.value = vol;
  n.connect(q).connect(g).connect(ctx.destination);
  n.start(ctx.currentTime + at);
}
const S = {
  knock: () =>
    [0, 0.17, 0.42].forEach((t) => {
      tone(170, t, 0.09, 0.3, 'sine', 90);
      hush(t, 0.04, 0.25, 900);
    }),
  done: () => {
    tone(784, 0, 0.35, 0.07);
    tone(1175, 0.11, 0.6, 0.07);
  },
  drop: () => {
    tone(210, 0, 0.1, 0.12, 'sine', 110);
    hush(0, 0.05, 0.12, 600);
  },
  paper: () => hush(0, 0.22, 0.12, 3200),
  tap: () => tone(620, 0, 0.05, 0.035, 'sine', 480),
  open: () => {
    tone(330, 0, 0.12, 0.035, 'sine', 520);
    hush(0, 0.12, 0.03, 2200);
  },
  close: () => tone(480, 0, 0.1, 0.03, 'sine', 300),
  hop: (n = 1) => {
    for (let i = 0; i < n; i++) tone(260, i * 0.24, 0.1, 0.05, 'triangle', 470);
  },
  click: () => {
    hush(0, 0.02, 0.3, 2600);
    tone(1400, 0, 0.02, 0.04, 'square', 900);
  },
  hello: () => {
    tone(523, 0, 0.14, 0.05, 'triangle');
    tone(659, 0.09, 0.14, 0.05, 'triangle');
    tone(784, 0.18, 0.3, 0.05, 'triangle');
  },
  pop: () => tone(420, 0, 0.09, 0.06, 'sine', 880),
  give: () => {
    tone(660, 0, 0.12, 0.045, 'triangle');
    tone(990, 0.07, 0.2, 0.045, 'triangle');
  },
  step: () => hush(0, 0.045, 0.05, 420 + Math.random() * 160),
  purr: () => {
    for (let i = 0; i < 26; i++) tone(52 + (i % 2) * 6, i * 0.055, 0.05, 0.11, 'triangle');
  },
  clink: () => {
    tone(2100, 0, 0.5, 0.03);
    tone(3170, 0.01, 0.35, 0.02);
  },
};
export const play = (k, ...a) => {
  if (on && ctx?.state === 'running' && !document.hidden) S[k]?.(...a);
};

// ---- Record player: four slow chords with a few random notes on top. Never the same twice
let disc = null;
export function music(want) {
  if (!want || !ctx) {
    if (disc) {
      clearInterval(disc.timer);
      disc.out.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
      const d = disc;
      setTimeout(() => d.out.disconnect(), 2500);
      disc = null;
    }
    return;
  }
  if (disc || ctx.state !== 'running') return;
  const out = ctx.createGain();
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1500;
  out.gain.value = 0;
  out.gain.setTargetAtTime(0.5, ctx.currentTime, 1.5);
  lp.connect(out).connect(ctx.destination);
  const CH = [
    [174.6, 220, 261.6, 329.6],
    [164.8, 196, 246.9, 293.7],
    [146.8, 174.6, 220, 261.6],
    [130.8, 164.8, 196, 246.9],
  ];
  const TOP = [523.3, 587.3, 659.3, 784, 880];
  const note = (f, t, dur, vol, type) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = (Math.random() - 0.5) * 9;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + (dur > 2 ? 0.5 : 0.015));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.05);
  };
  let bar = 0;
  let next = ctx.currentTime + 0.1;
  const beat = 60 / 70;
  const fill = () => {
    while (next < ctx.currentTime + 1.6) {
      const c = CH[bar % 4];
      c.forEach((f, i) => note(f, next + i * 0.03, beat * 4.3, 0.035, 'triangle'));
      note(c[0] / 2, next, beat * 1.8, 0.09, 'sine');
      note(c[0] / 2, next + beat * 2.5, beat * 1.2, 0.06, 'sine');
      for (let i = 0; i < 8; i++)
        if (Math.random() < 0.34) note(TOP[(Math.random() * 5) | 0], next + i * beat * 0.5 + (i % 2) * 0.05, 0.9, 0.022, 'sine');
      next += beat * 4;
      bar++;
    }
  };
  fill();
  disc = { out, timer: setInterval(fill, 500) };
}
export const ready = () => ctx?.state === 'running';
