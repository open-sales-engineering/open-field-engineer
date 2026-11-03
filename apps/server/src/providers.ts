import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { providerConfigSchema, type ProviderConfig } from '@ofe/contracts';
import { OperationError } from './errors.js';

export interface ModelTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  nativeId?: string;
}
export interface ModelMessage {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  toolCalls?: ToolCall[];
  callId?: string;
  name?: string;
  nativeId?: string;
  native?: unknown;
}
export interface ModelReply {
  text: string;
  toolCalls: ToolCall[];
  native?: unknown;
}

const object = z.record(z.string(), z.unknown());
const rawBlocks = z.array(object).max(100);
const callName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const openaiReply = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({
      content: z.string().max(100_000).nullable().optional(),
      reasoning_content: z.string().max(100_000).optional(),
      tool_calls: z.array(z.object({
        id: z.string().min(1).max(200),
        function: z.object({ name: callName, arguments: z.string().max(12_000) }),
      })).max(12).optional(),
    }),
  })).min(1),
});
const anthropicReply = z.object({ stop_reason: z.string().nullable().optional(), content: rawBlocks });
const geminiReply = z.object({
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: rawBlocks }),
  })).min(1),
});

function invalidReply(): OperationError {
  return new OperationError('OFE_PROVIDER_RESPONSE', 'The provider returned an unsupported or empty response. Check its API compatibility and model settings.');
}

function checkedReply(reply: ModelReply): ModelReply {
  if (reply.text.length > 100_000 || reply.toolCalls.length > 12) {
    throw new OperationError('OFE_PROVIDER_LIMIT', 'The provider exceeded the supported response or tool-call budget. Narrow the request.');
  }
  return reply;
}

export async function requestJson(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  http: typeof fetch = fetch,
): Promise<unknown> {
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await http(url, { ...init, signal, redirect: 'error' });
  } catch (error) {
    if (signal.aborted) signal.throwIfAborted();
    if (error instanceof TypeError) {
      throw new OperationError('OFE_NETWORK', 'The endpoint could not be reached, or redirected the request. Check its URL, TLS certificate and network access.');
    }
    throw error;
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) {
      throw new OperationError('OFE_AUTH', 'The provider rejected the API key or its permissions. Check the key and endpoint in Settings.');
    }
    if (response.status === 429) {
      throw new OperationError('OFE_RATE_LIMIT', 'The provider rate limit or quota was reached. Check your quota and try again later.');
    }
    throw new OperationError('OFE_PROVIDER_HTTP', `The endpoint returned HTTP ${response.status}. Check the model name, API compatibility and provider availability.`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalidReply();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > 1_000_000) {
        await reader.cancel();
        throw new OperationError('OFE_RESPONSE_SIZE', 'The endpoint response is too large. Narrow the request and try again.');
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  signal.throwIfAborted();
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw invalidReply();
  }
}

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path}`;
}

function openaiMessages(system: string, messages: ModelMessage[], compatible: boolean): unknown[] {
  return [
    { role: 'system', content: system },
    ...messages.map((message) => {
      if (message.role === 'tool') return { role: 'tool', tool_call_id: message.callId, content: message.text };
      if (message.role === 'user') return { role: 'user', content: message.text };
      const reasoning = compatible && message.native
        ? z.object({ reasoning_content: z.string().optional() }).parse(message.native).reasoning_content
        : undefined;
      return {
        role: 'assistant',
        content: message.text || null,
        ...(reasoning !== undefined ? { reasoning_content: reasoning } : {}),
        ...(message.toolCalls?.length ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id, type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          })),
        } : {}),
      };
    }),
  ];
}

function groupedMessages(messages: ModelMessage[], kind: 'anthropic' | 'gemini'): unknown[] {
  const grouped: { role: string; content: unknown[] }[] = [];
  for (const message of messages) {
    const role = message.role === 'assistant' ? (kind === 'gemini' ? 'model' : 'assistant') : 'user';
    let content: unknown[];
    if (message.role === 'tool') {
      content = kind === 'anthropic'
        ? [{ type: 'tool_result', tool_use_id: message.callId, content: message.text }]
        : [{
          functionResponse: {
            name: message.name,
            ...(message.nativeId ? { id: message.nativeId } : {}),
            response: { result: message.text },
          },
        }];
    } else if (message.role === 'assistant' && message.native) {
      content = rawBlocks.parse(message.native);
    } else {
      content = kind === 'anthropic' ? [{ type: 'text', text: message.text }] : [{ text: message.text }];
    }
    const previous = grouped.at(-1);
    if (previous?.role === role) previous.content.push(...content);
    else grouped.push({ role, content });
  }
  return kind === 'anthropic' ? grouped : grouped.map(({ role, content }) => ({ role, parts: content }));
}

function parseOpenai(value: unknown): ModelReply {
  const parsed = openaiReply.safeParse(value);
  if (!parsed.success) throw invalidReply();
  const choice = parsed.data.choices[0];
  if (!choice) throw invalidReply();
  if (choice.finish_reason === 'length') throw new OperationError('OFE_OUTPUT_LIMIT', 'The model reached its output limit. Narrow the request instead of using this incomplete result.');
  if (choice.finish_reason === 'content_filter') throw new OperationError('OFE_CONTENT_BLOCKED', 'The provider blocked this request. Revise the prompt and try again.');
  const toolCalls = (choice.message.tool_calls ?? []).map((call) => {
    let argumentsValue: unknown;
    try { argumentsValue = JSON.parse(call.function.arguments); } catch { throw invalidReply(); }
    const parsedArguments = object.safeParse(argumentsValue);
    if (!parsedArguments.success) throw invalidReply();
    return { id: call.id, name: call.function.name, arguments: parsedArguments.data };
  });
  const text = choice.message.content ?? '';
  if (!text.trim() && !toolCalls.length) throw invalidReply();
  return checkedReply({ text, toolCalls, native: { reasoning_content: choice.message.reasoning_content } });
}

function parseAnthropic(value: unknown): ModelReply {
  const parsed = anthropicReply.safeParse(value);
  if (!parsed.success) throw invalidReply();
  if (parsed.data.stop_reason === 'max_tokens') throw new OperationError('OFE_OUTPUT_LIMIT', 'The model reached its output limit. Narrow the request instead of using this incomplete result.');
  if (parsed.data.stop_reason === 'refusal') throw new OperationError('OFE_CONTENT_BLOCKED', 'The provider declined this request. Revise the prompt and try again.');
  const text: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const block of parsed.data.content) {
    if (block.type === 'text') {
      const content = z.string().max(100_000).safeParse(block.text);
      if (!content.success) throw invalidReply();
      text.push(content.data);
    }
    if (block.type === 'tool_use') {
      const call = z.object({ id: z.string().min(1), name: callName, input: object }).safeParse(block);
      if (!call.success) throw invalidReply();
      toolCalls.push({ id: call.data.id, name: call.data.name, arguments: call.data.input });
    }
  }
  if (!text.join('').trim() && !toolCalls.length) throw invalidReply();
  return checkedReply({ text: text.join('\n'), toolCalls, native: parsed.data.content });
}

function parseGemini(value: unknown): ModelReply {
  const parsed = geminiReply.safeParse(value);
  if (!parsed.success) throw invalidReply();
  const candidate = parsed.data.candidates[0];
  if (!candidate) throw invalidReply();
  if (candidate.finishReason && candidate.finishReason !== 'STOP') {
    throw new OperationError('OFE_PROVIDER_STOP', 'The model stopped without a complete answer. Narrow or revise the request.');
  }
  const text: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const part of candidate.content.parts) {
    if (typeof part.text === 'string' && part.thought !== true) text.push(part.text);
    if (part.functionCall) {
      const call = z.object({ name: callName, args: object, id: z.string().optional() }).safeParse(part.functionCall);
      if (!call.success) throw invalidReply();
      toolCalls.push({ id: call.data.id ?? randomUUID(), nativeId: call.data.id, name: call.data.name, arguments: call.data.args });
    }
  }
  if (!text.join('').trim() && !toolCalls.length) throw invalidReply();
  return checkedReply({ text: text.join('\n'), toolCalls, native: candidate.content.parts });
}

export async function requestCompletion(
  input: ProviderConfig,
  key: string | undefined,
  system: string,
  messages: ModelMessage[],
  tools: ModelTool[],
  signal: AbortSignal,
  http: typeof fetch = fetch,
): Promise<ModelReply> {
  const config = providerConfigSchema.parse(input);
  const outputTokens=config.maxOutputTokens??4096;
  const thinkingBudget=config.reasoningEffort&&config.reasoningEffort!=='none'?Math.max(0,Math.min(outputTokens-512,{low:1024,medium:4096,high:8192}[config.reasoningEffort])):0;
  if (config.keyMode !== 'none' && !key) throw new OperationError('OFE_KEY_MISSING', 'Configure an API key before starting this request.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.kind === 'anthropic') {
    if(config.reasoningEffort&&config.reasoningEffort!=='none'&&outputTokens<1536)throw new OperationError('OFE_REASONING_BUDGET','Anthropic thinking requires at least 1,536 output tokens.');
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    return parseAnthropic(await requestJson(endpoint(config.baseUrl, 'messages'), {
      method: 'POST', headers,
      body: JSON.stringify({
        model: config.model, max_tokens: outputTokens, system,
        ...(config.reasoningEffort?{thinking:thinkingBudget>0?{type:'enabled',budget_tokens:thinkingBudget}:{type:'disabled'}}:{}),
        messages: groupedMessages(messages, 'anthropic'),
        ...(tools.length ? { tools: tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) } : {}),
      }),
    }, signal, http));
  }
  if (config.kind === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
    return parseGemini(await requestJson(endpoint(config.baseUrl, `models/${encodeURIComponent(config.model.replace(/^models\//, ''))}:generateContent`), {
      method: 'POST', headers,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: groupedMessages(messages, 'gemini'),
        generationConfig: { maxOutputTokens: outputTokens,...(config.reasoningEffort?{thinkingConfig:{thinkingBudget}}:{}) },
        ...(tools.length ? { tools: [{ functionDeclarations: tools.map((tool) => ({
          name: tool.name, description: tool.description, parametersJsonSchema: tool.parameters,
        })) }] } : {}),
      }),
    }, signal, http));
  }
  if (key) headers.Authorization = `Bearer ${key}`;
  return parseOpenai(await requestJson(endpoint(config.baseUrl, 'chat/completions'), {
    method: 'POST', headers,
    body: JSON.stringify({
      model: config.model,
      messages: openaiMessages(system, messages, config.kind === 'compatible'),
      ...(config.kind === 'compatible' ? { max_tokens: outputTokens } : { max_completion_tokens: outputTokens }),
      ...(config.reasoningEffort?{reasoning_effort:config.reasoningEffort}:{}),
      ...(tools.length ? { tools: tools.map((tool) => ({
        type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      })) } : {}),
    }),
  }, signal, http));
}

export async function listModels(config: ProviderConfig, key: string | undefined, signal: AbortSignal): Promise<string[]> {
  const headers: Record<string, string> = {};
  if (config.kind === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else if (config.kind === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
  } else if (key) headers.Authorization = `Bearer ${key}`;
  const value = await requestJson(endpoint(config.baseUrl, 'models'), { headers }, signal);
  if (config.kind === 'gemini') {
    const parsed = z.object({ models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).optional() })) }).safeParse(value);
    if (!parsed.success) throw invalidReply();
    return parsed.data.models.filter((model) => model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => model.name.replace(/^models\//, '')).sort();
  }
  const parsed = z.object({ data: z.array(z.object({ id: z.string() })) }).safeParse(value);
  if (!parsed.success) throw invalidReply();
  return parsed.data.data.map((model) => model.id).sort();
}
