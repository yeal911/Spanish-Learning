/**
 * 课程大纲静态数据类型（POLA-54）。
 *
 * 数据以《现代西班牙语》（外语教学与研究出版社，共 6 册）课程结构为蓝本，
 * 级别映射：第 1-2 册 ≈ A1-A2，第 3-4 册 ≈ B1-B2，第 5-6 册 ≈ C1-C2。
 * 数据契约见设计文档 §3（Topic / VocabEntry / TopicVocab）、§3.1（变位表）、§6.1（错误标签）。
 */
import type { ConjugationTable } from './conjugations';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export type WordType = 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';

/** NOUN 阴阳性（§3 VocabEntry.gender：M / F） */
export type Gender = 'M' | 'F';

/** §6.1 十项错误标签字典 key（与 ErrorTag 表预置数据一致） */
export const ERROR_TAG_KEYS = [
  'GENDER_AGREEMENT',
  'VERB_CONJ',
  'SER_ESTAR',
  'TENSE',
  'PREPOSITION',
  'WORD_ORDER',
  'PRONOUN',
  'SPELLING',
  'WORD_CHOICE',
  'REGISTER',
] as const;

export type ErrorTagKey = (typeof ERROR_TAG_KEYS)[number];

/** 词汇字典条目（§3 VocabEntry；translationZh / translationEn 双必填） */
export interface VocabSeed {
  /** 西语原词/短语（词条形式；NOUN 惯例带定冠词，如 "la carta"） */
  word: string;
  wordType: WordType;
  translationZh: string;
  translationEn: string;
  /** NOUN 必填：阴阳性 */
  gender?: Gender;
  /** VERB 必填：§3.1 五时态 × 六人称变位表 */
  conjugations?: ConjugationTable;
  exampleSentence?: string;
}

/** 大纲 Topic（§3 Topic） */
export interface TopicSeed {
  level: CefrLevel;
  /** 级别内学习顺序（从 1 起、连续递增） */
  sortOrder: number;
  /** Topic 名称（西语标题） */
  title: string;
  titleLocal: { 'zh-CN': string; en: string };
  /** 多语说明（POLA-94）：1-2 句描述该主题的场景与学习内容，与词汇表 / grammarFocus 呼应 */
  description: { 'zh-CN': string; en: string };
  /** 语法重点（如 "Presente de Indicativo"） */
  grammarFocus: string;
  /** 该 Topic 训练的错误标签（从 §6.1 字典选取） */
  errorTagKeys: ErrorTagKey[];
  /** 5-10 个关联词条（经 TopicVocab 关联；跨 Topic 复用同一词条） */
  vocab: VocabSeed[];
}
