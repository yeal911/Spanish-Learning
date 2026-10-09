/**
 * EXAMINER（确定性实现，§3.1 / §4 阶段 2 / §11）。
 *
 * 设计文档明确规定：动词变位填空"直接由字典变位表确定性生成"，
 * 释义与变位是确定性数据、不走 LLM。因此本阶段 Examiner 全部
 * 由字典数据出题（§4 阶段 2 四题型轮换）：
 * - CLOZE        变位填空（仅带变位表的动词，§3.1 级别-时态映射）
 * - TRANSLATION  中英释义 → 西语原词
 * - LISTENING    TTS 播报西语原词 → 选释义（音频由前端 Web Speech API 合成，
 *                选项为确定性干扰项；expectedAnswer = 对应 locale 的释义）
 * - SENTENCE     造句（答案须包含该词；动词接受变位表任意形式）
 * 不产生 LLM 调用，也不依赖 LlmCallLog。
 *
 * 确定性约束：同一 (词条, 题型, 级别, locale) 生成的题目与答案恒定，
 * submit-practice 时无需存储题目即可重算正确答案。
 *
 * 题型轮换：按该词累计复习次数在可用题型中轮换；与最近一次题型不同
 * （困难词池 §4.2 的"强制换题型"由此统一覆盖）。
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

/** §4 阶段 2 四题型（轮换池）。 */
export const EXERCISE_TYPES: ExerciseType[] = ['CLOZE', 'TRANSLATION', 'LISTENING', 'SENTENCE'];

/** 该词可出的题型：CLOZE 仅限带变位表的动词，其余题型全部词条可出。 */
export function eligibleExerciseTypes(entry: VocabEntry): ExerciseType[] {
  return parseConjugations(entry) ? EXERCISE_TYPES : ['TRANSLATION', 'LISTENING', 'SENTENCE'];
}

/**
 * 题型轮换（§4 阶段 2）：按累计复习次数在可用题型中轮换；
 * 有最近题型记录时强制换题型（覆盖 §4.2 困难词池规则）。
 */
export function pickExerciseType(
  entry: VocabEntry,
  reviewCount: number,
  lastType?: ExerciseType,
): ExerciseType {
  const eligible = eligibleExerciseTypes(entry);
  let type = eligible[reviewCount % eligible.length];
  if (lastType && type === lastType) {
    type = eligible[(eligible.indexOf(type) + 1) % eligible.length];
  }
  return type;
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
const LISTENING_INSTRUCTION: Record<string, string> = {
  'zh-CN': '听音频，选择释义',
  en: 'Listen and choose the meaning',
  es: 'Escucha y elige el significado',
};
const SENTENCE_INSTRUCTION: Record<string, string> = {
  'zh-CN': '用该词造一个西语句子',
  en: 'Make a Spanish sentence with',
  es: 'Haz una frase en español con',
};

const instructionFor = (templates: Record<string, string>, locale: string): string =>
  templates[locale] ?? templates.en;

/** LISTENING 考察的释义（按 locale：zh-CN 取中文释义，其余取英文释义）。 */
export function listeningMeaning(
  entry: Pick<VocabEntry, 'translationZh' | 'translationEn'>,
  locale: string,
): string {
  return locale === 'zh-CN' ? entry.translationZh : entry.translationEn;
}

/**
 * 为一个到期词确定性生成微练习（§4 四题型）。
 * - CLOZE 仅限带变位表的动词（固定考察 "él" 人称，级别内首个可用时态）；
 *   无变位表时回退 TRANSLATION（调用方已按 eligible 轮换，此处仅兜底）。
 * - LISTENING 的 expectedAnswer 为 locale 对应释义（前端 Web Speech API 播报原词）。
 * - SENTENCE 的 expectedAnswer 为原词（判分走"包含该词"口径，见 gradeExerciseAnswer）。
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
    options: null,
  };

  const conj = parseConjugations(entry);
  if (exerciseType === 'CLOZE' && conj) {
    const tense = tensesForLevel(level).find((t) => conj.tenses[t]) ?? Object.keys(conj.tenses)[0];
    const forms = conj.tenses[tense];
    const expected = forms['él'];
    const instruction = instructionFor(CLOZE_INSTRUCTION, locale);
    return {
      ...base,
      exerciseType: 'CLOZE',
      prompt: `${instruction}: él (${conj.infinitive}) ___ [${tense}]`,
      expectedAnswer: expected,
    };
  }

  if (exerciseType === 'LISTENING') {
    // 原词由前端 Web Speech API（es-ES）播报；题干不显示原词文本，避免泄题
    return {
      ...base,
      exerciseType: 'LISTENING',
      prompt: instructionFor(LISTENING_INSTRUCTION, locale),
      expectedAnswer: listeningMeaning(entry, locale),
    };
  }

  if (exerciseType === 'SENTENCE') {
    const meaning = listeningMeaning(entry, locale);
    return {
      ...base,
      exerciseType: 'SENTENCE',
      prompt: `${instructionFor(SENTENCE_INSTRUCTION, locale)}: ${entry.word} (${meaning})`,
      expectedAnswer: entry.word,
    };
  }

  const instruction = instructionFor(TRANSLATION_INSTRUCTION, locale);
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
    options: ex.options,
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

/** 小写化并去除标点/多余空白（SENTENCE 判分用归一化）。 */
const normalizeSpanish = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[¿¡.,!?;:()"“”'’-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isSpanishLetter = (c: string): boolean => /[a-záéíóúüñ]/.test(c);

/** 归一化文本中是否出现完整词形 target（前后均为非字母字符，避免 "carta" 命中 "cartas"）。 */
function containsWordForm(answer: string, target: string): boolean {
  const a = normalizeSpanish(answer);
  const t = normalizeSpanish(target);
  if (!a || !t) return false;
  let idx = a.indexOf(t);
  while (idx !== -1) {
    const before = idx > 0 ? a[idx - 1] : ' ';
    const after = idx + t.length < a.length ? a[idx + t.length] : ' ';
    if (!isSpanishLetter(before) && !isSpanishLetter(after)) return true;
    idx = a.indexOf(t, idx + 1);
  }
  return false;
}

/** 造句题可接受的词形集合：原词（去冠词）+ 动词变位表全部形式。 */
export function sentenceAcceptableForms(entry: VocabEntry): string[] {
  const forms = new Set<string>([entry.word.replace(/^(el|la|los|las)\s+/, '')]);
  const conj = parseConjugations(entry);
  if (conj) {
    for (const tenseForms of Object.values(conj.tenses)) {
      for (const form of Object.values(tenseForms)) forms.add(form);
    }
  }
  return [...forms];
}

/**
 * SENTENCE 造句判分（确定性，零 LLM）：
 * 句子须包含该词（动词接受变位表任意形式，名词去冠词亦可），且至少两个词。
 */
export function isSentenceAnswerValid(entry: VocabEntry, userAnswer: string): boolean {
  const tokens = normalizeSpanish(userAnswer).split(' ').filter(Boolean);
  if (tokens.length < 2) return false;
  return sentenceAcceptableForms(entry).some((form) => containsWordForm(userAnswer, form));
}

/** 微练习判分入口（submit-practice 与生成口径一致地重算）。 */
export function gradeExerciseAnswer(
  entry: VocabEntry,
  exerciseType: ExerciseType,
  expectedAnswer: string,
  userAnswer: string,
): boolean {
  if (exerciseType === 'SENTENCE') return isSentenceAnswerValid(entry, userAnswer);
  return isAnswerCorrect(expectedAnswer, userAnswer);
}

/** LISTENING 选义的确定性干扰项池（同词性、按 id 稳定抽取）。 */
async function listeningDistractors(entry: VocabEntry, locale: string, count = 3): Promise<string[]> {
  const pool = await prisma.vocabEntry.findMany({
    where: { isActive: true, wordType: entry.wordType, id: { not: entry.id } },
    select: { id: true, translationZh: true, translationEn: true },
    orderBy: { id: 'asc' },
    take: 60,
  });
  if (pool.length === 0) return [];

  const meanings = new Set<string>();
  const step = Math.max(1, Math.floor(pool.length / count));
  for (let i = 0; i < pool.length && meanings.size < count; i++) {
    // 以 (词条 id × 步长) 偏移的确定性游走：同一条目每次抽取结果一致
    const candidate = pool[(entry.id * step + i * step) % pool.length];
    meanings.add(listeningMeaning(candidate, locale));
  }
  return [...meanings].slice(0, count);
}

/**
 * 检索到期词并生成微练习（阶段 2，§4 四题型轮换）。
 *
 * - 到期条件：nextReviewAt <= now（UTC，§10.2）
 * - 困难词池（连续 2 次 AGAIN）优先（§4.2）
 * - 题型按累计复习次数轮换，且与该词最近一次题型不同（§4 阶段 2 / §4.2）
 * - LISTENING 附确定性释义选项（含 3 个干扰项）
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

  // 每个到期词的完整复习历史：困难词池判定（近 2 次评分）、
  // 最近题型（强制换题型）与累计次数（题型轮换基数）
  const logs = await prisma.vocabReviewLog.findMany({
    where: { userId, vocabId: { in: due.map((d) => d.id) } },
    orderBy: { createdAt: 'desc' },
    select: { vocabId: true, grade: true, exerciseType: true },
  });
  const gradesByVocab = new Map<number, string[]>();
  const lastTypeByVocab = new Map<number, ExerciseType>();
  const reviewCountByVocab = new Map<number, number>();
  for (const log of logs) {
    const grades = gradesByVocab.get(log.vocabId) ?? [];
    if (grades.length < 2) grades.push(log.grade);
    gradesByVocab.set(log.vocabId, grades);
    if (!lastTypeByVocab.has(log.vocabId) && log.exerciseType) {
      lastTypeByVocab.set(log.vocabId, log.exerciseType as ExerciseType);
    }
    reviewCountByVocab.set(log.vocabId, (reviewCountByVocab.get(log.vocabId) ?? 0) + 1);
  }

  const difficult = due.filter((d) => isInDifficultPool(gradesByVocab.get(d.id) ?? []));
  const normal = due.filter((d) => !isInDifficultPool(gradesByVocab.get(d.id) ?? []));

  const exercises: SrsExercise[] = [];
  for (const uv of [...difficult, ...normal]) {
    if (exercises.length >= max) break;
    const type = pickExerciseType(
      uv.vocabEntry,
      reviewCountByVocab.get(uv.id) ?? 0,
      lastTypeByVocab.get(uv.id),
    );
    const exercise = buildExercise(uv, uv.vocabEntry, type, level, locale);
    if (type === 'LISTENING') {
      const correct = exercise.expectedAnswer;
      const distractors = await listeningDistractors(uv.vocabEntry, locale);
      const options = [correct, ...distractors.filter((d) => d !== correct).slice(0, 3)];
      // 确定性乱序：按 (vocabId + 选项下标) 旋转，同一题每次展示顺序一致
      const rotate = uv.id % options.length;
      exercise.options = [...options.slice(rotate), ...options.slice(0, rotate)];
    }
    exercises.push(exercise);
  }
  return exercises;
}
