/**
 * POLA-119 回归测试：学习地图进度百分比恒为 0% 的断链排查。
 *
 * 端到端走真实链路（不直接造 UserTopicProgress 行）：
 *   学生完成若干次练习（POST /student/submit-practice，全对 + 自评 GOOD）
 *   → GET /student/progress/topics 必须返回非零 masteryScore / 正确的 status 与 summary 计数。
 *
 * 覆盖三环：
 * 1. 写入（submit-practice upsert UserTopicProgress）；
 * 2. 聚合（getTopicProgressMap 按 status 统计 completed / inProgress / total）；
 * 3. 展示口径（级别内 completed/total 与 summary 一致，前端百分比即由此而来）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-topics-write-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'topics-write-test.db')}`;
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
import type { User } from '@prisma/client';

const BACKEND_ROOT = path.resolve(__dirname, '../..');

interface TopicsResponse {
  currentLevel: string;
  summary: { completed: number; inProgress: number; total: number };
  levels: {
    level: string;
    topics: { topicId: number; status: string; masteryScore: number; lastStudied: string | null }[];
  }[];
}

let app: FastifyInstance;
let token = '';
let student: User;

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();

  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/student-login',
    payload: { identifier: 'student@example.com', password: 'student123' },
  });
  assert.equal(login.statusCode, 200);
  token = login.json().token as string;
  student = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const authHeaders = () => ({ authorization: `Bearer ${token}` });

async function getTopics(): Promise<TopicsResponse> {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/progress/topics',
    headers: authHeaders(),
  });
  assert.equal(res.statusCode, 200);
  return res.json() as TopicsResponse;
}

test('完成练习后学习地图进度非零：写入 → 聚合 → 展示口径全链路', async () => {
  const task = await app.inject({
    method: 'GET',
    url: '/api/v1/student/daily-task',
    headers: authHeaders(),
  });
  assert.equal(task.statusCode, 200);
  const { topicId, srsReview } = task.json() as {
    topicId: number;
    srsReview: { vocabId: number; exerciseType: 'CLOZE' | 'TRANSLATION' | 'LISTENING' | 'SENTENCE' }[];
  };
  assert.ok(srsReview.length >= 1, 'daily-task 应排出至少 1 道微练（新词 nextReviewAt=now）');

  // 构造全对作答：与提交侧同一 buildExercise 口径推导 expectedAnswer
  const answers = await Promise.all(
    srsReview.map(async (r) => {
      const uv = await prisma.userVocabulary.findFirstOrThrow({
        where: { id: r.vocabId, userId: student.id },
        include: { vocabEntry: true },
      });
      const exercise = buildExercise(uv, uv.vocabEntry, r.exerciseType, student.currentLevel, student.locale);
      return { vocabId: r.vocabId, exerciseType: r.exerciseType, userAnswer: exercise.expectedAnswer, selfGrade: 'GOOD' };
    }),
  );

  // 提交 3 次（历史分与当次各半）：0.5 → 0.75 → 0.875 ≥ 0.8 → COMPLETED
  for (let i = 0; i < 3; i++) {
    const submit = await app.inject({
      method: 'POST',
      url: '/api/v1/student/submit-practice',
      headers: authHeaders(),
      payload: { topicId, durationSec: 300, srsAnswers: answers, scenarioAnswer: '' },
    });
    assert.equal(submit.statusCode, 200, `第 ${i + 1} 次提交应成功`);
    const body = submit.json() as { newMasteryScore: number };
    assert.ok(body.newMasteryScore > 0, `第 ${i + 1} 次提交后掌握度应 > 0，实际 ${body.newMasteryScore}`);
  }

  // 聚合侧：summary 计数与该 Topic 的状态 / 掌握度如实透出
  const body = await getTopics();
  assert.equal(body.summary.total, await prisma.topic.count());
  assert.ok(body.summary.completed >= 1, `completed 应 ≥ 1，实际 ${body.summary.completed}`);
  assert.equal(body.summary.inProgress, 0, '该学生只推进过一个 Topic，且已达 COMPLETED');

  const topic = body.levels.flatMap((l) => l.topics).find((t) => t.topicId === topicId)!;
  assert.equal(topic.status, 'COMPLETED');
  assert.ok(topic.masteryScore >= 0.8, `masteryScore 应 ≥ 0.8，实际 ${topic.masteryScore}`);
  assert.ok(topic.lastStudied !== null, 'lastStudied 应非空');

  // 展示口径：级别内 completed/total（前端百分比分子分母）与全局 summary 一致
  const level = body.levels.find((l) => l.topics.some((t) => t.topicId === topicId))!;
  const levelCompleted = level.topics.filter((t) => t.status === 'COMPLETED').length;
  assert.equal(levelCompleted, body.summary.completed);
  assert.ok(level.topics.length > 0);
  assert.ok(levelCompleted / level.topics.length > 0, '级别进度百分比应 > 0');
});
