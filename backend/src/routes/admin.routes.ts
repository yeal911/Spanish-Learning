/**
 * 管理员后台接口（§9.4 Admin APIs），全部要求 SUPER_ADMIN 角色。
 *
 * 覆盖模块（§8）：
 * - 大纲配置   GET/POST/PUT/DELETE /admin/curriculum*（含拖拽排序、TopicVocab 勾选、JSON 导入导出）
 * - 词汇字典   GET/POST/PUT/DELETE /admin/vocab*（双释义必填、§3.1 变位表、批量导入导出）
 * - Agent 配置 GET/PUT/DELETE /admin/agents*（Prompt 热更新 → promptVersion+1 → 缓存失效；
 *              DELETE 内置默认 Agent 拒删 403，POLA-100）
 * - LLM 供应   GET/POST/PUT /admin/llm-providers*（Key 脱敏返回）
 * - LLM 日志   GET /admin/llm-logs（分页 + agentKey/username/cacheHit 过滤，审计含 cacheHit）
 *              GET /admin/llm-logs/:id（调用详情：输入/输出全量不截断，POLA-68-3）
 *              DELETE /admin/llm-logs、POST /admin/llm-logs/batch-delete（全删/删选中，POLA-84-4）
 * - 成本报表   GET /admin/llm/cost-report（Token 支出、缓存节省、报错率告警，§7 监控口径）
 * - 学习分析   GET /admin/analytics/overview（级别分布 / 日活跃 / 得分趋势 / at-risk，§6.4）
 * - 错误标签   GET/PUT /admin/error-tags*（启用/停用、多语标签名，§9.4）
 * - 定时任务   GET /admin/jobs、POST /admin/jobs/:jobKey/run（§12.2 手动触发验证）
 * - 学生管理   GET/POST/PUT/DELETE /admin/students*（CRUD、重置密码、重置进度、
 *              级联删除、risk 过滤、learning-report、单学生分析 analytics）
 */
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import { llmEnvFallback, resolveEffectiveLlm } from '../lib/llm';
import prisma from '../lib/prisma';
import { authenticate, requireRole } from '../middleware/auth';
import { getAnalyticsOverview } from '../services/analytics';
import { getStudentAnalytics } from '../services/admin-student-analytics';
import { computeRiskFlags, getLearningReport, type RiskFlag } from '../services/dashboard';
import { parseBody, parsePagination } from '../lib/validate';
import { getJobsStatus, runJobNow, type JobKey } from '../jobs/scheduler';
import { utcNow } from '../utils/datetime';

const adminAuth = [authenticate, requireRole('SUPER_ADMIN')];

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
const WORD_TYPES = ['NOUN', 'VERB', 'ADJ', 'PHRASE'] as const;

/** 本地化 JSON 字段（titleLocal / descriptionLocal / labelLocal）：任意语言键 → 文案。 */
const localizedStringSchema = z.record(z.string().min(1));

const topicSchema = z.object({
  level: z.enum(LEVELS),
  sortOrder: z.number().int().min(0),
  title: z.string().min(1),
  titleLocal: localizedStringSchema.optional(),
  descriptionLocal: localizedStringSchema.optional(),
  grammarFocus: z.string().optional(),
  errorTagKeys: z.array(z.string()).optional(),
  vocabEntryIds: z.array(z.number().int().positive()).optional(),
});

const vocabEntrySchema = z.object({
  word: z.string().min(1),
  wordType: z.enum(WORD_TYPES),
  translationZh: z.string().min(1), // 中英双释义双必填（§8）
  translationEn: z.string().min(1),
  gender: z.enum(['M', 'F']).optional(),
  conjugations: z.object({ infinitive: z.string(), tenses: z.record(z.record(z.string())) }).optional(),
  exampleSentence: z.string().optional(),
  isActive: z.boolean().optional(),
  topicIds: z.array(z.number().int().positive()).optional(),
});

/** 课程包（导入/导出契约）：topics[] 各自带词条列表（§8 批量导入导出）。 */
const coursePackageSchema = z.object({
  topics: z.array(
    topicSchema.extend({
      vocab: z.array(vocabEntrySchema).optional(),
    }),
  ),
});

const batchImportSchema = z.object({
  entries: z.array(vocabEntrySchema),
});

const agentUpdateSchema = z.object({
  systemPrompt: z.string().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  llmConfigId: z.number().int().positive().nullable().optional(),
  // POLA-84-1：Agent 级超时毫秒数；null = 恢复跟随 env 全局默认（范围校验见 PUT 处前置检查）
  timeoutMs: z.number().int().min(3000).max(300000).nullable().optional(),
});

const llmProviderSchema = z.object({
  provider: z.string().min(1),
  modelName: z.string().min(1),
  apiKey: z.string().optional(),
  baseUrl: z.string().optional(),
  // 接口协议格式（POLA-69 双格式适配）：缺省 openai_compatible（与 DB 列默认一致）
  apiFormat: z.enum(['openai_compatible', 'anthropic']).optional(),
  isActive: z.boolean().optional(),
});

const studentCreateSchema = z.object({
  email: z.string().email(),
  username: z.string().min(1),
  password: z.string().min(8),
  currentLevel: z.enum(LEVELS).optional(),
  interests: z.string().optional(),
  dailyGoalMin: z.number().int().min(5).max(240).optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
});

const studentUpdateSchema = z.object({
  email: z.string().email().optional(), // POLA-84-5 编辑补齐：邮箱可改（唯一约束前置校验）
  username: z.string().min(1).optional(),
  password: z.string().min(8).optional(), // POLA-84-5 编辑补齐：直接改密（哈希后落库）
  currentLevel: z.enum(LEVELS).optional(),
  interests: z.string().nullable().optional(),
  dailyGoalMin: z.number().int().min(5).max(240).optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
  notes: z.string().nullable().optional(),
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(8).optional(), // 缺省时服务端生成随机密码并返回
});

/** 错误标签维护（§9.4 PUT /admin/error-tags/:key）：多语标签名 + 启用/停用。 */
const errorTagUpdateSchema = z.object({
  labelLocal: localizedStringSchema.optional(),
  category: z.enum(['GRAMMAR', 'VOCAB', 'USAGE']).optional(),
  isActive: z.boolean().optional(),
});

/** LLM 日志批量删除（POLA-84-4）：ids 非空、每项正整数、单次上限 500。 */
const llmLogBatchDeleteSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

/** Topic 视图：附 TopicVocab 词条 ID 列表（管理端勾选回显）。 */
async function topicView(topic: {
  id: number;
  level: string;
  sortOrder: number;
  title: string;
  titleLocal: string | null;
  descriptionLocal: string | null;
  grammarFocus: string | null;
  errorTagKeys: string | null;
}) {
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { topicId: topic.id },
    orderBy: { vocabEntryId: 'asc' },
    select: { vocabEntryId: true },
  });
  return { ...topic, vocabEntryIds: topicVocabs.map((tv) => tv.vocabEntryId) };
}

/** 词条视图：附关联 Topic 列表（§8 "该词出现在哪些 Topic"）。 */
async function vocabView(entry: {
  id: number;
  word: string;
  wordType: string;
  translationZh: string;
  translationEn: string;
  gender: string | null;
  conjugations: string | null;
  exampleSentence: string | null;
  isActive: boolean;
}) {
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { vocabEntryId: entry.id },
    select: { topicId: true },
    orderBy: { topicId: 'asc' },
  });
  return { ...entry, topicIds: topicVocabs.map((tv) => tv.topicId) };
}

/** 同步 Topic 的词条勾选（全量替换 TopicVocab 关联）。 */
async function syncTopicVocab(topicId: number, vocabEntryIds: number[]) {
  await prisma.topicVocab.deleteMany({ where: { topicId } });
  for (const vocabEntryId of vocabEntryIds) {
    const entry = await prisma.vocabEntry.findUnique({ where: { id: vocabEntryId } });
    if (!entry) {
      throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'VOCAB_ENTRY', vocabEntryId, reason: 'NOT_FOUND' });
    }
    await prisma.topicVocab.upsert({
      where: { topicId_vocabEntryId: { topicId, vocabEntryId } },
      update: {},
      create: { topicId, vocabEntryId },
    });
  }
}

/** 同步词条的 Topic 关联（全量替换）。 */
async function syncVocabTopics(vocabEntryId: number, topicIds: number[]) {
  await prisma.topicVocab.deleteMany({ where: { vocabEntryId } });
  for (const topicId of topicIds) {
    const topic = await prisma.topic.findUnique({ where: { id: topicId } });
    if (!topic) {
      throw new AppError('TOPIC_NOT_FOUND', { topicId });
    }
    await prisma.topicVocab.upsert({
      where: { topicId_vocabEntryId: { topicId, vocabEntryId } },
      update: {},
      create: { topicId, vocabEntryId },
    });
  }
}

/** 词条 upsert（按 word 唯一键，导入幂等）。 */
async function upsertVocabEntry(input: z.infer<typeof vocabEntrySchema>) {
  const data = {
    word: input.word,
    wordType: input.wordType,
    translationZh: input.translationZh,
    translationEn: input.translationEn,
    gender: input.gender ?? null,
    conjugations: input.conjugations ? JSON.stringify(input.conjugations) : null,
    exampleSentence: input.exampleSentence ?? null,
    isActive: input.isActive ?? true,
  };
  const entry = await prisma.vocabEntry.upsert({
    where: { word: input.word },
    update: data,
    create: data,
  });
  if (input.topicIds) {
    await syncVocabTopics(entry.id, input.topicIds);
  }
  return entry;
}

/** LLM 供应商视图：API Key 脱敏（只回掩码与是否已配置）。 */
function providerView(p: {
  id: number;
  provider: string;
  modelName: string;
  apiKey: string | null;
  baseUrl: string | null;
  apiFormat: string;
  isActive: boolean;
}) {
  return {
    id: p.id,
    provider: p.provider,
    modelName: p.modelName,
    baseUrl: p.baseUrl,
    apiFormat: p.apiFormat,
    isActive: p.isActive,
    hasApiKey: Boolean(p.apiKey),
    maskedApiKey: p.apiKey ? `${p.apiKey.slice(0, 4)}****${p.apiKey.slice(-4)}` : null,
  };
}

// -------------------- LLM 成本报表（§7 监控口径 / §8 成本监控） --------------------

/** 报错率告警阈值（真实调用失败占比超过 5% 且样本 ≥ 10 时告警）。 */
const LLM_ERROR_RATE_ALERT_THRESHOLD = 0.05;
const LLM_ERROR_RATE_MIN_SAMPLES = 10;

interface LlmCostReport {
  days: number;
  totals: {
    calls: number;
    realCalls: number;
    cacheHits: number;
    cacheHitRate: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    /** 缓存节省 Token（§7 cacheHit 口径）：按真实调用平均 Token 估算命中省下的支出 */
    estimatedSavedTokens: number;
    errors: number;
    errorRate: number;
    errorRateAlert: boolean;
    /** POLA-74：离线回退次数（status='FALLBACK'，未发生真实调用）与占比 */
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

/** GET /admin/llm/cost-report?days=30：Token 支出分析、缓存节省统计、报错率告警。 */
async function buildLlmCostReport(days: number): Promise<LlmCostReport> {
  const since = new Date(utcNow().getTime() - days * 24 * 60 * 60 * 1000);
  const logs = await prisma.llmCallLog.findMany({
    where: { createdAt: { gte: since } },
    select: {
      agentKey: true,
      cacheHit: true,
      promptTokens: true,
      completionTokens: true,
      status: true,
      createdAt: true,
    },
  });

  // POLA-74 三口径：真实调用 = 非 cacheHit 且非 FALLBACK；
  // FALLBACK（离线回退）未发生真实调用，独立计数，不进 errorRate 分母（口径不变）
  const realCalls = logs.filter((l) => !l.cacheHit && l.status !== 'FALLBACK');
  const cacheHits = logs.filter((l) => l.cacheHit).length;
  const fallbacks = logs.filter((l) => l.status === 'FALLBACK').length;
  const errors = realCalls.filter((l) => l.status !== 'SUCCESS').length;
  const promptTokens = realCalls.reduce((s, l) => s + l.promptTokens, 0);
  const completionTokens = realCalls.reduce((s, l) => s + l.completionTokens, 0);
  // 平均每次真实调用消耗的 Token（失败调用同样消耗 Token，计入分母）
  const avgTokensPerRealCall =
    realCalls.length > 0 ? (promptTokens + completionTokens) / realCalls.length : 0;
  const errorRate = realCalls.length > 0 ? errors / realCalls.length : 0;
  // 离线回退占全部调用记录比例（与 cacheHitRate 同分母，三者互斥覆盖全部记录）
  const fallbackRate = logs.length > 0 ? fallbacks / logs.length : 0;

  const byAgentMap = new Map<
    string,
    { calls: number; realCalls: number; cacheHits: number; fallbacks: number; totalTokens: number; errors: number }
  >();
  for (const log of logs) {
    const row =
      byAgentMap.get(log.agentKey) ??
      { calls: 0, realCalls: 0, cacheHits: 0, fallbacks: 0, totalTokens: 0, errors: 0 };
    row.calls++;
    if (log.cacheHit) row.cacheHits++;
    else if (log.status === 'FALLBACK') row.fallbacks++;
    else {
      row.realCalls++;
      row.totalTokens += log.promptTokens + log.completionTokens;
      if (log.status !== 'SUCCESS') row.errors++;
    }
    byAgentMap.set(log.agentKey, row);
  }

  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const dailyMap = new Map<
    string,
    { realCalls: number; cacheHits: number; fallbacks: number; totalTokens: number; errors: number }
  >();
  for (const log of logs) {
    const key = dayKey(log.createdAt);
    const row =
      dailyMap.get(key) ?? { realCalls: 0, cacheHits: 0, fallbacks: 0, totalTokens: 0, errors: 0 };
    if (log.cacheHit) row.cacheHits++;
    else if (log.status === 'FALLBACK') row.fallbacks++;
    else {
      row.realCalls++;
      row.totalTokens += log.promptTokens + log.completionTokens;
      if (log.status !== 'SUCCESS') row.errors++;
    }
    dailyMap.set(key, row);
  }

  return {
    days,
    totals: {
      calls: logs.length,
      realCalls: realCalls.length,
      cacheHits,
      cacheHitRate: logs.length > 0 ? cacheHits / logs.length : 0,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedSavedTokens: Math.round(avgTokensPerRealCall * cacheHits),
      errors,
      errorRate,
      errorRateAlert: realCalls.length >= LLM_ERROR_RATE_MIN_SAMPLES && errorRate > LLM_ERROR_RATE_ALERT_THRESHOLD,
      fallbacks,
      fallbackRate,
    },
    byAgent: [...byAgentMap.entries()]
      .map(([agentKey, row]) => ({
        agentKey,
        ...row,
        errorRate: row.realCalls > 0 ? row.errors / row.realCalls : 0,
      }))
      .sort((a, b) => b.calls - a.calls),
    daily: [...dailyMap.entries()]
      .map(([date, row]) => ({ date, ...row }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  // -------------------- 概览（P0 既有） --------------------
  app.get('/api/v1/admin/overview', { preHandler: adminAuth }, async () => {
    const [students, topics, vocabEntries, errorTags] = await Promise.all([
      prisma.user.count(),
      prisma.topic.count(),
      prisma.vocabEntry.count(),
      prisma.errorTag.count(),
    ]);
    return { students, topics, vocabEntries, errorTags };
  });

  // -------------------- 大纲配置（§8 /admin/curriculum） --------------------
  app.get<{ Querystring: { level?: string } }>(
    '/api/v1/admin/curriculum',
    { preHandler: adminAuth },
    async (req) => {
      const level = req.query.level;
      if (level && !(LEVELS as readonly string[]).includes(level)) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'level', allowed: LEVELS });
      }
      const topics = await prisma.topic.findMany({
        where: level ? { level } : undefined,
        orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }],
      });
      return { topics: await Promise.all(topics.map(topicView)) };
    },
  );

  app.post('/api/v1/admin/curriculum/topic', { preHandler: adminAuth }, async (req) => {
    const input = parseBody(topicSchema, req.body);
    const topic = await prisma.topic.create({
      data: {
        level: input.level,
        sortOrder: input.sortOrder,
        title: input.title,
        titleLocal: input.titleLocal ? JSON.stringify(input.titleLocal) : null,
        descriptionLocal: input.descriptionLocal ? JSON.stringify(input.descriptionLocal) : null,
        grammarFocus: input.grammarFocus ?? null,
        errorTagKeys: input.errorTagKeys ? JSON.stringify(input.errorTagKeys) : null,
      },
    });
    if (input.vocabEntryIds) {
      await syncTopicVocab(topic.id, input.vocabEntryIds);
    }
    return topicView(topic);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/curriculum/topic/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const input = parseBody(topicSchema.partial(), req.body);
      const topic = await prisma.topic.findUnique({ where: { id } });
      if (!topic) throw new AppError('TOPIC_NOT_FOUND', { topicId: id });

      const updated = await prisma.topic.update({
        where: { id },
        data: {
          ...(input.level !== undefined ? { level: input.level } : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.titleLocal !== undefined
            ? { titleLocal: input.titleLocal ? JSON.stringify(input.titleLocal) : null }
            : {}),
          ...(input.descriptionLocal !== undefined
            ? { descriptionLocal: input.descriptionLocal ? JSON.stringify(input.descriptionLocal) : null }
            : {}),
          ...(input.grammarFocus !== undefined ? { grammarFocus: input.grammarFocus ?? null } : {}),
          ...(input.errorTagKeys !== undefined
            ? { errorTagKeys: input.errorTagKeys ? JSON.stringify(input.errorTagKeys) : null }
            : {}),
        },
      });
      if (input.vocabEntryIds !== undefined) {
        await syncTopicVocab(id, input.vocabEntryIds);
      }
      return topicView(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/curriculum/topic/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const topic = await prisma.topic.findUnique({ where: { id } });
      if (!topic) throw new AppError('TOPIC_NOT_FOUND', { topicId: id });
      await prisma.topic.delete({ where: { id } });
      return { deletedTopicId: id };
    },
  );

  // 拖拽排序：批量更新 sortOrder（§8）
  app.put(
    '/api/v1/admin/curriculum/reorder',
    { preHandler: adminAuth },
    async (req) => {
      const schema = z.object({
        items: z.array(z.object({ id: z.number().int().positive(), sortOrder: z.number().int().min(0) })).min(1),
      });
      const { items } = parseBody(schema, req.body);
      for (const item of items) {
        const topic = await prisma.topic.findUnique({ where: { id: item.id } });
        if (!topic) throw new AppError('TOPIC_NOT_FOUND', { topicId: item.id });
        await prisma.topic.update({ where: { id: item.id }, data: { sortOrder: item.sortOrder } });
      }
      return { updated: items.length };
    },
  );

  // JSON 课程包导出（含词条与关联，§8）
  app.get<{ Querystring: { level?: string } }>(
    '/api/v1/admin/curriculum/export',
    { preHandler: adminAuth },
    async (req) => {
      const level = req.query.level;
      const topics = await prisma.topic.findMany({
        where: level ? { level } : undefined,
        orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }],
        include: { topicVocabs: { include: { vocabEntry: true }, orderBy: { vocabEntryId: 'asc' } } },
      });
      return {
        topics: topics.map((t) => ({
          level: t.level,
          sortOrder: t.sortOrder,
          title: t.title,
          titleLocal: t.titleLocal ? JSON.parse(t.titleLocal) : undefined,
          descriptionLocal: t.descriptionLocal ? JSON.parse(t.descriptionLocal) : undefined,
          grammarFocus: t.grammarFocus ?? undefined,
          errorTagKeys: t.errorTagKeys ? JSON.parse(t.errorTagKeys) : undefined,
          vocab: t.topicVocabs.map((tv) => ({
            word: tv.vocabEntry.word,
            wordType: tv.vocabEntry.wordType,
            translationZh: tv.vocabEntry.translationZh,
            translationEn: tv.vocabEntry.translationEn,
            gender: tv.vocabEntry.gender ?? undefined,
            conjugations: tv.vocabEntry.conjugations ? JSON.parse(tv.vocabEntry.conjugations) : undefined,
            exampleSentence: tv.vocabEntry.exampleSentence ?? undefined,
          })),
        })),
      };
    },
  );

  // JSON 课程包导入（幂等 upsert：Topic 按 level+title、词条按 word）
  app.post('/api/v1/admin/curriculum/import', { preHandler: adminAuth }, async (req) => {
    const pkg = parseBody(coursePackageSchema, req.body);
    let topicCount = 0;
    let vocabCount = 0;
    for (const t of pkg.topics) {
      const existing = await prisma.topic.findFirst({ where: { level: t.level, title: t.title } });
      const data = {
        level: t.level,
        sortOrder: t.sortOrder,
        title: t.title,
        titleLocal: t.titleLocal ? JSON.stringify(t.titleLocal) : null,
        descriptionLocal: t.descriptionLocal ? JSON.stringify(t.descriptionLocal) : null,
        grammarFocus: t.grammarFocus ?? null,
        errorTagKeys: t.errorTagKeys ? JSON.stringify(t.errorTagKeys) : null,
      };
      const topic = existing
        ? await prisma.topic.update({ where: { id: existing.id }, data })
        : await prisma.topic.create({ data });
      topicCount++;

      const entryIds: number[] = [];
      for (const v of t.vocab ?? []) {
        const entry = await upsertVocabEntry(v);
        entryIds.push(entry.id);
        vocabCount++;
      }
      if (t.vocabEntryIds) entryIds.push(...t.vocabEntryIds);
      if (entryIds.length > 0) {
        await syncTopicVocab(topic.id, entryIds);
      }
    }
    return { importedTopics: topicCount, importedVocabEntries: vocabCount };
  });

  // -------------------- 词汇字典（§8 /admin/vocab） --------------------
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/admin/vocab',
    { preHandler: adminAuth },
    async (req) => {
      const { page, limit } = parsePagination(req.query);
      const { search, type, topicId } = req.query;
      const where = {
        ...(search
          ? {
              OR: [
                { word: { contains: search } },
                { translationZh: { contains: search } },
                { translationEn: { contains: search } },
              ],
            }
          : {}),
        ...(type ? { wordType: type } : {}),
        ...(topicId ? { topicVocabs: { some: { topicId: Number(topicId) } } } : {}),
      };
      const [total, entries] = await Promise.all([
        prisma.vocabEntry.count({ where }),
        prisma.vocabEntry.findMany({
          where,
          orderBy: { word: 'asc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);
      return { items: await Promise.all(entries.map(vocabView)), page, limit, total };
    },
  );

  app.post('/api/v1/admin/vocab', { preHandler: adminAuth }, async (req) => {
    const input = parseBody(vocabEntrySchema, req.body);
    const duplicate = await prisma.vocabEntry.findUnique({ where: { word: input.word } });
    if (duplicate) {
      throw new AppError('VALIDATION_INVALID_PARAM', { field: 'word', reason: 'DUPLICATE' });
    }
    const entry = await upsertVocabEntry(input);
    return vocabView(entry);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/vocab/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const input = parseBody(vocabEntrySchema.partial(), req.body);
      const entry = await prisma.vocabEntry.findUnique({ where: { id } });
      if (!entry) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'VOCAB_ENTRY', id, reason: 'NOT_FOUND' });
      }
      if (input.word !== undefined && input.word !== entry.word) {
        const duplicate = await prisma.vocabEntry.findUnique({ where: { word: input.word } });
        if (duplicate) {
          throw new AppError('VALIDATION_INVALID_PARAM', { field: 'word', reason: 'DUPLICATE' });
        }
      }
      const updated = await prisma.vocabEntry.update({
        where: { id },
        data: {
          ...(input.word !== undefined ? { word: input.word } : {}),
          ...(input.wordType !== undefined ? { wordType: input.wordType } : {}),
          ...(input.translationZh !== undefined ? { translationZh: input.translationZh } : {}),
          ...(input.translationEn !== undefined ? { translationEn: input.translationEn } : {}),
          ...(input.gender !== undefined ? { gender: input.gender ?? null } : {}),
          ...(input.conjugations !== undefined
            ? { conjugations: input.conjugations ? JSON.stringify(input.conjugations) : null }
            : {}),
          ...(input.exampleSentence !== undefined ? { exampleSentence: input.exampleSentence ?? null } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      if (input.topicIds !== undefined) {
        await syncVocabTopics(id, input.topicIds);
      }
      return vocabView(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/vocab/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const entry = await prisma.vocabEntry.findUnique({ where: { id } });
      if (!entry) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'VOCAB_ENTRY', id, reason: 'NOT_FOUND' });
      }
      const inUse = await prisma.userVocabulary.count({ where: { vocabEntryId: id } });
      if (inUse > 0) {
        // 已进入学生词库的词条只停用不删除（保留 SRS 历史可解释性）
        await prisma.vocabEntry.update({ where: { id }, data: { isActive: false } });
        return { deactivatedVocabEntryId: id, inUse };
      }
      await prisma.vocabEntry.delete({ where: { id } });
      return { deletedVocabEntryId: id };
    },
  );

  // 变位表结构化读取（表单回显，§9.4）
  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/vocab/:id/conjugations',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const entry = await prisma.vocabEntry.findUnique({ where: { id } });
      if (!entry) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'VOCAB_ENTRY', id, reason: 'NOT_FOUND' });
      }
      return {
        vocabEntryId: id,
        word: entry.word,
        conjugations: entry.conjugations ? JSON.parse(entry.conjugations) : null,
      };
    },
  );

  // 批量导入（JSON 词条包，幂等 upsert by word）
  app.post('/api/v1/admin/vocab/batch-import', { preHandler: adminAuth }, async (req) => {
    const { entries } = parseBody(batchImportSchema, req.body);
    for (const entry of entries) {
      await upsertVocabEntry(entry);
    }
    return { imported: entries.length };
  });

  // 批量导出
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/admin/vocab/export',
    { preHandler: adminAuth },
    async (req) => {
      const { type, topicId } = req.query;
      const where = {
        ...(type ? { wordType: type } : {}),
        ...(topicId ? { topicVocabs: { some: { topicId: Number(topicId) } } } : {}),
      };
      const entries = await prisma.vocabEntry.findMany({ where, orderBy: { word: 'asc' } });
      return {
        entries: await Promise.all(
          entries.map(async (e) => ({
            word: e.word,
            wordType: e.wordType,
            translationZh: e.translationZh,
            translationEn: e.translationEn,
            gender: e.gender ?? undefined,
            conjugations: e.conjugations ? JSON.parse(e.conjugations) : undefined,
            exampleSentence: e.exampleSentence ?? undefined,
            isActive: e.isActive,
            topicIds: (
              await prisma.topicVocab.findMany({ where: { vocabEntryId: e.id }, select: { topicId: true } })
            ).map((tv) => tv.topicId),
          })),
        ),
      };
    },
  );

  // -------------------- Agent 与 Prompt 热更新（§8 /admin/agent-settings） --------------------
  app.get('/api/v1/admin/agents', { preHandler: adminAuth }, async () => {
    const [agents, providers] = await Promise.all([
      prisma.agentConfig.findMany({ orderBy: { agentKey: 'asc' } }),
      prisma.llmProviderConfig.findMany({ orderBy: { id: 'asc' } }),
    ]);
    const envFallback = llmEnvFallback();
    return {
      agents: agents.map((a) => ({
        agentKey: a.agentKey,
        agentName: a.agentName,
        systemPrompt: a.systemPrompt,
        temperature: a.temperature,
        promptVersion: a.promptVersion,
        llmConfigId: a.llmConfigId,
        // POLA-84-1：Agent 级超时毫秒数；null = 跟随 env 全局默认
        timeoutMs: a.timeoutMs,
        // POLA-100：内置默认 Agent 标记（默认 Agent 禁止删除，仅允许修改配置）
        isDefault: a.isDefault,
        // POLA-70：实际生效的 LLM（与 runner 共用 resolveEffectiveLlm，直接回答
        // "这个 agent 实际调用哪个 LLM"；绑定失效回退时 source ≠ AGENT，UI 据此提示）
        effectiveLlm: resolveEffectiveLlm(a.llmConfigId, providers, envFallback).effective,
        updatedAt: a.updatedAt,
      })),
    };
  });

  app.put<{ Params: { agentKey: string } }>(
    '/api/v1/admin/agents/:agentKey',
    { preHandler: adminAuth },
    async (req) => {
      const { agentKey } = req.params;
      const config = await prisma.agentConfig.findUnique({ where: { agentKey } });
      if (!config) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'AGENT_CONFIG', agentKey, reason: 'NOT_FOUND' });
      }
      // POLA-84-1：timeoutMs 范围前置校验（3s–5min 整数；null = 恢复全局默认，跳过）。
      // 置于 parseBody 之前，保证错误 details 用 field + allowedRange 口径而非 zod issues
      const rawTimeoutMs = (req.body as Record<string, unknown> | null)?.timeoutMs;
      if (rawTimeoutMs !== undefined && rawTimeoutMs !== null &&
          (typeof rawTimeoutMs !== 'number' || !Number.isInteger(rawTimeoutMs) ||
           rawTimeoutMs < 3000 || rawTimeoutMs > 300000)) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'timeoutMs', allowedRange: [3000, 300000] });
      }

      const input = parseBody(agentUpdateSchema, req.body);

      // POLA-70：绑定供应商存在性前置校验（否则裸抛 Prisma FK 错误）；null = 解绑，跳过
      if (input.llmConfigId != null) {
        const provider = await prisma.llmProviderConfig.findUnique({ where: { id: input.llmConfigId } });
        if (!provider) {
          throw new AppError('VALIDATION_INVALID_PARAM', {
            entity: 'LLM_PROVIDER',
            id: input.llmConfigId,
            reason: 'NOT_FOUND',
          });
        }
      }

      // Prompt 热更新：systemPrompt 变更即 promptVersion +1（§7 缓存失效）
      const promptChanged = input.systemPrompt !== undefined && input.systemPrompt !== config.systemPrompt;
      const updated = await prisma.agentConfig.update({
        where: { agentKey },
        data: {
          ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
          ...(input.llmConfigId !== undefined ? { llmConfigId: input.llmConfigId } : {}),
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
          ...(promptChanged ? { promptVersion: { increment: 1 } } : {}),
        },
      });
      return {
        agentKey: updated.agentKey,
        promptVersion: updated.promptVersion,
        cacheInvalidated: promptChanged,
        updatedAt: updated.updatedAt,
      };
    },
  );

  // 删除 Agent（POLA-100）：内置默认 Agent 服务端拒删（403），非默认 Agent 可删。
  // 当前系统只有默认 Agent，但端点必须存在——使「默认 Agent 不可删」成为服务端
  // 强制、可测试的约束，也为后续自定义 Agent 的完整 CRUD 留好接口。
  app.delete<{ Params: { agentKey: string } }>(
    '/api/v1/admin/agents/:agentKey',
    { preHandler: adminAuth },
    async (req) => {
      const { agentKey } = req.params;
      const config = await prisma.agentConfig.findUnique({ where: { agentKey } });
      if (!config) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'AGENT_CONFIG', agentKey, reason: 'NOT_FOUND' });
      }
      if (config.isDefault) {
        throw new AppError('AGENT_CANNOT_DELETE_DEFAULT', { agentKey });
      }
      await prisma.agentConfig.delete({ where: { agentKey } });
      return { agentKey, deleted: true };
    },
  );

  // -------------------- LLM 供应商配置（§8 /admin/llm） --------------------
  app.get('/api/v1/admin/llm-providers', { preHandler: adminAuth }, async () => {
    const providers = await prisma.llmProviderConfig.findMany({ orderBy: { id: 'asc' } });
    return { providers: providers.map(providerView) };
  });

  app.post('/api/v1/admin/llm-providers', { preHandler: adminAuth }, async (req) => {
    const input = parseBody(llmProviderSchema, req.body);
    const provider = await prisma.llmProviderConfig.create({
      data: {
        provider: input.provider,
        modelName: input.modelName,
        apiKey: input.apiKey ?? null,
        baseUrl: input.baseUrl ?? null,
        apiFormat: input.apiFormat ?? 'openai_compatible',
        isActive: input.isActive ?? true,
      },
    });
    return providerView(provider);
  });

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/llm-providers/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const existing = await prisma.llmProviderConfig.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'LLM_PROVIDER', id, reason: 'NOT_FOUND' });
      }
      const input = parseBody(llmProviderSchema.partial(), req.body);
      const updated = await prisma.llmProviderConfig.update({
        where: { id },
        data: {
          ...(input.provider !== undefined ? { provider: input.provider } : {}),
          ...(input.modelName !== undefined ? { modelName: input.modelName } : {}),
          // apiKey 缺省/空串时不覆盖既有 Key（避免误清空）
          ...(input.apiKey ? { apiKey: input.apiKey } : {}),
          ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl ?? null } : {}),
          // apiFormat 缺省不覆盖（与 baseUrl 同模式）
          ...(input.apiFormat !== undefined ? { apiFormat: input.apiFormat } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      return providerView(updated);
    },
  );

  // -------------------- LLM 调用日志审计（§8 /admin/llm，含 cacheHit 口径） --------------------
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/admin/llm-logs',
    { preHandler: adminAuth },
    async (req) => {
      const { page, limit } = parsePagination(req.query);
      const { agentKey, username, cacheHit, status } = req.query;
      const where = {
        ...(agentKey ? { agentKey } : {}),
        // 用户名模糊匹配（POLA-68-3 用户维度查询）
        ...(username ? { user: { username: { contains: username } } } : {}),
        ...(cacheHit === 'true' ? { cacheHit: true } : cacheHit === 'false' ? { cacheHit: false } : {}),
        ...(status ? { status } : {}),
      };
      const [total, logs] = await Promise.all([
        prisma.llmCallLog.count({ where }),
        prisma.llmCallLog.findMany({
          where,
          orderBy: { id: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: { user: true },
        }),
      ]);
      return {
        items: logs.map((l) => ({
          id: l.id,
          agentKey: l.agentKey,
          userId: l.userId,
          // 调用用户（userId 为空 → null，如离线回退记录）
          username: l.user?.username ?? null,
          email: l.user?.email ?? null,
          cacheHit: l.cacheHit,
          promptTokens: l.promptTokens,
          completionTokens: l.completionTokens,
          latencyMs: l.latencyMs,
          // 列表保持 500 字符截断，详情走 /admin/llm-logs/:id
          requestPrompt: l.requestPrompt.slice(0, 500),
          responseBody: l.responseBody.slice(0, 500),
          status: l.status,
          errorMessage: l.errorMessage,
          // POLA-74 供应商可解释性（离线回退 / cacheHit 日志为 null）
          providerName: l.providerName,
          modelName: l.modelName,
          createdAt: l.createdAt,
        })),
        page,
        limit,
        total,
      };
    },
  );

  // -------------------- LLM 调用详情（POLA-68-3：输入/输出全量不截断） --------------------
  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/llm-logs/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const log = await prisma.llmCallLog.findUnique({ where: { id }, include: { user: true } });
      if (!log) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'LLM_LOG', id, reason: 'NOT_FOUND' });
      }
      return {
        id: log.id,
        agentKey: log.agentKey,
        userId: log.userId,
        username: log.user?.username ?? null,
        email: log.user?.email ?? null,
        cacheHit: log.cacheHit,
        promptTokens: log.promptTokens,
        completionTokens: log.completionTokens,
        latencyMs: log.latencyMs,
        requestPrompt: log.requestPrompt,
        responseBody: log.responseBody,
        status: log.status,
        errorMessage: log.errorMessage,
        providerName: log.providerName,
        modelName: log.modelName,
        createdAt: log.createdAt,
      };
    },
  );

  // -------------------- LLM 日志删除（POLA-84-4：全删 / 删选中） --------------------

  // 删除全部日志（所有用户，不可恢复）
  app.delete('/api/v1/admin/llm-logs', { preHandler: adminAuth }, async () => {
    const { count } = await prisma.llmCallLog.deleteMany({});
    return { deletedCount: count };
  });

  // 批量删除选中日志：ids 非空、每项正整数、单次上限 500
  app.post('/api/v1/admin/llm-logs/batch-delete', { preHandler: adminAuth }, async (req) => {
    const parsed = llmLogBatchDeleteSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_INVALID_PARAM', { field: 'ids' });
    }
    const { count } = await prisma.llmCallLog.deleteMany({ where: { id: { in: parsed.data.ids } } });
    return { deletedCount: count };
  });

  // -------------------- LLM 成本报表（§8 /admin/llm 成本监控） --------------------
  app.get<{ Querystring: { days?: string } }>(
    '/api/v1/admin/llm/cost-report',
    { preHandler: adminAuth },
    async (req) => {
      let days = 30;
      if (req.query.days !== undefined) {
        days = Number(req.query.days);
        if (!Number.isInteger(days) || days < 1 || days > 90) {
          throw new AppError('VALIDATION_INVALID_PARAM', { field: 'days', allowedRange: [1, 90] });
        }
      }
      return buildLlmCostReport(days);
    },
  );

  // -------------------- 学习分析（§6.4 / §8 /admin/analytics） --------------------
  app.get('/api/v1/admin/analytics/overview', { preHandler: adminAuth }, async () =>
    getAnalyticsOverview(utcNow()),
  );

  // -------------------- 错误标签维护（§9.4 / §8 /admin/error-tags） --------------------
  app.get('/api/v1/admin/error-tags', { preHandler: adminAuth }, async () => {
    const tags = await prisma.errorTag.findMany({ orderBy: { key: 'asc' } });
    return {
      tags: tags.map((tag) => ({
        key: tag.key,
        category: tag.category,
        labelLocal: tag.labelLocal ? JSON.parse(tag.labelLocal) : null,
        isActive: tag.isActive,
      })),
    };
  });

  app.put<{ Params: { key: string } }>(
    '/api/v1/admin/error-tags/:key',
    { preHandler: adminAuth },
    async (req) => {
      const { key } = req.params;
      const existing = await prisma.errorTag.findUnique({ where: { key } });
      if (!existing) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'ERROR_TAG', key, reason: 'NOT_FOUND' });
      }
      const input = parseBody(errorTagUpdateSchema, req.body);
      const updated = await prisma.errorTag.update({
        where: { key },
        data: {
          ...(input.labelLocal !== undefined
            ? { labelLocal: input.labelLocal ? JSON.stringify(input.labelLocal) : null }
            : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      return {
        key: updated.key,
        category: updated.category,
        labelLocal: updated.labelLocal ? JSON.parse(updated.labelLocal) : null,
        isActive: updated.isActive,
      };
    },
  );

  // -------------------- 定时任务（§12.2：状态查询 + 手动触发验证） --------------------
  app.get('/api/v1/admin/jobs', { preHandler: adminAuth }, async () => ({ jobs: getJobsStatus() }));

  app.post<{ Params: { jobKey: string } }>(
    '/api/v1/admin/jobs/:jobKey/run',
    { preHandler: adminAuth },
    async (req) => {
      const { jobKey } = req.params;
      if (jobKey !== 'at-risk-scan' && jobKey !== 'mastery-summary') {
        throw new AppError('VALIDATION_INVALID_PARAM', {
          field: 'jobKey',
          allowed: ['at-risk-scan', 'mastery-summary'],
        });
      }
      return runJobNow(jobKey as JobKey);
    },
  );

  // -------------------- 学生管理（§8 /admin/students） --------------------
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/admin/students',
    { preHandler: adminAuth },
    async (req) => {
      const { search, status, risk } = req.query;
      if (risk && !['DISENGAGED', 'SLIDING_SCORE', 'REVIEW_BACKLOG'].includes(risk)) {
        throw new AppError('VALIDATION_INVALID_PARAM', {
          field: 'risk',
          allowed: ['DISENGAGED', 'SLIDING_SCORE', 'REVIEW_BACKLOG'],
        });
      }
      const where = {
        ...(search
          ? { OR: [{ email: { contains: search } }, { username: { contains: search } }] }
          : {}),
        ...(status ? { status } : {}),
      };
      const students = await prisma.user.findMany({ where, orderBy: { id: 'asc' } });

      // at-risk 打标（§6.4 三规则）；?risk= 过滤命中该规则的学生
      const items = [];
      for (const student of students) {
        const riskFlags = await computeRiskFlags(student);
        if (risk && !riskFlags.includes(risk as RiskFlag)) continue;
        items.push({
          id: student.id,
          email: student.email,
          username: student.username,
          currentLevel: student.currentLevel,
          status: student.status,
          dailyGoalMin: student.dailyGoalMin,
          timezone: student.timezone,
          locale: student.locale,
          lastLoginAt: student.lastLoginAt,
          lastStudyAt: student.lastStudyAt,
          createdAt: student.createdAt,
          riskFlags,
        });
      }
      return { items, page: 1, limit: items.length, total: items.length };
    },
  );

  app.post('/api/v1/admin/students', { preHandler: adminAuth }, async (req) => {
    const input = parseBody(studentCreateSchema, req.body);
    const duplicate = await prisma.user.findUnique({ where: { email: input.email } });
    if (duplicate) {
      throw new AppError('VALIDATION_INVALID_PARAM', { field: 'email', reason: 'DUPLICATE' });
    }
    // username 唯一约束（POLA-67）：撞重名提前返回结构化错误，避免落到 P2002
    const duplicateName = await prisma.user.findUnique({ where: { username: input.username } });
    if (duplicateName) {
      throw new AppError('VALIDATION_INVALID_PARAM', { field: 'username', reason: 'DUPLICATE' });
    }
    const student = await prisma.user.create({
      data: {
        email: input.email,
        username: input.username,
        passwordHash: await bcrypt.hash(input.password, 10),
        currentLevel: input.currentLevel ?? 'A1',
        interests: input.interests ?? null,
        dailyGoalMin: input.dailyGoalMin ?? 15,
        timezone: input.timezone ?? 'UTC',
        locale: input.locale ?? 'zh-CN',
      },
    });
    return { id: student.id, email: student.email, username: student.username };
  });

  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      const [vocabCount, dueReviewCount, completedTopics] = await Promise.all([
        prisma.userVocabulary.count({ where: { userId: id } }),
        prisma.userVocabulary.count({ where: { userId: id, nextReviewAt: { lte: new Date() } } }),
        prisma.userTopicProgress.count({ where: { userId: id, status: 'COMPLETED' } }),
      ]);
      return {
        id: student.id,
        email: student.email,
        username: student.username,
        currentLevel: student.currentLevel,
        interests: student.interests,
        dailyGoalMin: student.dailyGoalMin,
        timezone: student.timezone,
        locale: student.locale,
        status: student.status,
        notes: student.notes,
        lastLoginAt: student.lastLoginAt,
        lastStudyAt: student.lastStudyAt,
        createdAt: student.createdAt,
        stats: { vocabCount, dueReviewCount, completedTopics },
      };
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      const input = parseBody(studentUpdateSchema, req.body);
      // email 唯一约束：改邮箱撞他人提前返回结构化错误
      if (input.email !== undefined && input.email !== student.email) {
        const duplicateEmail = await prisma.user.findUnique({ where: { email: input.email } });
        if (duplicateEmail) {
          throw new AppError('VALIDATION_INVALID_PARAM', { field: 'email', reason: 'DUPLICATE' });
        }
      }
      // username 唯一约束（POLA-67）：改名撞他人重名提前返回结构化错误
      if (input.username !== undefined && input.username !== student.username) {
        const duplicateName = await prisma.user.findUnique({ where: { username: input.username } });
        if (duplicateName) {
          throw new AppError('VALIDATION_INVALID_PARAM', { field: 'username', reason: 'DUPLICATE' });
        }
      }
      const updated = await prisma.user.update({
        where: { id },
        data: {
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.username !== undefined ? { username: input.username } : {}),
          ...(input.password !== undefined
            ? { passwordHash: await bcrypt.hash(input.password, 10) }
            : {}),
          ...(input.currentLevel !== undefined ? { currentLevel: input.currentLevel } : {}),
          ...(input.interests !== undefined ? { interests: input.interests } : {}),
          ...(input.dailyGoalMin !== undefined ? { dailyGoalMin: input.dailyGoalMin } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.locale !== undefined ? { locale: input.locale } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      return { id: updated.id, email: updated.email, username: updated.username, status: updated.status };
    },
  );

  // 重置密码：缺省时生成随机密码返回一次（§8）
  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id/reset-password',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      const { newPassword } = parseBody(resetPasswordSchema, req.body ?? {});
      const password = newPassword ?? `sl-${Math.random().toString(36).slice(2, 10)}`;
      await prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 10) } });
      return { id, resetAt: new Date().toISOString(), generatedPassword: newPassword ? undefined : password };
    },
  );

  // 重置学习进度：清空该生全部学习状态（账号保留）
  app.post<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id/reset-progress',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      await prisma.$transaction([
        prisma.vocabReviewLog.deleteMany({ where: { userId: id } }),
        prisma.userVocabulary.deleteMany({ where: { userId: id } }),
        prisma.dailyLog.deleteMany({ where: { userId: id } }),
        prisma.learningEvent.deleteMany({ where: { userId: id } }),
        prisma.userErrorTagStat.deleteMany({ where: { userId: id } }),
        prisma.userSkillMastery.deleteMany({ where: { userId: id } }),
        prisma.userTopicProgress.deleteMany({ where: { userId: id } }),
        prisma.user.update({ where: { id }, data: { lastStudyAt: null } }),
      ]);
      return { id, resetAt: new Date().toISOString() };
    },
  );

  // 删除学生（POLA-84-5）：单事务级联清理该生全部数据（数据面 = reset-progress 扩全），
  // 含文章练习、LLM 调用日志与其手动补录的私有词条（POLA-76），最后删 user 行。
  app.delete<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      // 守卫：绝不误删管理员——目标 id 撞管理员账号、或即当前登录账号本身 → 403
      const adminCollision = await prisma.adminUser.findUnique({ where: { id } });
      if (adminCollision || req.user?.id === id) {
        throw new AppError('ADMIN_CANNOT_DELETE_ADMIN', { id });
      }
      await prisma.$transaction([
        prisma.vocabReviewLog.deleteMany({ where: { userId: id } }),
        prisma.userVocabulary.deleteMany({ where: { userId: id } }),
        prisma.dailyLog.deleteMany({ where: { userId: id } }),
        prisma.learningEvent.deleteMany({ where: { userId: id } }),
        prisma.userTopicProgress.deleteMany({ where: { userId: id } }),
        prisma.userErrorTagStat.deleteMany({ where: { userId: id } }),
        prisma.userSkillMastery.deleteMany({ where: { userId: id } }),
        prisma.articlePractice.deleteMany({ where: { userId: id } }),
        // LlmCallLog.userId 无级联（可选关系默认 SetNull）→ 显式删除，避免留下孤儿日志
        prisma.llmCallLog.deleteMany({ where: { userId: id } }),
        // 该生手动补录的私有词条联动删除；公共词条（isUserCreated=false）保留
        prisma.vocabEntry.deleteMany({ where: { isUserCreated: true, createdByUserId: id } }),
        prisma.user.delete({ where: { id } }),
      ]);
      return { deletedUserId: id };
    },
  );

  // 学习诊断报告（§9.4：trend / weakTags / dueBacklog / riskFlags）
  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id/learning-report',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'STUDENT', id, reason: 'NOT_FOUND' });
      }
      return getLearningReport(student);
    },
  );

  // 单学生学习情况分析（POLA-116-4）：聚合逻辑在 services/admin-student-analytics
  app.get<{ Params: { id: string } }>(
    '/api/v1/admin/students/:id/analytics',
    { preHandler: adminAuth },
    async (req) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      const student = await prisma.user.findUnique({ where: { id } });
      if (!student) {
        throw new AppError('ADMIN_STUDENT_NOT_FOUND', { id });
      }
      return getStudentAnalytics(student);
    },
  );
}
