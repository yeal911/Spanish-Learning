/**
 * TUTOR（教学陪练 Agent，§11）。
 *
 * 职责边界（§3.1）：词条释义与动词变位一律取自字典（确定性数据），
 * LLM 只负责生成 1 个实用句型（goldenPhrase）与 1 个情景问题
 * （scenarioQuestion）—— 结合 Topic、学生兴趣与 Top-3 弱点标签。
 */
import { z } from 'zod';
import type { Topic, User } from '@prisma/client';
import { offlineTutor } from './offline';
import { runAgent } from './runner';
import type { InputCardVocab, TutorLlmOutput } from './types';

const tutorOutputSchema = z.object({
  goldenPhrase: z.string().min(1),
  scenarioQuestion: z.string().min(1),
});

export async function runTutor(
  user: User,
  topic: Topic,
  vocab: InputCardVocab[],
  topWeakTags: { key: string; weaknessScore: number }[],
): Promise<TutorLlmOutput> {
  const vars = {
    username: user.username,
    currentLevel: user.currentLevel,
    topicTitle: topic.title,
    grammarFocus: topic.grammarFocus ?? '',
    topWeakTags: topWeakTags.map((t) => t.key).join(', ') || 'none',
    interests: user.interests ?? '',
    locale: user.locale,
  };

  const userPrompt = [
    `Learner interests: ${vars.interests || 'unspecified'}.`,
    `Top weakness tags: ${vars.topWeakTags}.`,
    `Dictionary vocab for this topic (use verbatim, do not invent glosses): ${JSON.stringify(vocab)}`,
    'Produce a JSON object: { "goldenPhrase": string (one practical sentence pattern for daily use,'
      + ' taken from or inspired by the dictionary entries, in Spanish),'
      + ' "scenarioQuestion": string (one immersive real-life scenario question in Spanish,'
      + ' 2-3 sentences, tied to the topic and the learner’s interests) }.',
    `Write any meta-instructions for the learner in ${vars.locale}; Spanish content stays in Spanish.`,
  ].join('\n');

  return runAgent<TutorLlmOutput>({
    agentKey: 'TUTOR',
    userId: user.id,
    vars,
    userPrompt,
    schema: tutorOutputSchema,
    offline: () => offlineTutor(topic.title, vocab),
  });
}
