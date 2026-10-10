/**
 * POLA-72-3 验收测试：学生端 LLM 调用日志（GET /student/llm-logs）。
 *
 * 用两个学生账号对独立临时 SQLite 库验证：
 * 1. 数据隔离：学生 A 只能看到自己的日志，查不到学生 B 的（越权隔离）；
 * 2. 隐私裁剪：响应不含 requestPrompt / responseBody，errorMessage 保留；
 * 3. agentKey / status 筛选与分页（limit 上限 50）；
 * 4. RBAC：管理端 Token 访问 → AUTH_FORBIDDEN；未登录 → 401；
 *    非法 status → VALIDATION_INVALID_PARAM。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-llmlogs-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'llmlogs-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll } = require('../../prisma/seed');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bcrypt = require('bcryptjs');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { User } from '@prisma/client';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

let app: FastifyInstance;
let studentA: User;
let studentB: User;
let tokenA = '';
let tokenB = '';
let adminToken = '';

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  // 第二个学生账号（验证数据隔离；role 由 student-login 签发，非库字段）
  studentB = await prisma.user.create({
    data: {
      username: 'Segundo Estudiante',
      email: 'student-b@example.com',
      passwordHash: await bcrypt.hash('student-b-123', 10),
    },
  });

  const loginA = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(loginA.statusCode, 200);
  tokenA = loginA.json().token as string;

  const loginB = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student-b@example.com', password: 'student-b-123' },
  });
  assert.equal(loginB.statusCode, 200);
  tokenB = loginB.json().token as string;

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  studentA = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });

  // 学生 A：真实成功（带供应商）/ 真实失败 / 离线回退 / 缓存命中 各一条
  await prisma.llmCallLog.createMany({
    data: [
      {
        agentKey: 'TUTOR',
        userId: studentA.id,
        latencyMs: 2300,
        promptTokens: 120,
        completionTokens: 80,
        requestPrompt: 'prompt-a-secret',
        responseBody: 'response-a-secret',
        status: 'SUCCESS',
        providerName: 'DeepSeek',
        modelName: 'deepseek-chat',
      },
      {
        agentKey: 'EXAMINER',
        userId: studentA.id,
        latencyMs: 900,
        requestPrompt: 'prompt-a-err',
        responseBody: '',
        status: 'ERROR',
        errorMessage: 'LLM_PROVIDER_UNAVAILABLE',
        providerName: 'DeepSeek',
        modelName: 'deepseek-chat',
      },
      {
        agentKey: 'TUTOR',
        userId: studentA.id,
        latencyMs: 0,
        requestPrompt: 'prompt-a-off',
        responseBody: 'r-off',
        status: 'FALLBACK',
        errorMessage: 'OFFLINE_FALLBACK: no LLM provider configured',
      },
      {
        agentKey: 'SUMMARIZER',
        userId: studentA.id,
        cacheHit: true,
        latencyMs: 0,
        requestPrompt: 'cacheKey=1',
        responseBody: '',
        status: 'SUCCESS',
        errorMessage: 'CACHE_HIT: 1',
      },
    ],
  });

  // 学生 B：一条日志（学生 A 绝不可见）
  await prisma.llmCallLog.create({
    data: {
      agentKey: 'TUTOR',
      userId: studentB.id,
      latencyMs: 500,
      requestPrompt: 'prompt-b-secret',
      responseBody: 'response-b-secret',
      status: 'SUCCESS',
      providerName: 'DeepSeek',
      modelName: 'deepseek-chat',
    },
  });

  // 无用户关联的日志（离线回退口径）——学生端同样不可见
  await prisma.llmCallLog.create({
    data: {
      agentKey: 'TUTOR',
      latencyMs: 0,
      requestPrompt: 'prompt-anon',
      responseBody: '',
      status: 'FALLBACK',
    },
  });
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

test('数据隔离：学生 A 仅见本人日志，隐私裁剪无 requestPrompt / responseBody', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(tokenA),
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.total, 4);
  assert.equal(body.page, 1);
  assert.equal(body.limit, 20);
  assert.equal(body.items.length, 4);

  // 全部归属学生 A；B 的日志与无主日志均不可见
  assert.equal(body.items.filter((i: { status: string }) => i.status === 'SUCCESS').length, 2);
  assert.equal(body.items.filter((i: { status: string }) => i.status === 'ERROR').length, 1);
  assert.equal(body.items.filter((i: { status: string }) => i.status === 'FALLBACK').length, 1);

  // 隐私裁剪：不返回 Prompt / 响应正文（含截断版）
  for (const item of body.items) {
    assert.equal('requestPrompt' in item, false);
    assert.equal('responseBody' in item, false);
    assert.equal('userId' in item, false);
  }

  // 字段口径：供应商 / 模型 / errorMessage / cacheHit 保留
  const success = body.items.find((i: { cacheHit: boolean; status: string }) => !i.cacheHit && i.status === 'SUCCESS');
  assert.ok(success);
  assert.equal(success.providerName, 'DeepSeek');
  assert.equal(success.modelName, 'deepseek-chat');
  assert.equal(success.errorMessage, null);
  const error = body.items.find((i: { status: string }) => i.status === 'ERROR');
  assert.equal(error.errorMessage, 'LLM_PROVIDER_UNAVAILABLE');
  const fallback = body.items.find((i: { status: string }) => i.status === 'FALLBACK');
  assert.equal(fallback.providerName, null);
  assert.equal(fallback.modelName, null);
});

test('数据隔离：学生 B 仅见本人 1 条日志', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(tokenB),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().total, 1);
  assert.equal(res.json().items[0].agentKey, 'TUTOR');
  assert.equal(res.json().items[0].latencyMs, 500);
  assert.equal('requestPrompt' in res.json().items[0], false);
});

test('筛选与分页：agentKey / status 组合 + limit 上限 50', async () => {
  const tutor = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?agentKey=TUTOR',
    headers: authHeaders(tokenA),
  });
  assert.equal(tutor.statusCode, 200);
  // 学生 A 的 TUTOR 日志共 2 条（真实成功 + 离线回退）；B 的与无主的 TUTOR 日志不可见
  assert.equal(tutor.json().total, 2);
  assert.ok(tutor.json().items.every((i: { agentKey: string }) => i.agentKey === 'TUTOR'));

  const fallbackOnly = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?status=FALLBACK',
    headers: authHeaders(tokenA),
  });
  assert.equal(fallbackOnly.json().total, 1);
  assert.equal(fallbackOnly.json().items[0].status, 'FALLBACK');

  const combined = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?agentKey=TUTOR&status=SUCCESS',
    headers: authHeaders(tokenA),
  });
  assert.equal(combined.json().total, 1);
  assert.equal(combined.json().items[0].cacheHit, false);

  // 分页：page=2&limit=3 → 第 4 条
  const paged = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?page=2&limit=3',
    headers: authHeaders(tokenA),
  });
  assert.equal(paged.statusCode, 200);
  assert.equal(paged.json().page, 2);
  assert.equal(paged.json().limit, 3);
  assert.equal(paged.json().items.length, 1);

  // limit 超过学生端上限 50 → VALIDATION_INVALID_PARAM
  const tooBig = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?limit=51',
    headers: authHeaders(tokenA),
  });
  assert.equal(tooBig.statusCode, 400);
  assert.equal(tooBig.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(tooBig.json().error.details.field, 'limit');

  // 非法 status 枚举 → VALIDATION_INVALID_PARAM
  const badStatus = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs?status=BOGUS',
    headers: authHeaders(tokenA),
  });
  assert.equal(badStatus.statusCode, 400);
  assert.equal(badStatus.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(badStatus.json().error.details.field, 'status');
});

test('RBAC：管理端 Token → AUTH_FORBIDDEN；未登录 → 401', async () => {
  const asAdmin = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'GET', url: '/api/v1/student/llm-logs' });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});
