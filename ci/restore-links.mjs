// Windows cache archives can lose npm's directory junctions for local packages.
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
for (const [path, entry] of Object.entries(packages)) {
  if (!entry.link || existsSync(path)) continue;
  const target = resolve(entry.resolved);
  if (!existsSync(target)) throw new Error('Missing cached package ' + target);
  mkdirSync(dirname(path), { recursive: true });
  // A stale junction exists in the archive, but its target no longer resolves.
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(path);
  symlinkSync(target, path, 'junction');
  console.log('Re-linked', path, 'to', entry.resolved);
}
