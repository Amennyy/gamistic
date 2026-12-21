/**
 * Static checks for the Unreal scaffold (which cannot be compiled here).
 *
 * Catches the mistakes that would otherwise cost a full build cycle:
 *   - a header including the wrong `<Name>.generated.h`
 *   - a UCLASS/USTRUCT header missing GENERATED_BODY
 *   - a local project include that points at a file that does not exist
 *   - unbalanced braces
 *
 * Usage: node scripts/check-unreal.mjs
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname, extname, basename } from 'node:path';

const ROOT = new URL('../Unreal/Source/ProjectFrontline/', import.meta.url).pathname;
const LOCAL_PREFIXES = ['Core/', 'Player/', 'Weapons/', 'Combat/', 'AI/', 'GameModes/', 'Missions/'];

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
};

const errors = [];
for (const path of walk(ROOT)) {
  if (extname(path) !== '.h' && extname(path) !== '.cpp') continue;
  const source = readFileSync(path, 'utf8');
  const name = relative(ROOT, path);

  const open = (source.match(/{/g) || []).length;
  const close = (source.match(/}/g) || []).length;
  if (open !== close) errors.push(`${name}: unbalanced braces (${open} vs ${close})`);

  const includes = [...source.matchAll(/#include "([^"]+)"/g)].map((m) => m[1]);

  for (const include of includes) {
    if (include.endsWith('.generated.h')) {
      const expected = `${basename(path, '.h')}.generated.h`;
      if (include !== expected) errors.push(`${name}: includes ${include}, expected ${expected}`);
      continue;
    }
    const isLocal = LOCAL_PREFIXES.some((prefix) => include.startsWith(prefix)) || include === 'ProjectFrontline.h';
    if (!isLocal) continue;
    try {
      statSync(join(ROOT, include));
    } catch {
      errors.push(`${name}: missing local include ${include}`);
    }
  }

  if (path.endsWith('.h') && /U(CLASS|STRUCT)\s*\(/.test(source) && !source.includes('GENERATED_BODY')) {
    errors.push(`${name}: UCLASS/USTRUCT without GENERATED_BODY`);
  }

  // Every .cpp should include its own header first (Unreal's include-order rule).
  if (path.endsWith('.cpp')) {
    const ownHeader = includes.find((inc) => basename(inc) === `${basename(path, '.cpp')}.h`);
    if (ownHeader && includes[0] !== ownHeader) {
      errors.push(`${name}: first include should be ${ownHeader}`);
    }
  }
}

if (errors.length) {
  console.error(`unreal scaffold: ${errors.length} problem(s)`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}
console.log(`unreal scaffold OK (${walk(ROOT).filter((p) => /\.(h|cpp)$/.test(p)).length} files checked)`);
