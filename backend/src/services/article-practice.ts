/**
 * 每日文章练习（POLA-79 / POLA-80）。
 *
 * 流程：AUTHOR 按 Topic + 级别生成文章与 15 题（5 选择 + 5 填空 + 5 造句）
 * → 学生作答（部分提交，POLA-93）→ GRADER 只批改已作答题目（客观题正误
 * 由服务端按 answerKey 确定性复核，防 LLM 误判）→ 文章/题目/作答/批改
 * 全量沉淀 ArticlePractice。
 * 批改后（POLA-103-5）：用户点击「总结」→ REFLECTOR 结合作答与批改结构化
 * 总结知识点与生词（summary 全量沉淀，可重复覆盖）→ 「入库」把知识点写
 * UserKnowledgePoint（(userId, practiceId, title) 幂等）、生词复用 vocab-book
 * 的 addVocabToBook 入本（不加新表）。
 *
 * 口径：
 * - 每日一篇：practiceDate = localDayStartUtc(now, User.timezone)（与
 *   daily-task 日界一致），(userId, practiceDate) 唯一，生成端点幂等；
 * - answerKey 仅服务端持有，GENERATED 态响应一律剥离（防泄题）；
 * - 部分提交（POLA-93）：空串作答剥离（与前端口径一致），GRADER 与
 *   grading.results 只覆盖已作答题目；
 * - score = round(正确数 / 已作答数 × 100)，下限 1（未作答题目不进分母，
 *   确定性计算，可解释）；
 * - 不改 SRS 与 UserTopicProgress（文章练习是独立练习形态，不并入四阶段闭环）；
 * - 重新生成（POLA-103-3）：仅 GENERATED 态，沿用该行 Topic 与 level 快照在
 *   (userId, practiceDate) 唯一行上原地更新（含 vocabulary），防破坏已提交历史。
 * - 两阶段提交（POLA-103-4）：submit 先落库（answers + status=SUBMITTED +
 *   submittedAt + durationSec + User.lastStudyAt）再调 GRADER——LLM 失败时
 *   作答不丢失，行停留 SUBMITTED，由 grade 端点读已落库作答重试批改。
 */
import { Prisma } from '@prisma/client';
import type { User } from '@prisma/client';
import prisma from '../lib/prisma';
import { AppError } from '../lib/errors';
import { isAnswerCorrect } from '../agents/examiner';
import { runAuthor } from '../agents/author';
import { runGrader } from '../agents/grader';
import { runReflector } from '../agents/reflector';
import type {
  ArticleAnswer,
  ArticleGradingResult,
  ArticleQuestion,
  ArticleQuestionView,
  ArticleVocabularyItem,
  GraderOutput,
  ReflectorOutput,
} from '../agents/types';
import { localDayStartUtc, utcNow } from '../utils/datetime';
import { resolveLocalized } from '../utils/localized';
import { addVocabToBook, normalizeVocabWord } from './vocab-book';

/** 题目客户端视角（GENERATED 态剥离 answerKey）。 */
function toQuestionView(q: ArticleQuestion): ArticleQuestionView {
  return {
    questionId: q.questionId,
    type: q.type,
    prompt: q.prompt,
    options: q.options,
    assessmentPoint: q.assessmentPoint,
  };
}

function parseQuestions(raw: string): ArticleQuestion[] {
  return JSON.parse(raw) as ArticleQuestion[];
}

export interface ArticlePracticeGrading {
  results: ArticleGradingResult[];
  overallComment: string;
  score: number;
}

export interface ArticlePracticeView {
  id: number;
  topicId: number;
  topicTitle: string;
  level: string;
  title: string;
  article: string;
  status: string;
  practiceDate: Date;
  createdAt: Date;
  submittedAt: Date | null;
  score: number | null;
  /** GENERATED 态剥离 answerKey；GRADED 态完整返回 */
  questions: ArticleQuestionView[] | ArticleQuestion[];
  /** AUTHOR 同次调用生成的文章生词（POLA-103-3）；列为空 → null */
  vocabulary: ArticleVocabularyItem[] | null;
  /** 只含提交的作答（空串已在服务端剥离） */
  answers: ArticleAnswer[] | null;
  /** grading.results 允许是题目全集的子集（部分提交，POLA-93） */
  grading: ArticlePracticeGrading | null;
  /** REFLECTOR 总结输出原样（GRADED 且已总结时返回，POLA-103-5） */
  summary: ReflectorOutput | null;
  /** 最近一次总结生成时间（UTC；未总结为 null） */
  summarizedAt: Date | null;
}

type ArticlePracticeRow = Prisma.ArticlePracticeGetPayload<{ include: { topic: true } }>;

/** 落库行 → 响应视图（GENERATED 剥离 answerKey / answers / grading）。
 * SUBMITTED 态（POLA-103-4）：answers 已落库须回显（本人作答），但题目
 * 未进入结果态——answerKey 仍剥离，grading / score 仍为 null。 */
function toView(row: ArticlePracticeRow): ArticlePracticeView {
  const questions = parseQuestions(row.questions);
  const graded = row.status === 'GRADED';
  const answered = (graded || row.status === 'SUBMITTED') && row.answers;
  return {
    id: row.id,
    topicId: row.topicId,
    topicTitle: row.topic.title,
    level: row.level,
    title: row.title,
    article: row.article,
    status: row.status,
    practiceDate: row.practiceDate,
    createdAt: row.createdAt,
    submittedAt: row.submittedAt,
    score: row.score,
    questions: graded ? questions : questions.map(toQuestionView),
    vocabulary: row.vocabulary ? (JSON.parse(row.vocabulary) as ArticleVocabularyItem[]) : null,
    answers: answered ? (JSON.parse(row.answers as string) as ArticleAnswer[]) : null,
    grading: graded && row.grading ? (JSON.parse(row.grading) as ArticlePracticeGrading) : null,
    summary: graded && row.summary ? (JSON.parse(row.summary) as ReflectorOutput) : null,
    summarizedAt: graded ? row.summarizedAt : null,
  };
}

/**
 * 选 Topic（只读查询，不走 PLANNER，避免四阶段副作用）：
 * 该生 UserTopicProgress.lastStudied 最新的 Topic；无任何进度记录 →
 * currentLevel 下 sortOrder 最小的 Topic。
 */
async function pickTopic(user: User) {
  const latest = await prisma.userTopicProgress.findFirst({
    where: { userId: user.id, lastStudied: { not: null } },
    orderBy: { lastStudied: 'desc' },
  });
  if (latest) {
    const topic = await prisma.topic.findUnique({ where: { id: latest.topicId } });
    if (topic) return topic;
  }
  const fallback = await prisma.topic.findFirst({
    where: { level: user.currentLevel },
    orderBy: { sortOrder: 'asc' },
  });
  if (!fallback) {
    throw new AppError('TOPIC_NOT_FOUND', { reason: 'NO_TOPIC_FOR_LEVEL', level: user.currentLevel });
  }
  return fallback;
}

export interface ArticlePracticeTodayPreview {
  status: 'NONE' | 'GENERATED' | 'SUBMITTED' | 'GRADED';
  practice: ArticlePracticeView | null;
  /** NONE 态供前端先渲染 Topic 卡片；topicDescription 按 User.locale 解析（POLA-94） */
  topic: { topicId: number; topicTitle: string; topicDescription: string | null } | null;
  level: string;
}

/**
 * 今日练习预览（GET /student/article-practice/today，POLA-84-2）：
 * 绝不调用 LLM——已有 (userId, practiceDate) 记录 → practice 全量返回
 * （口径同 GET 详情，GENERATED 态剥离 answerKey）；无记录 → 只返回
 * pickTopic 选出的 topic + User.currentLevel（快照口径与生成端一致），
 * 供前端先渲染 Topic 卡片再倒计时触发生成。
 */
export async function getTodayPracticePreview(user: User): Promise<ArticlePracticeTodayPreview> {
  const practiceDate = localDayStartUtc(utcNow(), user.timezone);

  const existing = await prisma.articlePractice.findUnique({
    where: { userId_practiceDate: { userId: user.id, practiceDate } },
    include: { topic: true },
  });
  if (existing) {
    return {
      status: existing.status as ArticlePracticeTodayPreview['status'],
      practice: toView(existing),
      topic: null,
      level: existing.level,
    };
  }

  const topic = await pickTopic(user);
  return {
    status: 'NONE',
    practice: null,
    topic: {
      topicId: topic.id,
      topicTitle: topic.title,
      topicDescription: resolveLocalized(topic.descriptionLocal, user.locale),
    },
    level: user.currentLevel,
  };
}

/**
 * 获取或生成今日练习（POST /student/article-practice，幂等）：
 * 已存在 (userId, practiceDate) 行 → 直接返回，不重复生成、不产生 LLM 调用。
 */
export async function getOrCreateTodayPractice(user: User): Promise<ArticlePracticeView> {
  const now = utcNow();
  const practiceDate = localDayStartUtc(now, user.timezone);

  const existing = await prisma.articlePractice.findUnique({
    where: { userId_practiceDate: { userId: user.id, practiceDate } },
    include: { topic: true },
  });
  if (existing) return toView(existing);

  const topic = await pickTopic(user);
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { topicId: topic.id, vocabEntry: { isActive: true } },
    include: { vocabEntry: true },
    orderBy: { vocabEntryId: 'asc' },
  });

  const authored = await runAuthor(user, topic, topicVocabs.map((tv) => tv.vocabEntry));

  try {
    const created = await prisma.articlePractice.create({
      data: {
        userId: user.id,
        topicId: topic.id,
        level: user.currentLevel,
        locale: user.locale,
        title: authored.title,
        article: authored.article,
        questions: JSON.stringify(authored.questions),
        vocabulary: JSON.stringify(authored.vocabulary),
        status: 'GENERATED',
        practiceDate,
      },
      include: { topic: true },
    });
    return toView(created);
  } catch (err) {
    // 并发生成撞 (userId, practiceDate) 唯一键：取已生成行，保持幂等
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const raced = await prisma.articlePractice.findUnique({
        where: { userId_practiceDate: { userId: user.id, practiceDate } },
        include: { topic: true },
      });
      if (raced) return toView(raced);
    }
    throw err;
  }
}

/**
 * 重新生成文章（POST /student/article-practice/:id/regenerate，POLA-103-3）：
 * 仅 GENERATED 态允许——已提交的作答/批改历史不可破坏（SUBMITTED / GRADED
 * → ARTICLE_PRACTICE_ALREADY_SUBMITTED）。Topic 沿用该行 topicId、级别沿用
 * 该行 level 快照（不随 User.currentLevel 漂移），重新调 AUTHOR 后在
 * (userId, practiceDate) 唯一行上原地更新 title / article / questions /
 * vocabulary，并清空作答/批改/耗时/总结字段，status 保持 GENERATED。
 */
export async function regenerateArticlePractice(user: User, practiceId: number): Promise<ArticlePracticeView> {
  const record = await prisma.articlePractice.findFirst({
    where: { id: practiceId, userId: user.id },
    include: { topic: true },
  });
  if (!record) {
    throw new AppError('ARTICLE_PRACTICE_NOT_FOUND', { practiceId });
  }
  if (record.status !== 'GENERATED') {
    throw new AppError('ARTICLE_PRACTICE_ALREADY_SUBMITTED', {
      practiceId,
      status: record.status,
      reason: 'STATUS_NOT_GENERATED',
    });
  }

  const topic = await prisma.topic.findUniqueOrThrow({ where: { id: record.topicId } });
  const topicVocabs = await prisma.topicVocab.findMany({
    where: { topicId: topic.id, vocabEntry: { isActive: true } },
    include: { vocabEntry: true },
    orderBy: { vocabEntryId: 'asc' },
  });

  // 级别沿用该行 level 快照（覆盖 User.currentLevel），其余上下文同生成主路径
  const authored = await runAuthor(
    { ...user, currentLevel: record.level },
    topic,
    topicVocabs.map((tv) => tv.vocabEntry),
  );

  const updated = await prisma.articlePractice.update({
    where: { id: record.id },
    data: {
      title: authored.title,
      article: authored.article,
      questions: JSON.stringify(authored.questions),
      vocabulary: JSON.stringify(authored.vocabulary),
      answers: null,
      grading: null,
      score: null,
      submittedAt: null,
      durationSec: null,
      summary: null,
      summarizedAt: null,
      status: 'GENERATED',
    },
    include: { topic: true },
  });
  return toView(updated);
}

/**
 * 作答合法性校验（部分提交口径，POLA-93）：允许只提交部分题目；
 * 未知/重复 questionId → VALIDATION_INVALID_PARAM；空串作答在服务端同样
 * 剥离（防御纵深，与前端剥离口径一致），剥离后为 0 条 → NO_ANSWERS。
 * 返回剥离后的有效作答，供批改与落库使用。
 */
function assertAnswerValidity(questions: ArticleQuestion[], answers: ArticleAnswer[]): ArticleAnswer[] {
  const expectedIds = new Set(questions.map((q) => q.questionId));
  const seen = new Set<number>();
  const stripped: ArticleAnswer[] = [];
  for (const a of answers) {
    if (!expectedIds.has(a.questionId) || seen.has(a.questionId)) {
      throw new AppError('VALIDATION_INVALID_PARAM', {
        field: 'answers',
        reason: expectedIds.has(a.questionId) ? 'DUPLICATE_QUESTION_ID' : 'UNKNOWN_QUESTION_ID',
        questionId: a.questionId,
      });
    }
    seen.add(a.questionId);
    if (a.answer.trim() !== '') {
      stripped.push({ questionId: a.questionId, answer: a.answer });
    }
  }
  if (stripped.length === 0) {
    throw new AppError('VALIDATION_INVALID_PARAM', { field: 'answers', reason: 'NO_ANSWERS' });
  }
  return stripped;
}

/**
 * 客观题确定性复核（部分提交口径，POLA-93）：只对已作答题目生成
 * grading.results；MULTIPLE_CHOICE / FILL_IN_BLANK 以 answerKey 归一化
 * 匹配为准。score = max(1, round(正确数 / 已作答数 × 100))——未作答
 * 题目既不进 results 也不进分母（与前端「正确 {{correct}}/{{total}}」
 * 小结的展示口径一致）。
 */
function applyDeterministicRecheck(
  questions: ArticleQuestion[],
  answers: ArticleAnswer[],
  graded: GraderOutput,
): { results: ArticleGradingResult[]; score: number } {
  const answerByQuestion = new Map(answers.map((a) => [a.questionId, a.answer]));
  const correctByQuestion = new Map(graded.results.map((r) => [r.questionId, r]));

  const results = questions
    .filter((q) => answerByQuestion.has(q.questionId))
    .map((q) => {
      const llm = correctByQuestion.get(q.questionId);
      const answer = answerByQuestion.get(q.questionId) ?? '';
      const correct =
        q.type === 'SENTENCE'
          ? (llm?.correct ?? false) // 造句题以 GRADER 判定为准
          : isAnswerCorrect(q.answerKey, answer); // 客观题确定性复核（防 LLM 误判）
      return {
        questionId: q.questionId,
        correct,
        feedback: llm?.feedback ?? '',
      };
    });

  const correctCount = results.filter((r) => r.correct).length;
  const score = Math.max(1, Math.round((correctCount / results.length) * 100));
  return { results, score };
}

/**
 * 第二阶段（再批改，POLA-103-4）：读行内已落库的 answers → GRADER → 客观题
 * 确定性复核 → 写 grading / score / status='GRADED' → 沉淀 LearningEvent
 * （事件语义与 score 绑定，批改成功才算闭环——失败不写）。submit 第二阶段
 * 与 grade 重试共用本函数；LLM 错误原样上抛，行停留 SUBMITTED。
 */
async function gradeAndPersist(user: User, row: ArticlePracticeRow): Promise<ArticlePracticeView> {
  const questions = parseQuestions(row.questions);
  const answers = JSON.parse(row.answers as string) as ArticleAnswer[];

  const graded = await runGrader(user, row.title, row.article, questions, answers);
  const { results, score } = applyDeterministicRecheck(questions, answers, graded);
  const grading: ArticlePracticeGrading = {
    results,
    overallComment: graded.overallComment,
    score,
  };

  const updated = await prisma.articlePractice.update({
    where: { id: row.id },
    data: {
      grading: JSON.stringify(grading),
      score,
      status: 'GRADED',
    },
    include: { topic: true },
  });

  await prisma.learningEvent.create({
    data: {
      userId: user.id,
      type: 'ARTICLE_PRACTICE_SUBMITTED',
      payload: JSON.stringify({ practiceId: row.id, topicId: row.topicId, score }),
    },
  });

  return toView(updated);
}

/**
 * 提交作答并批改（POST /student/article-practice/:id/submit，部分提交 POLA-93）：
 * 两阶段（POLA-103-4）——第一阶段先落库（剥离空串后的 answers +
 * status='SUBMITTED' + submittedAt + durationSec，并更新 User.lastStudyAt），
 * 保证 LLM 批改失败时作答不丢失；第二阶段 gradeAndPersist 批改，失败原样
 * 上抛、行停留 SUBMITTED（由 grade 端点重试）。不改 SRS 与 UserTopicProgress
 * （独立练习形态）。
 */
export async function submitArticlePractice(
  user: User,
  practiceId: number,
  answers: ArticleAnswer[],
  durationSec: number | null = null,
): Promise<ArticlePracticeView> {
  const record = await prisma.articlePractice.findFirst({
    where: { id: practiceId, userId: user.id },
    include: { topic: true },
  });
  if (!record) {
    throw new AppError('ARTICLE_PRACTICE_NOT_FOUND', { practiceId });
  }
  if (record.status !== 'GENERATED') {
    throw new AppError('ARTICLE_PRACTICE_ALREADY_SUBMITTED', { practiceId, status: record.status });
  }

  const questions = parseQuestions(record.questions);
  const validAnswers = assertAnswerValidity(questions, answers);

  // 第一阶段（先落库）：作答持久化 + SUBMITTED，LLM 失败也不丢作答
  const now = utcNow();
  const submitted = await prisma.articlePractice.update({
    where: { id: record.id },
    data: {
      answers: JSON.stringify(validAnswers),
      status: 'SUBMITTED',
      submittedAt: now,
      durationSec,
    },
    include: { topic: true },
  });
  await prisma.user.update({ where: { id: user.id }, data: { lastStudyAt: now } });

  // 第二阶段（再批改）：失败原样上抛，行停留 SUBMITTED（answers 已持久化）
  return gradeAndPersist(user, submitted);
}

/**
 * 批改重试（POST /student/article-practice/:id/grade，POLA-103-4）：
 * submit 第二阶段失败（LLM_TIMEOUT / LLM_PROVIDER_UNAVAILABLE /
 * CONTENT_GENERATION_FAILED）后，读已落库的 answers 重新批改——流程与
 * submit 第二阶段完全一致。仅 SUBMITTED 态可重试。
 */
export async function gradeArticlePractice(user: User, practiceId: number): Promise<ArticlePracticeView> {
  const record = await prisma.articlePractice.findFirst({
    where: { id: practiceId, userId: user.id },
    include: { topic: true },
  });
  if (!record) {
    throw new AppError('ARTICLE_PRACTICE_NOT_FOUND', { practiceId });
  }
  if (record.status !== 'SUBMITTED' || !record.answers) {
    throw new AppError('ARTICLE_PRACTICE_NOT_SUBMITTED', { practiceId, status: record.status });
  }
  return gradeAndPersist(user, record);
}

export interface ArticlePracticeListItem {
  id: number;
  topicTitle: string;
  level: string;
  title: string;
  status: string;
  score: number | null;
  practiceDate: Date;
  createdAt: Date;
  submittedAt: Date | null;
}

/** 练习记录列表（GET /student/article-practice）：createdAt 倒序，不含正文与题目。 */
export async function listArticlePractices(
  user: User,
  page: number,
  limit: number,
): Promise<{ items: ArticlePracticeListItem[]; page: number; limit: number; total: number }> {
  const where = { userId: user.id };
  const [total, rows] = await Promise.all([
    prisma.articlePractice.count({ where }),
    prisma.articlePractice.findMany({
      where,
      include: { topic: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      topicTitle: row.topic.title,
      level: row.level,
      title: row.title,
      status: row.status,
      score: row.score,
      practiceDate: row.practiceDate,
      createdAt: row.createdAt,
      submittedAt: row.submittedAt,
    })),
    page,
    limit,
    total,
  };
}

/** 练习详情（GET /student/article-practice/:id）：属当前学生，否则统一 404。 */
export async function getArticlePractice(user: User, practiceId: number): Promise<ArticlePracticeView> {
  const record = await prisma.articlePractice.findFirst({
    where: { id: practiceId, userId: user.id },
    include: { topic: true },
  });
  if (!record) {
    throw new AppError('ARTICLE_PRACTICE_NOT_FOUND', { practiceId });
  }
  return toView(record);
}

// -------------------- 知识点总结与入库（POLA-103-5） --------------------

/** 取属当前学生的练习行（否则统一 404，不泄露他人数据）。 */
async function findOwnedPractice(user: User, practiceId: number) {
  const record = await prisma.articlePractice.findFirst({
    where: { id: practiceId, userId: user.id },
    include: { topic: true },
  });
  if (!record) {
    throw new AppError('ARTICLE_PRACTICE_NOT_FOUND', { practiceId });
  }
  return record;
}

/**
 * 知识点总结（POST /student/article-practice/:id/summary，POLA-103-5）：
 * 结合作答与批改调用 REFLECTOR 结构化总结知识点与生词，全量沉淀
 * summary / summarizedAt（刷新不丢）。允许重复调用覆盖——用户明确点击
 * 即意图明确，无自动重试路径。
 */
export async function summarizeArticlePractice(user: User, practiceId: number): Promise<ArticlePracticeView> {
  const record = await findOwnedPractice(user, practiceId);
  if (record.status !== 'GRADED') {
    throw new AppError('ARTICLE_PRACTICE_SUMMARY_NOT_READY', {
      practiceId,
      status: record.status,
      reason: 'STATUS_NOT_GRADED',
    });
  }

  const questions = parseQuestions(record.questions);
  const answers = record.answers ? (JSON.parse(record.answers) as ArticleAnswer[]) : [];
  const grading = record.grading ? (JSON.parse(record.grading) as ArticlePracticeGrading) : null;
  // GRADED 行 grading 必非空（提交批改时写入）；防御性兜底保证 REFLECTOR 输入完整
  const graded: GraderOutput = grading
    ? { results: grading.results, overallComment: grading.overallComment }
    : { results: [], overallComment: '' };

  const summary = await runReflector(user, record.title, record.article, questions, answers, graded);
  const updated = await prisma.articlePractice.update({
    where: { id: record.id },
    data: {
      summary: JSON.stringify(summary),
      summarizedAt: utcNow(),
    },
    include: { topic: true },
  });
  return toView(updated);
}

export interface ArticleKnowledgeSaveResult {
  savedKnowledgePointCount: number;
  savedVocabCount: number;
}

/**
 * 总结入库（POST /student/article-practice/:id/knowledge/save，POLA-103-5）：
 * - 知识点：summary.knowledgePoints 逐条写 UserKnowledgePoint（practiceId /
 *   topicId 关联来源练习），按 (userId, practiceId, title) 幂等——已存在跳过；
 * - 生词：vocabWords（前端红 X 移除后保留的 word 原文）逐词复用 vocab-book
 *   的 addVocabToBook（词典命中 / LEXICOGRAPHER 补录 / UserVocabulary upsert），
 *   不在 summary.vocabulary 白名单内的词忽略（防篡改注入任意词）。
 */
export async function saveArticlePracticeKnowledge(
  user: User,
  practiceId: number,
  vocabWords: string[],
): Promise<ArticleKnowledgeSaveResult> {
  const record = await findOwnedPractice(user, practiceId);
  if (record.status !== 'GRADED') {
    throw new AppError('ARTICLE_PRACTICE_SUMMARY_NOT_READY', {
      practiceId,
      status: record.status,
      reason: 'STATUS_NOT_GRADED',
    });
  }
  if (!record.summary) {
    throw new AppError('ARTICLE_PRACTICE_SUMMARY_NOT_READY', {
      practiceId,
      status: record.status,
      reason: 'SUMMARY_MISSING',
    });
  }
  const summary = JSON.parse(record.summary) as ReflectorOutput;

  // ---- 知识点：按 (userId, practiceId, title) 查重，已存在则跳过 ----
  const existing = await prisma.userKnowledgePoint.findMany({
    where: { userId: user.id, practiceId: record.id },
    select: { title: true },
  });
  const seenTitles = new Set(existing.map((k) => k.title));
  let savedKnowledgePointCount = 0;
  for (const kp of summary.knowledgePoints) {
    if (seenTitles.has(kp.title)) continue;
    await prisma.userKnowledgePoint.create({
      data: {
        userId: user.id,
        practiceId: record.id,
        topicId: record.topicId,
        title: kp.title,
        explanation: kp.explanation,
        errorTagKey: null,
      },
    });
    seenTitles.add(kp.title);
    savedKnowledgePointCount += 1;
  }

  // ---- 生词：白名单过滤（归一化匹配）后复用 addVocabToBook ----
  const whitelist = new Set(summary.vocabulary.map((v) => normalizeVocabWord(v.word)).filter(Boolean));
  const seenWords = new Set<string>();
  let savedVocabCount = 0;
  for (const raw of vocabWords) {
    const normalized = normalizeVocabWord(raw);
    // 白名单外的词忽略（不报错）；同词重复提交只入本一次
    if (!normalized || seenWords.has(normalized) || !whitelist.has(normalized)) continue;
    seenWords.add(normalized);
    await addVocabToBook(user, { word: raw, topicId: record.topicId });
    savedVocabCount += 1;
  }

  return { savedKnowledgePointCount, savedVocabCount };
}
