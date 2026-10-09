/**
 * SUMMARIZER（批改沉淀 Agent，§6.1 / §11）。
 *
 * 输出用 JSON Schema 强约束：corrections + errorTags[] + grade + score。
 * errorTags 只允许取自 ErrorTag 字典（请求中给出可用 key 列表），
 * 命中的标签由调用方更新 UserErrorTagStat（§6.1 时间衰减）。
 */
import { z } from 'zod';
import type { Topic, User, VocabEntry } from '@prisma/client';
import { offlineSummarizer } from './offline';
import { runAgent } from './runner';
import type { SummarizerOutput } from './types';

const summarizerOutputSchema = z.object({
  corrections: z.array(
    z.object({
      original: z.string(),
      nativeAlternative: z.string(),
      explanation: z.string(),
      errorTags: z.array(z.string()),
    }),
  ),
  errorTags: z.array(z.string()),
  grade: z.enum(['AGAIN', 'HARD', 'GOOD', 'EASY']),
  score: z.number().min(1).max(100),
});

export async function runSummarizer(
  user: User,
  topic: Topic,
  scenarioAnswer: string,
  scenarioQuestion: string,
  topicVocab: VocabEntry[],
  activeErrorTagKeys: string[],
  topWeakTags: { key: string; weaknessScore: number }[],
): Promise<SummarizerOutput> {
  const vars = {
    username: user.username,
    currentLevel: user.currentLevel,
    topicTitle: topic.title,
    topWeakTags: topWeakTags.map((t) => t.key).join(', ') || 'none',
    locale: user.locale,
  };

  const userPrompt = [
    `Scenario question: ${scenarioQuestion}`,
    `Learner answer (Spanish): ${scenarioAnswer}`,
    `Topic dictionary vocab: ${JSON.stringify(topicVocab.map((v) => ({ word: v.word, translationZh: v.translationZh, translationEn: v.translationEn })))}`,
    `Allowed errorTag keys (choose ONLY from these): ${activeErrorTagKeys.join(', ')}`,
    'Produce a JSON object: { "corrections": [{ "original": excerpt from the answer,'
      + ' "nativeAlternative": natural rewrite of that excerpt, "explanation": why,'
      + ' "errorTags": [keys] }], "errorTags": union of all hit keys,'
      + ' "grade": AGAIN | HARD | GOOD | EASY (overall SRS grade for this output),'
      + ' "score": 1-100 }. If the answer is already natural, return empty corrections.',
    `Write "explanation" in ${vars.locale}; Spanish excerpts stay in Spanish.`,
  ].join('\n');

  const result = await runAgent<SummarizerOutput>({
    agentKey: 'SUMMARIZER',
    userId: user.id,
    vars,
    userPrompt,
    schema: summarizerOutputSchema,
    offline: () =>
      offlineSummarizer({
        answer: scenarioAnswer,
        locale: user.locale,
        nouns: topicVocab
          .filter((v) => v.wordType === 'NOUN' && v.gender)
          .map((v) => ({ word: v.word, gender: v.gender as string })),
        verbs: topicVocab
          .filter((v) => v.wordType === 'VERB' && v.conjugations)
          .map((v) => {
            try {
              const conj = JSON.parse(v.conjugations as string) as { tenses?: Record<string, Record<string, string>> };
              return { infinitive: v.word, presente: conj.tenses?.PRESENTE ?? {} };
            } catch {
              return { infinitive: v.word, presente: {} };
            }
          }),
      }),
  });

  // 标签强约束兜底：过滤掉不在字典中的 key（LLM 编造的 key 一律丢弃）
  const allowed = new Set(activeErrorTagKeys);
  const sanitizeTags = (tags: string[]) => tags.filter((t) => allowed.has(t));
  return {
    corrections: result.corrections.map((c) => ({ ...c, errorTags: sanitizeTags(c.errorTags) })),
    errorTags: sanitizeTags(result.errorTags),
    grade: result.grade,
    score: result.score,
  };
}
