// Bundles the API entry points into dist/ for `node dist/<entry>.js`.
// Workspace packages (@tew-resident/*) ship TypeScript source, so they are bundled in.
// Every other runtime dependency stays external and must be installed next to dist/.
// The CLI's `migrate` reads the SQL files in drizzle/, which must be next to dist/ too.
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const dependencies = pkg.dependencies ?? {};
const external = Object.keys(dependencies)
  .filter((name) => !String(dependencies[name]).startsWith('workspace:'))
  .flatMap((name) => [name, `${name}/*`]);

await rm(new URL('../dist', import.meta.url), { recursive: true, force: true });

await build({
  absWorkingDir: root,
  entryPoints: { server: 'src/server.ts', worker: 'src/worker.ts', cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external,
  logLevel: 'info',
});
