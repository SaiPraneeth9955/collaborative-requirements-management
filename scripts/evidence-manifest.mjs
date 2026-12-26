import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = 'evidence';
const manifestPath = `${root}/manifest.json`;
async function list(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name).replaceAll('\\', '/');
    if (entry.isDirectory()) files.push(...await list(path));
    else if (entry.isFile() && path !== manifestPath) files.push(path);
    else if (!entry.isFile()) throw Error(`Unexpected evidence entry: ${path}`);
  }
  return files;
}
const files = [...await list(root), ...await list('output')].sort();
const entries = await Promise.all(files.map(async path => {
  const bytes = await readFile(path);
  return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}));
if (process.argv.includes('--write')) {
  await writeFile(manifestPath, JSON.stringify({ version: 1, algorithm: 'SHA-256', entries }, null, 2) + '\n');
  console.log(`Wrote manifest for ${entries.length} evidence files.`);
} else {
  const expected = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (expected.version !== 1 || expected.algorithm !== 'SHA-256' || JSON.stringify(expected.entries) !== JSON.stringify(entries)) throw Error('Evidence manifest mismatch');
  console.log(`Verified ${entries.length} evidence files.`);
}
