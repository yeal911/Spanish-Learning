/**
 * POLA-69 验收测试：LLM 双格式适配（OpenAI 兼容 Chat Completions + Anthropic Messages API）。
 *
 * - 两种格式的请求形状（URL / header / body 字段）与响应解析、token 映射；
 * - anthropic：baseUrl 为空默认官方端点、refusal / 无文本块 → EMPTY_COMPLETION；
 * - 错误映射：AbortError → LLM_TIMEOUT（504）、网络错误 / 非 2xx → LLM_PROVIDER_UNAVAILABLE（503）；
 * - resolveLlmProvider：DB 行 apiFormat 透传（DB 优先）与 env 回退（LLM_API_FORMAT）。
 * - POLA-70 Agent 级绑定：resolveEffectiveLlm 纯函数回退链
 *   （绑定可用 / 绑定停用→全局 / 无供应商→env / 全无→offline），
 *   resolveLlmProvider(agentKey) 按 Agent 路由到各自绑定的供应商。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 固定 env 回退口径 ----
// env 在模块加载期捕获 process.env，因此 env 回退相关断言的取值都在此处钉死：
// LLM_API_FORMAT=anthropic + 显式 LLM_BASE_URL（验证 env 回退对两个维度的透传）。
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-llm-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'llm-test.db')}`;
process.env.LLM_API_KEY = 'sk-env-fallback-key';
process.env.OPENAI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';
process.env.LLM_API_FORMAT = 'anthropic';
process.env.LLM_BASE_URL = 'https://env-gateway.example.com/v1';
process.env.LLM_TIMEOUT_MS = '50';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { callLlmJson, resolveEffectiveLlm, resolveLlmProvider } = require('./llm');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('./prisma').default;

// errors.ts 无副作用、不读 env：静态 import 安全（instanceof 类型收窄需要真实类型）
import { AppError } from './errors';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

// ---- fetch mock：记录请求形状，按用例返回预设响应 ----

interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

let calls: RecordedCall[] = [];

/** 拦截 globalThis.fetch：记录 URL / header / body，用 impl 返回值构造 JSON 响应。 */
function mockFetch(impl: (call: RecordedCall) => unknown) {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const call: RecordedCall = {
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    };
    calls.push(call);
    const result = impl(call);
    if (result instanceof Response) {
      return result;
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

const originalFetch = globalThis.fetch;

/** 断言拒绝并返回 AppError，同时校验错误码与详情中的关键字段（latencyMs 等随用例波动，不比对）。 */
async function rejectsWith(
  promise: Promise<unknown>,
  code: string,
  details: Record<string, unknown>,
): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    if (!(err instanceof AppError)) {
      throw new Error(`expected AppError, got ${String(err)}`);
    }
    assert.equal(err.code, code);
    for (const [key, value] of Object.entries(details)) {
      assert.deepEqual(err.details[key], value, `details.${key}`);
    }
    return true;
  });
}

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
});

after(async () => {
  globalThis.fetch = originalFetch;
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

// -------------------- resolveLlmProvider：env 回退（DB 为空时） --------------------

test('resolveLlmProvider：无 DB 配置时回退 env，透传 LLM_API_FORMAT=anthropic 与显式 baseUrl', async () => {
  const count = await prisma.llmProviderConfig.count();
  assert.equal(count, 0);

  const provider = await resolveLlmProvider();
  assert.ok(provider);
  assert.equal(provider.apiKey, 'sk-env-fallback-key');
  assert.equal(provider.apiFormat, 'anthropic');
  assert.equal(provider.baseUrl, 'https://env-gateway.example.com/v1');
  assert.equal(provider.model, 'gpt-4o-mini'); // env.llmModel 默认值（未设 LLM_MODEL）
});

// -------------------- openai_compatible：请求形状与响应解析（原路径不变） --------------------

test('openai_compatible：Chat Completions 请求形状（Bearer / response_format / messages）', async () => {
  mockFetch(() => ({
    choices: [{ message: { content: '{"ok":true}' } }],
    usage: { prompt_tokens: 11, completion_tokens: 7 },
  }));
  const result = await callLlmJson(
    { apiKey: 'sk-openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiFormat: 'openai_compatible' },
    'SYS-PROMPT',
    'USER-PROMPT',
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-openai');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.equal(calls[0].body.model, 'gpt-4o-mini');
  assert.deepEqual(calls[0].body.messages, [
    { role: 'system', content: 'SYS-PROMPT' },
    { role: 'user', content: 'USER-PROMPT' },
  ]);
  assert.deepEqual(calls[0].body.response_format, { type: 'json_object' });

  assert.equal(result.content, '{"ok":true}');
  assert.equal(result.promptTokens, 11);
  assert.equal(result.completionTokens, 7);
});

// -------------------- anthropic：请求形状与响应解析 --------------------

test('anthropic：Messages API 请求形状（/v1/messages / x-api-key / system 顶层 / max_tokens）', async () => {
  mockFetch(() => ({
    content: [
      { type: 'text', text: '{"a":' },
      { type: 'text', text: '1}' },
    ],
    usage: { input_tokens: 5, output_tokens: 9 },
    stop_reason: 'end_turn',
  }));
  const result = await callLlmJson(
    { apiKey: 'sk-ant-key', baseUrl: 'https://ant-gateway.example.com', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
    'SYS-PROMPT',
    'USER-PROMPT',
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://ant-gateway.example.com/v1/messages');
  // x-api-key + anthropic-version 鉴权，且不得出现 Bearer
  assert.equal(calls[0].headers['x-api-key'], 'sk-ant-key');
  assert.equal(calls[0].headers['anthropic-version'], '2023-06-01');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[0].body.model, 'claude-3-5-sonnet');
  assert.equal(calls[0].body.max_tokens, 4096); // Anthropic 必填字段
  // system 是顶层字段而非 message；messages 只有 user
  assert.equal(calls[0].body.system, 'SYS-PROMPT');
  assert.deepEqual(calls[0].body.messages, [{ role: 'user', content: 'USER-PROMPT' }]);
  // Anthropic 无 response_format JSON Mode
  assert.equal(calls[0].body.response_format, undefined);

  // content[] 文本块拼接 + usage.input_tokens/output_tokens 映射
  assert.equal(result.content, '{"a":1}');
  assert.equal(result.promptTokens, 5);
  assert.equal(result.completionTokens, 9);
});

test('anthropic：baseUrl 为空时默认官方端点（不含 /v1，由适配层拼接）', async () => {
  mockFetch(() => ({ content: [{ type: 'text', text: '{}' }], usage: {} }));
  await callLlmJson(
    { apiKey: 'sk-ant-key', baseUrl: '', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
    'SYS',
    'USER',
  );
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
});

test('anthropic：stop_reason=refusal 或无文本块 → EMPTY_COMPLETION（503）', async () => {
  mockFetch(() => ({ content: [{ type: 'text', text: '' }], stop_reason: 'refusal' }));
  await rejectsWith(
    callLlmJson(
      { apiKey: 'sk-ant-key', baseUrl: 'https://ant-gateway.example.com', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
      'SYS',
      'USER',
    ),
    'LLM_PROVIDER_UNAVAILABLE',
    { reason: 'EMPTY_COMPLETION' },
  );

  // 无任何文本块（如仅 tool_use）同样视为空补全
  mockFetch(() => ({ content: [{ type: 'tool_use', id: 't1' }], stop_reason: 'tool_use' }));
  await rejectsWith(
    callLlmJson(
      { apiKey: 'sk-ant-key', baseUrl: 'https://ant-gateway.example.com', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
      'SYS',
      'USER',
    ),
    'LLM_PROVIDER_UNAVAILABLE',
    { reason: 'EMPTY_COMPLETION' },
  );
});

test('anthropic：非 2xx → PROVIDER_ERROR（503）；网络错误 → NETWORK_ERROR（503）', async () => {
  mockFetch(() => new Response('{"type":"error"}', { status: 500 }));
  await rejectsWith(
    callLlmJson(
      { apiKey: 'sk-ant-key', baseUrl: 'https://ant-gateway.example.com', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
      'SYS',
      'USER',
    ),
    'LLM_PROVIDER_UNAVAILABLE',
    { reason: 'PROVIDER_ERROR', httpStatus: 500 },
  );

  globalThis.fetch = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  await rejectsWith(
    callLlmJson(
      { apiKey: 'sk-ant-key', baseUrl: 'https://ant-gateway.example.com', model: 'claude-3-5-sonnet', apiFormat: 'anthropic' },
      'SYS',
      'USER',
    ),
    'LLM_PROVIDER_UNAVAILABLE',
    { reason: 'NETWORK_ERROR' },
  );
});

test('openai_compatible：超时（AbortError）→ LLM_TIMEOUT（504）', async () => {
  // fetch 永不 resolve，仅在中止信号上拒绝 AbortError（LLM_TIMEOUT_MS=50ms）
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  }) as typeof fetch;

  await rejectsWith(
    callLlmJson(
      { apiKey: 'sk-openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiFormat: 'openai_compatible' },
      'SYS',
      'USER',
    ),
    'LLM_TIMEOUT',
    { provider: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  );
});

// -------------------- resolveLlmProvider：DB 行 apiFormat 透传（优先于 env） --------------------

test('resolveLlmProvider：DB anthropic 行透传 apiFormat，baseUrl 为空时留空（适配层默认官方端点）', async () => {
  await prisma.llmProviderConfig.create({
    data: {
      provider: 'Anthropic',
      modelName: 'claude-3-5-sonnet',
      apiKey: 'sk-ant-db',
      baseUrl: null,
      apiFormat: 'anthropic',
    },
  });

  const provider = await resolveLlmProvider();
  assert.ok(provider);
  assert.equal(provider.apiKey, 'sk-ant-db');
  assert.equal(provider.apiFormat, 'anthropic');
  assert.equal(provider.baseUrl, ''); // null → 留空，由适配层默认 https://api.anthropic.com
  assert.equal(provider.model, 'claude-3-5-sonnet');
});

test('resolveLlmProvider：DB openai 行（缺省 apiFormat）按 openai_compatible 处理，baseUrl 回退 env', async () => {
  // 停用 anthropic 行，使下一行（openai 缺省格式）成为首个可用供应商
  await prisma.llmProviderConfig.updateMany({ where: { provider: 'Anthropic' }, data: { isActive: false } });
  await prisma.llmProviderConfig.create({
    data: {
      provider: 'OpenAI',
      modelName: 'gpt-4o-mini',
      apiKey: 'sk-openai-db',
      baseUrl: null,
      // apiFormat 缺省 → DB 列默认 openai_compatible
    },
  });

  const provider = await resolveLlmProvider();
  assert.ok(provider);
  assert.equal(provider.apiKey, 'sk-openai-db');
  assert.equal(provider.apiFormat, 'openai_compatible');
  assert.equal(provider.baseUrl, 'https://env-gateway.example.com/v1'); // null → env.llmBaseUrl
  assert.equal(provider.model, 'gpt-4o-mini');
});

// -------------------- POLA-70：Agent 级绑定解析链（纯函数） --------------------

test('resolveEffectiveLlm：绑定可用→AGENT；绑定停用/不存在→GLOBAL；无供应商→ENV；全无→OFFLINE', () => {
  const envFallback = {
    apiKey: 'sk-env-fallback-key',
    baseUrl: 'https://env-gateway.example.com/v1',
    model: 'gpt-4o-mini',
    apiFormat: 'openai_compatible' as const,
  };
  const rows = [
    { id: 1, provider: 'OpenAI', modelName: 'gpt-4o-mini', apiKey: 'sk-openai-db', baseUrl: 'https://db/v1', apiFormat: 'openai_compatible', isActive: true },
    { id: 2, provider: 'Anthropic', modelName: 'claude-3-5-sonnet', apiKey: 'sk-ant-db', baseUrl: null, apiFormat: 'anthropic', isActive: true },
    { id: 3, provider: 'DeepSeek', modelName: 'deepseek-chat', apiKey: 'sk-ds-db', baseUrl: null, apiFormat: 'openai_compatible', isActive: false },
  ];

  // 绑定可用 → AGENT（透传该行的 Key / 模型 / 格式）
  const bound = resolveEffectiveLlm(2, rows, envFallback);
  assert.equal(bound.effective.source, 'AGENT');
  assert.equal(bound.effective.providerName, 'Anthropic');
  assert.equal(bound.effective.modelName, 'claude-3-5-sonnet');
  assert.equal(bound.provider?.apiKey, 'sk-ant-db');
  assert.equal(bound.provider?.apiFormat, 'anthropic');

  // 绑定停用（id=3）→ 全局回退（首个可用 = id=1）
  const disabled = resolveEffectiveLlm(3, rows, envFallback);
  assert.equal(disabled.effective.source, 'GLOBAL');
  assert.equal(disabled.provider?.apiKey, 'sk-openai-db');

  // 绑定无 Key / 绑定不存在 → 同样全局回退
  const noKey = resolveEffectiveLlm(4, [{ ...rows[0], id: 4, apiKey: null }, rows[1]], envFallback);
  assert.equal(noKey.effective.source, 'GLOBAL');
  assert.equal(noKey.provider?.apiKey, 'sk-ant-db');
  const missing = resolveEffectiveLlm(999, rows, envFallback);
  assert.equal(missing.effective.source, 'GLOBAL');

  // 无绑定 + 无可用供应商 → env 回退
  const envOnly = resolveEffectiveLlm(null, [rows[2]], envFallback);
  assert.equal(envOnly.effective.source, 'ENV');
  assert.equal(envOnly.effective.modelName, 'gpt-4o-mini');
  assert.equal(envOnly.provider?.apiKey, 'sk-env-fallback-key');

  // 全无（供应商与 env Key 均缺）→ OFFLINE（provider=null，触发离线回退）
  const offline = resolveEffectiveLlm(null, [], { ...envFallback, apiKey: '' });
  assert.equal(offline.effective.source, 'OFFLINE');
  assert.equal(offline.provider, null);
});

// -------------------- POLA-70：resolveLlmProvider(agentKey) 按 Agent 路由 --------------------

test('resolveLlmProvider(agentKey)：两个 Agent 绑不同供应商时各自路由；绑定停用→全局回退', async () => {
  // 前序用例后 DB 现状：anthropic 行（已停用）+ openai 行（可用，sk-openai-db）
  const deepseek = await prisma.llmProviderConfig.create({
    data: { provider: 'DeepSeek', modelName: 'deepseek-chat', apiKey: 'sk-ds-bind', baseUrl: 'https://api.deepseek.com/v1' },
  });
  const anthropic = await prisma.llmProviderConfig.create({
    data: { provider: 'Anthropic', modelName: 'claude-3-5-haiku', apiKey: 'sk-ant-bind', baseUrl: null, apiFormat: 'anthropic' },
  });
  await prisma.agentConfig.create({
    data: { agentKey: 'PLANNER', agentName: 'Planner', systemPrompt: 'p', llmConfigId: deepseek.id },
  });
  await prisma.agentConfig.create({
    data: { agentKey: 'TUTOR', agentName: 'Tutor', systemPrompt: 't', llmConfigId: anthropic.id },
  });

  // 各自路由到各自绑定的供应商
  const planner = await resolveLlmProvider('PLANNER');
  assert.ok(planner);
  assert.equal(planner.apiKey, 'sk-ds-bind');
  assert.equal(planner.model, 'deepseek-chat');
  assert.equal(planner.apiFormat, 'openai_compatible');

  const tutor = await resolveLlmProvider('TUTOR');
  assert.ok(tutor);
  assert.equal(tutor.apiKey, 'sk-ant-bind');
  assert.equal(tutor.model, 'claude-3-5-haiku');
  assert.equal(tutor.apiFormat, 'anthropic');

  // 绑定停用 → 全局回退（首个可用 = openai 行）
  await prisma.llmProviderConfig.update({ where: { id: deepseek.id }, data: { isActive: false } });
  const plannerFallback = await resolveLlmProvider('PLANNER');
  assert.ok(plannerFallback);
  assert.equal(plannerFallback.apiKey, 'sk-openai-db');

  // 未绑定 Agent（llmConfigId=null）与不传 agentKey 的全局口径均不受影响
  const unbound = await resolveLlmProvider('EXAMINER');
  assert.ok(unbound);
  assert.equal(unbound.apiKey, 'sk-openai-db');
  const global = await resolveLlmProvider();
  assert.ok(global);
  assert.equal(global.apiKey, 'sk-openai-db');

  // 清理 Agent 行，保持用例间 DB 状态干净
  await prisma.agentConfig.deleteMany({});
});
