/**
 * GRADER（文章练习批改 Agent，POLA-79 / POLA-80，部分提交口径 POLA-93）。
 *
 * 职责：只把已作答（非空）的题目 + 学生答案提交 LLM 批改，输出逐题正误
 * 与反馈（按 User.locale 写，西语引用保持西语）+ 总评（覆盖已作答部分
 * 即可）。输出经 zod 强校验（results 至少 1 项，与已作答题目逐题对齐
 * 收敛）；客观题（MULTIPLE_CHOICE / FILL_IN_BLANK）的正误以调用方按
 * answerKey 的确定性复核为准（防 LLM 误判），SENTENCE 以 GRADER 判定
 * 为准；score 由调用方确定性计算（正确数/已作答数×100，下限 1）。
 */
import { z } from 'zod';
import type { User } from '@prisma/client';
import { offlineGrader } from './offline';
import { runAgent } from './runner';
import type { ArticleAnswer, ArticleQuestion, GraderOutput } from './types';

const graderOutputSchema = z.object({
  results: z
    .array(
      z.object({
        questionId: z.number().int(),
        correct: z.boolean(),
        feedback: z.string().min(1),
      }),
    )
    .min(1),
  overallComment: z.string().min(1),
});

export async function runGrader(
  user: User,
  title: string,
  article: string,
  questions: ArticleQuestion[],
  answers: ArticleAnswer[],
): Promise<GraderOutput> {
  const vars = {
    username: user.username,
    currentLevel: user.currentLevel,
    locale: user.locale,
  };

  // 部分提交（POLA-93）：只携带非空作答的题目，未作答不进 LLM 批改
  const answerByQuestion = new Map(answers.map((a) => [a.questionId, a.answer]));
  const answeredQuestions = questions.filter(
    (q) => (answerByQuestion.get(q.questionId) ?? '').trim() !== '',
  );

  const userPrompt = [
    `Article title: ${title}`,
    `Article: ${article}`,
    `Questions with reference answerKey and the learner's answer: ${JSON.stringify(
      answeredQuestions.map((q) => ({
        questionId: q.questionId,
        type: q.type,
        prompt: q.prompt,
        answerKey: q.answerKey,
        learnerAnswer: answerByQuestion.get(q.questionId) ?? '',
      })),
    )}`,
    'Grade every question listed above: decide correct and write one line of constructive feedback each.',
    'Respond ONLY with a JSON object: { "results": [{ "questionId": number, "correct": boolean,'
      + ' "feedback": string }], "overallComment": string } — exactly one result per questionId.',
    'Never use raw double quotes inside JSON string values; when quoting Spanish text inside a string, use «» or single quotes instead.',
    `Write feedback and overallComment in ${vars.locale}; Spanish quotes stay in Spanish.`,
  ].join('\n');

  const result = await runAgent<GraderOutput>({
    agentKey: 'GRADER',
    userId: user.id,
    vars,
    userPrompt,
    schema: graderOutputSchema,
    offline: () => offlineGrader({ questions: answeredQuestions, answers, locale: user.locale }),
  });

  // 逐题对齐：以已作答题目为准，GRADER 缺失/多余的 questionId 一律收敛
  const byId = new Map(result.results.map((r) => [r.questionId, r]));
  return {
    results: answeredQuestions.map((q) => {
      const graded = byId.get(q.questionId);
      return {
        questionId: q.questionId,
        correct: graded?.correct ?? false,
        feedback: graded?.feedback ?? '',
      };
    }),
    overallComment: result.overallComment,
  };
}
