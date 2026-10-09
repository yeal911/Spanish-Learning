/**
 * TUTOR（教学陪练 Agent，§11）+ 内容缓存（§7）。
 *
 * 职责边界（§3.1）：词条释义与动词变位一律取自字典（确定性数据），
 * LLM 只负责生成 1 个实用句型（goldenPhrase）与 1 个情景问题
 * （scenarioQuestion）—— 结合 Topic、学生兴趣与 Top-3 弱点标签。
 *
 * 缓存（§7）：TUTOR 一次调用同时产出卡片句型与情景问题，二者为同一
 * 生成单元，按 Topic 级缓存（cacheKey 含 TUTOR 的 promptVersion 与
 * User.locale，学生间共享）。命中则零 LLM 调用，落 LlmCallLog(cacheHit=true)；
 * 管理端热更新 TUTOR Prompt 时 promptVersion +1，旧缓存自然失效。
 */
import { z } from 'zod';
import type { Topic, User } from '@prisma/client';
import { buildCacheKey, getCached, getPromptVersion, logCacheHit, setCached } from '../services/content-cache';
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
  // §7 缓存命中：同 (topic, level, promptVersion, locale) 二次请求零 LLM 调用
  const promptVersion = await getPromptVersion('TUTOR');
  const cacheKey = buildCacheKey({
    topicId: topic.id,
    level: user.currentLevel,
    contentType: 'INPUT_CARD',
    promptVersion,
    locale: user.locale,
  });
  const cached = await getCached<TutorLlmOutput>(cacheKey);
  if (cached) {
    await logCacheHit('TUTOR', user.id, cacheKey);
    return cached;
  }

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

  const result = await runAgent<TutorLlmOutput>({
    agentKey: 'TUTOR',
    userId: user.id,
    vars,
    userPrompt,
    schema: tutorOutputSchema,
    offline: () => offlineTutor(topic.title, vocab),
  });

  await setCached(cacheKey, 'INPUT_CARD', result);
  return result;
}
