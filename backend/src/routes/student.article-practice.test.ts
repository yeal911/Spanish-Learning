/**
 * POLA-80 验收测试：每日文章练习后端（生成 / 提交批改 / 记录列表 / 详情）。
 *
 * 用多个学生账号对独立临时 SQLite 库验证：
 * 1. 生成幂等：同一学生同一天重复 POST 不重复生成、无重复 LLM 调用；
 *    跨本地日界（昨日记录不挡今日）后产生新练习；practiceDate 按 User.timezone 日界；
 * 2. GENERATED 态响应剥离 answerKey；提交批改后完整返回；
 * 3. 客观题正误以 answerKey 确定性判定；score = 正确数/已作答数×100（下限 1，
 *    部分提交口径 POLA-93）；mock 供应商路径下 LLM 误判客观题被服务端复核纠正；
 * 4. 越权隔离：学生 B 无法读取/提交学生 A 的练习（统一 ARTICLE_PRACTICE_NOT_FOUND）；
 * 5. 无供应商环境走 offlineAuthor / offlineGrader 闭环，LlmCallLog 落 FALLBACK；
 * 6. Topic 选择：有进度取 lastStudied 最新，无进度取 currentLevel 下 sortOrder 最小；
 * 7. 参数校验（部分提交口径，POLA-93）：空提交 NO_ANSWERS / 未知与重复
 *    questionId 400 / 部分提交按已作答数计分 / 全量提交不回归 / 分页上限 / RBAC；
 * 8. 今日预览（POLA-84-2）：无记录只返回 topic + level 且零 LLM 调用；
 *    已有记录全量返回 practice，不重复生成；
 * 9. 生词与重新生成（POLA-103-3）：生成响应含 vocabulary（离线回退口径）；
 *    GENERATED 态 regenerate 原地更新并清空作答/批改；非 GENERATED 409；
 *    他人 / 不存在 404。
 * 10. 两阶段提交（POLA-103-4）：批改失败（供应商不可达）作答不丢失——行停留
 *    SUBMITTED、answers/submittedAt/durationSec 已落库、lastStudyAt 已更新、
 *    不写 LearningEvent；grade 端点读已落库作答重试成功转 GRADED；
 *    非 SUBMITTED 态 grade → 409 ARTICLE_PRACTICE_NOT_SUBMITTED；SUBMITTED
 *    态重复 submit → 409 ALREADY_SUBMITTED；durationSec 传/不传均落库。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-article-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'article-test.db')}`;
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
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { localDayStartUtc, addDaysUtc, utcNow } = require('../utils/datetime');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { User } from '@prisma/client';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

let app: FastifyInstance;
let studentA: User; // UTC 时区，无进度记录（fallback Topic）
let studentB: User; // Asia/Shanghai 时区，有进度记录（lastStudied 最新 Topic）
let studentC: User; // UTC 时区（跨日界 / 校验 / 全错下限场景）
let studentD: User; // mock 供应商真实 LLM 路径
let studentE: User; // 今日预览 NONE 态（无任何练习记录）
let studentF: User; // POLA-103-3 生词/重新生成 与 POLA-103-4 两阶段提交（各测试块内独立创建）
let studentG: User; // grade 守卫（GENERATED 态）+ durationSec 缺省（POLA-103-4）
let tokenA = '';
let tokenB = '';
let tokenC = '';
let tokenD = '';
let tokenE = '';
let tokenF = '';
let tokenG = '';
let adminToken = '';
let fallbackTopicId = 0; // A1 下 sortOrder 最小的 Topic
let progressTopicId = 0; // B 有进度的 Topic（≠ fallback）

interface QuestionJson {
  questionId: number;
  type: 'MULTIPLE_CHOICE' | 'FILL_IN_BLANK' | 'SENTENCE';
  prompt: string;
  options: string[] | null;
  answerKey?: string;
  assessmentPoint: string;
}

interface VocabularyJson {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
  exampleSentence?: string;
}

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  studentB = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo B',
      email: 'article-b@example.com',
      passwordHash: await bcrypt.hash('article-b-123', 10),
      timezone: 'Asia/Shanghai',
    },
  });
  studentC = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo C',
      email: 'article-c@example.com',
      passwordHash: await bcrypt.hash('article-c-123', 10),
    },
  });
  studentD = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo D',
      email: 'article-d@example.com',
      passwordHash: await bcrypt.hash('article-d-123', 10),
    },
  });

  // B 的进度 Topic：A1 下 sortOrder 第二个（≠ fallback，验证 lastStudied 最新优先）
  const a1Topics = await prisma.topic.findMany({
    where: { level: 'A1' },
    orderBy: { sortOrder: 'asc' },
  });
  assert.ok(a1Topics.length >= 2, 'seed 课程须含至少 2 个 A1 Topic');
  fallbackTopicId = a1Topics[0].id;
  progressTopicId = a1Topics[1].id;
  await prisma.userTopicProgress.create({
    data: {
      userId: studentB.id,
      topicId: progressTopicId,
      status: 'IN_PROGRESS',
      lastStudied: utcNow(),
    },
  });

  const login = async (identifier: string, password: string): Promise<string> => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/student-login',
      payload: { identifier, password },
    });
    assert.equal(res.statusCode, 200);
    return res.json().token as string;
  };
  tokenA = await login('student@example.com', 'student123');
  tokenB = await login('article-b@example.com', 'article-b-123');
  tokenC = await login('article-c@example.com', 'article-c-123');
  tokenD = await login('article-d@example.com', 'article-d-123');

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  studentA = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

const postPractice = (token: string) =>
  app.inject({ method: 'POST', url: '/api/v1/student/article-practice', headers: authHeaders(token) });

async function authorLogCount(userId: number): Promise<number> {
  return prisma.llmCallLog.count({ where: { agentKey: 'AUTHOR', userId } });
}

test('生成（离线回退）：15 题结构 + answerKey 剥离 + fallback Topic + FALLBACK 日志', async () => {
  const res = await postPractice(tokenA);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.status, 'GENERATED');
  assert.equal(body.topicId, fallbackTopicId); // 无进度记录 → A1 sortOrder 最小
  assert.ok(body.topicTitle);
  assert.ok(body.title.length > 0);
  assert.ok(body.article.length > 0);
  assert.equal(body.score, null);
  assert.equal(body.submittedAt, null);
  assert.equal(body.answers, null);
  assert.equal(body.grading, null);
  assert.ok(body.practiceDate.endsWith('T00:00:00Z')); // UTC 时区日界

  // 15 题分段契约：1-5 选择（4 选项）、6-10 填空（无选项）、11-15 造句
  const questions = body.questions as QuestionJson[];
  assert.equal(questions.length, 15);
  questions.forEach((q, i) => {
    assert.equal(q.questionId, i + 1);
    assert.ok(q.prompt.length > 0);
    assert.ok(q.assessmentPoint.length > 0);
    assert.equal('answerKey' in q, false, 'GENERATED 态不得下发 answerKey');
    if (i < 5) {
      assert.equal(q.type, 'MULTIPLE_CHOICE');
      assert.ok(q.options && q.options.length === 4);
    } else if (i < 10) {
      assert.equal(q.type, 'FILL_IN_BLANK');
      assert.equal(q.options, null);
    } else {
      assert.equal(q.type, 'SENTENCE');
      assert.equal(q.options, null);
    }
  });

  // AUTHOR 离线回退日志（POLA-74 口径：FALLBACK，无供应商标识）
  const log = await prisma.llmCallLog.findFirst({
    where: { agentKey: 'AUTHOR', userId: studentA.id },
    orderBy: { id: 'desc' },
  });
  assert.ok(log);
  assert.equal(log.status, 'FALLBACK');
  assert.equal(log.providerName, null);
  assert.equal(log.modelName, null);
});

test('生成幂等：同一天重复 POST 返回同一记录，无重复 LLM 调用', async () => {
  const first = await postPractice(tokenA);
  assert.equal(first.statusCode, 200);
  const countBefore = await authorLogCount(studentA.id);

  const second = await postPractice(tokenA);
  assert.equal(second.statusCode, 200);
  assert.equal(second.json().id, first.json().id);
  assert.equal(second.json().createdAt, first.json().createdAt);

  const countAfter = await authorLogCount(studentA.id);
  assert.equal(countAfter, countBefore, '幂等命中不得产生新的 AUTHOR 调用');
});

test('跨本地日界：昨日记录不挡今日生成；practiceDate 按 User.timezone 日界', async () => {
  // C 已有昨日练习（直接落库模拟昨天做过）：今日 POST 应生成新练习
  const yesterday = addDaysUtc(localDayStartUtc(utcNow(), 'UTC'), -1);
  await prisma.articlePractice.create({
    data: {
      userId: studentC.id,
      topicId: fallbackTopicId,
      level: 'A1',
      locale: 'zh-CN',
      title: 'Ayer',
      article: 'Artículo de ayer.',
      questions: JSON.stringify([]),
      practiceDate: yesterday,
    },
  });

  const res = await postPractice(tokenC);
  assert.equal(res.statusCode, 200);
  const today = res.json();
  assert.notEqual(today.id, undefined);
  assert.ok(today.practiceDate > yesterday.toISOString());
  const total = await prisma.articlePractice.count({ where: { userId: studentC.id } });
  assert.equal(total, 2, '昨日 + 今日各一条');

  // B（Asia/Shanghai，UTC+8 无夏令时）：本地日界恒为 UTC 16:00
  const resB = await postPractice(tokenB);
  assert.equal(resB.statusCode, 200);
  const practiceB = await prisma.articlePractice.findUniqueOrThrow({
    where: { id: resB.json().id },
  });
  assert.equal(practiceB.practiceDate.getUTCHours(), 16);
  assert.equal(practiceB.topicId, progressTopicId); // 有进度 → lastStudied 最新 Topic
});

test('提交批改（离线回退）：客观题确定性判定 + score=正确数/15×100 + 全量沉淀', async () => {
  const practice = (await postPractice(tokenA)).json();
  const practiceId = practice.id as number;

  // 从落库行取 answerKey（服务端持有），构造：5 选择全对、5 填空全错、5 造句全错
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const questions = JSON.parse(row.questions) as QuestionJson[];
  const answers = questions.map((q) => ({
    questionId: q.questionId,
    answer:
      q.type === 'MULTIPLE_CHOICE' ? (q.answerKey as string) : q.type === 'FILL_IN_BLANK' ? 'respuesta-equivocada' : 'no',
  }));

  const submit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenA),
    payload: { answers },
  });
  assert.equal(submit.statusCode, 200);
  const graded = submit.json();
  assert.equal(graded.status, 'GRADED');
  assert.equal(graded.score, 33); // round(5/15×100)
  assert.ok(graded.submittedAt);

  // 批改后完整返回：answerKey / answers / grading 齐全
  const gradedQuestions = graded.questions as QuestionJson[];
  assert.ok(gradedQuestions.every((q) => typeof q.answerKey === 'string'));
  assert.equal(graded.answers.length, 15);
  assert.equal(graded.grading.results.length, 15);
  assert.ok(graded.grading.overallComment.length > 0);
  assert.equal(graded.grading.score, 33);

  // 逐题正误：客观题按 answerKey 确定性判定
  const byId = new Map((graded.grading.results as { questionId: number; correct: boolean }[]).map((r) => [r.questionId, r.correct]));
  for (let i = 1; i <= 15; i++) {
    assert.equal(byId.get(i), i <= 5, `questionId ${i} 正误应符合作答构造`);
  }

  // GRADER 离线回退日志（与 AUTHOR 各一条 FALLBACK）
  const graderLog = await prisma.llmCallLog.findFirst({
    where: { agentKey: 'GRADER', userId: studentA.id },
    orderBy: { id: 'desc' },
  });
  assert.ok(graderLog);
  assert.equal(graderLog.status, 'FALLBACK');
  assert.equal(await authorLogCount(studentA.id), 1);

  // 沉淀：LearningEvent + lastStudyAt；不改 SRS 与 UserTopicProgress
  const event = await prisma.learningEvent.findFirst({
    where: { userId: studentA.id, type: 'ARTICLE_PRACTICE_SUBMITTED' },
    orderBy: { id: 'desc' },
  });
  assert.ok(event);
  const payload = JSON.parse(event.payload);
  assert.equal(payload.practiceId, practiceId);
  assert.equal(payload.topicId, fallbackTopicId);
  assert.equal(payload.score, 33);
  const freshA = await prisma.user.findUniqueOrThrow({ where: { id: studentA.id } });
  assert.ok(freshA.lastStudyAt);
  assert.equal(await prisma.userTopicProgress.count({ where: { userId: studentA.id } }), 0);
});

test('重复提交与越权：ALREADY_SUBMITTED / 统一 NOT_FOUND', async () => {
  const listA = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenA),
  });
  const practiceId = listA.json().items[0].id as number;

  // 已批改再提交 → 409
  const resubmit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenA),
    payload: { answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'x' })) },
  });
  assert.equal(resubmit.statusCode, 409);
  assert.equal(resubmit.json().error.code, 'ARTICLE_PRACTICE_ALREADY_SUBMITTED');

  // 学生 B 提交 / 读取学生 A 的练习 → 统一 404（不泄露他人数据）
  const submitByB = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenB),
    payload: { answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'x' })) },
  });
  assert.equal(submitByB.statusCode, 404);
  assert.equal(submitByB.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');

  const detailByB = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${practiceId}`,
    headers: authHeaders(tokenB),
  });
  assert.equal(detailByB.statusCode, 404);
  assert.equal(detailByB.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');

  const missing = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice/999999',
    headers: authHeaders(tokenA),
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');
});

test('练习记录列表与详情：分页信封 + 列表不含正文与题目 + GRADED 详情完整', async () => {
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice?page=1&limit=10',
    headers: authHeaders(tokenA),
  });
  assert.equal(list.statusCode, 200);
  const body = list.json();
  assert.equal(body.page, 1);
  assert.equal(body.limit, 10);
  assert.equal(body.total, 1);
  assert.equal(body.items.length, 1);
  const item = body.items[0];
  assert.ok(item.topicTitle);
  assert.equal(item.level, 'A1');
  assert.ok(item.title);
  assert.equal(item.status, 'GRADED');
  assert.equal(item.score, 33);
  assert.ok(item.practiceDate.endsWith('Z'));
  assert.ok(item.createdAt.endsWith('Z'));
  assert.ok(item.submittedAt.endsWith('Z'));
  assert.equal('article' in item, false, '列表不含文章正文');
  assert.equal('questions' in item, false, '列表不含题目');

  const detail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${item.id}`,
    headers: authHeaders(tokenA),
  });
  assert.equal(detail.statusCode, 200);
  const full = detail.json();
  assert.equal(full.status, 'GRADED');
  assert.ok(full.article.length > 0);
  assert.ok((full.questions as QuestionJson[]).every((q) => typeof q.answerKey === 'string'));
  assert.equal(full.grading.score, 33);

  // 分页上限：limit > 50 → 400（与学生端日志分页口径一致）
  const tooLarge = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice?limit=51',
    headers: authHeaders(tokenA),
  });
  assert.equal(tooLarge.statusCode, 400);
  assert.equal(tooLarge.json().error.code, 'VALIDATION_INVALID_PARAM');
});

test('部分提交（POLA-93）：空提交 NO_ANSWERS / 未知与重复 questionId 仍 400 / 15 答中 7 按已作答数计分', async () => {
  const practice = (await postPractice(tokenC)).json(); // C 今日练习（GENERATED）
  const practiceId = practice.id as number;
  const full = Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'x' }));

  // 空提交（前端剥离后 0 条）→ 400 NO_ANSWERS
  const empty = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenC),
    payload: { answers: [] },
  });
  assert.equal(empty.statusCode, 400);
  assert.equal(empty.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(empty.json().error.details.reason, 'NO_ANSWERS');

  // 全空串作答（服务端防御纵深剥离后 0 条）→ 400 NO_ANSWERS
  const blank = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenC),
    payload: { answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: '   ' })) },
  });
  assert.equal(blank.statusCode, 400);
  assert.equal(blank.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(blank.json().error.details.reason, 'NO_ANSWERS');

  // 未知 questionId → 400 UNKNOWN_QUESTION_ID
  const unknown = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenC),
    payload: { answers: [...full.slice(0, 7), { questionId: 99, answer: 'x' }] },
  });
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(unknown.json().error.details.reason, 'UNKNOWN_QUESTION_ID');

  // 重复 questionId → 400 DUPLICATE_QUESTION_ID
  const duplicate = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenC),
    payload: { answers: [...full.slice(0, 7), { questionId: 1, answer: 'x' }] },
  });
  assert.equal(duplicate.statusCode, 400);
  assert.equal(duplicate.json().error.code, 'VALIDATION_INVALID_PARAM');
  assert.equal(duplicate.json().error.details.reason, 'DUPLICATE_QUESTION_ID');

  // 部分提交：15 答中 7（1-5 选择按 answerKey 全对、6-7 填空错误）
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const questions = JSON.parse(row.questions) as QuestionJson[];
  const answers = questions.slice(0, 7).map((q) => ({
    questionId: q.questionId,
    answer: q.type === 'MULTIPLE_CHOICE' ? (q.answerKey as string) : 'respuesta-equivocada',
  }));

  const submit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenC),
    payload: { answers },
  });
  assert.equal(submit.statusCode, 200);
  const graded = submit.json();
  assert.equal(graded.status, 'GRADED');
  assert.equal(graded.score, 71); // round(5/7×100)：分母是已作答数，不是 15
  assert.equal(graded.answers.length, 7, 'answers 只含提交的作答');
  assert.equal(graded.grading.results.length, 7, 'grading.results 只含已作答题');
  assert.equal(graded.grading.score, 71);
  assert.ok(graded.grading.overallComment.length > 0);

  // 逐题正误：客观题按 answerKey 确定性判定；未作答的 8-15 不出现在 results
  const resultIds = (graded.grading.results as { questionId: number; correct: boolean }[]).map(
    (r) => r.questionId,
  );
  assert.deepEqual([...resultIds].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
  const byId = new Map(
    (graded.grading.results as { questionId: number; correct: boolean }[]).map((r) => [r.questionId, r.correct]),
  );
  for (let i = 1; i <= 7; i++) {
    assert.equal(byId.get(i), i <= 5, `questionId ${i} 正误应符合作答构造`);
  }

  // 回归：GRADED 记录出现在练习记录列表（后端提交即落库）
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenC),
  });
  assert.equal(list.statusCode, 200);
  const item = list.json().items.find((it: { id: number }) => it.id === practiceId);
  assert.ok(item, '提交批改后记录须出现在列表');
  assert.equal(item.status, 'GRADED');
  assert.equal(item.score, 71);
});

test('RBAC：管理端禁入 / 未认证拒绝', async () => {
  const asAdmin = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'POST', url: '/api/v1/student/article-practice' });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});

test('今日预览（POLA-84-2）：无记录只返回 topic + level 且零 LLM 调用；有记录返回 practice 不重复生成', async () => {
  // 新学生 E：无任何练习记录 → NONE 态（topic 取 fallback，级别取 currentLevel 快照）
  studentE = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo E',
      email: 'article-e@example.com',
      passwordHash: await bcrypt.hash('article-e-123', 10),
    },
  });
  const loginE = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'article-e@example.com', password: 'article-e-123' },
  });
  assert.equal(loginE.statusCode, 200);
  tokenE = loginE.json().token as string;

  const preview = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice/today',
    headers: authHeaders(tokenE),
  });
  assert.equal(preview.statusCode, 200);
  const body = preview.json();
  assert.equal(body.status, 'NONE');
  assert.equal(body.practice, null);
  assert.equal(body.topic.topicId, fallbackTopicId); // 无进度记录 → A1 sortOrder 最小
  assert.ok(body.topic.topicTitle.length > 0);
  // POLA-94：预览 topic 携带按 locale 解析的 Topic 说明（供每日文章 Topic 卡片显示）
  assert.ok(
    typeof body.topic.topicDescription === 'string' && body.topic.topicDescription.length > 0,
    '预览 topic 应含非空 topicDescription',
  );
  assert.equal(body.level, 'A1');
  assert.equal(await authorLogCount(studentE.id), 0, '预览端点零 LLM 调用');
  assert.equal(await prisma.articlePractice.count({ where: { userId: studentE.id } }), 0, '预览不落库');

  // 已有记录（studentA 今日已批改）→ practice 全量返回，不重复生成
  const countA = await authorLogCount(studentA.id);
  const previewA = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice/today',
    headers: authHeaders(tokenA),
  });
  assert.equal(previewA.statusCode, 200);
  const bodyA = previewA.json();
  assert.equal(bodyA.status, 'GRADED');
  assert.equal(bodyA.topic, null);
  assert.equal(bodyA.level, 'A1');
  assert.equal(bodyA.practice.status, 'GRADED');
  assert.equal(bodyA.practice.score, 33);
  assert.ok(bodyA.practice.article.length > 0);
  assert.equal(bodyA.practice.grading.results.length, 15);
  assert.equal(await authorLogCount(studentA.id), countA, '已有记录预览不得触发生成');

  // RBAC：管理端禁入 / 未认证拒绝
  const asAdmin = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice/today',
    headers: authHeaders(adminToken),
  });
  assert.equal(asAdmin.statusCode, 403);
  assert.equal(asAdmin.json().error.code, 'AUTH_FORBIDDEN');

  const noAuth = await app.inject({ method: 'GET', url: '/api/v1/student/article-practice/today' });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});

test('全量提交不回归（POLA-93）：15 题全错 → score 下限 1，grading.results 仍 15 项', async () => {
  // E 在预览测试后生成今日练习，全量提交全错作答：分母 15、0 正确 → max(1, 0)
  const gen = await postPractice(tokenE);
  assert.equal(gen.statusCode, 200);
  const practiceId = gen.json().id as number;

  const allWrong = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenE),
    payload: { answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'x' })) },
  });
  assert.equal(allWrong.statusCode, 200);
  const graded = allWrong.json();
  assert.equal(graded.status, 'GRADED');
  assert.equal(graded.score, 1);
  assert.equal(graded.answers.length, 15);
  assert.equal(graded.grading.results.length, 15);
  assert.ok(graded.grading.results.every((r: { correct: boolean }) => r.correct === false));
});

test('生词与重新生成（POLA-103-3）：生成含 vocabulary；GENERATED 态 regenerate 原地更新并清空作答批改', async () => {
  studentF = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo F',
      email: 'article-f@example.com',
      passwordHash: await bcrypt.hash('article-f-123', 10),
    },
  });
  const loginF = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'article-f@example.com', password: 'article-f-123' },
  });
  assert.equal(loginF.statusCode, 200);
  tokenF = loginF.json().token as string;

  // 生成（离线回退）：响应含 vocabulary（3-15 个，双语释义 + 词性，word 去重）
  const gen = await postPractice(tokenF);
  assert.equal(gen.statusCode, 200);
  const body = gen.json();
  assert.equal(body.status, 'GENERATED');
  const vocabulary = body.vocabulary as VocabularyJson[];
  assert.ok(Array.isArray(vocabulary) && vocabulary.length >= 3 && vocabulary.length <= 15);
  for (const v of vocabulary) {
    assert.ok(v.word.length > 0);
    assert.ok(v.translationZh.length > 0);
    assert.ok(v.translationEn.length > 0);
    assert.ok(['NOUN', 'VERB', 'ADJ', 'PHRASE'].includes(v.wordType));
  }
  const lowerWords = vocabulary.map((v) => v.word.toLowerCase());
  assert.equal(new Set(lowerWords).size, lowerWords.length, 'word 须去重');

  // 直接落库哨兵内容 + 已作答/批改/耗时/总结字段（status 保持 GENERATED），
  // 验证 regenerate 原地替换文章/题目/生词并清空历史字段
  const practiceId = body.id as number;
  await prisma.articlePractice.update({
    where: { id: practiceId },
    data: {
      title: 'SENTINEL_TITLE',
      article: 'SENTINEL_ARTICLE.',
      questions: JSON.stringify([
        { questionId: 1, type: 'MULTIPLE_CHOICE', prompt: 'x', options: ['a', 'b', 'c', 'd'], answerKey: 'a', assessmentPoint: 'x' },
      ]),
      vocabulary: JSON.stringify([{ word: 'sentinel', translationZh: '哨兵', translationEn: 'sentinel', wordType: 'NOUN' }]),
      answers: JSON.stringify([{ questionId: 1, answer: 'a' }]),
      grading: JSON.stringify({
        results: [{ questionId: 1, correct: true, feedback: 'ok' }],
        overallComment: 'ok',
        score: 100,
      }),
      score: 100,
      submittedAt: utcNow(),
      durationSec: 42,
      summary: JSON.stringify({ knowledgePoints: [], vocabulary: [] }),
      summarizedAt: utcNow(),
    },
  });

  const authorCallsBefore = await authorLogCount(studentF.id);
  const regen = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/regenerate`,
    headers: authHeaders(tokenF),
  });
  assert.equal(regen.statusCode, 200);
  const renewed = regen.json();
  assert.equal(renewed.id, practiceId, '原地更新，不新建行');
  assert.equal(renewed.status, 'GENERATED');
  assert.equal(renewed.title, body.title, '哨兵标题被生成内容替换');
  assert.equal(renewed.article, body.article);
  assert.deepEqual(renewed.questions, body.questions);
  assert.deepEqual(renewed.vocabulary, body.vocabulary);
  // GENERATED 态照旧剥离 answerKey / answers / grading
  assert.equal(renewed.answers, null);
  assert.equal(renewed.grading, null);
  assert.equal(renewed.score, null);
  assert.equal(renewed.submittedAt, null);
  assert.ok((await authorLogCount(studentF.id)) > authorCallsBefore, '重新生成须产生新的 AUTHOR 调用');
  assert.equal(await prisma.articlePractice.count({ where: { userId: studentF.id } }), 1, '不新建行');

  // 落库行：作答/批改/耗时/总结字段全部清空
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  assert.equal(row.status, 'GENERATED');
  assert.equal(row.title, body.title);
  assert.equal(row.answers, null);
  assert.equal(row.grading, null);
  assert.equal(row.score, null);
  assert.equal(row.submittedAt, null);
  assert.equal(row.durationSec, null);
  assert.equal(row.summary, null);
  assert.equal(row.summarizedAt, null);
  assert.deepEqual(JSON.parse(row.vocabulary as string), vocabulary);
});

test('重新生成边界（POLA-103-3）：SUBMITTED / GRADED 409；他人与不存在 404；非法 id 400', async () => {
  const list = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice',
    headers: authHeaders(tokenF),
  });
  const practiceId = list.json().items[0].id as number;
  const regenerate = (token: string, id: string | number) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/student/article-practice/${id}/regenerate`,
      headers: authHeaders(token),
    });

  // SUBMITTED 态（两阶段提交中间态）→ 409，details 带 reason
  await prisma.articlePractice.update({ where: { id: practiceId }, data: { status: 'SUBMITTED' } });
  const submitted = await regenerate(tokenF, practiceId);
  assert.equal(submitted.statusCode, 409);
  assert.equal(submitted.json().error.code, 'ARTICLE_PRACTICE_ALREADY_SUBMITTED');
  assert.equal(submitted.json().error.details.reason, 'STATUS_NOT_GENERATED');
  assert.equal(submitted.json().error.details.status, 'SUBMITTED');

  // GRADED 态 → 409
  await prisma.articlePractice.update({ where: { id: practiceId }, data: { status: 'GRADED' } });
  const graded = await regenerate(tokenF, practiceId);
  assert.equal(graded.statusCode, 409);
  assert.equal(graded.json().error.code, 'ARTICLE_PRACTICE_ALREADY_SUBMITTED');
  assert.equal(graded.json().error.details.reason, 'STATUS_NOT_GENERATED');

  // 他人练习 → 统一 404（不泄露他人数据）
  const byOther = await regenerate(tokenB, practiceId);
  assert.equal(byOther.statusCode, 404);
  assert.equal(byOther.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');

  // 不存在 → 404；非法 id → 400
  const missing = await regenerate(tokenF, 999999);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');
  const badId = await regenerate(tokenF, 'abc');
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.code, 'VALIDATION_INVALID_PARAM');

  // RBAC：未认证拒绝
  const noAuth = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/regenerate`,
  });
  assert.equal(noAuth.statusCode, 401);
  assert.equal(noAuth.json().error.code, 'AUTH_INVALID_TOKEN');
});

test('mock 供应商真实路径：AUTHOR/GRADER SUCCESS 日志 + 客观题误判被确定性复核纠正', async () => {
  // 构造合法 AUTHOR 输出（5/5/5，MC answerKey ∈ options）
  const authorContent = JSON.stringify({
    title: 'Un día en la escuela',
    article: 'Ana va a la escuela por la mañana. Estudia español con sus amigos.',
    questions: [
      ...Array.from({ length: 5 }, (_, i) => ({
        type: 'MULTIPLE_CHOICE',
        prompt: `Pregunta ${i + 1}: ¿Qué hace Ana?`,
        options: ['Estudia español', 'Duerme', 'Canta', 'Corre'],
        answerKey: 'Estudia español',
        assessmentPoint: '文章细节',
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        type: 'FILL_IN_BLANK',
        prompt: `Por la mañana Ana ___ (estudiar).`,
        options: null,
        answerKey: 'estudia',
        assessmentPoint: 'Presente de Indicativo',
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        type: 'SENTENCE',
        prompt: `用 "la escuela" 造一个西语句子`,
        options: null,
        answerKey: 'Ana va a la escuela.',
        assessmentPoint: '词汇运用',
      })),
    ],
    vocabulary: [
      {
        word: 'la escuela',
        translationZh: '学校',
        translationEn: 'school',
        wordType: 'NOUN',
        exampleSentence: 'Ana va a la escuela por la mañana.',
      },
      { word: 'estudiar', translationZh: '学习', translationEn: 'to study', wordType: 'VERB' },
      { word: 'la mañana', translationZh: '早晨', translationEn: 'the morning', wordType: 'NOUN' },
    ],
  });
  // GRADER mock：全部判对（验证服务端对客观题的确定性复核纠正 LLM 误判）
  const graderContent = JSON.stringify({
    results: Array.from({ length: 15 }, (_, i) => ({
      questionId: i + 1,
      correct: true,
      feedback: 'Perfecto.',
    })),
    overallComment: '¡Muy bien!',
  });

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body) as { messages?: { content?: string }[] };
      const userContent = payload.messages?.[1]?.content ?? '';
      const content = userContent.includes('Grade every question') ? graderContent : authorContent;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 100, completion_tokens: 200 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const provider = await prisma.llmProviderConfig.create({
    data: {
      provider: 'mock',
      modelName: 'mock-model',
      apiKey: 'mock-key',
      baseUrl: `http://127.0.0.1:${port}`,
      apiFormat: 'openai_compatible',
      isActive: true,
    },
  });

  try {
    // 生成：AUTHOR 真实调用（mock 返回的 15 题与生词原样落库）
    const gen = await postPractice(tokenD);
    assert.equal(gen.statusCode, 200);
    assert.equal(gen.json().title, 'Un día en la escuela');
    assert.equal(gen.json().questions.length, 15);
    assert.ok((gen.json().questions as QuestionJson[]).every((q) => !('answerKey' in q)));
    assert.equal((gen.json().vocabulary as VocabularyJson[]).length, 3);
    assert.equal(gen.json().vocabulary[0].word, 'la escuela');

    const authorLog = await prisma.llmCallLog.findFirst({
      where: { agentKey: 'AUTHOR', userId: studentD.id, status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    assert.ok(authorLog);
    assert.equal(authorLog.providerName, 'mock');
    assert.equal(authorLog.modelName, 'mock-model');

    // 提交：全部作答错误 → GRADER mock 全判对，但客观题（1-10）被复核纠正为错；
    // SENTENCE（11-15）采信 GRADER → 对。score = round(5/15×100) = 33
    const submit = await app.inject({
      method: 'POST',
      url: `/api/v1/student/article-practice/${gen.json().id}/submit`,
      headers: authHeaders(tokenD),
      payload: {
        answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'respuesta incorrecta' })),
      },
    });
    assert.equal(submit.statusCode, 200);
    const graded = submit.json();
    assert.equal(graded.score, 33);
    const results = graded.grading.results as { questionId: number; correct: boolean }[];
    for (let i = 1; i <= 10; i++) {
      assert.equal(results.find((r) => r.questionId === i)?.correct, false, `客观题 ${i} 须以 answerKey 判定为错`);
    }
    for (let i = 11; i <= 15; i++) {
      assert.equal(results.find((r) => r.questionId === i)?.correct, true, `造句题 ${i} 采信 GRADER 判定`);
    }

    const graderLog = await prisma.llmCallLog.findFirst({
      where: { agentKey: 'GRADER', userId: studentD.id, status: 'SUCCESS' },
      orderBy: { id: 'desc' },
    });
    assert.ok(graderLog);
    assert.equal(graderLog.providerName, 'mock');
  } finally {
    await prisma.llmProviderConfig.delete({ where: { id: provider.id } });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('两阶段提交（POLA-103-4）：批改失败作答不丢失 → SUBMITTED 停留 → grade 重试闭环', async () => {
  // 新学生 F2（与 POLA-103-3 的 studentF 避开唯一键冲突）：生成今日练习（离线回退，无供应商）
  studentF = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo F2',
      email: 'article-f2@example.com',
      passwordHash: await bcrypt.hash('article-f2-123', 10),
    },
  });
  const loginF = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'article-f2@example.com', password: 'article-f2-123' },
  });
  assert.equal(loginF.statusCode, 200);
  tokenF = loginF.json().token as string;

  const gen = await postPractice(tokenF);
  assert.equal(gen.statusCode, 200);
  const practiceId = gen.json().id as number;

  // 构造 7 条作答（1-5 选择按 answerKey 全对、6-7 填空错误 → 重试后 score=71）
  const row = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  const questions = JSON.parse(row.questions) as QuestionJson[];
  const answers = questions.slice(0, 7).map((q) => ({
    questionId: q.questionId,
    answer: q.type === 'MULTIPLE_CHOICE' ? (q.answerKey as string) : 'respuesta-equivocada',
  }));

  // 配置不可达供应商（死端口）：GRADER 真实调用网络失败 → LLM_PROVIDER_UNAVAILABLE
  const broken = await prisma.llmProviderConfig.create({
    data: {
      provider: 'mock',
      modelName: 'mock-model',
      apiKey: 'mock-key',
      baseUrl: 'http://127.0.0.1:1',
      apiFormat: 'openai_compatible',
      isActive: true,
    },
  });
  try {
    const submit = await app.inject({
      method: 'POST',
      url: `/api/v1/student/article-practice/${practiceId}/submit`,
      headers: authHeaders(tokenF),
      payload: { answers, durationSec: 123 },
    });
    assert.equal(submit.statusCode, 503);
    assert.equal(submit.json().error.code, 'LLM_PROVIDER_UNAVAILABLE');
  } finally {
    await prisma.llmProviderConfig.delete({ where: { id: broken.id } });
  }

  // 作答不丢失：行停留 SUBMITTED，answers / submittedAt / durationSec 已落库
  const stuck = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  assert.equal(stuck.status, 'SUBMITTED');
  assert.deepEqual(JSON.parse(stuck.answers as string), answers);
  assert.ok(stuck.submittedAt);
  assert.equal(stuck.durationSec, 123);
  assert.equal(stuck.grading, null);
  assert.equal(stuck.score, null);

  // 第一阶段副作用已生效：lastStudyAt 已更新；批改失败不写 LearningEvent
  const freshF = await prisma.user.findUniqueOrThrow({ where: { id: studentF.id } });
  assert.ok(freshF.lastStudyAt, '批改失败时 lastStudyAt 也应已更新（第一阶段落库）');
  assert.equal(
    await prisma.learningEvent.count({
      where: { userId: studentF.id, type: 'ARTICLE_PRACTICE_SUBMITTED' },
    }),
    0,
    '批改失败不得写 LearningEvent（事件语义与 score 绑定）',
  );

  // SUBMITTED 态视图：answers 回显（本人作答），grading / score 为 null，answerKey 仍剥离
  const detail = await app.inject({
    method: 'GET',
    url: `/api/v1/student/article-practice/${practiceId}`,
    headers: authHeaders(tokenF),
  });
  assert.equal(detail.statusCode, 200);
  const submittedView = detail.json();
  assert.equal(submittedView.status, 'SUBMITTED');
  assert.deepEqual(submittedView.answers, answers);
  assert.equal(submittedView.grading, null);
  assert.equal(submittedView.score, null);
  assert.ok(
    (submittedView.questions as QuestionJson[]).every((q) => !('answerKey' in q)),
    'SUBMITTED 态不得下发 answerKey（题目未进入结果态）',
  );

  // 今日预览：SUBMITTED 态全量返回 practice
  const preview = await app.inject({
    method: 'GET',
    url: '/api/v1/student/article-practice/today',
    headers: authHeaders(tokenF),
  });
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.json().status, 'SUBMITTED');
  assert.equal(preview.json().practice.status, 'SUBMITTED');

  // SUBMITTED 态重复 submit → 409（现有码，reason 语义不变）
  const resubmit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenF),
    payload: { answers },
  });
  assert.equal(resubmit.statusCode, 409);
  assert.equal(resubmit.json().error.code, 'ARTICLE_PRACTICE_ALREADY_SUBMITTED');
  assert.equal(resubmit.json().error.details.status, 'SUBMITTED');

  // grade 重试（供应商已删除 → 离线回退批改）：读已落库作答，成功转 GRADED
  const grade = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/grade`,
    headers: authHeaders(tokenF),
  });
  assert.equal(grade.statusCode, 200);
  const graded = grade.json();
  assert.equal(graded.status, 'GRADED');
  assert.equal(graded.score, 71); // round(5/7×100)，与 submit 成功路径口径一致
  assert.equal(graded.answers.length, 7);
  assert.equal(graded.grading.results.length, 7);
  assert.equal(graded.grading.score, 71);
  assert.ok(graded.grading.overallComment.length > 0);
  assert.ok((graded.questions as QuestionJson[]).every((q) => typeof q.answerKey === 'string'));

  // LearningEvent 恰好一条（重试成功才闭环），payload 语义不变
  const events = await prisma.learningEvent.findMany({
    where: { userId: studentF.id, type: 'ARTICLE_PRACTICE_SUBMITTED' },
  });
  assert.equal(events.length, 1);
  const payload = JSON.parse(events[0].payload);
  assert.equal(payload.practiceId, practiceId);
  assert.equal(payload.score, 71);

  // GRADED 行再 grade → 409 ARTICLE_PRACTICE_NOT_SUBMITTED
  const regrade = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/grade`,
    headers: authHeaders(tokenF),
  });
  assert.equal(regrade.statusCode, 409);
  assert.equal(regrade.json().error.code, 'ARTICLE_PRACTICE_NOT_SUBMITTED');
  assert.equal(regrade.json().error.details.status, 'GRADED');

  // 越权：学生 B 对 F 的练习 grade → 统一 404（不泄露他人数据）
  const gradeByB = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/grade`,
    headers: authHeaders(tokenB),
  });
  assert.equal(gradeByB.statusCode, 404);
  assert.equal(gradeByB.json().error.code, 'ARTICLE_PRACTICE_NOT_FOUND');
});

test('grade 守卫与 durationSec 缺省（POLA-103-4）：GENERATED 态 409 / 不传 durationSec 落 null', async () => {
  // 新学生 G：GENERATED 态调 grade → 409 ARTICLE_PRACTICE_NOT_SUBMITTED
  studentG = await prisma.user.create({
    data: {
      username: 'Estudiante Artículo G',
      email: 'article-g@example.com',
      passwordHash: await bcrypt.hash('article-g-123', 10),
    },
  });
  const loginG = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'article-g@example.com', password: 'article-g-123' },
  });
  assert.equal(loginG.statusCode, 200);
  tokenG = loginG.json().token as string;

  const gen = await postPractice(tokenG);
  assert.equal(gen.statusCode, 200);
  const practiceId = gen.json().id as number;

  const earlyGrade = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/grade`,
    headers: authHeaders(tokenG),
  });
  assert.equal(earlyGrade.statusCode, 409);
  assert.equal(earlyGrade.json().error.code, 'ARTICLE_PRACTICE_NOT_SUBMITTED');
  assert.equal(earlyGrade.json().error.details.status, 'GENERATED');
  assert.equal(earlyGrade.json().error.details.practiceId, practiceId);

  // 不传 durationSec：提交成功后落 null（可选字段缺省口径）
  const submit = await app.inject({
    method: 'POST',
    url: `/api/v1/student/article-practice/${practiceId}/submit`,
    headers: authHeaders(tokenG),
    payload: {
      answers: Array.from({ length: 15 }, (_, i) => ({ questionId: i + 1, answer: 'x' })),
    },
  });
  assert.equal(submit.statusCode, 200);
  assert.equal(submit.json().status, 'GRADED');
  const gradedRow = await prisma.articlePractice.findUniqueOrThrow({ where: { id: practiceId } });
  assert.equal(gradedRow.durationSec, null);
});
