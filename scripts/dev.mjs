import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { buildContracts } from './build-contracts.mjs';

await buildContracts();
const renderer = await createServer();
await renderer.listen();
const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts'], {
  stdio: 'inherit',
  env: { ...process.env,NODE_ENV:'development',OFE_PUBLIC_URL:'http://127.0.0.1:5173' },
});

async function stop(signal) {
  if (child.exitCode === null && !child.killed) child.kill(signal);
  await renderer.close();
}

process.once('SIGINT', () => { void stop('SIGINT'); });
process.once('SIGTERM', () => { void stop('SIGTERM'); });
child.once('error', async (error) => {
  console.error('Could not start the backend:', error.message);
  await renderer.close();
  process.exitCode = 1;
});
child.once('exit', async (code, signal) => {
  await renderer.close();
  process.exitCode = code ?? (signal ? 1 : 0);
});
