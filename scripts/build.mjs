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
  entryPoints: {main:'apps/desktop/src/main.ts',preload:'apps/desktop/src/preload.ts'}, outdir: 'apps/desktop/dist',outExtension:{'.js':'.cjs'},
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node26', sourcemap: true,
});
