/**
 * AUTHOR（每日文章生成 Agent，POLA-79 / POLA-80 / POLA-103-3）。
 *
 * 职责：按当前 Topic + 学生级别生成一篇西语学习文章，并同步生成
 * 5 选择 + 5 填空 + 5 造句共 15 题，以及 3-15 个文章生词（双语释义 +
 * 词性，POLA-103-3，随文章同次调用输出，省一次独立 LLM 调用）。
 * 输出经 zod 强校验 + 服务端后置校验（三种题型各恰 5 道、
 * MULTIPLE_CHOICE 的 answerKey ∈ options、生词数量在界内且 word 去重），
 * 不满足 → CONTENT_GENERATION_FAILED。questionId 由服务端按题型分段
 * 确定性分配（1-5 / 6-10 / 11-15），不依赖 LLM 输出顺序。
 * 调用/回退/日志口径与其他 Agent 一致（runner 统一落 LlmCallLog）。
 */
import { z } from 'zod';
import type { Topic, User, VocabEntry } from '@prisma/client';
import { AppError } from '../lib/errors';
import { offlineAuthor } from './offline';
import { runAgent } from './runner';
import type { ArticleQuestion, ArticleQuestionType, ArticleVocabularyItem } from './types';

/** LLM 输出的题目草稿（无 questionId，服务端分配）。 */
export interface AuthorQuestionDraft {
  type: ArticleQuestionType;
  prompt: string;
  options: string[] | null;
  answerKey: string;
  assessmentPoint: string;
}

export interface AuthorOutput {
  title: string;
  article: string;
  questions: AuthorQuestionDraft[];
  /** 文章生词（3-15 个，word 去重后落库，POLA-103-3） */
  vocabulary: ArticleVocabularyItem[];
}

const authorOutputSchema = z.object({
  title: z.string().min(1),
  article: z.string().min(1),
  questions: z
    .array(
      z.object({
        type: z.enum(['MULTIPLE_CHOICE', 'FILL_IN_BLANK', 'SENTENCE']),
        prompt: z.string().min(1),
        options: z.array(z.string().min(1)).length(4).nullish(),
        answerKey: z.string().min(1),
        assessmentPoint: z.string().min(1),
      }),
    )
    .length(15),
  vocabulary: z
    .array(
      z.object({
        word: z.string().min(1), // 西语生词/短语（须出现在文章中）
        translationZh: z.string().min(1),
        translationEn: z.string().min(1),
        wordType: z.enum(['NOUN', 'VERB', 'ADJ', 'PHRASE']),
        exampleSentence: z.string().min(1).optional(), // 文章内原句可选
      }),
    )
    .min(3)
    .max(15),
});

/** zod 推导的原始输出（options 可缺省，落库前归一为 null）。 */
type AuthorRawOutput = z.infer<typeof authorOutputSchema>;

/** 题型分段（questionId 契约：1-5 选择、6-10 填空、11-15 造句）。 */
const QUESTION_ORDER: ArticleQuestionType[] = [
  ...Array<ArticleQuestionType>(5).fill('MULTIPLE_CHOICE'),
  ...Array<ArticleQuestionType>(5).fill('FILL_IN_BLANK'),
  ...Array<ArticleQuestionType>(5).fill('SENTENCE'),
];

/**
 * 服务端后置校验 + questionId 分配（纯函数）：
 * - 三种题型各恰 5 道（不满足 → CONTENT_GENERATION_FAILED）；
 * - MULTIPLE_CHOICE 的 options 非 null 且 answerKey ∈ options；其余题型 options 置 null；
 * - 按题型分段重排并分配 questionId 1-15，保证落库契约恒定。
 */
export function finalizeAuthorQuestions(drafts: AuthorQuestionDraft[]): ArticleQuestion[] {
  const byType: Record<ArticleQuestionType, AuthorQuestionDraft[]> = {
    MULTIPLE_CHOICE: [],
    FILL_IN_BLANK: [],
    SENTENCE: [],
  };
  for (const draft of drafts) {
    byType[draft.type].push(draft);
  }
  if (byType.MULTIPLE_CHOICE.length !== 5 || byType.FILL_IN_BLANK.length !== 5 || byType.SENTENCE.length !== 5) {
    throw new AppError('CONTENT_GENERATION_FAILED', {
      agentKey: 'AUTHOR',
      reason: 'QUESTION_TYPE_COUNT_MISMATCH',
      counts: {
        MULTIPLE_CHOICE: byType.MULTIPLE_CHOICE.length,
        FILL_IN_BLANK: byType.FILL_IN_BLANK.length,
        SENTENCE: byType.SENTENCE.length,
      },
    });
  }
  for (const draft of byType.MULTIPLE_CHOICE) {
    if (!draft.options || !draft.options.includes(draft.answerKey)) {
      throw new AppError('CONTENT_GENERATION_FAILED', {
        agentKey: 'AUTHOR',
        reason: 'ANSWER_KEY_NOT_IN_OPTIONS',
        prompt: draft.prompt.slice(0, 80),
      });
    }
  }

  const questions: ArticleQuestion[] = [];
  QUESTION_ORDER.forEach((type, index) => {
    const draft = byType[type].shift() as AuthorQuestionDraft;
    questions.push({
      questionId: index + 1,
      type: draft.type,
      prompt: draft.prompt,
      options: draft.type === 'MULTIPLE_CHOICE' ? draft.options : null,
      answerKey: draft.answerKey,
      assessmentPoint: draft.assessmentPoint,
    });
  });
  return questions;
}

/**
 * 生词后置校验（纯函数，POLA-103-3）：word 归一化去重（大小写不敏感），
 * 去重后数量超界（< 3 或 > 15，含空）→ CONTENT_GENERATION_FAILED。
 * zod 已保证原始数量在界内，此处兜底去重后越界与脏数据。
 */
export function finalizeAuthorVocabulary(items: ArticleVocabularyItem[]): ArticleVocabularyItem[] {
  const deduped: ArticleVocabularyItem[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const word = item.word.trim();
    const key = word.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push({ ...item, word });
  }
  if (deduped.length < 3 || deduped.length > 15) {
    throw new AppError('CONTENT_GENERATION_FAILED', {
      agentKey: 'AUTHOR',
      reason: 'VOCABULARY_OUT_OF_RANGE',
      count: deduped.length,
      allowedRange: [3, 15],
    });
  }
  return deduped;
}

export async function runAuthor(
  user: User,
  topic: Topic,
  topicVocab: VocabEntry[],
): Promise<{ title: string; article: string; questions: ArticleQuestion[]; vocabulary: ArticleVocabularyItem[] }> {
  const vars = {
    username: user.username,
    currentLevel: user.currentLevel,
    topicTitle: topic.title,
    grammarFocus: topic.grammarFocus ?? '',
    interests: user.interests ?? '',
    locale: user.locale,
  };

  const userPrompt = [
    `Topic: ${topic.title} (grammar focus: ${vars.grammarFocus || 'unspecified'}; error tags: ${topic.errorTagKeys ?? '[]'}).`,
    `Learner: ${user.username}, CEFR ${user.currentLevel}, interests: ${vars.interests || 'unspecified'}.`,
    `Topic dictionary vocab (use verbatim, do not invent glosses or conjugations): ${JSON.stringify(
      topicVocab.map((v) => ({
        word: v.word,
        translationZh: v.translationZh,
        translationEn: v.translationEn,
        exampleSentence: v.exampleSentence,
      })),
    )}`,
    'Write ONE Spanish article (title + body) adapted to the level, then exactly 15 questions:',
    '5 MULTIPLE_CHOICE (options = exactly 4 strings, answerKey = the correct option text),',
    '5 FILL_IN_BLANK (mark the blank with "___", answerKey = the exact missing form),',
    '5 SENTENCE (ask the learner to build a Spanish sentence, answerKey = a reference answer),',
    'in this order. Each question needs an assessmentPoint tied to the article content and the topic.',
    `Also pick 3 to 15 words or phrases FROM the article that are most valuable for a CEFR ${vars.currentLevel} learner,`,
    'and give each a bilingual gloss and its word type (exampleSentence = the sentence from the article, optional).',
    'Never use raw double quotes inside JSON string values; when quoting Spanish text inside a string, use «» instead.',
    'Respond ONLY with a JSON object: { "title": string, "article": string, "questions": [{ "type":'
      + ' "MULTIPLE_CHOICE" | "FILL_IN_BLANK" | "SENTENCE", "prompt": string, "options": string[] | null,'
      + ' "answerKey": string, "assessmentPoint": string }], "vocabulary": [{ "word": string, "translationZh": string,'
      + ' "translationEn": string, "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE", "exampleSentence": string }] }.',
    `Article, prompts and options stay in Spanish; assessmentPoint may be written in ${vars.locale}.`,
  ].join('\n');

  const result = await runAgent<AuthorRawOutput>({
    agentKey: 'AUTHOR',
    userId: user.id,
    vars,
    userPrompt,
    schema: authorOutputSchema,
    offline: () =>
      offlineAuthor({
        topicTitle: topic.title,
        grammarFocus: topic.grammarFocus ?? '',
        level: user.currentLevel,
        locale: user.locale,
        vocab: topicVocab,
      }),
  });

  // options 缺省归一为 null（非 MULTIPLE_CHOICE 题型不持有选项）
  const drafts: AuthorQuestionDraft[] = result.questions.map((q) => ({
    type: q.type,
    prompt: q.prompt,
    options: q.options ?? null,
    answerKey: q.answerKey,
    assessmentPoint: q.assessmentPoint,
  }));
  const questions = finalizeAuthorQuestions(drafts);
  const vocabulary = finalizeAuthorVocabulary(result.vocabulary);
  return { title: result.title, article: result.article, questions, vocabulary };
}
