/**
 * POLA-103-5 验收测试：文章练习知识点总结与入库后端。
 *
 * 离线（无供应商）环境验证：
 * 1. summary 端点：GENERATED 态 409（STATUS_NOT_GRADED）/ 不存在与越权统一 404；
 *    GRADED 后返回结构化 summary（knowledgePoints / vocabulary 各 ≥1）且落库；
 *    重复调用覆盖成功；REFLECTOR 离线回退落 status='FALLBACK' 日志；
 * 2. knowledge/save 端点：非 GRADED / 无 summary → 409；
 *    知识点写 UserKnowledgePoint 且按 (userId, practiceId, title) 幂等；
 *    vocabWords 复用 addVocabToBook 走 UserVocabulary upsert（离线口径断言行存在）；
 *    summary.vocabulary 白名单外的词被忽略（不报错不入库）；
 * 3. 参数校验（vocabWords 缺失 / 超上限 / 空串）与 RBAC。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-summary-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'summary-test.db')}`;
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

interface QuestionJson {
  questionId: number;
  type: 'MULTIPLE_CHOICE' | 'FILL_IN_BLANK' | 'SENTENCE';
  prompt: string;
  options: string[] | null;
  answerKey?: string;
  assessmentPoint: string;
}

interface SummaryJson {
  knowledgePoints: { title: string; explanation: string; example?: string }[];
  vocabulary: { word: string; translationZh: string; translationEn: string; wordType: string }[];
}

let app: FastifyInstance;
let studentA: User; // 主流程：生成 → 409 → 批改 → 总结 → 覆盖 → 入库 → 幂等
let studentB: User; // 入库前置守卫（GENERATED / GRADED 无 summary）
let tokenA = '';
let tokenB = '';
let adminToken = '';

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  const mkStudent = async (suffix: string): Promise<User> =>
    prisma.user.create({
      data: {
        username: `Estudiante Resumen ${suffix.toUpperCase()}`,
        email: `summary-${suffix}@example.com`,
        passwordHash: await bcrypt.hash(`summary-${suffix}-123`, 10),
      },
    });
  studentA = await mkStudent('a');
  studentB = await mkStudent('b');

  const login = async (identifier: string, password: string): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/student-login',
      payload: { identifier, password },
    });
    assert.equal(res.statusCode, 200);
    return res.json().token as string;
  };
  tokenA = await login('summary-a@example.com', 'summary-a-123');
  tokenB = await login('summary-b@example.com', 'summary-b-123');

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

const postSummary = (token: string, id: number) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${id}/summary`,
    headers: authHeaders(token),
  });

const postSave = (token: string, id: number, vocabWords: string[]) =>
  app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${id}/knowledge/save`,
    headers: authHeaders(token),
    payload: { vocabWords },
  });

test('总结（离线回退）：GRADED 前置守卫 + 结构化 summary 落库 + FALLBACK 日志 + 重复调用覆盖', async () => {
  // 先生成不提交（GENERATED 态）验证 409，再提交批改走总结主流程
  const gen = await app.inject({
    method: 'POST',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenA),
  });
  assert.equal(gen.statusCode, 200);
  const practiceId = gen.json().id as number;

  // GENERATED 态 → 409（details 结构化）
  const tooEarly = await postSummary(tokenA, practiceId);
  assert.equal(tooEarly.statusCode, 409);
  assert.equal(tooEarly.json().error.code, 'ARTICLE_PRACTICE_SUMMARY_NOT_READY');
  assert.deepEqual(tooEarly.json().error.details, {
    practiceId,
    status: 'GENERATED',
    reason: 'STATUS_NOT_GRADED',
  });

  // 不存在 / 越权 → 统一 404（不泄露他人数据）
  const missing = await postSummary(tokenA, 999999);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');
  const byB = await postSummary(tokenB, practiceId);
  assert.equal(byB.statusCode, 404);
  assert.equal(byB.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');

  // 提交批改 → GRADED；未总结前详情 summary 为 null
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const questions = JSON.parse(row.questions) as QuestionJson[];
  const answers = questions.map((q) => ({
    questionId: q.questionId,
    answer: q.type === 'MULTIPLE_CHOICE' ? (q.answerKey as string) : 'respuesta-equivocada',
  }));
  const submit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenA),
    payload: { answers },
  });
  assert.equal(submit.statusCode, 200);

  const detailBefore = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${practiceId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(detailBefore.json().summary, null);
  assert.equal(detailBefore.json().summarizedAt, null);

  // 总结：结构化输出 + 落库 + REFLECTOR FALLBACK 日志
  const summary = await postSummary(tokenA, practiceId);
  assert.equal(summary.statusCode, 200);
  const body = summary.json();
  assert.equal(body.status, 'GRADED');
  assert.ok(body.summarizedAt, 'summarizedAt 应非空');
  const parsed = body.summary as SummaryJson;
  assert.ok(parsed.knowledgePoints.length >= 1, 'knowledgePoints 至少 1 项');
  for (const kp of parsed.knowledgePoints) {
    assert.ok(kp.title.length > 0);
    assert.ok(kp.explanation.length > 0);
  }
  assert.ok(parsed.vocabulary.length >= 1, 'vocabulary 至少 1 项');
  for (const v of parsed.vocabulary) {
    assert.ok(v.word.length > 0);
    assert.ok(v.translationZh.length > 0);
    assert.ok(v.translationEn.length > 0);
    assert.ok(['NOUN', 'VERB', 'ADJ', 'PHRASE'].includes(v.wordType));
  }

  const saved = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  assert.ok(saved.summary);
  assert.ok(saved.summarizedAt);
  assert.deepEqual(JSON.parse(saved.summary as string), parsed);

  const reflectorLog = await prisma.llmCallLog.findFirst({
    where: { agentKey: 'REFLECTOR', userId: studentA.id },
    orderBy: { id: 'desc' },
  });
  assert.ok(reflectorLog, 'REFLECTOR 须落 LlmCallLog');
  assert.equal(reflectorLog.status, 'FALLBACK');
  assert.equal(reflectorLog.providerName, null);
  assert.equal(reflectorLog.modelName, null);

  // 重复调用覆盖成功：再落一条 REFLECTOR 日志，summarizedAt 刷新
  const firstSummarizedAt = new Date(saved.summarizedAt as Date).getTime();
  const again = await postSummary(tokenA, practiceId);
  assert.equal(again.statusCode, 200);
  assert.ok((again.json().summary as SummaryJson).knowledgePoints.length >= 1);
  assert.equal(
    await prisma.llmCallLog.count({ where: { agentKey: 'REFLECTOR', userId: studentA.id } }),
    2,
    '重复总结应产生第二次 REFLECTOR 调用',
  );
  const resaved = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  assert.ok(new Date(resaved.summarizedAt as Date).getTime() >= firstSummarizedAt);

  // 详情端点返回 summary / summarizedAt（toView 口径）
  const detailAfter = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${practiceId}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(detailAfter.statusCode, 200);
  assert.ok((detailAfter.json().summary as SummaryJson).knowledgePoints.length >= 1);
  assert.ok(detailAfter.json().summarizedAt);
});

test('入库前置守卫：非 GRADED → 409 STATUS_NOT_GRADED；GRADED 无 summary → 409 SUMMARY_MISSING', async () => {
  // B：生成（GENERATED）→ 入库 409
  const gen = await app.inject({
    method: 'POST',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenB),
  });
  assert.equal(gen.statusCode, 200);
  const practiceId = gen.json().id as number;

  const notGraded = await postSave(tokenB, practiceId, []);
  assert.equal(notGraded.statusCode, 409);
  assert.equal(notGraded.json().error.code, 'ARTICLE_PRACTICE_SUMMARY_NOT_READY');
  assert.equal(notGraded.json().error.details.reason, 'STATUS_NOT_GRADED');

  // 提交批改（GRADED）但未总结 → 入库 409 SUMMARY_MISSING
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const questions = JSON.parse(row.questions) as QuestionJson[];
  const answers = questions.map((q) => ({
    questionId: q.questionId,
    answer: q.type === 'MULTIPLE_CHOICE' ? (q.answerKey as string) : 'respuesta-equivocada',
  }));
  const submit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenB),
    payload: { answers },
  });
  assert.equal(submit.statusCode, 200);

  const noSummary = await postSave(tokenB, practiceId, []);
  assert.equal(noSummary.statusCode, 409);
  assert.equal(noSummary.json().error.code, 'ARTICLE_PRACTICE_SUMMARY_NOT_READY');
  assert.equal(noSummary.json().error.details.reason, 'SUMMARY_MISSING');

  // 不存在 / 越权 → 统一 404
  const missing = await postSave(tokenA, 999999, []);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');
});

test('入库：知识点幂等写 UserKnowledgePoint + 生词走 UserVocabulary upsert + 白名单外忽略', async () => {
  // A 已总结的练习（上一测试）：取 summary 构造入库请求
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenA),
  });
  const practiceId = list.json().items[0].id as number;
  const detail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${practiceId}`,
    headers: authHeaders(tokenA),
  });
  const summary = detail.json().summary as SummaryJson;
  const practice = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const words = summary.vocabulary.map((v) => v.word);

  // 白名单外词 + 重复词混入：均不计入（白名单外忽略，重复只入本一次）
  const requestWords = [...words, ...words, 'zzz-fuera-de-lista'];
  const save = await postSave(tokenA, practiceId, requestWords);
  assert.equal(save.statusCode, 200);
  assert.deepEqual(save.json(), {
    savedKnowledgePointCount: summary.knowledgePoints.length,
    savedVocabCount: words.length,
  });

  // 知识点落库：userId / practiceId / topicId / title / explanation 对齐
  const points = (await prisma.userKnowledgePoint.findMany({
    where: { userId: studentA.id, practiceId },
  })) as { title: string; topicId: number | null; explanation: string; errorTagKey: string | null }[];
  assert.equal(points.length, summary.knowledgePoints.length);
  for (const kp of summary.knowledgePoints) {
    const row = points.find((p) => p.title === kp.title);
    assert.ok(row, `知识点 ${kp.title} 应已入库`);
    assert.equal(row.topicId, practice.topicId);
    assert.equal(row.explanation, kp.explanation);
    assert.equal(row.errorTagKey, null);
  }

  // 生词走 addVocabToBook：每个白名单词都有 UserVocabulary 行（离线口径）
  for (const word of words) {
    const uv = await prisma.userVocabulary.findFirst({
      where: { userId: studentA.id, vocabEntry: { word } },
    });
    assert.ok(uv, `生词 ${word} 应已入本（UserVocabulary 行存在）`);
    assert.equal(uv.topicId, practice.topicId);
  }
  // 白名单外的词被忽略：不入库、不建词条
  const injected = await prisma.userVocabulary.findFirst({
    where: { userId: studentA.id, vocabEntry: { word: 'zzz-fuera-de-lista' } },
  });
  assert.equal(injected, null);

  // 重复入库：知识点按 (userId, practiceId, title) 幂等跳过；生词行已存在仍计入
  const saveAgain = await postSave(tokenA, practiceId, words);
  assert.equal(saveAgain.statusCode, 200);
  assert.equal(saveAgain.json().savedKnowledgePointCount, 0, '重复入库知识点应全部跳过');
  assert.equal(saveAgain.json().savedVocabCount, words.length);
  assert.equal(
    await prisma.userKnowledgePoint.count({ where: { userId: studentA.id, practiceId } }),
    summary.knowledgePoints.length,
    '重复入库不得新增知识点行',
  );

  // 空列表（用户移除全部生词）：只入知识点，生词 0
  const practiceIdB = (await prisma.articlePractice.findFirstOrThrow({ where: { userId: studentB.id } })).id;
  await postSummary(tokenB, practiceIdB);
  const saveEmpty = await postSave(tokenB, practiceIdB, []);
  assert.equal(saveEmpty.statusCode, 200);
  assert.equal(saveEmpty.json().savedVocabCount, 0);
  assert.ok(saveEmpty.json().savedKnowledgePointCount >= 1);
});

test('参数校验与 RBAC：vocabWords 缺失/超上限/空串 400；管理端 403；未认证 401', async () => {
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenA),
  });
  const practiceId = list.json().items[0].id as number;

  // 缺失 vocabWords → 400
  const noBody = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/knowledge/save`,
    headers: authHeaders(tokenA),
    payload: {},
  });
  assert.equal(noBody.statusCode, 400);
  assert.equal(noBody.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 空串词 → 400（z.string().min(1)）
  const emptyWord = await postSave(tokenA, practiceId, ['']);
  assert.equal(emptyWord.statusCode, 400);
  assert.equal(emptyWord.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 超上限（>50）→ 400
  const tooMany = await postSave(tokenA, practiceId, Array.from({ length: 51 }, (_, i) => `palabra-${i}`));
  assert.equal(tooMany.statusCode, 400);
  assert.equal(tooMany.json().error.code, 'VALIDATION_INVALID_PARAM');

  // 非法 id → 400
  const badId = await app.inject({
    method: 'POST',
    url: '/api/v1/student/article-practice/abc/summary',
    headers: authHeaders(tokenA),
  });
  assert.equal(badId.statusCode, 400);

  // RBAC：管理端禁入 / 未认证拒绝
  const asAdmin = await postSummary(adminToken, practiceId);
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');
  const noAuth = await app.inject({ method: 'POST', url: `/api/v1/student/article-practice/${practiceId}/summary` });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});
