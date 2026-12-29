// サーバーなしで開ける1ファイル版（release/yomitier.html）を作る。「1台で回す」とお題づくりだけが使える。
import { readFileSync as r, writeFileSync, mkdirSync } from 'node:fs';
const p = f => new URL('../' + f, import.meta.url);
const js = ['prompts.js', 'engine.js', 'app.js'].map(f => r(p('public/' + f), 'utf8')
  .replace(/^import [^;]*;\n/gm, '').replace(/^export /gm, '')).join('\n');
const html = r(p('public/index.html'), 'utf8')
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${r(p('public/style.css'), 'utf8')}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script type="module">\nwindow.YOMI_SINGLE = true;\n${js}</script>`);
mkdirSync(p('release/'), { recursive: true });
writeFileSync(p('release/yomitier.html'), html);
console.log('release/yomitier.html', Math.round(html.length / 1024) + 'KB');
