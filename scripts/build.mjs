import { build } from 'esbuild';
import { build as buildWeb } from 'vite';
import { buildContracts } from './build-contracts.mjs';
import {copyFile} from 'node:fs/promises';

await buildContracts();
await buildWeb();
await build({
  entryPoints: ['apps/server/src/index.ts','apps/server/src/document-worker.ts','apps/server/src/migrate.ts','apps/server/src/operator.ts'], outdir: 'apps/server/dist',
  bundle: true, platform: 'node', format: 'esm', packages: 'external', target: 'node26', sourcemap: true,
});
await build({
  entryPoints: {main:'apps/desktop/src/main.ts',preload:'apps/desktop/src/preload.ts'}, outdir: 'apps/desktop/dist',outExtension:{'.js':'.cjs'},
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node26', sourcemap: true,
});
await build({entryPoints:['apps/desktop/src/recovery.ts'],outfile:'apps/desktop/dist/recovery.js',bundle:true,platform:'browser',format:'iife',target:'es2024'});
for(const name of['recovery.html','recovery.css'])await copyFile(`apps/desktop/${name}`,`apps/desktop/dist/${name}`);
await build({entryPoints:['apps/server/src/operator/ui.ts'],outfile:'apps/server/dist/operator-assets/operator.js',bundle:true,platform:'browser',format:'esm',target:'es2024'});
for(const name of['index.html','operator.css'])await copyFile(`apps/server/operator/${name}`,`apps/server/dist/operator-assets/${name}`);
