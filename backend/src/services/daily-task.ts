/**
 * 四阶段学习流程 —— 阶段 1-3 组装（§4 / §9.3 GET /api/v1/student/daily-task）。
 *
 * 1. PLANNER 简化调度选 Topic（多信号调度在 [POLA-49-3]）
 * 2. TopicVocab 字典词条 → 输入卡片（双语释义 + 字典变位，确定性数据）
 * 3. 新词首次入 SRS 词库（nextReviewAt = now，当日微练即可检索）
 * 4. EXAMINER 到期词微练（困难词池优先，最多 2 题）
 * 5. TUTOR 生成实用句型 + 情景问题（LLM / 离线回退）
 * 6. 落 SESSION_START 事件、推进 UserTopicProgress
 */
import type { User } from '@prisma/client';
import prisma from '../lib/prisma';
import { localDayStartUtc, utcNow } from '../utils/datetime';
import {
  parseConjugations,
  pickDueExercises,
  tensesForLevel,
  toExerciseView,
} from '../agents/examiner';
import { selectDailyTopic } from '../agents/planner';
import { runTutor } from '../agents/tutor';
import type { InputCard, InputCardConjugation, InputCardVocab } from '../agents/types';
import { topWeakTags } from './weakness';

export interface DailyTaskResponse {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  grammarFocus: string | null;
  inputCard: InputCard;
  srsReview: ReturnType<typeof toExerciseView>[];
  scenarioQuestion: string;
}

export async function buildDailyTask(user: User): Promise<DailyTaskResponse> {
  const now = utcNow();

  // 阶段 1：PLANNER 简化调度（currentLevel + TODO 线性）
  const topic = await selectDailyTopic(user);

  // 阶段 1 输入卡片：TopicVocab 字典词条（isActive，最多 5 个核心词，§4）
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { topicId: topic.id, vocabEntry: { isActive: true } },
    include: { vocabEntry: true },
    orderBy: { vocabEntryId: 'asc' },
  });
  const entries = topicVocabs.slice(0, 5).map((tv) => tv.vocabEntry);
  const vocab: InputCardVocab[] = entries.map((e) => ({
    vocabEntryId: e.id,
    word: e.word,
    translationZh: e.translationZh,
    translationEn: e.translationEn,
    type: e.wordType,
    gender: e.gender,
    exampleSentence: e.exampleSentence,
  }));

  // 字典变位块：首个带变位表的动词，按级别-时态映射选时态（§3.1）
  let conjugation: InputCardConjugation | null = null;
  const verbEntry = entries.find((e) => parseConjugations(e));
  if (verbEntry) {
    const conj = parseConjugations(verbEntry)!;
    const tense = tensesForLevel(user.currentLevel).find((t) => conj.tenses[t]) ?? Object.keys(conj.tenses)[0];
    conjugation = { verb: conj.infinitive, tense, forms: conj.tenses[tense] };
  }

  // 新词首次学习 → 入 SRS 词库（默认 interval 1 天；nextReviewAt = now，
  // 使当日"温故微练"阶段即可检索到刚学的词，闭环可在单次会话内走通）
  for (const entry of entries) {
    await prisma.userVocabulary.upsert({
      where: { userId_vocabEntryId: { userId: user.id, vocabEntryId: entry.id } },
      update: {},
      create: { userId: user.id, vocabEntryId: entry.id, topicId: topic.id, nextReviewAt: now },
    });
  }

  // 阶段 2：EXAMINER 到期词微练（困难词池优先，最多 2 题）
  const exercises = await pickDueExercises(user.id, user.currentLevel, user.locale, 2, now);

  // 阶段 3：TUTOR 情景问题（结合兴趣与 Top-3 弱点）
  const weakTags = await topWeakTags(user.id);
  const tutor = await runTutor(user, topic, vocab, weakTags);

  // 进程内状态推进：TODO → IN_PROGRESS；SESSION_START 事件流
  await prisma.userTopicProgress.upsert({
    where: { userId_topicId: { userId: user.id, topicId: topic.id } },
    update: { status: 'IN_PROGRESS', lastStudied: now },
    create: { userId: user.id, topicId: topic.id, status: 'IN_PROGRESS', lastStudied: now },
  });
  await prisma.learningEvent.create({
    data: {
      userId: user.id,
      type: 'SESSION_START',
      payload: JSON.stringify({ topicId: topic.id, topicTitle: topic.title }),
    },
  });

  return {
    date: localDayStartUtc(now, user.timezone).toISOString(),
    catchUpMode: false, // catch-up 模式随多信号调度在 [POLA-49-3] 交付（§4.1）
    topicId: topic.id,
    topicTitle: topic.title,
    grammarFocus: topic.grammarFocus,
    inputCard: {
      vocab,
      conjugation,
      goldenPhrase: tutor.goldenPhrase,
    },
    srsReview: exercises.map(toExerciseView),
    scenarioQuestion: tutor.scenarioQuestion,
  };
}
