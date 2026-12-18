// Inlines style.css, engine.js and game.js into one self-contained HTML file: dist/cricket-standalone.html
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const src = path.join(__dirname, '..', 'src');
const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
let html = read('index.html');
const inline = (tag, file, wrap) => {
  if (!html.includes(tag)) throw new Error('build: tag not found: ' + tag);
  html = html.replace(tag, () => wrap(read(file).replace(/<\/script/gi, '<\\/script')));
};
inline('<link rel="stylesheet" href="style.css">', 'style.css', (c) => `<style>\n${c}</style>`);
inline('<script src="engine.js"></script>', 'engine.js', (c) => `<script>\n${c}</script>`);
inline('<script src="game.js"></script>', 'game.js', (c) => `<script>\n${c}</script>`);
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true });
const out = path.join(__dirname, '..', 'dist', 'cricket-standalone.html');
fs.writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(1) + ' KB');
