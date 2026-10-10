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
