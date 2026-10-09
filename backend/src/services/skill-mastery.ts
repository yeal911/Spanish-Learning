/**
 * 多维掌握度（§6.2）：UserSkillMastery 四维滚动计算。
 *
 * 本阶段为提交练习时的增量重算（完整"分析引擎每日汇总"在 P1 交付）：
 * - VOCAB   ：近 20 次复习评分正确率（GOOD/EASY=1、HARD=0.5、AGAIN=0）
 *             与词库平均 masteryLevel/5 各占一半
 * - GRAMMAR ：1 - GRAMMAR 类标签的最大弱点分（无记录时基线 0.75）
 * - LISTENING：本阶段无听力题型，保留既有值（默认基线 0.5）
 * - OUTPUT  ：近 10 次 DailyLog 得分均值 / 100（首次提交用当次得分）
 */
import prisma from '../lib/prisma';

export interface SkillMasteryMap {
  VOCAB: number;
  GRAMMAR: number;
  LISTENING: number;
  OUTPUT: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export async function recomputeSkillMastery(
  userId: number,
  currentScenarioScore: number,
): Promise<SkillMasteryMap> {
  // VOCAB：复习评分正确率 × masteryLevel 分布
  const recentLogs = await prisma.vocabReviewLog.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  let vocabScore = 0.5;
  if (recentLogs.length > 0) {
    const weight = { AGAIN: 0, HARD: 0.5, GOOD: 1, EASY: 1 } as const;
    const correctRate =
      recentLogs.reduce((sum, l) => sum + (weight[l.grade as keyof typeof weight] ?? 0), 0) /
      recentLogs.length;
    const userVocabs = await prisma.userVocabulary.findMany({ where: { userId } });
    const avgMastery =
      userVocabs.length > 0
        ? userVocabs.reduce((s, v) => s + v.masteryLevel, 0) / userVocabs.length / 5
        : 0;
    vocabScore = 0.5 * correctRate + 0.5 * avgMastery;
  }

  // GRAMMAR：GRAMMAR 类标签最大弱点分反推（errorTagKey 为平文字典 key，无外键关系）
  const grammarTagKeys = (
    await prisma.errorTag.findMany({ where: { category: 'GRAMMAR', isActive: true }, select: { key: true } })
  ).map((t) => t.key);
  const grammarStats = await prisma.userErrorTagStat.findMany({
    where: { userId, errorTagKey: { in: grammarTagKeys } },
  });
  const maxWeakness = grammarStats.reduce((m, s) => Math.max(m, s.weaknessScore), 0);
  const grammarScore = grammarStats.length > 0 ? 1 - maxWeakness : 0.75;

  // LISTENING：本阶段无听力数据，保留既有值
  const existingListening = await prisma.userSkillMastery.findUnique({
    where: { userId_skill: { userId, skill: 'LISTENING' } },
  });
  const listeningScore = existingListening?.score ?? 0.5;

  // OUTPUT：近 10 次练习得分均值（首次提交用当次得分）
  const recentDailyLogs = await prisma.dailyLog.findMany({
    where: { userId, score: { not: null } },
    orderBy: { date: 'desc' },
    take: 10,
  });
  const outputScore =
    recentDailyLogs.length > 0
      ? recentDailyLogs.reduce((s, l) => s + (l.score as number), 0) / recentDailyLogs.length / 100
      : currentScenarioScore / 100;

  const mastery: SkillMasteryMap = {
    VOCAB: round2(clamp01(vocabScore)),
    GRAMMAR: round2(clamp01(grammarScore)),
    LISTENING: round2(clamp01(listeningScore)),
    OUTPUT: round2(clamp01(outputScore)),
  };

  for (const [skill, score] of Object.entries(mastery)) {
    await prisma.userSkillMastery.upsert({
      where: { userId_skill: { userId, skill } },
      update: { score },
      create: { userId, skill, score },
    });
  }
  return mastery;
}
