import { test as base, expect, _electron, type ElectronApplication, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';

export { expect };

const candidate: unknown = createRequire(import.meta.url)('electron');
if (typeof candidate !== 'string') throw new Error('The Electron executable is unavailable. Run npm ci before desktop tests.');
const executable: string = candidate;

interface Desktop {
  app: ElectronApplication;
  page: Page;
  restart(): Promise<Page>;
}

export const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ browserName }, use) => {
    if (browserName !== 'chromium') throw new Error('Desktop tests require the Electron Chromium runtime.');
    const profile = await mkdtemp(join(tmpdir(), 'ofe-desktop-fixture-'));
    const environment: Record<string, string> = {};
    for (const name of ['PATH', 'HOME', 'TMPDIR', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'SystemRoot', 'USERPROFILE', 'TEMP']) {
      const value = process.env[name];
      if (value) environment[name] = value;
    }
    const env = { ...environment, OFE_PROFILE_DIR: profile, OFE_TEST_PROVIDER_KEY: 'synthetic-provider-key' };
    async function launch() {
      return _electron.launch({
        executablePath: executable,
        args: [...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []), resolve('.')],
        env, timeout: 30_000,
      });
    }
    let app: ElectronApplication | undefined;
    try {
      app = await launch();
      const page = await app.firstWindow();
      await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
      const desktop: Desktop = {
        app, page,
        restart: async () => {
          await app?.close();
          app = await launch();
          desktop.app = app;
          desktop.page = await app.firstWindow();
          await expect(desktop.page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
          return desktop.page;
        },
      };
      await use(desktop);
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
});

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function json(response: ServerResponse, value: unknown) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(value));
}

export async function fixtureServers() {
  const providerRequests: { authorization?: string; body: unknown }[] = [];
  let externalCalls = 0;
  let delay = 0;
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => {
      response.writeHead(500);
      response.end('Synthetic fixture request failed');
    });
  });
  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.url === '/v1/models') { json(response, { data: [{ id: 'fixture-chat' }] }); return; }
    if (request.url === '/v1/chat/completions') {
      const body = await readBody(request);
      providerRequests.push({ authorization: request.headers.authorization, body });
      const parsed = z.object({
        messages: z.array(z.object({ role: z.string() }).passthrough()),
        tools: z.array(z.object({ function: z.object({ name: z.string() }) })).optional(),
      }).parse(body);
      const external = parsed.tools?.find((tool) => tool.function.name.startsWith('mcp_'));
      const send = () => {
        if (external && !parsed.messages.some((message) => message.role === 'tool')) {
          json(response, { choices: [{ finish_reason: 'tool_calls', message: {
            content: null, tool_calls: [{ id: 'fixture-tool-call', type: 'function', function: { name: external.function.name, arguments: '{"query":"synthetic evidence"}' } }],
          } }] });
        } else {
          json(response, { choices: [{ finish_reason: 'stop', message: {
            content: '## Synthetic evaluation plan\n\nUse the recorded synthetic criteria. Validate the fixture workflow before proceeding.\n\nThis is a synthetic draft, not a customer commitment.',
          } }] });
        }
      };
      if (delay) {
        const timer = setTimeout(send, delay);
        response.once('close', () => clearTimeout(timer));
      } else send();
      return;
    }
    if (request.url === '/mcp') {
      if (request.method !== 'POST') { response.writeHead(request.method === 'DELETE' ? 204 : 405); response.end(); return; }
      const rpc = z.object({
        jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).optional(),
        method: z.string(), params: z.record(z.string(), z.unknown()).optional(),
      }).parse(await readBody(request));
      if (rpc.id === undefined) { response.writeHead(204); response.end(); return; }
      let result: unknown;
      if (rpc.method === 'initialize') result = {
        protocolVersion: rpc.params?.protocolVersion,
        capabilities: { tools: {} }, serverInfo: { name: 'synthetic-context-server', version: '1.0.0' },
      };
      else if (rpc.method === 'tools/list') result = { tools: [{
        name: 'fixture_read', description: 'Read synthetic evidence only.',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        annotations: { readOnlyHint: true },
      }] };
      else if (rpc.method === 'tools/call') {
        externalCalls++;
        result = { content: [{ type: 'text', text: 'Synthetic MCP evidence: the fixture evaluation remains in progress.' }], isError: false };
      } else { json(response, { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'Synthetic method not supported' } }); return; }
      json(response, { jsonrpc: '2.0', id: rpc.id, result });
      return;
    }
    response.writeHead(404); response.end();
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The synthetic fixture server did not bind a port.');
  return {
    url: `http://127.0.0.1:${address.port}`,
    providerRequests,
    get externalCalls() { return externalCalls; },
    setDelay(value: number) { delay = value; },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

export async function addAccount(page: Page, name = 'Synthetic Workshop', notes = 'Synthetic goals and evaluation evidence.') {
  await page.getByRole('button', { name: 'Accounts', exact: true }).click();
  await page.getByRole('button', { name: 'Add account', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add account', exact: true });
  await dialog.getByLabel('Account name').fill(name);
  await dialog.getByLabel('Goals and context').fill(notes);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).not.toBeVisible();
}

export async function addProvider(page: Page, url: string) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add model provider' });
  await dialog.getByLabel('Display name').fill('Synthetic provider');
  await dialog.getByLabel('API base URL').fill(`${url}/v1`);
  await dialog.getByLabel('Model ID').fill('fixture-chat');
  await dialog.getByLabel('Credential source').selectOption('environment');
  await dialog.getByLabel('Environment variable name').fill('OFE_TEST_PROVIDER_KEY');
  await dialog.getByRole('button', { name: 'Save provider' }).click();
  await expect(dialog).not.toBeVisible();
}
