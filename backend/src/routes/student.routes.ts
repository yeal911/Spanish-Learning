/**
 * 学生学习端接口（§9.3）。
 *
 * - GET  /api/v1/student/daily-task          四阶段任务组装（阶段 1-3）
 * - POST /api/v1/student/submit-practice     批改与沉淀（阶段 4）
 * - POST /api/v1/student/review/:vocabId/grade  SRS 单独补评（自评修正）
 * - GET  /api/v1/student/dashboard           Dashboard v2 汇总指标
 * - GET  /api/v1/student/progress/trend      近 14 天趋势（timezone 日界分桶）
 * - GET  /api/v1/student/progress/weak-points 弱点画像 + 建议Topic
 * - GET  /api/v1/student/progress/topics   学习地图：全级别 Topic 进展（POLA-72-5）
 * - GET  /api/v1/student/review-forecast     未来 N 天复习预报
 * - GET  /api/v1/student/llm-logs            本人 LLM 调用日志（POLA-72-3，隐私裁剪）
 * - GET  /api/v1/student/llm-logs/:id        本人调用详情（全量不截断，POLA-72-6）
 * - DEL  /api/v1/student/llm-logs            删除本人全部日志（POLA-84-4）
 * - POST /api/v1/student/llm-logs/batch-delete  删除选中本人日志（他人 id 不计入，POLA-84-4）
 * - GET  /api/v1/student/vocab-book/lookup   生词本词条解析（精确 / 变位反查）
 * - POST /api/v1/student/vocab-book/gloss    LLM 释义解析（词典外生词；动词取原型）
 * - POST /api/v1/student/vocab-book          加入生词本（幂等；词典外生词 LLM 释义）
 * - GET  /api/v1/student/vocab-book          本人生词本列表（分页 / 来源 Topic / 掌握过滤）
 * - DEL  /api/v1/student/vocab-book/:vocabId 删除本人生词
 * - PATCH /api/v1/student/vocab-book/:vocabId/mastered  切换掌握标记（POLA-84-3）
 * - POST /api/v1/student/article-practice          获取或生成今日文章练习（幂等，POLA-79）
 * - POST /api/v1/student/article-practice/:id/regenerate  重新生成文章（仅 GENERATED 态，POLA-103-3）
 * - POST /api/v1/student/article-practice/:id/submit  提交作答（先落库再批改，POLA-103-4）
 * - POST /api/v1/student/article-practice/:id/grade   批改失败重试（读已落库作答，POLA-103-4）
 * - POST /api/v1/student/article-practice/:id/summary  知识点总结（REFLECTOR，POLA-103-5）
 * - POST /api/v1/student/article-practice/:id/knowledge/save  总结入库（POLA-103-5）
 * - GET  /api/v1/student/article-practice/today    今日练习预览（不触发 LLM，POLA-84-2）
 * - GET  /api/v1/student/article-practice          练习记录列表（分页）
 * - GET  /api/v1/student/article-practice/:id      练习详情
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../lib/errors';
import prisma from '../lib/prisma';
import { Principal } from '../lib/jwt';
import { authenticate, requireRole } from '../middleware/auth';
import { parsePagination } from '../lib/validate';
import {
  gradeArticlePractice,
  getArticlePractice,
  getOrCreateTodayPractice,
  getTodayPracticePreview,
  listArticlePractices,
  regenerateArticlePractice,
  saveArticlePracticeKnowledge,
  submitArticlePractice,
  summarizeArticlePractice,
} from '../services/article-practice';
import { buildDailyTask } from '../services/daily-task';
import { getDashboard, getReviewForecast, getTopicProgressMap, getTrend, getWeakPoints } from '../services/dashboard';
import { applySrsGrade, isSrsGrade } from '../services/srs';
import { submitPractice } from '../services/submit-practice';
import {
  addVocabToBook,
  deleteVocabBookEntry,
  glossVocabWord,
  listVocabBook,
  lookupVocabWord,
  setVocabBookMastered,
} from '../services/vocab-book';
import { utcNow } from '../utils/datetime';

const submitPracticeSchema = z.object({
  topicId: z.number().int().positive(),
  durationSec: z.number().int().min(0),
  srsAnswers: z
    .array(
      z.object({
        vocabId: z.number().int().positive(),
        exerciseType: z.enum(['CLOZE', 'TRANSLATION', 'LISTENING', 'SENTENCE']),
        userAnswer: z.string(),
        selfGrade: z.string(),
      }),
    )
    .max(20),
  // catch-up 只复习日（§4.1）无情景作答，允许为空串
  scenarioAnswer: z.string().default(''),
  scenarioQuestion: z.string().optional(),
});

const reviewGradeSchema = z.object({
  grade: z.string(),
});

/** POLA-76：加入生词本。word 的空/超长校验在服务层（VOCAB_WORD_INVALID，422）。 */
const vocabBookAddSchema = z.object({
  word: z.string(),
  topicId: z.number().int().positive().optional(),
  translationZh: z.string().optional(),
  translationEn: z.string().optional(),
  wordType: z.enum(['NOUN', 'VERB', 'ADJ', 'PHRASE']).optional(),
});

/** POLA-76：LLM 释义解析（两段式入本第一阶段，只解析不入本）。 */
const vocabBookGlossSchema = z.object({
  word: z.string(),
});

/** POLA-84-3：切换掌握标记。isMastered 必填 boolean。 */
const vocabBookMasteredSchema = z.object({
  isMastered: z.boolean(),
});

/** POLA-79 / POLA-93：文章练习作答提交（部分提交——空数组放行到服务层，
 * 剥离空串后为 0 条时以 NO_ANSWERS 拒绝；未知/重复 questionId 也在服务层）。
 * POLA-103-4：durationSec 可选（作答耗时秒数，随第一阶段落库）。 */
const articlePracticeSubmitSchema = z.object({
  answers: z.array(
    z.object({
      questionId: z.number().int().positive(),
      answer: z.string(),
    }),
  ),
  durationSec: z.number().int().min(0).optional(),
});

/** POLA-103-5：总结入库——保留生词 word 原文列表（前端红 X 移除后剩余项，
 * 须来自 summary.vocabulary[].word；白名单外的词在服务层忽略）。 */
const articleKnowledgeSaveSchema = z.object({
  vocabWords: z.array(z.string().min(1)).max(50),
});

/** POLA-84-4：LLM 日志批量删除 —— ids 非空、每项正整数、单次上限 500。 */
const llmLogBatchDeleteSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

/** zod 校验失败 → VALIDATION_INVALID_PARAM（与 auth.routes 同口径）。 */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      code: i.code,
      message: i.message,
    }));
    throw new AppError('VALIDATION_INVALID_PARAM', { issues });
  }
  return result.data;
}

/** 取当前登录学生（含账号状态校验）；非学生 Token 被 requireRole 拦截。 */
async function requireActiveStudent(userId: number) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.status !== 'ACTIVE') {
    throw new AppError('AUTH_FORBIDDEN', { reason: 'ACCOUNT_NOT_ACTIVE' });
  }
  return user;
}

export async function studentRoutes(app: FastifyInstance): Promise<void> {
  const studentAuth = [authenticate, requireRole('STUDENT')];

  // 四阶段任务（阶段 1 输入卡片 → 阶段 2 SRS 微练 → 阶段 3 情景问题）
  app.get('/api/v1/student/daily-task', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return buildDailyTask(user);
  });

  // 阶段 4：提交作答，批改 + SRS 更新 + 弱点画像 + 数据沉淀
  app.post('/api/v1/student/submit-practice', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const input = parseBody(submitPracticeSchema, req.body);

    // 自评档位前置校验（§4.2 四档）
    const invalidGrade = input.srsAnswers.find((a) => !isSrsGrade(a.selfGrade));
    if (invalidGrade) {
      throw new AppError('SRS_INVALID_GRADE', {
        field: 'srsAnswers.selfGrade',
        vocabId: invalidGrade.vocabId,
        allowed: ['AGAIN', 'HARD', 'GOOD', 'EASY'],
      });
    }

    return submitPractice(user, {
      ...input,
      scenarioAnswer: input.scenarioAnswer ?? '',
      srsAnswers: input.srsAnswers.map((a) => ({ ...a, selfGrade: a.selfGrade as 'AGAIN' | 'HARD' | 'GOOD' | 'EASY' })),
    });
  });

  // SRS 单独补评（自评修正，§9.3）
  app.post<{ Params: { vocabId: string } }>(
    '/api/v1/student/review/:vocabId/grade',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);

      const vocabId = Number(req.params.vocabId);
      if (!Number.isInteger(vocabId) || vocabId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'vocabId' });
      }
      const { grade } = parseBody(reviewGradeSchema, req.body);
      if (!isSrsGrade(grade)) {
        throw new AppError('SRS_INVALID_GRADE', { field: 'grade', allowed: ['AGAIN', 'HARD', 'GOOD', 'EASY'] });
      }

      const uv = await prisma.userVocabulary.findFirst({ where: { id: vocabId, userId: user.id } });
      if (!uv) {
        throw new AppError('SRS_VOCAB_NOT_FOUND', { vocabId });
      }

      const now = utcNow();
      const update = applySrsGrade(
        { intervalDays: uv.intervalDays, easeFactor: uv.easeFactor, masteryLevel: uv.masteryLevel },
        grade,
        now,
      );
      await prisma.userVocabulary.update({
        where: { id: uv.id },
        data: {
          intervalDays: update.intervalAfter,
          easeFactor: update.easeFactorAfter,
          masteryLevel: update.masteryLevelAfter,
          nextReviewAt: update.nextReviewAt,
          lastReviewedAt: now,
          errorCount: { increment: update.errorCountDelta },
        },
      });
      await prisma.vocabReviewLog.create({
        data: {
          userId: user.id,
          vocabId: uv.id,
          grade,
          intervalBefore: update.intervalBefore,
          intervalAfter: update.intervalAfter,
        },
      });
      await prisma.learningEvent.create({
        data: {
          userId: user.id,
          type: 'REVIEW_GRADE',
          payload: JSON.stringify({
            vocabId: uv.id,
            grade,
            intervalBefore: update.intervalBefore,
            intervalAfter: update.intervalAfter,
            source: 'manual-regrade',
          }),
        },
      });

      return {
        vocabId: uv.id,
        nextIntervalDays: update.intervalAfter,
        nextReviewAt: update.nextReviewAt,
        masteryLevel: update.masteryLevelAfter,
      };
    },
  );

  // -------------------- Dashboard v2（§6.3 / §9.3） --------------------

  // 汇总指标：streak / 四维掌握度 / Top 弱点 / 级别里程碑
  app.get('/api/v1/student/dashboard', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return getDashboard(user);
  });

  // 近 14 天趋势（?from/&to 可选，ISO-8601 UTC；分桶按 User.timezone 日界）
  app.get('/api/v1/student/progress/trend', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const query = req.query as { from?: string; to?: string };
    const parseDate = (value: string | undefined): Date | undefined => {
      if (!value) return undefined;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: value === query.from ? 'from' : 'to' });
      }
      return date;
    };
    return getTrend(user, parseDate(query.from), parseDate(query.to));
  });

  // 弱点画像（含 suggestedTopics）
  app.get('/api/v1/student/progress/weak-points', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return getWeakPoints(user);
  });

  // 学习地图（POLA-72-5）：全部级别 Topic 进展，无进度记录按 TODO / 0 / null 返回
  app.get('/api/v1/student/progress/topics', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return getTopicProgressMap(user);
  });

  // 复习预报（?days=1-30，默认 7；首日含已到期词）
  app.get('/api/v1/student/review-forecast', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const query = req.query as { days?: string };
    let days = 7;
    if (query.days !== undefined) {
      days = Number(query.days);
      if (!Number.isInteger(days) || days < 1 || days > 30) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'days', allowedRange: [1, 30] });
      }
    }
    return getReviewForecast(user, days);
  });

  // -------------------- LLM 调用日志（POLA-72-3：学生本人视角） --------------------

  // 本人调用日志：强制 userId = 当前学生（绝不接受客户端传入 userId）；
  // 隐私裁剪 —— 不返回 requestPrompt / responseBody（全量正文仅管理端审计可见），
  // errorMessage 保留（排障需要）。状态口径三分与管理端一致（POLA-74）。
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/student/llm-logs',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);

      const { page, limit } = parsePagination(req.query);
      // 学生端单页上限比管理端紧（50 vs 200），防止一次性拉全量
      if (limit > 50) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'limit', allowedRange: [1, 50] });
      }
      const { agentKey, status } = req.query;
      if (status !== undefined && !['SUCCESS', 'ERROR', 'FALLBACK'].includes(status)) {
        throw new AppError('VALIDATION_INVALID_PARAM', {
          field: 'status',
          allowed: ['SUCCESS', 'ERROR', 'FALLBACK'],
        });
      }

      const where = {
        userId: user.id,
        ...(agentKey ? { agentKey } : {}),
        ...(status ? { status } : {}),
      };
      const [total, logs] = await Promise.all([
        prisma.llmCallLog.count({ where }),
        prisma.llmCallLog.findMany({
          where,
          orderBy: { id: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
      ]);
      return {
        items: logs.map((l) => ({
          id: l.id,
          agentKey: l.agentKey,
          status: l.status,
          cacheHit: l.cacheHit,
          providerName: l.providerName,
          modelName: l.modelName,
          promptTokens: l.promptTokens,
          completionTokens: l.completionTokens,
          latencyMs: l.latencyMs,
          errorMessage: l.errorMessage,
          createdAt: l.createdAt,
        })),
        page,
        limit,
        total,
      };
    },
  );

  // 调用详情：全量不截断（学生查看自己学习数据的全文无隐私问题，列表裁剪口径不变）；
  // 归属校验放进查询条件 —— 他人 / 无主日志一律 NOT_FOUND，不泄露存在性
  app.get<{ Params: { id: string } }>(
    '/api/v1/student/llm-logs/:id',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      const log = await prisma.llmCallLog.findFirst({ where: { id, userId: user.id } });
      if (!log) {
        throw new AppError('VALIDATION_INVALID_PARAM', { entity: 'LLM_LOG', id, reason: 'NOT_FOUND' });
      }
      return {
        id: log.id,
        agentKey: log.agentKey,
        status: log.status,
        cacheHit: log.cacheHit,
        providerName: log.providerName,
        modelName: log.modelName,
        promptTokens: log.promptTokens,
        completionTokens: log.completionTokens,
        latencyMs: log.latencyMs,
        requestPrompt: log.requestPrompt,
        responseBody: log.responseBody,
        errorMessage: log.errorMessage,
        createdAt: log.createdAt,
      };
    },
  );

  // -------------------- LLM 日志删除（POLA-84-4：本人全删 / 删选中） --------------------

  // 删除本人全部日志：强制 userId = 当前学生（绝不接受客户端传 userId）
  app.delete('/api/v1/student/llm-logs', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const { count } = await prisma.llmCallLog.deleteMany({ where: { userId: user.id } });
    return { deletedCount: count };
  });

  // 批量删除选中日志：ids 非空、每项正整数、单次上限 500；
  // 删除条件强制带 userId —— 他人日志 id 静默不计入，不报存在性
  app.post('/api/v1/student/llm-logs/batch-delete', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const parsed = llmLogBatchDeleteSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_INVALID_PARAM', { field: 'ids' });
    }
    const { count } = await prisma.llmCallLog.deleteMany({
      where: { id: { in: parsed.data.ids }, userId: user.id },
    });
    return { deletedCount: count };
  });

  // -------------------- 生词本（POLA-72-4 / POLA-76） --------------------

  // 词条解析链：精确匹配 → 动词变位反查 → found=false（前端弹手动补录表单）
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/student/vocab-book/lookup',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      return lookupVocabWord(user.id, req.query.word ?? '');
    },
  );

  // LLM 释义解析：词典外生词的中英释义 + 词性 + 动词原型（只解析不入本）
  app.post('/api/v1/student/vocab-book/gloss', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const input = parseBody(vocabBookGlossSchema, req.body);
    return glossVocabWord(user, input.word);
  });

  // 加入生词本：解析命中幂等入本；词典外生词由 LLM 生成释义（私有词条）
  app.post('/api/v1/student/vocab-book', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    const input = parseBody(vocabBookAddSchema, req.body);
    return addVocabToBook(user, input);
  });

  // 本人生词本列表：按 createdAt 倒序，可按来源 Topic / 是否掌握过滤
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/student/vocab-book',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const { page, limit } = parsePagination(req.query);

      let topicId: number | undefined;
      if (req.query.topicId !== undefined) {
        topicId = Number(req.query.topicId);
        if (!Number.isInteger(topicId) || topicId <= 0) {
          throw new AppError('VALIDATION_INVALID_PARAM', { field: 'topicId' });
        }
      }

      // mastered=true|false（缺省 = 不过滤；其余取值非法）
      let mastered: boolean | undefined;
      if (req.query.mastered !== undefined) {
        if (req.query.mastered === 'true') mastered = true;
        else if (req.query.mastered === 'false') mastered = false;
        else throw new AppError('VALIDATION_INVALID_PARAM', { field: 'mastered' });
      }
      return listVocabBook(user, page, limit, topicId, mastered);
    },
  );

  // 删除本人生词：不存在/非本人统一 SRS_VOCAB_NOT_FOUND（不泄露他人数据）
  app.delete<{ Params: { vocabId: string } }>(
    '/api/v1/student/vocab-book/:vocabId',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const vocabId = Number(req.params.vocabId);
      if (!Number.isInteger(vocabId) || vocabId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'vocabId' });
      }
      return deleteVocabBookEntry(user, vocabId);
    },
  );

  // 切换掌握标记（POLA-84-3）：非本人记录统一 SRS_VOCAB_NOT_FOUND；幂等
  app.patch<{ Params: { vocabId: string } }>(
    '/api/v1/student/vocab-book/:vocabId/mastered',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const vocabId = Number(req.params.vocabId);
      if (!Number.isInteger(vocabId) || vocabId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'vocabId' });
      }
      const { isMastered } = parseBody(vocabBookMasteredSchema, req.body);
      return setVocabBookMastered(user, vocabId, isMastered);
    },
  );

  // -------------------- 每日文章练习（POLA-79 / POLA-80） --------------------

  // 获取或生成今日练习（幂等）：practiceDate 按 User.timezone 日界，每日一篇
  app.post('/api/v1/student/article-practice', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return getOrCreateTodayPractice(user);
  });

  // 提交作答（部分提交，POLA-93；两阶段 POLA-103-4）：先落库（answers +
  // SUBMITTED + durationSec）再批改——LLM 失败作答不丢失，可由 grade 重试
  app.post<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id/submit',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      const input = parseBody(articlePracticeSubmitSchema, req.body);
      return submitArticlePractice(user, practiceId, input.answers, input.durationSec ?? null);
    },
  );

  // 批改失败重试（POLA-103-4）：读已落库作答重新批改，仅 SUBMITTED 态可重试
  app.post<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id/grade',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      return gradeArticlePractice(user, practiceId);
    },
  );

  // 重新生成文章（POLA-103-3）：仅 GENERATED 态（否则 409）；沿用该行 Topic 与
  // level 快照重新调 AUTHOR，原地更新文章/题目/生词并清空作答/批改历史
  app.post<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id/regenerate',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      return regenerateArticlePractice(user, practiceId);
    },
  );

  // 知识点总结（POLA-103-5）：REFLECTOR 结合作答与批改结构化总结，全量沉淀
  // summary / summarizedAt；GRADED 前置守卫，允许重复调用覆盖
  app.post<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id/summary',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      return summarizeArticlePractice(user, practiceId);
    },
  );

  // 总结入库（POLA-103-5）：知识点写 UserKnowledgePoint（幂等）+ 生词复用
  // vocab-book 入本链；白名单外的词忽略（防篡改注入任意词）
  app.post<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id/knowledge/save',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      const input = parseBody(articleKnowledgeSaveSchema, req.body);
      return saveArticlePracticeKnowledge(user, practiceId, input.vocabWords);
    },
  );

  // 今日练习预览（POLA-84-2）：绝不触发 LLM——无记录只返回 topic + level，
  // 有记录全量返回 practice；须注册于 /:id 详情路由之前
  app.get('/api/v1/student/article-practice/today', { preHandler: studentAuth }, async (req) => {
    const principal = req.user as Principal;
    const user = await requireActiveStudent(principal.id);
    return getTodayPracticePreview(user);
  });

  // 练习记录列表：createdAt 倒序，limit 默认 20、上限 50（与学生端日志分页口径一致）
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/api/v1/student/article-practice',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const { page, limit } = parsePagination(req.query);
      if (limit > 50) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'limit', allowedRange: [1, 50] });
      }
      return listArticlePractices(user, page, limit);
    },
  );

  // 练习详情：属当前学生（否则统一 ARTICLE_PRACTICE_NOT_FOUND，不泄露他人数据）
  app.get<{ Params: { id: string } }>(
    '/api/v1/student/article-practice/:id',
    { preHandler: studentAuth },
    async (req) => {
      const principal = req.user as Principal;
      const user = await requireActiveStudent(principal.id);
      const practiceId = Number(req.params.id);
      if (!Number.isInteger(practiceId) || practiceId <= 0) {
        throw new AppError('VALIDATION_INVALID_PARAM', { field: 'id' });
      }
      return getArticlePractice(user, practiceId);
    },
  );
}
