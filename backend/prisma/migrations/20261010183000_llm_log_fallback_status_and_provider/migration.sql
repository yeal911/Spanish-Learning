-- POLA-74：LLM 调用日志状态口径修正 + 供应商信息落库。
-- 1) 新增 providerName / modelName 两列（可解释性：每条日志回答"这次用的哪个 LLM"）；
--    env 回退记 providerName='ENV'，离线回退与 cacheHit 日志保持 null。
-- 2) 存量数据归正：历史离线回退记录误标 SUCCESS（errorMessage 带 OFFLINE_FALLBACK 前缀），
--    一并改为 FALLBACK，消除"失败的调用显示绿色 SUCCESS"的误导。
ALTER TABLE "LlmCallLog" ADD COLUMN "providerName" TEXT;
ALTER TABLE "LlmCallLog" ADD COLUMN "modelName" TEXT;
UPDATE "LlmCallLog" SET status = 'FALLBACK' WHERE "errorMessage" LIKE 'OFFLINE_FALLBACK%';
