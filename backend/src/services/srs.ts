/**
 * SRS 间隔重复算法（§4.2，SM-2 起步，预留 FSRS 演进）。
 *
 * 纯函数实现，便于单测与后续替换为 FSRS：
 * - 四档评分 AGAIN / HARD / GOOD / EASY
 * - easeFactor 调整范围 [1.3, 2.8]
 * - masteryLevel 里程碑推导：间隔 ≥1 天 → L2；≥3 → L3；≥7 → L4；≥16 → L5
 * - 困难词池：连续 2 次 AGAIN 进入，Examiner 优先抽取并强制换题型
 */

export const SRS_GRADES = ['AGAIN', 'HARD', 'GOOD', 'EASY'] as const;
export type SrsGrade = (typeof SRS_GRADES)[number];

export function isSrsGrade(value: unknown): value is SrsGrade {
  return typeof value === 'string' && (SRS_GRADES as readonly string[]).includes(value);
}

export const EASE_MIN = 1.3;
export const EASE_MAX = 2.8;
export const MASTERY_MAX = 5;
export const MASTERY_MIN = 1;

/** SM-2 输入状态（对应 UserVocabulary 的 SRS 相关列）。 */
export interface SrsState {
  intervalDays: number;
  easeFactor: number;
  masteryLevel: number;
}

/** 一次评分后的 SRS 变更结果（含可解释的中间量）。 */
export interface SrsUpdateResult {
  grade: SrsGrade;
  intervalBefore: number;
  intervalAfter: number;
  easeFactorBefore: number;
  easeFactorAfter: number;
  masteryLevelBefore: number;
  masteryLevelAfter: number;
  errorCountDelta: number; // 仅 AGAIN 为 +1（§4.2）
  nextReviewAt: Date;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** 间隔 → 熟练度里程碑（§4.2：≥1 天 L2；≥3 天 L3；≥7 天 L4；≥16 天 L5）。 */
export function masteryFromInterval(intervalDays: number): number {
  if (intervalDays >= 16) return 5;
  if (intervalDays >= 7) return 4;
  if (intervalDays >= 3) return 3;
  if (intervalDays >= 1) return 2;
  return 1;
}

/**
 * 四档评分的间隔与 easeFactor 更新（§4.2 表格）：
 *
 * | 评分   | 间隔                       | easeFactor        | masteryLevel        |
 * | AGAIN | 重置为 1 天                 | -0.20（下限 1.3） | 降 1 级 + errorCount |
 * | HARD  | interval × 1.2             | -0.15             | 不变                |
 * | GOOD  | interval × easeFactor      | 不变              | 按里程碑推导        |
 * | EASY  | interval × easeFactor ×1.3 | +0.15（上限 2.8） | 升 1 级             |
 *
 * GOOD 的里程碑推导不回退当前等级（取 max(当前, 里程碑)）；
 * EASY 取 max(升 1 级, 里程碑)，封顶 L5。
 */
export function applySrsGrade(
  state: SrsState,
  grade: SrsGrade,
  now: Date = new Date(),
): SrsUpdateResult {
  const intervalBefore = state.intervalDays;
  const easeBefore = state.easeFactor;
  const masteryBefore = state.masteryLevel;

  let intervalAfter: number;
  let easeAfter: number;
  let masteryAfter: number;
  let errorCountDelta = 0;

  switch (grade) {
    case 'AGAIN':
      intervalAfter = 1.0; // 重置为 1 天（当日稍后可再排）
      easeAfter = easeBefore - 0.2;
      masteryAfter = masteryBefore - 1;
      errorCountDelta = 1;
      break;
    case 'HARD':
      intervalAfter = intervalBefore * 1.2;
      easeAfter = easeBefore - 0.15;
      masteryAfter = masteryBefore;
      break;
    case 'GOOD':
      intervalAfter = intervalBefore * easeBefore;
      easeAfter = easeBefore;
      masteryAfter = Math.max(masteryBefore, masteryFromInterval(intervalAfter));
      break;
    case 'EASY':
      intervalAfter = intervalBefore * easeBefore * 1.3;
      easeAfter = easeBefore + 0.15;
      masteryAfter = masteryBefore + 1;
      break;
  }

  easeAfter = clamp(round2(easeAfter), EASE_MIN, EASE_MAX);
  masteryAfter = clamp(masteryAfter, MASTERY_MIN, MASTERY_MAX);
  if (grade === 'EASY') {
    masteryAfter = clamp(Math.max(masteryAfter, masteryFromInterval(intervalAfter)), MASTERY_MIN, MASTERY_MAX);
  }
  intervalAfter = round2(intervalAfter);

  return {
    grade,
    intervalBefore: round2(intervalBefore),
    intervalAfter,
    easeFactorBefore: round2(easeBefore),
    easeFactorAfter: easeAfter,
    masteryLevelBefore: masteryBefore,
    masteryLevelAfter: masteryAfter,
    errorCountDelta,
    nextReviewAt: new Date(now.getTime() + intervalAfter * 24 * 60 * 60 * 1000),
  };
}

/**
 * 困难词池判定（§4.2）：连续 2 次 AGAIN 进入困难词池。
 * `recentGrades` 为该词最近的评分序列（新 → 旧）。
 */
export function isInDifficultPool(recentGrades: string[]): boolean {
  return recentGrades.length >= 2 && recentGrades[0] === 'AGAIN' && recentGrades[1] === 'AGAIN';
}
