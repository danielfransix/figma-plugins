// Shared plugin UI build. Usage: node ../design-system/scripts/build-plugin.mjs <plugin-dir>
// Reads <plugin-dir>/ui.src.html (Tailwind utility markup), compiles Tailwind against the
// shared theme and inlines tokens + CSS at <!-- DS:STYLE -->, writing <plugin-dir>/ui.html.
// Figma loads ui.html as one file, so the shared system is consumed at build time, not runtime.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ds = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.argv[2] ?? '.');
const src = path.join(dir, 'ui.src.html');
const gen = path.join(ds, '.generated');
mkdirSync(gen, { recursive: true });

const slug = path.basename(dir).replace(/[^a-z0-9]+/gi, '-');
const entry = path.join(gen, `${slug}.entry.css`);
const rel = (p) => path.relative(gen, p).split(path.sep).join('/');
writeFileSync(entry, `@import "${rel(path.join(ds, 'theme.css'))}";\n@source "${rel(src)}";\n`);

const out = path.join(gen, `${slug}.css`);
execFileSync(process.execPath, [path.join(ds, 'node_modules/@tailwindcss/cli/dist/index.mjs'), '-i', entry, '-o', out, '--minify'], { stdio: 'inherit' });

const esc = (s) => s.replace(/<\/(style)/gi, '<\\/$1');
const css = esc(readFileSync(path.join(ds, 'tokens.css'), 'utf8') + '\n' + readFileSync(out, 'utf8'));
let html = readFileSync(src, 'utf8');
if (!html.includes('<!-- DS:STYLE -->')) throw new Error('ui.src.html is missing <!-- DS:STYLE -->');
html = html.replace('<!-- DS:STYLE -->', () => `<style id="ds-system">\n${css}\n</style>`);
writeFileSync(path.join(dir, 'ui.html'), `<!-- Generated from ui.src.html by design-system/scripts/build-plugin.mjs. Edit ui.src.html. -->\n${html}`);
console.log(`built ${path.join(dir, 'ui.html')}`);
