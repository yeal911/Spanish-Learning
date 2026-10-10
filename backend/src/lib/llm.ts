/**
 * LLM 统一封装（§11 / POLA-69 双格式适配）：
 * - openai_compatible：OpenAI 兼容 Chat Completions + JSON Mode 结构化输出（原有路径，原样保留）。
 * - anthropic：Anthropic Messages API（`POST {baseUrl}/v1/messages`、`x-api-key` 鉴权、
 *   system 顶层传参；无 response_format JSON Mode，靠 Prompt 约束 + Runner 宽容解析兜底）。
 *
 * - 供应商解析：优先取 `LlmProviderConfig` 中首个启用且配置了 Key 的供应商，
 *   否则回退到环境变量（LLM_API_KEY / LLM_BASE_URL / LLM_MODEL / LLM_API_FORMAT）。
 * - 超时（AbortController）→ `LLM_TIMEOUT`（504）；
 *   网络 / 鉴权 / 5xx → `LLM_PROVIDER_UNAVAILABLE`（503）。
 * - 每次真实调用（成功或失败）都写一条 `LlmCallLog`（§9.3 验收口径，由 runner.ts 落库）。
 */
import { env } from '../config/env';
import { AppError } from './errors';
import prisma from './prisma';

/** 接口协议格式（与 LlmProviderConfig.apiFormat 列同口径）。 */
export type LlmApiFormat = 'openai_compatible' | 'anthropic';

export interface LlmProvider {
  apiKey: string;
  baseUrl: string;
  model: string;
  apiFormat: LlmApiFormat;
}

export interface LlmJsonResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

/** anthropic 格式下 baseUrl 为空时的官方端点（不含 /v1，由适配层拼接）。 */
const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com';

/** Anthropic Messages API 的 anthropic-version 头（官方稳定版本号）。 */
const ANTHROPIC_VERSION = '2023-06-01';

/** Anthropic Messages API 必填的 max_tokens（本仓单轮 JSON 输出的固定上限）。 */
const ANTHROPIC_MAX_TOKENS = 4096;

/** DB 行的 apiFormat 归一化（异常值一律按存量默认 openai_compatible 处理）。 */
function normalizeApiFormat(value: string | null | undefined): LlmApiFormat {
  return value === 'anthropic' ? 'anthropic' : 'openai_compatible';
}

/** 解析当前可用的 LLM 供应商；无任何可用配置时返回 null（触发离线回退）。 */
export async function resolveLlmProvider(): Promise<LlmProvider | null> {
  const dbProvider = await prisma.llmProviderConfig.findFirst({
    where: { isActive: true, apiKey: { not: null } },
    orderBy: { id: 'asc' },
  });
  if (dbProvider?.apiKey) {
    const apiFormat = normalizeApiFormat(dbProvider.apiFormat);
    return {
      apiKey: dbProvider.apiKey,
      // anthropic 行未配 baseUrl 时留空，由适配层默认官方端点（不含 /v1）
      baseUrl: dbProvider.baseUrl ?? (apiFormat === 'anthropic' ? '' : env.llmBaseUrl),
      model: dbProvider.modelName,
      apiFormat,
    };
  }
  if (env.llmApiKey) {
    return {
      apiKey: env.llmApiKey,
      baseUrl: env.llmBaseUrl,
      model: env.llmModel,
      apiFormat: env.llmApiFormat,
    };
  }
  return null;
}

/** OpenAI 兼容 Chat Completions 请求（原有路径：路径、header、response_format 均不变）。 */
function fetchOpenAiChatCompletions(
  provider: LlmProvider,
  systemPrompt: string,
  userPrompt: string,
  signal: AbortSignal,
): Promise<Response> {
  return fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({
      model: provider.model,
      temperature: 0.7, // 各 Agent 的温度在 Prompt 层按 §11 约束，此处为兜底
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      // JSON Mode：要求模型只输出合法 JSON（OpenAI 兼容端点通用）
      response_format: { type: 'json_object' },
    }),
  });
}

/** Anthropic Messages API 请求（x-api-key 鉴权、system 顶层传参、无 response_format）。 */
function fetchAnthropicMessages(
  provider: LlmProvider,
  systemPrompt: string,
  userPrompt: string,
  signal: AbortSignal,
): Promise<Response> {
  const baseUrl = provider.baseUrl || ANTHROPIC_DEFAULT_BASE_URL;
  return fetch(`${baseUrl}/v1/messages`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': provider.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: provider.model,
      max_tokens: ANTHROPIC_MAX_TOKENS, // Anthropic 必填字段
      // system 是顶层字段而非 message；Anthropic 无 JSON Mode，结构化输出靠
      // Agent System Prompt 约束 + Runner parseJsonContent 宽容解析 + zod 强校验兜底
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
      temperature: 0.7,
    }),
  });
}

/** Anthropic Messages API 响应体（仅取本封装用到的字段）。 */
interface AnthropicMessagesResponse {
  content?: { type?: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  stop_reason?: string;
}

/**
 * 调用 LLM 获取 JSON 字符串。
 *
 * 仅负责"调通模型、拿到原始文本"；JSON 解析与业务 Schema 校验由 Agent Runner 做。
 * 失败时抛 AppError（LLM_TIMEOUT / LLM_PROVIDER_UNAVAILABLE），调用方负责落日志。
 */
export async function callLlmJson(
  provider: LlmProvider,
  systemPrompt: string,
  userPrompt: string,
): Promise<LlmJsonResult> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.llmTimeoutMs);

  let response: Response;
  try {
    response =
      provider.apiFormat === 'anthropic'
        ? await fetchAnthropicMessages(provider, systemPrompt, userPrompt, controller.signal)
        : await fetchOpenAiChatCompletions(provider, systemPrompt, userPrompt, controller.signal);
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AppError('LLM_TIMEOUT', { latencyMs, provider: provider.baseUrl, model: provider.model });
    }
    throw new AppError('LLM_PROVIDER_UNAVAILABLE', {
      reason: 'NETWORK_ERROR',
      latencyMs,
      provider: provider.baseUrl,
    });
  } finally {
    clearTimeout(timer);
  }

  const latencyMs = Date.now() - startedAt;

  if (!response.ok) {
    throw new AppError('LLM_PROVIDER_UNAVAILABLE', {
      reason: 'PROVIDER_ERROR',
      httpStatus: response.status,
      latencyMs,
      provider: provider.baseUrl,
      model: provider.model,
    });
  }

  // ---- Anthropic Messages API：拼接 content[] 文本块，映射 token 用量 ----
  if (provider.apiFormat === 'anthropic') {
    const body = (await response.json()) as AnthropicMessagesResponse;
    const content = (body.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    if (body.stop_reason === 'refusal' || !content) {
      throw new AppError('LLM_PROVIDER_UNAVAILABLE', {
        reason: 'EMPTY_COMPLETION',
        latencyMs,
        provider: provider.baseUrl,
      });
    }
    return {
      content,
      promptTokens: body.usage?.input_tokens ?? 0,
      completionTokens: body.usage?.output_tokens ?? 0,
      latencyMs,
    };
  }

  // ---- OpenAI 兼容 Chat Completions（原有解析逻辑不变） ----
  const body = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) {
    throw new AppError('LLM_PROVIDER_UNAVAILABLE', {
      reason: 'EMPTY_COMPLETION',
      latencyMs,
      provider: provider.baseUrl,
    });
  }

  return {
    content,
    promptTokens: body.usage?.prompt_tokens ?? 0,
    completionTokens: body.usage?.completion_tokens ?? 0,
    latencyMs,
  };
}
