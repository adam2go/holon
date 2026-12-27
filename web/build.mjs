// Bundles the page: node build.mjs (add --watch to rebuild on every change)
import { cpSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
// OUT puts the result somewhere else, to try it before replacing the real one
const out = process.env.OUT || join(here, '..', 'src', 'holon', 'office', 'static');
mkdirSync(out, { recursive: true });
const copy = () => cpSync(join(here, 'src', 'index.html'), join(out, 'index.html'));
const opts = {
  entryPoints: [join(here, 'src', 'app.js'), join(here, 'src', 'app.css')],
  outdir: out,
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome120', 'safari17', 'firefox121'],
  charset: 'utf8',
  legalComments: 'linked',
  logLevel: 'info',
};
if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context({ ...opts, plugins: [{ name: 'copy', setup: (b) => b.onEnd(copy) }] });
  await ctx.watch();
} else {
  await esbuild.build(opts);
  copy();
  for (const f of ['index.html', 'app.js', 'app.css']) console.log(f.padEnd(12), (statSync(join(out, f)).size / 1024).toFixed(0) + ' KB');
}
