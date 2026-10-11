/**
 * Agent 引擎共享类型（§11）。
 *
 * PLANNER / EXAMINER 本阶段为确定性实现（简化调度 / 字典变位表出题，
 * 见各模块注释）；TUTOR / SUMMARIZER 走 LLM JSON Mode，离线时回退到
 * 确定性生成器（开发/测试环境无供应商 Key 也能走通闭环）。
 */
import type { SrsGrade } from '../services/srs';

export type AgentKey =
  | 'PLANNER'
  | 'TUTOR'
  | 'EXAMINER'
  | 'SUMMARIZER'
  | 'LEXICOGRAPHER'
  | 'AUTHOR'
  | 'GRADER'
  | 'REFLECTOR';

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

// -------------------- 每日文章练习（POLA-79 / POLA-80） --------------------

/** 文章练习题型：5 选择 + 5 填空 + 5 造句（questionId 1-15，按题型分段）。 */
export type ArticleQuestionType = 'MULTIPLE_CHOICE' | 'FILL_IN_BLANK' | 'SENTENCE';

/** 落库题目（ArticlePractice.questions JSON 元素；answerKey 仅服务端持有）。 */
export interface ArticleQuestion {
  questionId: number; // 1-5 MULTIPLE_CHOICE、6-10 FILL_IN_BLANK、11-15 SENTENCE
  type: ArticleQuestionType;
  prompt: string;
  options: string[] | null; // 仅 MULTIPLE_CHOICE 非 null（4 项）
  answerKey: string;
  assessmentPoint: string;
}

/** 客户端视角题目（GENERATED 态剥离 answerKey，防泄题）。 */
export interface ArticleQuestionView {
  questionId: number;
  type: ArticleQuestionType;
  prompt: string;
  options: string[] | null;
  assessmentPoint: string;
}

/** AUTHOR 生词词性（与 VocabEntry.wordType / 生词本口径一致）。 */
export type ArticleVocabularyWordType = 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';

/** AUTHOR 同次调用输出的生词（ArticlePractice.vocabulary JSON 元素，POLA-103）。 */
export interface ArticleVocabularyItem {
  word: string; // 西语生词/短语（须出现在文章中）
  translationZh: string;
  translationEn: string;
  wordType: ArticleVocabularyWordType;
  exampleSentence?: string; // 文章内原句（可选）
}

/** 学生作答（ArticlePractice.answers JSON 元素）。 */
export interface ArticleAnswer {
  questionId: number;
  answer: string;
}

/** 逐题批改结果（ArticlePractice.grading.results 元素）。 */
export interface ArticleGradingResult {
  questionId: number;
  correct: boolean;
  feedback: string; // 按 User.locale 写，西语引用保持西语
}

/** GRADER 输出（score 由服务端按正确数确定性计算后一并落库）。 */
export interface GraderOutput {
  results: ArticleGradingResult[]; // 与已作答题目逐题对齐（部分提交可为子集，POLA-93）
  overallComment: string;
}

// -------------------- REFLECTOR 知识点总结（POLA-103） --------------------

/** REFLECTOR 输出的结构化知识点（入库 UserKnowledgePoint 的数据源）。 */
export interface ReflectorKnowledgePoint {
  title: string; // 知识点标题（如 "querer que + 虚拟式"）
  explanation: string; // 结构化讲解（按 User.locale 写，西语引用保持西语）
  example?: string; // 西语例句（可选）
}

/** REFLECTOR 输出的总结生词（前端展示用；入库走 vocab-book 复用链）。 */
export interface ReflectorVocabularyItem {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
}

/** REFLECTOR 输出（全量沉淀 ArticlePractice.summary，POLA-103-5）。 */
export interface ReflectorOutput {
  knowledgePoints: ReflectorKnowledgePoint[];
  vocabulary: ReflectorVocabularyItem[];
}
