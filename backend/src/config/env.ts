const DEV_JWT_SECRET = 'spanish-learning-dev-secret-do-not-use-in-production';

export const env = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: process.env.JWT_SECRET ?? DEV_JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  frontendOrigins: (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  // LLM 统一封装（OpenAI 兼容 Chat Completions，JSON Mode 结构化输出）
  llmApiKey: process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? '',
  llmBaseUrl: process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
  llmModel: process.env.LLM_MODEL ?? 'gpt-4o-mini',
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 30_000),
  // 无任何可用供应商时是否启用离线确定性回退（开发/测试环境走通闭环用）
  llmOfflineFallback: (process.env.LLM_OFFLINE_FALLBACK ?? 'true') !== 'false',
};

if (!process.env.JWT_SECRET) {
  // No localized user-facing text in the backend (§1.2) — this is a developer-facing log line only.
  console.warn('[env] JWT_SECRET not set, using development fallback secret.');
}
