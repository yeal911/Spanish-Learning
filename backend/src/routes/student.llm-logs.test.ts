/**
 * POLA-72-3 验收测试：学生端 LLM 调用日志（GET /student/llm-logs）。
 * POLA-72-6 追加：调用详情（GET /student/llm-logs/:id，全量不截断）。
 *
 * 用两个学生账号对独立临时 SQLite 库验证：
 * 1. 数据隔离：学生 A 只能看到自己的日志，查不到学生 B 的（越权隔离）；
 * 2. 隐私裁剪：响应不含 requestPrompt / responseBody，errorMessage 保留；
 * 3. agentKey / status 筛选与分页（limit 上限 50）；
 * 4. RBAC：管理端 Token 访问 → AUTH_FORBIDDEN；未登录 → 401；
 *    非法 status → VALIDATION_INVALID_PARAM。
 * 5. 详情（POLA-72-6）：本人日志全量返回 Prompt / 响应正文；
 *    他人日志 / 无主日志 / 不存在 → NOT_FOUND（不泄露存在性）。
 * 6. 删除（POLA-84-4）：batch-delete 只删本人（他人 id 静默不计入）、
 *    空 / 非法 ids 校验；删除全部仅清本人，他人与无主日志保留。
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

// -------------------- 详情（POLA-72-6：全量不截断 + 越权 NOT_FOUND） --------------------

test('详情：本人日志全量返回 Prompt / 响应正文与全部元数据', async () => {
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(tokenA),
  });
  const success = list.json().items.find(
    (i: { cacheHit: boolean; status: string }) => !i.cacheHit && i.status === 'SUCCESS',
  );
  const error = list.json().items.find((i: { status: string }) => i.status === 'ERROR');
  const fallback = list.json().items.find((i: { status: string }) => i.status === 'FALLBACK');
  const cacheHit = list.json().items.find((i: { cacheHit: boolean }) => i.cacheHit);

  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${success.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(res.statusCode, 200);
  const detail = res.json();
  // 全量不截断：列表裁剪的 requestPrompt / responseBody 在详情完整返回
  assert.equal(detail.requestPrompt, 'prompt-a-secret');
  assert.equal(detail.responseBody, 'response-a-secret');
  assert.equal(detail.agentKey, 'TUTOR');
  assert.equal(detail.status, 'SUCCESS');
  assert.equal(detail.cacheHit, false);
  assert.equal(detail.providerName, 'DeepSeek');
  assert.equal(detail.modelName, 'deepseek-chat');
  assert.equal(detail.promptTokens, 120);
  assert.equal(detail.completionTokens, 80);
  assert.equal(detail.latencyMs, 2300);
  assert.equal(detail.errorMessage, null);
  assert.ok(typeof detail.createdAt === 'string' && detail.createdAt.endsWith('Z'));

  // ERROR 记录：errorMessage 全量可见
  const errDetail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${error.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(errDetail.statusCode, 200);
  assert.equal(errDetail.json().requestPrompt, 'prompt-a-err');
  assert.equal(errDetail.json().responseBody, '');
  assert.equal(errDetail.json().errorMessage, 'LLM_PROVIDER_UNAVAILABLE');

  // FALLBACK 记录：供应商 / 模型为 null
  const fbDetail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${fallback.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(fbDetail.statusCode, 200);
  assert.equal(fbDetail.json().status, 'FALLBACK');
  assert.equal(fbDetail.json().providerName, null);
  assert.equal(fbDetail.json().modelName, null);

  // cacheHit 记录：全文返回
  const cacheDetail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${cacheHit.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(cacheDetail.statusCode, 200);
  assert.equal(cacheDetail.json().cacheHit, true);
  assert.equal(cacheDetail.json().requestPrompt, 'cacheKey=1');
});

test('详情越权：学生 A 打不开学生 B 的日志（NOT_FOUND）', async () => {
  const bLog = await prisma.llmCallLog.findFirstOrThrow({
    where: { userId: studentB.id },
    orderBy: { id: 'asc' },
  });

  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${bLog.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(res.json().error.details.entity, 'LLM_LOG');
  assert.equal(res.json().error.details.reason, 'NOT_FOUND');
  // 不泄露他人 Prompt / 响应正文
  assert.equal('requestPrompt' in res.json(), false);
  assert.equal('responseBody' in res.json(), false);

  // 反向同样：学生 B 打不开学生 A 的日志
  const aLog = await prisma.llmCallLog.findFirstOrThrow({
    where: { userId: studentA.id },
    orderBy: { id: 'asc' },
  });
  const reverse = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${aLog.id}`,
    headers: authHeaders(tokenB),
  });
  assert.equal(reverse.statusCode, 400);
  assert.equal(reverse.json().error.details.reason, 'NOT_FOUND');

  // 无主日志（离线回退口径）对学生同样 NOT_FOUND
  const anonLog = await prisma.llmCallLog.findFirstOrThrow({
    where: { userId: null },
    orderBy: { id: 'asc' },
  });
  const anon = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${anonLog.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(anon.statusCode, 400);
  assert.equal(anon.json().error.details.reason, 'NOT_FOUND');

  // 不存在的 id → NOT_FOUND；非法 id → 字段级校验错误
  const missing = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs/999999',
    headers: authHeaders(tokenA),
  });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.json().error.details.reason, 'NOT_FOUND');

  const badId = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs/abc',
    headers: authHeaders(tokenA),
  });
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(badId.json().error.details.field, 'id');
});

test('详情 RBAC：管理端 Token → AUTH_FORBIDDEN；未登录 → 401', async () => {
  const aLog = await prisma.llmCallLog.findFirstOrThrow({
    where: { userId: studentA.id },
    orderBy: { id: 'asc' },
  });

  const asAdmin = await app.inject({
    method: 'GET',
    url: `/api/v1/student/llm-logs/${aLog.id}`,
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'GET', url: `/api/v1/student/llm-logs/${aLog.id}` });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});

// -------------------- 删除（POLA-84-4：本人全删 / 删选中，越权不计入） --------------------

test('batch-delete：只删本人日志（他人 / 不存在 id 静默不计入）+ ids 校验', async () => {
  // 此前用例中学生 A 余 4 条、B 余 1 条
  const aLogs = await prisma.llmCallLog.findMany({
    where: { userId: studentA.id },
    orderBy: { id: 'asc' },
  });
  assert.equal(aLogs.length, 4);
  const bLog = await prisma.llmCallLog.findFirstOrThrow({ where: { userId: studentB.id } });

  // 混入 B 的日志 id 与不存在的 id → 只删本人 2 条，其余静默不计入
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    headers: authHeaders(tokenA),
    payload: { ids: [aLogs[0].id, aLogs[1].id, bLog.id, 999999] },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().deletedCount, 2);
  assert.equal(await prisma.llmCallLog.count({ where: { userId: studentA.id } }), 2);
  // B 的日志原样保留
  assert.equal(await prisma.llmCallLog.count({ where: { userId: studentB.id } }), 1);

  // 空 ids → VALIDATION_INVALID_PARAM（field=ids）
  const empty = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    headers: authHeaders(tokenA),
    payload: { ids: [] },
  });
  assert.equal(empty.statusCode, 400);
  assert.equal(empty.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(empty.json().error.details.field, 'ids');

  // 非正整数 / 超过单次上限 500 → 同口径校验失败
  const bad = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    headers: authHeaders(tokenA),
    payload: { ids: [0] },
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.details.field, 'ids');

  const tooMany = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    headers: authHeaders(tokenA),
    payload: { ids: Array.from({ length: 501 }, (_, i) => i + 1) },
  });
  assert.equal(tooMany.statusCode, 400);
  assert.equal(tooMany.json().error.details.field, 'ids');

  // RBAC：管理端 Token → AUTH_FORBIDDEN；未登录 → 401
  const asAdmin = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    headers: authHeaders(adminToken),
    payload: { ids: [1] },
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({
    method: 'POST',
    url: '/api/v1/student/llm-logs/batch-delete',
    payload: { ids: [1] },
  });
  assert.equal(noAuth.statusCode, 401);
});

test('删除全部：仅删本人日志，他人与无主日志保留', async () => {
  // batch 用例后 A 余 2 条
  const before = await prisma.llmCallLog.count({ where: { userId: studentA.id } });
  assert.equal(before, 2);

  const res = await app.inject({
    method: 'DELETE',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(tokenA),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().deletedCount, 2);
  assert.equal(await prisma.llmCallLog.count({ where: { userId: studentA.id } }), 0);

  // B 的日志与无主日志（离线回退口径）不受影响
  assert.equal(await prisma.llmCallLog.count({ where: { userId: studentB.id } }), 1);
  assert.equal(await prisma.llmCallLog.count({ where: { userId: null } }), 1);

  // 删除后本人列表为空
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(tokenA),
  });
  assert.equal(list.json().total, 0);

  // RBAC：管理端 Token → AUTH_FORBIDDEN；未登录 → 401
  const asAdmin = await app.inject({
    method: 'DELETE',
    url: '/api/v1/student/llm-logs',
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'DELETE', url: '/api/v1/student/llm-logs' });
  assert.equal(noAuth.statusCode, 401);
});
