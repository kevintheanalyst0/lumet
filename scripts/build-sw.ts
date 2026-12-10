// Post-build step: writes dist/sw.js listing every shipped file. Run by `pnpm build` (Node strips the types).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { renderServiceWorker, versionFrom } from '../src/pwa/service-worker.ts';

const dist = new URL('../dist', import.meta.url).pathname;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const entries = walk(dist)
  .map((full) => '/' + relative(dist, full).split(sep).join('/'))
  // /index.html is excluded on purpose: the host redirects it to "/" and a redirected response must not be
  // served to a navigation. The shell is cached under "/" instead.
  .filter((p) => p !== '/sw.js' && p !== '/index.html' && !p.endsWith('.map'))
  .map((path) => ({
    path,
    digest: createHash('sha256').update(readFileSync(join(dist, path))).digest('hex'),
  }));

// The shell's content still has to influence the version even though it is cached under "/".
entries.push({ path: '/', digest: createHash('sha256').update(readFileSync(join(dist, 'index.html'))).digest('hex') });
const version = versionFrom(entries);
writeFileSync(join(dist, 'sw.js'), renderServiceWorker({ version, files: entries.map((e) => e.path) }));
console.log(`sw.js: ${entries.length} files precached, version ${version}`);
