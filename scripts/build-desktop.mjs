import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

export async function buildDesktop() {
  await build({
    entryPoints: ['desktop/main.ts', 'desktop/preload.ts'],
    outdir: 'dist/desktop',
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node26',
    external: ['electron'],
    packages: 'external',
    sourcemap: true,
    logLevel: 'warning',
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildDesktop();
}
