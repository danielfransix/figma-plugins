// Compile the actual consuming application's Tailwind source for its stories.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const chat = fileURLToPath(new URL('../../figlink-by-danielfransix/figlink-codebase/chat-ui/', import.meta.url));
const out = fileURLToPath(new URL('../.generated/', import.meta.url));
mkdirSync(out, { recursive: true });
// Entry also scans the workshop's own examples so their utilities are compiled.
const entry = path.join(out, 'chat.entry.css');
const rel = (p) => path.relative(out, p).split(path.sep).join('/');
writeFileSync(entry, `@import "${rel(path.join(chat, 'src/styles.css'))}";
@source "../stories";
`);
execFileSync(process.execPath, [path.join(chat, 'node_modules/@tailwindcss/cli/dist/index.mjs'), '-i', entry, '-o', path.join(out, 'chat.css'), '--minify'], { cwd: chat, stdio: 'inherit' });
