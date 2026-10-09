/**
 * 管理端群体分析（§6.4 / §9.4 GET /api/v1/admin/analytics/overview）。
 *
 * - 群体指标：级别分布、近 14 天日活跃度（UTC 日界去重学生数）、平均得分趋势
 * - at-risk 预警：§6.4 三规则（≥5 天未学 / 近 3 次得分连降 / 复习积压 > 30），
 *   与学生列表同一判定口径（services/dashboard.computeRiskFlags）
 *
 * 群体聚合按 UTC 日界分桶（管理端全局视角，§10.2 的 per-user 时区换算
 * 仅用于学生个体指标）。
 */
import prisma from '../lib/prisma';
import { addDaysUtc, utcDayStart } from '../utils/datetime';
import { computeRiskFlags, type RiskFlag } from './dashboard';

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
const TREND_DAYS = 14;

export interface AnalyticsOverview {
  totalStudents: number;
  activeStudents: number;
  levelDistribution: { level: string; count: number }[];
  dailyActivity: { date: string; activeCount: number }[];
  scoreTrend: { date: string; avgScore: number | null }[];
  atRisk: {
    lastScanAt: string | null;
    counts: Record<RiskFlag, number>;
    students: {
      id: number;
      username: string;
      email: string;
      currentLevel: string;
      lastStudyAt: Date | null;
      riskFlags: RiskFlag[];
    }[];
  };
}

export async function getAnalyticsOverview(now: Date): Promise<AnalyticsOverview> {
  const windowStart = addDaysUtc(utcDayStart(now), -(TREND_DAYS - 1));

  const [users, dailyLogs] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        username: true,
        email: true,
        currentLevel: true,
        status: true,
        lastStudyAt: true,
        riskScannedAt: true,
      },
    }),
    prisma.dailyLog.findMany({
      where: { date: { gte: windowStart, lt: addDaysUtc(utcDayStart(now), 1) } },
      select: { date: true, score: true, userId: true },
    }),
  ]);

  // 级别分布（全部学生；含冻结/归档，供运营看全量水位）
  const levelDistribution = CEFR_LEVELS.map((level) => ({
    level,
    count: users.filter((u) => u.currentLevel === level).length,
  }));

  // 近 14 天：日活跃（UTC 日界去重学生数）与平均得分
  interface DayBucket {
    activeUsers: Set<number>;
    scoreSum: number;
    scoreCount: number;
  }
  const buckets = new Map<string, DayBucket>();
  const bucketOf = (key: string): DayBucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { activeUsers: new Set(), scoreSum: 0, scoreCount: 0 };
      buckets.set(key, b);
    }
    return b;
  };
  for (const log of dailyLogs) {
    const key = utcDayStart(log.date).toISOString().slice(0, 10);
    const b = bucketOf(key);
    b.activeUsers.add(log.userId);
    if (log.score != null) {
      b.scoreSum += log.score;
      b.scoreCount++;
    }
  }
  const dailyActivity: AnalyticsOverview['dailyActivity'] = [];
  const scoreTrend: AnalyticsOverview['scoreTrend'] = [];
  for (let d = 0; d < TREND_DAYS; d++) {
    const dayStart = addDaysUtc(windowStart, d);
    const key = dayStart.toISOString().slice(0, 10);
    const b = buckets.get(key);
    dailyActivity.push({ date: dayStart.toISOString(), activeCount: b?.activeUsers.size ?? 0 });
    scoreTrend.push({
      date: dayStart.toISOString(),
      avgScore: b && b.scoreCount > 0 ? Math.round(b.scoreSum / b.scoreCount) : null,
    });
  }

  // at-risk 三规则（仅 ACTIVE 学生；与学生列表打标同口径）
  const activeUsers = users.filter((u) => u.status === 'ACTIVE');
  const counts: Record<RiskFlag, number> = { DISENGAGED: 0, SLIDING_SCORE: 0, REVIEW_BACKLOG: 0 };
  const atRiskStudents: AnalyticsOverview['atRisk']['students'] = [];
  for (const user of activeUsers) {
    const full = await prisma.user.findUnique({ where: { id: user.id } });
    if (!full) continue;
    const flags = await computeRiskFlags(full, now);
    for (const flag of flags) counts[flag]++;
    if (flags.length > 0) {
      atRiskStudents.push({
        id: user.id,
        username: user.username,
        email: user.email,
        currentLevel: user.currentLevel,
        lastStudyAt: user.lastStudyAt,
        riskFlags: flags,
      });
    }
  }
  const lastScanAt = users
    .map((u) => u.riskScannedAt)
    .filter((d): d is Date => d !== null)
    .reduce<Date | null>((max, d) => (max === null || d > max ? d : max), null);

  return {
    totalStudents: users.length,
    activeStudents: activeUsers.length,
    levelDistribution,
    dailyActivity,
    scoreTrend,
    atRisk: {
      lastScanAt: lastScanAt ? lastScanAt.toISOString() : null,
      counts,
      students: atRiskStudents.sort((a, b) => b.riskFlags.length - a.riskFlags.length),
    },
  };
}
