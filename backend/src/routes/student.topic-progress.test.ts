/**
 * POLA-72-5 验收测试：学习地图端点 GET /student/progress/topics。
 *
 * 用两个学生账号对独立临时 SQLite 库验证：
 * 1. 无进度：全部 Topic 返回 TODO / masteryScore 0 / lastStudied null；
 * 2. 有进度：status / masteryScore / lastStudied（ISO-8601 UTC）如实返回，summary 计数正确；
 * 3. 多级别排序：levels 固定 A1→C2 全级别，级别内 Topic 按 sortOrder 升序；
 * 4. 数据隔离：学生 B 看不到学生 A 的进度；
 * 5. RBAC：未登录 401、管理端 Token 403。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-topics-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'topics-test.db')}`;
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
const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

interface TopicItem {
  topicId: number;
  title: string;
  titleLocal: Record<string, string> | null;
  grammarFocus: string | null;
  status: string;
  masteryScore: number;
  lastStudied: string | null;
}

interface TopicsResponse {
  currentLevel: string;
  summary: { completed: number; inProgress: number; total: number };
  levels: { level: string; topics: TopicItem[] }[];
}

let app: FastifyInstance;
let studentA: User;
let tokenA = '';
let tokenB = '';
let adminToken = '';

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  // 第二个学生账号（验证进度数据隔离）
  await prisma.user.create({
    data: {
      username: 'Estudiante Map B',
      email: 'map-student-b@example.com',
      passwordHash: await bcrypt.hash('map-b-123', 10),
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
    payload: { identifier: 'map-student-b@example.com', password: 'map-b-123' },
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
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

async function getTopics(token: string): Promise<{ status: number; body: TopicsResponse }> {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/progress/topics',
    headers: authHeaders(token),
  });
  return { status: res.statusCode, body: res.json() as TopicsResponse };
}

test('无进度：全部级别返回、Topic 默认 TODO / 0 / null，级别内按 sortOrder 升序', async () => {
  const { status, body } = await getTopics(tokenA);
  assert.equal(status, 200);

  // 固定 A1→C2 全级别（完整学习地图）
  assert.deepEqual(body.levels.map((l) => l.level), CEFR_LEVELS);
  assert.equal(body.currentLevel, 'A1');

  const totalTopics = await prisma.topic.count();
  assert.equal(body.summary.total, totalTopics);
  assert.equal(body.summary.completed, 0);
  assert.equal(body.summary.inProgress, 0);

  for (const level of body.levels) {
    assert.ok(level.topics.length >= 1, `level ${level.level} has topics (curriculum seeds A1-C2)`);
    // 级别内 sortOrder 升序
    const sortOrders = await prisma.topic.findMany({
      where: { level: level.level },
      orderBy: { sortOrder: 'asc' },
      select: { id: true },
    });
    assert.deepEqual(
      level.topics.map((t) => t.topicId),
      sortOrders.map((t: { id: number }) => t.id),
    );
    for (const topic of level.topics) {
      assert.equal(topic.status, 'TODO');
      assert.equal(topic.masteryScore, 0);
      assert.equal(topic.lastStudied, null);
      assert.ok(topic.title.length > 0);
      // 大纲数据带多语标题（JSON 对象）
      assert.ok(topic.titleLocal === null || typeof topic.titleLocal === 'object');
    }
  }
});

test('有进度：status / masteryScore / lastStudied（ISO-8601 UTC）如实返回，summary 计数正确', async () => {
  const a1Topics = await prisma.topic.findMany({
    where: { level: 'A1' },
    orderBy: { sortOrder: 'asc' },
  });
  const a2Topics = await prisma.topic.findMany({
    where: { level: 'A2' },
    orderBy: { sortOrder: 'asc' },
  });
  assert.ok(a1Topics.length >= 2 && a2Topics.length >= 1);

  const lastStudied = new Date('2026-10-08T10:00:00.000Z');
  await prisma.userTopicProgress.create({
    data: { userId: studentA.id, topicId: a1Topics[0].id, status: 'COMPLETED', masteryScore: 0.85, lastStudied },
  });
  await prisma.userTopicProgress.create({
    data: { userId: studentA.id, topicId: a1Topics[1].id, status: 'IN_PROGRESS', masteryScore: 0.4, lastStudied },
  });
  await prisma.userTopicProgress.create({
    data: { userId: studentA.id, topicId: a2Topics[0].id, status: 'IN_PROGRESS', masteryScore: 0.2, lastStudied },
  });

  const { status, body } = await getTopics(tokenA);
  assert.equal(status, 200);
  assert.equal(body.summary.completed, 1);
  assert.equal(body.summary.inProgress, 2);

  const a1 = body.levels.find((l) => l.level === 'A1')!;
  const first = a1.topics.find((t) => t.topicId === a1Topics[0].id)!;
  assert.equal(first.status, 'COMPLETED');
  assert.equal(first.masteryScore, 0.85);
  assert.equal(first.lastStudied, '2026-10-08T10:00:00.000Z');

  const second = a1.topics.find((t) => t.topicId === a1Topics[1].id)!;
  assert.equal(second.status, 'IN_PROGRESS');
  assert.equal(second.masteryScore, 0.4);

  // 未推进的 Topic 仍为默认值
  const untouched = a1.topics.find((t) => t.topicId === a1Topics[2].id)!;
  assert.equal(untouched.status, 'TODO');
  assert.equal(untouched.masteryScore, 0);
  assert.equal(untouched.lastStudied, null);

  // 多语标题解析为对象（大纲数据带 zh-CN / en）
  assert.ok(first.titleLocal);
  assert.ok(typeof first.titleLocal!['zh-CN'] === 'string');
});

test('数据隔离：学生 B 看不到学生 A 的进度（全部 TODO）', async () => {
  const { status, body } = await getTopics(tokenB);
  assert.equal(status, 200);
  assert.equal(body.summary.completed, 0);
  assert.equal(body.summary.inProgress, 0);
  for (const level of body.levels) {
    for (const topic of level.topics) {
      assert.equal(topic.status, 'TODO');
      assert.equal(topic.masteryScore, 0);
    }
  }
});

test('RBAC：未登录 401（AUTH_INVALID_TOKEN）、管理端 Token 403（AUTH_FORBIDDEN）', async () => {
  const anon = await app.inject({ method: 'GET', url: '/api/v1/student/progress/topics' });
  assert.equal(anon.statusCode, 401);
  assert.equal(anon.json().error.code, 'AUTH_INVALID_TOKEN');

  const admin = await app.inject({
    method: 'GET',
    url: '/api/v1/student/progress/topics',
    headers: authHeaders(adminToken),
  });
  assert.equal(admin.statusCode, 403);
  assert.equal(admin.json().error.code, 'AUTH_FORBIDDEN');
});
