/**
 * 内容缓存（§7 内容缓存与成本控制）。
 *
 * - cacheKey：`{topicId}:{level}:{contentType}:{promptVersion}:{locale}`。
 *   promptVersion 取自生成该内容的 AgentConfig —— 管理端热更新 Prompt 时
 *   自增 promptVersion，旧 cacheKey 不再被命中，缓存自然失效（惰性淘汰）。
 * - 命中即零 LLM 调用：写一条 `LlmCallLog(cacheHit=true)` 作为监控口径，
 *   管理端成本报表据此统计"缓存节省 Token"。
 * - 可缓存内容（§7）：INPUT_CARD / SCENARIO_QUESTION 按 Topic 级缓存
 *   （学生间共享）；EXAMINER 微练为确定性字典出题（无 LLM 调用），无需缓存。
 */
import prisma from '../lib/prisma';

export type CacheContentType = 'INPUT_CARD' | 'SCENARIO_QUESTION' | 'SRS_EXERCISE';

export interface CacheKeyParts {
  topicId: number;
  level: string;
  contentType: CacheContentType;
  promptVersion: number;
  locale: string;
}

/** §7 cacheKey 契约：`{topicId}:{level}:{contentType}:{promptVersion}:{locale}`。 */
export function buildCacheKey(parts: CacheKeyParts): string {
  return `${parts.topicId}:${parts.level}:${parts.contentType}:${parts.promptVersion}:${parts.locale}`;
}

/**
 * 命中缓存：返回解析后的内容并递增 hitCount。
 * 解析失败视为未命中（内容损坏时重新生成，自愈）。
 */
export async function getCached<T>(cacheKey: string): Promise<T | null> {
  const entry = await prisma.contentCache.findUnique({ where: { cacheKey } });
  if (!entry) return null;
  try {
    const parsed = JSON.parse(entry.content) as T;
    await prisma.contentCache.update({
      where: { id: entry.id },
      data: { hitCount: { increment: 1 } },
    });
    return parsed;
  } catch {
    return null;
  }
}

/** 写入缓存（upsert：同 key 重新生成时覆盖旧内容）。 */
export async function setCached(cacheKey: string, contentType: CacheContentType, content: unknown): Promise<void> {
  await prisma.contentCache.upsert({
    where: { cacheKey },
    update: { content: JSON.stringify(content), updatedAt: new Date() },
    create: { cacheKey, contentType, content: JSON.stringify(content) },
  });
}

/**
 * 缓存命中的监控口径（§7）：不产生真实 LLM 调用，但落一条
 * `LlmCallLog(cacheHit=true, status=SUCCESS)`，供管理端日志审计与成本报表区分。
 */
export async function logCacheHit(agentKey: string, userId: number, cacheKey: string): Promise<void> {
  try {
    await prisma.llmCallLog.create({
      data: {
        agentKey,
        userId,
        cacheHit: true,
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 0,
        requestPrompt: `cacheKey=${cacheKey}`,
        responseBody: '',
        status: 'SUCCESS',
        errorMessage: `CACHE_HIT: ${cacheKey}`,
      },
    });
  } catch (err) {
    // 监控日志落库失败不阻断业务流程
    console.error('[content-cache] failed to persist cacheHit LlmCallLog', err);
  }
}

/** 读取指定 Agent 的 promptVersion（cacheKey 组成部分；缺行时按 1 计）。 */
export async function getPromptVersion(agentKey: string): Promise<number> {
  const config = await prisma.agentConfig.findUnique({
    where: { agentKey },
    select: { promptVersion: true },
  });
  return config?.promptVersion ?? 1;
}
