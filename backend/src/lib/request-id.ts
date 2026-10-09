import { randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    requestId: string;
  }
}

/** 生成短请求 ID（`req_` + 8 位十六进制），用于错误信封与日志关联。 */
export function newRequestId(): string {
  return `req_${randomBytes(4).toString('hex')}`;
}

/** Fastify onRequest 钩子：为每个请求生成并挂载 requestId，同时写入响应头。 */
export async function assignRequestId(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  req.requestId = newRequestId();
  reply.header('x-request-id', req.requestId);
}
