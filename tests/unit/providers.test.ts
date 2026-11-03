import { describe, expect, it, vi } from 'vitest';
import { endpointSchema, type ProviderConfig } from '@ofe/contracts';
import { requestCompletion, type ModelMessage, type ModelTool } from '../../apps/server/src/providers';
import type { ExposedTool } from '../../apps/server/src/context';

const provider: ProviderConfig = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Synthetic provider',
  kind: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'fixture-model',
  keyMode: 'stored',
};
const messages: ModelMessage[] = [{ role: 'user', text: 'Synthetic prompt' }];
const tools: ModelTool[] = [{
  name: 'read_account',
  description: 'Read synthetic selected-account context.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
}];

describe('provider adapters', () => {
  it('sends OpenAI-compatible tool calls with credentials in headers, never in URLs', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'tool_calls', message: {
        content: null,
        tool_calls: [{ id: 'fixture-call', type: 'function', function: { name: 'read_account', arguments: '{}' } }],
      } }],
    }));
    const exposed: ExposedTool = {
      ...tools[0]!, requiresApproval: false, connectorId: 'fixture-connector',
      execute: () => 'Synthetic evidence',
    };
    const reply = await requestCompletion(provider, 'fixture-key', 'Fixture system', messages, [exposed], AbortSignal.timeout(1000), http);
    expect(reply.toolCalls[0]?.name).toBe('read_account');
    expect(String(http.mock.calls[0]?.[0])).toBe('https://api.openai.com/v1/chat/completions');
    const init = http.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-key');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body)).tools[0].function.name).toBe('read_account');
    expect(JSON.parse(String(init?.body)).tools[0].function).toEqual(tools[0]);
  });

  it('uses the native Anthropic Messages API and preserves tool-use content', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'fixture-call', name: 'read_account', input: {} }],
    }));
    const reply = await requestCompletion({ ...provider, kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
      'fixture-key', 'Fixture system', messages, tools, AbortSignal.timeout(1000), http);
    const init = http.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('x-api-key')).toBe('fixture-key');
    expect(JSON.parse(String(init?.body)).system).toBe('Fixture system');
    expect(reply.toolCalls).toHaveLength(1);
  });

  it('preserves Gemini thought signatures when returning function results', async () => {
    const parts = [{ functionCall: { name: 'read_account', args: {} }, thoughtSignature: 'fixture-signature' }];
    const http = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: 'STOP', content: { parts } }] }))
      .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Fixture answer' }] } }] }));
    const config: ProviderConfig = { ...provider, kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' };
    const reply = await requestCompletion(config, 'fixture-key', 'Fixture system', messages, tools, AbortSignal.timeout(1000), http);
    const call = reply.toolCalls[0];
    expect(call).toBeDefined();
    await requestCompletion(config, 'fixture-key', 'Fixture system', [
      ...messages,
      { role: 'assistant', text: reply.text, toolCalls: reply.toolCalls, native: reply.native },
      { role: 'tool', text: '{"name":"Synthetic account"}', callId: call!.id, name: call!.name },
    ], tools, AbortSignal.timeout(1000), http);
    const body = JSON.parse(String(http.mock.calls[1]?.[1]?.body));
    expect(body.contents[1].parts).toEqual(parts);
    expect(body.tools[0].functionDeclarations[0].parametersJsonSchema).toEqual(tools[0]?.parameters);
    expect(body.tools[0].functionDeclarations[0]).not.toHaveProperty('parameters');
    expect(new Headers(http.mock.calls[0]?.[1]?.headers).get('x-goog-api-key')).toBe('fixture-key');
    expect(String(http.mock.calls[0]?.[0])).not.toContain('fixture-key');
  });

  it('allows keyless localhost OpenAI-compatible models', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: 'Fixture answer' } }],
    }));
    const reply = await requestCompletion({ ...provider, kind: 'compatible', baseUrl: 'http://127.0.0.1:11434/v1', keyMode: 'none' },
      undefined, 'Fixture system', messages, [], AbortSignal.timeout(1000), http);
    expect(reply.text).toBe('Fixture answer');
    expect(new Headers(http.mock.calls[0]?.[1]?.headers).has('Authorization')).toBe(false);
  });

  it('reports authentication failures without echoing provider bodies or fixture secrets', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: { message: 'synthetic-secret-value' } }, { status: 401 }));
    await expect(requestCompletion(provider, 'synthetic-secret-value', 'Fixture system', messages, [], AbortSignal.timeout(1000), http))
      .rejects.toThrow(/API key/i);
    try {
      await requestCompletion(provider, 'synthetic-secret-value', 'Fixture system', messages, [], AbortSignal.timeout(1000), http);
    } catch (error) {
      expect(String(error)).not.toContain('synthetic-secret-value');
    }
  });

  it('rejects truncated model output instead of saving an incomplete draft as successful', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'length', message: { content: 'Incomplete fixture answer' } }],
    }));
    await expect(requestCompletion(provider, 'fixture-key', 'Fixture system', messages, [], AbortSignal.timeout(1000), http))
      .rejects.toThrow(/limit/i);
  });
  it('sends explicit token/reasoning controls only when configured',async()=>{
    const http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({choices:[{finish_reason:'stop',message:{content:'Synthetic answer.'}}]}));
    await requestCompletion({...provider,maxOutputTokens:8192,reasoningEffort:'high'},'fixture-key','System',messages,[],AbortSignal.timeout(1000),http);
    expect(JSON.parse(String(http.mock.calls[0]?.[1]?.body))).toMatchObject({max_completion_tokens:8192,reasoning_effort:'high'});
    await expect(requestCompletion({...provider,kind:'anthropic',maxOutputTokens:512,reasoningEffort:'high'},'fixture-key','System',messages,[],AbortSignal.timeout(1000),http)).rejects.toThrow(/1,536/);
    expect(http).toHaveBeenCalledOnce();
  });

  it('rejects oversized provider responses', async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('x'.repeat(1_000_001)));
    await expect(requestCompletion(provider, 'fixture-key', 'Fixture system', messages, [], AbortSignal.timeout(1000), http))
      .rejects.toThrow(/large/i);
  });

  it.each([
    'http://example.test/v1',
    'https://fixture:secret@example.test/v1',
    'https://example.test/v1?api_key=fixture',
    'https://example.test/v1#fixture',
    'file:///tmp/fixture',
    'not a URL',
  ])('rejects unsafe or credential-bearing endpoints: %s', (endpoint) => {
    expect(endpointSchema.safeParse(endpoint).success).toBe(false);
  });
});
