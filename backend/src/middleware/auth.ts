import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors';
import { Principal, Role, verifyToken } from '../lib/jwt';

declare module 'fastify' {
  interface FastifyRequest {
    user?: Principal;
  }
}

/**
 * JWT 鉴权中间件（§9.1）：校验 `Authorization: Bearer <JWT_TOKEN>`。
 * 未带 / 坏 / 过期 Token 一律返回 `AUTH_INVALID_TOKEN`（401）。
 */
export async function authenticate(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError('AUTH_INVALID_TOKEN', { reason: 'MISSING_BEARER_TOKEN' });
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const payload = verifyToken(token);
    if (!payload.sub || !payload.role) {
      throw new Error('malformed payload');
    }
    req.user = { id: Number(payload.sub), role: payload.role };
  } catch (err) {
    const expired = err instanceof Error && err.name === 'TokenExpiredError';
    throw new AppError('AUTH_INVALID_TOKEN', { reason: expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN' });
  }
}

/**
 * RBAC 角色守卫：双角色（SUPER_ADMIN / STUDENT）鉴权（§9.2）。
 * 需在 `authenticate` 之后挂载。
 */
export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!req.user) {
      throw new AppError('AUTH_INVALID_TOKEN', { reason: 'NOT_AUTHENTICATED' });
    }
    if (!roles.includes(req.user.role)) {
      throw new AppError('AUTH_FORBIDDEN', {
        requiredRoles: roles,
        actualRole: req.user.role,
      });
    }
  };
}
