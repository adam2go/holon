// Settings: projects, agents, editor, experience, diagnostics. Changes apply at once, there is no save button
import { tr } from '../i18n.js';
import { $, ago, btn, copy, fill, h, ibtn, lbtn } from '../dom.js';
import { icon } from '../icons.js';
import { get, post } from '../net.js';
import { mirror } from '../scene/mirror.js';
import { colorOf, S } from '../state.js';
import { EFFORT, MODES } from './dialogue.js';
import { act, oops, run, sheet, toast, ui } from './core.js';

const TABS = [
  ['projects', 'folder', tr('Projects')],
  ['agents', 'team', tr('Agents')],
  ['editor', 'code', tr('Editor')],
  ['me', 'user', tr('You')],
  ['feel', 'sun', tr('Experience')],
  ['check', 'wrench', tr('Diagnostics')],
];
const ED = {
  vscode: 'VS Code',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  'vscode-insiders': 'VS Code Insiders',
  zed: 'Zed',
  idea: 'IntelliJ IDEA',
  finder: tr('Folder'),
};
let glass = null; // The dressing mirror
let tab = 'projects';
let pane = null;
let dressed = false; // You just changed your own clothes

export async function load() {
  S.settings = await get('settings');
  return S.settings;
}
export const patch = async (p) => (S.settings = await post('config', p));
export async function open(t) {
  tab = t || tab;
  if (!S.settings) await load().catch(oops);
  if (!S.settings) return;
  draw();
  load().then(redraw).catch(oops);
}
export const speak = (v) => patch({ ui: { lang: v } }).then(() => location.reload(), oops);
export function closed() {
  glass?.off();
  glass = null;
  pane = null;
  // The settings cover the picture, so show the new look once they close
  if (dressed) ui.stage.you.show();
  dressed = false;
}
// When a check or update finishes, redraw only the agents page
act.agents = () => {
  redraw();
  act.greeting?.();
};
export function agentsChanged() {
  if (!pane?.isConnected || tab !== 'agents' || pane.contains(document.activeElement?.closest?.('input')))
    return S.settings && load().catch(() => {});
  load()
    .then(redraw)
    .catch(() => {});
}
function redraw() {
  if (!pane?.isConnected) return;
  const y = pane.scrollTop;
  page();
  pane.scrollTop = y;
}
function draw() {
  closed();
  pane = h('div.in');
  sheet(
    h(
      'div.set',
      null,
      h(
        'div.snav',
        { role: 'tablist' },
        TABS.map(([k, i, t]) => btn('', [icon(i), t], () => ((tab = k), draw()), { role: 'tab', 'aria-selected': k === tab })),
      ),
      pane,
    ),
    { cls: 'wide', label: tr('Settings') },
  );
  page();
}
function page() {
  glass?.off();
  glass = null;
  fill(pane, ...[PAGES[tab]()].flat(9).filter(Boolean));
}
const save = (p, then) =>
  patch(p)
    .then(() => (redraw(), then?.()))
    .catch(oops);
export const sw = (on, f, label) =>
  btn('sw', null, (e) => (e.currentTarget.setAttribute('aria-checked', String(!on)), f(!on)), {
    role: 'switch',
    'aria-checked': String(!!on),
    'aria-label': label,
  });
const pick = (v, list, f, label) => {
  const s = h(
    'select.field',
    { 'aria-label': label, onchange: () => f(s.value) },
    list.map(([k, t]) => h('option', { value: k }, t)),
  );
  s.value = v;
  return s;
};
const row = (t, d, x) => h('div', null, h('div.lab', null, h('b', { style: { 'font-weight': 600 } }, t), d && h('small', null, d)), x);
const title = (t, d) => h('header', null, h('h3', null, t), d && h('small', null, d));

export const PAINT = ['#2f7468', '#3f5288', '#b0573f', '#7b4d70', '#45708f', '#66763f'];
const PAGES = {
  projects() {
    const c = S.settings.config;
    const L = S.settings.projects;
    return [
      title(tr('Projects'), tr('Every project is a room. Folders where you have used Claude, Codex or Antigravity show up here by themselves.')),
      h(
        'ul.list',
        null,
        L.map((p, at) => {
          const name = h('input.field', {
            value: p.name,
            'aria-label': tr('Name'),
            style: { width: '128px', 'min-width': '0' },
            onchange: () => save({ projects: [{ path: p.path, name: name.value.trim() }] }),
          });
          return h(
            'li',
            { style: { 'flex-wrap': 'wrap' } },
            sw(!p.hidden, (on) => save({ projects: [{ path: p.path, hidden: !on }] }), tr('Show {0} on the desk', p.name)),
            name,
            h(
              'div.fill',
              null,
              h('small', { title: p.folder }, p.folder),
              h(
                'small',
                { class: p.missing ? 'bad' : '' },
                p.missing
                  ? tr('The folder is gone')
                  : [
                      p.families.map((f) => c.agents[f]?.label).join(' + '),
                      p.last ? tr('used {0}', ago(p.last)) : tr('not used yet'),
                      p.holon ? tr('has a board') : '',
                    ]
                      .filter(Boolean)
                      .join(' · '),
              ),
            ),
            h(
              'div.sws',
              { role: 'group', 'aria-label': tr('Wall colour') },
              PAINT.map((q, i) =>
                btn('', null, () => save({ projects: [{ path: p.path, theme: i }] }), {
                  style: { '--q': q, width: '22px', height: '22px' },
                  'aria-pressed': String(p.theme === i),
                  'aria-label': tr('Wall colour {0}', i + 1),
                }),
              ),
            ),
            pick(
              p.editor || '',
              [['', tr('Default editor')], ...S.settings.editors.map((e) => [e.id, e.name])],
              (v) => save({ projects: [{ path: p.path, editor: v }] }),
              tr('Which editor'),
            ),
            at
              ? ibtn('up', tr('Move {0} to the front', p.name), () => save({ order: [p, ...L.filter((x) => x !== p)].map((x) => x.path) }))
              : h('span.ib', { 'aria-hidden': 'true' }),
          );
        }),
      ),
      L.length ? null : h('p.dim', null, tr('No projects yet.')),
      h(
        'div.foot',
        null,
        lbtn('plus', tr('Add a folder'), () => folders(''), 'main row'),
      ),
      h(
        'div.opts',
        { style: { 'margin-top': '18px' } },
        row(
          tr('Find new projects by itself'),
          tr('A new folder you open with an agent elsewhere becomes a room'),
          sw(c.discover, (v) => save({ discover: v }), tr('Find new projects by itself')),
        ),
      ),
    ];
  },
  agents() {
    const c = S.settings.config.agents;
    return [
      title(tr('Agents'), tr('The office uses the programs already signed in on your computer. It never touches your accounts or keys.')),
      Object.entries(c).map(([k, a]) => agent(k, a, S.settings.agents[k] || {})),
      h('details', { style: { 'margin-top': '16px' } }, h('summary', null, tr('Connect another one')), newAgent()),
      h(
        'div.opts',
        { style: { 'margin-top': '16px' } },
        row(
          tr('How many may be busy at once'),
          tr('More makes your computer slower and uses quota faster'),
          pick(
            String(S.settings.config.limit),
            [1, 2, 3, 4, 6, 8, 12].map((n) => [String(n), tr('{0}', n)]),
            (v) => save({ limit: +v }),
            tr('How many may be busy at once'),
          ),
        ),
        row(
          tr('Ask for hours left'),
          tr('Every 5 minutes, uses no quota'),
          sw(S.settings.config.quota, (v) => save({ quota: v }), tr('Ask for hours left')),
        ),
      ),
    ];
  },
  editor() {
    const L = S.settings.editors;
    const c = S.settings.config;
    return [
      title(tr('Editor'), tr('Files, changes and conversations open in your editor with one click.')),
      h(
        'div.opts',
        null,
        row(
          tr('Open with'),
          tr('You can choose another one for each project'),
          pick(c.editor, [...new Map([[c.editor, ED[c.editor]], ...L.map((e) => [e.id, e.name])])], (v) => save({ editor: v }), tr('Default editor')),
        ),
      ),
      h('h4', null, tr('Put the office inside your editor')),
      h(
        'p.dim',
        null,
        tr(
          'A small extension: the office in a side panel, who is busy and what waits for you in the status bar, and selected code sent straight to someone in the room.',
        ),
      ),
      h(
        'ul.list',
        null,
        L.filter((e) => e.can_plugin).map((e) =>
          h(
            'li',
            null,
            h('div.fill', null, h('b', null, e.name), h('small', null, e.plugin ? tr('version {0} installed', e.plugin) : tr('not installed'))),
            btn(
              e.plugin ? 'soft' : 'main',
              e.plugin ? tr('Reinstall') : tr('Install'),
              run(async () => {
                S.settings = await post('plugin', { editor: e.id });
                redraw();
                toast(tr('Installed. In {0}, press ⇧⌘P and type "Holon".', e.name), { secs: 10 });
              }),
            ),
          ),
        ),
      ),
    ];
  },
  me() {
    const me = S.settings.config.ui.me;
    return [
      title(tr('You'), tr('How you look in the office.')),
      wardrobe('codex', 0, me, me.color, (x) => ((dressed = true), patch({ ui: { me: x } }).catch(oops)), { name: me.name, colors: true }),
      others(),
    ];
  },
  feel() {
    const u = S.settings.config.ui;
    const set = (k) => (v) => save({ ui: { [k]: v } });
    return [
      title(tr('Experience')),
      h(
        'div.opts',
        null,
        row(tr('Sound'), tr('A short sound when someone knocks, finishes, or brings something new'), sw(u.sound, set('sound'), tr('Sound'))),
        row(tr('Background music'), tr('Very soft. The record player on the cabinet works too'), sw(u.music, set('music'), tr('Background music'))),
        row(
          tr('System notifications'),
          tr('Tells you when someone needs you or finishes while the page is in the background'),
          sw(
            u.notify,
            async (v) => {
              if (v && (await Notification.requestPermission()) !== 'granted') {
                toast(tr('Your browser does not allow notifications. Turn them on in the site settings next to the address bar.'), { bad: true });
                return redraw();
              }
              set('notify')(v);
            },
            tr('System notifications'),
          ),
        ),
        row(
          tr('Animation'),
          tr('Calm: people appear where they belong, without walking or playing'),
          pick(
            u.motion,
            [
              ['full', tr('Lively')],
              ['calm', tr('Calm')],
            ],
            set('motion'),
            tr('Animation'),
          ),
        ),
        row(
          tr('Language'),
          null,
          pick(
            u.lang || '',
            [
              ['', tr('Same as the browser')],
              ['en', 'English'],
              ['zh', '中文'],
            ],
            speak,
            tr('Language'),
          ),
        ),
        row(
          tr('Light'),
          null,
          pick(
            u.light,
            [
              ['auto', tr('Follow the time of day')],
              ['day', tr('Always day')],
              ['night', tr('Always night')],
            ],
            set('light'),
            tr('Light'),
          ),
        ),
        S.settings.autostart == null
          ? null
          : row(
              tr('Open the office when I log in'),
              tr('Runs in the background without opening a page'),
              sw(
                S.settings.autostart,
                (v) =>
                  post('autostart', { on: v })
                    .then((s) => ((S.settings = s), redraw()))
                    .catch((e) => (oops(e), redraw())),
                tr('Open the office when I log in'),
              ),
            ),
      ),
      h(
        'div.foot',
        null,
        lbtn('play', tr('See the welcome tour again'), () => (act.shut(), act.welcome()), 'soft'),
      ),
    ];
  },
  check() {
    const out = h('div', null, h('p.dim', null, tr('Checking…')));
    get('doctor')
      .then((d) => {
        const ok = (x, t) => h('li', null, icon(x ? 'check' : 'alert', 18), h('span', { class: x ? 'fill' : 'fill bad' }, t));
        const A = Object.entries(d.agents).map(([k, a]) =>
          ok(
            a.ok,
            tr(
              '{0} {1}: {2}',
              S.settings.config.agents[k]?.label || k,
              a.version || '',
              !a.found ? tr('program not found') : a.busy ? tr('being checked') : a.ok ? tr('all good') : a.error || tr('not checked yet'),
            ),
          ),
        );
        const un = Object.entries(d.unknown || {});
        fill(
          out,
          h(
            'ul.list',
            null,
            ok(true, tr('Office {0}, port {1}, {2}, Python {3}', d.version, d.port, d.system, d.python)),
            A,
            ok(
              d.editors.length > 1,
              d.editors.length > 1
                ? tr('Editors found: ') +
                    d.editors
                      .filter((e) => e.id !== 'finder')
                      .map((e) => e.name)
                      .join(' + ')
                : tr('No editor found'),
            ),
            Object.entries(d.quota || {}).map(([k, v]) => ok(false, tr('Hours left unknown ({0}): {1}', S.settings.config.agents[k]?.label || k, v))),
            un.length
              ? ok(false, tr('Unknown messages, the other side may have been updated: ') + un.map(([k, n]) => `${k} ×${n}`).join(tr(', ')))
              : null,
          ),
          h(
            'p.dim',
            { style: { margin: '12px 0' } },
            tr('{0} conversations visible, {1} kept by the office. All data stays on this computer: {2}', d.sessions, d.talks, d.home),
          ),
          d.log.length
            ? h('details', null, h('summary', null, tr('Recent log')), h('pre.out', { style: { 'margin-top': '8px' } }, d.log.join('\n')))
            : null,
          h(
            'div.foot',
            null,
            lbtn('diff', tr('Copy the report'), () => (copy(JSON.stringify(d, null, 2)), toast(tr('Copied. It contains no conversations.'))), 'soft'),
            lbtn(
              'redo',
              tr('Check everything again'),
              run(async () => {
                await Promise.all(
                  Object.keys(d.agents)
                    .filter((k) => d.agents[k].found)
                    .map((k) => post('agents/check', { id: k })),
                );
                redraw();
              }),
              'soft',
            ),
          ),
        );
      })
      .catch((e) => fill(out, h('p.bad', null, e.message)));
    return [title(tr('Diagnostics'), tr('When something is off, look here first.')), out];
  },
};
function agent(k, a, u) {
  const set = (x) => save({ agents: { [k]: x } });
  const busy = { check: tr('Checking this one…'), update: tr('Updating…'), install: tr('Installing…'), login: tr('Signing in…') }[u.busy];
  const M = u.models || [];
  const m = M.find((x) => x.id === a.model) || M[0];
  const bin = h('input.field', {
    value: a.bin || '',
    placeholder: u.bin || tr('found automatically'),
    'aria-label': tr('Program location'),
    onchange: () => set({ bin: bin.value.trim() }),
  });
  const state = busy
    ? busy
    : !u.found
      ? tr('not installed yet')
      : u.login === false
        ? tr('not signed in')
        : u.ok
          ? tr('ready to work')
          : u.ok === false
            ? u.error || tr('has a problem')
            : tr('not checked');
  return h(
    'div.agent',
    { style: { '--c': a.color } },
    h(
      'div.hd',
      null,
      h('i.sq'),
      h(
        'div.fill',
        null,
        h('b', null, a.label),
        h(
          'small',
          { class: u.found && u.ok === false && u.login !== false && !busy ? 'bad' : '' },
          [state, u.version && tr('version {0}', u.version), u.from, u.account && u.account[0].toUpperCase() + u.account.slice(1)]
            .filter(Boolean)
            .join(' · '),
        ),
      ),
      sw(a.on, (v) => set({ on: v }), a.label),
    ),
    a.on ? help(k, a, u) : null,
    a.on && u.found
      ? h(
          'div.grid',
          null,
          h(
            'label',
            null,
            tr('How far it may go by default'),
            pick(
              a.mode,
              Object.entries(MODES).map(([x, [t]]) => [x, t]),
              (v) => set({ mode: v }),
              tr('How far it may go by default'),
            ),
          ),
          M.length
            ? h(
                'label',
                null,
                tr('Default model'),
                pick(
                  a.model || '',
                  [['', tr('Up to the agent')], ...M.map((x) => [x.id, x.label || x.id])],
                  (v) => set({ model: v, effort: '' }),
                  tr('Default model'),
                ),
              )
            : null,
          m?.efforts?.length
            ? h(
                'label',
                null,
                tr('How long it thinks by default'),
                pick(
                  a.effort || '',
                  [['', tr('Up to the agent')], ...m.efforts.map((e) => [e, EFFORT[e] || e])],
                  (v) => set({ effort: v }),
                  tr('How long it thinks by default'),
                ),
              )
            : null,
        )
      : null,
    h(
      'details',
      { style: { 'margin-top': '11px' } },
      h('summary.sm', null, tr('Version and location')),
      h(
        'div.grid',
        null,
        a.kind === 'acp'
          ? h('label', null, tr('Start command'), h('input.field', { value: a.command, onchange: (e) => set({ command: e.target.value.trim() }) }))
          : h('label', null, tr('Program location (empty: find it automatically)'), bin),
      ),
      u.was && u.was !== u.version
        ? h('p.sm', { style: { 'margin-top': '8px' } }, tr('Updated from {0} to {1} and checked again.', u.was, u.version))
        : null,
      h(
        'div.foot',
        null,
        u.found
          ? btn(
              'soft',
              tr('Check'),
              run(async () => {
                await post('agents/check', { id: k });
                await load();
                redraw();
              }),
            )
          : null,
        u.can_update
          ? btn(
              'soft',
              tr('Update to the latest'),
              run(async () => {
                await post('agents/update', { id: k });
                toast(tr('{0} is updating. It is checked again when done.', a.label));
              }),
            )
          : null,
        a.kind === 'acp' ? btn('soft no', tr('Remove'), () => save({ agents: { [k]: null } })) : null,
      ),
      u.via ? h('p.sm', { style: { 'margin-top': '8px' } }, u.via) : null,
      u.log ? h('pre.out', { style: { 'margin-top': '8px', 'max-height': '140px' } }, u.log) : null,
    ),
  );
}
// What a missing or signed-out agent needs. Also used on the welcome page
const say = (path, body) => run(async () => (await post(path, body), await load(), act.agents()));
export function help(k, a, u) {
  const live = u.live || {};
  if (u.busy === 'install' || u.busy === 'login') {
    const code = h('input.field', {
      placeholder: tr('Code from the browser, if it asks for one'),
      'aria-label': tr('Code from the browser, if it asks for one'),
    });
    const send = (e) => (
      e.preventDefault(),
      code.value.trim() && post('agents/code', { id: k, text: code.value }).then(() => (code.value = ''), oops)
    );
    return h(
      'div.need',
      null,
      h(
        'p',
        null,
        u.busy === 'install'
          ? tr('Installing {0}. This can take a few minutes.', a.label)
          : tr('Finish signing in in your browser. This page notices when you are done.'),
      ),
      live.lines?.length ? h('pre.out', null, live.lines.join('\n')) : null,
      u.busy === 'login' && live.lines?.length ? h('form.foot', { onsubmit: send }, code, h('button.soft', { type: 'submit' }, tr('Send'))) : null,
      h(
        'div.foot',
        null,
        live.url ? h('a.soft', { href: live.url, target: '_blank', rel: 'noopener' }, tr('Open the page again')) : null,
        btn('soft', tr('Cancel'), say('agents/cancel', { id: k })),
      ),
    );
  }
  const log = u.log ? h('pre.out', null, u.log) : null;
  if (!u.found && u.install)
    return h(
      'div.need',
      null,
      h('p.dim', null, tr('This runs the official installer:')),
      h('code.cmd', null, u.install),
      log,
      h(
        'div.foot',
        null,
        btn('main', tr('Install {0}', a.label), say('agents/install', { id: k })),
        h('a.soft', { href: u.docs, target: '_blank', rel: 'noopener' }, tr('Instructions')),
      ),
    );
  if (u.found && u.login === false)
    return h(
      'div.need',
      null,
      h('p.dim', null, tr('Its own program opens your browser. The office never sees your password or keys.')),
      log,
      h('div.foot', null, btn('main', tr('Sign in to {0}', a.label), say('agents/login', { id: k }))),
    );
  return null;
}
function newAgent() {
  const f = (p, l) => h('input.field', { placeholder: p, 'aria-label': l });
  const id = f('gemini', tr('Short name'));
  const name = f('Gemini', tr('Name'));
  const cmd = f('gemini --acp', tr('Start command'));
  return h(
    'div',
    null,
    h(
      'p.dim',
      { style: { margin: '8px 0 12px' } },
      tr('Anything that speaks ACP (Agent Client Protocol) works, for example Gemini CLI: gemini --acp.'),
    ),
    h(
      'div.agent',
      { style: { border: 0, padding: 0 } },
      h(
        'div.grid',
        { style: { margin: 0 } },
        h('label', null, tr('Name'), name),
        h('label', null, tr('Short name (lowercase letters)'), id),
        h('label', null, tr('Start command'), cmd),
      ),
    ),
    h(
      'div.foot',
      null,
      btn(
        'main',
        tr('Connect'),
        run(async () => {
          await patch({ agents: { [id.value.trim()]: { label: name.value.trim(), command: cmd.value.trim(), color: '#4f7a4a' } } });
          await post('agents/check', { id: id.value.trim() }).catch(oops);
          await load();
          redraw();
        }),
      ),
    ),
  );
}
// Choose a folder
async function folders(path) {
  let r;
  try {
    r = await get('browse', { path });
  } catch (e) {
    return oops(e);
  }
  if (!pane?.isConnected) return;
  const add = (p) =>
    run(async () => {
      S.settings = await post('projects', { path: p });
      redraw();
      toast(tr('One more room.'));
    });
  fill(
    pane,
    title(tr('Choose a folder'), r.path),
    h(
      'div.row',
      null,
      r.up ? lbtn('up', tr('Up one level'), () => folders(r.up), 'soft') : null,
      r.path !== r.home ? lbtn('user', tr('Home folder'), () => folders(r.home), 'soft') : null,
      btn('main', tr('Use this folder'), add(r.path)),
    ),
    h(
      'ul.list',
      { style: { 'margin-top': '10px' } },
      r.rows.map((x) =>
        h(
          'li',
          null,
          icon(x.code ? 'code' : 'folder'),
          btn('fill', h('b', { style: { 'font-weight': x.code ? 650 : 450 } }, x.name), () => folders(x.path)),
          x.on ? h('span.sm', null, tr('already here')) : btn('soft', tr('Add it'), add(x.path)),
        ),
      ),
      r.rows.length ? null : h('li', null, h('span.dim', null, tr('No folders inside.'))),
    ),
    h('div.foot', null, lbtn('back', tr('Back to projects'), page, 'soft')),
  );
  $('.in', $('#sheet')).scrollTop = 0;
}

// Agents can change clothes too: a shortcut, without finding them in a room first
function others() {
  const all = S.world.projects.flatMap((p) => p.agents.slice(0, 4).map((a) => ({ p, a })));
  if (!all.length) return null;
  return h(
    'div.crewlist',
    null,
    h('h5', null, tr('Dress up the others')),
    h(
      'div.sws',
      null,
      all
        .slice(0, 12)
        .map(({ p, a }) =>
          btn('t', [h('i.led', { style: { '--c': a.color } }), a.name, h('small', null, p.name)], () => (act.go(p.id), act.dress(a.id))),
        ),
    ),
  );
}

// ---- Dressing up
const HAIR = ['#4a2d22', '#23262e', '#d9a441', '#8a4b2b', '#6b6f78', '#b5533c'];
const SKIN = ['#fbe0cb', '#e9b994', '#f4cfae', '#c98d66', '#f8dcc8', '#a86f4c'];
const HAIRS = {
  side: tr('Side part'),
  bob: tr('Bob'),
  bun: tr('Bun'),
  pony: tr('Ponytail'),
  curl: tr('Curls'),
  spike: tr('Spikes'),
  flat: tr('Buzz cut'),
  cap: tr('Beanie'),
};
const TOPS = { hood: tr('Hoodie'), tee: tr('T-shirt'), stripe: tr('Stripes'), scarf: tr('Scarf'), bib: tr('Overalls') };
const COLORS = ['#f6b92f', '#e0567a', '#3f8fd0', '#57a872', '#b0573f', '#7b5cc4', '#30343d'];
export function wardrobe(family, n, look, color, change, { name = '', colors = false } = {}) {
  const v = { ...look };
  let col = color;
  let nm = name;
  const cv = h('canvas');
  const right = h('div');
  const go = (x) => {
    Object.assign(v, x);
    glass?.wear(family, n, v, col);
    draw2();
    change({ ...v, name: nm, ...(colors ? { color: col } : {}) });
  };
  const swatch = (list, key) =>
    h(
      'div.sws',
      null,
      list.map((q, i) =>
        btn('', null, () => go({ [key]: i }), { style: { '--q': q }, 'aria-pressed': String(v[key] === i), 'aria-label': tr('No. {0}', i + 1) }),
      ),
    );
  const words = (map, key) =>
    h(
      'div.sws',
      null,
      Object.entries(map).map(([k, t]) => btn('t', t, () => go({ [key]: k }), { 'aria-pressed': String(v[key] === k) })),
    );
  const draw2 = () => {
    const f = h('input.field', {
      value: nm,
      maxlength: 16,
      'aria-label': tr('Name'),
      style: { width: '100%' },
      onchange: () => ((nm = f.value.trim()), go({})),
    });
    fill(
      right,
      h('h5', null, tr('Name')),
      f,
      h('h5', null, tr('Hair')),
      words(HAIRS, 'hair'),
      h('h5', null, tr('Hair colour')),
      swatch(HAIR, 'hc'),
      h('h5', null, tr('Skin')),
      swatch(SKIN, 'skin'),
      h('h5', null, tr('Clothes')),
      words(TOPS, 'top'),
      ...(colors
        ? [
            h('h5', null, tr('Clothes colour')),
            h(
              'div.sws',
              null,
              COLORS.map((q) =>
                btn('', null, () => ((col = q), go({})), {
                  style: { '--q': q },
                  'aria-pressed': String(q === col),
                  'aria-label': tr('Colour {0}', q),
                }),
              ),
            ),
          ]
        : []),
      h('h5', null, tr('Extras')),
      h(
        'div.sws',
        null,
        btn('t', tr('Glasses'), () => go({ glasses: !v.glasses }), { 'aria-pressed': String(!!v.glasses) }),
        btn('t', tr('Headphones'), () => go({ phones: !v.phones }), { 'aria-pressed': String(!!v.phones) }),
      ),
    );
  };
  draw2();
  queueMicrotask(() => {
    if (!cv.isConnected) return;
    glass?.off();
    glass = mirror(cv);
    glass.wear(family, n, v, col);
  });
  return h('div.look', null, cv, right);
}
export function dress(p, a) {
  closed();
  let t = 0;
  const change = (x) => {
    clearTimeout(t);
    t = setTimeout(
      () =>
        patch({
          people: {
            [p.id + '|' + a.id]: {
              name: x.name === auto ? '' : x.name,
              look: { hair: x.hair, top: x.top, skin: x.skin, hc: x.hc, glasses: x.glasses, phones: x.phones },
            },
          },
        }).catch(oops),
      250,
    );
  };
  const auto = a.name;
  sheet(
    [
      h('header', null, h('small', null, p.name), h('h3', null, tr('Dress up {0}', a.name))),
      wardrobe(a.family, a.face, a.look || {}, colorOf(a.family), change, { name: a.name }),
    ],
    { label: tr('Dress up') },
  );
}
