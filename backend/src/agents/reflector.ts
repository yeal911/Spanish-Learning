/**
 * REFLECTOR（文章练习知识点总结 Agent，POLA-103-5）。
 *
 * 职责：批改完成后，结合文章、题目、学生作答与批改结果，结构化总结
 * 知识点（标题 + 讲解 + 可选西语例句）与总结生词（词 + 中英释义 + 词性）。
 * 输出经 zod 强校验（knowledgePoints / vocabulary 各至少 1 项），全量沉淀
 * ArticlePractice.summary；生词入库由 knowledge/save 端点复用 vocab-book
 * 的 addVocabToBook（词典命中 / LEXICOGRAPHER 补录 / UserVocabulary upsert），
 * 本 Agent 不直接写库。讲解按 User.locale 写，西语引用保持西语；
 * JSON 字符串值内禁止裸双引号（引用西语用 «»，与 GRADER 口径一致）。
 */
import { z } from 'zod';
import type { User } from '@prisma/client';
import { offlineReflector } from './offline';
import { runAgent } from './runner';
import type { ArticleAnswer, ArticleQuestion, GraderOutput, ReflectorOutput } from './types';

const reflectorOutputSchema = z.object({
  knowledgePoints: z
    .array(
      z.object({
        title: z.string().min(1),
        explanation: z.string().min(1),
        example: z.string().min(1).optional(),
      }),
    )
    .min(1),
  vocabulary: z
    .array(
      z.object({
        word: z.string().min(1),
        translationZh: z.string().min(1),
        translationEn: z.string().min(1),
        wordType: z.enum(['NOUN', 'VERB', 'ADJ', 'PHRASE']),
      }),
    )
    .min(1),
});

export async function runReflector(
  user: User,
  title: string,
  article: string,
  questions: ArticleQuestion[],
  answers: ArticleAnswer[],
  grading: GraderOutput,
): Promise<ReflectorOutput> {
  const vars = {
    username: user.username,
    currentLevel: user.currentLevel,
    locale: user.locale,
  };

  const answerByQuestion = new Map(answers.map((a) => [a.questionId, a.answer]));
  const userPrompt = [
    `Article title: ${title}`,
    `Article: ${article}`,
    `Questions with the learner's answer and grading: ${JSON.stringify(
      questions.map((q) => ({
        questionId: q.questionId,
        type: q.type,
        prompt: q.prompt,
        assessmentPoint: q.assessmentPoint,
        learnerAnswer: answerByQuestion.get(q.questionId) ?? '',
        correct: grading.results.find((r) => r.questionId === q.questionId)?.correct ?? null,
        feedback: grading.results.find((r) => r.questionId === q.questionId)?.feedback ?? '',
      })),
    )}`,
    `Overall comment from the grader: ${grading.overallComment}`,
    'Reflect on this practice: distill the grammar and usage points the learner should internalize'
      + ' (from mistakes, feedback and the article), and list the Spanish words/phrases worth saving.',
    'Respond ONLY with a JSON object: { "knowledgePoints": [{ "title": string (short, e.g.'
      + ' "querer que + subjunctive"), "explanation": string (structured teaching note),'
      + ' "example": string (Spanish example sentence, optional) }],'
      + ' "vocabulary": [{ "word": string (Spanish), "translationZh": string,'
      + ' "translationEn": string, "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE" }] }'
      + ' — at least one knowledgePoint and at least one vocabulary item.',
    'Never use raw double quotes inside JSON string values; when quoting Spanish text inside a string, use «» or single quotes instead.',
    `Write "explanation" in ${vars.locale}; Spanish words, examples and titles of Spanish usage stay in Spanish.`,
  ].join('\n');

  return runAgent<ReflectorOutput>({
    agentKey: 'REFLECTOR',
    userId: user.id,
    vars,
    userPrompt,
    schema: reflectorOutputSchema,
    offline: () => offlineReflector({ questions, grading, locale: user.locale }),
  });
}
