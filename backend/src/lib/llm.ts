/**
 * LLM 统一封装（§11）：OpenAI 兼容 Chat Completions + JSON Mode 结构化输出。
 *
 * - 供应商解析：优先取 `LlmProviderConfig` 中首个启用且配置了 Key 的供应商，
 *   否则回退到环境变量（LLM_API_KEY / LLM_BASE_URL / LLM_MODEL）。
 * - 超时（AbortController）→ `LLM_TIMEOUT`（504）；
 *   网络 / 鉴权 / 5xx → `LLM_PROVIDER_UNAVAILABLE`（503）。
 * - 每次真实调用（成功或失败）都写一条 `LlmCallLog`（§9.3 验收口径）。
 */
import { env } from '../config/env';
import { AppError } from './errors';
import prisma from './prisma';

export interface LlmProvider {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface LlmJsonResult {
  content: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

/** 解析当前可用的 LLM 供应商；无任何可用配置时返回 null（触发离线回退）。 */
export async function resolveLlmProvider(): Promise<LlmProvider | null> {
  const dbProvider = await prisma.llmProviderConfig.findFirst({
    where: { isActive: true, apiKey: { not: null } },
    orderBy: { id: 'asc' },
  });
  if (dbProvider?.apiKey) {
    return {
      apiKey: dbProvider.apiKey,
      baseUrl: dbProvider.baseUrl ?? env.llmBaseUrl,
      model: dbProvider.modelName,
    };
  }
  if (env.llmApiKey) {
    return { apiKey: env.llmApiKey, baseUrl: env.llmBaseUrl, model: env.llmModel };
  }
  return null;
}

/**
 * 调用 LLM 获取 JSON 字符串（JSON Mode）。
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
    response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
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
