import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export async function buildContracts() {
  await build({
    entryPoints: {
      index: 'packages/contracts/src/index.ts',
      playbooks: 'packages/contracts/src/playbooks.ts',
      runtime: 'packages/contracts/src/runtime.ts',
      domain: 'packages/contracts/src/domain.ts',
    },
    outdir: 'packages/contracts/dist',
    bundle: true, platform: 'neutral', format: 'esm', packages: 'external', target: 'es2024',
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await buildContracts();
