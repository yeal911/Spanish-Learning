/**
 * EXAMINER（确定性实现，§3.1 / §11）。
 *
 * 设计文档明确规定：动词变位填空"直接由字典变位表确定性生成"，
 * 释义与变位是确定性数据、不走 LLM。因此本阶段 Examiner 全部
 * 由字典数据出题（CLOZE 变位填空 / TRANSLATION 中英→西），
 * 不产生 LLM 调用，也不依赖 LlmCallLog。
 *
 * 确定性约束：同一 (词条, 题型, 级别) 生成的题目与答案恒定，
 * submit-practice 时无需存储题目即可重算正确答案。
 *
 * 困难词池（§4.2）：连续 2 次 AGAIN 的词优先抽取，并强制换题型。
 */
import type { UserVocabulary, VocabEntry } from '@prisma/client';
import prisma from '../lib/prisma';
import { isInDifficultPool } from '../services/srs';
import type { ExerciseType, SrsExercise, SrsExerciseView } from './types';

/** §3.1 级别-时态映射（按顺序取第一个字典中存在的时态，避免超纲）。 */
const TENSES_BY_LEVEL: Record<string, string[]> = {
  A1: ['PRESENTE'],
  A2: ['PRESENTE', 'PRETERITO', 'FUTURO'],
  B1: ['PRESENTE', 'PRETERITO', 'FUTURO', 'IMPERFECTO', 'CONDICIONAL'],
};
const TENSES_ALL = ['PRESENTE', 'PRETERITO', 'IMPERFECTO', 'FUTURO', 'CONDICIONAL', 'SUBJUNTIVO'];

export function tensesForLevel(level: string): string[] {
  return TENSES_BY_LEVEL[level] ?? TENSES_ALL;
}

/** 解析 VocabEntry.conjugations JSON（无变位表或解析失败返回 null）。 */
export function parseConjugations(entry: VocabEntry): {
  infinitive: string;
  tenses: Record<string, Record<string, string>>;
} | null {
  if (entry.wordType !== 'VERB' || !entry.conjugations) return null;
  try {
    const parsed = JSON.parse(entry.conjugations) as {
      infinitive?: string;
      tenses?: Record<string, Record<string, string>>;
    };
    if (!parsed.tenses) return null;
    return { infinitive: parsed.infinitive ?? entry.word, tenses: parsed.tenses };
  } catch {
    return null;
  }
}

/** 题干指令模板（模拟 Examiner 按 locale 出题，§11；非 UI 文案）。 */
const CLOZE_INSTRUCTION: Record<string, string> = {
  'zh-CN': '补全动词变位',
  en: 'Conjugate the verb',
  es: 'Conjuga el verbo',
};
const TRANSLATION_INSTRUCTION: Record<string, string> = {
  'zh-CN': '用西语表达',
  en: 'Say it in Spanish',
  es: 'Dilo en español',
};

/**
 * 为一个到期词确定性生成微练习。
 * CLOZE 仅限带变位表的动词（固定考察 "él" 人称，级别内首个可用时态）；
 * 其余词条用 TRANSLATION（字典双释义 → 西语原词）。
 */
export function buildExercise(
  uv: UserVocabulary,
  entry: VocabEntry,
  exerciseType: ExerciseType,
  level: string,
  locale: string,
): SrsExercise {
  const base = {
    vocabId: uv.id,
    vocabEntryId: entry.id,
    word: entry.word,
    translationZh: entry.translationZh,
    translationEn: entry.translationEn,
    audioUrl: null,
  };

  const conj = parseConjugations(entry);
  if (exerciseType === 'CLOZE' && conj) {
    const tense = tensesForLevel(level).find((t) => conj.tenses[t]) ?? Object.keys(conj.tenses)[0];
    const forms = conj.tenses[tense];
    const expected = forms['él'];
    const instruction = CLOZE_INSTRUCTION[locale] ?? CLOZE_INSTRUCTION.en;
    return {
      ...base,
      exerciseType: 'CLOZE',
      prompt: `${instruction}: él (${conj.infinitive}) ___ [${tense}]`,
      expectedAnswer: expected,
    };
  }

  const instruction = TRANSLATION_INSTRUCTION[locale] ?? TRANSLATION_INSTRUCTION.en;
  return {
    ...base,
    exerciseType: 'TRANSLATION',
    prompt: `${instruction}: ${entry.translationZh} / ${entry.translationEn}`,
    expectedAnswer: entry.word,
  };
}

/** 该词在当前级别下可用的默认题型（动词 → CLOZE，其余 → TRANSLATION）。 */
export function defaultExerciseType(entry: VocabEntry): ExerciseType {
  return entry.wordType === 'VERB' && entry.conjugations ? 'CLOZE' : 'TRANSLATION';
}

/** 客户端视角（§9.3 srsReview[]，剥离答案）。 */
export function toExerciseView(ex: SrsExercise): SrsExerciseView {
  return {
    vocabId: ex.vocabId,
    word: ex.word,
    translationZh: ex.translationZh,
    translationEn: ex.translationEn,
    exerciseType: ex.exerciseType,
    prompt: ex.prompt,
    audioUrl: ex.audioUrl,
  };
}

/**
 * 微练习作答正误判定（确定性重算，无需存储题目）。
 *
 * 归一化：大小写 / 首尾标点 / 空白；带冠词的名词答案同时接受去冠词形式
 * （"la carta" ≡ "carta"）。重音符号不归一化 —— 拼写准确性是考察点之一。
 */
export function isAnswerCorrect(expectedAnswer: string, userAnswer: string): boolean {
  const normalize = (s: string) =>
    s.trim().toLowerCase().replace(/[.!?¿¡,;:]+$/g, '').replace(/\s+/g, ' ');
  const expected = normalize(expectedAnswer);
  const actual = normalize(userAnswer);
  if (!actual) return false;
  if (actual === expected) return true;
  const bareExpected = expected.replace(/^(el|la|los|las)\s+/, '');
  return bareExpected !== expected && actual === bareExpected;
}

/**
 * 检索到期词并生成微练习（阶段 2）。
 *
 * - 到期条件：nextReviewAt <= now（UTC，§10.2）
 * - 困难词池（连续 2 次 AGAIN）优先，且强制换题型（§4.2）
 * - 其余按 nextReviewAt 升序；每次任务最多 `max` 题（1-2 道，§4）
 */
export async function pickDueExercises(
  userId: number,
  level: string,
  locale: string,
  max: number,
  now: Date,
): Promise<SrsExercise[]> {
  const due = await prisma.userVocabulary.findMany({
    where: { userId, nextReviewAt: { lte: now } },
    include: { vocabEntry: true },
    orderBy: { nextReviewAt: 'asc' },
    take: 20,
  });
  if (due.length === 0) return [];

  // 每个到期词最近 2 次评分（困难词池判定）与最近一次题型（强制换题型）
  const recentLogs = await prisma.vocabReviewLog.findMany({
    where: { userId, vocabId: { in: due.map((d) => d.id) } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const gradesByVocab = new Map<number, string[]>();
  const lastTypeByVocab = new Map<number, ExerciseType>();
  for (const log of recentLogs) {
    const grades = gradesByVocab.get(log.vocabId) ?? [];
    if (grades.length < 2) grades.push(log.grade);
    gradesByVocab.set(log.vocabId, grades);
    if (!lastTypeByVocab.has(log.vocabId) && log.exerciseType) {
      lastTypeByVocab.set(log.vocabId, log.exerciseType as ExerciseType);
    }
  }

  const difficult = due.filter((d) => isInDifficultPool(gradesByVocab.get(d.id) ?? []));
  const normal = due.filter((d) => !isInDifficultPool(gradesByVocab.get(d.id) ?? []));

  const exercises: SrsExercise[] = [];
  for (const uv of [...difficult, ...normal]) {
    if (exercises.length >= max) break;
    let type = defaultExerciseType(uv.vocabEntry);
    if (difficult.includes(uv)) {
      const lastType = lastTypeByVocab.get(uv.id);
      // 强制换题型：变位填空 ↔ 中译西（非动词无变位表，只能保持翻译题）
      if (lastType === 'CLOZE') type = 'TRANSLATION';
      else if (lastType === 'TRANSLATION' && uv.vocabEntry.wordType === 'VERB' && uv.vocabEntry.conjugations) {
        type = 'CLOZE';
      }
    }
    exercises.push(buildExercise(uv, uv.vocabEntry, type, level, locale));
  }
  return exercises;
}
