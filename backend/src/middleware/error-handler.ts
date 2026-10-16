import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { AppError, isAppError } from '../lib/errors';
import { newRequestId } from '../lib/request-id';
import { toIsoUtc } from '../utils/datetime';

interface ErrorEnvelope {
  error: {
    code: string;
    details: Record<string, unknown>;
    requestId: string;
    timestamp: string;
  };
}

/**
 * 统一错误响应信封（§9.5）：
 *
 * ```json
 * { "error": { "code": "...", "details": {}, "requestId": "req_...", "timestamp": "…Z" } }
 * ```
 *
 * 后端不产生任何本地化文案；前端按 `i18n.t('error.<CODE>')` 渲染。
 */
export function buildErrorEnvelope(
  code: string,
  details: Record<string, unknown>,
  requestId: string,
): ErrorEnvelope {
  return {
    error: {
      code,
      details,
      requestId,
      timestamp: toIsoUtc(new Date()),
    },
  };
}

/**
 * 全局错误处理中间件：把一切失败（AppError / 参数校验 / 未知异常）
 * 渲染为统一信封，保证响应格式恒定、可被前端统一解析。
 */
export async function errorHandler(
  err: unknown,
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const requestId = req.requestId ?? newRequestId();

  if (isAppError(err)) {
    await reply.status(err.statusCode).send(buildErrorEnvelope(err.code, err.details, requestId));
    return;
  }

  // DB schema 漂移（POLA-118）：P2021 表缺失 / P2022 列缺失——代码的 Prisma 客户端
  // 与库结构不一致（部署新代码后未跑 migrate deploy）。结构化透出 prismaCode /
  // 模型 / 列（表）名与修复动作，供前端与管理员直接定位，不再落裸 INTERNAL_ERROR。
  if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2021' || err.code === 'P2022')) {
    req.log.error(err);
    const meta = (err.meta ?? {}) as Record<string, unknown>;
    await reply.status(500).send(
      buildErrorEnvelope(
        'DB_SCHEMA_MISMATCH',
        {
          prismaCode: err.code,
          model: meta.modelName ?? null,
          column: meta.column ?? null,
          table: meta.table ?? null,
          // 修复动作码（非本地化文案）：补跑迁移后即恢复
          action: 'RUN_PRISMA_MIGRATE_DEPLOY',
        },
        requestId,
      ),
    );
    return;
  }

  // Fastify 内建校验错误（JSON body 解析失败、schema 校验失败等）→ 参数校验错误码
  const fastifyErr = err as FastifyError;
  if (fastifyErr?.statusCode === 400 || fastifyErr?.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
    await reply.status(400).send(
      buildErrorEnvelope(
        'VALIDATION_INVALID_PARAM',
        { reason: fastifyErr.code ?? 'INVALID_BODY', message: String(fastifyErr.message ?? '') },
        requestId,
      ),
    );
    return;
  }

  // 兜底：未捕获的内部异常。不向客户端泄露堆栈，仅记录服务端日志。
  req.log.error(err);
  await reply.status(500).send(buildErrorEnvelope('INTERNAL_ERROR', {}, requestId));
}

/** 404 路由兜底：未匹配路由同样返回统一信封。 */
export async function notFoundHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const requestId = req.requestId ?? newRequestId();
  await reply.status(404).send(
    buildErrorEnvelope('ROUTE_NOT_FOUND', { method: req.method, path: req.url }, requestId),
  );
}
