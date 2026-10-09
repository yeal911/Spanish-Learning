/**
 * 多维掌握度（§6.2）：UserSkillMastery 四维滚动计算。
 *
 * 提交练习时增量重算；每日 06:30 UTC 的掌握度汇总 cron（§12.2）复用本模块：
 * - VOCAB   ：近 20 次复习评分正确率（GOOD/EASY=1、HARD=0.5、AGAIN=0）
 *             与词库平均 masteryLevel/5 各占一半
 * - GRAMMAR ：1 - GRAMMAR 类标签的最大弱点分（无记录时基线 0.75）
 * - LISTENING：近 20 次 LISTENING 听力题评分正确率（无听力记录时保留既有值/基线 0.5）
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
  currentScenarioScore: number | null,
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

  // LISTENING：近 20 次听力题评分正确率（无听力记录保留既有值/基线 0.5）
  const listeningLogs = await prisma.vocabReviewLog.findMany({
    where: { userId, exerciseType: 'LISTENING' },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  let listeningScore: number;
  if (listeningLogs.length > 0) {
    const weight = { AGAIN: 0, HARD: 0.5, GOOD: 1, EASY: 1 } as const;
    listeningScore =
      listeningLogs.reduce((sum, l) => sum + (weight[l.grade as keyof typeof weight] ?? 0), 0) /
      listeningLogs.length;
  } else {
    const existingListening = await prisma.userSkillMastery.findUnique({
      where: { userId_skill: { userId, skill: 'LISTENING' } },
    });
    listeningScore = existingListening?.score ?? 0.5;
  }

  // OUTPUT：近 10 次练习得分均值；无历史时用当次得分，
  // 汇总 cron（currentScenarioScore = null）则保留既有值
  const recentDailyLogs = await prisma.dailyLog.findMany({
    where: { userId, score: { not: null } },
    orderBy: { date: 'desc' },
    take: 10,
  });
  let outputScore: number;
  if (recentDailyLogs.length > 0) {
    outputScore =
      recentDailyLogs.reduce((s, l) => s + (l.score as number), 0) / recentDailyLogs.length / 100;
  } else if (currentScenarioScore !== null) {
    outputScore = currentScenarioScore / 100;
  } else {
    const existingOutput = await prisma.userSkillMastery.findUnique({
      where: { userId_skill: { userId, skill: 'OUTPUT' } },
    });
    outputScore = existingOutput?.score ?? 0;
  }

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
