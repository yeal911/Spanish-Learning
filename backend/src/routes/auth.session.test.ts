/**
 * POLA-117 验收测试：Session 过期管理（POLA-116 第 1 项）。
 *
 * 1. JWT 默认有效期 10 分钟：登录签发的 token `exp - iat === 600s`；
 * 2. 过期 token 请求受保护接口 → 401 + `AUTH_INVALID_TOKEN` / `reason: 'TOKEN_EXPIRED'`
 *    （复用既有结构化错误，不新增错误码）。
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// ---- 必须先于任何业务 import：隔离临时库 + 强制离线 LLM 回退 ----
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'spanish-learning-auth-session-test-'));
process.env.DATABASE_URL = `file:${path.join(TMP_DIR, 'auth-session-test.db')}`;
process.env.LLM_API_KEY = '';
process.env.OPENAI_API_KEY = '';
process.env.LLM_OFFLINE_FALLBACK = 'true';
// 显式固定会话策略值，避免本地 backend/.env 覆盖导致测试不稳定
process.env.JWT_EXPIRES_IN = '10m';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildApp } = require('../app');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma = require('../lib/prisma').default;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { seedAll } = require('../../prisma/seed');
// env 模块在求值期读取 process.env，必须以 require（不提升）方式在上方覆盖之后加载
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { env } = require('../config/env');

import jwt from 'jsonwebtoken';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const TEN_MINUTES_S = 10 * 60;

let app: FastifyInstance;

before(async () => {
  execSync('npx prisma migrate deploy', { cwd: BACKEND_ROOT, stdio: 'pipe' });
  await seedAll(prisma);
  app = await buildApp();
  await app.ready();
});

after(async () => {
  await app.close();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});

test('会话策略：JWT 有效期配置为 10 分钟', () => {
  assert.equal(env.jwtExpiresIn, '10m');
});

test('登录签发 10 分钟 token（exp - iat === 600s）', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { username: 'admin', password: 'admin' },
  });
  assert.equal(res.statusCode, 200);

  const payload = jwt.decode(res.json().token as string) as { iat?: number; exp?: number };
  assert.ok(typeof payload.iat === 'number' && typeof payload.exp === 'number');
  assert.equal(payload.exp! - payload.iat!, TEN_MINUTES_S);
});

test('过期 token 请求受保护接口 → 401 + AUTH_INVALID_TOKEN / TOKEN_EXPIRED', async () => {
  // 直接用签名密钥构造一个已过期的 token（exp 在 1 小时前），避免真实等待
  const nowS = Math.floor(Date.now() / 1000);
  const expiredToken = jwt.sign(
    { sub: '1', role: 'SUPER_ADMIN', iat: nowS - 2 * 3600, exp: nowS - 3600 },
    env.jwtSecret,
  );

  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/auth/me',
    headers: { authorization: `Bearer ${expiredToken}` },
  });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error.code, 'AUTH_INVALID_TOKEN');
  assert.equal(res.json().error.details.reason, 'TOKEN_EXPIRED');
});
