/**
 * 课程大纲静态数据入口（POLA-54）。
 *
 * 《现代西班牙语》A1-C2 全级别大纲（88 Topic / 972 词条），数据源为 repo 根目录
 * 《现代西班牙语topic.xlsx》，由 tools/curriculum/gen.py 生成，供
 * `prisma/seed-curriculum.ts` 幂等入库，也可供管理端 / Planner 直接读取（静态配置，§3.0）。
 */
import type { TopicSeed, VocabSeed } from './types';

import { A1 } from './data/topics-a1';
import { A2 } from './data/topics-a2';
import { B1 } from './data/topics-b1';
import { B2 } from './data/topics-b2';
import { C1 } from './data/topics-c1';
import { C2 } from './data/topics-c2';

export * from './types';
export { verb, irregularVerb } from './conjugations';
export type { ConjugationTable, Tense, Person } from './conjugations';

/** A1-C2 全部大纲 Topic（按级别与学习顺序排列） */
export const CURRICULUM: TopicSeed[] = [...A1, ...A2, ...B1, ...B2, ...C1, ...C2];

/**
 * 全大纲词条去重清单（VocabEntry.word 全局唯一）。
 * 同一词条在多个 Topic 中复用时定义必须一致（由 curriculum.test.ts 校验）。
 */
export function uniqueVocabEntries(): VocabSeed[] {
  const byWord = new Map<string, VocabSeed>();
  for (const topic of CURRICULUM) {
    for (const entry of topic.vocab) {
      byWord.set(entry.word, entry);
    }
  }
  return [...byWord.values()];
}
