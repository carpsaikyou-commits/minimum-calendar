// ビルド：フロントエンド（Preact）を束ね、静的ファイルをWorkerに埋め込む
import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, copyFileSync, existsSync } from 'node:fs';
import { join, extname, relative, dirname } from 'node:path';

const ROOT = new URL('.', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const PUB = join(DIST, 'public');
const EMB = join(DIST, 'embed');
const dev = process.argv.includes('--dev');

rmSync(DIST, { recursive: true, force: true });
mkdirSync(PUB, { recursive: true });
mkdirSync(EMB, { recursive: true });

const PDFJS_DIR = 'vendor/pdfjs-' + JSON.parse(readFileSync(join(ROOT, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version;
const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 12);
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

// 1) アプリ本体
const app = await esbuild.build({
  entryPoints: { app: join(ROOT, 'src/app/main.jsx') },
  bundle: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !dev,
  sourcemap: false,
  write: false,
  outdir: PUB,
  entryNames: '[name]-[hash]',
  chunkNames: 'chunk-[hash]',
  splitting: true,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"', __PDFJS__: JSON.stringify('/' + PDFJS_DIR) },
  loader: { '.svg': 'text' },
  metafile: true,
});
const built = [];
for (const f of app.outputFiles) {
  mkdirSync(dirname(f.path), { recursive: true });
  writeFileSync(f.path, f.contents);
  built.push('/' + relative(PUB, f.path));
}
const appJs = built.find((p) => /^\/app-.*\.js$/.test(p));
const css = await esbuild.build({
  entryPoints: { app: join(ROOT, 'src/app/styles.css') },
  bundle: true, minify: !dev, write: false, outdir: PUB, entryNames: '[name]-[hash]', target: ['safari15'],
});
const cssFile = css.outputFiles[0];
writeFileSync(cssFile.path, cssFile.contents);
const appCss = '/' + relative(PUB, cssFile.path);

// 2) 静的ファイル（画像・アイコン・ライブラリ）
for (const p of walk(join(ROOT, 'public'))) {
  const to = join(PUB, relative(join(ROOT, 'public'), p));
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(p, to);
}
mkdirSync(join(PUB, PDFJS_DIR), { recursive: true });
copyFileSync(join(ROOT, 'node_modules/pdfjs-dist/build/pdf.min.mjs'), join(PUB, PDFJS_DIR, 'pdf.min.mjs'));
copyFileSync(join(ROOT, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'), join(PUB, PDFJS_DIR, 'pdf.worker.min.mjs'));

// 3) index.html / Service Worker
const version = hash(Buffer.concat(walk(PUB).sort().map((p) => readFileSync(p))));
let html = readFileSync(join(ROOT, 'src/app/index.html'), 'utf8')
  .replaceAll('%CSS%', appCss).replaceAll('%JS%', appJs).replaceAll('%VERSION%', version);
writeFileSync(join(PUB, 'index.html'), html);
const precache = ['/', appJs, appCss, ...built.filter((p) => p !== appJs && p.endsWith('.js')),
  '/img/char_wave.webp', '/img/char_ok.webp', '/icons/icon-192.png', '/manifest.webmanifest'];
const sw = readFileSync(join(ROOT, 'src/app/sw.js'), 'utf8')
  .replace('%VERSION%', version).replace('"%PRECACHE%"', JSON.stringify(precache));
writeFileSync(join(PUB, 'sw.js'), sw);

// 4) Workerに埋め込む
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt']);
const lines = [];
const entries = [];
walk(PUB).sort().forEach((p, i) => {
  const rel = '/' + relative(PUB, p);
  const ext = extname(p);
  const buf = readFileSync(p);
  const isText = TEXT.has(ext);
  const embName = `a${i}${isText ? '.txt' : '.bin'}`;
  copyFileSync(p, join(EMB, embName));
  lines.push(`import a${i} from '../embed/${embName}';`);
  const immutable = /-[A-Z0-9]{8}\.(js|css)$/.test(rel) || rel.startsWith('/vendor/');
  entries.push(`  ${JSON.stringify(rel)}: { type: ${JSON.stringify(TYPES[ext] || 'application/octet-stream')}, hash: ${JSON.stringify(hash(buf))}, immutable: ${immutable}, body: a${i} },`);
});
mkdirSync(join(DIST, 'gen'), { recursive: true });
writeFileSync(join(DIST, 'gen/assets.js'), `${lines.join('\n')}\nexport default {\n${entries.join('\n')}\n};\n`);

const worker = await esbuild.build({
  entryPoints: [join(ROOT, 'src/worker/index.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  conditions: ['workerd', 'worker', 'browser'],
  target: 'es2022',
  outfile: join(DIST, 'worker.js'),
  minify: false,
  legalComments: 'none',
  loader: { '.txt': 'text', '.bin': 'binary' },
  plugins: [{ name: 'assets', setup(b) { b.onResolve({ filter: /assets\.gen\.js$/ }, () => ({ path: join(DIST, 'gen/assets.js') })); } }],
  external: ['node:*', 'cloudflare:*'],
  metafile: true,
});
const size = statSync(join(DIST, 'worker.js')).size;
console.log(`built ${version}: app ${appJs} ${appCss}, worker ${(size / 1024).toFixed(0)} KB`);
writeFileSync(join(DIST, 'version.txt'), version);
