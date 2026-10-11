-- POLA-84-1：Agent 每次调用的超时毫秒数（Admin 可配置）；null = 跟随 env LLM_TIMEOUT_MS 全局默认
ALTER TABLE "AgentConfig" ADD COLUMN "timeoutMs" INTEGER;
