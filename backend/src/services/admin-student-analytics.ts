/**
 * 管理端单学生学习情况分析（POLA-116-4，GET /api/v1/admin/students/:id/analytics）。
 *
 * 只分析选定的某一个学生：概览统计 / 近 30 天每日趋势 / Topic 进度 /
 * 薄弱项 / 最近练习。聚合口径：
 * - "练习" = ArticlePractice（recentPractices 的 articleTitle 同源）；
 *   completedPractices = 批改完成（status=GRADED）的练习。
 * - streak / 每日趋势按 `User.timezone` 日界分桶（§10.2，与学生端 streak 同口径），
 *   学习日 = 有 DailyLog 或 ArticlePractice 的本地日。
 * - 薄弱项 = 掌握度 < 0.6 或该 Topic 生词错误数 > 0 的 Topic，
 *   按（错误数降序，掌握度升序）取前 5。
 * - 空数据学生返回全零结构（不抛 500），学生不存在由路由层抛 ADMIN_STUDENT_NOT_FOUND。
 */
import type { User } from '@prisma/client';
import prisma from '../lib/prisma';
import { addDaysUtc, localDateKeyInZone, localDayStartUtc, toIsoUtc, utcNow } from '../utils/datetime';
import { computeStreakDays } from './dashboard';

/** 每日趋势默认窗口：近 30 天。 */
const TREND_DAYS = 30;
/** 最近练习默认条数。 */
const RECENT_PRACTICES_LIMIT = 20;
/** 薄弱项最多返回条数。 */
const WEAK_AREAS_LIMIT = 5;
/** 薄弱项掌握度阈值：低于该值视为薄弱。 */
const WEAK_MASTERY_THRESHOLD = 0.6;

export interface StudentAnalytics {
  student: { id: number; username: string; currentLevel: string };
  overview: {
    totalPractices: number;
    completedPractices: number;
    avgScore: number;
    streakDays: number;
    lastActiveAt: string | null;
    memberSince: string;
  };
  dailyTrend: { date: string; practices: number; avgScore: number }[];
  topicProgress: {
    topicId: number;
    title: string;
    status: string;
    masteryScore: number;
    lastStudied: string | null;
  }[];
  weakAreas: { topicId: number; title: string; masteryScore: number; errorCount: number }[];
  recentPractices: {
    id: number;
    articleTitle: string;
    score: number | null;
    submittedAt: string;
  }[];
}

export async function getStudentAnalytics(user: User, now: Date = utcNow()): Promise<StudentAnalytics> {
  const [practices, dailyLogs, progresses, vocabErrors] = await Promise.all([
    prisma.articlePractice.findMany({
      where: { userId: user.id },
      select: {
        id: true,
        title: true,
        score: true,
        status: true,
        practiceDate: true,
        submittedAt: true,
        createdAt: true,
      },
    }),
    prisma.dailyLog.findMany({
      where: { userId: user.id },
      select: { date: true },
    }),
    prisma.userTopicProgress.findMany({
      where: { userId: user.id },
      include: { topic: { select: { id: true, title: true } } },
    }),
    prisma.userVocabulary.findMany({
      where: { userId: user.id },
      select: { topicId: true, errorCount: true },
    }),
  ]);

  // -------------------- 概览 --------------------

  const graded = practices.filter((p) => p.status === 'GRADED' && p.score != null);
  const avgScore =
    graded.length > 0
      ? Math.round(graded.reduce((sum, p) => sum + (p.score as number), 0) / graded.length)
      : 0;

  // 学习日（本地日界）：DailyLog 与 ArticlePractice 任一有记录即算
  const studiedDays = new Set<string>();
  for (const log of dailyLogs) studiedDays.add(localDateKeyInZone(log.date, user.timezone));
  for (const p of practices) studiedDays.add(localDateKeyInZone(p.practiceDate, user.timezone));
  const streakDays = computeStreakDays(studiedDays, localDateKeyInZone(now, user.timezone));

  // 最近活跃：lastStudyAt 与两类学习记录时间的最大值
  const candidateTimes = [
    user.lastStudyAt,
    ...dailyLogs.map((l) => l.date),
    ...practices.map((p) => p.createdAt),
  ].filter((d): d is Date => d !== null);
  const lastActiveAt = candidateTimes.reduce<Date | null>(
    (max, d) => (max === null || d > max ? d : max),
    null,
  );

  // -------------------- 每日趋势（近 30 天，本地日界） --------------------

  interface TrendBucket {
    practices: number;
    scoreSum: number;
    scoreCount: number;
  }
  const trendBuckets = new Map<string, TrendBucket>();
  for (const p of practices) {
    const key = localDateKeyInZone(p.practiceDate, user.timezone);
    const b = trendBuckets.get(key) ?? { practices: 0, scoreSum: 0, scoreCount: 0 };
    b.practices++;
    if (p.status === 'GRADED' && p.score != null) {
      b.scoreSum += p.score;
      b.scoreCount++;
    }
    trendBuckets.set(key, b);
  }
  const todayStart = localDayStartUtc(now, user.timezone);
  const dailyTrend: StudentAnalytics['dailyTrend'] = [];
  for (let d = TREND_DAYS - 1; d >= 0; d--) {
    const dayStart = addDaysUtc(todayStart, -d);
    const key = localDateKeyInZone(dayStart, user.timezone);
    const b = trendBuckets.get(key);
    dailyTrend.push({
      date: key,
      practices: b?.practices ?? 0,
      avgScore: b && b.scoreCount > 0 ? Math.round(b.scoreSum / b.scoreCount) : 0,
    });
  }

  // -------------------- Topic 进度 --------------------

  const topicProgress: StudentAnalytics['topicProgress'] = progresses
    .map((p) => ({
      topicId: p.topicId,
      title: p.topic.title,
      status: p.status,
      masteryScore: p.masteryScore,
      lastStudied: p.lastStudied ? toIsoUtc(p.lastStudied) : null,
    }))
    .sort((a, b) => {
      // 最近学习优先；从未学过的按 topicId 稳定排序
      if (a.lastStudied === null && b.lastStudied === null) return a.topicId - b.topicId;
      if (a.lastStudied === null) return 1;
      if (b.lastStudied === null) return -1;
      return b.lastStudied.localeCompare(a.lastStudied);
    });

  // -------------------- 薄弱项 --------------------

  // 各 Topic 生词错误数（UserVocabulary.topicId = 首次学习来源 Topic）
  const errorCountByTopic = new Map<number, number>();
  for (const v of vocabErrors) {
    if (v.topicId == null) continue;
    errorCountByTopic.set(v.topicId, (errorCountByTopic.get(v.topicId) ?? 0) + v.errorCount);
  }
  // 候选 = 有进度记录的 Topic ∪ 有生词错误的 Topic（后者可能尚无进度行）
  const progressByTopicId = new Map(progresses.map((p) => [p.topicId, p]));
  const errorOnlyTopicIds = [...errorCountByTopic.keys()].filter((id) => !progressByTopicId.has(id));
  const errorOnlyTopics = errorOnlyTopicIds.length
    ? await prisma.topic.findMany({
        where: { id: { in: errorOnlyTopicIds } },
        select: { id: true, title: true },
      })
    : [];
  const titleByTopicId = new Map(errorOnlyTopics.map((t) => [t.id, t.title]));

  const weakAreas: StudentAnalytics['weakAreas'] = [
    ...new Set([...progressByTopicId.keys(), ...errorCountByTopic.keys()]),
  ]
    .map((topicId) => {
      const progress = progressByTopicId.get(topicId);
      const masteryScore = progress?.masteryScore ?? 0;
      const errorCount = errorCountByTopic.get(topicId) ?? 0;
      return {
        topicId,
        title: progress?.topic.title ?? titleByTopicId.get(topicId) ?? `#${topicId}`,
        masteryScore,
        errorCount,
      };
    })
    // 薄弱判定：掌握度低于阈值，或该 Topic 生词有错误记录
    .filter((w) => w.masteryScore < WEAK_MASTERY_THRESHOLD || w.errorCount > 0)
    .sort((a, b) => b.errorCount - a.errorCount || a.masteryScore - b.masteryScore)
    .slice(0, WEAK_AREAS_LIMIT);

  // -------------------- 最近练习（已提交，最新在前） --------------------

  const recentPractices: StudentAnalytics['recentPractices'] = practices
    .filter((p) => p.submittedAt !== null)
    .sort((a, b) => (b.submittedAt as Date).getTime() - (a.submittedAt as Date).getTime())
    .slice(0, RECENT_PRACTICES_LIMIT)
    .map((p) => ({
      id: p.id,
      articleTitle: p.title,
      score: p.score,
      submittedAt: toIsoUtc(p.submittedAt as Date),
    }));

  return {
    student: { id: user.id, username: user.username, currentLevel: user.currentLevel },
    overview: {
      totalPractices: practices.length,
      completedPractices: graded.length,
      avgScore,
      streakDays,
      lastActiveAt: lastActiveAt ? toIsoUtc(lastActiveAt) : null,
      memberSince: toIsoUtc(user.createdAt),
    },
    dailyTrend,
    topicProgress,
    weakAreas,
    recentPractices,
  };
}
