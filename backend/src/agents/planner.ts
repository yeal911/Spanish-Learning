/**
 * PLANNER（简化调度，本阶段实现）。
 *
 * 按 issue 约定：currentLevel + TODO 线性选 Topic（大纲 sortOrder 顺序推进）。
 * 多信号加权调度（复习积压 / 弱点匹配 / 兴趣 / catch-up，§5 / §4.1）
 * 在 [POLA-49-3] 实现，届时替换本模块的选 Topic 策略。
 *
 * 选题顺序：
 * 1. 当前级别中 status = IN_PROGRESS 的、sortOrder 最小的 Topic
 *    （继续未完成的 Topic —— 保证会话内刷新 / 次日补课不跳题）；
 * 2. 否则 status = TODO（或无进度记录）的最小 sortOrder Topic（线性推进）；
 * 3. 否则（该级别已全部完成）回退到该级别第一个 Topic。
 */
import { AppError } from '../lib/errors';
import prisma from '../lib/prisma';
import type { Topic, User } from '@prisma/client';

export async function selectDailyTopic(user: User): Promise<Topic> {
  const topics = await prisma.topic.findMany({
    where: { level: user.currentLevel },
    orderBy: { sortOrder: 'asc' },
  });
  if (topics.length === 0) {
    throw new AppError('TOPIC_NOT_FOUND', { level: user.currentLevel });
  }

  const progresses = await prisma.userTopicProgress.findMany({
    where: { userId: user.id, topicId: { in: topics.map((t) => t.id) } },
  });
  const statusByTopic = new Map(progresses.map((p) => [p.topicId, p.status]));

  const pickBy = (accept: (status: string | undefined) => boolean): Topic | undefined =>
    topics.find((t) => accept(statusByTopic.get(t.id)));

  return (
    pickBy((s) => s === 'IN_PROGRESS') ??
    pickBy((s) => s === undefined || s === 'TODO') ??
    topics[0]
  );
}
