/**
 * 学生生词本（POLA-72-4 / POLA-76）。
 *
 * 复用既有静态/动态模型，不新建生词表（§3.0）：
 * - `VocabEntry` = 词条本体（词 + 中英释义 + 词性/阴阳性 + 变位表）；
 * - `UserVocabulary` = 学生生词本行（SRS 状态 + 来源 Topic）。
 *
 * 词条解析链：选中词 → 归一化 → 精确匹配 → 动词变位反查 → 未命中由
 * LEXICOGRAPHER Agent 生成中英释义后创建私有词条（调用方显式传入释义时
 * 优先采用，保持 API 兼容）。私有词条仅创建者可见。
 */
import type { User, VocabEntry } from '@prisma/client';
import prisma from '../lib/prisma';
import { AppError } from '../lib/errors';
import { utcNow } from '../utils/datetime';
import { runLexicographer, type LexicographerOutput } from '../agents/lexicographer';

/** 词条客户端视角（生词本 lookup / add 响应共用）。 */
export interface VocabBookEntryView {
  vocabEntryId: number;
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: string;
  gender: string | null;
}

export interface VocabBookLookupResult {
  found: boolean;
  alreadyInBook: boolean;
  entry: VocabBookEntryView | null;
}

export interface AddVocabToBookInput {
  word: string;
  topicId?: number;
  translationZh?: string;
  translationEn?: string;
  wordType?: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
}

export interface AddVocabToBookResult {
  vocabId: number;
  added: boolean;
  entry: VocabBookEntryView;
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
  nextReviewAt: Date;
  createdAt: Date;
}

export interface VocabBookListResult {
  items: VocabBookItem[];
  page: number;
  limit: number;
  total: number;
}

/** LLM 释义解析结果（POST /student/vocab-book/gloss）：word 为入本词（动词取原型）。 */
export interface VocabGlossResult {
  word: string;
  translationZh: string;
  translationEn: string;
  wordType: 'NOUN' | 'VERB' | 'ADJ' | 'PHRASE';
}

/** 归一化：trim / lowercase / 去首尾西语标点（¿¡ 等）/ 压缩空白。 */
export function normalizeVocabWord(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[¿¡.,!?;:()"“”'’-]+/, '')
    .replace(/[¿¡.,!?;:()"“”'’-]+$/, '')
    .replace(/\s+/g, ' ');
}

/** word 非空且 ≤100 字符（POLA-76 错误码 VOCAB_WORD_INVALID）。 */
function assertVocabWord(raw: string): string {
  const word = normalizeVocabWord(raw);
  if (!word || word.length > 100) {
    throw new AppError('VOCAB_WORD_INVALID', { field: 'word', maxLength: 100 });
  }
  return word;
}

/** 当前学生可见的词条过滤：公共字典 OR 本人创建的私有词条。 */
function visibleVocabWhere(userId: number) {
  return { OR: [{ isUserCreated: false }, { createdByUserId: userId }] };
}

function canSeeEntry(entry: VocabEntry, userId: number): boolean {
  return entry.isActive && (!entry.isUserCreated || entry.createdByUserId === userId);
}

function toEntryView(entry: VocabEntry): VocabBookEntryView {
  return {
    vocabEntryId: entry.id,
    word: entry.word,
    translationZh: entry.translationZh,
    translationEn: entry.translationEn,
    wordType: entry.wordType,
    gender: entry.gender,
  };
}

/** 变位表任意时态/人称形式是否命中目标词（JSON 解析失败按未命中处理）。 */
function conjugationMatches(entry: VocabEntry, target: string): boolean {
  if (!entry.conjugations) return false;
  try {
    const parsed = JSON.parse(entry.conjugations) as {
      tenses?: Record<string, Record<string, string>>;
    };
    for (const forms of Object.values(parsed.tenses ?? {})) {
      for (const form of Object.values(forms)) {
        if (normalizeVocabWord(form) === target) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * LLM 释义的入本词解析（纯函数）：选中词为动词变位形式时取 LLM 返回的
 * 原型（归一化；无效或非动词时原样返回）。如 hablo → hablar。
 */
export function resolveGlossEntryWord(word: string, gloss: LexicographerOutput): string {
  if (gloss.wordType !== 'VERB' || !gloss.infinitive) return word;
  const infinitive = normalizeVocabWord(gloss.infinitive);
  return infinitive || word;
}

/** LLM 释义结果 → gloss 端点响应（trim 释义；入本词走原型解析）。 */
function toGlossResult(word: string, gloss: LexicographerOutput): VocabGlossResult {
  return {
    word: resolveGlossEntryWord(word, gloss),
    translationZh: gloss.translationZh.trim(),
    translationEn: gloss.translationEn.trim(),
    wordType: gloss.wordType,
  };
}

/** LLM 释义为空白（trim 后）→ 视为生成失败（Schema 非空约束的兜底）。 */
function assertGlossTranslations(translationZh: string, translationEn: string): void {
  if (!translationZh || !translationEn) {
    throw new AppError('CONTENT_GENERATION_FAILED', {
      agentKey: 'LEXICOGRAPHER',
      reason: 'EMPTY_GLOSS',
    });
  }
}

/**
 * LLM 释义解析（POST /student/vocab-book/gloss）：只解析不入本。
 * 前端划词入本的两段式流程第一阶段（真实进度：查询释义 → 添加）。
 */
export async function glossVocabWord(user: User, rawWord: string): Promise<VocabGlossResult> {
  const word = assertVocabWord(rawWord);
  const gloss = await runLexicographer(user, word);
  const result = toGlossResult(word, gloss);
  assertGlossTranslations(result.translationZh, result.translationEn);
  return result;
}

/**
 * 词条解析链（GET /student/vocab-book/lookup）：
 * 1. `VocabEntry.word` 精确匹配（大小写不敏感）；
 * 2. 动词变位反查：变位表任一形式命中 → 返回原形词条；
 * 3. 未命中 → found=false（前端弹手动补录表单）。
 */
export async function lookupVocabWord(userId: number, rawWord: string): Promise<VocabBookLookupResult> {
  const word = assertVocabWord(rawWord);

  // 快路径：word 唯一键精确命中（须再校验可见性，避免泄露他人私有词条）
  const exact = await prisma.vocabEntry.findUnique({ where: { word } });
  let entry = exact && canSeeEntry(exact, userId) ? exact : null;

  if (!entry) {
    // 慢路径：大小写不敏感精确匹配 + 动词变位反查（遍历带变位表的动词）
    const candidates = await prisma.vocabEntry.findMany({
      where: { isActive: true, ...visibleVocabWhere(userId) },
    });
    entry =
      candidates.find((e) => normalizeVocabWord(e.word) === word) ??
      candidates.find((e) => e.wordType === 'VERB' && conjugationMatches(e, word)) ??
      null;
  }

  if (!entry) return { found: false, alreadyInBook: false, entry: null };

  const existing = await prisma.userVocabulary.findUnique({
    where: { userId_vocabEntryId: { userId, vocabEntryId: entry.id } },
    select: { id: true },
  });
  return { found: true, alreadyInBook: existing !== null, entry: toEntryView(entry) };
}

/** 校验来源 Topic 存在（传入即要求有效，避免 FK 失败冒充 500）。 */
async function assertTopicExists(topicId: number): Promise<void> {
  const topic = await prisma.topic.findUnique({ where: { id: topicId } });
  if (!topic) {
    throw new AppError('TOPIC_NOT_FOUND', { topicId });
  }
}

/**
 * 加入生词本（POST /student/vocab-book）。
 *
 * - 解析命中 → upsert `UserVocabulary`（幂等；已在生词本返回 added=false，
 *   topicId 传入且原行为空时回填来源 Topic）。
 * - 未命中 → 中/英释义由 LEXICOGRAPHER Agent（LLM 结构化）生成后创建私有
 *   `VocabEntry` 入本；调用方显式传入双释义时优先采用（API 兼容），
 *   只传其一 → VOCAB_TRANSLATION_REQUIRED。LLM 失败原样上抛
 *   （LLM_PROVIDER_UNAVAILABLE / LLM_TIMEOUT / CONTENT_GENERATION_FAILED）。
 * - 动词变位形式：入本词取 LLM 返回的原型（hablo → hablar）；原型已在字典
 *   中时直接关联字典词条，不重复建私有词条。
 */
export async function addVocabToBook(user: User, input: AddVocabToBookInput): Promise<AddVocabToBookResult> {
  const word = assertVocabWord(input.word);
  if (input.topicId !== undefined) {
    await assertTopicExists(input.topicId);
  }

  let lookup = await lookupVocabWord(user.id, word);
  let entryWord = word; // 入本词：动词变位形式时替换为 LLM 返回的原型
  const now = utcNow();

  // ---- 词典外生词：释义来源 = 调用方显式传入（双释义齐全）或 LEXICOGRAPHER LLM 生成 ----
  let translationZh = (input.translationZh ?? '').trim();
  let translationEn = (input.translationEn ?? '').trim();
  let wordType = input.wordType;
  if (!lookup.found && !translationZh && !translationEn) {
    // 无人工释义 → 后台 LLM 结构化生成（无供应商时离线回退，见 lexicographer.ts）
    const gloss = await runLexicographer(user, word);
    translationZh = gloss.translationZh.trim();
    translationEn = gloss.translationEn.trim();
    wordType = wordType ?? gloss.wordType;
    assertGlossTranslations(translationZh, translationEn);

    // 动词变位形式 → 入本词取原型；原型可能已在字典中（如 hablo → hablar）
    entryWord = resolveGlossEntryWord(word, gloss);
    if (entryWord !== word) {
      lookup = await lookupVocabWord(user.id, entryWord);
    }
  } else if (!lookup.found && (!translationZh || !translationEn)) {
    // 只传其一：视为不完整的手动补录（API 兼容口径）
    throw new AppError('VOCAB_TRANSLATION_REQUIRED', {
      fields: ['translationZh', 'translationEn'],
    });
  }

  // ---- 解析命中（含原型回查命中字典）：入本 / 幂等返回 ----
  if (lookup.found && lookup.entry) {
    const entry = await prisma.vocabEntry.findUniqueOrThrow({
      where: { id: lookup.entry.vocabEntryId },
    });
    const existing = await prisma.userVocabulary.findUnique({
      where: { userId_vocabEntryId: { userId: user.id, vocabEntryId: entry.id } },
    });

    if (existing) {
      // topicId 传入且原行为空 → 回填来源 Topic（不重置 SRS 状态）
      if (input.topicId !== undefined && existing.topicId === null) {
        await prisma.userVocabulary.update({
          where: { id: existing.id },
          data: { topicId: input.topicId },
        });
      }
      return { vocabId: existing.id, added: false, entry: toEntryView(entry) };
    }

    const created = await prisma.userVocabulary.create({
      data: {
        userId: user.id,
        vocabEntryId: entry.id,
        topicId: input.topicId ?? null,
        nextReviewAt: now,
      },
    });
    return { vocabId: created.id, added: true, entry: toEntryView(entry) };
  }

  // word 全局唯一：若被他人私有词条占用（对本学生不可见），不能重复创建
  const allEntries = await prisma.vocabEntry.findMany({ select: { word: true } });
  const conflict = allEntries.some((e) => normalizeVocabWord(e.word) === entryWord);
  if (conflict) {
    throw new AppError('VALIDATION_INVALID_PARAM', { field: 'word', reason: 'DUPLICATE' });
  }

  const entry = await prisma.vocabEntry.create({
    data: {
      word: entryWord,
      wordType: wordType ?? 'PHRASE',
      translationZh,
      translationEn,
      isUserCreated: true,
      createdByUserId: user.id,
      isActive: true,
    },
  });
  const created = await prisma.userVocabulary.create({
    data: {
      userId: user.id,
      vocabEntryId: entry.id,
      topicId: input.topicId ?? null,
      nextReviewAt: now,
    },
  });
  return { vocabId: created.id, added: true, entry: toEntryView(entry) };
}

/**
 * 生词本列表（GET /student/vocab-book）：按 createdAt 倒序、分页信封与管理端一致；
 * 可按来源 Topic / 是否掌握过滤（mastered 缺省 = 不过滤）。词条释义 join 取自
 * VocabEntry，不复制。
 */
export async function listVocabBook(
  user: User,
  page: number,
  limit: number,
  topicId?: number,
  mastered?: boolean,
): Promise<VocabBookListResult> {
  const where = {
    userId: user.id,
    ...(topicId !== undefined ? { topicId } : {}),
    ...(mastered !== undefined ? { isMastered: mastered } : {}),
    vocabEntry: visibleVocabWhere(user.id),
  };
  const [total, rows] = await Promise.all([
    prisma.userVocabulary.count({ where }),
    prisma.userVocabulary.findMany({
      where,
      include: { vocabEntry: true, topic: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const items: VocabBookItem[] = rows.map((uv) => ({
    vocabId: uv.id,
    word: uv.vocabEntry.word,
    translationZh: uv.vocabEntry.translationZh,
    translationEn: uv.vocabEntry.translationEn,
    wordType: uv.vocabEntry.wordType,
    gender: uv.vocabEntry.gender,
    topicId: uv.topicId,
    topicTitle: uv.topic?.title ?? null,
    masteryLevel: uv.masteryLevel,
    isMastered: uv.isMastered,
    nextReviewAt: uv.nextReviewAt,
    createdAt: uv.createdAt,
  }));
  return { items, page, limit, total };
}

/**
 * 切换掌握标记（PATCH /student/vocab-book/:vocabId/mastered，POLA-84-3）。
 *
 * - 不存在或非本人 → SRS_VOCAB_NOT_FOUND（复用现有码，不泄露他人行是否存在）；
 * - 幂等：重复设置同值直接返回当前视图，不产生额外写入；
 * - 与 SRS masteryLevel 自动推导无关，仅更新手动标记口径。
 */
export async function setVocabBookMastered(
  user: User,
  vocabId: number,
  isMastered: boolean,
): Promise<VocabBookItem> {
  const uv = await prisma.userVocabulary.findFirst({
    where: { id: vocabId, userId: user.id },
    include: { vocabEntry: true, topic: true },
  });
  if (!uv) {
    throw new AppError('SRS_VOCAB_NOT_FOUND', { vocabId });
  }

  if (uv.isMastered !== isMastered) {
    await prisma.userVocabulary.update({
      where: { id: uv.id },
      data: { isMastered },
    });
  }

  return {
    vocabId: uv.id,
    word: uv.vocabEntry.word,
    translationZh: uv.vocabEntry.translationZh,
    translationEn: uv.vocabEntry.translationEn,
    wordType: uv.vocabEntry.wordType,
    gender: uv.vocabEntry.gender,
    topicId: uv.topicId,
    topicTitle: uv.topic?.title ?? null,
    masteryLevel: uv.masteryLevel,
    isMastered,
    nextReviewAt: uv.nextReviewAt,
    createdAt: uv.createdAt,
  };
}

/**
 * 删除本人生词（DELETE /student/vocab-book/:vocabId）。
 * 不存在或非本人 → SRS_VOCAB_NOT_FOUND（复用现有码，不泄露他人行是否存在）。
 */
export async function deleteVocabBookEntry(user: User, vocabId: number): Promise<{ vocabId: number }> {
  const uv = await prisma.userVocabulary.findFirst({ where: { id: vocabId, userId: user.id } });
  if (!uv) {
    throw new AppError('SRS_VOCAB_NOT_FOUND', { vocabId });
  }
  await prisma.userVocabulary.delete({ where: { id: uv.id } });
  return { vocabId: uv.id };
}
