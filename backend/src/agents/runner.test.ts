/**
 * POLA-74 验收测试：Agent Runner 三分支状态落库口径。
 *
 * - FALLBACK：无可用供应商走离线确定性回退，LlmCallLog 落 status='FALLBACK'
 *   （不再记 SUCCESS），errorMessage 保留 OFFLINE_FALLBACK 细节，providerName/modelName 为 null；
 * - SUCCESS：真实调用成功且 Schema 校验通过，落 providerName / modelName（DB 供应商行）；
 * - ERROR：真实调用失败（供应商错误）与输出不合法（Schema 校验失败）均落 status='ERROR'，
 *   同样携带 providerName / modelName；
 * - env 回退：无 DB 供应商但 env 配了 Key 时 providerName 记 'ENV'。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 清空 env 回退（先走离线分支） ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-runner-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'runner-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runAgent } = require('./runner');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const env = require('../config/env').env;

import { z } from 'zod';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

const originalFetch = globalThis.fetch;

/** openai_compatible 成功响应（content 由用例注入）。 */
function openaiResponse(content: string) {
  return {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}

let userId: number;

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  // LlmCallLog.userId 外键关联 User，造一个最小用户行
  const user = await prisma.user.create({
    data: { email: 'runner-test@example.com', username: 'runner-test', passwordHash: 'x' },
  });
  userId = user.id;
});

after(async () => {
  globalThis.fetch = originalFetch;
  env.llmApiKey = '';
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

/** 每个用例独立口径：清空日志与供应商行，env 回退复位为空。 */
async function reset() {
  await prisma.llmCallLog.deleteMany();
  await prisma.llmProviderConfig.deleteMany();
  env.llmApiKey = '';
}

/** 插入一条可用供应商行（openai_compatible，指向 mock fetch 的任意 baseUrl）。 */
async function seedProvider() {
  return prisma.llmProviderConfig.create({
    data: {
      provider: 'TestGateway',
      modelName: 'test-model-x',
      apiKey: 'sk-test-key',
      baseUrl: 'https://lls-test-gateway.example.com/v1',
      apiFormat: 'openai_compatible',
      isActive: true,
    },
  });
}

/** runAgent 入参（TUTOR + 最小 Schema + 确定性离线实现）。 */
function agentOptions() {
  return {
    agentKey: 'TUTOR' as const,
    userId,
    vars: {},
    userPrompt: 'Say hi',
    schema: z.object({ answer: z.string() }),
    offline: () => ({ answer: 'offline' }),
  };
}

test('FALLBACK：无可用供应商走离线回退，落 status=FALLBACK 且供应商字段为 null', async () => {
  await reset();
  const result = await runAgent(agentOptions());
  assert.deepEqual(result, { answer: 'offline' });

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'FALLBACK');
  assert.ok(logs[0].errorMessage?.startsWith('OFFLINE_FALLBACK'));
  assert.equal(logs[0].providerName, null);
  assert.equal(logs[0].modelName, null);
});

test('SUCCESS：真实调用成功落 providerName / modelName（DB 供应商行）', async () => {
  await reset();
  await seedProvider();
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(openaiResponse('{"answer":"hola"}')), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const result = await runAgent(agentOptions());
  assert.deepEqual(result, { answer: 'hola' });

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'SUCCESS');
  assert.equal(logs[0].providerName, 'TestGateway');
  assert.equal(logs[0].modelName, 'test-model-x');
  assert.equal(logs[0].errorMessage, null);
});

test('ERROR：供应商返回非 2xx → LLM_PROVIDER_UNAVAILABLE，日志带供应商字段', async () => {
  await reset();
  await seedProvider();
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: 'boom' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  await assert.rejects(runAgent(agentOptions()), /LLM_PROVIDER_UNAVAILABLE/);

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'ERROR');
  assert.ok(logs[0].errorMessage?.includes('LLM_PROVIDER_UNAVAILABLE'));
  assert.equal(logs[0].providerName, 'TestGateway');
  assert.equal(logs[0].modelName, 'test-model-x');
});

test('ERROR：输出不合法（Schema 校验失败）→ CONTENT_GENERATION_FAILED，日志带供应商字段', async () => {
  await reset();
  await seedProvider();
  // 真实调用成功但内容缺 answer 字段 → Schema 校验失败
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(openaiResponse('{"wrong":true}')), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  await assert.rejects(runAgent(agentOptions()), /CONTENT_GENERATION_FAILED/);

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'ERROR');
  assert.ok(logs[0].errorMessage?.startsWith('SCHEMA_VALIDATION_FAILED'));
  assert.equal(logs[0].providerName, 'TestGateway');
  assert.equal(logs[0].modelName, 'test-model-x');
});

test('ENV 回退：无 DB 供应商但 env 有 Key，providerName 记 ENV', async () => {
  await reset();
  env.llmApiKey = 'sk-env-key';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(openaiResponse('{"answer":"env"}')), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const result = await runAgent(agentOptions());
  assert.deepEqual(result, { answer: 'env' });

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'SUCCESS');
  assert.equal(logs[0].providerName, 'ENV');
  assert.equal(logs[0].modelName, 'gpt-4o-mini'); // env.llmModel 默认值（未设 LLM_MODEL）
});

/** GRADER 批改结果 Schema（POLA-104 容错解析用例复用）。 */
const gradedResultSchema = z.object({
  questionId: z.number().int(),
  correct: z.boolean(),
  feedback: z.string().min(1),
});

/** 注入指定 content 的 mock fetch（openai_compatible 成功响应）。 */
function mockFetchWith(content: string) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(openaiResponse(content)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
}

test('POLA-104：字符串值内部裸双引号（真实报错样本）→ 保守修复后正确解析原语义', async () => {
  await reset();
  await seedProvider();
  // Issue 描述中的真实报错样本：feedback 内 "sea una buena idea" 为裸双引号，
  // 修复前 JSON.parse 在 position 162 处失败（SCHEMA_VALIDATION_FAILED）
  mockFetchWith(
    '{"questionId":2,"correct":true,"feedback":"回答正确，"sea una buena idea" 与原文一致。"}',
  );

  const result = await runAgent({
    agentKey: 'GRADER' as const,
    userId,
    vars: {},
    userPrompt: 'Grade it',
    schema: gradedResultSchema,
    offline: () => ({ questionId: 2, correct: true, feedback: 'offline' }),
  });
  assert.deepEqual(result, {
    questionId: 2,
    correct: true,
    feedback: '回答正确，"sea una buena idea" 与原文一致。',
  });

  // 修复成功且 Schema 校验通过 → 正常落 SUCCESS
  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'SUCCESS');
});

test('POLA-104：合法 JSON（含已转义 \\"）不被改动，直接解析成功', async () => {
  await reset();
  await seedProvider();
  mockFetchWith('{"answer":"He said \\"hola\\" to me."}');

  const result = await runAgent(agentOptions());
  assert.deepEqual(result, { answer: 'He said "hola" to me.' });

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'SUCCESS');
});

test('POLA-104：修复后仍非法的输入照常抛 SCHEMA_VALIDATION_FAILED', async () => {
  await reset();
  await seedProvider();
  // 裸标识符 + 截断：转义引号救不了结构错误
  mockFetchWith('{"answer": oops "unterminated}');

  await assert.rejects(runAgent(agentOptions()), /CONTENT_GENERATION_FAILED/);

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'ERROR');
  assert.ok(logs[0].errorMessage?.startsWith('SCHEMA_VALIDATION_FAILED'));
});

test('POLA-104：已有 \\" 转义序列不被二次转义，同串内裸引号仍被修复', async () => {
  await reset();
  await seedProvider();
  // 同一字符串里既有合法 \" 又有裸 "otra"：修复须保留前者、转义后者
  mockFetchWith('{"answer":"cita \\"hola\\" y "otra" cosa"}');

  const result = await runAgent(agentOptions());
  assert.deepEqual(result, { answer: 'cita "hola" y "otra" cosa' });

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'SUCCESS');
});

test('POLA-84-1：AgentConfig.timeoutMs 透传 callLlmJson；null 跟随 env 全局默认', async () => {
  await reset();
  await seedProvider();
  // fetch 永不 resolve，仅在中止信号上拒绝 AbortError（与 llm.test.ts 超时用例同口径）
  globalThis.fetch = (async (_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })) as typeof fetch;

  // 1) Agent 级 100ms：远小于 env 默认 30s——若未透传，耗时 ~30s 会使下方耗时断言失败
  await prisma.agentConfig.upsert({
    where: { agentKey: 'TUTOR' },
    update: { timeoutMs: 100 },
    create: {
      agentKey: 'TUTOR',
      agentName: 'Tutor',
      systemPrompt: 'You are TUTOR, the teaching agent. Respond ONLY with JSON.',
      temperature: 0.7,
      promptVersion: 1,
      timeoutMs: 100,
    },
  });
  let startedAt = Date.now();
  await assert.rejects(runAgent(agentOptions()), /LLM_TIMEOUT/);
  assert.ok(Date.now() - startedAt < 5000); // 用的是 Agent 级 100ms，而非 env 默认 30s

  // 2) timeoutMs=null：跟随 env.llmTimeoutMs（临时降为 3s 与 Agent 级取值区分）
  await prisma.agentConfig.update({ where: { agentKey: 'TUTOR' }, data: { timeoutMs: null } });
  const originalEnvTimeoutMs = env.llmTimeoutMs;
  env.llmTimeoutMs = 3000;
  try {
    startedAt = Date.now();
    await assert.rejects(runAgent(agentOptions()), /LLM_TIMEOUT/);
    assert.ok(Date.now() - startedAt >= 2500); // 等满 env 3s，而非沿用 Agent 级 100ms 立即中止
  } finally {
    env.llmTimeoutMs = originalEnvTimeoutMs;
    await prisma.agentConfig.update({ where: { agentKey: 'TUTOR' }, data: { timeoutMs: null } });
  }

  const logs = await prisma.llmCallLog.findMany();
  assert.equal(logs.length, 2);
  assert.ok(logs.every((l: { status: string; errorMessage: string | null }) => l.status === 'ERROR'));
  assert.ok(logs.every((l: { errorMessage: string | null }) => l.errorMessage?.includes('LLM_TIMEOUT')));
});
