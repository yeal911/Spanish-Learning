/**
 * 管理端 API 客户端（§9.4 Admin APIs）。
 *
 * 覆盖五模块：大纲配置 / 词汇字典 / Agent Prompt 热更新 /
 * LLM 供应商与调用日志 / 学生管理。
 */
import { apiFetch } from './api';

// -------------------- 大纲配置（/admin/curriculum） --------------------

export interface AdminTopic {
  id: number;
  level: string;
  sortOrder: number;
  title: string;
  titleLocal: string | null;
  descriptionLocal: string | null;
  grammarFocus: string | null;
  errorTagKeys: string | null;
  vocabEntryIds: number[];
}

export interface TopicInput {
  level: string;
  sortOrder: number;
  title: string;
  titleLocal?: Record<string, string>;
  descriptionLocal?: Record<string, string>;
  grammarFocus?: string;
  errorTagKeys?: string[];
  vocabEntryIds?: number[];
}

export interface CoursePackage {
  topics: (TopicInput & { vocab?: VocabEntryInput[] })[];
}

export function fetchCurriculum(level?: string): Promise<{ topics: AdminTopic[] }> {
  const qs = level ? `?level=${encodeURIComponent(level)}` : '';
  return apiFetch<{ topics: AdminTopic[] }>(`/admin/curriculum${qs}`);
}

export function createTopic(input: TopicInput): Promise<AdminTopic> {
  return apiFetch<AdminTopic>('/admin/curriculum/topic', { method: 'POST', json: input });
}

export function updateTopic(id: number, input: Partial<TopicInput>): Promise<AdminTopic> {
  return apiFetch<AdminTopic>(`/admin/curriculum/topic/${id}`, { method: 'PUT', json: input });
}

export function deleteTopic(id: number): Promise<{ deletedTopicId: number }> {
  return apiFetch<{ deletedTopicId: number }>(`/admin/curriculum/topic/${id}`, { method: 'DELETE' });
}

export function reorderTopics(items: { id: number; sortOrder: number }[]): Promise<{ updated: number }> {
  return apiFetch<{ updated: number }>('/admin/curriculum/reorder', { method: 'PUT', json: { items } });
}

export function exportCurriculum(level?: string): Promise<CoursePackage> {
  const qs = level ? `?level=${encodeURIComponent(level)}` : '';
  return apiFetch<CoursePackage>(`/admin/curriculum/export${qs}`);
}

export function importCurriculum(pkg: CoursePackage): Promise<{ importedTopics: number; importedVocabEntries: number }> {
  return apiFetch<{ importedTopics: number; importedVocabEntries: number }>('/admin/curriculum/import', {
    method: 'POST',
    json: pkg,
  });
}

// -------------------- 词汇字典（/admin/vocab） --------------------

export interface ConjugationTable {
  infinitive: string;
  tenses: Record<string, Record<string, string>>;
}

export interface VocabEntryInput {
  word: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
  translationZh: string;
  translationEn: string;
  gender?: 'M' | 'F';
  conjugations?: ConjugationTable;
  exampleSentence?: string;
  isActive?: boolean;
  topicIds?: number[];
}

export interface AdminVocabEntry
  extends Omit<VocabEntryInput, 'gender' | 'conjugations' | 'exampleSentence' | 'topicIds'> {
  id: number;
  gender: 'M' | 'F' | null;
  conjugations: string | null;
  exampleSentence: string | null;
  isActive: boolean;
  topicIds: number[];
}

export interface VocabListResult {
  items: AdminVocabEntry[];
  page: number;
  limit: number;
  total: number;
}

export function fetchVocabList(params: {
  search?: string;
  type?: string;
  topicId?: number;
  page?: number;
  limit?: number;
}): Promise<VocabListResult> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.type) query.set('type', params.type);
  if (params.topicId) query.set('topicId', String(params.topicId));
  query.set('page', String(params.page ?? 1));
  query.set('limit', String(params.limit ?? 20));
  return apiFetch<VocabListResult>(`/admin/vocab?${query.toString()}`);
}

export function createVocabEntry(input: VocabEntryInput): Promise<AdminVocabEntry> {
  return apiFetch<AdminVocabEntry>('/admin/vocab', { method: 'POST', json: input });
}

export function updateVocabEntry(id: number, input: Partial<VocabEntryInput>): Promise<AdminVocabEntry> {
  return apiFetch<AdminVocabEntry>(`/admin/vocab/${id}`, { method: 'PUT', json: input });
}

export function deleteVocabEntry(id: number): Promise<{ deletedVocabEntryId?: number; deactivatedVocabEntryId?: number }> {
  return apiFetch<{ deletedVocabEntryId?: number; deactivatedVocabEntryId?: number }>(`/admin/vocab/${id}`, {
    method: 'DELETE',
  });
}

export function fetchConjugations(id: number): Promise<{ vocabEntryId: number; word: string; conjugations: ConjugationTable | null }> {
  return apiFetch<{ vocabEntryId: number; word: string; conjugations: ConjugationTable | null }>(
    `/admin/vocab/${id}/conjugations`,
  );
}

export function batchImportVocab(entries: VocabEntryInput[]): Promise<{ imported: number }> {
  return apiFetch<{ imported: number }>('/admin/vocab/batch-import', { method: 'POST', json: { entries } });
}

export function exportVocab(type?: string): Promise<{ entries: VocabEntryInput[] }> {
  const qs = type ? `?type=${encodeURIComponent(type)}` : '';
  return apiFetch<{ entries: VocabEntryInput[] }>(`/admin/vocab/export${qs}`);
}

// -------------------- Agent 配置（/admin/agents） --------------------

/** 生效 LLM 来源（POLA-70，与后端 resolveEffectiveLlm 同口径）。 */
export type EffectiveLlmSource = 'AGENT' | 'GLOBAL' | 'ENV' | 'OFFLINE';

/** 该 Agent 实际调用的 LLM（绑定失效回退时 source ≠ AGENT，UI 据此提示）。 */
export interface EffectiveLlm {
  source: EffectiveLlmSource;
  providerName?: string;
  modelName?: string;
}

export interface AgentConfig {
  agentKey: 'PLANNER' | 'TUTOR' | 'EXAMINER' | 'SUMMARIZER' | string;
  agentName: string;
  systemPrompt: string;
  temperature: number;
  promptVersion: number;
  /** POLA-100：内置默认 Agent，禁止删除（服务端 403 AGENT_CANNOT_DELETE_DEFAULT）。 */
  isDefault: boolean;
  llmConfigId: number | null;
  /** 每次调用的超时毫秒数；null = 跟随 env 全局默认（POLA-84-1）。 */
  timeoutMs: number | null;
  effectiveLlm: EffectiveLlm;
  updatedAt: string;
}

export function fetchAgents(): Promise<{ agents: AgentConfig[] }> {
  return apiFetch<{ agents: AgentConfig[] }>('/admin/agents');
}

export function updateAgent(
  agentKey: string,
  input: {
    systemPrompt?: string;
    temperature?: number;
    llmConfigId?: number | null;
    /** null = 恢复跟随 env 全局默认（POLA-84-1）。 */
    timeoutMs?: number | null;
  },
): Promise<{ agentKey: string; promptVersion: number; cacheInvalidated: boolean; updatedAt: string }> {
  return apiFetch<{ agentKey: string; promptVersion: number; cacheInvalidated: boolean; updatedAt: string }>(
    `/admin/agents/${agentKey}`,
    { method: 'PUT', json: input },
  );
}

/**
 * 删除 Agent（POLA-100）：仅非默认 Agent 可删；
 * 默认 Agent 后端拒删（403 AGENT_CANNOT_DELETE_DEFAULT），UI 不渲染删除入口。
 */
export function deleteAgent(agentKey: string): Promise<{ agentKey: string; deleted: boolean }> {
  return apiFetch<{ agentKey: string; deleted: boolean }>(`/admin/agents/${agentKey}`, { method: 'DELETE' });
}

// -------------------- LLM 供应商与日志（/admin/llm-*） --------------------

/** 接口协议格式（POLA-69 双格式适配，与后端 LlmProviderConfig.apiFormat 同口径）。 */
export type LlmApiFormat = 'openai_compatible' | 'anthropic';

export interface LlmProvider {
  id: number;
  provider: string;
  modelName: string;
  baseUrl: string | null;
  apiFormat: LlmApiFormat;
  isActive: boolean;
  hasApiKey: boolean;
  maskedApiKey: string | null;
}

export function fetchLlmProviders(): Promise<{ providers: LlmProvider[] }> {
  return apiFetch<{ providers: LlmProvider[] }>('/admin/llm-providers');
}

export function createLlmProvider(input: {
  provider: string;
  modelName: string;
  apiKey?: string;
  baseUrl?: string;
  apiFormat?: LlmApiFormat;
  isActive?: boolean;
}): Promise<LlmProvider> {
  return apiFetch<LlmProvider>('/admin/llm-providers', { method: 'POST', json: input });
}

export function updateLlmProvider(
  id: number,
  input: Partial<{
    provider: string;
    modelName: string;
    apiKey: string;
    baseUrl: string;
    apiFormat: LlmApiFormat;
    isActive: boolean;
  }>,
): Promise<LlmProvider> {
  return apiFetch<LlmProvider>(`/admin/llm-providers/${id}`, { method: 'PUT', json: input });
}

export interface LlmLogEntry {
  id: number;
  agentKey: string;
  userId: number | null;
  /** 调用用户（POLA-68-3；userId 为空 → null，如离线回退记录）。 */
  username: string | null;
  email: string | null;
  cacheHit: boolean;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  requestPrompt: string;
  responseBody: string;
  /** SUCCESS / ERROR / FALLBACK（POLA-74：离线回退不再记 SUCCESS）。 */
  status: string;
  errorMessage: string | null;
  /** 实际调用的供应商标识（env 回退记 'ENV'；离线回退 / cacheHit 为 null，POLA-74）。 */
  providerName: string | null;
  /** 实际调用的模型名（离线回退 / cacheHit 为 null）。 */
  modelName: string | null;
  createdAt: string;
}

/** 调用详情（POLA-68-3）：requestPrompt / responseBody 全量不截断。 */
export interface LlmLogDetail extends LlmLogEntry {}

export function fetchLlmLogs(params: {
  agentKey?: string;
  username?: string;
  cacheHit?: boolean;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<{ items: LlmLogEntry[]; page: number; limit: number; total: number }> {
  const query = new URLSearchParams();
  if (params.agentKey) query.set('agentKey', params.agentKey);
  if (params.username) query.set('username', params.username);
  if (params.cacheHit !== undefined) query.set('cacheHit', String(params.cacheHit));
  if (params.status) query.set('status', params.status);
  query.set('page', String(params.page ?? 1));
  query.set('limit', String(params.limit ?? 20));
  return apiFetch<{ items: LlmLogEntry[]; page: number; limit: number; total: number }>(
    `/admin/llm-logs?${query.toString()}`,
  );
}

export function fetchLlmLogDetail(id: number): Promise<LlmLogDetail> {
  return apiFetch<LlmLogDetail>(`/admin/llm-logs/${id}`);
}

/** 删除全部 LLM 日志（所有用户，不可恢复，POLA-84-4）。 */
export function deleteAllLlmLogs(): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>('/admin/llm-logs', { method: 'DELETE' });
}

/** 批量删除选中日志（ids 单次上限 500，POLA-84-4）。 */
export function batchDeleteLlmLogs(ids: number[]): Promise<{ deletedCount: number }> {
  return apiFetch<{ deletedCount: number }>('/admin/llm-logs/batch-delete', {
    method: 'POST',
    json: { ids },
  });
}

// -------------------- 学习分析（/admin/analytics，§6.4） --------------------

export interface AnalyticsOverview {
  totalStudents: number;
  activeStudents: number;
  levelDistribution: { level: string; count: number }[];
  dailyActivity: { date: string; activeCount: number }[];
  scoreTrend: { date: string; avgScore: number | null }[];
  atRisk: {
    lastScanAt: string | null;
    counts: Record<RiskFlag, number>;
    students: {
      id: number;
      username: string;
      email: string;
      currentLevel: string;
      lastStudyAt: string | null;
      riskFlags: RiskFlag[];
    }[];
  };
}

export function fetchAnalyticsOverview(): Promise<AnalyticsOverview> {
  return apiFetch<AnalyticsOverview>('/admin/analytics/overview');
}

// -------------------- 错误标签维护（/admin/error-tags，§9.4） --------------------

export interface AdminErrorTag {
  key: string;
  category: 'GRAMMAR' | 'VOCAB' | 'USAGE' | string;
  labelLocal: Record<string, string> | null;
  isActive: boolean;
}

export function fetchErrorTags(): Promise<{ tags: AdminErrorTag[] }> {
  return apiFetch<{ tags: AdminErrorTag[] }>('/admin/error-tags');
}

export function updateErrorTag(
  key: string,
  input: Partial<{ labelLocal: Record<string, string>; category: 'GRAMMAR' | 'VOCAB' | 'USAGE'; isActive: boolean }>,
): Promise<AdminErrorTag> {
  return apiFetch<AdminErrorTag>(`/admin/error-tags/${encodeURIComponent(key)}`, {
    method: 'PUT',
    json: input,
  });
}

// -------------------- 定时任务（/admin/jobs，§12.2） --------------------

export interface JobStatus {
  jobKey: 'at-risk-scan' | 'mastery-summary' | string;
  schedule: string;
  timezone: string;
  description: string;
  running: boolean;
  lastRun: { jobKey: string; startedAt: string; finishedAt: string; summary: Record<string, number> } | null;
}

export function fetchJobs(): Promise<{ jobs: JobStatus[] }> {
  return apiFetch<{ jobs: JobStatus[] }>('/admin/jobs');
}

export function runJob(jobKey: string): Promise<JobStatus['lastRun']> {
  return apiFetch<JobStatus['lastRun']>(`/admin/jobs/${encodeURIComponent(jobKey)}/run`, {
    method: 'POST',
    json: {},
  });
}

// -------------------- LLM 成本报表（/admin/llm/cost-report，§7 监控口径） --------------------

export interface LlmCostReport {
  days: number;
  totals: {
    calls: number;
    realCalls: number;
    cacheHits: number;
    cacheHitRate: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedSavedTokens: number;
    errors: number;
    errorRate: number;
    errorRateAlert: boolean;
    /** POLA-74：离线回退次数（未发生真实调用）与占全部调用记录比例。 */
    fallbacks: number;
    fallbackRate: number;
  };
  byAgent: {
    agentKey: string;
    calls: number;
    realCalls: number;
    cacheHits: number;
    fallbacks: number;
    totalTokens: number;
    errors: number;
    errorRate: number;
  }[];
  daily: {
    date: string;
    realCalls: number;
    cacheHits: number;
    fallbacks: number;
    totalTokens: number;
    errors: number;
  }[];
}

export function fetchLlmCostReport(days = 30): Promise<LlmCostReport> {
  return apiFetch<LlmCostReport>(`/admin/llm/cost-report?days=${days}`);
}

// -------------------- 学生管理（/admin/students） --------------------

export type RiskFlag = 'DISENGAGED' | 'SLIDING_SCORE' | 'REVIEW_BACKLOG';

export interface AdminStudent {
  id: number;
  email: string;
  username: string;
  currentLevel: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  dailyGoalMin: number;
  timezone: string;
  locale: string;
  lastLoginAt: string | null;
  lastStudyAt: string | null;
  createdAt: string;
  riskFlags: RiskFlag[];
}

export interface AdminStudentDetail extends AdminStudent {
  interests: string | null;
  notes: string | null;
  stats: { vocabCount: number; dueReviewCount: number; completedTopics: number };
}

export interface LearningReport {
  trend: { date: string; score: number | null; durationSec: number; reviewCount: number; studied: boolean }[];
  weakTags: { key: string; weaknessScore: number; hitCount: number; lastSeenAt: string; suggestedTopics: { topicId: number; title: string }[] }[];
  dueBacklog: number;
  riskFlags: RiskFlag[];
}

export function fetchStudents(params: { search?: string; status?: string; risk?: string } = {}): Promise<{ items: AdminStudent[]; total: number }> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.status) query.set('status', params.status);
  if (params.risk) query.set('risk', params.risk);
  const qs = query.toString();
  return apiFetch<{ items: AdminStudent[]; total: number }>(`/admin/students${qs ? `?${qs}` : ''}`);
}

export function createStudent(input: {
  email: string;
  username: string;
  password: string;
  currentLevel?: string;
  interests?: string;
  dailyGoalMin?: number;
  timezone?: string;
  locale?: string;
}): Promise<{ id: number; email: string; username: string }> {
  return apiFetch<{ id: number; email: string; username: string }>('/admin/students', {
    method: 'POST',
    json: input,
  });
}

export function fetchStudentDetail(id: number): Promise<AdminStudentDetail> {
  return apiFetch<AdminStudentDetail>(`/admin/students/${id}`);
}

export function updateStudent(
  id: number,
  input: Partial<{
    email: string;
    username: string;
    password: string;
    currentLevel: string;
    interests: string | null;
    dailyGoalMin: number;
    timezone: string;
    locale: string;
    status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    notes: string | null;
  }>,
): Promise<{ id: number; email: string; username: string; status: string }> {
  return apiFetch<{ id: number; email: string; username: string; status: string }>(`/admin/students/${id}`, {
    method: 'PUT',
    json: input,
  });
}

/** 删除学生（POLA-84-5）：后端单事务级联清理该生全部数据。 */
export function deleteStudent(id: number): Promise<{ deletedUserId: number }> {
  return apiFetch<{ deletedUserId: number }>(`/admin/students/${id}`, { method: 'DELETE' });
}

export function resetStudentPassword(id: number, newPassword?: string): Promise<{ id: number; generatedPassword?: string }> {
  return apiFetch<{ id: number; generatedPassword?: string }>(`/admin/students/${id}/reset-password`, {
    method: 'POST',
    json: newPassword ? { newPassword } : {},
  });
}

export function resetStudentProgress(id: number): Promise<{ id: number; resetAt: string }> {
  return apiFetch<{ id: number; resetAt: string }>(`/admin/students/${id}/reset-progress`, { method: 'POST' });
}

export function fetchLearningReport(id: number): Promise<LearningReport> {
  return apiFetch<LearningReport>(`/admin/students/${id}/learning-report`);
}

// -------------------- 单学生学习情况分析（/admin/students/:id/analytics，POLA-116-4） --------------------

/** 单学生分析（POLA-116-4）：概览 / 每日趋势 / Topic 进度 / 薄弱项 / 最近练习。 */
export interface StudentAnalytics {
  student: { id: number; username: string; currentLevel: string };
  overview: {
    totalPractices: number;
    completedPractices: number;
    avgScore: number;
    streakDays: number;
    lastActiveAt: string | null;
    memberSince: string;
  };
  /** 近 30 天（date = YYYY-MM-DD，按学生时区日界）。 */
  dailyTrend: { date: string; practices: number; avgScore: number }[];
  topicProgress: {
    topicId: number;
    title: string;
    status: 'TODO' | 'IN_PROGRESS' | 'COMPLETED' | string;
    masteryScore: number;
    lastStudied: string | null;
  }[];
  weakAreas: { topicId: number; title: string; masteryScore: number; errorCount: number }[];
  /** 最近已提交练习（最新在前，默认 20 条）；score 为批改完成前的空值。 */
  recentPractices: { id: number; articleTitle: string; score: number | null; submittedAt: string }[];
}

export function fetchStudentAnalytics(id: number): Promise<StudentAnalytics> {
  return apiFetch<StudentAnalytics>(`/admin/students/${id}/analytics`);
}
