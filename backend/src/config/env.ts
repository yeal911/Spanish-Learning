const DEV_JWT_SECRET = 'spanish-learning-dev-secret-do-not-use-in-production';

export const env = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: process.env.JWT_SECRET ?? DEV_JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  frontendOrigins: (process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
};

if (!process.env.JWT_SECRET) {
  // No localized user-facing text in the backend (§1.2) — this is a developer-facing log line only.
  console.warn('[env] JWT_SECRET not set, using development fallback secret.');
}
