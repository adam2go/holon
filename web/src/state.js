// Everything the page knows, and the wording derived from it. Picture and text both read from here, so they always agree
import { tr } from './i18n.js';
import { ago, clip, clock } from './dom.js';
import { lookOf } from './scene/figures.js';
import { WORK } from './icons.js';

export const S = {
  world: null, // The current world from the server (a past one during a rewind)
  live: null, // The real present
  reel: null,
  room: null, // Which room we are in, null is the desk
  key: null, // What we are looking at
  page: 0,
  to: null, // Who the message bar talks to: {p, id} or {p, f}
  offline: false,
  drafts: new Map(),
};
export const PER = 6;
export const now = () => S.world?.now || Date.now() / 1000;
export const P = (id = S.room) => S.world?.projects.find((p) => p.id === id);
export const A = (id, p = P()) => p?.agents.find((a) => a.id === id);
export const paged = () => {
  const all = S.world?.projects || [];
  S.page = Math.max(0, Math.min(S.page, Math.ceil(all.length / PER) - 1));
  return all.slice(S.page * PER, S.page * PER + PER);
};
export const colorOf = (f) => S.world?.agents[f]?.color || (f === 'you' ? '#f6b92f' : f === 'host' ? '#26324d' : '#8f9c99');
export const labelOf = (f) => S.world?.agents[f]?.label || f;

const WORD = {
  work: tr('Working'),
  ask: tr('Asking you'),
  done: tr('Done, have a look'),
  stopped: tr('Stopped halfway'),
  limit: tr('Out of quota'),
  rest: tr('Resting'),
};
export const word = (s) => WORD[s] || s;
export const running = (a) => (a.helpers || []).filter((x) => x.state === 'run');
export const last = (a) => a.acts?.[a.acts.length - 1];
// Busy in an editor or terminal: this turn is not ours, we can only watch
export const busyAway = (a) => !a.job?.busy && a.turn === 'run' && (a.state === 'work' || a.state === 'ask');
export const stuck = (a) => a.state === 'work' && a.hold > 180;

// The kind of work going on right now
export function kindOf(a) {
  if (a.state !== 'work') return '';
  const j = a.job;
  if (j?.busy && j.live) return 'say';
  const x = last(a);
  if (running(a).length && (!x || /^(wait|think|say)$/.test(x.k) || now() - x.at > 12)) return 'wait';
  if (j?.busy && j.think) return 'think';
  if (!x || x.k === 'ask') return 'think';
  return now() - x.at > 25 && !a.hold ? 'think' : x.k;
}
export function doing(a) {
  if (stuck(a)) return tr('Quiet for {0} min, may be waiting for your approval', Math.round(a.hold / 60));
  if (a.state === 'work') {
    const kids = running(a).length;
    if (kids && kindOf(a) === 'wait') return tr('Waiting for {0} {0|helper|helpers}', kids);
    if (a.stuck) return a.job?.note?.t || tr('Network trouble, reconnecting');
    const k = kindOf(a);
    const x = last(a);
    const t = k === 'think' ? tr('Thinking') : k === 'say' ? tr('Talking') : x?.t || tr('Working');
    return (a.todo ? `${a.todo.done}/${a.todo.total} · ` : '') + t;
  }
  if (a.state === 'ask') return a.ask?.q || tr('Has a question for you');
  if (a.state === 'stopped') return tr('Stopped halfway · {0}', ago(a.last, now()));
  if (a.state === 'limit') return tr('Out of quota') + (left(a.family) ? tr(', ') + left(a.family) : '');
  return a.state === 'rest' ? ago(a.last, now()) : word(a.state);
}
export const gist = (a, n = 56) =>
  clip(
    (a.said || '')
      .split(/\n/)
      .map((x) => x.trim())
      .find((x) => x.length > 3) || '',
    n,
  ).replace(/[：:]$/, '');

// Waiting for you: people asking at the door first, then decisions
export const waits = (p) => [...p.agents.filter((a) => a.state === 'ask' && a.ask).map((a) => ({ p, a })), ...p.pend.map((d) => ({ p, d }))];
export const allWaits = () => {
  const w = (S.world?.projects || []).flatMap(waits);
  return [...w.filter((x) => x.a), ...w.filter((x) => x.d)];
};

// ---- Hours left: the remaining quota as working time
export const crew = (f) => S.world?.crew?.[f];
const hrs = (x) => (x >= 10 ? Math.round(x) : x >= 1 ? Math.round(x * 2) / 2 : null);
export const about = (x) => (hrs(x) ? tr('about {0} {0|hour|hours}', hrs(x)) : tr('about {0} min', Math.max(5, Math.round(x * 12) * 5)));
// bare: only the amount, without saying which shift
export function left(f, bare) {
  const c = crew(f);
  if (!c || c.left == null) return '';
  if (c.left <= 0.01) {
    const w = [c.shift, c.week].filter((x) => x && x.left <= 0.01).sort((a, b) => b.reset - a.reset)[0];
    return w?.reset ? tr('back {0}', clock(w.reset)) : tr('used up');
  }
  if (c.tight != null) return bare ? about(c.tight) : tr('{0} left this shift', about(c.tight));
  return c.hours == null ? (c.left > 0.995 ? tr('full') : tr('{0}% left', Math.round(c.left * 100))) : about(c.hours);
}

// ---- What the stage needs
export function scene() {
  const all = S.world?.projects || [];
  return paged().map((p) => ({
    id: p.id,
    name: p.name,
    theme: p.theme ?? all.indexOf(p),
    awake: p.agents.some((a) => ['work', 'ask', 'done', 'limit'].includes(a.state)),
    agents: p.agents.slice(0, 4).map((a) => {
      const x = last(a);
      return {
        id: a.id,
        family: a.family,
        color: a.color,
        look: lookOf(a.family, a.face, a.look),
        state: a.state,
        kind: stuck(a) ? 'wait' : kindOf(a),
        slow: a.stuck,
        fill: crew(a.family)?.left ?? null,
        bad: x?.err ? x.at : 0,
        helpers: (a.helpers || []).map((k, n) => ({
          id: k.id,
          name: k.name,
          state: k.state,
          kind: k.act?.k || 'think',
          n: n + (parseInt(k.id.slice(-2), 36) || 0),
        })),
      };
    }),
    cols: p.holon ? [tr('To do'), tr('Working'), tr('Finished')] : [tr('Working'), tr('Stopped'), tr('Earlier')],
    board: p.cards.map((c) => ({ t: c.t, col: c.col, f: c.f, color: c.f === 'none' ? null : colorOf(c.f) })),
    rules: p.rules,
    talks: p.talks.length,
    rack: p.rack.slice(0, 6).map((r) => (r.f ? colorOf(r.f) : null)),
    fresh: p.rack[0] && {
      id: p.rack[0].p + p.rack[0].at,
      f: p.rack[0].f ? colorOf(p.rack[0].f) : null,
      by: p.rack[0].by || p.agents.find((a) => a.state === 'work')?.id,
    },
    door: S.reel ? 0 : waits(p).length,
  }));
}
export const cups = () =>
  Object.entries(S.world?.agents || {})
    .filter(([f, a]) => a.on && a.kind !== 'acp' && (crew(f) || S.world.upkeep?.[f]?.found))
    .map(([f, a]) => ({
      f,
      color: a.color,
      label: a.label,
      v: crew(f)?.left ?? null,
      t: left(f, true),
      on: S.world.projects.some((p) => p.agents.some((x) => x.family === f && x.state === 'work')),
    }));
export const usable = () => Object.entries(S.world?.agents || {}).filter(([f, a]) => a.on && S.world.upkeep?.[f]?.found);
export const kindWord = (k) => WORK[k]?.[1] || tr('Working');
