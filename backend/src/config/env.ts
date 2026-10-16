import path from 'node:path';

// 启动期加载 backend/.env（存在时）。已设置的环境变量优先（与 node --env-file 语义一致），
// 因此测试用独立临时库覆盖 process.env 不受影响。Prisma Client 要到实例化时才加载 .env，
// 而本模块在 app.ts 中先于 prisma 单例求值——不在此加载，JWT_SECRET 等配置永远不会生效。
try {
  process.loadEnvFile(path.resolve(__dirname, '../../.env'));
} catch {
  // .env 不存在（如生产环境直接注入真实环境变量）：继续，由下方必填校验兜底。
}

// 必需环境变量缺失时启动期 fail-fast（§1.2 结构化错误码 ENV_MISSING_VARIABLE），
// 避免运行期第一个请求才以裸 500 暴露 Prisma 内部错误。
const REQUIRED_VARS = ['DATABASE_URL'] as const;
const missing = REQUIRED_VARS.filter((name) => !process.env[name]);
if (missing.length > 0) {
  throw new Error(
    `[env] ENV_MISSING_VARIABLE: ${missing.join(', ')} is not set. ` +
      'Copy backend/.env.example to backend/.env and run `npx prisma migrate deploy` first (see README).',
  );
}

const DEV_JWT_SECRET = 'spanish-learning-dev-secret-do-not-use-in-production';

export const env = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: process.env.JWT_SECRET ?? DEV_JWT_SECRET,
  // Web 会话控制在 10 分钟（POLA-116 第 1 项）：无刷新 / 吊销机制，
  // 靠短有效期 + 前端全局 401 处理兜底（POLA-117）。
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '10m',
  frontendOrigins: (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  // LLM 统一封装（POLA-69 双格式：OpenAI 兼容 Chat Completions / Anthropic Messages API）
  llmApiKey: process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? '',
  // 接口协议格式：openai_compatible（默认）| anthropic（Messages API，适配层拼接 /v1/messages）
  llmApiFormat: (process.env.LLM_API_FORMAT === 'anthropic' ? 'anthropic' : 'openai_compatible') as
    | 'anthropic'
    | 'openai_compatible',
  // anthropic 格式下未显式设置 LLM_BASE_URL 时默认官方端点（不含 /v1，由适配层拼接）
  llmBaseUrl:
    process.env.LLM_BASE_URL ??
    (process.env.LLM_API_FORMAT === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'),
  llmModel: process.env.LLM_MODEL ?? 'gpt-4o-mini',
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30_000),
  // 无任何可用供应商时是否启用离线确定性回退（开发/测试环境走通闭环用）
  llmOfflineFallback: (process.env.LLM_OFFLINE_FALLBACK ?? 'true') !== 'false',
};

if (!process.env.JWT_SECRET) {
  // No localized user-facing text in the backend (§1.2) — this is a developer-facing log line only.
  console.warn('[env] JWT_SECRET not set, using development fallback secret.');
}
