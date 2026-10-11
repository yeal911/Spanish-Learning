/**
 * Agent Runner（§11 Agent 引擎框架核心）。
 *
 * 职责：
 * 1. 从 `AgentConfig` 读取 System Prompt（管理端可热更新），渲染模板变量；
 * 2. 经统一 LLM 封装调用（JSON Mode），zod 强校验结构化输出；
 * 3. 每次调用（真实 LLM / 离线回退 / 失败）都落一条 `LlmCallLog`；
 * 4. 无可用供应商时回退到确定性离线生成器（开发/测试可走通闭环）。
 *    POLA-74 状态口径三分：离线回退落 `status='FALLBACK'`（不再记 SUCCESS），
 *    真实调用成功 SUCCESS / 失败 ERROR；真实调用日志同时落
 *    providerName / modelName（env 回退记 'ENV'），离线回退两字段为 null。
 *
 * 错误映射（§9.5）：超时 → LLM_TIMEOUT(504)；供应商不可用 →
 * LLM_PROVIDER_UNAVAILABLE(503)；输出不合法 → CONTENT_GENERATION_FAILED(500)。
 */
import type { ZodType } from 'zod';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { callLlmJson, resolveLlmForAgent } from '../lib/llm';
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
  LEXICOGRAPHER: 'You are LEXICOGRAPHER, the dictionary gloss agent. Respond ONLY with JSON.',
  AUTHOR: 'You are AUTHOR, the daily article writing agent. Respond ONLY with JSON.',
  GRADER: 'You are GRADER, the article practice grading agent. Respond ONLY with JSON.',
  REFLECTOR: 'You are REFLECTOR, the knowledge point reflection agent. Respond ONLY with JSON.',
};

/**
 * 保守修复：把 JSON 字符串值内部未转义的双引号转义为 \"（POLA-104）。
 *
 * LLM 偶发在字符串值内部输出裸双引号（如 feedback 内引用西语原文），
 * 导致 JSON.parse 失败。状态机逐字符扫描（禁止脆弱正则一刀切）：
 * - 维护 in-string 状态；字符串内已有的 \ 转义序列（含 \"）原样保留；
 * - 遇到 " 时向前看（跳过空白）：其后紧跟结构字符 , } ] : 之一 →
 *   判定为字符串边界引号（原样保留）；否则判定为内容引号 → 转义为 \"。
 */
function escapeUnescapedQuotesInStrings(text: string): string {
  let result = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    // 字符串内的转义序列（含 \"）成对原样保留，避免二次转义
    if (inString && ch === '\\') {
      result += ch + (text[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (ch === '"') {
      if (!inString) {
        inString = true;
        result += ch;
        continue;
      }
      // 向前看（跳过空白）区分边界引号 / 内容引号
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) {
        j += 1;
      }
      const next = text[j];
      if (next === ',' || next === '}' || next === ']' || next === ':') {
        inString = false;
        result += ch;
      } else {
        result += '\\"';
      }
      continue;
    }
    result += ch;
  }
  return result;
}

/** 宽容解析 LLM 输出的 JSON 文本（容忍 ```json 代码围栏与前后空白）。 */
function parseJsonContent(content: string): unknown {
  const stripped = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  try {
    return JSON.parse(stripped);
  } catch {
    // POLA-104：首次解析失败时做一次保守修复重试（转义字符串内部裸双引号）；
    // 修复后仍解析失败则照常抛错，走现有 SCHEMA_VALIDATION_FAILED 路径
    return JSON.parse(escapeUnescapedQuotesInStrings(stripped));
  }
}

async function writeLlmLog(entry: {
  agentKey: AgentKey;
  userId: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  requestPrompt: string;
  responseBody: string;
  status: 'SUCCESS' | 'ERROR' | 'FALLBACK';
  errorMessage?: string;
  /** 实际调用的供应商标识（env 回退记 'ENV'；离线回退 null）。 */
  providerName?: string | null;
  /** 实际调用的模型名（离线回退 null）。 */
  modelName?: string | null;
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
        providerName: entry.providerName ?? null,
        modelName: entry.modelName ?? null,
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
  const { provider, effective } = await resolveLlmForAgent(agentKey);
  // POLA-74 日志口径：真实调用记录供应商标识（env 回退记 'ENV'），离线回退为 null
  const logProviderName = provider ? (effective.providerName ?? 'ENV') : null;
  const logModelName = provider ? (effective.modelName ?? provider.model) : null;

  // 无可用供应商：离线确定性回退（开发/测试环境）。
  // POLA-74：未发生真实调用，落 status='FALLBACK'（不再记 SUCCESS）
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
      status: 'FALLBACK',
      errorMessage: 'OFFLINE_FALLBACK: no LLM provider configured (deterministic dev fallback)',
      providerName: null,
      modelName: null,
    });
    return result;
  }

  // 真实 LLM 调用
  let content: string;
  let promptTokens = 0;
  let completionTokens = 0;
  let latencyMs = 0;
  try {
    // POLA-84-1：Agent 级超时（Admin 可配置）；null = 跟随 env 全局默认
    const result = await callLlmJson(provider, systemPrompt, userPrompt, { timeoutMs: config?.timeoutMs ?? null });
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
      providerName: logProviderName,
      modelName: logModelName,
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
      providerName: logProviderName,
      modelName: logModelName,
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
    providerName: logProviderName,
    modelName: logModelName,
  });
  return parsed;
}
