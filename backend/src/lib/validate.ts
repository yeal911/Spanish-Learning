/**
 * 请求体 zod 校验（与 auth.routes / student.routes 同口径）：
 * 校验失败 → VALIDATION_INVALID_PARAM（400），details 携带字段级错误。
 */
import type { ZodType } from 'zod';
import { AppError } from './errors';

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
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

/** 分页查询参数（§9.1：?page=1&limit=20）。 */
export function parsePagination(query: Record<string, string | undefined>): { page: number; limit: number } {
  const page = Number(query.page ?? '1');
  const limit = Number(query.limit ?? '20');
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new AppError('VALIDATION_INVALID_PARAM', { fields: ['page', 'limit'], allowedRange: [1, 200] });
  }
  return { page, limit };
}
