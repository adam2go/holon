// The editor extension of the Holon office. It talks only to the office on this computer, never to the network, and reads no code:
// only the text you select and hand over yourself is sent.
'use strict';
const vscode = require('vscode');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const t = vscode.l10n.t; // Chinese: l10n/bundle.l10n.zh-cn.json

const HOME = os.homedir();
const read = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
};
// Where the office keeps its data. Same rules as src/holon/office/paths.py
function dataDir() {
  if (process.env.HOLON_OFFICE_HOME) return process.env.HOLON_OFFICE_HOME;
  if (process.platform === 'darwin') return path.join(HOME, 'Library', 'Application Support', 'Holon');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || HOME, 'Holon');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'holon');
}
function office() {
  try {
    const port = JSON.parse(read(path.join(dataDir(), 'run.json'))).port;
    const token = read(path.join(dataDir(), 'token')).trim();
    return Number.isInteger(port) && port > 0 && port < 65536 && token ? { port, token } : null;
  } catch {
    return null;
  }
}
function ask(what, token) {
  const o = office();
  if (!o) return Promise.resolve(null);
  return new Promise((done) => {
    const r = http.get({ host: '127.0.0.1', port: o.port, path: '/api/' + what, headers: token ? { 'x-holon-token': o.token } : {}, timeout: 4000 }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (c) => s.length < 1e6 && (s += c));
      res.on('end', () => {
        try {
          done(res.statusCode === 200 ? JSON.parse(s) : null);
        } catch {
          done(null);
        }
      });
    });
    r.on('timeout', () => r.destroy());
    r.on('error', () => done(null));
  });
}
const alive = async () => (await ask('health'))?.app === 'holon-office';

// ---- Start the office when it is closed
function command() {
  const set = vscode.workspace.getConfiguration('holonOffice').get('command');
  if (set) return set;
  const exe = process.platform === 'win32' ? 'holon.exe' : 'holon';
  const dirs = [path.join(HOME, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH || '').split(path.delimiter)];
  return dirs.map((d) => path.join(d, exe)).find((p) => fs.existsSync(p)) || '';
}
let starting = null;
function start() {
  starting ||= (async () => {
    if (await alive()) return true;
    const cmd = command();
    if (!cmd) {
      vscode.window.showErrorMessage(t('Cannot find the holon command. Search for holonOffice.command in the settings and enter where it is.'));
      return false;
    }
    try {
      const p = cp.spawn(cmd, ['office', '--no-open'], { cwd: HOME, detached: true, stdio: 'ignore' });
      p.on('error', () => {});
      p.unref();
    } catch {
      return false;
    }
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await alive()) return true;
    }
    vscode.window.showErrorMessage(t('The office did not open. Run `holon doctor` in a terminal to see why.'));
    return false;
  })().finally(() => (starting = null));
  return starting;
}

// ---- Which project is being looked at
function root() {
  const e = vscode.window.activeTextEditor;
  const f = (e && vscode.workspace.getWorkspaceFolder(e.document.uri)) || (vscode.workspace.workspaceFolders || [])[0];
  return f && f.uri.scheme === 'file' ? f.uri.fsPath : '';
}

// ---- The panel shows the same page as the browser
let panel = null;
let waiting = null;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function page(o, project) {
  const n = crypto.randomBytes(16).toString('base64');
  const site = `http://127.0.0.1:${o.port}`;
  const src = `${site}/#t=${encodeURIComponent(o.token)}&embed=1${project ? '&p=' + encodeURIComponent(project) : ''}`;
  return `<!doctype html><html lang="${esc(vscode.env.language)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${site}; style-src 'nonce-${n}'; script-src 'nonce-${n}'">
<style nonce="${n}">html,body{height:100%;margin:0;padding:0;overflow:hidden;background:#a0c9b8}iframe{border:0;width:100%;height:100%;display:block}</style></head>
<body><iframe id="f" title="${esc(t('Office'))}" src="${esc(src)}" allow="clipboard-write; autoplay"></iframe>
<script nonce="${n}">
const vs = acquireVsCodeApi(), f = document.getElementById('f'), site = ${JSON.stringify(site)};
vs.setState({ open: true });
addEventListener('message', (e) => {
  if (e.source === f.contentWindow) { if (e.origin === site && e.data && e.data.type) vs.postMessage(e.data); }
  else if (e.data && e.data.type === 'office') f.contentWindow.postMessage(e.data, site);
});
</script></body></html>`;
}
const closed = () => `<!doctype html><html lang="${esc(vscode.env.language)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"></head><body style="display:grid;place-items:center;height:90vh;font-size:14px">${esc(t('Opening the office…'))}</body></html>`;
async function fill(p, project) {
  p.webview.html = closed();
  if (!(await start())) return;
  const o = office();
  if (o && panel === p) {
    p.port = o.port;
    p.webview.html = page(o, project);
  }
}
function adopt(p) {
  panel = p;
  p.iconPath = vscode.Uri.file(path.join(__dirname, 'icon.svg'));
  p.webview.options = { enableScripts: true };
  p.webview.onDidReceiveMessage((m) => {
    if (m.type === 'ready') {
      const w = waiting;
      waiting = null;
      if (w) p.webview.postMessage(w);
    }
    if (m.type === 'link' && /^https?:\/\//i.test(m.url || '')) vscode.env.openExternal(vscode.Uri.parse(m.url));
  });
  p.onDidDispose(() => {
    if (panel === p) panel = null;
  });
}
async function open(text) {
  const project = root();
  const m = { type: 'office', project, text: text || '' };
  if (panel) {
    panel.reveal(undefined, false);
    if ((await alive()) && office().port === panel.port) return panel.webview.postMessage(m);
  } else {
    adopt(
      vscode.window.createWebviewPanel('holonOffice', t('Office'), vscode.ViewColumn.Beside, {
        enableScripts: true,
        retainContextWhenHidden: true,
      }),
    );
  }
  waiting = m;
  return fill(panel, project);
}
async function hand() {
  const e = vscode.window.activeTextEditor;
  if (!e || e.selection.isEmpty) return vscode.window.showInformationMessage(t('Select some code or text first.'));
  const f = vscode.workspace.asRelativePath(e.document.uri, false);
  const a = e.selection.start.line + 1;
  const b = e.selection.end.line + 1;
  const body = e.document.getText(e.selection).slice(0, 18000);
  const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) || []).map((x) => x.length + 1)));
  return open(`${a === b ? t('{0}, line {1}:', f, a) : t('{0}, lines {1}–{2}:', f, a, b)}\n${fence}${e.document.languageId}\n${body}\n${fence}\n`);
}

// ---- Status bar: how many are working, how much waits for you
let bar = null;
let known = null;
async function look() {
  const s = await ask('pulse', true);
  if (!bar) return;
  if (!s) {
    bar.text = '$(organization)';
    bar.tooltip = t('The office is closed. Click to open it.');
    bar.backgroundColor = undefined;
    return;
  }
  bar.text = '$(organization)' + (s.work ? ' ' + t('{0} working', s.work) : '') + (s.waits.length ? ` $(bell-dot) ${s.waits.length}` : '');
  bar.backgroundColor = s.waits.length ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  bar.tooltip = [s.work ? t('{0} working', s.work) : t('Everyone is resting'), ...s.waits.slice(0, 6).map((w) => `${w.project}: ${w.text}`)].join('\n');
  bar.accessibilityInformation = { label: t('Office, {0} working, {1} waiting for you', s.work, s.waits.length) };
  const mine = root();
  const now = new Set(s.waits.map((w) => w.id));
  if (known && vscode.workspace.getConfiguration('holonOffice').get('notify') && vscode.window.state.focused && !(panel && panel.visible)) {
    const w = s.waits.find((x) => !known.has(x.id) && x.root === mine);
    if (w) vscode.window.showInformationMessage(w.text, t('Have a look')).then((x) => x && open());
  }
  known = now;
}

function activate(ctx) {
  bar = vscode.window.createStatusBarItem('holonOffice', vscode.StatusBarAlignment.Left, 40);
  bar.name = t('Holon Office');
  bar.command = 'holonOffice.open';
  bar.text = '$(organization)';
  bar.show();
  const every = setInterval(() => vscode.window.state.focused && look(), 8000);
  ctx.subscriptions.push(
    bar,
    { dispose: () => clearInterval(every) },
    vscode.window.onDidChangeWindowState((s) => s.focused && look()),
    vscode.commands.registerCommand('holonOffice.open', () => open()),
    vscode.commands.registerCommand('holonOffice.hand', hand),
    vscode.commands.registerCommand('holonOffice.browser', async () => {
      if (!(await start())) return;
      const o = office();
      if (o) vscode.env.openExternal(vscode.Uri.parse(`http://127.0.0.1:${o.port}/#t=${o.token}`));
    }),
    vscode.window.registerWebviewPanelSerializer('holonOffice', {
      async deserializeWebviewPanel(p) {
        adopt(p);
        await fill(p, root());
      },
    }),
  );
  look();
  return { look, open, hand, panel: () => panel }; // for tests
}
function deactivate() {
  bar = null;
}
module.exports = { activate, deactivate };
