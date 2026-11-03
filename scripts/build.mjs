import { build } from 'esbuild';
import { build as buildWeb } from 'vite';
import { buildContracts } from './build-contracts.mjs';

await buildContracts();
await buildWeb();
await build({
  entryPoints: ['apps/server/src/index.ts','apps/server/src/document-worker.ts','apps/server/src/migrate.ts'], outdir: 'apps/server/dist',
  bundle: true, platform: 'node', format: 'esm', packages: 'external', target: 'node26', sourcemap: true,
});
await build({
  entryPoints: ['apps/desktop/src/main.ts'], outfile: 'apps/desktop/dist/main.cjs',
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node26', sourcemap: true,
});
