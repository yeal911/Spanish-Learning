/**
 * PLANNER（多信号加权调度，§5 / §4.1）。
 *
 * priority(topic) =
 *     w1 × dueReviewPressure      // 该 Topic 关联到期词占比（积压 > 30 词时全局复习优先）
 *   + w2 × weaknessMatch          // Topic.errorTagKeys 与学生 Top-3 弱点标签的重合度
 *   + w3 × sequenceBonus          // 大纲 sortOrder 顺序性（保持课程结构感）
 *   + w4 × interestMatch          // 学生 interests 命中度
 *
 * 全局规则（§5）：
 * - 到期复习积压 > 30 词 → 当日以复习为主、新 Topic 最多 1 个
 *   （本系统单日本就只推进 1 个新 Topic，此时加大复习量并提高 w1 权重）。
 * - catch-up（§4.1）：超过 3 天未学进入补课模式 —— 只排到期复习、不学新
 *   Topic，复习量按每日目标时长裁剪；连续完成 2 天 catch-up 后恢复正常调度。
 *
 * Prompt 注入上下文（§5）：{username} / {currentLevel} / {topWeakTags} /
 * {dueReviewCount} / {catchUpMode} 由本模块产出。
 */
import type { Topic, User } from '@prisma/client';
import { AppError } from '../lib/errors';
import prisma from '../lib/prisma';
import { addDaysUtc, localDateKeyInZone, localDayStartUtc, utcNow } from '../utils/datetime';
import { topWeakTags } from '../services/weakness';

/** §5 加权公式权重（积压 > 30 词时切换为 REVIEW_PRIORITY 权重组）。 */
export const PLANNER_WEIGHTS = { w1: 0.35, w2: 0.3, w3: 0.2, w4: 0.15 } as const;
export const PLANNER_WEIGHTS_REVIEW_PRIORITY = { w1: 0.7, w2: 0.15, w3: 0.1, w4: 0.05 } as const;

/** §5 全局规则阈值：到期积压超过该词数 → 当日以复习为主。 */
export const REVIEW_BACKLOG_THRESHOLD = 30;
/** §4.1：超过该天数未学习 → 进入 catch-up 补课模式。 */
export const CATCH_UP_ABSENT_DAYS = 3;
/** §4.1：连续完成该天数 catch-up 后恢复正常调度。 */
export const CATCH_UP_RECOVERY_DAYS = 2;

export interface DailySchedule {
  /** 当日推进的 Topic（catch-up 只复习时仍返回，供事件流与进度关联）。 */
  topic: Topic;
  /** §4.1 补课模式：只排到期复习，不学新 Topic。 */
  catchUpMode: boolean;
  /** 当前到期复习词总数（全局，Prompt 上下文 {dueReviewCount}）。 */
  dueReviewCount: number;
  /** 到期积压 > 30 词：当日以复习为主（复习量加大、新内容压缩）。 */
  reviewPriority: boolean;
  /** 当日微练题量上限（catch-up 按每日目标时长裁剪，§4.1）。 */
  reviewExerciseLimit: number;
  /** 学生 Top-3 弱点标签（Prompt 上下文 {topWeakTags}）。 */
  weakTags: { key: string; weaknessScore: number }[];
}

/** 各候选 Topic 的信号与加权分（可解释、可单测）。 */
export interface TopicScore {
  topicId: number;
  dueReviewPressure: number;
  weaknessMatch: number;
  sequenceBonus: number;
  interestMatch: number;
  priority: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

function parseJsonArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** interestMatch：学生 interests（逗号分隔）与 Topic 标题/本地标题/语法点的命中度。 */
export function computeInterestMatch(topic: Topic, interests: string[]): number {
  if (interests.length === 0) return 0;
  const haystack = [topic.title, ...parseJsonArray(topic.titleLocal), topic.grammarFocus ?? '']
    .join(' ')
    .toLowerCase();
  if (!haystack) return 0;
  const hits = interests.filter((i) => i && haystack.includes(i.toLowerCase())).length;
  return clamp01(hits / interests.length);
}

/** weaknessMatch：Topic.errorTagKeys 与 Top-3 弱点标签的重合度（0-1）。 */
export function computeWeaknessMatch(topic: Topic, weakTagKeys: string[]): number {
  if (weakTagKeys.length === 0) return 0;
  const topicTags = parseJsonArray(topic.errorTagKeys);
  if (topicTags.length === 0) return 0;
  const hits = topicTags.filter((t) => weakTagKeys.includes(t)).length;
  return clamp01(hits / weakTagKeys.length);
}

/**
 * §4.1 catch-up 判定：
 * - 进入：距最近一次学习超过 3 天（按 User.timezone 日界；从未学过的新生不适用）。
 * - 恢复：连续完成 2 天 catch-up（以 SESSION_START 事件 payload.catchUpMode 与
 *   当日是否存在 DailyLog 共同判定"完成"）后恢复正常调度。
 * - 兜底：catch-up 但无任何到期复习 → 回退正常调度（避免产出空任务）。
 */
export async function resolveCatchUpMode(user: User, now: Date, dueReviewCount: number): Promise<boolean> {
  const recentLogs = await prisma.dailyLog.findMany({
    where: { userId: user.id },
    orderBy: { date: 'desc' },
    take: 30,
    select: { date: true },
  });
  // 从未学习过：无积压概念，正常调度
  if (recentLogs.length === 0) return false;

  const studiedDays = new Set(recentLogs.map((l) => localDateKeyInZone(l.date, user.timezone)));
  const todayKey = localDateKeyInZone(now, user.timezone);

  // 进入条件：距最近一个学习日超过 3 天
  let daysSinceLastStudy = 0;
  for (let i = 1; i <= 60; i++) {
    if (studiedDays.has(localDateKeyInZone(addDaysUtc(localDayStartUtc(now, user.timezone), -i), user.timezone))) {
      daysSinceLastStudy = i;
      break;
    }
  }
  if (daysSinceLastStudy > CATCH_UP_ABSENT_DAYS) return dueReviewCount > 0;

  // 恢复条件：最近一个学习日起连续完成的 catch-up 天数 ≥ 2 → 正常调度；
  // 只完成 1 天（且该学习日就是今天或昨天，补课连续性未断）→ 继续补课
  const catchUpEvents = await prisma.learningEvent.findMany({
    where: { userId: user.id, type: 'SESSION_START' },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { createdAt: true, payload: true },
  });
  const catchUpDays = new Set(
    catchUpEvents
      .map((e) => {
        let flag = false;
        try {
          flag = (JSON.parse(e.payload) as { catchUpMode?: boolean }).catchUpMode === true;
        } catch {
          flag = false;
        }
        return { dayKey: localDateKeyInZone(e.createdAt, user.timezone), flag };
      })
      .filter((p) => p.flag)
      .map((p) => p.dayKey),
  );
  if (catchUpDays.size === 0) return false;

  // 从最近一个学习日向前数连续 catch-up 完成天数
  let lastStudyKey: string | null = null;
  for (let i = 0; i <= 60; i++) {
    const key = localDateKeyInZone(addDaysUtc(localDayStartUtc(now, user.timezone), -i), user.timezone);
    if (studiedDays.has(key)) {
      lastStudyKey = key;
      break;
    }
  }
  if (!lastStudyKey) return dueReviewCount > 0;

  let consecutive = 0;
  let cursor = lastStudyKey;
  while (studiedDays.has(cursor) && catchUpDays.has(cursor)) {
    consecutive++;
    const [y, m, d] = cursor.split('-').map(Number);
    cursor = localDateKeyInZone(new Date(Date.UTC(y, m - 1, d - 1)), user.timezone);
  }
  if (consecutive >= CATCH_UP_RECOVERY_DAYS) return false;
  // 补课进行中且连续性未断（最近学习日是今天或昨天）→ 继续补课
  const dayDiff = Math.round(
    (localDayStartUtc(now, user.timezone).getTime() -
      Date.UTC(Number(lastStudyKey.slice(0, 4)), Number(lastStudyKey.slice(5, 7)) - 1, Number(lastStudyKey.slice(8, 10)))) /
      (24 * 60 * 60 * 1000),
  );
  if (dayDiff <= 1 && dueReviewCount > 0) return true;
  return false;
}

/**
 * 多信号加权选题（§5）。候选 = 当前级别的全部 Topic；
 * 已完成（COMPLETED）的 Topic 仅在无未完成候选时兜底复用。
 */
export async function scoreTopics(
  user: User,
  topics: Topic[],
  weakTagKeys: string[],
  dueCountByTopic: Map<number, number>,
  totalDue: number,
  reviewPriority: boolean,
): Promise<TopicScore[]> {
  const interests = (user.interests ?? '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
  const weights = reviewPriority ? PLANNER_WEIGHTS_REVIEW_PRIORITY : PLANNER_WEIGHTS;

  const progresses = await prisma.userTopicProgress.findMany({
    where: { userId: user.id, topicId: { in: topics.map((t) => t.id) } },
    select: { topicId: true, status: true },
  });
  const statusByTopic = new Map(progresses.map((p) => [p.topicId, p.status]));

  const inProgress = topics.filter((t) => statusByTopic.get(t.id) === 'IN_PROGRESS');
  const open = topics.filter((t) => {
    const s = statusByTopic.get(t.id);
    return s === undefined || s === 'TODO';
  });
  // 候选池：未完成 Topic（进行中 + 未开始）全部参与加权评分 —— 进行中的
  // Topic 因其词条 nextReviewAt=now 获得 dueReviewPressure 信号，天然倾向
  // "继续未完成的 Topic"（会话内刷新 / 次日补课不跳题）；全部完成时兜底全量。
  const unfinished = [...inProgress, ...open];
  const candidates = unfinished.length > 0 ? unfinished : topics;

  const maxSort = Math.max(...candidates.map((t) => t.sortOrder), 1);
  return candidates
    .map((topic) => {
      const dueForTopic = dueCountByTopic.get(topic.id) ?? 0;
      const dueReviewPressure = totalDue > 0 ? clamp01(dueForTopic / totalDue) : 0;
      const weaknessMatch = computeWeaknessMatch(topic, weakTagKeys);
      const sequenceBonus = clamp01(1 - topic.sortOrder / (maxSort + 1));
      const interestMatch = computeInterestMatch(topic, interests);
      const priority =
        weights.w1 * dueReviewPressure +
        weights.w2 * weaknessMatch +
        weights.w3 * sequenceBonus +
        weights.w4 * interestMatch;
      return {
        topicId: topic.id,
        dueReviewPressure: round3(dueReviewPressure),
        weaknessMatch: round3(weaknessMatch),
        sequenceBonus: round3(sequenceBonus),
        interestMatch: round3(interestMatch),
        priority: round3(priority),
      };
    })
    .sort((a, b) => b.priority - a.priority || a.topicId - b.topicId);
}

/** 复习量裁剪（§4.1）：catch-up 按每日目标时长（分钟 / 3 题）估算，常态 2 题，积压时 4 题。 */
function reviewLimitFor(user: User, catchUpMode: boolean, reviewPriority: boolean): number {
  if (catchUpMode) return Math.max(2, Math.min(8, Math.round(user.dailyGoalMin / 3)));
  return reviewPriority ? 4 : 2;
}

/**
 * 每日调度主入口：产出当日 Topic、catch-up 判定与复习参数。
 * 纯 DB 读取 + 确定性计算，不产生 LLM 调用（§11：PLANNER 低 Temperature 高确定性，
 * 本阶段以确定性公式实现加权调度，Prompt 上下文变量照常产出供注入）。
 */
export async function planDailySchedule(user: User, now: Date = utcNow()): Promise<DailySchedule> {
  const topics = await prisma.topic.findMany({
    where: { level: user.currentLevel },
    orderBy: { sortOrder: 'asc' },
  });
  if (topics.length === 0) {
    throw new AppError('TOPIC_NOT_FOUND', { level: user.currentLevel });
  }

  // 到期词（全局总数 + 按 Topic 分布，dueReviewPressure 信号）
  const dueVocab = await prisma.userVocabulary.findMany({
    where: { userId: user.id, nextReviewAt: { lte: now } },
    select: { topicId: true },
  });
  const totalDue = dueVocab.length;
  const dueCountByTopic = new Map<number, number>();
  for (const uv of dueVocab) {
    if (uv.topicId != null) dueCountByTopic.set(uv.topicId, (dueCountByTopic.get(uv.topicId) ?? 0) + 1);
  }

  const reviewPriority = totalDue > REVIEW_BACKLOG_THRESHOLD;
  const weakTags = await topWeakTags(user.id);
  const catchUpMode = await resolveCatchUpMode(user, now, totalDue);

  const scores = await scoreTopics(
    user,
    topics,
    weakTags.map((w) => w.key),
    dueCountByTopic,
    totalDue,
    reviewPriority,
  );
  const best = scores[0];
  const topic = topics.find((t) => t.id === best.topicId)!;

  return {
    topic,
    catchUpMode,
    dueReviewCount: totalDue,
    reviewPriority,
    reviewExerciseLimit: reviewLimitFor(user, catchUpMode, reviewPriority),
    weakTags,
  };
}
