import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
const docs = ['README.md', ...(await readdir('docs')).filter(name => name.endsWith('.md')).map(name => `docs/${name}`), 'evidence/README.md'];
const errors = [];
let checked = 0;
for (const filename of docs) {
  const text = await readFile(filename, 'utf8');
  for (const match of text.matchAll(/!?\[[^\]\r\n]*\]\(([^)\r\n]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || target.includes('://') || target.startsWith('mailto:')) continue;
    checked++;
    try { await stat(resolve(dirname(filename), decodeURIComponent(target))); }
    catch { errors.push(`${filename}: ${target}`); }
  }
}
if (errors.length) throw Error(`Broken relative links:\n${errors.join('\n')}`);
console.log(`Verified ${checked} relative documentation links.`);
