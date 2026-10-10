/**
 * LEXICOGRAPHER（生词释义 Agent，POLA-76 追加需求）。
 *
 * 职责：学生划词收录词典外生词时，由 LLM 结构化返回中英释义与词性，
 * 前端不再弹手动补录表单。输出经 zod 强校验后由 vocab-book 服务写入
 * 私有 VocabEntry。调用/回退/日志口径与其他 Agent 一致（runner 统一落
 * LlmCallLog，离线回退 status='FALLBACK'）。
 */
import { z } from 'zod';
import type { User } from '@prisma/client';
import { runAgent } from './runner';

export interface LexicographerOutput {
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
}

const lexicographerOutputSchema = z.object({
  translationZh: z.string().min(1),
  translationEn: z.string().min(1),
  wordType: z.enum(['NOUN', 'VERB', 'ADJ', 'PHRASE']),
});

/** 离线确定性回退：无供应商 Key 的开发/测试环境走通入本闭环（释义为占位标记）。 */
function offlineLexicographer(word: string): LexicographerOutput {
  return {
    translationZh: `【离线】${word}`,
    translationEn: `[offline] ${word}`,
    wordType: 'PHRASE',
  };
}

export async function runLexicographer(user: User, word: string): Promise<LexicographerOutput> {
  const userPrompt = [
    `Spanish word or phrase saved by learner ${user.username}: "${word}"`,
    'It is missing from the system dictionary. Return its most common, learner-friendly meaning.',
    'Respond ONLY with a JSON object: { "translationZh": string (concise Chinese gloss, no examples),'
    + ' "translationEn": string (concise English gloss, no examples),'
    + ' "wordType": "NOUN" | "VERB" | "ADJ" | "PHRASE" }.',
  ].join('\n');

  return runAgent<LexicographerOutput>({
    agentKey: 'LEXICOGRAPHER',
    userId: user.id,
    vars: { word },
    userPrompt,
    schema: lexicographerOutputSchema,
    offline: () => offlineLexicographer(word),
  });
}
