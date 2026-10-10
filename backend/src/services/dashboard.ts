/**
 * Dashboard v2 指标聚合（§6.3 / §9.3）。
 *
 * - streak / 日趋势 / 复习预报的分桶均按 `User.timezone` 日界（§10.2）。
 * - 本模块同时服务学生端（/student/dashboard、/student/progress/*、
 *   /student/review-forecast）与管理端学习诊断（/admin/students/:id/learning-report）。
 */
import type { User } from '@prisma/client';
import prisma from '../lib/prisma';
import { addDaysUtc, localDateKeyInZone, localDayStartUtc, utcNow } from '../utils/datetime';

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

export interface DashboardResponse {
  currentLevel: string;
  completedTopics: number;
  totalTopics: number;
  vocabCount: number;
  dueReviewCount: number;
  streakDays: number;
  skillMastery: { skill: string; score: number }[];
  topWeakTags: { key: string; weaknessScore: number }[];
  nextMilestone: { nextLevel: string | null; topicsRemaining: number };
}

export interface TrendPoint {
  date: string;
  score: number | null;
  durationSec: number;
  reviewCount: number;
  studied: boolean;
}

export interface WeakPointTag {
  key: string;
  weaknessScore: number;
  hitCount: number;
  lastSeenAt: Date;
  suggestedTopics: { topicId: number; title: string }[];
}

export interface ReviewForecastDay {
  date: string;
  dueCount: number;
}

// -------------------- 学习地图（POLA-72-5） --------------------

export type TopicStatus = 'TODO' | 'IN_PROGRESS' | 'COMPLETED';

export interface TopicProgressItem {
  topicId: number;
  title: string;
  /** 多语标题 JSON（{"zh-CN": "...", "en": "..."}），解析失败 / 未配置为 null。 */
  titleLocal: Record<string, string> | null;
  grammarFocus: string | null;
  status: TopicStatus;
  masteryScore: number;
  lastStudied: string | null;
}

export interface TopicProgressLevel {
  level: string;
  topics: TopicProgressItem[];
}

export interface TopicProgressResponse {
  currentLevel: string;
  summary: { completed: number; inProgress: number; total: number };
  levels: TopicProgressLevel[];
}

/** titleLocal JSON 容错解析：坏数据不炸接口，回退 null（前端再回退 title）。 */
function parseTitleLocal(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}

/**
 * GET /student/progress/topics（POLA-72-5 学习地图）：
 * 返回全部 CEFR 级别（A1→C2）的 Topic 进展，无进度记录按 TODO / 0 / null 返回，
 * 形成完整学习地图供前端按级别分节动画展示。
 */
export async function getTopicProgressMap(user: User): Promise<TopicProgressResponse> {
  const [topics, progresses] = await Promise.all([
    prisma.topic.findMany({
      orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }],
      select: { id: true, level: true, sortOrder: true, title: true, titleLocal: true, grammarFocus: true },
    }),
    prisma.userTopicProgress.findMany({ where: { userId: user.id } }),
  ]);
  const progressByTopicId = new Map(progresses.map((p) => [p.topicId, p]));

  // 按 CEFR 顺序分节（level 字符串排序恰好同序，这里显式按大纲顺序兜底）
  const levels: TopicProgressLevel[] = CEFR_LEVELS.map((level) => ({
    level,
    topics: topics
      .filter((t) => t.level === level)
      .map((t) => {
        const p = progressByTopicId.get(t.id);
        return {
          topicId: t.id,
          title: t.title,
          titleLocal: parseTitleLocal(t.titleLocal),
          grammarFocus: t.grammarFocus,
          status: (p?.status as TopicStatus) ?? 'TODO',
          masteryScore: p?.masteryScore ?? 0,
          lastStudied: p?.lastStudied ? p.lastStudied.toISOString() : null,
        };
      }),
  }));

  return {
    currentLevel: user.currentLevel,
    summary: {
      completed: progresses.filter((p) => p.status === 'COMPLETED').length,
      inProgress: progresses.filter((p) => p.status === 'IN_PROGRESS').length,
      total: topics.length,
    },
    levels,
  };
}

/** streak（§6.3）：按 timezone 日界聚合学习日（以 DailyLog 为准），从今天或昨天向前连续计数。 */
export function computeStreakDays(dayKeys: Set<string>, todayKey: string): number {
  const keyToDate = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  const shiftKey = (key: string, days: number) => localDateKeyInZone(addDaysUtc(keyToDate(key), days));

  // 今日未学不打断 streak（宽限到昨日），昨日也未学则 streak 归零
  let cursor = dayKeys.has(todayKey) ? todayKey : shiftKey(todayKey, -1);
  if (!dayKeys.has(cursor)) return 0;
  let streak = 0;
  while (dayKeys.has(cursor)) {
    streak++;
    cursor = shiftKey(cursor, -1);
  }
  return streak;
}

/** GET /student/dashboard（§9.3 Dashboard v2）。 */
export async function getDashboard(user: User, now: Date = utcNow()): Promise<DashboardResponse> {
  const [totalTopics, progresses, vocabCount, dueReviewCount, dailyLogs, skillMastery, weakTags] =
    await Promise.all([
      prisma.topic.count({ where: { level: user.currentLevel } }),
      prisma.userTopicProgress.findMany({
        where: { userId: user.id, topic: { level: user.currentLevel } },
        select: { status: true },
      }),
      prisma.userVocabulary.count({ where: { userId: user.id } }),
      prisma.userVocabulary.count({ where: { userId: user.id, nextReviewAt: { lte: now } } }),
      prisma.dailyLog.findMany({
        where: { userId: user.id },
        select: { date: true },
        orderBy: { date: 'desc' },
        take: 400,
      }),
      prisma.userSkillMastery.findMany({ where: { userId: user.id }, orderBy: { skill: 'asc' } }),
      prisma.userErrorTagStat.findMany({
        where: { userId: user.id },
        orderBy: [{ weaknessScore: 'desc' }, { hitCount: 'desc' }],
        take: 3,
      }),
    ]);

  const studiedDays = new Set(dailyLogs.map((l) => localDateKeyInZone(l.date, user.timezone)));
  const streakDays = computeStreakDays(studiedDays, localDateKeyInZone(now, user.timezone));

  const completedTopics = progresses.filter((p) => p.status === 'COMPLETED').length;
  const levelIdx = CEFR_LEVELS.indexOf(user.currentLevel as (typeof CEFR_LEVELS)[number]);
  const nextLevel = levelIdx >= 0 && levelIdx < CEFR_LEVELS.length - 1 ? CEFR_LEVELS[levelIdx + 1] : null;
  const topicsRemaining = Math.max(0, totalTopics - completedTopics);

  return {
    currentLevel: user.currentLevel,
    completedTopics,
    totalTopics,
    vocabCount,
    dueReviewCount,
    streakDays,
    skillMastery: ['VOCAB', 'GRAMMAR', 'LISTENING', 'OUTPUT'].map((skill) => ({
      skill,
      score: skillMastery.find((s) => s.skill === skill)?.score ?? 0,
    })),
    topWeakTags: weakTags.map((w) => ({ key: w.errorTagKey, weaknessScore: w.weaknessScore })),
    nextMilestone: { nextLevel, topicsRemaining },
  };
}

/**
 * GET /student/progress/trend（§9.3）：按 timezone 日界分桶。
 * 未指定 from/to 时默认近 14 天；指定时按参数范围（上限 90 天）。
 */
export async function getTrend(
  user: User,
  from?: Date,
  to?: Date,
): Promise<{ series: TrendPoint[] }> {
  const todayStart = localDayStartUtc(utcNow(), user.timezone);
  const rangeEnd = to ?? todayStart;
  const rangeStart = from ?? addDaysUtc(rangeEnd, -13);
  const dayCount = Math.min(
    90,
    Math.max(1, Math.round((rangeEnd.getTime() - rangeStart.getTime()) / (24 * 60 * 60 * 1000)) + 1),
  );

  const [dailyLogs, reviewLogs] = await Promise.all([
    prisma.dailyLog.findMany({
      where: { userId: user.id, date: { gte: rangeStart, lte: addDaysUtc(rangeEnd, 1) } },
      select: { date: true, score: true, durationSec: true },
    }),
    prisma.vocabReviewLog.findMany({
      where: { userId: user.id, createdAt: { gte: rangeStart, lte: addDaysUtc(rangeEnd, 1) } },
      select: { createdAt: true },
    }),
  ]);

  interface Bucket {
    scoreSum: number;
    scoreCount: number;
    durationSec: number;
    reviewCount: number;
    studied: boolean;
  }
  const buckets = new Map<string, Bucket>();
  const bucketOf = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { scoreSum: 0, scoreCount: 0, durationSec: 0, reviewCount: 0, studied: false };
      buckets.set(key, b);
    }
    return b;
  };

  for (const log of dailyLogs) {
    const b = bucketOf(localDateKeyInZone(log.date, user.timezone));
    b.studied = true;
    b.durationSec += log.durationSec ?? 0;
    if (log.score != null) {
      b.scoreSum += log.score;
      b.scoreCount++;
    }
  }
  for (const log of reviewLogs) {
    bucketOf(localDateKeyInZone(log.createdAt, user.timezone)).reviewCount++;
  }

  const series: TrendPoint[] = [];
  for (let d = 0; d < dayCount; d++) {
    const dayStart = addDaysUtc(rangeStart, d);
    const key = localDateKeyInZone(dayStart, user.timezone);
    const b = buckets.get(key);
    series.push({
      date: dayStart.toISOString(),
      score: b && b.scoreCount > 0 ? Math.round(b.scoreSum / b.scoreCount) : null,
      durationSec: b?.durationSec ?? 0,
      reviewCount: b?.reviewCount ?? 0,
      studied: b?.studied ?? false,
    });
  }
  return { series };
}

/**
 * GET /student/progress/weak-points（§9.3）：
 * 全量弱点标签 + suggestedTopics（errorTagKeys 命中该标签的 Topic，
 * 当前级别优先、按 sortOrder 排序，最多 3 个）。
 */
export async function getWeakPoints(user: User): Promise<{ weakTags: WeakPointTag[] }> {
  const [stats, topics] = await Promise.all([
    prisma.userErrorTagStat.findMany({
      where: { userId: user.id },
      orderBy: [{ weaknessScore: 'desc' }, { hitCount: 'desc' }],
    }),
    prisma.topic.findMany({
      where: { level: user.currentLevel },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, title: true, errorTagKeys: true },
    }),
  ]);

  const weakTags: WeakPointTag[] = stats.map((s) => {
    const suggested = topics
      .filter((t) => {
        try {
          return (JSON.parse(t.errorTagKeys ?? '[]') as unknown[]).includes(s.errorTagKey);
        } catch {
          return false;
        }
      })
      .slice(0, 3)
      .map((t) => ({ topicId: t.id, title: t.title }));
    return {
      key: s.errorTagKey,
      weaknessScore: s.weaknessScore,
      hitCount: s.hitCount,
      lastSeenAt: s.lastSeenAt,
      suggestedTopics: suggested,
    };
  });
  return { weakTags };
}

/** GET /student/review-forecast?days=7（§9.3）：未来 N 天按日分桶到期词量（首日含已到期）。 */
export async function getReviewForecast(
  user: User,
  days: number,
  now: Date = utcNow(),
): Promise<{ forecast: ReviewForecastDay[] }> {
  const todayStart = localDayStartUtc(now, user.timezone);
  const horizonEnd = addDaysUtc(todayStart, days);
  const vocab = await prisma.userVocabulary.findMany({
    where: { userId: user.id, nextReviewAt: { lt: horizonEnd } },
    select: { nextReviewAt: true },
  });

  const counts = new Map<number, number>();
  for (let d = 0; d < days; d++) counts.set(d, 0);
  for (const v of vocab) {
    const dayIdx = Math.floor((v.nextReviewAt.getTime() - todayStart.getTime()) / (24 * 60 * 60 * 1000));
    // dayIdx < 0（已到期）计入首日；越界（DST 偏移）钳到边界
    const bucket = Math.max(0, Math.min(days - 1, dayIdx));
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }

  return {
    forecast: [...counts.entries()].map(([d, dueCount]) => ({
      date: addDaysUtc(todayStart, d).toISOString(),
      dueCount,
    })),
  };
}

// -------------------- 管理端学习诊断（§9.4 learning-report / at-risk） --------------------

export type RiskFlag = 'DISENGAGED' | 'SLIDING_SCORE' | 'REVIEW_BACKLOG';

/** §6.4 at-risk 三规则：≥5 天未学 / 近 3 次得分连降 / 复习积压 > 30。 */
export async function computeRiskFlags(user: User, now: Date = utcNow()): Promise<RiskFlag[]> {
  const flags: RiskFlag[] = [];

  // 疏离风险：lastStudyAt 距今 ≥ 5 天（从未学过不判疏离）
  if (user.lastStudyAt) {
    const daysSince = (now.getTime() - user.lastStudyAt.getTime()) / (24 * 60 * 60 * 1000);
    if (daysSince >= 5) flags.push('DISENGAGED');
  }

  // 下滑风险：近 3 次 DailyLog 得分连续下降（新 → 旧严格递减）
  const recentScores = (
    await prisma.dailyLog.findMany({
      where: { userId: user.id, score: { not: null } },
      orderBy: { date: 'desc' },
      take: 3,
      select: { score: true },
    })
  ).map((l) => l.score as number);
  if (
    recentScores.length === 3 &&
    recentScores[0] < recentScores[1] &&
    recentScores[1] < recentScores[2]
  ) {
    flags.push('SLIDING_SCORE');
  }

  // 积压风险：到期未复习词 > 30
  const dueCount = await prisma.userVocabulary.count({
    where: { userId: user.id, nextReviewAt: { lte: now } },
  });
  if (dueCount > 30) flags.push('REVIEW_BACKLOG');

  return flags;
}

/** GET /admin/students/:id/learning-report（§9.4）：trend / weakTags / dueBacklog / riskFlags。 */
export async function getLearningReport(user: User, now: Date = utcNow()) {
  const todayStart = localDayStartUtc(now, user.timezone);
  const [trend, weakPoints, dueBacklog, riskFlags] = await Promise.all([
    getTrend(user, addDaysUtc(todayStart, -13), todayStart),
    getWeakPoints(user),
    prisma.userVocabulary.count({ where: { userId: user.id, nextReviewAt: { lte: now } } }),
    computeRiskFlags(user, now),
  ]);

  return {
    trend: trend.series,
    weakTags: weakPoints.weakTags,
    dueBacklog,
    riskFlags,
  };
}
