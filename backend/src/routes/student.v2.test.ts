/**
 * POLA-52 验收测试：Planner 多信号调度、catch-up 补课、ContentCache、Dashboard v2。
 *
 * 用测试学生账号对独立临时 SQLite 库验证（强制离线 LLM 回退，结果确定性可断言）：
 * 1. 同参数二次请求 daily-task 命中缓存（零真实 LLM 调用、LlmCallLog.cacheHit=true）；
 *    管理端热更新 Prompt 后 promptVersion+1，缓存失效重新生成。
 * 2. §5 加权调度：弱点匹配信号可改变线性选题顺序；积压 > 30 词时复习优先（题量加大）。
 * 3. §4.1 catch-up：3 天以上未学 → 只排复习不学新；连续完成 2 天后恢复。
 * 4. §9.3 Dashboard v2 四端点（streak / 趋势 / 弱点 / 复习预报）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-v2-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'v2-test.db')}`;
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
const { computeInterestMatch, computeWeaknessMatch } = require('../agents/planner');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { interleaveExercises } = require('../services/daily-task');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { Topic, User } from '@prisma/client';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const DAY_MS = 24 * 60 * 60 * 1000;

let app: FastifyInstance;
let studentToken = '';
let adminToken = '';
let student: User;

interface DailyTaskResponse {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  topicDescription: string | null;
  inputCard: { vocab: unknown[]; conjugation: unknown; goldenPhrase: string };
  srsReview: { vocabId: number; exerciseType: string }[];
  scenarioQuestion: string;
}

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
  studentToken = login.json().token as string;

  const adminLogin = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(adminLogin.statusCode, 200);
  adminToken = adminLogin.json().token as string;

  student = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.com' } });
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const studentHeaders = () => ({ authorization: `Bearer ${studentToken}` });
const adminHeaders = () => ({ authorization: `Bearer ${adminToken}` });

async function getDailyTask(): Promise<{ status: number; body: DailyTaskResponse }> {
  const res = await app.inject({ method: 'GET', url: '/api/v1/student/daily-task', headers: studentHeaders() });
  return { status: res.statusCode, body: res.json() as DailyTaskResponse };
}

// -------------------- 0. seed 数据（POLA-94）--------------------

test('seed 后 88 个 Topic 的 descriptionLocal 均非空', async () => {
  assert.equal(await prisma.topic.count(), 88, 'Topic 总数应为 88');
  assert.equal(
    await prisma.topic.count({ where: { descriptionLocal: null } }),
    0,
    '存在 descriptionLocal 为 NULL 的 Topic',
  );
  // 抽检：A1 第 1 课说明可按 locale 解析出 zh-CN / en 两种语言
  const a1s1 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 1 } });
  const desc = JSON.parse(a1s1.descriptionLocal!) as Record<string, string>;
  assert.ok(desc['zh-CN'].trim(), 'A1-1 descriptionLocal.zh-CN 为空');
  assert.ok(desc.en.trim(), 'A1-1 descriptionLocal.en 为空');
});

// -------------------- 1. ContentCache（§7） --------------------

test('daily-task 缓存：二次请求命中（cacheHit=true、零 LLM 调用），Prompt 热更新后失效', async () => {
  const first = await getDailyTask();
  assert.equal(first.status, 200);
  assert.equal(first.body.catchUpMode, false);
  // POLA-94：常态日响应携带按 locale 解析的 Topic 说明（学生 locale 默认 zh-CN）
  assert.ok(
    typeof first.body.topicDescription === 'string' && first.body.topicDescription.length > 0,
    'daily-task 响应应含非空 topicDescription',
  );

  // 首次：真实生成（离线回退），cacheHit=false
  const genLogs1 = await prisma.llmCallLog.findMany({
    where: { userId: student.id, agentKey: 'TUTOR', cacheHit: false },
  });
  assert.ok(genLogs1.length >= 1, 'first request generates TUTOR content');

  // 二次（同 topic/level/promptVersion/locale）：命中缓存，零 LLM 调用
  const second = await getDailyTask();
  assert.equal(second.status, 200);
  assert.equal(second.body.topicId, first.body.topicId);
  assert.equal(second.body.inputCard.goldenPhrase, first.body.inputCard.goldenPhrase);
  assert.equal(second.body.scenarioQuestion, first.body.scenarioQuestion);

  const hitLogs = await prisma.llmCallLog.findMany({
    where: { userId: student.id, agentKey: 'TUTOR', cacheHit: true },
  });
  assert.ok(hitLogs.length >= 1, 'second request logs a cacheHit entry');
  assert.ok(hitLogs.every((l: { errorMessage: string | null }) => (l.errorMessage ?? '').includes('CACHE_HIT')));

  // 命中后未产生新的真实生成日志
  const genLogs2 = await prisma.llmCallLog.count({
    where: { userId: student.id, agentKey: 'TUTOR', cacheHit: false },
  });
  assert.equal(genLogs2, genLogs1.length);

  // ContentCache 行存在且 hitCount 递增
  const cacheRows = await prisma.contentCache.findMany({ where: { contentType: 'INPUT_CARD' } });
  assert.ok(cacheRows.length >= 1);
  assert.ok(cacheRows.some((c: { hitCount: number }) => c.hitCount >= 1));

  // 管理端热更新 Prompt：promptVersion+1 → 旧缓存失效，重新生成
  const promptRes = await app.inject({
    method: 'PUT',
    url: '/api/v1/admin/agents/TUTOR',
    headers: adminHeaders(),
    payload: { systemPrompt: 'You are TUTOR v2. Respond ONLY with JSON.' },
  });
  assert.equal(promptRes.statusCode, 200);
  assert.equal(promptRes.json().promptVersion, 2);
  assert.equal(promptRes.json().cacheInvalidated, true);

  const third = await getDailyTask();
  assert.equal(third.status, 200);
  const genLogs3 = await prisma.llmCallLog.count({
    where: { userId: student.id, agentKey: 'TUTOR', cacheHit: false },
  });
  assert.ok(genLogs3 > genLogs2, 'prompt hot-update invalidates cache and regenerates');
});

// -------------------- 2. Planner 多信号调度（§5） --------------------

test('加权公式纯函数：weaknessMatch / interestMatch 信号计算', async () => {
  const topics = await prisma.topic.findMany({ where: { level: 'A1' }, orderBy: { sortOrder: 'asc' } });
  assert.ok(topics.length >= 2);
  // 课程大纲（POLA-54，数据源 xlsx）：Género y número del sustantivo（A1-004）
  // 只训练 GENDER_AGREEMENT；Pronombres personales y ser/estar（A1-003）训练
  // SER_ESTAR+PRONOUN+VERB_CONJ；Comida y compras（A1-021）标题命中兴趣 "comida"
  const byTitle = (title: string) => topics.find((t: Topic) => t.title === title);
  const genero = byTitle('Género y número del sustantivo');
  const pronombres = byTitle('Pronombres personales y ser/estar');
  const comida = byTitle('Comida y compras');
  assert.ok(genero && pronombres && comida, 'curriculum topics present');

  // weaknessMatch：学生 Top 弱点中被该 Topic 训练的比例
  assert.equal(computeWeaknessMatch(genero, ['GENDER_AGREEMENT']), 1); // genero 训练 GENDER_AGREEMENT
  assert.equal(computeWeaknessMatch(genero, ['WORD_ORDER']), 0);
  assert.equal(computeWeaknessMatch(pronombres, ['SER_ESTAR', 'VERB_CONJ']), 1); // pronombres 两个都训练
  assert.equal(computeWeaknessMatch(pronombres, ['VERB_CONJ', 'GENDER_AGREEMENT']), 0.5); // 命中 1/2
  assert.equal(computeWeaknessMatch(pronombres, []), 0);

  // interestMatch：interests 命中 Topic 标题/本地标题/语法点
  assert.equal(computeInterestMatch(comida, ['comida']), 1);
  assert.equal(computeInterestMatch(comida, ['商务']), 0);
  assert.equal(computeInterestMatch(comida, []), 0);
});

test('弱点匹配信号改变线性选题：GENDER_AGREEMENT 弱点 → 选中 Género y número del sustantivo 而非首个 Topic', async () => {
  // 前序用例已把 Topic 1（El alfabeto y la pronunciación）推进为 IN_PROGRESS 且其词条到期
  // （dueReviewPressure=1）。先把到期词压到远期，使各 Topic 信号对齐到"纯弱点匹配"对决。
  await prisma.userVocabulary.updateMany({
    where: { userId: student.id, nextReviewAt: { lte: new Date() } },
    data: { nextReviewAt: new Date(Date.now() + 10 * DAY_MS) },
  });

  // 学生 Top 弱点 = GENDER_AGREEMENT（首课不训练、A1-004 训练）；
  // 若按线性选题会选 sortOrder=1
  await prisma.userErrorTagStat.upsert({
    where: { userId_errorTagKey: { userId: student.id, errorTagKey: 'GENDER_AGREEMENT' } },
    update: { weaknessScore: 0.9, hitCount: 10, lastSeenAt: new Date() },
    create: { userId: student.id, errorTagKey: 'GENDER_AGREEMENT', weaknessScore: 0.9, hitCount: 10, lastSeenAt: new Date() },
  });

  const task = await getDailyTask();
  assert.equal(task.status, 200);
  const topic = await prisma.topic.findUniqueOrThrow({ where: { id: task.body.topicId } });
  assert.equal(topic.sortOrder, 4, 'weaknessMatch (w2=0.3) outweighs sequenceBonus gap and flips the pick');

  // 清理弱点，避免影响后续用例
  await prisma.userErrorTagStat.deleteMany({ where: { userId: student.id, errorTagKey: 'GENDER_AGREEMENT' } });
});

test('interleaveExercises：新词与到期旧词交替排布（§5 interleaving）', () => {
  const old1 = { vocabEntryId: 101 };
  const old2 = { vocabEntryId: 102 };
  const new1 = { vocabEntryId: 201 };
  const new2 = { vocabEntryId: 202 };
  const result = interleaveExercises([old1, old2, new1, new2], new Set([201, 202]));
  assert.deepEqual(result.map((r: { vocabEntryId: number }) => r.vocabEntryId), [101, 201, 102, 202]);
  // 全旧 / 全新时保持原序
  assert.deepEqual(
    interleaveExercises([old1, old2], new Set([201])).map((r: { vocabEntryId: number }) => r.vocabEntryId),
    [101, 102],
  );
});

test('到期积压 > 30 词：复习优先，当日题量加大（§5 全局规则）', async () => {
  // 造 35 个到期词（补充测试词条，挂到 Topic 1）
  const topic1 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 1 } });
  const now = new Date();
  for (let i = 0; i < 35; i++) {
    const entry = await prisma.vocabEntry.upsert({
      where: { word: `backlog-test-${i}` },
      update: {},
      create: {
        word: `backlog-test-${i}`,
        wordType: 'NOUN',
        translationZh: `积压测试词 ${i}`,
        translationEn: `backlog test word ${i}`,
        isActive: true,
      },
    });
    await prisma.userVocabulary.upsert({
      where: { userId_vocabEntryId: { userId: student.id, vocabEntryId: entry.id } },
      update: { nextReviewAt: now },
      create: { userId: student.id, vocabEntryId: entry.id, topicId: topic1.id, nextReviewAt: now },
    });
  }

  const task = await getDailyTask();
  assert.equal(task.status, 200);
  assert.equal(task.body.catchUpMode, false);
  assert.equal(task.body.srsReview.length, 4, 'backlog > 30 → review-priority day with 4 exercises (常态 2)');
});

// -------------------- 3. catch-up 补课（§4.1） --------------------

test('超过 3 天未学：进入 catch-up，daily-task 只含复习、不学新 Topic', async () => {
  // 最近一次学习在 5 天前（DailyLog + lastStudyAt 同步）
  const fiveDaysAgo = new Date(Date.now() - 5 * DAY_MS);
  const topic1 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 1 } });
  await prisma.dailyLog.create({
    data: { userId: student.id, topicId: topic1.id, date: fiveDaysAgo, durationSec: 600, score: 80 },
  });
  await prisma.user.update({ where: { id: student.id }, data: { lastStudyAt: fiveDaysAgo } });

  const task = await getDailyTask();
  assert.equal(task.status, 200);
  assert.equal(task.body.catchUpMode, true, 'absent > 3 days → catch-up mode');
  // POLA-94：catch-up 日同样有 Topic，说明照常透出
  assert.ok(
    typeof task.body.topicDescription === 'string' && task.body.topicDescription.length > 0,
    'catch-up 日 daily-task 响应应含非空 topicDescription',
  );
  assert.deepEqual(task.body.inputCard.vocab, [], 'catch-up teaches no new topic vocab');
  assert.equal(task.body.scenarioQuestion, '');
  assert.ok(task.body.srsReview.length >= 1, 'catch-up schedules due reviews only');
  assert.ok(task.body.srsReview.length <= 5, 'review volume trimmed by daily goal (15min → ≤5)');

  // SESSION_START 事件携带 catchUpMode 标记（连续补课天数判定依据）
  const startEvent = await prisma.learningEvent.findFirstOrThrow({
    where: { userId: student.id, type: 'SESSION_START' },
    orderBy: { id: 'desc' },
  });
  assert.equal(JSON.parse(startEvent.payload).catchUpMode, true);

  // catch-up 日提交：无情景作答也可提交（得分由微练正误推导）
  const review = task.body.srsReview[0];
  const submit = await app.inject({
    method: 'POST',
    url: '/api/v1/student/submit-practice',
    headers: studentHeaders(),
    payload: {
      topicId: task.body.topicId,
      durationSec: 300,
      srsAnswers: [
        { vocabId: review.vocabId, exerciseType: review.exerciseType, userAnswer: 'x', selfGrade: 'AGAIN' },
      ],
      scenarioAnswer: '',
    },
  });
  assert.equal(submit.statusCode, 200);
  const result = submit.json();
  assert.ok(result.score >= 1 && result.score <= 100);
  assert.deepEqual(result.corrections, []);
});

test('连续完成 2 天 catch-up 后恢复正常调度（§4.1）', async () => {
  // 上一用例已完成第 1 个 catch-up 日（今天有 catchUpMode SESSION_START + DailyLog）。
  // 今天再次请求：连续 catch-up = 1 < 2，且最近学习日是今天 → 仍处补课模式
  const task1 = await getDailyTask();
  assert.equal(task1.body.catchUpMode, true, 'after 1 completed catch-up day, still catch-up');

  // 模拟第 2 个补课日（明天）：尚未学习 → 连续 catch-up 仍为 1 → 继续补课
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { resolveCatchUpMode } = require('../agents/planner');
  const topic1 = await prisma.topic.findFirstOrThrow({ where: { level: 'A1', sortOrder: 1 } });
  const tomorrow = new Date(Date.now() + 1 * DAY_MS);
  const freshStudent = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
  assert.equal(await resolveCatchUpMode(freshStudent, tomorrow, 10), true);

  // 第 2 个补课日完成（明天留下 catchUpMode 学习记录）→ 后天恢复正常调度
  await prisma.dailyLog.create({
    data: { userId: student.id, topicId: topic1.id, date: tomorrow, durationSec: 300, score: 70 },
  });
  await prisma.learningEvent.create({
    data: {
      userId: student.id,
      type: 'SESSION_START',
      payload: JSON.stringify({ topicId: topic1.id, catchUpMode: true }),
      createdAt: tomorrow,
    },
  });
  const dayAfter = new Date(Date.now() + 2 * DAY_MS);
  assert.equal(
    await resolveCatchUpMode(freshStudent, dayAfter, 10),
    false,
    '2 consecutive catch-up days completed → normal scheduling',
  );
  // 恢复后的常规任务含新 Topic 内容（inputCard.vocab 非空）已由缓存/调度用例覆盖
});

// -------------------- 4. Dashboard v2（§6.3 / §9.3） --------------------

test('GET /student/dashboard：streak / 四维掌握度 / Top 弱点 / 里程碑', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/v1/student/dashboard', headers: studentHeaders() });
  assert.equal(res.statusCode, 200);
  const body = res.json();

  assert.equal(body.currentLevel, 'A1');
  assert.ok(body.totalTopics >= 2);
  assert.ok(body.vocabCount > 0);
  assert.ok(body.dueReviewCount > 0);
  assert.ok(body.streakDays >= 1, 'studied today → streak counts');
  assert.deepEqual(
    body.skillMastery.map((s: { skill: string }) => s.skill).sort(),
    ['GRAMMAR', 'LISTENING', 'OUTPUT', 'VOCAB'],
  );
  for (const s of body.skillMastery) {
    assert.ok(s.score >= 0 && s.score <= 1);
  }
  assert.ok(Array.isArray(body.topWeakTags) && body.topWeakTags.length <= 3);
  assert.equal(body.nextMilestone.nextLevel, 'A2');
  assert.ok(body.nextMilestone.topicsRemaining >= 0);
});

test('GET /student/progress/trend：近 14 天日趋势（timezone 日界分桶）', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/v1/student/progress/trend', headers: studentHeaders() });
  assert.equal(res.statusCode, 200);
  const { series } = res.json();
  assert.equal(series.length, 14);
  for (const point of series) {
    assert.ok(point.date.endsWith('Z'));
    assert.equal(typeof point.studied, 'boolean');
    assert.equal(typeof point.reviewCount, 'number');
    assert.equal(typeof point.durationSec, 'number');
    assert.ok(point.score === null || (point.score >= 1 && point.score <= 100));
  }
  // 今天有学习记录（前序用例提交过练习）
  assert.equal(series[13].studied, true);
  assert.ok(series[13].reviewCount >= 1);

  // ?from/&to 自定义范围
  const from = new Date(Date.now() - 6 * DAY_MS).toISOString();
  const to = new Date().toISOString();
  const ranged = await app.inject({
    method: 'GET',
    url: `/api/v1/student/progress/trend?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    headers: studentHeaders(),
  });
  assert.equal(ranged.statusCode, 200);
  assert.equal(ranged.json().series.length, 7);

  // 非法参数 → VALIDATION_INVALID_PARAM
  const bad = await app.inject({
    method: 'GET',
    url: '/api/v1/student/progress/trend?from=not-a-date',
    headers: studentHeaders(),
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');
});

test('GET /student/progress/weak-points：弱点画像 + suggestedTopics', async () => {
  // 造弱点画像（本文件未走情景批改路径，直接落 UserErrorTagStat）
  const now = new Date();
  for (const [key, score] of [['VERB_CONJ', 0.8], ['GENDER_AGREEMENT', 0.6]] as const) {
    await prisma.userErrorTagStat.upsert({
      where: { userId_errorTagKey: { userId: student.id, errorTagKey: key } },
      update: { weaknessScore: score, hitCount: 5, lastSeenAt: now },
      create: { userId: student.id, errorTagKey: key, weaknessScore: score, hitCount: 5, lastSeenAt: now },
    });
  }

  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/progress/weak-points',
    headers: studentHeaders(),
  });
  assert.equal(res.statusCode, 200);
  const { weakTags } = res.json();
  assert.ok(weakTags.length >= 2, 'weakness stats present');
  assert.equal(weakTags[0].key, 'VERB_CONJ', 'ordered by weaknessScore desc');
  for (const tag of weakTags) {
    assert.ok(tag.weaknessScore >= 0 && tag.weaknessScore <= 1);
    assert.ok(tag.hitCount >= 1);
    assert.ok(Array.isArray(tag.suggestedTopics));
    for (const topic of tag.suggestedTopics) {
      assert.ok(topic.topicId > 0);
      assert.ok(topic.title.length > 0);
    }
  }
  // GENDER_AGREEMENT 由 Género y número del sustantivo（A1-004）等课训练 → 建议命中训练该标签的 Topic
  const genderTag = weakTags.find((t: { key: string }) => t.key === 'GENDER_AGREEMENT');
  assert.ok(genderTag);
  assert.ok(genderTag.suggestedTopics.some((t: { title: string }) => t.title === 'Género y número del sustantivo'));
});

test('GET /student/review-forecast：未来 7 天按日分桶到期词量', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/student/review-forecast?days=7',
    headers: studentHeaders(),
  });
  assert.equal(res.statusCode, 200);
  const { forecast } = res.json();
  assert.equal(forecast.length, 7);
  for (const day of forecast) {
    assert.ok(day.date.endsWith('Z'));
    assert.equal(typeof day.dueCount, 'number');
  }
  // 前序用例造了大量到期词 → 首日（含已到期）非零
  assert.ok(forecast[0].dueCount > 0);

  // 默认 7 天；参数越界 → 400
  const bad = await app.inject({
    method: 'GET',
    url: '/api/v1/student/review-forecast?days=0',
    headers: studentHeaders(),
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');
});
