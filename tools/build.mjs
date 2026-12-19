// Impacchetta il gioco in dist/ (index.html + game.js): si apre con doppio clic, senza server.
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');
const copy = () => fs.copyFileSync(path.join(ROOT, 'src/index.html'), path.join(ROOT, 'dist/index.html'));
const opts = {
  entryPoints: [path.join(ROOT, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  outfile: path.join(ROOT, 'dist/game.js'),
  legalComments: 'none',
  logLevel: 'info',
  plugins: [{ name: 'html', setup: (b) => b.onEnd(copy) }],
};
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
if (watch) await (await esbuild.context(opts)).watch();
else await esbuild.build(opts);
