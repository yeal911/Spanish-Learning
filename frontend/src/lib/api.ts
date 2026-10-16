/**
 * 后端 API 客户端。
 *
 * - 统一解析 §9.5 错误信封：非 2xx 一律抛出 `ApiError`（携带错误码与 details），
 *   调用方用 `t('error.<CODE>')` 渲染文案。
 * - 网络层失败（无法连接）抛出 code = 'NETWORK_ERROR'。
 * - 全局 401 拦截（POLA-117）：token 过期/失效（非登录凭据错误）时清除会话并
 *   广播过期事件，由 AuthContext + 路由守卫跳转登录页。
 */

import { handleSessionExpired } from './session';

const BASE_URL = '/api/v1';

export class ApiError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly status: number;

  constructor(code: string, status: number, details: Record<string, unknown> = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

interface ErrorEnvelope {
  error?: {
    code?: string;
    details?: Record<string, unknown>;
  };
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const { json, ...rest } = options;
  const headers = new Headers(rest.headers);
  const token = localStorage.getItem('app.token');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (json !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...rest,
      headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 0);
  }

  if (!response.ok) {
    let code = 'UNKNOWN';
    let details: Record<string, unknown> = {};
    try {
      const body = (await response.json()) as ErrorEnvelope;
      if (body.error?.code) {
        code = body.error.code;
        details = body.error.details ?? {};
      }
    } catch {
      // non-JSON error body → UNKNOWN
    }
    // 会话失效兜底：401 且为 token 问题（过期/无效/缺失）。登录与改密的
    // 凭据错误（reason: 'INVALID_CREDENTIALS'）同样返回 401 AUTH_INVALID_TOKEN，
    // 不属于会话失效，不触发登出跳转。
    if (
      response.status === 401 &&
      code === 'AUTH_INVALID_TOKEN' &&
      details.reason !== 'INVALID_CREDENTIALS'
    ) {
      handleSessionExpired();
    }
    throw new ApiError(code, response.status, details);
  }

  return (await response.json()) as T;
}
