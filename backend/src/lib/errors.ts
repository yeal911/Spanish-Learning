/**
 * 统一错误码体系（§9.5）。
 *
 * 后端只返回 `MODULE_REASON_CODE` 与结构化详情，绝不返回本地化文案；
 * 前端按 `i18n.t('error.<CODE>')` 渲染。
 *
 * 除 §9.5 规定的 10 项业务错误码外，另含 2 项工程级错误码
 * （`ROUTE_NOT_FOUND` / `INTERNAL_ERROR`），用于全局错误处理中间件兜底
 * 未匹配路由与未捕获异常，保证任何失败响应都符合统一信封格式。
 */
export const ERROR_CODES = {
  AUTH_INVALID_TOKEN: 401,
  AUTH_FORBIDDEN: 403,
  VALIDATION_INVALID_PARAM: 400,
  SRS_VOCAB_NOT_FOUND: 404,
  SRS_INVALID_GRADE: 400,
  TOPIC_NOT_FOUND: 404,
  VOCAB_TRANSLATION_REQUIRED: 422,
  VOCAB_WORD_INVALID: 422,
  CONTENT_GENERATION_FAILED: 500,
  LLM_PROVIDER_UNAVAILABLE: 503,
  LLM_TIMEOUT: 504,
  RATE_LIMITED: 429,
  // 每日文章练习（POLA-79 / POLA-80）
  ARTICLE_PRACTICE_NOT_FOUND: 404,
  ARTICLE_PRACTICE_ALREADY_SUBMITTED: 409,
  // 每日文章练习·批改重试守卫（POLA-103-4）：非 SUBMITTED 态不允许重试批改
  ARTICLE_PRACTICE_NOT_SUBMITTED: 409,
  // 总结/入库前置条件不满足（未批改或未总结，POLA-103-5）
  ARTICLE_PRACTICE_SUMMARY_NOT_READY: 409,
  // 管理端删除守卫（POLA-84-5）：目标是管理员账号 → 拒删
  ADMIN_CANNOT_DELETE_ADMIN: 403,
  // 管理端单学生分析（POLA-116-4）：目标学生不存在
  ADMIN_STUDENT_NOT_FOUND: 404,
  // 管理端删除守卫（POLA-100）：目标是内置默认 Agent → 拒删
  AGENT_CANNOT_DELETE_DEFAULT: 403,
  // 工程级兜底码（不在 §9.5 十项之列）
  ROUTE_NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
  // DB schema 漂移（POLA-118）：代码的 Prisma 客户端与库结构不一致
  // （P2021 表缺失 / P2022 列缺失，典型成因：部署新代码后未跑 migrate deploy）。
  // 结构化透出模型/列名与修复动作，不再落裸 INTERNAL_ERROR。
  DB_SCHEMA_MISMATCH: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export type ErrorDetails = Record<string, unknown>;

/** 业务错误：携带错误码与结构化详情，由全局错误处理器渲染为统一信封。 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, details: ErrorDetails = {}) {
    super(code);
    this.code = code;
    this.statusCode = ERROR_CODES[code];
    this.details = details;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
