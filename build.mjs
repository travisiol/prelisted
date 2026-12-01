// Vercel build: copy only the public files into public/ (never lib/, api/, package files).
import fs from 'node:fs';
const OUT = 'public';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const f of ['index.html', 'favicon.png', 'apple-touch-icon.png']) fs.copyFileSync(f, `${OUT}/${f}`);
for (const d of ['img', 'data']) fs.cpSync(d, `${OUT}/${d}`, { recursive: true });
console.log('public/ ready');
