// First visit: meet you, see who is here, choose projects. Can be skipped at any time
import { lang, tr } from '../i18n.js';
import { $, ago, btn, h, lbtn, fill } from '../dom.js';
import { icon } from '../icons.js';
import { post } from '../net.js';
import { S } from '../state.js';
import { act, oops, run } from './core.js';
import { speak } from './host.js';
import { help, load, patch, speak as language, sw, wardrobe } from './settings.js';

let step = 0;
let more = ''; // the missing agent whose installer is unfolded
export const showing = () => $('#cover').classList.contains('full');
export async function welcome() {
  await load().catch(oops);
  if (!S.settings) return;
  step = 0;
  draw();
}
export function refresh() {
  if (showing() && step === 1 && !$('#cover').contains(document.activeElement?.closest?.('input')))
    load()
      .then(draw)
      .catch(() => {});
}
act.greeting = () => showing() && draw();
function close() {
  $('#cover').replaceChildren();
  $('#cover').className = '';
  patch({ onboarded: true }).catch(oops);
  speak(tr('This is your desk, and every room is a project. Click into one to talk to the people inside. The arrow keys walk you around.'), [
    [tr('Show me around'), () => act.tour(), 'main'],
    [tr('I will look around myself'), () => act.shush()],
  ]);
}
const to = (n) => () => {
  step = n;
  draw();
};
function draw() {
  const c = S.settings.config;
  const P = [
    () => [
      h('h2', null, tr('Hi, I am the host.')),
      h('p', null, tr("I look after everyone's work here. First, what should we call you?")),
      wardrobe('codex', 0, c.ui.me, c.ui.me.color, (x) => patch({ ui: { me: x } }).catch(oops), {
        name: c.ui.me.name,
        colors: true,
      }),
      h(
        'div.foot',
        null,
        btn('main', tr('Done'), to(1)),
        btn('soft', tr('Skip for now'), close),
        btn('link', lang === 'zh' ? 'English' : '中文', () => language(lang === 'zh' ? 'en' : 'zh')),
      ),
    ],
    () => {
      const L = Object.entries(c.agents);
      const any = L.some(([k]) => S.settings.agents[k]?.found);
      return [
        h('h2', null, any ? tr('See who is here') : tr('Which agent do you use?')),
        h(
          'p',
          null,
          any
            ? tr('One is enough. The office uses the programs on your computer and asks for no extra accounts or keys.')
            : tr('The office works with the coding agents on your computer. One is enough, more can come later.'),
        ),
        h(
          'ul.list.who',
          null,
          L.map(([k, a]) => {
            const u = S.settings.agents[k] || {};
            const wait = u.busy === 'check' || (u.found && u.ok == null);
            const need = help(k, a, u);
            return h(
              'li',
              { style: { '--c': a.color } },
              h('i.sq'),
              h(
                'div.fill',
                null,
                h('b', null, a.label),
                need
                  ? null
                  : h(
                      'small',
                      null,
                      wait
                        ? tr('Checking in…')
                        : u.ok
                          ? [tr('Here'), u.account, u.version && tr('version {0}', u.version)].filter(Boolean).join(' · ')
                          : u.error || tr('Something is wrong'),
                    ),
                need && (any && !u.found && !u.busy && more !== k ? btn('link', tr('Not installed. Add it?'), () => ((more = k), draw())) : need),
              ),
              need ? null : icon(u.ok === false ? 'alert' : wait ? 'dots' : 'check'),
            );
          }),
        ),
        h(
          'div.foot',
          null,
          btn('main', tr('Continue'), to(2)),
          btn(
            'soft',
            tr('Look again'),
            run(async () => {
              await Promise.all(L.filter(([k]) => S.settings.agents[k]?.found).map(([k]) => post('agents/check', { id: k })));
              await load();
              draw();
            }),
          ),
          lbtn('back', tr('Back'), to(0), 'soft'),
        ),
      ];
    },
    () => {
      const L = S.settings.projects;
      return [
        h('h2', null, L.length ? tr('Bring these projects in?') : tr('No projects found yet')),
        h(
          'p',
          null,
          L.length
            ? tr('Found in the history of your agents. Switched off only means hidden, you can turn them on again any time.')
            : tr('Add a folder in the settings and it becomes a room.'),
        ),
        h(
          'ul.list',
          null,
          L.slice(0, 12).map((p) =>
            h(
              'li',
              null,
              sw(
                !p.hidden,
                (v) =>
                  patch({ projects: [{ path: p.path, hidden: !v }] })
                    .then(draw)
                    .catch(oops),
                p.name,
              ),
              h('div.fill', null, h('b', null, p.name), h('small', null, p.folder)),
              h('time', null, p.last ? ago(p.last) : ''),
            ),
          ),
        ),
        h(
          'div.foot',
          null,
          btn('main', tr('Enter the office'), close),
          lbtn('plus', tr('Add a folder'), () => (close(), act.shush(), act.settings('projects')), 'soft'),
          lbtn('back', tr('Back'), to(1), 'soft'),
        ),
      ];
    },
  ];
  $('#cover').className = 'full';
  fill($('#cover'), h('div.hello', { role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Welcome') }, P[step]()));
  $('#cover .main').focus({ preventScroll: true });
}
