/**
 * 学生学习端 API 客户端（§9.3 Student APIs）。
 */
import { apiFetch } from './api';

export interface InputCardVocab {
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  type: string;
  gender: string | null;
  exampleSentence?: string | null;
}

export interface InputCard {
  vocab: InputCardVocab[];
  conjugation: { verb: string; tense: string; forms: Record<string, string> } | null;
  goldenPhrase: string;
}

export interface SrsReviewExercise {
  vocabId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  exerciseType: 'CLOZE' | 'TRANSLATION' | 'LISTENING' | 'SENTENCE';
  prompt: string;
  audioUrl: string | null;
  /** LISTENING 选义选项（其余题型为 null）；音频由 Web Speech API 本地合成 */
  options: string[] | null;
}

export interface DailyTask {
  date: string;
  catchUpMode: boolean;
  topicId: number;
  topicTitle: string;
  /** Topic 多语说明（POLA-94）：服务端按 locale 解析，缺失为 null */
  topicDescription: string | null;
  grammarFocus: string | null;
  inputCard: InputCard;
  srsReview: SrsReviewExercise[];
  scenarioQuestion: string;
}

export interface ScenarioCorrection {
  original: string;
  nativeAlternative: string;
  explanation: string;
  errorTags: string[];
}

export interface SubmitPracticeResult {
  score: number;
  corrections: ScenarioCorrection[];
  srsUpdates: {
    vocabId: number;
    grade: 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';
    nextIntervalDays: number;
    nextReviewAt: string;
  }[];
  newMasteryScore: number;
  skillMastery: Record<'VOCAB' | 'GRAMMAR' | 'LISTENING' | 'OUTPUT', number>;
}

export type SrsGrade = 'AGAIN' | 'HARD' | 'GOOD' | 'EASY';

// -------------------- Dashboard v2（§9.3） --------------------

export type SkillKey = 'VOCAB' | 'GRAMMAR' | 'LISTENING' | 'OUTPUT';

export interface Dashboard {
  currentLevel: string;
  completedTopics: number;
  totalTopics: number;
  vocabCount: number;
  dueReviewCount: number;
  streakDays: number;
  skillMastery: { skill: SkillKey; score: number }[];
  topWeakTags: { key: string; weaknessScore: number }[];
  nextMilestone: { nextLevel: string | null; topicsRemaining: number };
}

export interface TrendPoint {
  date: string;
  score: number | null;
  durationSec: number;
  reviewCount: number;
  studied: boolean;
}

export interface WeakPointTag {
  key: string;
  weaknessScore: number;
  hitCount: number;
  lastSeenAt: string;
  suggestedTopics: { topicId: number; title: string }[];
}

export interface ReviewForecastDay {
  date: string;
  dueCount: number;
}

// -------------------- 学习地图（POLA-72-5） --------------------

export type TopicStatus = 'TODO' | 'IN_PROGRESS' | 'COMPLETED';

export interface TopicProgressItem {
  topicId: number;
  title: string;
  /** 多语标题（{"zh-CN": "...", "en": "..."}），缺省回退 title。 */
  titleLocal: Record<string, string> | null;
  grammarFocus: string | null;
  status: TopicStatus;
  masteryScore: number;
  lastStudied: string | null;
}

export interface TopicProgressLevel {
  level: string;
  topics: TopicProgressItem[];
}

export interface TopicProgress {
  currentLevel: string;
  summary: { completed: number; inProgress: number; total: number };
  levels: TopicProgressLevel[];
}

export function fetchDailyTask(): Promise<DailyTask> {
  return apiFetch<DailyTask>('/student/daily-task');
}

export function fetchDashboard(): Promise<Dashboard> {
  return apiFetch<Dashboard>('/student/dashboard');
}

export function fetchTrend(from?: string, to?: string): Promise<{ series: TrendPoint[] }> {
  const query = new URLSearchParams();
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  const qs = query.toString();
  return apiFetch<{ series: TrendPoint[] }>(`/student/progress/trend${qs ? `?${qs}` : ''}`);
}

export function fetchWeakPoints(): Promise<{ weakTags: WeakPointTag[] }> {
  return apiFetch<{ weakTags: WeakPointTag[] }>('/student/progress/weak-points');
}

export function fetchReviewForecast(days = 7): Promise<{ forecast: ReviewForecastDay[] }> {
  return apiFetch<{ forecast: ReviewForecastDay[] }>(`/student/review-forecast?days=${days}`);
}

/** 学习地图：全部级别 Topic 进展（无进度记录按 TODO / 0 / null 返回）。 */
export function fetchTopicProgress(): Promise<TopicProgress> {
  return apiFetch<TopicProgress>('/student/progress/topics');
}

export function submitPractice(input: {
  topicId: number;
  durationSec: number;
  srsAnswers: { vocabId: number; exerciseType: string; userAnswer: string; selfGrade: SrsGrade }[];
  scenarioAnswer: string;
  scenarioQuestion: string;
}): Promise<SubmitPracticeResult> {
  return apiFetch<SubmitPracticeResult>('/student/submit-practice', {
    method: 'POST',
    json: input,
  });
}

// -------------------- LLM 调用日志（POLA-72-3） --------------------

export type LlmLogStatus = 'SUCCESS' | 'ERROR' | 'FALLBACK';

export interface StudentLlmLogEntry {
  id: number;
  agentKey: string;
  /** SUCCESS / ERROR / FALLBACK（POLA-74 三分口径）。 */
  status: LlmLogStatus;
  cacheHit: boolean;
  /** 实际调用的供应商标识（离线回退 / cacheHit 为 null）。 */
  providerName: string | null;
  modelName: string | null;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  errorMessage: string | null;
  createdAt: string;
}

/** 本人调用日志（隐私裁剪：不含 requestPrompt / responseBody）。 */
export function fetchStudentLlmLogs(params: {
  agentKey?: string;
  status?: LlmLogStatus;
  page?: number;
  limit?: number;
}): Promise<{ items: StudentLlmLogEntry[]; page: number; limit: number; total: number }> {
  const query = new URLSearchParams();
  if (params.agentKey) query.set('agentKey', params.agentKey);
  if (params.status) query.set('status', params.status);
  query.set('page', String(params.page ?? 1));
  query.set('limit', String(params.limit ?? 20));
  return apiFetch<{ items: StudentLlmLogEntry[]; page: number; limit: number; total: number }>(
    `/student/llm-logs?${query.toString()}`,
  );
}

/** 本人调用详情（POLA-72-6）：requestPrompt / responseBody 全量不截断。 */
export interface StudentLlmLogDetail extends StudentLlmLogEntry {
  requestPrompt: string;
  responseBody: string;
}

export function fetchStudentLlmLogDetail(id: number): Promise<StudentLlmLogDetail> {
  return apiFetch<StudentLlmLogDetail>(`/student/llm-logs/${id}`);
}

/** 删除本人全部 LLM 日志（不可恢复，POLA-84-4）。 */
export function deleteAllStudentLlmLogs(): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>('/student/llm-logs', { method: 'DELETE' });
}

/** 批量删除选中的本人日志（他人日志 id 服务端不计入；ids 单次上限 500，POLA-84-4）。 */
export function batchDeleteStudentLlmLogs(ids: number[]): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>('/student/llm-logs/batch-delete', {
    method: 'POST',
    json: { ids },
  });
}

// -------------------- 生词本（POLA-72-4） --------------------

export type VocabBookWordType = 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';

export interface VocabBookEntry {
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: string;
  gender: string | null;
}

export interface VocabBookLookup {
  found: boolean;
  alreadyInBook: boolean;
  entry: VocabBookEntry | null;
}

export interface VocabBookAddResult {
  vocabId: number;
  added: boolean;
  entry: VocabBookEntry;
}

export interface VocabBookItem {
  vocabId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: string;
  gender: string | null;
  topicId: number | null;
  topicTitle: string | null;
  masteryLevel: number;
  isMastered: boolean;
  nextReviewAt: string;
  createdAt: string;
}

/** 词条解析链：精确匹配 → 动词变位反查 → found=false（手动补录）。 */
export function lookupVocabBookWord(word: string): Promise<VocabBookLookup> {
  const query = new URLSearchParams({ word });
  return apiFetch<VocabBookLookup>(`/student/vocab-book/lookup?${query.toString()}`);
}

/** LLM 释义解析结果（词典外生词）：word 为入本词（动词变位取原型）。 */
export interface VocabBookGloss {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: VocabBookWordType;
}

/** LLM 释义解析（两段式入本第一阶段，只解析不入本；动词返回原型入本词）。 */
export function glossVocabBookWord(word: string): Promise<VocabBookGloss> {
  return apiFetch<VocabBookGloss>('/student/vocab-book/gloss', {
    method: 'POST',
    json: { word },
  });
}

/** 加入生词本（幂等；词典外生词由后台 LLM 生成中英释义，translation* 仅 API 兼容保留）。 */
export function addVocabBookEntry(input: {
  word: string;
  topicId?: number;
  translationZh?: string;
  translationEn?: string;
  wordType?: VocabBookWordType;
}): Promise<VocabBookAddResult> {
  return apiFetch<VocabBookAddResult>('/student/vocab-book', {
    method: 'POST',
    json: input,
  });
}

/** 本人生词本列表（按加入时间倒序，可按来源 Topic / 是否掌握过滤）。 */
export function fetchVocabBook(params: {
  page?: number;
  limit?: number;
  topicId?: number;
  mastered?: boolean;
}): Promise<{ items: VocabBookItem[]; page: number; limit: number; total: number }> {
  const query = new URLSearchParams();
  query.set('page', String(params.page ?? 1));
  query.set('limit', String(params.limit ?? 20));
  if (params.topicId !== undefined) query.set('topicId', String(params.topicId));
  if (params.mastered !== undefined) query.set('mastered', String(params.mastered));
  return apiFetch<{ items: VocabBookItem[]; page: number; limit: number; total: number }>(
    `/student/vocab-book?${query.toString()}`,
  );
}

/** 切换掌握标记（幂等；非本人记录 → SRS_VOCAB_NOT_FOUND）。返回更新后的条目视图。 */
export function setVocabBookMastered(
  vocabId: number,
  isMastered: boolean,
): Promise<VocabBookItem> {
  return apiFetch<VocabBookItem>(`/student/vocab-book/${vocabId}/mastered`, {
    method: 'PATCH',
    json: { isMastered },
  });
}

/** 删除本人生词（不存在/非本人 → SRS_VOCAB_NOT_FOUND）。 */
export function deleteVocabBookEntry(vocabId: number): Promise<{ vocabId: number }> {
  return apiFetch<{ vocabId: number }>(`/student/vocab-book/${vocabId}`, {
    method: 'DELETE',
  });
}

// -------------------- 每日文章练习（POLA-79 / POLA-81） --------------------

export type ArticlePracticeQuestionType = 'MULTIPLE_CHOICE' | 'FILL_IN_BLANK' | 'SENTENCE';

export interface ArticlePracticeQuestion {
  questionId: number;
  type: ArticlePracticeQuestionType;
  prompt: string;
  /** 仅 MULTIPLE_CHOICE 非 null（4 项）。 */
  options: string[] | null;
  assessmentPoint: string;
  /** 仅 GRADED 态返回（GENERATED 态服务端剥离，防泄题）。 */
  answerKey?: string;
}

export interface ArticlePracticeAnswer {
  questionId: number;
  answer: string;
}

export interface ArticlePracticeGradingResult {
  questionId: number;
  correct: boolean;
  feedback: string;
}

export interface ArticlePracticeGrading {
  results: ArticlePracticeGradingResult[];
  overallComment: string;
  score: number;
}

/** AUTHOR 同次调用生成的文章生词（POLA-103-3，ArticlePractice.vocabulary 元素）。 */
export interface ArticlePracticeVocab {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
  /** 文章内原句（可选）。 */
  exampleSentence?: string | null;
}

/** REFLECTOR 结构化知识点（POLA-103-5，summary.knowledgePoints 元素；渲染由 POLA-103-7 承载）。 */
export interface ArticlePracticeSummaryKnowledgePoint {
  title: string;
  explanation: string;
  /** 西语例句（可选）。 */
  example?: string;
}

/** REFLECTOR 总结生词（summary.vocabulary 元素；展示用，入库走 vocab-book 复用链）。 */
export interface ArticlePracticeSummaryVocab {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
}

/** 批改总结（POLA-103-5）：GRADED 后由「总结」触发 REFLECTOR 生成并全量沉淀；渲染由 POLA-103-7 承载。 */
export interface ArticlePracticeSummary {
  knowledgePoints: ArticlePracticeSummaryKnowledgePoint[];
  vocabulary: ArticlePracticeSummaryVocab[];
}

export interface ArticlePractice {
  id: number;
  topicId: number;
  topicTitle: string;
  level: string;
  title: string;
  article: string;
  /** POLA-103-4 两阶段提交：SUBMITTED = 作答已落库、批改未完成，可由 grade 端点重试。 */
  status: 'GENERATED' | 'SUBMITTED' | 'GRADED';
  practiceDate: string;
  createdAt: string;
  submittedAt: string | null;
  score: number | null;
  questions: ArticlePracticeQuestion[];
  /** AUTHOR 同次生成的生词（POLA-103-3）；列为空 → null（旧数据兼容）。 */
  vocabulary: ArticlePracticeVocab[] | null;
  answers: ArticlePracticeAnswer[] | null;
  grading: ArticlePracticeGrading | null;
  /** 作答耗时秒数（POLA-103-4，提交时随 payload 落库）。 */
  durationSec: number | null;
  /** REFLECTOR 总结输出（GRADED 且已总结时返回，POLA-103-5；渲染由 POLA-103-7 承载）。 */
  summary: ArticlePracticeSummary | null;
  /** 最近一次总结生成时间（UTC；未总结为 null）。 */
  summarizedAt: string | null;
}

/** 今日文章练习预览（POLA-84-2）：NONE 态只含 topic + level，绝不触发 LLM 生成。 */
export interface ArticlePracticeTodayPreview {
  status: 'NONE' | 'GENERATED' | 'SUBMITTED' | 'GRADED';
  practice: ArticlePractice | null;
  /** topicDescription 由 POLA-94 后端随 locale 解析返回（可为 null）；前端容忍式渲染。 */
  topic: { topicId: number; topicTitle: string; topicDescription?: string | null } | null;
  level: string;
}

/** 今日练习预览（GET，不触发 LLM）：先渲染 Topic 卡片，再由前端倒计时触发生成。 */
export function fetchTodayArticlePracticePreview(): Promise<ArticlePracticeTodayPreview> {
  return apiFetch<ArticlePracticeTodayPreview>('/student/article-practice/today');
}

/** 获取或生成今日文章练习（幂等：同日重复调用不重复生成）。 */
export function getOrGenerateTodayArticlePractice(): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>('/student/article-practice', { method: 'POST' });
}

/** 提交作答并批改（须恰覆盖全部题目；已批改 → ARTICLE_PRACTICE_ALREADY_SUBMITTED）。
 * durationSec 为作答耗时秒数（POLA-103-4，可选，随第一阶段落库）。 */
export function submitArticlePractice(
  id: number,
  answers: ArticlePracticeAnswer[],
  durationSec?: number,
): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>(`/student/article-practice/${id}/submit`, {
    method: 'POST',
    json: durationSec != null ? { answers, durationSec } : { answers },
  });
}

/** 重新生成文章（POLA-103-3）：仅 GENERATED 态可调（否则 409），原地替换
 * 文章/题目/生词并清空作答/批改/耗时/总结字段。 */
export function regenerateArticlePractice(id: number): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>(`/student/article-practice/${id}/regenerate`, {
    method: 'POST',
  });
}

/** 批改失败重试（POLA-103-4）：读已落库作答重新批改，仅 SUBMITTED 态可重试。 */
export function gradeArticlePractice(id: number): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>(`/student/article-practice/${id}/grade`, {
    method: 'POST',
  });
}

/** 知识点总结（POLA-103-5）：REFLECTOR 结构化总结并沉淀 summary / summarizedAt。 */
export function summarizeArticlePractice(id: number): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>(`/student/article-practice/${id}/summary`, {
    method: 'POST',
  });
}

/** 总结入库（POLA-103-5）：知识点写 UserKnowledgePoint + 生词复用 vocab-book 入本链。 */
export function saveArticleKnowledge(
  id: number,
  vocabWords: string[],
): Promise<{ savedKnowledgePointCount: number; savedVocabCount: number }> {
  return apiFetch<{ savedKnowledgePointCount: number; savedVocabCount: number }>(
    `/student/article-practice/${id}/knowledge/save`,
    { method: 'POST', json: { vocabWords } },
  );
}

/** 练习记录列表项（不含正文与题目，POLA-79-1）。 */
export interface ArticlePracticeHistoryItem {
  id: number;
  topicTitle: string;
  level: string;
  title: string;
  status: 'GENERATED' | 'SUBMITTED' | 'GRADED';
  score: number | null;
  practiceDate: string;
  createdAt: string;
  submittedAt: string | null;
}

/** 本人练习记录列表（createdAt 倒序，分页）。 */
export function fetchArticlePracticeHistory(params: {
  page?: number;
  limit?: number;
}): Promise<{ items: ArticlePracticeHistoryItem[]; page: number; limit: number; total: number }> {
  const query = new URLSearchParams();
  query.set('page', String(params.page ?? 1));
  query.set('limit', String(params.limit ?? 20));
  return apiFetch<{ items: ArticlePracticeHistoryItem[]; page: number; limit: number; total: number }>(
    `/student/article-practice?${query.toString()}`,
  );
}

/** 本人练习详情（他人/不存在 → ARTICLE_PRACTICE_NOT_FOUND）。 */
export function fetchArticlePracticeDetail(id: number): Promise<ArticlePractice> {
  return apiFetch<ArticlePractice>(`/student/article-practice/${id}`);
}
