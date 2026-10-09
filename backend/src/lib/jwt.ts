import jwt from 'jsonwebtoken';
import { env } from '../config/env';

export type Role = 'SUPER_ADMIN' | 'STUDENT';

export interface JwtPayload {
  sub: string;
  role: Role;
}

export interface Principal {
  id: number;
  role: Role;
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

/** 校验并解析 JWT；无效/过期时抛出 jsonwebtoken 错误，由调用方映射为 AUTH_INVALID_TOKEN。 */
export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.jwtSecret) as JwtPayload;
}
