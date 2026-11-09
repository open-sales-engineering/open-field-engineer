import { build } from 'esbuild';
import { build as buildWeb } from 'vite';
import { buildContracts } from './build-contracts.mjs';
import {copyFile,writeFile,rename,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {captureBuildSource,readSynchronizedVersions,buildInfoSchema,withPackagingLease} from './lib/build-provenance.ts';

const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const args=process.argv.slice(2);
if(args.some(value=>value!=='--server-only'))throw new Error('Unknown build argument. Use --server-only only for the Git-free server/web container build.');
const serverOnly=args.includes('--server-only');
await withPackagingLease(root,async()=>{
const source=serverOnly?undefined:await captureBuildSource(root),versions=await readSynchronizedVersions(root),buildId=randomUUID();
await rm(join(root,'apps/desktop/dist/build-info.json'),{force:true});
await buildContracts();
await buildWeb();
await build({
  entryPoints: ['apps/server/src/index.ts','apps/server/src/document-worker.ts','apps/server/src/migrate.ts','apps/server/src/operator.ts'], outdir: 'apps/server/dist',
  bundle: true, platform: 'node', format: 'esm', packages: 'external', target: 'node26', sourcemap: true,
});
if(!serverOnly){await build({
  entryPoints: {main:'apps/desktop/src/main.ts','update-helper':'apps/desktop/src/update-helper.ts'}, outdir: 'apps/desktop/dist',outExtension:{'.js':'.cjs'},
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'], target: 'node24', sourcemap: true,
  define:{'import.meta.url':'__ofe_bundle_url'},
  banner:{js:'const __ofe_bundle_url = require("node:url").pathToFileURL(__filename).href;'},
});
await build({entryPoints:['apps/desktop/src/preload.ts'],outfile:'apps/desktop/dist/preload.cjs',bundle:true,platform:'node',format:'cjs',external:['electron'],target:'node24',sourcemap:true});
await build({entryPoints:['apps/desktop/src/recovery.ts'],outfile:'apps/desktop/dist/recovery.js',bundle:true,platform:'browser',format:'iife',target:'es2024'});
for(const name of['recovery.html','recovery.css'])await copyFile(`apps/desktop/${name}`,`apps/desktop/dist/${name}`);
}
await build({entryPoints:['apps/server/src/operator/ui.ts'],outfile:'apps/server/dist/operator-assets/operator.js',bundle:true,platform:'browser',format:'esm',target:'es2024'});
for(const name of['index.html','operator.css'])await copyFile(`apps/server/operator/${name}`,`apps/server/dist/operator-assets/${name}`);
if(source){
const after=await captureBuildSource(root);
if(after.digest!==source.digest)throw new Error('Source inputs changed during this build. Outputs were not marked package-ready; rebuild the stable snapshot.');
const info=buildInfoSchema.parse({format:'open-field-engineer-build',schemaVersion:1,buildId,version:versions.version,commit:source.commit,digest:source.digest,dirty:source.dirty,repository:source.repository,platform:process.platform,arch:process.arch,createdAt:new Date().toISOString()});
const temporary=join(root,'apps/desktop/dist',`.build-info-${buildId}.tmp`);
await writeFile(temporary,JSON.stringify(info)+'\n',{flag:'wx',mode:0o600});await rename(temporary,join(root,'apps/desktop/dist/build-info.json'));
console.log(`Built source ${source.commit} (${source.dirty?'dirty development inputs':'clean inputs'}), digest ${source.digest}.`);
}else console.log(`Built server, web, contracts and operator ${versions.version} without Git or a desktop package-ready stamp.`);
});
