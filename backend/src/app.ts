import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { env } from './config/env';
import { serializeDates } from './lib/prisma';
import { assignRequestId } from './lib/request-id';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { adminRoutes } from './routes/admin.routes';
import { authRoutes } from './routes/auth.routes';
import { studentRoutes } from './routes/student.routes';
import { toIsoUtc } from './utils/datetime';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  // 每请求 requestId（错误信封字段来源）
  app.addHook('onRequest', assignRequestId);

  // CORS：默认放行前端 dev server，可通过 FRONTEND_ORIGINS 配置
  await app.register(cors, { origin: env.frontendOrigins });

  // §10.2：响应中的 Date 一律序列化为 ISO-8601 UTC（秒级精度）
  app.addHook('preSerialization', async (_req, _reply, payload) => serializeDates(payload));

  // 全局错误处理：必须在路由注册之前挂载，保证所有路由的失败都走统一信封
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  // 健康检查
  app.get('/api/v1/health', async () => ({ status: 'ok', timestamp: toIsoUtc(new Date()) }));

  await app.register(authRoutes);
  await app.register(adminRoutes);
  await app.register(studentRoutes);

  return app;
}
