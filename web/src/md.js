// Shows Markdown written by agents. Builds nodes only and never parses HTML, so whatever it says stays plain text
import { tr } from './i18n.js';
import { btn, copy, h } from './dom.js';

const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^*\n]+(?:\*[^*\n]+)*)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|~~([^~\n]+)~~|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()"'，。；、）】]+)/g;

export function inline(text, open) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1]) out.push(h('code', null, m[2]));
    else if (m[3]) out.push(h('strong', null, inline(m[3], open)));
    else if (m[4]) out.push(h('em', null, inline(m[4], open)));
    else if (m[5]) out.push(h('s', null, m[5]));
    else out.push(link(m[6] || m[8], m[7] || m[8], open));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
function link(text, to, open) {
  if (/^https?:\/\//i.test(to)) return h('a', { href: to, target: '_blank', rel: 'noopener noreferrer' }, text);
  // Everything else is treated as a file in the project
  const m = /^(?:file:\/\/)?([^#?]+)(?:#L(\d+))?/.exec(to);
  return m && open && !/^\w+:/.test(m[1])
    ? btn('fl', text, () => open(decodeURIComponent(m[1].replace(/:(\d+)$/, '')), +(m[2] || /:(\d+)$/.exec(m[1])?.[1] || 0)))
    : h('span', null, text);
}
const cells = (l) =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));

export function code(text, lang) {
  return h(
    'div.code',
    null,
    h(
      'div.ch',
      null,
      h('span', null, lang || ''),
      btn('', tr('Copy'), (e) => (copy(text), (e.target.textContent = tr('Done')))),
    ),
    h('pre', { tabindex: 0 }, text),
  );
}
export function md(text, open) {
  const L = String(text || '')
    .replace(/\r/g, '')
    .split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flush = () => {
    if (para.length)
      out.push(
        h(
          'p',
          null,
          para.flatMap((l, n) => (n ? [h('br'), ...inline(l, open)] : inline(l, open))),
        ),
      );
    para.length = 0;
  };
  while (i < L.length) {
    const l = L[i];
    let m;
    if ((m = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(l))) {
      flush();
      const body = [];
      const end = new RegExp(`^\\s*${m[1][0]}{${m[1].length},}\\s*$`);
      for (i++; i < L.length && !end.test(L[i]); i++) body.push(L[i]);
      i++;
      out.push(code(body.join('\n'), m[2]));
    } else if ((m = /^(#{1,6})\s+(.*)/.exec(l))) {
      flush();
      out.push(h(m[1].length < 3 ? 'h4' : 'h5', null, inline(m[2].replace(/\s+#+$/, ''), open)));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      flush();
      out.push(h('hr'));
      i++;
    } else if (/^\s*\|.*\|/.test(l) && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(L[i + 1] || '')) {
      flush();
      const head = cells(l);
      const rows = [];
      for (i += 2; i < L.length && /\|/.test(L[i]) && L[i].trim(); i++) rows.push(cells(L[i]));
      out.push(
        h(
          'div.tb',
          { tabindex: 0 },
          h(
            'table',
            null,
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                head.map((c) => h('th', null, inline(c, open))),
              ),
            ),
            h(
              'tbody',
              null,
              rows.map((r) =>
                h(
                  'tr',
                  null,
                  head.map((_, n) => h('td', null, inline(r[n] || '', open))),
                ),
              ),
            ),
          ),
        ),
      );
    } else if (/^\s*>\s?/.test(l)) {
      flush();
      const body = [];
      for (; i < L.length && /^\s*>/.test(L[i]); i++) body.push(L[i].replace(/^\s*>\s?/, ''));
      out.push(h('blockquote', null, md(body.join('\n'), open)));
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      flush();
      const [el, n] = list(L, i, open);
      out.push(el);
      i = n;
    } else if (!l.trim()) {
      flush();
      i++;
    } else {
      para.push(l);
      i++;
    }
  }
  flush();
  return out;
}
function list(L, i, open) {
  const depth = (s) => /^\s*/.exec(s)[0].replace(/\t/g, '    ').length;
  const d0 = depth(L[i]);
  const num = /^\s*(\d+)[.)]/.exec(L[i]);
  const el = h(num ? 'ol' : 'ul', num && +num[1] !== 1 ? { start: +num[1] } : null);
  let li = null;
  while (i < L.length) {
    const l = L[i];
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)/.exec(l);
    if (m && depth(l) <= d0 + 1) {
      if (depth(l) < d0 - 1) break;
      li = h('li', m[1] ? { class: 'ck' + (/x/i.test(m[1]) ? ' on' : '') } : null, inline(m[2], open));
      el.append(li);
      i++;
    } else if (m) {
      const [sub, n] = list(L, i, open);
      li.append(sub);
      i = n;
    } else if (l.trim() && depth(l) > d0) {
      li.append(h('br'), ...inline(l.trim(), open));
      i++;
    } else if (!l.trim() && /^\s*([-*+]|\d+[.)])\s+/.test(L[i + 1] || '') && depth(L[i + 1]) >= d0) i++;
    else break;
  }
  return [el, i];
}

export function diff(text, max = 400) {
  const pre = h('pre.diff', { tabindex: 0 });
  const L = String(text).split('\n');
  for (const l of L.slice(0, max)) pre.append(h('span', { class: l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : l[0] === '@' ? 'h' : '' }, l + '\n'));
  if (L.length > max) pre.append(h('span.h', null, tr('{0} more {0|line|lines}, open it in your editor', L.length - max)));
  return pre;
}
