import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../lib/prisma';
import { AppError } from '../lib/errors';
import { Principal, signToken } from '../lib/jwt';
import { authenticate, requireRole } from '../middleware/auth';
import { toIsoUtc } from '../utils/datetime';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const studentLoginSchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

/** zod 校验失败 → VALIDATION_INVALID_PARAM，details 携带字段级错误。 */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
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

/**
 * 认证接口（§9.2）。
 *
 * 登录失败（账号不存在 / 密码错误 / 账号被冻结）不区分具体原因地返回
 * 结构化错误码：凭据问题 → AUTH_INVALID_TOKEN（401），状态问题 → AUTH_FORBIDDEN（403）。
 */
export async function authRoutes(app: FastifyInstance): Promise<void> {
  // 管理员登录
  app.post('/api/v1/auth/login', async (req) => {
    const { username, password } = parseBody(loginSchema, req.body);
    const admin = await prisma.adminUser.findUnique({ where: { username } });
    if (!admin || !(await bcrypt.compare(password, admin.passwordHash))) {
      throw new AppError('AUTH_INVALID_TOKEN', { reason: 'INVALID_CREDENTIALS', accountType: 'ADMIN' });
    }
    const token = signToken({ sub: String(admin.id), role: 'SUPER_ADMIN' });
    return {
      token,
      user: {
        id: admin.id,
        username: admin.username,
        role: admin.role,
        locale: admin.locale,
        mustChangePassword: admin.mustChangePassword,
      },
    };
  });

  // 学生登录
  app.post('/api/v1/auth/student-login', async (req) => {
    const { email, password } = parseBody(studentLoginSchema, req.body);
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new AppError('AUTH_INVALID_TOKEN', { reason: 'INVALID_CREDENTIALS', accountType: 'STUDENT' });
    }
    if (user.status !== 'ACTIVE') {
      throw new AppError('AUTH_FORBIDDEN', { reason: 'ACCOUNT_NOT_ACTIVE', accountStatus: user.status });
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const token = signToken({ sub: String(user.id), role: 'STUDENT' });
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: 'STUDENT',
        currentLevel: user.currentLevel,
        locale: user.locale,
        timezone: user.timezone,
      },
    };
  });

  // 当前登录主体信息（鉴权中间件验证入口）
  app.get('/api/v1/auth/me', { preHandler: [authenticate] }, async (req) => {
    const principal = req.user as Principal;
    return { user: principal };
  });

  // 修改密码（预置 admin/admin 首次登录强制改密，§8）
  app.post('/api/v1/auth/change-password', { preHandler: [authenticate] }, async (req) => {
    const principal = req.user as Principal;
    const { oldPassword, newPassword } = parseBody(changePasswordSchema, req.body);

    if (principal.role === 'SUPER_ADMIN') {
      const admin = await prisma.adminUser.findUnique({ where: { id: principal.id } });
      if (!admin || !(await bcrypt.compare(oldPassword, admin.passwordHash))) {
        throw new AppError('AUTH_INVALID_TOKEN', { reason: 'INVALID_CREDENTIALS', field: 'oldPassword' });
      }
      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { passwordHash: await bcrypt.hash(newPassword, 10), mustChangePassword: false },
      });
    } else {
      const user = await prisma.user.findUnique({ where: { id: principal.id } });
      if (!user || !(await bcrypt.compare(oldPassword, user.passwordHash))) {
        throw new AppError('AUTH_INVALID_TOKEN', { reason: 'INVALID_CREDENTIALS', field: 'oldPassword' });
      }
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await bcrypt.hash(newPassword, 10) },
      });
    }
    return { changedAt: toIsoUtc(new Date()) };
  });
}

/**
 * 管理端最小受保护路由（RBAC 演示）：仅 SUPER_ADMIN 可访问。
 * 学生 Token 访问 → AUTH_FORBIDDEN（403），可 curl 验证双角色鉴权。
 */
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/v1/admin/overview',
    { preHandler: [authenticate, requireRole('SUPER_ADMIN')] },
    async () => {
      const [students, topics, vocabEntries, errorTags] = await Promise.all([
        prisma.user.count(),
        prisma.topic.count(),
        prisma.vocabEntry.count(),
        prisma.errorTag.count(),
      ]);
      return { students, topics, vocabEntries, errorTags };
    },
  );
}
