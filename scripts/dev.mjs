import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { buildDesktop } from './build-desktop.mjs';

await buildDesktop();
const renderer = await createServer();
await renderer.listen();
const child = spawn(electron, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, OFE_RENDERER_URL: 'http://127.0.0.1:5173' },
});

async function stop(signal) {
  if (child.exitCode === null && !child.killed) child.kill(signal);
  await renderer.close();
}

process.once('SIGINT', () => { void stop('SIGINT'); });
process.once('SIGTERM', () => { void stop('SIGTERM'); });
child.once('error', async (error) => {
  console.error('Could not start the desktop app:', error.message);
  await renderer.close();
  process.exitCode = 1;
});
child.once('exit', async (code, signal) => {
  await renderer.close();
  process.exitCode = code ?? (signal ? 1 : 0);
});
