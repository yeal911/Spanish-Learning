-- POLA-53 §6.4 / §12.2：at-risk 每日扫描（06:00 UTC）结果物化到 User，
-- 供管理端 /admin/analytics 与学生列表打标展示。
ALTER TABLE "User" ADD COLUMN "riskFlags" TEXT;
ALTER TABLE "User" ADD COLUMN "riskScannedAt" DATETIME;
