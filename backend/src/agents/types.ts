/**
 * Agent 引擎共享类型（§11）。
 *
 * PLANNER / EXAMINER 本阶段为确定性实现（简化调度 / 字典变位表出题，
 * 见各模块注释）；TUTOR / SUMMARIZER 走 LLM JSON Mode，离线时回退到
 * 确定性生成器（开发/测试环境无供应商 Key 也能走通闭环）。
 */
import type { SrsGrade } from '../services/srs';

export type AgentKey = 'PLANNER' | 'TUTOR' | 'EXAMINER' | 'SUMMARIZER' | 'LEXICOGRAPHER';

/** 输入卡片词条（释义/词性/阴阳性取自 VocabEntry 字典，确定性数据，§3.1）。 */
export interface InputCardVocab {
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  type: string;
  gender: string | null;
  exampleSentence: string | null;
}

/** 输入卡片动词变位块（取自字典变位表，按级别选时态，§3.1 级别-时态映射）。 */
export interface InputCardConjugation {
  verb: string;
  tense: string;
  forms: Record<string, string>;
}

export interface InputCard {
  vocab: InputCardVocab[];
  conjugation: InputCardConjugation | null;
  goldenPhrase: string;
}

/** SRS 微练习（Examiner 确定性生成；expectedAnswer 仅服务端持有，不下发）。 */
export type ExerciseType = 'CLOZE' | 'TRANSLATION' | 'LISTENING' | 'SENTENCE';

export interface SrsExercise {
  vocabId: number; // UserVocabulary.id
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  exerciseType: ExerciseType;
  prompt: string;
  expectedAnswer: string;
  audioUrl: string | null; // LISTENING 题型 TTS 地址（音频由前端 Web Speech API 合成，恒为 null）
  options: string[] | null; // LISTENING 选义选项（含确定性干扰项），其余题型为 null
}

/** 客户端视角的微练习（§9.3 srsReview[]，不含答案）。 */
export interface SrsExerciseView {
  vocabId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  exerciseType: ExerciseType;
  prompt: string;
  audioUrl: string | null;
  options: string[] | null;
}

/** TUTOR 的 LLM 生成部分：实用句型 + 情景问题（词条与变位不走 LLM）。 */
export interface TutorLlmOutput {
  goldenPhrase: string;
  scenarioQuestion: string;
}

/** SUMMARIZER 批改结果（JSON Schema 强约束，§6.1 / §11）。 */
export interface ScenarioCorrection {
  original: string;
  nativeAlternative: string;
  explanation: string; // 按 User.locale 生成
  errorTags: string[]; // 仅可取 ErrorTag 字典 key
}

export interface SummarizerOutput {
  corrections: ScenarioCorrection[];
  errorTags: string[]; // 全部命中的标签并集
  grade: SrsGrade; // 情景输出的自动四档评分
  score: number; // 1-100
}
