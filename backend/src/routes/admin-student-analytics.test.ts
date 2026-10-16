/**
 * POLA-116-4 验收测试：管理端单学生学习情况分析
 * GET /api/v1/admin/students/:id/analytics。
 *
 * 覆盖：正常聚合（概览 / 每日趋势 / Topic 进度 / 薄弱项 / 最近练习）、
 * 学生不存在 → 404 ADMIN_STUDENT_NOT_FOUND、空数据学生 → 全零结构（非 500）、
 * RBAC（学生 Token → 403）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-student-analytics-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'student-analytics-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll } = require('../../prisma/seed');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { InjectOptions } from 'light-my-request';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const DAY_MS = 24 * 60 * 60 * 1000;

let app: FastifyInstance;
let adminToken = '';
let studentToken = '';

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  const studentLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(studentLogin.statusCode, 200);
  studentToken = studentLogin.json().token as string;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const adminHeaders = () => ({ authorization: `Bearer ${adminToken}` });

async function injectGet(url: string, headers = adminHeaders()) {
  const options: InjectOptions = { method: 'GET', url, headers };
  return app.inject(options);
}

test('RBAC：学生 Token 访问单学生分析 → AUTH_FORBIDDEN（403）', async () => {
  const res = await injectGet('/api/v1/admin/students/1/analytics', {
    authorization: `Bearer ${studentToken}`,
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'AUTH_FORBIDDEN');
});

test('学生不存在 → 404 ADMIN_STUDENT_NOT_FOUND；非法 id → 400', async () => {
  const notFound = await injectGet('/api/v1/admin/students/999999/analytics');
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.json().error.code, 'ADMIN_STUDENT_NOT_FOUND');

  const badId = await injectGet('/api/v1/admin/students/abc/analytics');
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.code, 'VALIDATION_INVALID_PARAM');
});

test('空数据学生 → 200 全零结构（非 500）', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/students',
    headers: adminHeaders(),
    payload: { email: 'empty-analytics@example.com', username: 'Empty Analytics', password: 'password123' },
  });
  assert.equal(created.statusCode, 200);
  const id = created.json().id as number;

  const res = await injectGet(`/api/v1/admin/students/${id}/analytics`);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.deepEqual(body.overview, {
    totalPractices: 0,
    completedPractices: 0,
    avgScore: 0,
    streakDays: 0,
    lastActiveAt: null,
    memberSince: body.overview.memberSince,
  });
  assert.equal(body.dailyTrend.length, 30);
  assert.ok(body.dailyTrend.every((d: { practices: number; avgScore: number }) => d.practices === 0 && d.avgScore === 0));
  assert.deepEqual(body.topicProgress, []);
  assert.deepEqual(body.weakAreas, []);
  assert.deepEqual(body.recentPractices, []);
  // memberSince = 注册时间（ISO-8601 UTC）
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(body.overview.memberSince));
});

test('正常聚合：概览 / 每日趋势 / Topic 进度 / 薄弱项 / 最近练习', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/students',
    headers: adminHeaders(),
    payload: {
      email: 'analytics@example.com',
      username: 'Analytics Student',
      password: 'password123',
      currentLevel: 'A1',
      timezone: 'UTC',
    },
  });
  assert.equal(created.statusCode, 200);
  const id = created.json().id as number;
  const topic = await prisma.topic.findFirstOrThrow({ where: { level: 'A1' } });

  // 造数据：3 篇文章练习（2 篇已批改、1 篇仅生成）+ 今日 DailyLog（streak 口径）
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const practiceBase = {
    userId: id,
    topicId: topic.id,
    level: 'A1',
    locale: 'zh-CN',
    article: 'texto',
    questions: '[]',
    practiceDate: todayUtc,
  };
  await prisma.articlePractice.create({
    data: {
      ...practiceBase,
      title: 'Artículo uno',
      status: 'GRADED',
      score: 80,
      grading: '{}',
      submittedAt: new Date(now.getTime() - 2 * DAY_MS),
      practiceDate: new Date(todayUtc.getTime() - 2 * DAY_MS),
    },
  });
  await prisma.articlePractice.create({
    data: {
      ...practiceBase,
      title: 'Artículo dos',
      status: 'GRADED',
      score: 60,
      grading: '{}',
      submittedAt: new Date(now.getTime() - DAY_MS),
      practiceDate: new Date(todayUtc.getTime() - DAY_MS),
    },
  });
  await prisma.articlePractice.create({
    data: { ...practiceBase, title: 'Artículo tres', status: 'GENERATED' },
  });
  await prisma.dailyLog.create({
    data: { userId: id, topicId: topic.id, date: now, score: 90 },
  });

  // Topic 进度：一个学习中（低掌握度）、一个已完成
  const topic2 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', id: { not: topic.id } } });
  await prisma.userTopicProgress.create({
    data: {
      userId: id,
      topicId: topic.id,
      status: 'IN_PROGRESS',
      masteryScore: 0.4,
      lastStudied: new Date(now.getTime() - DAY_MS),
    },
  });
  await prisma.userTopicProgress.create({
    data: { userId: id, topicId: topic2.id, status: 'COMPLETED', masteryScore: 0.9 },
  });

  // 薄弱项：topic 生词带错误记录
  const entry = await prisma.vocabEntry.upsert({
    where: { word: 'analytics-test-word' },
    update: {},
    create: { word: 'analytics-test-word', wordType: 'NOUN', translationZh: '测试词', translationEn: 'test word', isActive: true },
  });
  await prisma.userVocabulary.create({
    data: { userId: id, vocabEntryId: entry.id, topicId: topic.id, errorCount: 3, nextReviewAt: new Date() },
  });

  const res = await injectGet(`/api/v1/admin/students/${id}/analytics`);
  assert.equal(res.statusCode, 200);
  const body = res.json();

  // 学生信息
  assert.deepEqual(body.student, { id, username: 'Analytics Student', currentLevel: 'A1' });

  // 概览：3 篇练习、2 篇完成、平均分 (80+60)/2=70、今日有学习 → streak ≥ 1
  assert.equal(body.overview.totalPractices, 3);
  assert.equal(body.overview.completedPractices, 2);
  assert.equal(body.overview.avgScore, 70);
  assert.ok(body.overview.streakDays >= 1);
  assert.ok(body.overview.lastActiveAt !== null);

  // 每日趋势：30 天、末位为今日（1 篇练习）、前 1/2 天各有 1 篇
  assert.equal(body.dailyTrend.length, 30);
  const todayKey = todayUtc.toISOString().slice(0, 10);
  assert.equal(body.dailyTrend[29].date, todayKey);
  assert.equal(body.dailyTrend[29].practices, 1);
  assert.equal(body.dailyTrend[28].practices, 1);
  assert.equal(body.dailyTrend[28].avgScore, 60);
  assert.equal(body.dailyTrend[27].practices, 1);
  assert.equal(body.dailyTrend[27].avgScore, 80);
  assert.equal(body.dailyTrend[0].practices, 0);

  // Topic 进度：最近学习的在前
  assert.equal(body.topicProgress.length, 2);
  assert.equal(body.topicProgress[0].topicId, topic.id);
  assert.equal(body.topicProgress[0].status, 'IN_PROGRESS');
  assert.equal(body.topicProgress[0].masteryScore, 0.4);
  assert.ok(body.topicProgress[0].lastStudied !== null);
  assert.equal(body.topicProgress[1].topicId, topic2.id);
  assert.equal(body.topicProgress[1].status, 'COMPLETED');
  assert.equal(body.topicProgress[1].lastStudied, null);

  // 薄弱项：低掌握度 + 有错误的 topic 在列；已完成高掌握度 topic 不在列
  assert.equal(body.weakAreas.length, 1);
  assert.equal(body.weakAreas[0].topicId, topic.id);
  assert.equal(body.weakAreas[0].masteryScore, 0.4);
  assert.equal(body.weakAreas[0].errorCount, 3);

  // 最近练习：仅含已提交的 2 篇，最新在前；未提交的不出现
  assert.equal(body.recentPractices.length, 2);
  assert.equal(body.recentPractices[0].articleTitle, 'Artículo dos');
  assert.equal(body.recentPractices[0].score, 60);
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(body.recentPractices[0].submittedAt));
  assert.equal(body.recentPractices[1].articleTitle, 'Artículo uno');
  assert.ok(body.recentPractices.every((p: { articleTitle: string }) => p.articleTitle !== 'Artículo tres'));
});
