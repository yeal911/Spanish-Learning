/**
 * POLA-53 验收测试：P2 增强项（§6.4 / §8 / §9.4 / §12.2 / §4 阶段 2）。
 *
 * - 管理端学习分析：GET /admin/analytics/overview（级别分布 / 日活跃 / 得分趋势）
 *   + at-risk 三规则测试数据复现（疏离 / 下滑 / 积压）与学生列表 ?risk= 打标
 * - 定时任务：GET /admin/jobs（UTC cron 表达式）+ POST /admin/jobs/:jobKey/run
 *   手动触发（at-risk 物化、掌握度汇总与弱点衰减）
 * - 错误标签维护：GET/PUT /admin/error-tags（启用/停用、多语标签名）
 * - 成本报表：GET /admin/llm/cost-report（Token 支出 / 缓存节省 / 报错率告警）
 * - 练习多样化：四题型出题（轮换 + LISTENING 选项）、作答与评分，
 *   变位填空全程零 LLM 调用（EXAMINER 不产生 LlmCallLog）
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-pola53-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'pola53-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';
process.env.CRON_ENABLED = 'false';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll } = require('../../prisma/seed');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { pickDueExercises } = require('../agents/examiner');

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import type { InjectOptions } from 'light-my-request';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const DAY_MS = 24 * 60 * 60 * 1000;

let app: FastifyInstance;
let adminToken = '';
let studentToken = '';
/** seed 预置学生（student@example.com）的 userId */
let studentId = 0;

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
  studentId = studentLogin.json().user.id as number;
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

const adminHeaders = () => ({ authorization: `Bearer ${adminToken}` });
const studentHeaders = () => ({ authorization: `Bearer ${studentToken}` });

async function inject(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: Record<string, unknown>,
  headers = adminHeaders(),
) {
  const options: InjectOptions =
    payload !== undefined ? { method, url, headers, payload } : { method, url, headers };
  return app.inject(options);
}

async function createStudent(email: string, extra: Record<string, unknown> = {}): Promise<number> {
  const user = await prisma.user.create({
    data: {
      email,
      username: email.split('@')[0],
      passwordHash: 'test-hash',
      ...extra,
    },
  });
  return user.id;
}

// -------------------- RBAC --------------------

test('RBAC：学生 Token 访问 P2 新管理端接口 → AUTH_FORBIDDEN（403）', async () => {
  for (const url of [
    '/api/v1/admin/analytics/overview',
    '/api/v1/admin/error-tags',
    '/api/v1/admin/jobs',
    '/api/v1/admin/llm/cost-report',
  ]) {
    const res = await inject('GET', url, undefined, studentHeaders());
    assert.equal(res.statusCode, 403, url);
    assert.equal(res.json().error.code, 'AUTH_FORBIDDEN', url);
  }
  const run = await inject('POST', '/api/v1/admin/jobs/at-risk-scan/run', {}, studentHeaders());
  assert.equal(run.statusCode, 403);
});

// -------------------- 学习分析 + at-risk 三规则复现（§6.4） --------------------

test('analytics/overview：三规则测试数据复现 + 群体指标 + 学生列表打标', async () => {
  const now = new Date();
  const topic = await prisma.topic.findFirstOrThrow();

  // 规则 1 疏离：lastStudyAt 距今 ≥ 5 天
  const disengagedId = await createStudent('disengaged@example.com', {
    lastStudyAt: new Date(now.getTime() - 6 * DAY_MS),
  });

  // 规则 2 下滑：近 3 次 DailyLog 得分连续下降（新 → 旧递减）
  const slidingId = await createStudent('sliding@example.com');
  for (const [i, score] of [80, 70, 60].entries()) {
    await prisma.dailyLog.create({
      data: {
        userId: slidingId,
        topicId: topic.id,
        date: new Date(now.getTime() - (3 - i) * DAY_MS),
        score,
      },
    });
  }

  // 规则 3 积压：到期未复习词 > 30
  const backlogId = await createStudent('backlog@example.com');
  for (let i = 0; i < 31; i++) {
    const entry = await prisma.vocabEntry.create({
      data: {
        word: `backlog-word-${i}`,
        wordType: 'NOUN',
        translationZh: `积压词${i}`,
        translationEn: `backlog word ${i}`,
      },
    });
    await prisma.userVocabulary.create({
      data: {
        userId: backlogId,
        vocabEntryId: entry.id,
        nextReviewAt: new Date(now.getTime() - 3600 * 1000),
      },
    });
  }

  const res = await inject('GET', '/api/v1/admin/analytics/overview');
  assert.equal(res.statusCode, 200);
  const overview = res.json();

  // 群体指标结构：级别分布 / 近 14 天日活跃与得分趋势
  assert.equal(overview.levelDistribution.length, 6);
  assert.equal(
    overview.levelDistribution.reduce((s: number, l: { count: number }) => s + l.count, 0),
    overview.totalStudents,
  );
  assert.equal(overview.dailyActivity.length, 14);
  assert.equal(overview.scoreTrend.length, 14);
  // 下滑学生的三次得分落入得分趋势窗口（UTC 日界分桶）
  const scored = overview.scoreTrend.filter((p: { avgScore: number | null }) => p.avgScore !== null);
  assert.ok(scored.length >= 3);

  // at-risk 三规则均复现：计数与打标
  assert.equal(overview.atRisk.counts.DISENGAGED, 1);
  assert.equal(overview.atRisk.counts.SLIDING_SCORE, 1);
  assert.equal(overview.atRisk.counts.REVIEW_BACKLOG, 1);
  const flaggedIds = overview.atRisk.students.map((s: { id: number }) => s.id);
  assert.ok(flaggedIds.includes(disengagedId));
  assert.ok(flaggedIds.includes(slidingId));
  assert.ok(flaggedIds.includes(backlogId));
  const sliding = overview.atRisk.students.find((s: { id: number }) => s.id === slidingId);
  assert.deepEqual(sliding.riskFlags, ['SLIDING_SCORE']);

  // 学生列表 ?risk= 过滤打标（§9.4）
  const filtered = await inject('GET', '/api/v1/admin/students?risk=REVIEW_BACKLOG');
  assert.equal(filtered.statusCode, 200);
  const filteredIds = filtered.json().items.map((s: { id: number }) => s.id);
  assert.ok(filteredIds.includes(backlogId));
  assert.ok(!filteredIds.includes(disengagedId));
});

// -------------------- 定时任务（§12.2：UTC 触发 + 手动触发验证） --------------------

test('jobs：GET /admin/jobs 列出 UTC cron 计划（06:00 at-risk / 06:30 掌握度汇总）', async () => {
  const res = await inject('GET', '/api/v1/admin/jobs');
  assert.equal(res.statusCode, 200);
  const jobs = res.json().jobs;
  assert.equal(jobs.length, 2);

  const atRisk = jobs.find((j: { jobKey: string }) => j.jobKey === 'at-risk-scan');
  assert.equal(atRisk.schedule, '0 6 * * *');
  assert.equal(atRisk.timezone, 'UTC');

  const mastery = jobs.find((j: { jobKey: string }) => j.jobKey === 'mastery-summary');
  assert.equal(mastery.schedule, '30 6 * * *');
  assert.equal(mastery.timezone, 'UTC');
});

test('jobs：手动触发 at-risk 扫描 → riskFlags 物化到 User + lastRun 记录', async () => {
  const res = await inject('POST', '/api/v1/admin/jobs/at-risk-scan/run', {});
  assert.equal(res.statusCode, 200);
  const result = res.json();
  assert.equal(result.jobKey, 'at-risk-scan');
  // seed 学生 + 测试数据学生均为 ACTIVE
  assert.equal(result.summary.scanned >= 4, true);
  assert.equal(result.summary.DISENGAGED, 1);
  assert.equal(result.summary.REVIEW_BACKLOG, 1);

  // 物化结果：疏离学生 riskFlags 落库，riskScannedAt 写入
  const disengaged = await prisma.user.findUniqueOrThrow({
    where: { email: 'disengaged@example.com' },
  });
  assert.deepEqual(JSON.parse(disengaged.riskFlags), ['DISENGAGED']);
  assert.ok(disengaged.riskScannedAt !== null);

  // GET /admin/jobs 展示最近一次执行摘要
  const status = await inject('GET', '/api/v1/admin/jobs');
  const atRisk = status.json().jobs.find((j: { jobKey: string }) => j.jobKey === 'at-risk-scan');
  assert.ok(atRisk.lastRun !== null);
  assert.equal(atRisk.lastRun.summary.scanned, result.summary.scanned);
});

test('jobs：手动触发掌握度汇总 → UserSkillMastery 重算 + weaknessScore 时间衰减', async () => {
  // 40 天前命中的弱点（score 1.0）→ 衰减权重 0.3 → 0.3
  const now = new Date();
  await prisma.userErrorTagStat.create({
    data: {
      userId: studentId,
      errorTagKey: 'VERB_CONJ',
      hitCount: 5,
      weaknessScore: 1.0,
      lastSeenAt: new Date(now.getTime() - 40 * DAY_MS),
    },
  });

  const res = await inject('POST', '/api/v1/admin/jobs/mastery-summary/run', {});
  assert.equal(res.statusCode, 200);
  const result = res.json();
  assert.equal(result.jobKey, 'mastery-summary');
  assert.ok(result.summary.users >= 4);
  assert.ok(result.summary.skillMasteryUpdated >= 4);

  // 弱点分衰减：1.0 × 0.3 = 0.3
  const stat = await prisma.userErrorTagStat.findUniqueOrThrow({
    where: { userId_errorTagKey: { userId: studentId, errorTagKey: 'VERB_CONJ' } },
  });
  assert.ok(Math.abs(stat.weaknessScore - 0.3) < 1e-6);

  // 四维掌握度全部重算落库
  const mastery = await prisma.userSkillMastery.findMany({ where: { userId: studentId } });
  assert.deepEqual(
    mastery.map((m: { skill: string }) => m.skill).sort(),
    ['GRAMMAR', 'LISTENING', 'OUTPUT', 'VOCAB'],
  );
});

test('jobs：非法 jobKey → VALIDATION_INVALID_PARAM（400）', async () => {
  const res = await inject('POST', '/api/v1/admin/jobs/unknown-job/run', {});
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'VALIDATION_INVALID_PARAM');
});

// -------------------- 错误标签维护（§9.4 / §8） --------------------

test('error-tags：列表 / 多语标签名更新 / 启用停用', async () => {
  const list = await inject('GET', '/api/v1/admin/error-tags');
  assert.equal(list.statusCode, 200);
  const tags = list.json().tags;
  assert.ok(tags.length >= 10); // §6.1 预置十项
  assert.ok(tags.every((t: { isActive: boolean }) => t.isActive === true));

  // 更新多语标签名 + 停用
  const updated = await inject('PUT', '/api/v1/admin/error-tags/GENDER_AGREEMENT', {
    labelLocal: { 'zh-CN': '阴阳性/单复数配合（修订）', en: 'Gender/number agreement (rev)' },
    isActive: false,
  });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().isActive, false);
  assert.equal(updated.json().labelLocal['zh-CN'], '阴阳性/单复数配合（修订）');

  // 回读确认
  const reread = await inject('GET', '/api/v1/admin/error-tags');
  const tag = reread.json().tags.find((t: { key: string }) => t.key === 'GENDER_AGREEMENT');
  assert.equal(tag.isActive, false);

  // 恢复启用（不影响后续用例）
  const restored = await inject('PUT', '/api/v1/admin/error-tags/GENDER_AGREEMENT', {
    isActive: true,
  });
  assert.equal(restored.json().isActive, true);

  // 不存在的 key
  const missing = await inject('PUT', '/api/v1/admin/error-tags/NOT_A_TAG', { isActive: true });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.json().error.code, 'VALIDATION_INVALID_PARAM');
});

// -------------------- 成本报表（§7 cacheHit 口径 / §8 成本监控） --------------------

test('llm/cost-report：Token 支出、缓存节省估算与报错率告警', async () => {
  const now = new Date();
  // 10 次真实调用（2 失败）+ 5 次缓存命中
  for (let i = 0; i < 10; i++) {
    const failed = i < 2;
    await prisma.llmCallLog.create({
      data: {
        agentKey: 'TUTOR',
        userId: studentId,
        cacheHit: false,
        promptTokens: 100,
        completionTokens: 50,
        latencyMs: 800,
        requestPrompt: 'p',
        responseBody: failed ? '' : 'ok',
        status: failed ? 'ERROR' : 'SUCCESS',
        errorMessage: failed ? 'boom' : null,
        createdAt: now,
      },
    });
  }
  for (let i = 0; i < 5; i++) {
    await prisma.llmCallLog.create({
      data: {
        agentKey: 'TUTOR',
        userId: studentId,
        cacheHit: true,
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 0,
        requestPrompt: 'cacheKey=1:A1:INPUT_CARD:1:zh-CN',
        responseBody: '',
        status: 'SUCCESS',
        createdAt: now,
      },
    });
  }

  const res = await inject('GET', '/api/v1/admin/llm/cost-report');
  assert.equal(res.statusCode, 200);
  const report = res.json();
  assert.equal(report.days, 30);

  const totals = report.totals;
  assert.equal(totals.calls, 15);
  assert.equal(totals.realCalls, 10);
  assert.equal(totals.cacheHits, 5);
  assert.ok(Math.abs(totals.cacheHitRate - 1 / 3) < 1e-9);
  assert.equal(totals.promptTokens, 1000);
  assert.equal(totals.completionTokens, 500);
  assert.equal(totals.totalTokens, 1500);
  assert.equal(totals.errors, 2);
  assert.ok(Math.abs(totals.errorRate - 0.2) < 1e-9);
  // 10 次真实调用（≥10 样本）失败率 20% > 5% → 告警
  assert.equal(totals.errorRateAlert, true);
  // 缓存节省估算：8 次成功真实调用平均 150 Token × 5 次命中 = 750
  assert.equal(totals.estimatedSavedTokens, 750);

  // 按 Agent 与按日分解
  assert.equal(report.byAgent[0].agentKey, 'TUTOR');
  assert.equal(report.byAgent[0].realCalls, 10);
  assert.equal(report.byAgent[0].cacheHits, 5);
  assert.ok(report.daily.length >= 1);

  // days 参数校验
  const bad = await inject('GET', '/api/v1/admin/llm/cost-report?days=0');
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.code, 'VALIDATION_INVALID_PARAM');
});

// -------------------- 练习多样化（§4 阶段 2 四题型） --------------------

test('四题型出题：题型轮换 + LISTENING 选义选项 + 变位填空零 LLM 调用', async () => {
  const now = new Date();
  const ser = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'ser' } });
  const carta = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'el menú' } });
  const serUv = await prisma.userVocabulary.create({
    data: { userId: studentId, vocabEntryId: ser.id, nextReviewAt: now },
  });
  const cartaUv = await prisma.userVocabulary.create({
    data: { userId: studentId, vocabEntryId: carta.id, nextReviewAt: now },
  });

  const llmCallsBefore = await prisma.llmCallLog.count();

  // 首轮（无复习历史）：动词 → CLOZE（变位填空），名词 → TRANSLATION
  const first = await pickDueExercises(studentId, 'A1', 'zh-CN', 10, now);
  assert.equal(first.length, 2);
  const serEx = first.find((e: { vocabEntryId: number }) => e.vocabEntryId === ser.id);
  const cartaEx = first.find((e: { vocabEntryId: number }) => e.vocabEntryId === carta.id);
  assert.equal(serEx.exerciseType, 'CLOZE');
  assert.equal(serEx.expectedAnswer, 'es'); // ser PRESENTE él
  assert.equal(cartaEx.exerciseType, 'TRANSLATION');

  // EXAMINER 全程零 LLM 调用（§3.1：变位与释义是确定性数据）
  assert.equal(await prisma.llmCallLog.count(), llmCallsBefore);

  // 写入复习历史 → 题型轮换（动词 → TRANSLATION，名词 → LISTENING）
  await prisma.vocabReviewLog.create({
    data: { userId: studentId, vocabId: serUv.id, grade: 'GOOD', intervalBefore: 1, intervalAfter: 2, exerciseType: 'CLOZE' },
  });
  await prisma.vocabReviewLog.create({
    data: { userId: studentId, vocabId: cartaUv.id, grade: 'GOOD', intervalBefore: 1, intervalAfter: 2, exerciseType: 'TRANSLATION' },
  });
  // 重置到期以再次检索
  await prisma.userVocabulary.updateMany({
    where: { userId: studentId },
    data: { nextReviewAt: now },
  });

  const second = await pickDueExercises(studentId, 'A1', 'zh-CN', 10, now);
  const serEx2 = second.find((e: { vocabEntryId: number }) => e.vocabEntryId === ser.id);
  const cartaEx2 = second.find((e: { vocabEntryId: number }) => e.vocabEntryId === carta.id);
  assert.equal(serEx2.exerciseType, 'TRANSLATION');
  assert.equal(cartaEx2.exerciseType, 'LISTENING');

  // LISTENING：确定性选义选项（正确释义 + 干扰项），expectedAnswer 为中文释义
  assert.equal(cartaEx2.expectedAnswer, '菜单');
  assert.ok(cartaEx2.options.includes('菜单'));
  assert.ok(cartaEx2.options.length >= 2);
  assert.ok(!cartaEx2.prompt.includes('menú')); // 题干不泄露原词

  // 依旧零 LLM 调用
  assert.equal(await prisma.llmCallLog.count(), llmCallsBefore);
});

test('四题型作答与评分：submit-practice 按题型判分（含 SENTENCE 造句）', async () => {
  const ser = await prisma.vocabEntry.findUniqueOrThrow({ where: { word: 'ser' } });
  const serUv = await prisma.userVocabulary.findUniqueOrThrow({
    where: { userId_vocabEntryId: { userId: studentId, vocabEntryId: ser.id } },
  });
  const topic = await prisma.topic.findFirstOrThrow();

  const res = await inject(
    'POST',
    '/api/v1/student/submit-practice',
    {
      topicId: topic.id,
      durationSec: 300,
      srsAnswers: [
        { vocabId: serUv.id, exerciseType: 'CLOZE', userAnswer: 'es', selfGrade: 'GOOD' },
        { vocabId: serUv.id, exerciseType: 'TRANSLATION', userAnswer: 'ser', selfGrade: 'GOOD' },
        { vocabId: serUv.id, exerciseType: 'LISTENING', userAnswer: '是（本质、身份、属性）', selfGrade: 'GOOD' },
        { vocabId: serUv.id, exerciseType: 'SENTENCE', userAnswer: 'La paella es típica de Valencia.', selfGrade: 'GOOD' },
        // 造句未用该词 → 答错 → 强制 AGAIN
        { vocabId: serUv.id, exerciseType: 'SENTENCE', userAnswer: 'Como una paella.', selfGrade: 'GOOD' },
      ],
      scenarioAnswer: '', // 只复习日：跳过 SUMMARIZER，聚焦四题型判分
    },
    studentHeaders(),
  );
  assert.equal(res.statusCode, 200);
  const body = res.json();

  assert.equal(body.srsUpdates.length, 5);
  assert.deepEqual(
    body.srsUpdates.map((u: { grade: string }) => u.grade),
    ['GOOD', 'GOOD', 'GOOD', 'GOOD', 'AGAIN'],
  );

  // 复习日志记录题型（LISTENING 听力数据进入掌握度计算口径）
  const types = (
    await prisma.vocabReviewLog.findMany({
      where: { userId: studentId, vocabId: serUv.id },
      orderBy: { id: 'desc' },
      take: 5,
    })
  ).map((l: { exerciseType: string | null }) => l.exerciseType);
  assert.deepEqual([...types].sort(), ['CLOZE', 'LISTENING', 'SENTENCE', 'SENTENCE', 'TRANSLATION'].sort());
});

test('daily-task：srsReview 题型在四题型集合内且视图不含答案', async () => {
  const res = await inject('GET', '/api/v1/student/daily-task', undefined, studentHeaders());
  assert.equal(res.statusCode, 200);
  const task = res.json();
  const VALID_TYPES = ['CLOZE', 'TRANSLATION', 'LISTENING', 'SENTENCE'];
  for (const ex of task.srsReview) {
    assert.ok(VALID_TYPES.includes(ex.exerciseType));
    assert.equal('expectedAnswer' in ex, false); // 答案不下发
    if (ex.exerciseType === 'LISTENING') {
      assert.ok(Array.isArray(ex.options) && ex.options.length >= 2);
    }
  }
});
