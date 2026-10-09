import { PrismaClient } from '@prisma/client';
import { toIsoUtc } from '../utils/datetime';

/**
 * Prisma 客户端单例。
 */
const prisma = new PrismaClient();

export default prisma;

/** 递归把对象中的 Date 序列化为 ISO-8601 UTC 字符串（§10.2 响应统一时间格式）。 */
export function serializeDates(value: unknown): unknown {
  if (value instanceof Date) {
    return toIsoUtc(value);
  }
  if (Array.isArray(value)) {
    return value.map(serializeDates);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeDates(v);
    }
    return out;
  }
  return value;
}
