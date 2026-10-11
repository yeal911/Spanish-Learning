/**
 * 四阶段学习流程 —— 阶段 1-3 组装（§4 / §9.3 GET /api/v1/student/daily-task）。
 *
 * 1. PLANNER 多信号调度选 Topic（§5 加权公式）+ catch-up 判定（§4.1）
 * 2. TopicVocab 字典词条 → 输入卡片（双语释义 + 字典变位，确定性数据）
 * 3. 新词首次入 SRS 词库（nextReviewAt = now，当日微练即可检索）
 * 4. EXAMINER 到期词微练（困难词池优先；新词与到期旧词穿插，§5 interleaving）
 * 5. TUTOR 生成实用句型 + 情景问题（LLM / 离线回退），经 ContentCache 缓存（§7）
 * 6. 落 SESSION_START 事件（含 catchUpMode 标记，供补课恢复判定）、推进 UserTopicProgress
 *
 * catch-up 模式（§4.1）：只排到期复习、不学新 Topic —— 输入卡片与情景问题
 * 置空，复习量按每日目标时长裁剪（由 Planner 给出 reviewExerciseLimit）。
 */
import type { User } from '@prisma/client';
import prisma from '../lib/prisma';
import { localDayStartUtc, utcNow } from '../utils/datetime';
import { resolveLocalized } from '../utils/localized';
import {
  parseConjugations,
  pickDueExercises,
  tensesForLevel,
  toExerciseView,
} from '../agents/examiner';
import { planDailySchedule } from '../agents/planner';
import { runTutor } from '../agents/tutor';
import type { InputCard, InputCardConjugation, InputCardVocab } from '../agents/types';
import type { SrsExerciseView } from '../agents/types';

export interface DailyTaskResponse {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  /** Topic 多语说明（POLA-94）：按 User.locale 解析 descriptionLocal，缺失回退另一语言，再缺失为 null */
  topicDescription: string | null;
  grammarFocus: string | null;
  inputCard: InputCard;
  srsReview: SrsExerciseView[];
  scenarioQuestion: string;
}

export async function buildDailyTask(user: User): Promise<DailyTaskResponse> {
  const now = utcNow();

  // 阶段 1：PLANNER 多信号调度（§5）+ catch-up 判定（§4.1）
  const schedule = await planDailySchedule(user, now);
  const topic = schedule.topic;

  // catch-up：只排到期复习，不学新 Topic（§4.1）
  if (schedule.catchUpMode) {
    const exercises = await pickDueExercises(
      user.id,
      user.currentLevel,
      user.locale,
      schedule.reviewExerciseLimit,
      now,
    );
    await recordSessionStart(user, topic, now, true);
    return {
      date: localDayStartUtc(now, user.timezone).toISOString(),
      catchUpMode: true,
      topicId: topic.id,
      topicTitle: topic.title,
      topicDescription: resolveLocalized(topic.descriptionLocal, user.locale),
      grammarFocus: topic.grammarFocus,
      inputCard: { vocab: [], conjugation: null, goldenPhrase: '' },
      srsReview: exercises.map(toExerciseView),
      scenarioQuestion: '',
    };
  }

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
  const existing = await prisma.userVocabulary.findMany({
    where: { userId: user.id, vocabEntryId: { in: entries.map((e) => e.id) } },
    select: { vocabEntryId: true },
  });
  const knownEntryIds = new Set(existing.map((v) => v.vocabEntryId));
  for (const entry of entries) {
    await prisma.userVocabulary.upsert({
      where: { userId_vocabEntryId: { userId: user.id, vocabEntryId: entry.id } },
      update: {},
      create: { userId: user.id, vocabEntryId: entry.id, topicId: topic.id, nextReviewAt: now },
    });
  }
  const newEntryIds = new Set(entries.filter((e) => !knownEntryIds.has(e.id)).map((e) => e.id));

  // 阶段 2：EXAMINER 到期词微练（困难词池优先；题量由 Planner 按调度规则给出）
  const exercises = await pickDueExercises(
    user.id,
    user.currentLevel,
    user.locale,
    schedule.reviewExerciseLimit,
    now,
  );

  // §5 interleaving：新词（刚入词库、nextReviewAt = now）与到期旧词在
  // Review 环节交替排布，避免"先刷完旧词再见新词"的割裂感。
  const interleaved = interleaveExercises(exercises, newEntryIds);

  // 阶段 3：TUTOR 情景问题（结合兴趣与 Top-3 弱点），经 ContentCache 缓存（§7）
  const tutor = await runTutor(user, topic, vocab, schedule.weakTags);

  await recordSessionStart(user, topic, now, false);

  return {
    date: localDayStartUtc(now, user.timezone).toISOString(),
    catchUpMode: false,
    topicId: topic.id,
    topicTitle: topic.title,
    topicDescription: resolveLocalized(topic.descriptionLocal, user.locale),
    grammarFocus: topic.grammarFocus,
    inputCard: {
      vocab,
      conjugation,
      goldenPhrase: tutor.goldenPhrase,
    },
    srsReview: interleaved.map(toExerciseView),
    scenarioQuestion: tutor.scenarioQuestion,
  };
}

/**
 * 新旧词穿插：按"旧 → 新 → 旧 → 新"交替重排（各自保持原有顺序：
 * 旧词困难池优先 / nextReviewAt 升序，新词按字典序）。
 */
export function interleaveExercises<T extends { vocabEntryId: number }>(
  exercises: T[],
  newEntryIds: Set<number>,
): T[] {
  const oldOnes = exercises.filter((e) => !newEntryIds.has(e.vocabEntryId));
  const newOnes = exercises.filter((e) => newEntryIds.has(e.vocabEntryId));
  if (oldOnes.length === 0 || newOnes.length === 0) return exercises;
  const result: T[] = [];
  let oi = 0;
  let ni = 0;
  while (oi < oldOnes.length || ni < newOnes.length) {
    if (oi < oldOnes.length) result.push(oldOnes[oi++]);
    if (ni < newOnes.length) result.push(newOnes[ni++]);
  }
  return result;
}

/** SESSION_START 事件（catchUpMode 标记供 §4.1 补课恢复判定）。 */
async function recordSessionStart(user: User, topic: { id: number; title: string }, now: Date, catchUpMode: boolean) {
  await prisma.userTopicProgress.upsert({
    where: { userId_topicId: { userId: user.id, topicId: topic.id } },
    update: { status: 'IN_PROGRESS', lastStudied: now },
    create: { userId: user.id, topicId: topic.id, status: 'IN_PROGRESS', lastStudied: now },
  });
  await prisma.learningEvent.create({
    data: {
      userId: user.id,
      type: 'SESSION_START',
      payload: JSON.stringify({ topicId: topic.id, topicTitle: topic.title, catchUpMode }),
    },
  });
}
