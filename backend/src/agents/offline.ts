/**
 * 离线确定性回退生成器（仅开发/测试环境使用）。
 *
 * 触发条件：未配置任何 LLM 供应商（LlmProviderConfig 与环境变量均无 Key）。
 * 目的：让四阶段闭环在无 API Key 的环境下可完整走通与验收；
 * 生产环境配置 Key 后自动切换为真实 LLM 调用，本模块不再被命中。
 *
 * 注意：这里的西语学习内容与 locale 讲解模板是对 "Agent 按 locale 生成"
 * （§10.1）的确定性模拟，不是 UI 文案 —— UI 文案仍全部走前端 i18n 键。
 */
import type {
  ArticleAnswer,
  ArticleQuestion,
  ArticleVocabularyItem,
  ArticleVocabularyWordType,
  GraderOutput,
  InputCardVocab,
  ReflectorKnowledgePoint,
  ReflectorOutput,
  ReflectorVocabularyItem,
  ScenarioCorrection,
  SummarizerOutput,
  TutorLlmOutput,
} from './types';
import type { AuthorQuestionDraft } from './author';
import type { VocabEntry } from '@prisma/client';
import type { SrsGrade } from '../services/srs';
import { isAnswerCorrect, parseConjugations } from './examiner';

type Locale = string;

/** 语法讲解模板（按 locale，模拟 SUMMARIZER 的 locale 相关输出）。 */
const EXPLANATIONS: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    GENDER_AGREEMENT: '西语名词有阴阳性，冠词需要与名词保持一致。',
    VERB_CONJ: '西语动词需要按主语人称变位，不能直接使用原形。',
  },
  en: {
    GENDER_AGREEMENT: 'Spanish nouns have gender; the article must agree with the noun.',
    VERB_CONJ: 'Spanish verbs must be conjugated for the subject; the infinitive cannot stand alone.',
  },
  es: {
    GENDER_AGREEMENT: 'Los sustantivos en español tienen género; el artículo debe concordar.',
    VERB_CONJ: 'Los verbos en español deben conjugarse según el sujeto; el infinitivo no puede ir solo.',
  },
};

function explanationFor(locale: string, tagKey: string): string {
  return (
    EXPLANATIONS[locale]?.[tagKey] ??
    EXPLANATIONS.en[tagKey] ??
    EXPLANATIONS.en.GENDER_AGREEMENT
  );
}

/**
 * TUTOR 离线回退：goldenPhrase 优先取字典 PHRASE 词条的例句（如
 * "¿Me trae la cuenta, por favor?"），否则任一词条例句；scenarioQuestion
 * 用 Topic 标题构造通用情景（西语出题，符合 §9.3 示例语言）。
 */
export function offlineTutor(topicTitle: string, vocab: InputCardVocab[]): TutorLlmOutput {
  const phraseEntry = vocab.find((v) => v.type === 'PHRASE');
  const firstWithExample = vocab.find((v) => v.exampleSentence);
  const goldenPhrase =
    phraseEntry?.exampleSentence ??
    phraseEntry?.word ??
    firstWithExample?.exampleSentence ??
    vocab[0]?.word ??
    '';
  const scenarioQuestion =
    `Imagina una situación real relacionada con "${topicTitle}". ` +
    'Escribe 2-3 frases en español: qué pasa y qué dices.';
  return { goldenPhrase, scenarioQuestion };
}

interface OfflineDetectorContext {
  answer: string;
  locale: string;
  /** 学生词库中的名词（用于阴阳性配合检测）。 */
  nouns: { word: string; gender: string }[];
  /** 学生词库中的动词（原形 → 各人称变位，用于变位检测）。 */
  verbs: { infinitive: string; presente: Record<string, string> }[];
}

/**
 * SUMMARIZER 离线回退：基于字典数据的启发式批改。
 *
 * 检测器（确定性，可复现）：
 * - 冠词-名词阴阳性不一致 → GENDER_AGREEMENT（如 "el carta"）
 * - 人称代词后直接跟动词原形 → VERB_CONJ（如 "Yo recomendar ..."）
 *
 * 评分：基础分 + 话题词汇使用 + 长度加成 - 每处扣分；四档由分数推导。
 * QA 可用含上述错误的作答验证 errorTags 结构化输出与 UserErrorTagStat 累积。
 */
export function offlineSummarizer(ctx: OfflineDetectorContext): SummarizerOutput {
  const answer = ctx.answer.trim();
  if (!answer) {
    return { corrections: [], errorTags: [], grade: 'AGAIN', score: 1 };
  }

  const corrections: ScenarioCorrection[] = [];
  const errorTags = new Set<string>();
  const lower = answer.toLowerCase();

  // 检测器 1：冠词与名词阴阳性不一致
  for (const noun of ctx.nouns) {
    const bare = noun.word.replace(/^(el|la|los|las)\s+/i, '').toLowerCase();
    if (!bare) continue;
    const wrongArticle = noun.gender === 'M' ? 'la' : 'el';
    const rightArticle = noun.gender === 'M' ? 'el' : 'la';
    const pattern = new RegExp(`\\b${wrongArticle}\\s+${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const hit = answer.match(pattern);
    if (hit) {
      const original = hit[0];
      corrections.push({
        original,
        nativeAlternative: original.replace(new RegExp(`^${wrongArticle}`, 'i'), rightArticle),
        explanation: explanationFor(ctx.locale, 'GENDER_AGREEMENT'),
        errorTags: ['GENDER_AGREEMENT'],
      });
      errorTags.add('GENDER_AGREEMENT');
    }
  }

  // 检测器 2：人称代词 + 动词原形（未变位）
  const pronounToPerson: Record<string, string> = {
    yo: 'yo',
    tú: 'tú',
    'él': 'él',
    ella: 'él',
    usted: 'él',
    nosotros: 'nosotros',
    nosotras: 'nosotros',
    vosotros: 'vosotros',
    vosotras: 'vosotros',
    ellos: 'ellos',
    ellas: 'ellos',
  };
  for (const verb of ctx.verbs) {
    const pattern = new RegExp(
      `\\b(yo|tú|él|ella|usted|nosotros|nosotras|vosotros|vosotras|ellos|ellas)\\s+${verb.infinitive.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
      'i',
    );
    const hit = answer.match(pattern);
    if (hit) {
      const pronoun = hit[1].toLowerCase();
      const person = pronounToPerson[pronoun];
      const conjugated = verb.presente[person];
      if (conjugated) {
        corrections.push({
          original: hit[0],
          nativeAlternative: hit[0].replace(new RegExp(verb.infinitive, 'i'), conjugated),
          explanation: explanationFor(ctx.locale, 'VERB_CONJ'),
          errorTags: ['VERB_CONJ'],
        });
        errorTags.add('VERB_CONJ');
      }
    }
  }

  // 评分：长度 + 词汇丰富度 - 错误扣分
  const wordCount = lower.split(/\s+/).filter(Boolean).length;
  let score = 40 + Math.min(20, wordCount * 2) - corrections.length * 15;
  score = Math.max(1, Math.min(100, score));

  const grade: SrsGrade = score >= 85 ? 'EASY' : score >= 65 ? 'GOOD' : score >= 45 ? 'HARD' : 'AGAIN';

  return {
    corrections,
    errorTags: [...errorTags],
    grade,
    score,
  };
}

// -------------------- 每日文章练习（POLA-79 / POLA-80） --------------------

/** 造句题指令模板（按 locale，与 examiner SENTENCE_INSTRUCTION 同口径）。 */
const SENTENCE_BUILD_INSTRUCTION: Record<string, string> = {
  'zh-CN': '用该词造一个西语句子',
  en: 'Make a Spanish sentence with',
  es: 'Haz una frase en español con',
};

/** 造句题考核点（按 locale）。 */
const SENTENCE_ASSESSMENT_POINT: Record<string, string> = {
  'zh-CN': '词汇运用',
  en: 'Vocabulary usage',
  es: 'Uso del vocabulario',
};

const VOCAB_ASSESSMENT_POINT: Record<string, string> = {
  'zh-CN': '文章词汇理解',
  en: 'Article vocabulary comprehension',
  es: 'Comprensión del vocabulario del artículo',
};

/** offline 释义口径（与 examiner.listeningMeaning 一致：zh-CN 取中文，其余取英文）。 */
function offlineMeaning(entry: Pick<VocabEntry, 'translationZh' | 'translationEn'>, locale: string): string {
  return locale === 'zh-CN' ? entry.translationZh : entry.translationEn;
}

const VOCABULARY_WORD_TYPES: ArticleVocabularyWordType[] = ['NOUN', 'VERB', 'ADJ', 'PHRASE'];

/** 兜底生词（Topic 词条不足 3 个时补足 vocabulary 下限；例句同步补进文章，
 * 保证「word 出现在文章中」口径。占位释义，仅离线/测试闭环使用）。 */
const OFFLINE_VOCAB_FALLBACK: (Omit<ArticleVocabularyItem, 'exampleSentence'> & { exampleSentence: string })[] = [
  {
    word: 'el día',
    translationZh: '天；白天',
    translationEn: 'day',
    wordType: 'NOUN',
    exampleSentence: 'Es un buen día para aprender.',
  },
  {
    word: 'el tema',
    translationZh: '话题；主题',
    translationEn: 'topic',
    wordType: 'NOUN',
    exampleSentence: 'Es un tema muy interesante.',
  },
  {
    word: 'practicar',
    translationZh: '练习',
    translationEn: 'to practice',
    wordType: 'VERB',
    exampleSentence: 'Queremos practicar cada día.',
  },
];

/** 兜底词条（Topic 无任何 TopicVocab 时保证 15 题可拼装）。 */
const PLACEHOLDER_ENTRY: VocabEntry = {
  id: 0,
  word: 'palabra',
  wordType: 'NOUN',
  translationZh: '单词',
  translationEn: 'word',
  gender: null,
  conjugations: null,
  exampleSentence: 'La palabra es importante.',
  isActive: true,
  isUserCreated: false,
  createdByUserId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

/**
 * AUTHOR 离线回退：由 Topic 标题 + TopicVocab 词条 + 字典变位表确定性拼装
 * 模板文章、15 题（5 选择 + 5 填空 + 5 造句）与文章生词（POLA-103-3）。
 * 词条释义/例句/变位一律 verbatim 取自字典，不造释义（口径参照
 * offlineTutor / offlineSummarizer）；词条不足 3 个时用固定占位生词补足
 * （例句同步补进文章，保证 word 出现在文章中）。
 */
export function offlineAuthor(ctx: {
  topicTitle: string;
  grammarFocus: string;
  level: string;
  locale: string;
  vocab: VocabEntry[];
}): { title: string; article: string; questions: AuthorQuestionDraft[]; vocabulary: ArticleVocabularyItem[] } {
  const vocab = ctx.vocab.length > 0 ? ctx.vocab : [PLACEHOLDER_ENTRY];
  const pick = (i: number): VocabEntry => vocab[i % vocab.length];
  const locale = ctx.locale;

  const title = `Un día: ${ctx.topicTitle}`;

  // 文章：Topic 引入句 + 字典例句（verbatim，词条例句不足时不强行重复）+ 收尾句
  const examples: string[] = [];
  for (let i = 0; i < Math.min(4, vocab.length); i++) {
    const sentence = vocab[i].exampleSentence;
    if (sentence && !examples.includes(sentence)) examples.push(sentence);
  }

  // ---- 生词（POLA-103-3）：取文章例句来源词条（前 4 个，word 去重） ----
  const vocabulary: ArticleVocabularyItem[] = [];
  const seenWords = new Set<string>();
  for (let i = 0; i < Math.min(4, vocab.length); i++) {
    const entry = vocab[i];
    const key = entry.word.trim().toLowerCase();
    if (!key || seenWords.has(key)) continue;
    seenWords.add(key);
    vocabulary.push({
      word: entry.word,
      translationZh: entry.translationZh,
      translationEn: entry.translationEn,
      wordType: VOCABULARY_WORD_TYPES.includes(entry.wordType as ArticleVocabularyWordType)
        ? (entry.wordType as ArticleVocabularyWordType)
        : 'NOUN',
      ...(entry.exampleSentence ? { exampleSentence: entry.exampleSentence } : {}),
    });
  }
  // 词条不足 3 个 → 固定占位生词补足，例句补进文章（保证 word 出现在文章中）
  const fallbackSentences: string[] = [];
  for (const fallback of OFFLINE_VOCAB_FALLBACK) {
    if (vocabulary.length >= 3) break;
    if (seenWords.has(fallback.word)) continue;
    seenWords.add(fallback.word);
    vocabulary.push(fallback);
    fallbackSentences.push(fallback.exampleSentence);
  }

  const article = [
    `Hoy hablamos de "${ctx.topicTitle}".`,
    ...examples,
    ...fallbackSentences,
    `Es un tema muy útil para practicar${ctx.grammarFocus ? ` ${ctx.grammarFocus}` : ''}.`,
  ].join(' ');

  const questions: AuthorQuestionDraft[] = [];

  // ---- 1-5 MULTIPLE_CHOICE：词 → 释义（4 选项含确定性干扰项） ----
  for (let i = 0; i < 5; i++) {
    const entry = pick(i);
    const meaning = offlineMeaning(entry, locale);
    const distractorPool = vocab
      .map((v) => offlineMeaning(v, locale))
      .filter((m) => m !== meaning);
    const distractors: string[] = [];
    for (let j = 0; j < vocab.length && distractors.length < 3; j++) {
      const candidate = distractorPool[(i + j) % distractorPool.length];
      if (candidate !== undefined && !distractors.includes(candidate)) distractors.push(candidate);
    }
    while (distractors.length < 3) distractors.push(`(opción ${distractors.length + 1})`);
    const options = [meaning, ...distractors];
    // 确定性乱序：按 (i + 1) 旋转，同一题每次展示顺序一致
    const rotate = (i + 1) % options.length;
    questions.push({
      type: 'MULTIPLE_CHOICE',
      prompt: `¿Qué significa «${entry.word}»?`,
      options: [...options.slice(rotate), ...options.slice(0, rotate)],
      answerKey: meaning,
      assessmentPoint: VOCAB_ASSESSMENT_POINT[locale] ?? VOCAB_ASSESSMENT_POINT.en,
    });
  }

  // ---- 6-10 FILL_IN_BLANK：优先动词变位填空（字典变位表），其次例句挖空 ----
  const conjBlanks = vocab
    .map((entry) => {
      const conj = parseConjugations(entry);
      if (!conj) return null;
      const tense = 'PRESENTE' in conj.tenses ? 'PRESENTE' : Object.keys(conj.tenses)[0];
      const form = conj.tenses[tense]?.['él'];
      if (!form) return null;
      return {
        prompt: `Él ___ (${conj.infinitive}) [${tense}].`,
        answerKey: form,
        assessmentPoint: tense,
      };
    })
    .filter((b): b is { prompt: string; answerKey: string; assessmentPoint: string } => b !== null);
  const clozeBlanks = vocab
    .map((entry) => {
      if (!entry.exampleSentence) return null;
      const pattern = new RegExp(entry.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (!pattern.test(entry.exampleSentence)) return null;
      return {
        prompt: `${entry.exampleSentence.replace(pattern, '___')} (${entry.word})`,
        answerKey: entry.word,
        assessmentPoint: offlineMeaning(entry, locale),
      };
    })
    .filter((b): b is { prompt: string; answerKey: string; assessmentPoint: string } => b !== null);
  const blankPool = [...conjBlanks, ...clozeBlanks];
  for (let i = 0; i < 5; i++) {
    const blank = blankPool.length > 0
      ? blankPool[i % blankPool.length]
      : { prompt: 'Completa: ___ (palabra)', answerKey: 'palabra', assessmentPoint: 'Vocabulario' };
    questions.push({
      type: 'FILL_IN_BLANK',
      prompt: blank.prompt,
      options: null,
      answerKey: blank.answerKey,
      assessmentPoint: blank.assessmentPoint,
    });
  }

  // ---- 11-15 SENTENCE：用 Topic 词条造句（参考答案取字典例句） ----
  const sentenceInstruction = SENTENCE_BUILD_INSTRUCTION[locale] ?? SENTENCE_BUILD_INSTRUCTION.en;
  const sentenceAssessment = SENTENCE_ASSESSMENT_POINT[locale] ?? SENTENCE_ASSESSMENT_POINT.en;
  for (let i = 0; i < 5; i++) {
    const entry = pick(i);
    questions.push({
      type: 'SENTENCE',
      prompt: `${sentenceInstruction}: ${entry.word} (${offlineMeaning(entry, locale)})`,
      options: null,
      answerKey: entry.exampleSentence ?? entry.word,
      assessmentPoint: sentenceAssessment,
    });
  }

  return { title, article, questions, vocabulary };
}

/** GRADER 反馈模板（按 locale；西语引用保持西语）。 */
const GRADER_FEEDBACK_CORRECT: Record<string, string> = {
  'zh-CN': '回答正确。',
  en: 'Correct.',
  es: 'Correcto.',
};
const GRADER_FEEDBACK_WRONG: Record<string, string> = {
  'zh-CN': '不正确。参考答案：',
  en: 'Not correct. Reference answer: ',
  es: 'Incorrecto. Respuesta de referencia: ',
};
const GRADER_OVERALL: Record<string, (correct: number) => string> = {
  'zh-CN': (n) => `共答对 ${n}/15 题，继续加油！`,
  en: (n) => `You answered ${n}/15 correctly. Keep going!`,
  es: (n) => `Has acertado ${n}/15. ¡Sigue así!`,
};

/**
 * GRADER 离线回退：确定性批改。
 * - 客观题（MULTIPLE_CHOICE / FILL_IN_BLANK）：复用 examiner.isAnswerCorrect
 *   按 answerKey 归一化匹配（与真实路径的服务端确定性复核同口径）；
 * - SENTENCE：作答 ≥2 词且包含参考答案任一实词（≥3 字符）视为正确；
 * - feedback / overallComment 按 locale 模板生成（西语引用保持西语）。
 */
export function offlineGrader(ctx: {
  questions: ArticleQuestion[];
  answers: ArticleAnswer[];
  locale: string;
}): GraderOutput {
  const locale = ctx.locale;
  const answerByQuestion = new Map(ctx.answers.map((a) => [a.questionId, a.answer]));
  const correctFeedback = GRADER_FEEDBACK_CORRECT[locale] ?? GRADER_FEEDBACK_CORRECT.en;
  const wrongFeedback = GRADER_FEEDBACK_WRONG[locale] ?? GRADER_FEEDBACK_WRONG.en;
  const contentWords = (s: string): string[] =>
    s
      .toLowerCase()
      .replace(/[¿¡.,!?;:()"“”'’-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);

  let correctCount = 0;
  const results = ctx.questions.map((q) => {
    const answer = answerByQuestion.get(q.questionId) ?? '';
    let correct: boolean;
    if (q.type === 'SENTENCE') {
      const words = answer.trim().split(/\s+/).filter(Boolean);
      const reference = new Set(contentWords(q.answerKey));
      correct = words.length >= 2 && contentWords(answer).some((w) => reference.has(w));
    } else {
      correct = isAnswerCorrect(q.answerKey, answer);
    }
    if (correct) correctCount += 1;
    return {
      questionId: q.questionId,
      correct,
      feedback: correct ? correctFeedback : `${wrongFeedback}${q.answerKey}`,
    };
  });

  const overall = (GRADER_OVERALL[locale] ?? GRADER_OVERALL.en)(correctCount);
  return { results, overallComment: overall };
}

// -------------------- REFLECTOR 知识点总结（POLA-103-5） --------------------

/** REFLECTOR 知识点讲解模板（按 locale；西语引用保持西语）。 */
const REFLECTOR_KP_EXPLANATION: Record<string, (q: ArticleQuestion, feedback: string) => string> = {
  'zh-CN': (q, feedback) =>
    `本题考查 ${q.assessmentPoint}。参考答案：«${q.answerKey}»。${feedback}`,
  en: (q, feedback) =>
    `This question tests ${q.assessmentPoint}. Reference answer: «${q.answerKey}». ${feedback}`,
  es: (q, feedback) =>
    `Esta pregunta evalúa ${q.assessmentPoint}. Respuesta de referencia: «${q.answerKey}». ${feedback}`,
};
const REFLECTOR_KP_ALL_CORRECT_TITLE: Record<string, string> = {
  'zh-CN': '整体回顾',
  en: 'Overall review',
  es: 'Repaso general',
};
/** 全对兜底讲解（overallComment 为空时使用，保证 explanation 非空）。 */
const REFLECTOR_KP_ALL_CORRECT_EXPLANATION: Record<string, string> = {
  'zh-CN': '全部题目作答正确，继续保持每天一篇的练习节奏。',
  en: 'All answers are correct. Keep up the daily practice routine.',
  es: 'Todas las respuestas son correctas. Sigue con la práctica diaria.',
};

/**
 * REFLECTOR 离线回退：确定性总结（占位口径，保证离线/测试闭环）。
 * - 知识点：取批改错误题目（上限 5），title = 考核点 + 题号（保证唯一，
 *   与入库 (userId, practiceId, title) 幂等键对齐），explanation 按 locale
 *   模板引用参考答案与批改反馈；全对时给一条基于总评的整体回顾；
 * - 生词：从错误（其次全部）填空/造句题的西语参考答案提取首个实词
 *   （≥4 字符），释义为占位标记（与 offlineLexicographer 同口径），
 *   兜底 'palabra' 保证 vocabulary 非空。
 */
export function offlineReflector(ctx: {
  questions: ArticleQuestion[];
  grading: GraderOutput;
  locale: string;
}): ReflectorOutput {
  const locale = ctx.locale;
  const explain =
    REFLECTOR_KP_EXPLANATION[locale] ?? REFLECTOR_KP_EXPLANATION.en;
  const byId = new Map(ctx.questions.map((q) => [q.questionId, q]));
  const wrongQuestions = ctx.grading.results
    .filter((r) => !r.correct)
    .map((r) => ({ question: byId.get(r.questionId), feedback: r.feedback }))
    .filter((r): r is { question: ArticleQuestion; feedback: string } => r.question !== undefined);

  const knowledgePoints: ReflectorKnowledgePoint[] = wrongQuestions.slice(0, 5).map(({ question, feedback }) => ({
    title: `${question.assessmentPoint} — pregunta ${question.questionId}`,
    explanation: explain(question, feedback),
    ...(question.type === 'SENTENCE' ? { example: question.answerKey } : {}),
  }));
  if (knowledgePoints.length === 0) {
    knowledgePoints.push({
      title: REFLECTOR_KP_ALL_CORRECT_TITLE[locale] ?? REFLECTOR_KP_ALL_CORRECT_TITLE.en,
      explanation:
        ctx.grading.overallComment ||
        REFLECTOR_KP_ALL_CORRECT_EXPLANATION[locale] ||
        REFLECTOR_KP_ALL_CORRECT_EXPLANATION.en,
    });
  }

  // 生词提取：错误填空/造句题参考答案 → 全部造句题参考答案 → 兜底 'palabra'
  const firstContentWord = (s: string): string | null => {
    const word = s
      .toLowerCase()
      .replace(/[¿¡.,!?;:()"“”'’-]/g, ' ')
      .split(/\s+/)
      .find((w) => w.length >= 4);
    return word ?? null;
  };
  const spanishQuestions = (wrongOnly: boolean) =>
    ctx.questions.filter(
      (q) =>
        (q.type === 'FILL_IN_BLANK' || q.type === 'SENTENCE') &&
        (!wrongOnly || wrongQuestions.some(({ question }) => question.questionId === q.questionId)),
    );
  const seen = new Set<string>();
  const words: string[] = [];
  for (const q of [...spanishQuestions(true), ...spanishQuestions(false)]) {
    const word = firstContentWord(q.answerKey);
    if (word && !seen.has(word)) {
      seen.add(word);
      words.push(word);
    }
    if (words.length >= 5) break;
  }
  if (words.length === 0) words.push('palabra');

  const vocabulary: ReflectorVocabularyItem[] = words.map((word) => ({
    word,
    translationZh: `【离线】${word}`,
    translationEn: `[offline] ${word}`,
    wordType: /(ar|er|ir)$/.test(word) ? 'VERB' : 'NOUN',
  }));

  return { knowledgePoints, vocabulary };
}
