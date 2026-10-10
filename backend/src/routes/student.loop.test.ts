/**
 * 四阶段学习闭环集成测试（POLA-51 验收口径）。
 *
 * 用测试学生账号对独立临时 SQLite 库完整走通：
 * GET /daily-task → POST /submit-practice → POST /review/:vocabId/grade，
 * 并直接查库验证：VocabReviewLog 前后间隔、UserErrorTagStat 累积、
 * LlmCallLog 记录（离线回退标记）、DailyLog / LearningEvent / 进度落库。
 *
 * 运行前强制离线 LLM 回退（不依赖外部 API Key，结果确定性可断言）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'loop-test.db')}`;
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
const { buildExercise } = require('../agents/examiner');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

let app: FastifyInstance;
let token = '';

interface DailyTaskResponse {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  grammarFocus: string | null;
  inputCard: {
    vocab: { vocabEntryId: number; word: string; translationZh: string; translationEn: string; type: string; gender: string | null }[];
    conjugation: { verb: string; tense: string; forms: Record<string, string> } | null;
    goldenPhrase: string;
  };
  srsReview: { vocabId: number; word: string; exerciseType: string; prompt: string; audioUrl: string | null }[];
  scenarioQuestion: string;
}

interface SubmitResponse {
  score: number;
  corrections: { original: string; nativeAlternative: string; explanation: string; errorTags: string[] }[];
  srsUpdates: { vocabId: number; grade: string; nextIntervalDays: number; nextReviewAt: string }[];
  newMasteryScore: number;
  skillMastery: Record<string, number>;
}

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  // 测试学生登录（seed 预置 student@example.com / student123）
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(login.statusCode, 200);
  token = login.json().token as string;

  // 强制 Planner 选中 A1-024「综合复习」（sortOrder 24）：该课同时含动词
  // （repasar）与带阴阳性名词（práctica 等），供输入卡片变位块与离线批改
  // 两个启发式检测器使用。将其全部词条置为到期复习（dueReviewPressure=1，
  // 权重 w1=0.35），优先级恒高于其他仅靠学习顺序/兴趣加成的候选 Topic。
  const studentRow = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
  const reviewTopic = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 24 } });
  const reviewLinks = await prisma.topicVocab.findMany({
    where: { topicId: reviewTopic.id },
    select: { vocabEntryId: true },
  });
  for (const link of reviewLinks) {
    await prisma.userVocabulary.create({
      data: {
        userId: studentRow.id,
        vocabEntryId: link.vocabEntryId,
        topicId: reviewTopic.id,
        nextReviewAt: new Date(),
      },
    });
  }
  await prisma.userTopicProgress.create({
    data: { userId: studentRow.id, topicId: reviewTopic.id, status: 'IN_PROGRESS' },
  });
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

// token 在 before() 中登录后才可用，须每次动态取值
const authHeaders = () => ({ authorization: `Bearer ${token}` });

test('GET /daily-task：四阶段任务组装（输入卡片 / 字典变位 / 微练 / 情景问题）', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/v1/student/daily-task', headers: authHeaders() });
  assert.equal(res.statusCode, 200);
  const body = res.json() as DailyTaskResponse;

  assert.equal(body.catchUpMode, false);
  assert.ok(body.topicId > 0);
  assert.ok(body.topicTitle.length > 0);
  // 输入卡片：3-5 个核心词汇，含中英双释义
  assert.ok(body.inputCard.vocab.length >= 3 && body.inputCard.vocab.length <= 5);
  for (const v of body.inputCard.vocab) {
    assert.ok(v.translationZh.length > 0);
    assert.ok(v.translationEn.length > 0);
  }
  // 字典变位块（首个动词，A1 → PRESENTE）
  assert.ok(body.inputCard.conjugation);
  assert.equal(body.inputCard.conjugation!.tense, 'PRESENTE');
  assert.ok(body.inputCard.conjugation!.forms.yo.length > 0);
  // 实用句型与情景问题（TUTOR 生成）
  assert.ok(body.inputCard.goldenPhrase.length > 0);
  assert.ok(body.scenarioQuestion.length > 0);
  // 新词当日即可微练（首次入 SRS 词库 nextReviewAt = now）
  assert.ok(body.srsReview.length >= 1);
  for (const ex of body.srsReview) {
    assert.ok(['CLOZE', 'TRANSLATION', 'LISTENING', 'SENTENCE'].includes(ex.exerciseType));
    assert.ok(ex.prompt.length > 0);
    assert.equal(ex.audioUrl, null);
  }
  // 日期为 UTC ISO 表示
  assert.ok(body.date.endsWith('Z'));
});

test('POST /submit-practice：SRS 评分 + 结构化批改 + 弱点累积 + 数据沉淀', async () => {
  const taskRes = await app.inject({ method: 'GET', url: '/api/v1/student/daily-task', headers: authHeaders() });
  const task = taskRes.json() as DailyTaskResponse;

  // 取一道微练，从字典确定性重算正确答案（与 GET 生成口径一致）
  const exercise = task.srsReview[0];
  const uv = await prisma.userVocabulary.findUniqueOrThrow({
    where: { id: exercise.vocabId },
    include: { vocabEntry: true },
  });
  const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
  const rebuilt = buildExercise(uv, uv.vocabEntry, exercise.exerciseType, student.currentLevel, student.locale);
  assert.equal(rebuilt.expectedAnswer.length > 0, true);

  // 情景作答：故意包含 "Yo <原形>"（VERB_CONJ，repasar 为 A1-024 动词）
  // 与 "el práctica"（GENDER_AGREEMENT，práctica 为阴性）——两词均属
  // 「Repaso general y comunicación」的 TopicVocab，命中离线批改的两个启发式检测器
  const scenarioAnswer = 'Yo repasar todos los días y el práctica es muy importante.';

  const submitRes = await app.inject({
    method: 'POST',
    url: '/api/v1/student/submit-practice',
    headers: authHeaders(),
    payload: {
      topicId: task.topicId,
      durationSec: 640,
      srsAnswers: [
        { vocabId: exercise.vocabId, exerciseType: exercise.exerciseType, userAnswer: rebuilt.expectedAnswer, selfGrade: 'GOOD' },
      ],
      scenarioAnswer,
      scenarioQuestion: task.scenarioQuestion,
    },
  });
  assert.equal(submitRes.statusCode, 200);
  const result = submitRes.json() as SubmitResponse;

  // ---- SRS 更新（§4.2：首评 GOOD → interval 1.0 × ease 2.5 = 2.5 天）----
  assert.equal(result.srsUpdates.length, 1);
  assert.equal(result.srsUpdates[0].vocabId, exercise.vocabId);
  assert.equal(result.srsUpdates[0].grade, 'GOOD');
  assert.equal(result.srsUpdates[0].nextIntervalDays, 2.5);
  assert.ok(result.srsUpdates[0].nextReviewAt.endsWith('Z'));

  // ---- 结构化批改：errorTags 命中两个启发式检测器 ----
  assert.ok(result.score >= 1 && result.score <= 100);
  const allTags = result.corrections.flatMap((c) => c.errorTags);
  assert.ok(allTags.includes('VERB_CONJ'), `expected VERB_CONJ in ${JSON.stringify(allTags)}`);
  assert.ok(allTags.includes('GENDER_AGREEMENT'), `expected GENDER_AGREEMENT in ${JSON.stringify(allTags)}`);
  for (const c of result.corrections) {
    assert.ok(c.original.length > 0);
    assert.ok(c.nativeAlternative.length > 0);
    assert.ok(c.explanation.length > 0); // 按 User.locale（zh-CN）生成
  }

  // ---- 掌握度与 Topic 进度 ----
  assert.ok(result.newMasteryScore > 0 && result.newMasteryScore <= 1);
  for (const skill of ['VOCAB', 'GRAMMAR', 'LISTENING', 'OUTPUT']) {
    assert.ok(result.skillMastery[skill] !== undefined, `missing skill ${skill}`);
  }

  // ---- 查库：VocabReviewLog 前后间隔 ----
  const reviewLog = await prisma.vocabReviewLog.findFirstOrThrow({
    where: { vocabId: exercise.vocabId },
    orderBy: { id: 'desc' },
  });
  assert.equal(reviewLog.grade, 'GOOD');
  assert.equal(reviewLog.intervalBefore, 1.0);
  assert.equal(reviewLog.intervalAfter, 2.5);

  // ---- 查库：UserErrorTagStat 累积（hitCount / weaknessScore / lastSeenAt）----
  const verbConjStat = await prisma.userErrorTagStat.findUniqueOrThrow({
    where: { userId_errorTagKey: { userId: student.id, errorTagKey: 'VERB_CONJ' } },
  });
  assert.equal(verbConjStat.hitCount, 1);
  assert.equal(verbConjStat.weaknessScore, 0.25);
  assert.ok(verbConjStat.lastSeenAt.getTime() > 0);

  // ---- 查库：DailyLog 沉淀 ----
  const dailyLog = await prisma.dailyLog.findFirstOrThrow({
    where: { userId: student.id, topicId: task.topicId },
    orderBy: { id: 'desc' },
  });
  assert.equal(dailyLog.durationSec, 640);
  assert.equal(dailyLog.score, result.score);
  assert.deepEqual(JSON.parse(dailyLog.errorTags as string).sort(), ['GENDER_AGREEMENT', 'VERB_CONJ']);
  assert.ok(JSON.parse(dailyLog.exerciseResults as string)[0].correct === true);

  // ---- 查库：LearningEvent 事件流（四类事件齐备）----
  const eventTypes = (
    await prisma.learningEvent.findMany({ where: { userId: student.id }, select: { type: true } })
  ).map((e: { type: string }) => e.type);
  for (const type of ['SESSION_START', 'EXERCISE_ANSWER', 'REVIEW_GRADE', 'SESSION_END']) {
    assert.ok(eventTypes.includes(type), `missing LearningEvent ${type}`);
  }

  // ---- 查库：UserTopicProgress 推进 ----
  const progress = await prisma.userTopicProgress.findUniqueOrThrow({
    where: { userId_topicId: { userId: student.id, topicId: task.topicId } },
  });
  assert.equal(progress.status, 'IN_PROGRESS');
  assert.equal(progress.masteryScore, result.newMasteryScore);

  // ---- 查库：LlmCallLog（TUTOR + SUMMARIZER；离线回退标记，二次请求缓存命中标记 CACHE_HIT，§7）----
  const llmLogs: {
    agentKey: string;
    cacheHit: boolean;
    status: string;
    errorMessage: string | null;
    providerName: string | null;
    modelName: string | null;
    requestPrompt: string;
    responseBody: string;
  }[] = await prisma.llmCallLog.findMany({ where: { userId: student.id } });
  assert.ok(llmLogs.length >= 2, 'expected TUTOR + SUMMARIZER LlmCallLog entries');
  assert.ok(llmLogs.every((l) => l.agentKey === 'TUTOR' || l.agentKey === 'SUMMARIZER'));
  assert.ok(
    llmLogs.every((l) => l.errorMessage?.includes('OFFLINE_FALLBACK') || l.cacheHit === true),
    'every log is either an offline fallback or a cache hit',
  );
  // POLA-74：离线回退不再记 SUCCESS，落 status='FALLBACK'（供应商字段为 null）
  assert.ok(
    llmLogs.every((l) => l.cacheHit === true || l.status === 'FALLBACK'),
    'every non-cache-hit log is a FALLBACK (offline fallback, not SUCCESS)',
  );
  assert.ok(llmLogs.every((l) => l.cacheHit === true || (l.providerName === null && l.modelName === null)));
  assert.ok(llmLogs.every((l) => l.requestPrompt.length > 0));
});

test('POST /review/:vocabId/grade：单独补评更新间隔并写日志', async () => {
  const uv = await prisma.userVocabulary.findFirstOrThrow({
    where: { user: { email: 'student@example.com' } },
    orderBy: { id: 'asc' },
  });

  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/student/review/${uv.id}/grade`,
    headers: authHeaders(),
    payload: { grade: 'AGAIN' },
  });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.vocabId, uv.id);
  assert.equal(body.nextIntervalDays, 1.0); // AGAIN 重置 1 天
  assert.ok(body.nextReviewAt.endsWith('Z'));

  const log = await prisma.vocabReviewLog.findFirstOrThrow({
    where: { vocabId: uv.id },
    orderBy: { id: 'desc' },
  });
  assert.equal(log.grade, 'AGAIN');
  assert.equal(log.intervalAfter, 1.0);
});

test('错误契约：非法评分档位 / 不存在词汇 / 越权访问', async () => {
  // 非法评分 → SRS_INVALID_GRADE（400）
  const badGrade = await app.inject({
    method: 'POST',
    url: '/api/v1/student/review/1/grade',
    headers: authHeaders(),
    payload: { grade: 'PERFECT' },
  });
  assert.equal(badGrade.statusCode, 400);
  assert.equal(badGrade.json().error.code, 'SRS_INVALID_GRADE');

  // 不存在词汇 → SRS_VOCAB_NOT_FOUND（404）
  const notFound = await app.inject({
    method: 'POST',
    url: '/api/v1/student/review/999999/grade',
    headers: authHeaders(),
    payload: { grade: 'GOOD' },
  });
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.json().error.code, 'SRS_VOCAB_NOT_FOUND');

  // 未带 Token → AUTH_INVALID_TOKEN（401）
  const noToken = await app.inject({ method: 'GET', url: '/api/v1/student/daily-task' });
  assert.equal(noToken.statusCode, 401);
  assert.equal(noToken.json().error.code, 'AUTH_INVALID_TOKEN');
});
