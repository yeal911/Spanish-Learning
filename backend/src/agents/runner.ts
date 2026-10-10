/**
 * Agent Runner（§11 Agent 引擎框架核心）。
 *
 * 职责：
 * 1. 从 `AgentConfig` 读取 System Prompt（管理端可热更新），渲染模板变量；
 * 2. 经统一 LLM 封装调用（JSON Mode），zod 强校验结构化输出；
 * 3. 每次调用（真实 LLM / 离线回退 / 失败）都落一条 `LlmCallLog`；
 * 4. 无可用供应商时回退到确定性离线生成器（开发/测试可走通闭环，
 *    日志以 errorMessage 标记 OFFLINE_FALLBACK，与真实调用可区分）。
 *
 * 错误映射（§9.5）：超时 → LLM_TIMEOUT(504)；供应商不可用 →
 * LLM_PROVIDER_UNAVAILABLE(503)；输出不合法 → CONTENT_GENERATION_FAILED(500)。
 */
import type { ZodType } from 'zod';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { callLlmJson, resolveLlmProvider } from '../lib/llm';
import prisma from '../lib/prisma';
import { renderPromptTemplate } from './prompts';
import type { AgentKey } from './types';

export interface RunAgentOptions<T> {
  agentKey: AgentKey;
  userId: number;
  /** System Prompt 模板变量（{username} / {currentLevel} / …）。 */
  vars: Record<string, string>;
  /** 业务上下文 + 输出 JSON Schema 描述（作为 user message）。 */
  userPrompt: string;
  /** 结构化输出校验 Schema。 */
  schema: ZodType<T>;
  /** 无可用 LLM 供应商时的确定性回退实现。 */
  offline: () => T;
}

/** 兜底 System Prompt（AgentConfig 缺行时使用，正常情况由 seed 预置）。 */
const FALLBACK_PROMPTS: Record<AgentKey, string> = {
  PLANNER: 'You are PLANNER, the daily scheduling agent. Respond ONLY with JSON.',
  TUTOR: 'You are TUTOR, the teaching agent. Respond ONLY with JSON.',
  EXAMINER: 'You are EXAMINER, the SRS drill agent. Respond ONLY with JSON.',
  SUMMARIZER: 'You are SUMMARIZER, the grading agent. Respond ONLY with JSON.',
};

/** 宽容解析 LLM 输出的 JSON 文本（容忍 ```json 代码围栏与前后空白）。 */
function parseJsonContent(content: string): unknown {
  const stripped = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  return JSON.parse(stripped);
}

async function writeLlmLog(entry: {
  agentKey: AgentKey;
  userId: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  requestPrompt: string;
  responseBody: string;
  status: 'SUCCESS' | 'ERROR';
  errorMessage?: string;
}): Promise<void> {
  try {
    await prisma.llmCallLog.create({
      data: {
        agentKey: entry.agentKey,
        userId: entry.userId,
        cacheHit: false,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        latencyMs: entry.latencyMs,
        requestPrompt: entry.requestPrompt,
        responseBody: entry.responseBody,
        status: entry.status,
        errorMessage: entry.errorMessage ?? null,
      },
    });
  } catch (err) {
    // 日志落库失败不阻断业务流程，仅记录服务端日志
    console.error('[llm-log] failed to persist LlmCallLog', err);
  }
}

/** 执行一次 Agent：真实 LLM 调用（优先）或离线确定性回退。 */
export async function runAgent<T>(options: RunAgentOptions<T>): Promise<T> {
  const { agentKey, userId, vars, userPrompt, schema, offline } = options;

  const config = await prisma.agentConfig.findUnique({ where: { agentKey } });
  const systemPrompt = renderPromptTemplate(config?.systemPrompt ?? FALLBACK_PROMPTS[agentKey], vars);
  const requestPrompt = `${systemPrompt}\n\n---\n${userPrompt}`;

  // POLA-70：按 Agent 绑定解析供应商（llmConfigId → 全局回退 → env → 离线）
  const provider = await resolveLlmProvider(agentKey);

  // 无可用供应商：离线确定性回退（开发/测试环境），日志标记 OFFLINE_FALLBACK
  if (!provider) {
    if (!env.llmOfflineFallback) {
      throw new AppError('LLM_PROVIDER_UNAVAILABLE', { reason: 'NO_PROVIDER_CONFIGURED', agentKey });
    }
    const result = offline();
    await writeLlmLog({
      agentKey,
      userId,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      requestPrompt,
      responseBody: JSON.stringify(result),
      status: 'SUCCESS',
      errorMessage: 'OFFLINE_FALLBACK: no LLM provider configured (deterministic dev fallback)',
    });
    return result;
  }

  // 真实 LLM 调用
  let content: string;
  let promptTokens = 0;
  let completionTokens = 0;
  let latencyMs = 0;
  try {
    const result = await callLlmJson(provider, systemPrompt, userPrompt);
    content = result.content;
    promptTokens = result.promptTokens;
    completionTokens = result.completionTokens;
    latencyMs = result.latencyMs;
  } catch (err) {
    // LLM_TIMEOUT / LLM_PROVIDER_UNAVAILABLE：落 ERROR 日志后原样上抛（503/504）
    const appErr = err instanceof AppError ? err : new AppError('LLM_PROVIDER_UNAVAILABLE', {});
    await writeLlmLog({
      agentKey,
      userId,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: Number(appErr.details.latencyMs ?? 0),
      requestPrompt,
      responseBody: '',
      status: 'ERROR',
      errorMessage: `${appErr.code}: ${JSON.stringify(appErr.details)}`,
    });
    throw appErr;
  }

  // JSON 解析 + Schema 强校验
  let parsed: T;
  try {
    parsed = schema.parse(parseJsonContent(content));
  } catch (err) {
    await writeLlmLog({
      agentKey,
      userId,
      promptTokens,
      completionTokens,
      latencyMs,
      requestPrompt,
      responseBody: content,
      status: 'ERROR',
      errorMessage: `SCHEMA_VALIDATION_FAILED: ${err instanceof Error ? err.message.slice(0, 500) : 'unknown'}`,
    });
    throw new AppError('CONTENT_GENERATION_FAILED', { agentKey, reason: 'OUTPUT_SCHEMA_MISMATCH' });
  }

  await writeLlmLog({
    agentKey,
    userId,
    promptTokens,
    completionTokens,
    latencyMs,
    requestPrompt,
    responseBody: content,
    status: 'SUCCESS',
  });
  return parsed;
}
