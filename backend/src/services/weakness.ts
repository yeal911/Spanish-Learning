/**
 * 弱点画像（§6.1）：UserErrorTagStat 的命中累积与时间衰减。
 *
 * weaknessScore ∈ [0, 1]，按时间衰减重算：
 * - 近 7 天命中权重 1.0，30 天前衰减到 0.3（中间线性过渡）
 * - 每次命中：score = min(1, score × w(距上次命中天数) + 0.25)
 *   即近期反复命中快速逼近 1，长期未命中自然衰减。
 *
 * 纯函数 + Prisma 落库封装，便于单测。
 */
import prisma from '../lib/prisma';

/** 距上次命中的天数 → 衰减权重（§6.1：近 7 天 1.0，30 天 0.3）。 */
export function decayWeight(daysSinceLastSeen: number): number {
  if (daysSinceLastSeen <= 7) return 1.0;
  if (daysSinceLastSeen >= 30) return 0.3;
  return 1.0 - (0.7 * (daysSinceLastSeen - 7)) / 23;
}

/** 单次命中后的新 weaknessScore（纯函数）。 */
export function accumulateWeaknessScore(
  previousScore: number,
  daysSinceLastSeen: number,
): number {
  return Math.min(1, previousScore * decayWeight(daysSinceLastSeen) + 0.25);
}

/** 命中一个错误标签：hitCount +1、lastSeenAt = now、weaknessScore 衰减重算。 */
export async function recordErrorTagHit(userId: number, errorTagKey: string, now: Date): Promise<void> {
  const existing = await prisma.userErrorTagStat.findUnique({
    where: { userId_errorTagKey: { userId, errorTagKey } },
  });

  if (!existing) {
    await prisma.userErrorTagStat.create({
      data: { userId, errorTagKey, hitCount: 1, weaknessScore: 0.25, lastSeenAt: now },
    });
    return;
  }

  const daysSince = (now.getTime() - existing.lastSeenAt.getTime()) / (24 * 60 * 60 * 1000);
  await prisma.userErrorTagStat.update({
    where: { id: existing.id },
    data: {
      hitCount: existing.hitCount + 1,
      weaknessScore: accumulateWeaknessScore(existing.weaknessScore, daysSince),
      lastSeenAt: now,
    },
  });
}

/** 学生 Top-N 弱点标签（按 weaknessScore 降序），供 Prompt 注入与前端展示。 */
export async function topWeakTags(userId: number, limit = 3): Promise<{ key: string; weaknessScore: number }[]> {
  const stats = await prisma.userErrorTagStat.findMany({
    where: { userId },
    orderBy: [{ weaknessScore: 'desc' }, { hitCount: 'desc' }],
    take: limit,
  });
  return stats.map((s) => ({ key: s.errorTagKey, weaknessScore: s.weaknessScore }));
}
