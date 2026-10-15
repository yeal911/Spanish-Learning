/**
 * POLA-118 回归测试：学生端每日文章 / 练习记录 500（DB schema 漂移，P2021/P2022）。
 *
 * 根因复现：当数据库缺失迁移 20261011171559（POLA-103-3/5 新增
 * ArticlePractice.vocabulary / durationSec / summary / summarizedAt 列与
 * UserKnowledgePoint 表）时，当前代码的 Prisma 客户端在任何 articlePractice
 * 查询里都会 SELECT 这些列 → PrismaClientKnownRequestError(P2022) 未捕获 →
 * 全局错误处理器兜底 → 500 INTERNAL_ERROR（前端只见"服务器内部错误"）。
 * 线上库恰好停在该迁移之前，而测试库每次全量 migrate deploy，故只在真实
 * 环境触发、测试一直绿。
 *
 * 覆盖：
 * 1. 真实形状种子数据（B1 学生 + 学习历史 + 昨日 GRADED 文章练习全量 JSON）
 *    下三个端点正常返回 200（正常态回归，防最小 happy path 掩盖真实形状问题）；
 * 2. 列缺失漂移（DROP COLUMN，复现线上库状态）→ 每日文章预览 / 练习记录
 *    列表 / 生成端点返回结构化 DB_SCHEMA_MISMATCH，不再是裸 INTERNAL_ERROR；
 * 3. daily-task 链路漂移（Topic 列缺失）同样映射 DB_SCHEMA_MISMATCH；
 * 4. 表缺失漂移（DROP TABLE → P2021）同样映射 DB_SCHEMA_MISMATCH。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-pola118-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'pola118-test.db')}`;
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
let student: User; // 真实形状学生：B1 / UTC / zh-CN，带学习历史与昨日 GRADED 练习
let token = '';
let b1TopicId = 0;
let gradedPracticeId = 0;

/** 与线上库一致的 15 题全量 JSON（5 选择 + 5 填空 + 5 造句，含 answerKey）。 */
function realShapeQuestions() {
  return [
    ...Array.from({ length: 5 }, (_, i) => ({
      questionId: i + 1,
      type: 'MULTIPLE_CHOICE',
      prompt: `¿Qué hace Ana en la escuela? (${i + 1})`,
      options: ['Estudia español', 'Duerme', 'Canta', 'Corre'],
      answerKey: 'Estudia español',
      assessmentPoint: '文章细节理解',
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      questionId: i + 6,
      type: 'FILL_IN_BLANK',
      prompt: 'Ana ___ (estudiar) español por la mañana.',
      options: null,
      answerKey: 'estudia',
      assessmentPoint: 'Presente de Indicativo',
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      questionId: i + 11,
      type: 'SENTENCE',
      prompt: '用 "la escuela" 造一个西语句子',
      options: null,
      answerKey: 'Ana va a la escuela.',
      assessmentPoint: '词汇运用',
    })),
  ];
}

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  // ---- 真实形状学生（镜像线上库 tao 账号的数据形状，非最小 happy path） ----
  student = await prisma.user.create({
    data: {
      username: 'Tao Real Shape',
      email: 'pola118-student@example.com',
      passwordHash: await bcrypt.hash('pola118-123', 10),
      currentLevel: 'B1',
      interests: '旅行, 美食',
      dailyGoalMin: 15,
      timezone: 'UTC',
      locale: 'zh-CN',
      status: 'ACTIVE',
    },
  });

  // B1 Topic + 进度（IN_PROGRESS，lastStudied 最近）——daily-task 与文章选 Topic 的依据
  const b1Topic = await prisma.topic.findFirst({ where: { level: 'B1' }, orderBy: { sortOrder: 'asc' } });
  assert.ok(b1Topic, 'seed 课程须含 B1 Topic');
  b1TopicId = b1Topic.id;
  await prisma.userTopicProgress.create({
    data: { userId: student.id, topicId: b1TopicId, status: 'IN_PROGRESS', lastStudied: utcNow() },
  });

  // SRS 词库：该 Topic 的字典词入本（部分到期、部分未到期），带复习日志
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { topicId: b1TopicId, vocabEntry: { isActive: true } },
    include: { vocabEntry: true },
    orderBy: { vocabEntryId: 'asc' },
  });
  assert.ok(topicVocabs.length > 0, 'B1 Topic 须有字典词');
  const now = utcNow();
  for (const [i, tv] of topicVocabs.slice(0, 8).entries()) {
    const uv = await prisma.userVocabulary.create({
      data: {
        userId: student.id,
        vocabEntryId: tv.vocabEntryId,
        topicId: b1TopicId,
        nextReviewAt: i < 5 ? addDaysUtc(now, -1) : addDaysUtc(now, 3),
        lastReviewedAt: i < 5 ? addDaysUtc(now, -1) : null,
      },
    });
    if (i < 2) {
      await prisma.vocabReviewLog.create({
        data: {
          userId: student.id,
          vocabId: uv.id,
          grade: 'GOOD',
          intervalBefore: 1,
          intervalAfter: 2,
          exerciseType: 'TRANSLATION',
        },
      });
    }
  }

  // 近 7 天学习日志（streak / catch-up 判定输入）
  for (let i = 1; i <= 7; i++) {
    await prisma.dailyLog.create({
      data: {
        userId: student.id,
        topicId: b1TopicId,
        date: addDaysUtc(localDayStartUtc(now, 'UTC'), -i),
        durationSec: 900,
      },
    });
  }

  // 昨日 GRADED 文章练习：15 题全量 JSON + 作答 + 批改 + 生词 + 总结（线上库行形状）
  const yesterday = addDaysUtc(localDayStartUtc(now, 'UTC'), -1);
  const questions = realShapeQuestions();
  const graded = await prisma.articlePractice.create({
    data: {
      userId: student.id,
      topicId: b1TopicId,
      level: 'B1',
      locale: 'zh-CN',
      title: 'Un día en la escuela',
      article: 'Ana va a la escuela por la mañana. Estudia español con sus amigos.',
      questions: JSON.stringify(questions),
      answers: JSON.stringify(questions.map((q) => ({ questionId: q.questionId, answer: q.answerKey }))),
      grading: JSON.stringify({
        results: questions.map((q) => ({ questionId: q.questionId, correct: true, feedback: 'Perfecto.' })),
        overallComment: '¡Muy bien!',
        score: 100,
      }),
      score: 100,
      status: 'GRADED',
      practiceDate: yesterday,
      submittedAt: yesterday,
      durationSec: 300,
      vocabulary: JSON.stringify([
        { word: 'la escuela', translationZh: '学校', translationEn: 'school', wordType: 'NOUN' },
        { word: 'estudiar', translationZh: '学习', translationEn: 'to study', wordType: 'VERB' },
      ]),
      summary: JSON.stringify({
        knowledgePoints: [{ title: 'Presente de Indicativo', explanation: '陈述式现在时' }],
        vocabulary: [{ word: 'la escuela', translationZh: '学校', translationEn: 'school', wordType: 'NOUN' }],
      }),
      summarizedAt: yesterday,
    },
  });
  gradedPracticeId = graded.id;

  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'pola118-student@example.com', password: 'pola118-123' },
  });
  assert.equal(login.statusCode, 200);
  token = login.json().token as string;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = () => ({ authorization: `Bearer ${token}` });

const get = (url: string) => app.inject({ method: 'GET', url, headers: authHeaders() });

/** 模拟线上库缺失迁移 20261011171559：删掉该迁移新增的 ArticlePractice 列。 */
async function dropArticlePracticeExtColumns() {
  for (const column of ['durationSec', 'summarizedAt', 'summary', 'vocabulary']) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "ArticlePractice" DROP COLUMN "${column}"`);
  }
}

/** 恢复被 drop 的列（nullable，与迁移定义一致）。 */
async function restoreArticlePracticeExtColumns() {
  await prisma.$executeRawUnsafe('ALTER TABLE "ArticlePractice" ADD COLUMN "durationSec" INTEGER');
  await prisma.$executeRawUnsafe('ALTER TABLE "ArticlePractice" ADD COLUMN "summarizedAt" DATETIME');
  await prisma.$executeRawUnsafe('ALTER TABLE "ArticlePractice" ADD COLUMN "summary" TEXT');
  await prisma.$executeRawUnsafe('ALTER TABLE "ArticlePractice" ADD COLUMN "vocabulary" TEXT');
}

test('正常态（真实形状数据）：daily-task / 今日预览 / 练习记录列表均 200', async () => {
  // daily-task：B1 调度 + 到期词微练 + 离线 TUTOR 回退
  const daily = await get('/api/v1/student/daily-task');
  assert.equal(daily.statusCode, 200);
  const task = daily.json();
  assert.equal(task.catchUpMode, false);
  assert.ok(task.topicId > 0);
  assert.ok(task.topicTitle.length > 0);
  assert.ok(task.srsReview.length > 0, '有到期词时 srsReview 非空');
  assert.ok(task.scenarioQuestion.length > 0);

  // 今日预览：今日无练习 → NONE + Topic 卡片（不触发 LLM）
  const preview = await get('/api/v1/student/article-practice/today');
  assert.equal(preview.statusCode, 200);
  const previewBody = preview.json();
  assert.equal(previewBody.status, 'NONE');
  assert.equal(previewBody.practice, null);
  assert.equal(previewBody.topic.topicId, b1TopicId); // 进度最新 Topic
  assert.equal(previewBody.level, 'B1');

  // 练习记录列表：昨日 GRADED 记录完整（真实形状 JSON 经 toView 不炸）
  const list = await get('/api/v1/student/article-practice?page=1&limit=20');
  assert.equal(list.statusCode, 200);
  const listBody = list.json();
  assert.equal(listBody.total, 1);
  assert.equal(listBody.items[0].id, gradedPracticeId);
  assert.equal(listBody.items[0].status, 'GRADED');
  assert.equal(listBody.items[0].score, 100);
  assert.ok(listBody.items[0].practiceDate.endsWith('Z'));

  // 详情：15 题 answerKey / 作答 / 批改 / 生词 / 总结全量回显
  const detail = await get(`/api/v1/student/article-practice/${gradedPracticeId}`);
  assert.equal(detail.statusCode, 200);
  const full = detail.json();
  assert.equal(full.questions.length, 15);
  assert.ok(full.questions.every((q: { answerKey?: string }) => typeof q.answerKey === 'string'));
  assert.equal(full.answers.length, 15);
  assert.equal(full.grading.results.length, 15);
  assert.equal(full.vocabulary.length, 2);
  assert.equal(full.summary.knowledgePoints.length, 1);
});

test('列缺失漂移（复现线上库状态）：article-practice 端点返回结构化 DB_SCHEMA_MISMATCH 而非裸 500', async () => {
  await dropArticlePracticeExtColumns();
  try {
    // 今日预览：findUnique SELECT vocabulary → P2022
    const preview = await get('/api/v1/student/article-practice/today');
    assert.equal(preview.statusCode, 500);
    const err = preview.json().error;
    assert.equal(err.code, 'DB_SCHEMA_MISMATCH', '不得再是裸 INTERNAL_ERROR');
    assert.equal(err.details.prismaCode, 'P2022');
    assert.equal(err.details.model, 'ArticlePractice');
    assert.ok(String(err.details.column).includes('vocabulary'));

    // 练习记录列表：findMany 同样 P2022
    const list = await get('/api/v1/student/article-practice?page=1&limit=20');
    assert.equal(list.statusCode, 500);
    assert.equal(list.json().error.code, 'DB_SCHEMA_MISMATCH');
    assert.equal(list.json().error.details.prismaCode, 'P2022');

    // 生成端点（幂等查询先行）同样 P2022
    const generate = await app.inject({
      method: 'POST',
      url: '/api/v1/student/article-practice',
      headers: authHeaders(),
    });
    assert.equal(generate.statusCode, 500);
    assert.equal(generate.json().error.code, 'DB_SCHEMA_MISMATCH');
  } finally {
    await restoreArticlePracticeExtColumns();
  }

  // 恢复后端点立即回到 200（漂移修复 = 补迁移，无需改代码路径）
  const listAfter = await get('/api/v1/student/article-practice?page=1&limit=20');
  assert.equal(listAfter.statusCode, 200);
  assert.equal(listAfter.json().total, 1);
});

test('daily-task 链路漂移（Topic 列缺失）：同样映射 DB_SCHEMA_MISMATCH', async () => {
  await prisma.$executeRawUnsafe('ALTER TABLE "Topic" DROP COLUMN "descriptionLocal"');
  try {
    const daily = await get('/api/v1/student/daily-task');
    assert.equal(daily.statusCode, 500);
    const err = daily.json().error;
    assert.equal(err.code, 'DB_SCHEMA_MISMATCH');
    assert.equal(err.details.prismaCode, 'P2022');
    assert.equal(err.details.model, 'Topic');
  } finally {
    await prisma.$executeRawUnsafe('ALTER TABLE "Topic" ADD COLUMN "descriptionLocal" TEXT');
  }

  // 恢复后 daily-task 回到 200
  const dailyAfter = await get('/api/v1/student/daily-task');
  assert.equal(dailyAfter.statusCode, 200);
});

test('表缺失漂移（P2021）：练习记录列表映射 DB_SCHEMA_MISMATCH', async () => {
  await prisma.$executeRawUnsafe('DROP TABLE "ArticlePractice"');
  try {
    const list = await get('/api/v1/student/article-practice?page=1&limit=20');
    assert.equal(list.statusCode, 500);
    const err = list.json().error;
    assert.equal(err.code, 'DB_SCHEMA_MISMATCH');
    assert.equal(err.details.prismaCode, 'P2021');
  } finally {
    // 重建表（与迁移 20261010215542 + 20261011171559 一致的最终结构）
    await prisma.$executeRawUnsafe(`
      CREATE TABLE "ArticlePractice" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "userId" INTEGER NOT NULL,
        "topicId" INTEGER NOT NULL,
        "level" TEXT NOT NULL,
        "locale" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "article" TEXT NOT NULL,
        "questions" TEXT NOT NULL,
        "answers" TEXT,
        "grading" TEXT,
        "score" INTEGER,
        "status" TEXT NOT NULL DEFAULT 'GENERATED',
        "practiceDate" DATETIME NOT NULL,
        "submittedAt" DATETIME,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL,
        "durationSec" INTEGER,
        "summarizedAt" DATETIME,
        "summary" TEXT,
        "vocabulary" TEXT,
        CONSTRAINT "ArticlePractice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "ArticlePractice_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await prisma.$executeRawUnsafe(
      'CREATE UNIQUE INDEX "ArticlePractice_userId_practiceDate_key" ON "ArticlePractice"("userId", "practiceDate")',
    );
  }
});
